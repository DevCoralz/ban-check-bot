import "./env.js";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Bot, InlineKeyboard, webhookCallback, type Context } from "grammy";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";
import { checkMembership, joinKeyboard, joinPromptHtml, verifiedHtml } from "./joinGate.js";
import { allChatIds, recordChat, remoteSnapshotEnabled, restoreFromRemote } from "./chatStore.js";
import { Emailnator, htmlToText, type EmailKind, type InboxMessage } from "./emailnator.js";
import {
  adminConfirmHtml,
  adminConfirmKeyboard,
  adminDoneKeyboard,
  adminDraftKeyboard,
  adminDescriptionPromptHtml,
  adminHtml,
  adminImagePromptHtml,
  adminInstructionsPromptHtml,
  adminKeyboard,
  adminLinkPromptHtml,
  adminPendingHtml,
  adminPendingKeyboard,
  adminProofPromptHtml,
  adminRewardPromptHtml,
  adminSkipKeyboard,
  adminSlotsPromptHtml,
  adminTasksHtml,
  adminTasksKeyboard,
  adminTitlePromptHtml,
  inboxHtml,
  inboxKeyboard,
  mailKeyboard,
  mailPanelHtml,
  menuHtml,
  menuKeyboard,
  mySubmissionsHtml,
  mySubmissionsKeyboard,
  payoutHtml,
  payoutKeyboard,
  payoutPromptHtml,
  payoutSavedHtml,
  payoutSavedKeyboard,
  readKeyboard,
  reviewCardHtml,
  reviewKeyboard,
  taskAcceptedUserHtml,
  taskBackKeyboard,
  taskCancelKeyboard,
  taskCardHtml,
  taskCardKeyboard,
  taskPublishedHtml,
  taskRejectedReasonHtml,
  taskRejectedUserHtml,
  taskRulesHtml,
  taskRulesKeyboard,
  taskSubmitKeyboard,
  taskSubmitPromptHtml,
  taskSubmittedHtml,
  tasksListHtml,
  tasksListKeyboard,
} from "./menu.js";
import { getMail, getPrefs, mailMinutesLeft, putMail, setPrefs, type MailPrefs } from "./tempMailStore.js";
import { migrate, one } from "./db.js";
import { restoreUsers, userBackupEnabled } from "./userBackup.js";
import { ensureUser } from "./billing.js";
import {
  acceptRules,
  approveSubmission,
  backfillTaskRewards,
  approveUserTask,
  countPendingSubmissions,
  countPendingUserTasks,
  createSubmission,
  createTask,
  deleteTask,
  endTaskWithRefund,
  formatReward,
  getPayout,
  getSubmission,
  getTask,
  hasAcceptedRules,
  latestSubmissionFor,
  listActiveTasks,
  listAllTasks,
  listPendingSubmissions,
  listPendingUserTasks,
  listUserSubmissions,
  parseReward,
  payoutLabel,
  recordReferral,
  rejectSubmission,
  rejectUserTask,
  savePayout,
  setReviewNote,
  setTaskActive,
  setTaskReviewNote,
  taskSubmitBlock,
  type PayoutMethod,
  type RewardCurrency,
  type SubmissionView,
  type Task,
} from "./tasks.js";
import { restoreTasks } from "./taskBackup.js";
import { notifyAdminsReview, sendAdminCard } from "./review.js";
import { handleMiniApp } from "./miniapp.js";
import {
  adminPendingItemsHtml,
  adminPendingItemsKeyboard,
  adminPendingUserTasksHtml,
  adminPendingUserTasksKeyboard,
  adminPendingWithdrawalsHtml,
  adminPendingWithdrawalsKeyboard,
  adminSettingPromptHtml,
  adminSettingsHtml,
  adminSettingsKeyboard,
  itemApprovedSellerHtml,
  itemRejectedSellerHtml,
  itemReviewHtml,
  itemReviewKeyboard,
  userTaskApprovedCreatorHtml,
  userTaskEndedCreatorHtml,
  userTaskPendingCreatorHtml,
  userTaskRejectedCreatorHtml,
  userTaskReviewHtml,
  userTaskReviewKeyboard,
  withdrawalPaidUserHtml,
  withdrawalRejectedUserHtml,
  withdrawalRequestedUserHtml,
  withdrawalReviewHtml,
  withdrawalReviewKeyboard,
} from "./cards.js";
import {
  approveItem,
  countPendingItems,
  getItem,
  listPendingItems,
  rejectItem,
  setItemNote,
} from "./store.js";
import {
  approveWithdrawal,
  countPendingWithdrawals,
  getPayoutSettings,
  getWithdrawal,
  listPendingWithdrawals,
  rejectWithdrawal,
  setPayoutLimit,
  setWithdrawalNote,
  verifyTopup,
} from "./wallet.js";
import { paystackSecretKey } from "./paystack.js";

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`✖ ${error.message}`);
    process.exit(1);
  }
  throw error;
}

await migrate();

// Load the saved data off the box, so a redeploy on a host with an ephemeral
// disk keeps the users, tasks, submissions and payout details.
if (userBackupEnabled()) {
  await restoreUsers();
} else {
  console.warn("⚠ No Turso and no gist backup: data is only on the container disk.");
}
await restoreTasks();
const backfilled = await backfillTaskRewards().catch(() => 0);
if (backfilled > 0) console.log(`→ Added ${backfilled} old task reward(s) to wallet balances`);

const bot = new Bot(config.botToken);

// Restore broadcast targets saved off-box.
if (remoteSnapshotEnabled()) {
  await restoreFromRemote();
}

/** Public Mini App link, when the bot runs in webhook mode (for example on Render). */
let appUrl: string | undefined;
/** The bot username, filled at startup; the Mini App builds referral links from it. */
let botUsername: string | undefined;

const mailer = new Emailnator();

// The message ids behind the buttons of the last inbox the user opened.
const inboxCache = new Map<number, InboxMessage[]>();

// Admins currently in "send the message to broadcast" mode.
const broadcastPending = new Set<number>();

// Verification channels resolved at startup, always included in broadcasts.
const channelChatIds = new Set<number>();

// ---------------------------------------------------------------------------
// Task input states
// ---------------------------------------------------------------------------

interface TaskDraft {
  step: "title" | "description" | "image" | "instructions" | "slots" | "proof" | "reward" | "link";
  title?: string;
  description?: string;
  instructions?: string;
  proof?: string;
  slotsTotal?: number;
  imageFileId?: string;
  link?: string;
  rewardAmount?: number;
  rewardCurrency?: RewardCurrency;
}

interface PayoutDraft {
  method: PayoutMethod;
  step: "bankName" | "accountNumber" | "accountName" | "address";
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
}

// Admin adding a task step by step.
const taskAdminDraft = new Map<number, TaskDraft>();
// Users who pressed Submit and now must send a screenshot: userId -> taskId.
const taskSubmitWaiting = new Map<number, number>();
// Payout details being typed: userId -> draft.
const payoutDraft = new Map<number, PayoutDraft>();
// User -> task id to continue after agreeing to the rules or after payout save.
const taskResume = new Map<number, number>();
// Admin -> a rejected item (submission, user task, store item, withdrawal) waiting for a reason.
const adminReasonPending = new Map<number, { kind: "sub" | "task" | "item" | "wd"; id: number }>();
// Admin -> payout setting being typed ("min" or "max").
const settingDraft = new Map<number, "min" | "max">();

/** Clear the input state of every task flow before starting another one. */
function clearNewInput(userId: number): void {
  taskAdminDraft.delete(userId);
  taskSubmitWaiting.delete(userId);
  payoutDraft.delete(userId);
  taskResume.delete(userId);
  adminReasonPending.delete(userId);
  settingDraft.delete(userId);
}

// ---------------------------------------------------------------------------
// Shared UI helpers
// ---------------------------------------------------------------------------

/** True when Telegram refused the edit because nothing changed. */
function isUnmodified(error: unknown): boolean {
  return error instanceof Error && error.message.includes("message is not modified");
}

function imageExists(path: string): boolean {
  try {
    return existsSync(path);
  } catch {
    return false;
  }
}

// The last card the bot sent to each chat. A new card deletes it, so the chat
// keeps one card instead of growing a long stack of old menus.
const lastCard = new Map<number, number>();

async function dropLastCard(ctx: Context, keep?: number): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const previous = lastCard.get(chatId);
  if (previous === undefined || previous === keep) return;
  lastCard.delete(chatId);
  await ctx.api.deleteMessage(chatId, previous).catch(() => undefined);
}

/** Send a new card, after the old card of this chat is removed. */
async function sendCard(ctx: Context, caption: string, keyboard?: InlineKeyboard): Promise<void> {
  await dropLastCard(ctx);
  const sent = await ctx.reply(caption, {
    parse_mode: "HTML",
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
  lastCard.set(sent.chat.id, sent.message_id);
}

/** Show a card, editing the message a button belongs to when possible. */
async function showCard(ctx: Context, caption: string, keyboard: InlineKeyboard): Promise<void> {
  const chatId = ctx.chat?.id;
  const sourceId = ctx.callbackQuery?.message?.message_id;
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageCaption({ caption, parse_mode: "HTML", reply_markup: keyboard });
      if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
      return;
    } catch (error) {
      if (isUnmodified(error)) {
        if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
        return;
      }
      try {
        await ctx.editMessageText(caption, { parse_mode: "HTML", reply_markup: keyboard });
        if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
        return;
      } catch (inner) {
        if (isUnmodified(inner)) {
          if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
          return;
        }
      }
    }
  }
  // The old card cannot be edited. Remove it, then send the new card.
  await sendCard(ctx, caption, keyboard);
}

