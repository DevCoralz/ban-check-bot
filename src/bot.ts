import "./env.js";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { Bot, InlineKeyboard, InputFile, webhookCallback, type Context } from "grammy";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { createChecker, runChecks, type BanStatus, type CheckResult } from "./checker.js";
import { parseNumbers } from "./lib/numbers.js";
import { formatResultCard, formatSkipped, summarize } from "./lib/report.js";
import { quote, tinyCaps as t } from "./lib/tinycaps.js";
import { checkMembership, homeHtml, joinKeyboard, joinPromptHtml, verifiedHtml } from "./joinGate.js";
import { allChatIds, chatCount, recordChat, remoteSnapshotEnabled, restoreFromRemote } from "./chatStore.js";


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

const checker = createChecker(config);
const bot = new Bot(config.botToken);

// Restore broadcast targets saved off-box, so a redeploy on a host with an
// ephemeral disk does not forget the chats the bot already reached.
if (remoteSnapshotEnabled()) {
  await restoreFromRemote();
}

/** Images downloaded from the project's Telegram channel, one per status. */
const STATUS_IMAGE: Record<BanStatus, string> = {
  permanently_banned: "assets/status-permanent.jpg",
  temporarily_banned: "assets/status-temp.jpg",
  active: "assets/status-active.jpg",
  unknown: "assets/status-unknown.jpg",
};
const MENU_IMAGE = "assets/menu.jpg";

function imageExists(path: string): boolean {
  try {
    return existsSync(path);
  } catch {
    return false;
  }
}

// Admins currently in "send the message to broadcast" mode.
const broadcastPending = new Set<number>();

// Verification channels resolved at startup, always included in broadcasts.
const channelChatIds = new Set<number>();

function broadcastTargets(): number[] {
  return [...new Set([...allChatIds(), ...channelChatIds])];
}

/** The owner chat and ALLOWED_USER_IDS skip the join gate entirely. */
function isAdmin(ctx: Context): boolean {
  if (config.ownerChatId !== undefined && ctx.chat?.id === config.ownerChatId) return true;
  const from = ctx.from;
  return from !== undefined && config.allowedUserIds.has(from.id);
}

async function sendJoinPrompt(ctx: Context, photo: boolean): Promise<void> {
  const caption = joinPromptHtml(config.channels);
  const reply_markup = joinKeyboard(config.channels);
  const menuImage = imageExists(MENU_IMAGE) ? MENU_IMAGE : config.gateImage;
  if (photo && menuImage) {
    await ctx.replyWithPhoto(new InputFile(menuImage), {
      caption,
      parse_mode: "HTML",
      reply_markup,
    });
  } else {
    await ctx.reply(caption, { parse_mode: "HTML", reply_markup });
  }
}

async function guard(ctx: Context): Promise<boolean> {
  if (isAdmin(ctx)) return true;

  const from = ctx.from;
  if (!from) return false;

  if (config.channels.length === 0) return true;

  const status = await checkMembership(bot.api, config.channels, from.id);
  for (const failure of status.skipped) {
    console.warn(`Skipping join check for ${failure.channel.chatId}: ${failure.error}`);
  }
  if (status.ok) return true;

  await sendJoinPrompt(ctx, true);
  return false;
}