function menuKeyboardFor(): InlineKeyboard {
  return menuKeyboard(appUrl);
}

async function sendMenu(ctx: Context): Promise<void> {
  await sendCard(ctx, menuHtml(), menuKeyboardFor());
}

// ---------------------------------------------------------------------------
// Access: owner, admins, channel gate
// ---------------------------------------------------------------------------

function isAdmin(ctx: Context): boolean {
  if (config.ownerChatId !== undefined && ctx.chat?.id === config.ownerChatId) return true;
  const from = ctx.from;
  return from !== undefined && config.allowedUserIds.has(from.id);
}

/** Every admin chat that gets review cards and owner alerts. */
function adminIds(): number[] {
  const ids = new Set<number>();
  if (config.ownerChatId !== undefined && config.ownerChatId > 0) ids.add(config.ownerChatId);
  for (const id of config.allowedUserIds) if (id > 0) ids.add(id);
  return [...ids];
}

function broadcastTargets(): number[] {
  return [...new Set([...allChatIds(), ...channelChatIds])];
}

async function sendJoinPrompt(ctx: Context, photo: boolean): Promise<void> {
  const caption = joinPromptHtml(config.channels);
  const reply_markup = joinKeyboard(config.channels);
  if (photo && config.gateImage && imageExists(config.gateImage)) {
    const { InputFile } = await import("grammy");
    await ctx.replyWithPhoto(new InputFile(config.gateImage), {
      caption,
      parse_mode: "HTML",
      reply_markup,
    });
  } else {
    await ctx.reply(caption, { parse_mode: "HTML", reply_markup });
  }
}

async function guard(ctx: Context): Promise<boolean> {
  const from = ctx.from;
  if (from) {
    await ensureUser(from.id, from.username).catch((error) => {
      console.warn("Could not save the user:", error instanceof Error ? error.message : error);
    });
  }
  if (isAdmin(ctx)) return true;
  if (!from) return false;

  if (config.channels.length > 0) {
    const status = await checkMembership(bot.api, config.channels, from.id);
    for (const failure of status.skipped) {
      console.warn(`Skipping join check for ${failure.channel.chatId}: ${failure.error}`);
    }
    if (!status.ok) {
      await sendJoinPrompt(ctx, true);
      return false;
    }
  }

  return true;
}

// Every button press checks the channels again. A person who leaves a channel
// loses access at once, even after verifying before. `verify_join` must stay
// open, or a blocked person could never come back in.
bot.on("callback_query", async (ctx, next) => {
  const from = ctx.from;
  if (!from) return;
  if (ctx.callbackQuery.data === "verify_join") return next();
  if (isAdmin(ctx)) return next();

  if (config.channels.length > 0) {
    const status = await checkMembership(bot.api, config.channels, from.id);
    if (!status.ok) {
      await ctx
        .answerCallbackQuery({
          text: `🔒 ${t("Join our channels to keep using the bot.")}`,
          show_alert: true,
        })
        .catch(() => undefined);
      await sendJoinPrompt(ctx, false);
      return;
    }
  }

  await next();
});

// Store every chat the bot sees so /broadcast can reach it.
bot.use(async (ctx, next) => {
  if (ctx.chat) {
    recordChat({
      id: ctx.chat.id,
      type: ctx.chat.type,
      title: "title" in ctx.chat ? ctx.chat.title : undefined,
      username: "username" in ctx.chat ? ctx.chat.username : undefined,
    });
  }
  if (ctx.from && ctx.chat?.id !== ctx.from.id) {
    recordChat({
      id: ctx.from.id,
      type: "private",
      title: ctx.from.first_name,
      username: ctx.from.username,
    });
  }
  await next();
});

bot.on("my_chat_member", (ctx) => {
  const chat = ctx.myChatMember.chat;
  recordChat({
    id: chat.id,
    type: chat.type,
    title: "title" in chat ? chat.title : undefined,
    username: "username" in chat ? chat.username : undefined,
  });
});

// ---------------------------------------------------------------------------
// Broadcast (owner only)
// ---------------------------------------------------------------------------

async function broadcastText(ctx: Context, text: string): Promise<void> {
  const targets = broadcastTargets();
  if (targets.length === 0) {
    await ctx.reply(quote(t("No known chats yet. Users must start the bot first.")), {
      parse_mode: "HTML",
    });
    return;
  }
  const status = await ctx.reply(
    quote(`📣 ${t("Broadcasting to")} ${targets.length} ${t("chats")}…`),
    { parse_mode: "HTML" },
  );
  const chatId = ctx.chat?.id;
  let ok = 0;
  let fail = 0;
  for (const target of targets) {
    try {
      await ctx.api.sendMessage(target, text);
      ok++;
    } catch (error) {
      fail++;
      console.warn("Broadcast failed for", target, error instanceof Error ? error.message : error);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (chatId !== undefined) {
    await ctx.api
      .editMessageText(
        chatId,
        status.message_id,
        quote(
          `📣 ${t("Broadcast done")}: ${ok} ${t("sent")}, ${fail} ${t("failed")} (${targets.length} ${t("total")}).`,
        ),
        { parse_mode: "HTML" },
      )
      .catch(() => undefined);
  }
}

async function broadcastMessage(ctx: Context): Promise<void> {
  const message = ctx.message;
  if (!message) return;
  const sourceChatId = ctx.chat?.id;
  if (sourceChatId === undefined) return;
  const targets = broadcastTargets();
  if (targets.length === 0) {
    await ctx.reply(quote(t("No known chats yet. Users must start the bot first.")), {
      parse_mode: "HTML",
    });
    return;
  }
  const status = await ctx.reply(
    quote(`📣 ${t("Broadcasting to")} ${targets.length} ${t("chats")}…`),
    { parse_mode: "HTML" },
  );
  let ok = 0;
  let fail = 0;
  for (const target of targets) {
    try {
      await ctx.api.copyMessage(target, sourceChatId, message.message_id);
      ok++;
    } catch (error) {
      fail++;
      console.warn("Broadcast failed for", target, error instanceof Error ? error.message : error);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await ctx.api
    .editMessageText(
      sourceChatId,
      status.message_id,
      quote(
        `📣 ${t("Broadcast done")}: ${ok} ${t("sent")}, ${fail} ${t("failed")} (${targets.length} ${t("total")}).`,
      ),
      { parse_mode: "HTML" },
    )
    .catch(() => undefined);
}

bot.command("broadcast", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply(quote(t("This command is for the bot owner only.")), { parse_mode: "HTML" });
    return;
  }
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (payload) {
    await broadcastText(ctx, payload);
    return;
  }
  if (ctx.from) {
    clearNewInput(ctx.from.id);
    broadcastPending.add(ctx.from.id);
  }
  await ctx.reply(
    quote(
      `${t("Broadcast mode on.")}\n${t("Send the next message (text, photo, video, document, any file, with or without caption) and I will send it to all known users, groups and channels.")}`,
    ),
    { parse_mode: "HTML" },
  );
});

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

bot.command("start", async (ctx) => {
  const from = ctx.from;
  if (from) {
    const existing = await one<Record<string, unknown>>("SELECT id FROM users WHERE id = ?", [from.id]).catch(
      () => undefined,
    );
    await ensureUser(from.id, from.username).catch(() => undefined);
    const payload = ctx.match?.trim() ?? "";
    if (payload.startsWith("ref_")) {
      const inviterId = Number(payload.slice(4));
      if (!existing && Number.isSafeInteger(inviterId) && inviterId > 0) {
        await recordReferral(from.id, inviterId).catch(() => undefined);
      }
    }
  }
  if (!(await guard(ctx))) return;
  await sendMenu(ctx);
});

bot.command("help", async (ctx) => {
  if (!(await guard(ctx))) return;
  await sendMenu(ctx);
});

bot.command("menu", async (ctx) => {
  if (!(await guard(ctx))) return;
  await sendMenu(ctx);
});

bot.command("mail", async (ctx) => {
  if (!(await guard(ctx))) return;
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  clearNewInput(userId);
  await ctx.reply(mailCaption(userId), {
    parse_mode: "HTML",
    reply_markup: mailKeyboard(getPrefs(userId), getMail(userId) !== undefined),
  });
});

bot.command(["tasks", "task"], async (ctx) => {
  if (!(await guard(ctx))) return;
  if (ctx.from) clearNewInput(ctx.from.id);
  await showTasksEntry(ctx);
});

bot.command("payout", async (ctx) => {
  if (!(await guard(ctx))) return;
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  clearNewInput(userId);
  await sendCard(ctx, payoutHtml(await getPayout(userId)), payoutKeyboard());
});

bot.command("app", async (ctx) => {
  if (!(await guard(ctx))) return;
  if (!appUrl) {
    await ctx.reply(quote(t("The Mini App works when the bot runs on its hosted link.")), {
      parse_mode: "HTML",
      reply_markup: menuKeyboard(),
    });
    return;
  }
  const keyboard = new InlineKeyboard();
  keyboard.webApp(`📱 ${t("Open App")}`, appUrl).row();
  keyboard.text(`⬅️ ${t("Menu")}`, "menu");
  await sendCard(
    ctx,
    `🚀 <b>${t("Task & Gmail Bot App")}</b>\n\n${quote(
      t("Open the app to see Home, Tasks, Refer and Wallet & Profile in one place."),
    )}`,
    keyboard,
  );
});

bot.command("admin", async (ctx) => {
  if (!(await guard(ctx))) return;
  if (!isAdmin(ctx)) {
    await ctx.reply(quote(t("This command is for the bot owner only.")), { parse_mode: "HTML" });
    return;
  }
  if (ctx.from) clearNewInput(ctx.from.id);
  await showAdminHome(ctx);
});

bot.command(["addtask", "newtask"], async (ctx) => {
  if (!(await guard(ctx))) return;
  if (!isAdmin(ctx)) {
    await ctx.reply(quote(t("This command is for the bot owner only.")), { parse_mode: "HTML" });
    return;
  }
  if (!ctx.from) return;
  clearNewInput(ctx.from.id);
  taskAdminDraft.set(ctx.from.id, { step: "title" });
  await sendCard(ctx, adminTitlePromptHtml(), adminDraftKeyboard());
});

// ---------------------------------------------------------------------------
// Gmail generator
// ---------------------------------------------------------------------------

function mailKinds(prefs: MailPrefs): EmailKind[] {
  const kinds: EmailKind[] = [];
  if (prefs.plus) kinds.push("plusGmail");
  if (prefs.dot) kinds.push("dotGmail");
  if (prefs.googlemail) kinds.push("googleMail");
  if (prefs.custom) kinds.push("domain");
  return kinds;
}

function mailCaption(userId: number): string {
  const account = getMail(userId);
  return mailPanelHtml(getPrefs(userId), account, account ? mailMinutesLeft(account) : 0);
}

bot.callbackQuery("menu", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, menuHtml(), menuKeyboardFor());
});