async function handleNumbers(ctx: Context, input: string): Promise<void> {
  const { valid, invalid } = parseNumbers(input);

  if (valid.length === 0) {
    await ctx.reply(
      quote(`${t("I couldn't find a usable number. Send it like this")}:\n<code>? +27212345678</code>`),
      { parse_mode: "HTML" },
    );
    return;
  }

  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;

  const total = valid.length;
  const progress = await ctx.reply(
    quote(`🔎 ${t("Checking")} ${total} ${t(total === 1 ? "number" : "numbers")}…`),
    { parse_mode: "HTML" },
  );

  const results = await runChecks(checker, valid, {
    concurrency: config.concurrency,
    delayMs: config.delayMs,
    onProgress: async (done) => {
      if (done === total || done % 5 === 0) {
        await ctx.api
          .editMessageText(
            chatId,
            progress.message_id,
            quote(`🔎 ${t("Checking")} ${done}/${total}…`),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
      }
    },
  });

  await ctx.api.editMessageText(chatId, progress.message_id, quote(`<b>${summarize(results)}</b>`), {
    parse_mode: "HTML",
  });

  for (const result of results) {
    await sendResultCard(ctx, result);
  }

  const skipped = formatSkipped(invalid);
  if (skipped) await ctx.reply(skipped, { parse_mode: "HTML" });
}

const resultPhotoFileId: Partial<Record<BanStatus, string>> = {};

/** Send one result as the banner image plus its quoted card. */
async function sendResultCard(ctx: Context, result: CheckResult): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;

  const caption = formatResultCard(result);
  const imagePath = STATUS_IMAGE[result.status];
  if (imageExists(imagePath)) {
    try {
      const photo = resultPhotoFileId[result.status] ?? new InputFile(imagePath);
      const sent = await ctx.api.sendPhoto(chatId, photo, { caption, parse_mode: "HTML" });
      resultPhotoFileId[result.status] = sent.photo.at(-1)?.file_id ?? resultPhotoFileId[result.status];
      return;
    } catch (error) {
      console.warn(
        "Could not send the result image, falling back to text:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  await ctx.reply(caption, { parse_mode: "HTML" });
}

// Store every chat the bot sees in the small database so /broadcast can reach them.
bot.use(async (ctx, next) => {
  if (ctx.chat) {
    recordChat({ id: ctx.chat.id, type: ctx.chat.type, title: "title" in ctx.chat ? ctx.chat.title : undefined, username: "username" in ctx.chat ? ctx.chat.username : undefined });
  }
  // The sender's private chat id equals their user id; record it even from groups.
  if (ctx.from && ctx.chat?.id !== ctx.from.id) {
    recordChat({ id: ctx.from.id, type: "private", title: ctx.from.first_name, username: ctx.from.username });
  }
  await next();
});

// Track channels/groups the bot is added to (even before any message).
bot.on("my_chat_member", (ctx) => {
  const chat = ctx.myChatMember.chat;
  recordChat({ id: chat.id, type: chat.type, title: "title" in chat ? chat.title : undefined, username: "username" in chat ? chat.username : undefined });
});

async function broadcastText(ctx: Context, text: string): Promise<void> {
  const targets = broadcastTargets();
  if (targets.length === 0) {
    await ctx.reply(quote(t("No known chats yet. Users must start the bot first.")), { parse_mode: "HTML" });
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
      .editMessageText(chatId, status.message_id, quote(`📣 ${t("Broadcast done")}: ${ok} ${t("sent")}, ${fail} ${t("failed")} (${targets.length} ${t("total")}).`), {
        parse_mode: "HTML",
      })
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
    await ctx.reply(quote(t("No known chats yet. Users must start the bot first.")), { parse_mode: "HTML" });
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
    .editMessageText(sourceChatId, status.message_id, quote(`📣 ${t("Broadcast done")}: ${ok} ${t("sent")}, ${fail} ${t("failed")} (${targets.length} ${t("total")}).`), {
      parse_mode: "HTML",
    })
    .catch(() => undefined);
}

bot.command("broadcast", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply(quote(t("This command is for the bot owner only.")), { parse_mode: "HTML" });
    return;
  }
  const payload = ctx.match?.trim() ?? "";
  if (payload) {
    await broadcastText(ctx, payload);
    return;
  }
  if (ctx.from) broadcastPending.add(ctx.from.id);
  await ctx.reply(
    quote(
      `${t("Broadcast mode on.")}\n${t("Send the next message (text, photo, video, document, any file, with or without caption) and I will send it to all known users, groups and channels.")}`,
    ),
    { parse_mode: "HTML" },
  );
});

bot.command("start", async (ctx) => {
  if (!(await guard(ctx))) return;
  if (imageExists(MENU_IMAGE)) {
    await ctx.replyWithPhoto(new InputFile(MENU_IMAGE), { caption: homeHtml(), parse_mode: "HTML" });
  } else {
    await ctx.reply(homeHtml(), { parse_mode: "HTML" });
  }
});

bot.command("help", async (ctx) => {
  if (!(await guard(ctx))) return;
  if (imageExists(MENU_IMAGE)) {
    await ctx.replyWithPhoto(new InputFile(MENU_IMAGE), { caption: homeHtml(), parse_mode: "HTML" });
  } else {
    await ctx.reply(homeHtml(), { parse_mode: "HTML" });
  }
});

bot.command("check", async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    await ctx.reply(quote(`${t("Send the numbers to check")}:\n<code>? +27212345678</code>`), {
      parse_mode: "HTML",
    });
    return;
  }
  await handleNumbers(ctx, payload);
});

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

  try {
    if (ctx.callbackQuery.message?.photo) {
      await ctx.editMessageCaption({ caption: verifiedHtml(), parse_mode: "HTML" });
    } else {
      await ctx.editMessageText(verifiedHtml(), { parse_mode: "HTML" });
    }
  } catch {
    await ctx.reply(verifiedHtml(), { parse_mode: "HTML" });
  }
});