bot.callbackQuery("menu:mail", async (ctx) => {
  const userId = ctx.from.id;
  clearNewInput(userId);
  await ctx.answerCallbackQuery();
  await showCard(ctx, mailCaption(userId), mailKeyboard(getPrefs(userId), getMail(userId) !== undefined));
});

bot.callbackQuery("mail:new", async (ctx) => {
  const userId = ctx.from.id;
  clearNewInput(userId);
  await ctx.answerCallbackQuery({ text: `⏳ ${t("Creating a new address")}…` });
  const prefs = getPrefs(userId);
  try {
    const address = await mailer.generate(mailKinds(prefs));
    putMail(userId, address, address);
    inboxCache.delete(userId);
    await showCard(ctx, mailCaption(userId), mailKeyboard(prefs, true));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Could not generate an address:", message);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not create an address")}: ${escapeHtml(message)}`),
      mailKeyboard(prefs, getMail(userId) !== undefined),
    );
  }
});

bot.callbackQuery(/^mail:opt:(plus|dot|googlemail|custom)$/, async (ctx) => {
  const userId = ctx.from.id;
  const key = String(ctx.match[1] ?? "");
  const prefs = getPrefs(userId);
  if (key === "plus") prefs.plus = !prefs.plus;
  if (key === "dot") prefs.dot = !prefs.dot;
  if (key === "googlemail") prefs.googlemail = !prefs.googlemail;
  if (key === "custom") prefs.custom = !prefs.custom;
  setPrefs(userId, prefs);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Saved")}` });
  await showCard(ctx, mailCaption(userId), mailKeyboard(prefs, getMail(userId) !== undefined));
});