bot.on("message:text", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    // If the text is a /broadcast command itself, ignore; otherwise broadcast.
    if (!ctx.message.text.trim().startsWith("/broadcast")) {
      await broadcastMessage(ctx);
      return;
    }
  }
  if (!(await guard(ctx))) return;
  const text = ctx.message.text.trim();

  // The documented syntax is `? <numbers>`, so a leading `?` is the trigger.
  if (text.startsWith("?")) {
    const payload = text.slice(1).trim();
    if (!payload) {
      await ctx.reply(
        quote(
          `${t("Send the numbers to check")}:\n<code>? +27212345678</code>\n${t("Several at once")}: <code>? +27212345678, 37312345678</code>`,
        ),
        { parse_mode: "HTML" },
      );
      return;
    }
    await handleNumbers(ctx, payload);
    return;
  }

  if (text.startsWith("/")) {
    await ctx.reply(quote(t("Unknown command. Try /help.")), { parse_mode: "HTML" });
    return;
  }
  await handleNumbers(ctx, text);
});

/**
 * Owner-only intake: a document the owner sends is saved untouched into
 * `incoming/` so it can be inspected on disk. Files posted in channels cannot
 * be fetched any other way, and nothing here is ever executed.
 */
bot.on("message:document", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;

  const doc = ctx.message.document;
  const safeName = (doc.file_name ?? `document-${doc.file_unique_id}`).replace(/[^\w.\- ]+/g, "_");
  try {
    const file = await ctx.api.getFile(doc.file_id);
    if (!file.file_path) throw new Error("Telegram returned no file path");
    const response = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    mkdirSync("incoming", { recursive: true });
    const target = `incoming/${Date.now()}-${safeName}`;
    writeFileSync(target, bytes);
    console.log(`📥 Saved document ${safeName} (${bytes.length} bytes) to ${target}`);
    await ctx.reply(
      quote(
        `📥 ${t("Saved")} <b>${safeName}</b> (${bytes.length} ${t("bytes")})\n<code>${target}</code>`,
      ),
      { parse_mode: "HTML" },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`✖ Could not save document ${safeName}:`, message);
    await ctx.reply(quote(`✖ ${t("Could not save the file")}: ${message}`), { parse_mode: "HTML" });
  }
});

bot.on("message", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;
  await ctx.reply(quote(`${t("Send numbers like this")}: ? +27212345678, 37312345678`), {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard(),
  });
});

bot.catch((error) => {
  console.error("Bot error:", error.error);
});

await bot.api
  .setMyCommands([
    { command: "start", description: "Start the bot" },
    { command: "help", description: "How to use this bot" },
    { command: "check", description: "Alias for ? <numbers>" },
    { command: "broadcast", description: "Send a message to all users/chats" },
  ])
  .catch((error) => console.warn("Could not register commands:", error instanceof Error ? error.message : error));

console.log(`→ Ban check bot starting with the "${checker.name}" checker.`);
console.log(
  `→ Join gate: ${config.channels.length ? config.channels.map((c) => c.chatId).join(", ") : "disabled"}`,
);

/** Runs once on boot: seeds broadcast targets and tells the owner we are up. */
async function onStart(me: { username?: string }): Promise<void> {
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

  if (config.ownerChatId === undefined) return;
  try {
    await bot.api.sendMessage(
      config.ownerChatId,
      `✅ ${t("Ban check bot is online")} (@${me.username}, ${checker.name} ${t("checker")}).`,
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
// Render's RENDER_EXTERNAL_URL stand in. Without one, the bot long-polls.
const publicUrl = (process.env.WEBHOOK_URL ?? process.env.RENDER_EXTERNAL_URL)?.trim();
const webhookSecret = process.env.WEBHOOK_SECRET?.trim() || undefined;

if (publicUrl) {
  const port = Number(process.env.PORT ?? 8080);
  const webhookPath = "/webhook";
  const webhookUrl = `${publicUrl.replace(/\/$/, "")}${webhookPath}`;
  const handleUpdate = webhookCallback(bot, "http", {
    secretToken: webhookSecret,
    onTimeout: "return",
  });

  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === webhookPath) {
      handleUpdate(req, res).catch((error: unknown) => {
        console.error("Webhook handler error:", error);
        if (!res.headersSent) res.writeHead(500).end("error");
      });
      return;
    }
    if (path === "/" || path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    res.writeHead(404).end("not found");
  });

  await bot.init();
  await onStart(bot.botInfo);
  await bot.api.setWebhook(webhookUrl, {
    secret_token: webhookSecret,
    drop_pending_updates: false,
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`→ Webhook mode on port ${port}, Telegram calls ${webhookUrl}`);
  });
} else {
  bot
    .start({ onStart })
    .catch((error) => {
      console.error("✖ Bot stopped:", error instanceof Error ? error.message : error);
      // Exit for real so the supervisor (scripts/worker.sh) restarts the bot.
      // Setting exitCode alone is not enough: open handles keep the process alive
      // with polling dead, which is what makes the bot go silent.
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

process.on("unhandledRejection", (reason) => {
  console.error("✖ Unhandled rejection:", reason);
});