bot.callbackQuery("mail:inbox", async (ctx) => {
  const userId = ctx.from.id;
  const account = getMail(userId);
  if (!account) {
    await ctx.answerCallbackQuery({ text: t("Create an address first"), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({ text: `⏳ ${t("Loading the inbox")}…` });
  try {
    const messages = await mailer.inbox(account.address);
    inboxCache.set(userId, messages);
    await showCard(ctx, inboxHtml(account, messages), inboxKeyboard(messages));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Could not load the inbox:", message);
    await sendCard(
      ctx,
      quote(`⚠️ ${t("Could not load the inbox")}: ${escapeHtml(message)}`),
      readKeyboard(),
    );
  }
});

bot.callbackQuery(/^mail:read:(\d+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const account = getMail(userId);
  if (!account) {
    await ctx.answerCallbackQuery({ text: t("Create an address first"), show_alert: true });
    return;
  }
  const index = Number(ctx.match[1] ?? -1);
  const item = (inboxCache.get(userId) ?? [])[index];
  if (!item) {
    await ctx.answerCallbackQuery({ text: t("Refresh the inbox first"), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({ text: `⏳ ${t("Opening")}…` });
  try {
    const full = await mailer.message(item.id);
    const body = htmlToText(full.content).slice(0, 3500);
    const header = [
      `📩 <b>${escapeHtml(full.subject.trim() || t("no subject"))}</b>`,
      `${t("From")}: ${escapeHtml(full.from.trim())}${full.time ? ` · ${escapeHtml(full.time)}` : ""}`,
    ].join("\n");
    await sendCard(
      ctx,
      [header, "", quote(`<pre>${escapeHtml(body || t("This message has no readable text."))}</pre>`)].join("\n"),
      readKeyboard(),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Could not open the message:", message);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not open the message")}: ${escapeHtml(message)}`),
      readKeyboard(),
    );
  }
});

// ---------------------------------------------------------------------------
// Tasks: user flow
// ---------------------------------------------------------------------------

async function showTasksEntry(ctx: Context): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  if (!(await hasAcceptedRules(userId))) {
    await showCard(ctx, taskRulesHtml(), taskRulesKeyboard());
    return;
  }
  const tasks = await listActiveTasks();
  const payout = await getPayout(userId);
  await showCard(ctx, tasksListHtml(tasks, payout), tasksListKeyboard(tasks));
}

async function openTask(ctx: Context, taskId: number): Promise<void> {
  const task = await getTask(taskId);
  if (!task || !task.active) {
    await sendCard(ctx, quote(`✖ ${t("This task is no longer open.")}`), taskBackKeyboard());
    return;
  }
  const userId = ctx.from?.id;
  const sub = userId !== undefined ? await latestSubmissionFor(userId, taskId) : undefined;
  const caption = taskCardHtml(task, sub?.status);
  const keyboard = taskCardKeyboard(task);
  if (task.imageFileId) {
    await dropLastCard(ctx);
    try {
      const sent = await ctx.replyWithPhoto(task.imageFileId, {
        caption,
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
      lastCard.set(sent.chat.id, sent.message_id);
      return;
    } catch (error) {
      console.warn("Could not send the task photo, sending text:", error instanceof Error ? error.message : error);
    }
  }
  await showCard(ctx, caption, keyboard);
}

async function startTaskSubmit(ctx: Context, taskId: number): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  const task = await getTask(taskId);
  if (!task || !task.active) {
    await sendCard(ctx, quote(`✖ ${t("This task is no longer open.")}`), taskBackKeyboard());
    return;
  }
  if (!(await hasAcceptedRules(userId))) {
    taskResume.set(userId, taskId);
    await showCard(ctx, taskRulesHtml(), taskRulesKeyboard());
    return;
  }
  const block = await taskSubmitBlock(userId, task);
  if (block) {
    const emoji = block.code === "pending" ? "⏳" : block.code === "approved" ? "✅" : "✖";
    await sendCard(ctx, quote(`${emoji} ${t(block.error)}`), taskBackKeyboard());
    return;
  }
  const payout = await getPayout(userId);
  if (!payout) {
    taskResume.set(userId, taskId);
    await sendCard(ctx, payoutHtml(), payoutKeyboard());
    return;
  }
  taskSubmitWaiting.set(userId, taskId);
  await showCard(ctx, taskSubmitPromptHtml(task), taskSubmitKeyboard(taskId));
}

async function handleTaskScreenshot(ctx: Context, fileId: string, note?: string): Promise<void> {
  const from = ctx.from;
  if (!from) return;
  const taskId = taskSubmitWaiting.get(from.id);
  if (taskId === undefined) return;
  taskSubmitWaiting.delete(from.id);

  const task = await getTask(taskId);
  if (!task || !task.active) {
    await sendCard(ctx, quote(`✖ ${t("This task is no longer open.")}`), taskBackKeyboard());
    return;
  }
  if (!(await hasAcceptedRules(from.id))) {
    taskResume.set(from.id, taskId);
    await sendCard(ctx, taskRulesHtml(), taskRulesKeyboard());
    return;
  }
  const payout = await getPayout(from.id);
  if (!payout) {
    taskResume.set(from.id, taskId);
    await sendCard(ctx, payoutHtml(), payoutKeyboard());
    return;
  }
  const block = await taskSubmitBlock(from.id, task);
  if (block) {
    const emoji = block.code === "pending" ? "⏳" : block.code === "approved" ? "✅" : "✖";
    await sendCard(ctx, quote(`${emoji} ${t(block.error)}`), taskBackKeyboard());
    return;
  }

  const cleanNote = (note ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
  const subId = await createSubmission({
    taskId,
    userId: from.id,
    username: from.username ? `@${from.username}` : from.first_name,
    screenshotFileId: fileId,
    note: cleanNote,
  });
  const sub = await getSubmission(subId);
  await sendCard(ctx, taskSubmittedHtml(task), taskBackKeyboard());

  if (!sub) return;
  const admins = adminIds();
  if (admins.length === 0) {
    console.warn("A task submission is waiting, but no admin chat id is configured.");
    return;
  }
  await notifyAdminsReview(bot, admins, sub);
}

async function startPayout(ctx: Context, method: PayoutMethod): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  if (method === "bank") {
    payoutDraft.set(userId, { method, step: "bankName" });
    await showCard(ctx, payoutPromptHtml("bankName"), taskCancelKeyboard());
    return;
  }
  payoutDraft.set(userId, { method, step: "address" });
  await showCard(ctx, payoutPromptHtml(method), taskCancelKeyboard());
}

async function finishPayout(ctx: Context, userId: number): Promise<void> {
  const resume = taskResume.get(userId);
  if (resume !== undefined) {
    taskResume.delete(userId);
    await startTaskSubmit(ctx, resume);
    return;
  }
  const payout = await getPayout(userId);
  if (payout) await sendCard(ctx, payoutSavedHtml(payout), payoutSavedKeyboard());
}

async function handlePayoutText(ctx: Context, text: string): Promise<void> {
  const from = ctx.from;
  if (!from) return;
  const draft = payoutDraft.get(from.id);
  if (!draft) return;

  if (draft.step === "bankName") {
    const value = text.replace(/\s+/g, " ").trim();
    if (value.length < 2 || value.length > 60) {
      await sendCard(ctx, quote(`✖ ${t("Send the name of your bank, between 2 and 60 letters.")}`), taskCancelKeyboard());
      return;
    }
    draft.bankName = value;
    draft.step = "accountNumber";
    await sendCard(ctx, payoutPromptHtml("accountNumber"), taskCancelKeyboard());
    return;
  }
  if (draft.step === "accountNumber") {
    const value = text.replace(/[\s-]+/g, "");
    if (!/^\d{10}$/.test(value)) {
      await sendCard(ctx, quote(`✖ ${t("Send a 10-digit Nigeria account number.")}`), taskCancelKeyboard());
      return;
    }
    draft.accountNumber = value;
    draft.step = "accountName";
    await sendCard(ctx, payoutPromptHtml("accountName"), taskCancelKeyboard());
    return;
  }
  if (draft.step === "accountName") {
    const value = text.replace(/\s+/g, " ").trim();
    if (value.length < 2 || value.length > 80) {
      await sendCard(ctx, quote(`✖ ${t("Send the full name on the bank account.")}`), taskCancelKeyboard());
      return;
    }
    await savePayout({
      userId: from.id,
      method: "bank",
      bankName: draft.bankName ?? "",
      accountNumber: draft.accountNumber ?? "",
      accountName: value,
      updatedAt: Date.now(),
    });
    payoutDraft.delete(from.id);
    await finishPayout(ctx, from.id);
    return;
  }

  const value = text.trim();
  if (draft.method === "minipay") {
    if (!/^0x[a-fA-F0-9]{40}$/.test(value)) {
      await sendCard(
        ctx,
        quote(`✖ ${t("Send a MiniPay wallet address that starts with 0x. It has 42 characters.")}`),
        taskCancelKeyboard(),
      );
      return;
    }
    await savePayout({ userId: from.id, method: "minipay", walletAddress: value, updatedAt: Date.now() });
  } else {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) {
      await sendCard(
        ctx,
        quote(`✖ ${t("Send a USDT TRC20 wallet address. It starts with T and has 34 characters.")}`),
        taskCancelKeyboard(),
      );
      return;
    }
    await savePayout({ userId: from.id, method: "usdt", walletAddress: value, updatedAt: Date.now() });
  }
  payoutDraft.delete(from.id);
  await finishPayout(ctx, from.id);
}

// ---------------------------------------------------------------------------
// Tasks: admin flow
// ---------------------------------------------------------------------------

function validTaskLink(value: string): boolean {
  if (value.length > 500 || !/^https?:\/\/\S+$/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

async function requireAdminCallback(ctx: Context): Promise<boolean> {
  if (isAdmin(ctx)) return true;
  await ctx
    .answerCallbackQuery({ text: `🔒 ${t("This button is for the admin only.")}`, show_alert: true })
    .catch(() => undefined);
  return false;
}

async function showAdminHome(ctx: Context): Promise<void> {
  const [pendingSubs, pendingTasks, pendingItems, pendingWithdrawals, tasks] = await Promise.all([
    countPendingSubmissions(),
    countPendingUserTasks(),
    countPendingItems(),
    countPendingWithdrawals(),
    listAllTasks(),
  ]);
  const counts = {
    pendingSubs,
    pendingTasks,
    pendingItems,
    pendingWithdrawals,
    taskCount: tasks.length,
  };
  await showCard(ctx, adminHtml(counts), adminKeyboard(counts));
}

async function showAdminTasks(ctx: Context): Promise<void> {
  const tasks = await listAllTasks();
  await showCard(ctx, adminTasksHtml(tasks), adminTasksKeyboard(tasks));
}

async function showAdminTaskConfirm(ctx: Context, draft: TaskDraft): Promise<void> {
  if (
    !draft.title ||
    !draft.description ||
    !draft.instructions ||
    !draft.proof ||
    draft.slotsTotal === undefined ||
    draft.rewardAmount === undefined ||
    draft.rewardCurrency === undefined
  ) {
    if (ctx.from) taskAdminDraft.delete(ctx.from.id);
    await showAdminHome(ctx);
    return;
  }
  draft.step = "link";
  await sendCard(
    ctx,
    adminConfirmHtml({
      title: draft.title,
      description: draft.description,
      instructions: draft.instructions,
      proof: draft.proof,
      imageFileId: draft.imageFileId,
      link: draft.link,
      slotsTotal: draft.slotsTotal,
      rewardLabel: formatReward(draft.rewardAmount, draft.rewardCurrency),
    }),
    adminConfirmKeyboard(),
  );
}

async function handleAdminDraftText(ctx: Context, draft: TaskDraft, text: string): Promise<void> {
  if (draft.step === "title") {
    const value = text.replace(/\s+/g, " ").trim();
    if (value.length < 2 || value.length > 80) {
      await sendCard(ctx, quote(`✖ ${t("Send a task name with 2 to 80 letters.")}`), adminDraftKeyboard());
      return;
    }
    draft.title = value;
    draft.step = "description";
    await sendCard(ctx, adminDescriptionPromptHtml(value), adminDraftKeyboard());
    return;
  }
  if (draft.step === "description") {
    const value = text.trim();
    if (value.length < 5 || value.length > 300) {
      await sendCard(ctx, quote(`✖ ${t("Send a task description with 5 to 300 letters.")}`), adminDraftKeyboard());
      return;
    }
    draft.description = value;
    draft.step = "image";
    await sendCard(ctx, adminImagePromptHtml(), adminSkipKeyboard());
    return;
  }
  if (draft.step === "image") {
    if (/^skip$/i.test(text)) {
      draft.step = "instructions";
      await sendCard(ctx, adminInstructionsPromptHtml(), adminDraftKeyboard());
      return;
    }
    await sendCard(ctx, quote(`✖ ${t("Send a photo, or tap Skip.")}`), adminSkipKeyboard());
    return;
  }
  if (draft.step === "instructions") {
    const value = text.trim();
    if (value.length < 5) {
      await sendCard(ctx, quote(`✖ ${t("Write the instructions for the user.")}`), adminDraftKeyboard());
      return;
    }
    if (value.length > 500 || value.split("\n").length > 20) {
      await sendCard(ctx, quote(`✖ ${t("Too long. Use up to 500 letters and 20 lines.")}`), adminDraftKeyboard());
      return;
    }
    draft.instructions = value;
    draft.step = "slots";
    await sendCard(ctx, adminSlotsPromptHtml(), adminDraftKeyboard());
    return;
  }
  if (draft.step === "slots") {
    const value = text.replace(/[\s,]+/g, "");
    const slots = Number(value);
    if (!/^\d+$/.test(value) || !Number.isInteger(slots) || slots < 1 || slots > 100000) {
      await sendCard(ctx, quote(`✖ ${t("Send a whole number from 1 to 100000.")}`), adminDraftKeyboard());
      return;
    }
    draft.slotsTotal = slots;
    draft.step = "proof";
    await sendCard(ctx, adminProofPromptHtml(), adminDraftKeyboard());
    return;
  }
  if (draft.step === "proof") {
    const value = text.trim();
    if (value.length < 5 || value.length > 300) {
      await sendCard(ctx, quote(`✖ ${t("Say what the user must send as proof (5 to 300 letters).")}`), adminDraftKeyboard());
      return;
    }
    draft.proof = value;
    draft.step = "reward";
    await sendCard(ctx, adminRewardPromptHtml(), adminDraftKeyboard());
    return;
  }
  if (draft.step === "reward") {
    const reward = parseReward(text);
    if (!reward) {
      await sendCard(ctx, quote(`✖ ${t("Send the reward like 500 NGN or 2 USD.")}`), adminDraftKeyboard());
      return;
    }
    draft.rewardAmount = reward.amount;
    draft.rewardCurrency = reward.currency;
    draft.step = "link";
    await sendCard(ctx, adminLinkPromptHtml(), adminSkipKeyboard());
    return;
  }
  if (draft.step === "link") {
    const value = text.trim();
    if (/^skip$/i.test(value)) {
      draft.link = undefined;
      await showAdminTaskConfirm(ctx, draft);
      return;
    }
    if (!validTaskLink(value)) {
      await sendCard(
        ctx,
        quote(`✖ ${t("Send a link that starts with http:// or https://, or tap Skip.")}`),
        adminSkipKeyboard(),
      );
      return;
    }
    draft.link = value;
    await showAdminTaskConfirm(ctx, draft);
  }
}

async function editReviewCard(ctx: Context, caption: string): Promise<void> {
  try {
    const message = ctx.callbackQuery?.message;
    if (message && "photo" in message && message.photo) {
      await ctx.editMessageCaption({
        caption,
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard(),
      });
      return;
    }
    await ctx.editMessageText(caption, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard(),
    });
  } catch (error) {
    if (!isUnmodified(error)) {
      console.warn("Could not update the review card:", error instanceof Error ? error.message : error);
    }
  }
}

// User task buttons ---------------------------------------------------------

bot.callbackQuery("menu:tasks", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showTasksEntry(ctx);
});

bot.callbackQuery("task:list", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showTasksEntry(ctx);
});

bot.callbackQuery("task:agree", async (ctx) => {
  const userId = ctx.from.id;
  const resume = taskResume.get(userId);
  await acceptRules(userId);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Thank you. Follow the rules.")}` });
  clearNewInput(userId);
  if (resume !== undefined) {
    await startTaskSubmit(ctx, resume);
  } else {
    await showTasksEntry(ctx);
  }
});

bot.callbackQuery(/^task:open:(\d+)$/, async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await openTask(ctx, Number(ctx.match[1] ?? 0));
});

bot.callbackQuery(/^task:submit:(\d+)$/, async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await startTaskSubmit(ctx, Number(ctx.match[1] ?? 0));
});

bot.callbackQuery("task:mine", async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCallbackQuery();
  const rows = await listUserSubmissions(userId);
  await showCard(ctx, mySubmissionsHtml(rows), mySubmissionsKeyboard());
});

bot.callbackQuery("task:payout", async (ctx) => {
  await ctx.answerCallbackQuery();
  const payout = await getPayout(ctx.from.id);
  await showCard(ctx, payoutHtml(payout), payoutKeyboard());
});

bot.callbackQuery(/^task:payout:(bank|minipay|usdt)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await startPayout(ctx, ctx.match[1] as PayoutMethod);
});

bot.callbackQuery("task:cancel", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `✖ ${t("Cancelled")}` });
  await showCard(ctx, menuHtml(), menuKeyboardFor());
});

// Admin task buttons --------------------------------------------------------

bot.callbackQuery("adm:home", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showAdminHome(ctx);
});

bot.callbackQuery("adm:add", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  clearNewInput(ctx.from.id);
  taskAdminDraft.set(ctx.from.id, { step: "title" });
  await ctx.answerCallbackQuery();
  await sendCard(ctx, adminTitlePromptHtml(), adminDraftKeyboard());
});

bot.callbackQuery("adm:cancel", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `✖ ${t("Cancelled")}` });
  await showAdminHome(ctx);
});

bot.callbackQuery("adm:skip", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const draft = taskAdminDraft.get(ctx.from.id);
  if (!draft) {
    await ctx.answerCallbackQuery({ text: t("No task in progress."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  if (draft.step === "image") {
    draft.step = "instructions";
    await showCard(ctx, adminInstructionsPromptHtml(), adminDraftKeyboard());
    return;
  }
  if (draft.step === "link") {
    draft.link = undefined;
    await showAdminTaskConfirm(ctx, draft);
    return;
  }
  await showCard(ctx, adminImagePromptHtml(), adminSkipKeyboard());
});

bot.callbackQuery("adm:publish", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const draft = taskAdminDraft.get(ctx.from.id);
  if (
    !draft?.title ||
    !draft.description ||
    !draft.instructions ||
    !draft.proof ||
    draft.slotsTotal === undefined ||
    draft.rewardAmount === undefined ||
    draft.rewardCurrency === undefined
  ) {
    await ctx.answerCallbackQuery({ text: t("Start again with Add task."), show_alert: true });
    return;
  }
  const id = await createTask({
    title: draft.title,
    description: draft.description,
    instructions: draft.instructions,
    proof: draft.proof,
    slotsTotal: draft.slotsTotal,
    imageFileId: draft.imageFileId,
    link: draft.link,
    rewardAmount: draft.rewardAmount,
    rewardCurrency: draft.rewardCurrency,
    reviewStatus: "approved",
    active: true,
  });
  taskAdminDraft.delete(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Task published")}` });
  await sendCard(ctx, taskPublishedHtml(id, draft.title), adminDoneKeyboard());
});

bot.callbackQuery("adm:list", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  await ctx.answerCallbackQuery();
  await showAdminTasks(ctx);
});

bot.callbackQuery(/^adm:toggle:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const task = await getTask(id);
  if (!task) {
    await ctx.answerCallbackQuery({ text: t("Task not found."), show_alert: true });
    return;
  }
  await setTaskActive(id, !task.active);
  await ctx.answerCallbackQuery({ text: task.active ? `⏸ ${t("Task paused")}` : `▶️ ${t("Task open")}` });
  await showAdminTasks(ctx);
});

bot.callbackQuery(/^adm:del:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const result = await deleteTask(Number(ctx.match[1] ?? 0));
  if (result === "missing") {
    await ctx.answerCallbackQuery({ text: t("Task not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({
    text:
      result === "paused"
        ? t("This task has submissions, so it was paused instead.")
        : `🗑 ${t("Task deleted")}`,
  });
  await showAdminTasks(ctx);
});

bot.callbackQuery("adm:pending", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  await ctx.answerCallbackQuery();
  const subs = await listPendingSubmissions();
  await showCard(ctx, adminPendingHtml(subs), adminPendingKeyboard(subs));
});

async function sendReviewCard(ctx: Context, sub: SubmissionView): Promise<void> {
  const payout = await getPayout(sub.userId);
  const caption = reviewCardHtml(sub, payout, sub.status, sub.reviewNote);
  const keyboard = reviewKeyboard(sub.id, sub.status);
  const pending = sub.status === "pending";
  try {
    await ctx.replyWithPhoto(sub.screenshotFileId, {
      caption,
      parse_mode: "HTML",
      ...(pending ? { reply_markup: keyboard } : {}),
    });
  } catch (error) {
    console.warn("Could not send the review photo, sending text:", error instanceof Error ? error.message : error);
    await ctx.reply(caption, {
      parse_mode: "HTML",
      ...(pending ? { reply_markup: keyboard } : {}),
    });
  }
}

bot.callbackQuery(/^adm:view:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const sub = await getSubmission(Number(ctx.match[1] ?? 0));
  if (!sub) {
    await ctx.answerCallbackQuery({ text: t("Submission not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  await sendReviewCard(ctx, sub);
});

async function dmUser(userId: number, html: string, keyboard?: InlineKeyboard): Promise<void> {
  try {
    await bot.api.sendMessage(userId, html, {
      parse_mode: "HTML",
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  } catch (error) {
    console.warn(
      `Could not message user ${userId}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

async function replyPhotoOrText(
  ctx: Context,
  photoFileId: string | undefined,
  html: string,
  keyboard?: InlineKeyboard,
): Promise<void> {
  if (photoFileId) {
    try {
      await ctx.replyWithPhoto(photoFileId, {
        caption: html,
        parse_mode: "HTML",
        ...(keyboard ? { reply_markup: keyboard } : {}),
      });
      return;
    } catch (error) {
      console.warn("Could not send the photo, sending text:", error instanceof Error ? error.message : error);
    }
  }
  await ctx.reply(html, {
    parse_mode: "HTML",
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
}

bot.callbackQuery(/^task:ok:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const sub = await getSubmission(Number(ctx.match[1] ?? 0));
  if (!sub) {
    await ctx.answerCallbackQuery({ text: t("Submission not found."), show_alert: true });
    return;
  }
  if (sub.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This submission was already reviewed."), show_alert: true });
    return;
  }
  const result = await approveSubmission(sub.id);
  const updated = result.sub ?? sub;
  const payout = await getPayout(sub.userId);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Accepted")}` });
  await editReviewCard(ctx, reviewCardHtml(updated, payout, "approved"));
  await dmUser(
    sub.userId,
    taskAcceptedUserHtml(
      updated.taskTitle,
      formatReward(updated.taskRewardAmount, updated.taskRewardCurrency),
      payout ? payoutLabel(payout) : "",
    ),
    taskBackKeyboard(),
  );
});

bot.callbackQuery(/^task:no:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const sub = await getSubmission(Number(ctx.match[1] ?? 0));
  if (!sub) {
    await ctx.answerCallbackQuery({ text: t("Submission not found."), show_alert: true });
    return;
  }
  if (sub.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This submission was already reviewed."), show_alert: true });
    return;
  }
  const updated = (await rejectSubmission(sub.id)) ?? sub;
  const payout = await getPayout(sub.userId);
  await ctx.answerCallbackQuery({ text: `❌ ${t("Rejected")}` });
  await editReviewCard(ctx, reviewCardHtml(updated, payout, "rejected"));
  await dmUser(sub.userId, taskRejectedUserHtml(updated.taskTitle), taskBackKeyboard());
  adminReasonPending.set(ctx.from.id, { kind: "sub", id: sub.id });
  await ctx
    .reply(
      quote(
        `${t("Rejection saved.")}\n${t("Send the reason now and I will send it to the user. Send /skip for no reason.")}`,
      ),
      { parse_mode: "HTML" },
    )
    .catch(() => undefined);
});

// Admin: user-created tasks ------------------------------------------------

bot.callbackQuery("adm:utasks", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  await ctx.answerCallbackQuery();
  const tasks = await listPendingUserTasks();
  await showCard(ctx, adminPendingUserTasksHtml(tasks), adminPendingUserTasksKeyboard(tasks));
});

bot.callbackQuery(/^adm:utview:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const task = await getTask(Number(ctx.match[1] ?? 0));
  if (!task || task.creatorId <= 0) {
    await ctx.answerCallbackQuery({ text: t("Task not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  await replyPhotoOrText(
    ctx,
    task.imageFileId,
    userTaskReviewHtml(task),
    task.reviewStatus === "pending" ? userTaskReviewKeyboard(task.id) : undefined,
  );
});

bot.callbackQuery(/^utask:ok:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const task = await getTask(id);
  if (!task || task.reviewStatus !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This task was already reviewed."), show_alert: true });
    return;
  }
  const updated = await approveUserTask(id);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Task approved")}` });
  await editReviewCard(
    ctx,
    quote(`✅ <b>${t("Task approved")}</b>\n\n#${id} ${escapeHtml(task.title)}\n${t("Users can now see it in Tasks.")}`),
  );
  if (updated) await dmUser(task.creatorId, userTaskApprovedCreatorHtml(updated), menuKeyboardFor());
});

bot.callbackQuery(/^utask:no:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const task = await getTask(id);
  if (!task || task.reviewStatus !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This task was already reviewed."), show_alert: true });
    return;
  }
  const updated = await rejectUserTask(id);
  await ctx.answerCallbackQuery({ text: `❌ ${t("Rejected")}` });
  await editReviewCard(
    ctx,
    quote(`❌ <b>${t("Task rejected")}</b>\n\n#${id} ${escapeHtml(task.title)}\n${t("The money was returned to the creator.")}`),
  );
  if (updated) await dmUser(task.creatorId, userTaskRejectedCreatorHtml(updated), menuKeyboardFor());
  adminReasonPending.set(ctx.from.id, { kind: "task", id });
  await ctx
    .reply(
      quote(
        `${t("Rejection saved and money returned.")}\n${t("Send the reason now and I will send it to the creator. Send /skip for no reason.")}`,
      ),
      { parse_mode: "HTML" },
    )
    .catch(() => undefined);
});

bot.callbackQuery(/^adm:end:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const { task, refund } = await endTaskWithRefund(id);
  if (!task) {
    await ctx.answerCallbackQuery({ text: t("Task not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({
    text: refund > 0 ? `⏹ ${t("Task ended. Returned")} ${formatReward(refund, "NGN")}` : `⏹ ${t("Task ended")}`,
  });
  if (task.creatorId > 0) {
    const updated = (await getTask(id)) ?? task;
    await dmUser(task.creatorId, userTaskEndedCreatorHtml(updated, refund), menuKeyboardFor());
  }
  await showAdminTasks(ctx);
});

// Admin: store items -------------------------------------------------------

bot.callbackQuery("adm:items", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  await ctx.answerCallbackQuery();
  const items = await listPendingItems();
  await showCard(ctx, adminPendingItemsHtml(items), adminPendingItemsKeyboard(items));
});

bot.callbackQuery(/^adm:itemview:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const item = await getItem(Number(ctx.match[1] ?? 0));
  if (!item) {
    await ctx.answerCallbackQuery({ text: t("Item not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  await replyPhotoOrText(
    ctx,
    item.imageFileId,
    itemReviewHtml(item),
    item.status === "pending" ? itemReviewKeyboard(item.id) : undefined,
  );
});

bot.callbackQuery(/^item:ok:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const item = await getItem(id);
  if (!item || item.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This item was already reviewed."), show_alert: true });
    return;
  }
  const updated = await approveItem(id);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Item approved")}` });
  await editReviewCard(
    ctx,
    quote(`✅ <b>${t("Item approved")}</b>\n\n#${id} ${escapeHtml(item.title)}\n${t("It is now on sale in the store.")}`),
  );
  if (updated) await dmUser(item.sellerId, itemApprovedSellerHtml(updated), menuKeyboardFor());
});

bot.callbackQuery(/^item:no:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const item = await getItem(id);
  if (!item || item.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This item was already reviewed."), show_alert: true });
    return;
  }
  const updated = await rejectItem(id);
  await ctx.answerCallbackQuery({ text: `❌ ${t("Rejected")}` });
  await editReviewCard(
    ctx,
    quote(`❌ <b>${t("Item rejected")}</b>\n\n#${id} ${escapeHtml(item.title)}`),
  );
  if (updated) await dmUser(item.sellerId, itemRejectedSellerHtml(updated), menuKeyboardFor());
  adminReasonPending.set(ctx.from.id, { kind: "item", id });
  await ctx
    .reply(
      quote(
        `${t("Rejection saved.")}\n${t("Send the reason now and I will send it to the seller. Send /skip for no reason.")}`,
      ),
      { parse_mode: "HTML" },
    )
    .catch(() => undefined);
});

// Admin: withdrawal requests -----------------------------------------------

bot.callbackQuery("adm:withdrawals", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  await ctx.answerCallbackQuery();
  const rows = await listPendingWithdrawals();
  await showCard(ctx, adminPendingWithdrawalsHtml(rows), adminPendingWithdrawalsKeyboard(rows));
});

bot.callbackQuery(/^adm:wdview:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const w = await getWithdrawal(Number(ctx.match[1] ?? 0));
  if (!w) {
    await ctx.answerCallbackQuery({ text: t("Request not found."), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  const payout = await getPayout(w.userId);
  await ctx.reply(withdrawalReviewHtml(w, payout), {
    parse_mode: "HTML",
    ...(w.status === "pending" ? { reply_markup: withdrawalReviewKeyboard(w.id) } : {}),
  });
});

bot.callbackQuery(/^wd:ok:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const w = await getWithdrawal(id);
  if (!w || w.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This request was already reviewed."), show_alert: true });
    return;
  }
  const updated = await approveWithdrawal(id);
  await ctx.answerCallbackQuery({ text: `✅ ${t("Marked paid")}` });
  await editReviewCard(
    ctx,
    quote(`✅ <b>${t("Withdrawal paid")}</b>\n\n#${id} ${escapeHtml(formatReward(w.amount, w.currency))}\n${t("The user was told.")}`),
  );
  if (updated) {
    const payout = await getPayout(w.userId);
    await dmUser(w.userId, withdrawalPaidUserHtml(updated, payout), menuKeyboardFor());
  }
});

bot.callbackQuery(/^wd:no:(\d+)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const id = Number(ctx.match[1] ?? 0);
  const w = await getWithdrawal(id);
  if (!w || w.status !== "pending") {
    await ctx.answerCallbackQuery({ text: t("This request was already reviewed."), show_alert: true });
    return;
  }
  const updated = await rejectWithdrawal(id);
  await ctx.answerCallbackQuery({ text: `❌ ${t("Rejected")}` });
  await editReviewCard(
    ctx,
    quote(`❌ <b>${t("Withdrawal rejected")}</b>\n\n#${id} ${escapeHtml(formatReward(w.amount, w.currency))}\n${t("The money was returned to the user.")}`),
  );
  if (updated) await dmUser(w.userId, withdrawalRejectedUserHtml(updated), menuKeyboardFor());
  adminReasonPending.set(ctx.from.id, { kind: "wd", id });
  await ctx
    .reply(
      quote(
        `${t("Rejection saved and money returned.")}\n${t("Send the reason now and I will send it to the user. Send /skip for no reason.")}`,
      ),
      { parse_mode: "HTML" },
    )
    .catch(() => undefined);
});

// Admin: payout settings ---------------------------------------------------

bot.callbackQuery("adm:settings", async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  const settings = await getPayoutSettings();
  await showCard(ctx, adminSettingsHtml(settings.min, settings.max), adminSettingsKeyboard());
});

bot.callbackQuery(/^adm:set:(min|max)$/, async (ctx) => {
  if (!(await requireAdminCallback(ctx))) return;
  const kind = ctx.match[1] === "min" ? "min" : "max";
  clearNewInput(ctx.from.id);
  settingDraft.set(ctx.from.id, kind);
  await ctx.answerCallbackQuery();
  const settings = await getPayoutSettings();
  await showCard(
    ctx,
    adminSettingPromptHtml(kind, kind === "min" ? settings.min : settings.max),
    taskCancelKeyboard(),
  );
});

// ---------------------------------------------------------------------------
// Channel gate button
// ---------------------------------------------------------------------------

bot.callbackQuery("verify_join", async (ctx) => {
  const from = ctx.from;
  const status = await checkMembership(bot.api, config.channels, from.id);

  for (const failure of status.skipped) {
    console.warn(`Skipping join check for ${failure.channel.chatId}: ${failure.error}`);
  }

  if (!status.ok) {
    const missing = status.missing.map((channel) => t(channel.label)).join(", ");
    await ctx.answerCallbackQuery({
      text: `${t("Join first")}: ${missing}`,
      show_alert: true,
    });
    return;
  }

  await ctx.answerCallbackQuery({ text: `✅ ${t("Verified")}` });
  await ensureUser(from.id, from.username);

  try {
    if (ctx.callbackQuery.message?.photo) {
      await ctx.editMessageCaption({ caption: verifiedHtml(), parse_mode: "HTML" });
    } else {
      await ctx.editMessageText(verifiedHtml(), { parse_mode: "HTML" });
    }
  } catch {
    await ctx.reply(verifiedHtml(), { parse_mode: "HTML" });
  }
  await showCard(ctx, menuHtml(), menuKeyboardFor());
});

// ---------------------------------------------------------------------------
// Photos and text
// ---------------------------------------------------------------------------

bot.on("message:photo", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;
  if (!from) return;

  // Admin attaches a photo to the task being added.
  const adminDraft = isAdmin(ctx) ? taskAdminDraft.get(from.id) : undefined;
  if (adminDraft && adminDraft.step === "image") {
    const largest = ctx.message.photo[ctx.message.photo.length - 1];
    if (!largest) return;
    adminDraft.imageFileId = largest.file_id;
    adminDraft.step = "instructions";
    await sendCard(ctx, adminInstructionsPromptHtml(), adminDraftKeyboard());
    return;
  }

  // User sends the screenshot for a task.
  if (taskSubmitWaiting.has(from.id)) {
    const largest = ctx.message.photo[ctx.message.photo.length - 1];
    if (!largest) return;
    await handleTaskScreenshot(ctx, largest.file_id, ctx.message.caption);
    return;
  }

  await ctx.reply(
    quote(`${t("To send a screenshot, open Tasks first, choose a task and tap Submit.")}`),
    { parse_mode: "HTML", reply_markup: taskBackKeyboard() },
  );
});

bot.on("message:text", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    if (!ctx.message.text.trim().startsWith("/broadcast")) {
      await broadcastMessage(ctx);
      return;
    }
  }
  if (!(await guard(ctx))) return;
  const text = ctx.message.text.trim();

  // /cancel stops a task, payout or rejection-reason input.
  if (from && text === "/cancel") {
    const busy =
      taskAdminDraft.has(from.id) ||
      payoutDraft.has(from.id) ||
      taskSubmitWaiting.has(from.id) ||
      taskResume.has(from.id) ||
      adminReasonPending.has(from.id) ||
      settingDraft.has(from.id);
    if (busy) {
      clearNewInput(from.id);
      await sendCard(ctx, quote(`✖ ${t("Cancelled.")}`), taskBackKeyboard());
      return;
    }
  }

  // Admin adds a task step by step.
  const adminDraft = from && isAdmin(ctx) ? taskAdminDraft.get(from.id) : undefined;
  if (from && adminDraft && (text === "/skip" || !text.startsWith("/"))) {
    if (text === "/skip" && adminDraft.step !== "image" && adminDraft.step !== "link") {
      await sendCard(
        ctx,
        quote(`✖ ${t("Skip works only for the task photo and the task link.")}`),
        adminDraftKeyboard(),
      );
      return;
    }
    await handleAdminDraftText(ctx, adminDraft, text === "/skip" ? "skip" : text);
    return;
  }

  // Admin types the reason for a rejected submission, task, store item or withdrawal.
  if (from && isAdmin(ctx) && !adminDraft && adminReasonPending.has(from.id)) {
    const pending = adminReasonPending.get(from.id)!;
    if (text === "/skip" || !text.startsWith("/")) {
      adminReasonPending.delete(from.id);
      if (text === "/skip") {
        await ctx.reply(quote(t("No reason was sent to the user.")), { parse_mode: "HTML" });
        return;
      }
      const reason = text.replace(/\s+/g, " ").trim().slice(0, 300);
      if (pending.kind === "sub") {
        const sub = await getSubmission(pending.id);
        if (!sub) {
          await ctx.reply(quote(t("Submission not found.")), { parse_mode: "HTML" });
          return;
        }
        await setReviewNote(pending.id, reason);
        await dmUser(sub.userId, taskRejectedReasonHtml(sub.taskTitle, reason), taskBackKeyboard());
      } else if (pending.kind === "task") {
        const task = await getTask(pending.id);
        if (!task) {
          await ctx.reply(quote(t("Task not found.")), { parse_mode: "HTML" });
          return;
        }
        await setTaskReviewNote(pending.id, reason);
        await dmUser(task.creatorId, taskRejectedReasonHtml(task.title, reason), menuKeyboardFor());
      } else if (pending.kind === "item") {
        const item = await getItem(pending.id);
        if (!item) {
          await ctx.reply(quote(t("Item not found.")), { parse_mode: "HTML" });
          return;
        }
        await setItemNote(pending.id, reason);
        await dmUser(
          item.sellerId,
          [`❌ <b>${t("Item rejected")}</b>`, "", `<b>${escapeHtml(item.title)}</b>`, `<b>${t("Reason")}</b>: ${escapeHtml(reason)}`].join("\n"),
          menuKeyboardFor(),
        );
      } else {
        const w = await getWithdrawal(pending.id);
        if (!w) {
          await ctx.reply(quote(t("Request not found.")), { parse_mode: "HTML" });
          return;
        }
        await setWithdrawalNote(pending.id, reason);
        const updated = (await getWithdrawal(pending.id)) ?? w;
        await dmUser(w.userId, withdrawalRejectedUserHtml(updated), menuKeyboardFor());
      }
      await ctx.reply(quote(t("The reason was sent to the user.")), { parse_mode: "HTML" });
      return;
    }
    adminReasonPending.delete(from.id);
  }

  // Admin types a payout minimum or maximum.
  if (from && isAdmin(ctx) && !adminDraft && settingDraft.has(from.id)) {
    if (text.startsWith("/")) {
      settingDraft.delete(from.id);
    } else {
      const kind = settingDraft.get(from.id)!;
      const value = Number(text.replace(/[₦,\s]/g, ""));
      const error = await setPayoutLimit(kind, value);
      if (error) {
        await sendCard(ctx, quote(`✖ ${t(error)}`), taskCancelKeyboard());
        return;
      }
      settingDraft.delete(from.id);
      const settings = await getPayoutSettings();
      await showCard(ctx, adminSettingsHtml(settings.min, settings.max), adminSettingsKeyboard());
      return;
    }
  }

  // Payout details typing.
  if (from && payoutDraft.has(from.id)) {
    if (!text.startsWith("/")) {
      await handlePayoutText(ctx, text);
      return;
    }
    payoutDraft.delete(from.id);
  }

  // Waiting for a screenshot: plain text is not a screenshot.
  if (from && !text.startsWith("/") && taskSubmitWaiting.has(from.id)) {
    const taskId = taskSubmitWaiting.get(from.id)!;
    const task = await getTask(taskId);
    if (task) {
      await sendCard(ctx, taskSubmitPromptHtml(task), taskSubmitKeyboard(taskId));
    } else {
      taskSubmitWaiting.delete(from.id);
    }
    return;
  }

  if (text.startsWith("/")) {
    await ctx.reply(quote(t("Unknown command. Try /help.")), { parse_mode: "HTML" });
    return;
  }

  await ctx.reply(quote(`${t("Choose a tool from the menu.")}`), {
    parse_mode: "HTML",
    reply_markup: menuKeyboardFor(),
  });
});

bot.on("message:document", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;
  if (!from) return;
  const doc = ctx.message.document;

  // Admin attaches an image file to the task being added.
  const adminDraft = isAdmin(ctx) ? taskAdminDraft.get(from.id) : undefined;
  if (adminDraft && adminDraft.step === "image" && (doc.mime_type ?? "").startsWith("image/")) {
    adminDraft.imageFileId = doc.file_id;
    adminDraft.step = "instructions";
    await sendCard(ctx, adminInstructionsPromptHtml(), adminDraftKeyboard());
    return;
  }

  // User sends the task screenshot as an image file.
  const submitTaskId = taskSubmitWaiting.get(from.id);
  if (submitTaskId !== undefined) {
    if ((doc.mime_type ?? "").startsWith("image/")) {
      await handleTaskScreenshot(ctx, doc.file_id, ctx.message.caption);
      return;
    }
    await sendCard(
      ctx,
      quote(`✖ ${t("Send the screenshot as a photo or an image file.")}`),
      taskSubmitKeyboard(submitTaskId),
    );
    return;
  }

  await ctx.reply(
    quote(`${t("To send a screenshot, open Tasks first, choose a task and tap Submit.")}`),
    { parse_mode: "HTML", reply_markup: taskBackKeyboard() },
  );
});

bot.on("message", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;
  await ctx.reply(quote(`${t("Choose a tool from the menu.")}`), {
    parse_mode: "HTML",
    reply_markup: menuKeyboardFor(),
  });
});

bot.catch((error) => {
  console.error("Bot error:", error.error);
});

// ---------------------------------------------------------------------------
// Mini App files and API helpers
// ---------------------------------------------------------------------------

function loadAppHtml(): string {
  const candidates = ["site/app.html", fileURLToPath(new URL("../site/app.html", import.meta.url))];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return readFileSync(candidate, "utf8");
    } catch {
      // try the next path
    }
  }
  return "<!doctype html><meta charset=\"utf-8\"><h1>Task &amp; Gmail Bot</h1><p>The app page is missing.</p>";
}

const appHtml = loadAppHtml();

const taskImageCache = new Map<string, string>();

/** Read a task photo from Telegram once and return it as a data URL for the app. */
async function taskImageDataUrl(fileId: string): Promise<string | undefined> {
  const cached = taskImageCache.get(fileId);
  if (cached) return cached;
  try {
    const file = await bot.api.getFile(fileId);
    if (!file.file_path) return undefined;
    if ((file.file_size ?? 0) > 3 * 1024 * 1024) return undefined;
    const response = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
    if (!response.ok) return undefined;
    const bytes = Buffer.from(await response.arrayBuffer());
    const mime = /\.png$/i.test(file.file_path) ? "image/png" : "image/jpeg";
    const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
    taskImageCache.set(fileId, dataUrl);
    return dataUrl;
  } catch (error) {
    console.warn("Could not read a task image:", error instanceof Error ? error.message : error);
    return undefined;
  }
}

function readJsonBody(req: IncomingMessage, limit = 9 * 1024 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error("Bad JSON body"));
        }
      } catch {
        reject(new Error("Bad JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(payload));
}

function readRawBody(req: IncomingMessage, limit = 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Paystack sends charge.success here. The signature is checked before we credit. */
async function handlePaystackWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const key = paystackSecretKey();
  const raw = await readRawBody(req);
  if (!key) {
    res.writeHead(200, { "content-type": "text/plain" }).end("ignored");
    return;
  }
  const signature = String(req.headers["x-paystack-signature"] ?? "");
  const expected = createHmac("sha512", key).update(raw).digest("hex");
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    res.writeHead(401, { "content-type": "text/plain" }).end("bad signature");
    return;
  }
  try {
    const event = JSON.parse(raw.toString("utf8")) as {
      event?: string;
      data?: { reference?: string };
    };
    if (event.event === "charge.success" && typeof event.data?.reference === "string") {
      await verifyTopup(event.data.reference);
    }
  } catch (error) {
    console.warn("Paystack webhook error:", error instanceof Error ? error.message : error);
  }
  res.writeHead(200, { "content-type": "text/plain" }).end("ok");
}

/** Brand icons for the Mini App (MiniPay, Tether, Paystack, ...). */
function sendIcon(res: ServerResponse, name: string): void {
  if (!/^[a-z0-9-]+\.(svg|png)$/.test(name)) {
    res.writeHead(404).end("not found");
    return;
  }
  const candidates = [`site/icons/${name}`, fileURLToPath(new URL(`../site/icons/${name}`, import.meta.url))];
  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const body = readFileSync(candidate);
      res.writeHead(200, {
        "content-type": name.endsWith(".svg") ? "image/svg+xml" : "image/png",
        "cache-control": "public, max-age=86400",
      });
      res.end(body);
      return;
    } catch {
      // try the next path
    }
  }
  res.writeHead(404).end("not found");
}

async function handleAppRequest(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const action = path.slice("/api/app/".length);
  try {
    const body = await readJsonBody(req);
    const result = await handleMiniApp(
      {
        bot,
        botToken: config.botToken,
        adminIds,
        isAdminUser: (userId: number) =>
          (config.ownerChatId !== undefined && userId === config.ownerChatId) ||
          config.allowedUserIds.has(userId),
        channels: config.channels,
        checkJoin: async (userId: number) => {
          if (config.channels.length === 0) return { ok: true, missing: [] };
          const status = await checkMembership(bot.api, config.channels, userId);
          return { ok: status.ok, missing: status.missing };
        },
        taskImage: taskImageDataUrl,
        botUsername: () => botUsername,
        appUrl,
      },
      action,
      body,
    );
    sendJson(res, result.status, result.json);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Mini App request failed:", message);
    sendJson(res, 500, { ok: false, error: "The server could not answer. Try again." });
  }
}

// ---------------------------------------------------------------------------
// Commands list and startup
// ---------------------------------------------------------------------------

await bot.api
  .setMyCommands([
    { command: "start", description: "Start the bot" },
    { command: "menu", description: "Open the menu" },
    { command: "mail", description: "Free Gmail address and inbox" },
    { command: "tasks", description: "Open tasks and earn" },
    { command: "payout", description: "Add your payout details" },
    { command: "app", description: "Open the Mini App" },
    { command: "help", description: "How to use this bot" },
    { command: "admin", description: "Admin panel for tasks" },
    { command: "addtask", description: "Admin: add a new task" },
    { command: "broadcast", description: "Admin: send a message to all chats" },
  ])
  .catch((error) =>
    console.warn("Could not register commands:", error instanceof Error ? error.message : error),
  );

console.log(`→ Task & Gmail Bot starting.`);
console.log(
  `→ Join gate: ${config.channels.length ? config.channels.map((c) => c.chatId).join(", ") : "disabled"}`,
);

async function onStart(me: { username?: string }): Promise<void> {
  botUsername = me.username;
  console.log(`✔ Running as @${me.username}`);

  // Seed the chat database with the configured channels so /broadcast
  // includes them even before the bot receives any message there.
  for (const channel of config.channels) {
    try {
      const chat = await bot.api.getChat(channel.chatId);
      channelChatIds.add(chat.id);
      recordChat({
        id: chat.id,
        type: chat.type,
        title: "title" in chat ? chat.title : undefined,
        username: "username" in chat ? chat.username : undefined,
      });
    } catch (error) {
      console.warn(
        `Could not resolve channel ${channel.chatId}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  // Bot name, descriptions and the Mini App menu button.
  await bot.api.raw
    .setMyName({ name: "Task & Gmail Bot" })
    .catch((error) => console.warn("Could not set the bot name:", error instanceof Error ? error.message : error));
  await bot.api.raw
    .setMyShortDescription({ short_description: "Task & Gmail Bot: free Gmail, paid tasks, digital store and wallet." })
    .catch((error) => console.warn("Could not set the short description:", error instanceof Error ? error.message : error));
  await bot.api.raw
    .setMyDescription({
      description:
        "Task & Gmail Bot\n\nGet a free Gmail address, complete tasks, post your own tasks, sell digital items in the store and get paid after the admin accepts your work. Top up with Paystack.\n\nPayouts: Friday and Monday only. Nigeria bank account, MiniPay or USDT (TRC20).",
    })
    .catch((error) => console.warn("Could not set the description:", error instanceof Error ? error.message : error));
  if (appUrl) {
    await bot.api.raw
      .setChatMenuButton({
        menu_button: { type: "web_app", text: "Open App", web_app: { url: appUrl } },
      })
      .catch((error) =>
        console.warn("Could not set the menu button:", error instanceof Error ? error.message : error),
      );
  }

  if (config.ownerChatId === undefined) return;
  try {
    await bot.api.sendMessage(
      config.ownerChatId,
      `✅ ${t("Task & Gmail Bot is online")} (@${me.username}).`,
    );
    console.log(`✔ Startup message delivered to chat ${config.ownerChatId}`);
  } catch (error) {
    console.warn(
      `⚠ Could not message chat ${config.ownerChatId}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

// Webhook mode (for a hosted deploy such as Render): set WEBHOOK_URL, or let
// Render's RENDER_EXTERNAL_URL stand in. Without one, the bot long-polls and
// the HTTP server (Mini App + health) still starts on PORT.
const publicUrl = (process.env.WEBHOOK_URL ?? process.env.RENDER_EXTERNAL_URL)?.trim();
const webhookSecret =
  process.env.WEBHOOK_SECRET?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256) || undefined;
if (publicUrl) appUrl = `${publicUrl.replace(/\/$/, "")}/app`;

const port = Number(process.env.PORT ?? 8080);
const webhookPath = "/webhook";

function startServer(handleUpdate?: (req: IncomingMessage, res: ServerResponse) => Promise<void>): void {
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";

    if (path === webhookPath && handleUpdate) {
      if (req.method !== "POST") {
        res.writeHead(405).end("method not allowed");
        return;
      }
      handleUpdate(req, res).catch((error: unknown) => {
        console.error("Webhook handler error:", error);
        if (!res.headersSent) res.writeHead(500).end("error");
      });
      return;
    }
    if (req.method === "GET" && (path === "/" || path === "/health")) {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    if (req.method === "POST" && path === "/paystack/webhook") {
      handlePaystackWebhook(req, res).catch((error: unknown) => {
        console.error("Paystack webhook error:", error);
        if (!res.headersSent) res.writeHead(500).end("error");
      });
      return;
    }
    if (req.method === "GET" && path.startsWith("/icons/")) {
      sendIcon(res, path.slice("/icons/".length));
      return;
    }
    if (req.method === "GET" && (path === "/app" || path === "/app/")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(appHtml);
      return;
    }
    if (req.method === "POST" && path.startsWith("/api/app/")) {
      void handleAppRequest(req, res, path);
      return;
    }
    res.writeHead(404).end("not found");
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(
      publicUrl
        ? `→ Webhook mode on port ${port}, Telegram calls ${publicUrl.replace(/\/$/, "")}${webhookPath}`
        : `→ HTTP server on port ${port} (Mini App page at /app)`,
    );
  });
}

if (publicUrl) {
  const webhookUrl = `${publicUrl.replace(/\/$/, "")}${webhookPath}`;
  const handleUpdate = webhookCallback(bot, "http", {
    secretToken: webhookSecret,
    onTimeout: "return",
  });
  await bot.init();
  await onStart(bot.botInfo);
  await bot.api.setWebhook(webhookUrl, {
    secret_token: webhookSecret,
    drop_pending_updates: false,
  });
  startServer(handleUpdate);
} else {
  startServer();
  bot
    .start({ onStart })
    .catch((error) => {
      console.error("✖ Bot stopped:", error instanceof Error ? error.message : error);
      process.exit(1);
    });
}

// Watchdog: if Telegram stops answering, restart the process instead of
// sitting there silently while the bot appears online.
let watchdogFailures = 0;
setInterval(async () => {
  try {
    await bot.api.getMe();
    watchdogFailures = 0;
  } catch (error) {
    watchdogFailures += 1;
    console.warn(
      `⚠ Watchdog check failed (${watchdogFailures}):`,
      error instanceof Error ? error.message : error,
    );
    if (watchdogFailures >= 3) {
      console.error("✖ Telegram unreachable, restarting bot process");
      process.exit(1);
    }
  }
}, 60_000);

// Keep the second service (the watchdog) awake: it pings this bot, and this
// loop pings it back, so neither one sits idle long enough to be stopped.
const keepAliveUrl = process.env.WATCHDOG_URL?.trim();
if (keepAliveUrl) {
  const pingKeepAlive = (): void => {
    fetch(keepAliveUrl, { signal: AbortSignal.timeout(20_000) })
      .then((response) => response.text())
      .catch((error: unknown) => {
        console.warn(
          "Keep-alive ping failed:",
          error instanceof Error ? error.message : error,
        );
      });
  };
  pingKeepAlive();
  setInterval(pingKeepAlive, 10 * 60_000);
  console.log(`→ Keep-alive ping on: ${keepAliveUrl}`);
}

process.on("unhandledRejection", (reason) => {
  console.error("✖ Unhandled rejection:", reason);
});
