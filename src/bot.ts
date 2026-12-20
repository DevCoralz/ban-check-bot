import "./env.js";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { Bot, InlineKeyboard, InputFile, webhookCallback, type Context } from "grammy";
import { ConfigError, loadConfig, type Config } from "./config.js";
import { createChecker, runChecks, type BanStatus, type CheckResult } from "./checker.js";
import { parseNumbers } from "./lib/numbers.js";
import { formatResultCard, formatSkipped, summarize } from "./lib/report.js";
import { escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";
import { checkMembership, joinKeyboard, joinPromptHtml, verifiedHtml } from "./joinGate.js";
import { allChatIds, chatCount, recordChat, remoteSnapshotEnabled, restoreFromRemote } from "./chatStore.js";
import { Emailnator, htmlToText, type EmailKind, type InboxMessage } from "./emailnator.js";
import {
  inboxHtml,
  inboxKeyboard,
  mailKeyboard,
  mailPanelHtml,
  menuHtml,
  menuKeyboard,
  musicDoneHtml,
  musicDoneKeyboard,
  musicPromptHtml,
  musicPromptKeyboard,
  musicResultsHtml,
  musicResultsKeyboard,
  ffLikeHtml,
  ffLikeKeyboard,
  ffProfileHtml,
  ffProfileKeyboard,
  ffPromptHtml,
  ffPromptKeyboard,
  downloadDoneHtml,
  downloadDoneKeyboard,
  converterHtml,
  converterKeyboard,
  downloaderHtml,
  downloaderKeyboard,
  dlModeHtml,
  dlModeKeyboard,
  dlSite,
  dlSiteHtml,
  dlSiteKeyboard,
  xvPromptHtml,
  xvPromptKeyboard,
  xvResultsHtml,
  xvResultsKeyboard,
  readKeyboard,
  voiceDoneHtml,
  voiceHtml,
  voiceKeyboard,
  imageDoneHtml,
  imageHtml,
  imageKeyboard,
  videoDoneHtml,
  videoHtml,
  videoKeyboard,
  creatorDoneKeyboard,
  devHtml,
  devKeyboard,
  ipPromptHtml,
  ipPromptKeyboard,
  ipCardHtml,
  ipCardKeyboard,
  phonePromptHtml,
  phonePromptKeyboard,
  phoneCardHtml,
  phoneCardKeyboard,
  dnsPromptHtml,
  dnsPromptKeyboard,
  dnsCardHtml,
  dnsCardKeyboard,
  whoisPromptHtml,
  whoisPromptKeyboard,
  whoisCardHtml,
  whoisCardKeyboard,
  headPromptHtml,
  headPromptKeyboard,
  headCardHtml,
  headCardKeyboard,
  shotHtml,
  shotKeyboard,
  type CreatorView,
  moreHtml,
  moreKeyboard,
  waHtml,
  waKeyboard,
  waReactUrlHtml,
  waReactEmojiHtml,
  waEmojiKeyboard,
  waVoteUrlHtml,
  waVoteOptionHtml,
  waCancelKeyboard,
  waDoneHtml,
  waDoneKeyboard,
  tgHtml,
  tgKeyboard,
  tgCancelKeyboard,
  tgStickersPromptHtml,
  tgPackPromptHtml,
  tgPackHtml,
  tgPackKeyboard,
  tgIdHtml,
  tgIdKeyboard,
  stickerResultsHtml,
  stickerResultsKeyboard,
  aiHtml,
  aiKeyboard,
  aiChatPromptHtml,
  aiChatDoneHtml,
  aiChatKeyboard,
  imageToolPromptHtml,
  imageToolPromptKeyboard,
  imageToolDoneHtml,
  imageToolDoneKeyboard,
  weatherPromptHtml,
  weatherCardHtml,
  weatherKeyboard,
  lyricsPromptHtml,
  lyricsCardHtml,
  lyricsKeyboard,
  youtubePromptHtml,
  youtubeCardHtml,
  youtubeKeyboard,
  quoteCardHtml,
  quoteKeyboard,
  type ImageTool,
} from "./menu.js";
import { OmegaError, websiteShot, whatsappProfile } from "./omega.js";
import {
  aiChat,
  enhancePhoto,
  imageToPrompt,
  randomQuote,
  reactWhatsAppChannel,
  removeBackground,
  searchLyrics,
  searchStickerPacks,
  uploadTempFile,
  voteWhatsAppChannel,
  weatherByCity,
  youtubeChannel,
} from "./omegatools.js";
import { DevError, dnsLookup, domainLookup, headerScan, ipLookup, parsePhone } from "./devtools.js";
import {
  CreatorError,
  generateImage,
  generateVideo,
  PROMPT_MAX_CHARS,
  type ImageRatio,
  type ImageStyle,
} from "./creator.js";
import {
  fetchAudio,
  fetchCover,
  getTrackFile,
  MusicError,
  searchTracks,
  type Track,
} from "./appleMusic.js";
import { fetchImage, findProfile, FreeFireError, type FreeFireProfile } from "./freeFire.js";
import { guestsFor, sendFreeFireLikes } from "./freeFireLikes.js";
import {
  DownloadError,
  fetchMedia,
  fetchThumb,
  fileName,
  isLink,
  MAX_BYTES,
  resolve as resolveMedia,
  SPLIT_MAX_BYTES,
  splitVideo,
  toMp3,
  type MediaItem,
  type MediaMode,
  type MediaResult,
} from "./downloader.js";
import { getMail, getPrefs, mailMinutesLeft, putMail, setPrefs, type MailPrefs } from "./tempMailStore.js";
import { searchVideos, XvError, type XvItem } from "./xvideos.js";
import { migrate } from "./db.js";
import { restoreUsers, userBackupEnabled } from "./userBackup.js";
import { ensureUser } from "./billing.js";
import {
  DEFAULT_VOICE,
  textToSpeech,
  VoiceError,
  type VoiceCharacter,
  type VoiceGender,
  type VoiceSettings,
  type VoiceTone,
} from "./voice.js";
import { em } from "./lib/emoji.js";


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

// Load the users saved off the box, so a redeploy on a host with an ephemeral
// disk keeps the user list.
if (userBackupEnabled()) {
  await restoreUsers();
} else {
  console.warn("⚠ No Turso and no gist backup: users are only on the container disk.");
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

const mailer = new Emailnator();

// The message ids behind the buttons of the last inbox the user opened. Only
// the user's current address is listed, so this map is dropped on a new address.
const inboxCache = new Map<number, InboxMessage[]>();

// Users who pressed the music button and now must send a song name.
const musicWaiting = new Set<number>();

// Users who pressed the Free Fire button and now must send a player UID.
const ffWaiting = new Set<number>();

// The last profile per user, so the likes button knows the region.
const ffCache = new Map<number, FreeFireProfile>();

// Likes are limited to one request a minute per user, to spare the free API.
const lastLike = new Map<number, number>();
const LIKE_GAP_MS = 60_000;

// The last song list per user, so a button can pick a song by index.
const musicCache = new Map<number, { query: string; tracks: Track[]; at: number }>();
const MUSIC_TTL_MS = 10 * 60 * 1000;

// Input states for the extra tools (WhatsApp, Telegram, AI and info).
const aiWaiting = new Set<number>();
const weatherWaiting = new Set<number>();
const lyricsWaiting = new Set<number>();
const youtubeWaiting = new Set<number>();
const tgPackWaiting = new Set<number>();
const stickerWaiting = new Set<number>();
const imageToolWaiting = new Map<number, ImageTool>();
const waPending = new Map<
  number,
  { mode: "react" | "vote"; step: "url" | "emoji" | "option"; url: string }
>();

/** Clear the input state of every extra tool before starting another one. */
function clearNewInput(userId: number): void {
  aiWaiting.delete(userId);
  weatherWaiting.delete(userId);
  lyricsWaiting.delete(userId);
  youtubeWaiting.delete(userId);
  tgPackWaiting.delete(userId);
  stickerWaiting.delete(userId);
  imageToolWaiting.delete(userId);
  waPending.delete(userId);
}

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

// ---------------------------------------------------------------------------
// Shared UI helpers
// ---------------------------------------------------------------------------

// The last card the bot sent to each chat. A new card deletes it, so the chat
// keeps one card instead of growing a long stack of old menus and inboxes.
const lastCard = new Map<number, number>();

async function dropLastCard(ctx: Context, keep?: number): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const previous = lastCard.get(chatId);
  if (previous === undefined || previous === keep) return;
  lastCard.delete(chatId);
  // A missing or already deleted message is not an error for us.
  await ctx.api.deleteMessage(chatId, previous).catch(() => undefined);
}

/** Send a new card, after the old card of this chat is removed. */
async function sendCard(
  ctx: Context,
  caption: string,
  keyboard?: InlineKeyboard,
): Promise<void> {
  await dropLastCard(ctx);
  const sent = await ctx.reply(caption, {
    parse_mode: "HTML",
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
  lastCard.set(sent.chat.id, sent.message_id);
}

/** Send a photo with a card caption, after the old card of this chat is removed. */
async function sendPhotoCard(
  ctx: Context,
  bytes: Buffer,
  caption: string,
  keyboard: InlineKeyboard,
): Promise<void> {
  await dropLastCard(ctx);
  const sent = await ctx.replyWithPhoto(new InputFile(bytes, "profile.jpg"), {
    caption,
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
  lastCard.set(sent.chat.id, sent.message_id);
}

/** Show a card, editing the message a button belongs to when possible. */
async function showCard(
  ctx: Context,
  caption: string,
  keyboard: InlineKeyboard,
): Promise<void> {
  const chatId = ctx.chat?.id;
  const sourceId = ctx.callbackQuery?.message?.message_id;
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageCaption({ caption, parse_mode: "HTML", reply_markup: keyboard });
      if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
      return;
    } catch (error) {
      // Identical content: the card is already what we want.
      if (isUnmodified(error)) {
        if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
        return;
      }
      try {
        await ctx.editMessageText(caption, { parse_mode: "HTML", reply_markup: keyboard });
        if (chatId !== undefined && sourceId !== undefined) lastCard.set(chatId, sourceId);
        return;
      } catch (inner) {
        // The edit is impossible (same text, other content): send a new card.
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

async function sendMenu(ctx: Context): Promise<void> {
  const caption = menuHtml();
  const keyboard = menuKeyboard();
  await dropLastCard(ctx);
  // Telegram allows 1024 characters under a photo.
  if (imageExists(MENU_IMAGE) && caption.length <= 1000) {
    const sent = await ctx.replyWithPhoto(new InputFile(MENU_IMAGE), {
      caption,
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
    lastCard.set(sent.chat.id, sent.message_id);
    return;
  }
  const sent = await ctx.reply(caption, { parse_mode: "HTML", reply_markup: keyboard });
  lastCard.set(sent.chat.id, sent.message_id);
}

// The owner's share link. It stays plain text so it copies cleanly.
const SHARE_LINK = "https://me.solare.cc/r/fnmqfy9v";

// ---------------------------------------------------------------------------
// Temporary Gmail (emailnator.com)
// ---------------------------------------------------------------------------

/** The emailnator options that match the user's toggles. */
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

// Buttons do not pass through `guard`, so every button press checks the
// channels again. A person who leaves a channel loses the tools at once, even
// after verifying before. `verify_join` must stay open, or a blocked person
// could never come back in.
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
  const from = ctx.from;
  if (from) await ensureUser(from.id, from.username);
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
  await ctx.reply(mailCaption(userId), {
    parse_mode: "HTML",
    reply_markup: mailKeyboard(getPrefs(userId), getMail(userId) !== undefined),
  });
});

// ---------------------------------------------------------------------------
// Menu buttons
// ---------------------------------------------------------------------------

bot.callbackQuery("menu", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showCard(ctx, menuHtml(), menuKeyboard());
});

bot.callbackQuery("menu:check", async (ctx) => {
  await ctx.answerCallbackQuery();
  await sendCard(
    ctx,
    quote(
      `<b>${t("Ban check")}</b>\n${t("Send one or more numbers like this")}:\n<code>? +27212345678</code>\n<code>? +27212345678, 37312345678</code>`,
    ),
  );
});

bot.callbackQuery("menu:ff", async (ctx) => {
  ffWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🎮 ${t("Send the player UID")}` });
  await showCard(ctx, ffPromptHtml(), ffPromptKeyboard());
});

bot.callbackQuery("menu:dl", async (ctx) => {
  await ctx.answerCallbackQuery({ text: `📥 ${t("Send the link")}` });
  await showCard(ctx, downloaderHtml(), downloaderKeyboard());
});

bot.callbackQuery("menu:music", async (ctx) => {
  musicWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🎵 ${t("Send the song name")}` });
  await showCard(ctx, musicPromptHtml(), musicPromptKeyboard());
});

bot.callbackQuery("menu:mail", async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCallbackQuery();
  await showCard(
    ctx,
    mailCaption(userId),
    mailKeyboard(getPrefs(userId), getMail(userId) !== undefined),
  );
});

// ---------------------------------------------------------------------------
// Temporary Gmail buttons
// ---------------------------------------------------------------------------

bot.callbackQuery("mail:new", async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCallbackQuery({ text: `⏳ ${t("Creating a new address")}…` });
  const prefs = getPrefs(userId);
  try {
    const address = await mailer.generate(mailKinds(prefs));
    // A new address replaces the old one: its inbox is no longer readable.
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
    await ctx.answerCallbackQuery({
      text: t("Create an address first"),
      show_alert: true,
    });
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
      quote(`${em("warning")} ${t("Could not load the inbox")}: ${escapeHtml(message)}`),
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
      `${em("message")} <b>${escapeHtml(full.subject.trim() || t("no subject"))}</b>`,
      `${t("From")}: ${escapeHtml(full.from.trim())}${full.time ? ` · ${escapeHtml(full.time)}` : ""}`,
    ].join("\n");
    await sendCard(
      ctx,
      [header, "", quote(`<pre>${escapeHtml(body || t("This message has no readable text."))}</pre>`)].join(
        "\n",
      ),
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
// Free Fire
// ---------------------------------------------------------------------------

async function runFreeFireLookup(ctx: Context, uid: string): Promise<void> {
  const userId = ctx.from?.id;
  const clean = uid.replace(/[^\d]/g, "");
  if (clean.length < 4 || clean.length > 15) {
    await sendCard(
      ctx,
      quote(`✖ ${t("Send a player UID with 4 to 15 digits")}`),
      ffPromptKeyboard(),
    );
    return;
  }

  const notice = await ctx.reply(quote(`🔍 ${t("Looking for the player")}: <code>${clean}</code>…`), {
    parse_mode: "HTML",
  });

  try {
    const profile = await findProfile(clean);
    if (userId !== undefined) ffCache.set(userId, profile);
    const image = await fetchImage(profile.cardImage ?? "");
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    const caption = ffProfileHtml(profile);
    const canLike = guestsFor(profile.region).length > 0;
    if (image) {
      await sendPhotoCard(ctx, image, caption, ffProfileKeyboard(profile.uid, canLike));
    } else {
      await sendCard(ctx, caption, ffProfileKeyboard(profile.uid, canLike));
    }
  } catch (error) {
    const message = error instanceof FreeFireError ? error.message : String(error);
    console.warn("Free Fire lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(
        `✖ ${t("No player found for")} <code>${clean}</code>\n\n<i>${t("A new guest account must first open the game and choose a name. Then the profile exists.")}</i>`,
      ),
      ffPromptKeyboard(),
    );
  }
}

bot.command("ff", async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) ffWaiting.add(ctx.from.id);
    await sendCard(ctx, ffPromptHtml(), ffPromptKeyboard());
    return;
  }
  await runFreeFireLookup(ctx, payload);
});

bot.callbackQuery(/^ff:profile:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await runFreeFireLookup(ctx, String(ctx.match[1] ?? ""));
});

bot.callbackQuery(/^ff:like:(\d+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const uid = String(ctx.match[1] ?? "").replace(/[^\d]/g, "");
  if (uid.length < 4) {
    await ctx.answerCallbackQuery({ text: t("Bad UID"), show_alert: true });
    return;
  }


  const last = lastLike.get(userId) ?? 0;
  if (Date.now() - last < LIKE_GAP_MS) {
    const wait = Math.ceil((LIKE_GAP_MS - (Date.now() - last)) / 1000);
    await ctx.answerCallbackQuery({
      text: `${t("Wait")} ${wait}s`,
      show_alert: true,
    });
    return;
  }

  lastLike.set(userId, Date.now());
  await ctx.answerCallbackQuery({ text: `❤️ ${t("Sending likes")}…` });

  const profile = ffCache.get(userId);
  const region = profile?.region ?? "";
  if (guestsFor(region).length === 0) {
    lastLike.delete(userId);
    await sendCard(
      ctx,
      quote(
        `✖ ${t("No guest accounts for")} <b>${escapeHtml(region || "?")}</b>.\n\n${t("Likes need Free Fire guest accounts (UID and password) in data/ff-guests.json.")}`,
      ),
      ffLikeKeyboard(uid),
    );
    return;
  }

  try {
    const summary = await sendFreeFireLikes(uid, region, 100);
    const shown: FreeFireProfile = profile ?? {
      uid,
      region,
      nickname: "Player",
      level: 0,
      exp: "",
      rank: "",
      rankPoints: "",
      maxRank: "",
      csRank: "",
      csRankPoints: "",
      liked: "",
      elitePass: false,
      lastLogin: "",
      created: "",
    };
    await sendCard(ctx, ffLikeHtml(shown, summary), ffLikeKeyboard(uid));
  } catch (error) {
    const message = error instanceof FreeFireError ? error.message : String(error);
    console.warn("Free Fire likes failed:", message);
    lastLike.delete(userId);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not send likes")}: ${escapeHtml(message)}`),
      ffLikeKeyboard(uid),
    );
  }
});

// ---------------------------------------------------------------------------
// Music (Apple Music)
// ---------------------------------------------------------------------------

/** "4:33" becomes 273. */
function durationSeconds(text: string): number | undefined {
  const parts = text.split(":").map((part) => Number(part.trim()));
  if (parts.some((part) => !Number.isFinite(part))) return undefined;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return undefined;
}

async function runMusicSearch(ctx: Context, query: string): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  const clean = query.trim().slice(0, 120);
  if (!clean) {
    await sendCard(ctx, musicPromptHtml(), musicPromptKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🔍 ${t("Searching for")}: <b>${escapeHtml(clean)}</b>…`), {
    parse_mode: "HTML",
  });

  try {
    const tracks = await searchTracks(clean);
    musicCache.set(userId, { query: clean, tracks, at: Date.now() });
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, musicResultsHtml(clean, tracks), musicResultsKeyboard(tracks));
  } catch (error) {
    const message = error instanceof MusicError ? error.message : String(error);
    console.warn("Music search failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("No song found")}: ${escapeHtml(clean)}`),
      musicPromptKeyboard(),
    );
  }
}

bot.command(["play", "apple"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) musicWaiting.add(ctx.from.id);
    await sendCard(ctx, musicPromptHtml(), musicPromptKeyboard());
    return;
  }
  await runMusicSearch(ctx, payload);
});

bot.callbackQuery(/^music:dl:(\d+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const index = Number(ctx.match[1] ?? -1);
  const cache = musicCache.get(userId);
  if (!cache || Date.now() - cache.at > MUSIC_TTL_MS || !cache.tracks[index]) {
    await ctx.answerCallbackQuery({ text: t("Search again first"), show_alert: true });
    return;
  }

  const track = cache.tracks[index]!;
  await ctx.answerCallbackQuery({ text: `⬇️ ${t("Preparing the file")}…` });

  try {
    const file = await getTrackFile(cache.query, track.url);
    const bytes = await fetchAudio(file.downloadUrl);
    if (bytes.length > 45 * 1024 * 1024) {
      throw new MusicError("The file is too big for Telegram.");
    }

    const title = file.title || track.title;
    const artist = file.artist || track.artist;
    const seconds = file.duration ? durationSeconds(file.duration) : undefined;

    // The album art becomes the audio thumbnail. It is optional on purpose:
    // a missing cover must not stop the file.
    const cover = await fetchCover(track.cover || file.cover || "");

    await ctx.replyWithAudio(new InputFile(bytes, `${title}.mp3`), {
      title,
      performer: artist,
      ...(seconds !== undefined ? { duration: seconds } : {}),
      ...(cover ? { thumbnail: new InputFile(cover, "cover.jpg") } : {}),
    });

    await sendCard(ctx, musicDoneHtml(title, artist, file.duration), musicDoneKeyboard());
  } catch (error) {
    const message = error instanceof MusicError ? error.message : String(error);
    console.warn("Music download failed:", message);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not download the song")}: ${escapeHtml(message)}`),
      musicResultsKeyboard(cache.tracks),
    );
  }
});

// ---------------------------------------------------------------------------
// Downloader (TikTok, Instagram, Facebook, YouTube, X, xvideos, …)
// ---------------------------------------------------------------------------

// Users who pressed the XVideos button and now must send a search name.
const xvWaiting = new Set<number>();

// The search results each user is looking at, 10 per page.
const xvCache = new Map<
  number,
  { query: string; items: XvItem[]; pagesLoaded: number; at: number }
>();
const XV_PAGE_SIZE = 10;
const XV_MAX_PAGES = 5;

// Users who chose a platform and a format, and now must send a link.
const dlWaiting = new Map<number, { site: string; mode: MediaMode }>();

// The format each user picked for an XVideos search result.
const xvMode = new Map<number, MediaMode>();

// Users who pressed the MP4 to MP3 button and now must send a file.
const convWaiting = new Set<number>();

// Users who pressed the text to voice button and now must send words.
const voiceWaiting = new Set<number>();

// The voice each user picked: gender, character and tone.
const voicePrefs = new Map<number, VoiceSettings>();

function prefsOf(userId: number): VoiceSettings {
  return voicePrefs.get(userId) ?? DEFAULT_VOICE;
}

// Users who pressed the image or video button and now must send a description.
const imgWaiting = new Set<number>();
const vidWaiting = new Set<number>();

// Users who pressed a dev tool and now must send input.
const ipWaiting = new Set<number>();
const phoneWaiting = new Set<number>();
const dnsWaiting = new Set<number>();
const whoisWaiting = new Set<number>();
const headWaiting = new Set<number>();
const shotWaiting = new Set<number>();

// The screen size for a website picture.
const shotDevice = new Map<number, "desktop" | "mobile">();

function shotDeviceOf(userId: number): "desktop" | "mobile" {
  return shotDevice.get(userId) ?? "desktop";
}

// The style and size each user picked for the image and video tools.
const imgPrefs = new Map<number, CreatorView>();
const vidPrefs = new Map<number, CreatorView>();

function creatorOf(store: Map<number, CreatorView>, userId: number): CreatorView {
  return store.get(userId) ?? { style: "photo", ratio: "square" };
}

// The last link each user sent, so the audio button knows which file to grab.
const dlCache = new Map<number, { result: MediaResult; source: string; at: number }>();
const DL_TTL_MS = 15 * 60 * 1000;

function clip(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

function humanSize(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function humanDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

/** Send one photo or a photo album. */
async function sendPhotos(
  ctx: Context,
  images: MediaItem[],
  title: string,
  caption: string,
): Promise<void> {
  const photos: InputFile[] = [];
  for (const image of images.slice(0, 10)) {
    const ext = image.ext === "png" ? "png" : "jpg";
    photos.push(new InputFile(await fetchMedia(image.url, 10 * 1024 * 1024), fileName(title, ext)));
  }
  if (photos.length === 1) {
    await ctx.replyWithPhoto(photos[0]!, { caption, parse_mode: "HTML" });
    return;
  }
  await ctx.replyWithMediaGroup(photos.map((media) => ({ type: "photo" as const, media })));
}

async function runDownload(
  ctx: Context,
  link: string,
  mode: MediaMode | "any" = "any",
  alreadyPaid = false,
): Promise<void> {
  const userId = ctx.from?.id;
  const url = link.trim();
  if (!isLink(url)) {
    await sendCard(
      ctx,
      quote(`✖ ${t("Send a full link that starts with http")}`),
      downloaderKeyboard(),
    );
    return;
  }

  const notice = await ctx.reply(quote(`🔗 ${t("Reading the link")}…`), { parse_mode: "HTML" });
  let result: MediaResult;
  try {
    result = await resolveMedia(url);
    if (userId !== undefined) dlCache.set(userId, { result, source: url, at: Date.now() });
    await ctx.api
      .editMessageText(notice.chat.id, notice.message_id, quote(`⬇️ ${t("Downloading the file")}…`), {
        parse_mode: "HTML",
      })
      .catch(() => undefined);
  } catch (error) {
    const message = error instanceof DownloadError ? error.message : String(error);
    console.warn("Download failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not download that link")}\n\n<i>${escapeHtml(clip(message, 160))}</i>`),
      downloaderKeyboard(),
    );
    return;
  }

  const caption = [
    `<b>${escapeHtml(clip(result.title, 200))}</b>`,
    result.author ? `<i>${escapeHtml(clip(result.author, 60))}</i>` : "",
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  const video = result.items.find((item) => item.kind === "video");
  const images = result.items.filter((item) => item.kind === "image");

  try {
    if (mode === "image") {
      if (images.length === 0) throw new DownloadError("This link has no image.");
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await sendPhotos(ctx, images, result.title, caption);
    } else if (mode === "audio") {
      const thumb = await fetchThumb(result.thumbnail);
      let bytes: Buffer;
      let ext = "mp3";
      if (video) {
        await ctx.api
          .editMessageText(
            notice.chat.id,
            notice.message_id,
            quote(`🎵 ${t("Taking the sound out of the video")}…`),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
        const raw = await fetchMedia(video.url, SPLIT_MAX_BYTES, video.alt);
        bytes = await toMp3(raw, video.ext || "mp4");
      } else if (result.audio) {
        bytes = await fetchMedia(result.audio, 45 * 1024 * 1024);
        ext = result.audioExt === "mp3" ? "mp3" : "m4a";
      } else {
        throw new DownloadError("This link has no sound.");
      }
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await ctx.replyWithAudio(new InputFile(bytes, fileName(result.title, ext)), {
        title: clip(result.title, 60),
        ...(result.author ? { performer: clip(result.author, 60) } : {}),
        ...(result.duration > 0 ? { duration: result.duration } : {}),
        ...(thumb ? { thumbnail: new InputFile(thumb, "cover.jpg") } : {}),
      });
    } else if (video) {
      const bytes = await fetchMedia(video.url, SPLIT_MAX_BYTES, video.alt);
      const thumb = await fetchThumb(result.thumbnail);
      if (bytes.length > MAX_BYTES) {
        // Telegram stops at 50 MB, so cut the file and send the parts.
        await ctx.api
          .editMessageText(
            notice.chat.id,
            notice.message_id,
            quote(`✂️ ${t("The file is big. Cutting it into parts")}…`),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
        let parts: Awaited<ReturnType<typeof splitVideo>>;
        try {
          parts = await splitVideo(bytes, video.ext || "mp4", result.duration);
        } catch (error) {
          await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
          await sendCard(
            ctx,
            quote(
              `${em("warning")} ${t("The file is too big for Telegram")} (${humanSize(bytes.length)}).\n\n${t("Open the post and save it in your browser.")}`,
            ),
            downloadDoneKeyboard(false, url),
          );
          return;
        }
        await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
        for (const [index, part] of parts.entries()) {
          await ctx.replyWithVideo(
            new InputFile(
              part.bytes,
              fileName(`${result.title} part ${index + 1}`, video.ext || "mp4"),
            ),
            {
              caption: `${caption}\n\n<b>${t("Part")} ${index + 1}/${parts.length}</b>`,
              parse_mode: "HTML",
              supports_streaming: true,
              ...(thumb && index === 0 ? { thumbnail: new InputFile(thumb, "thumb.jpg") } : {}),
            },
          );
        }
      } else {
        await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
        await ctx.replyWithVideo(new InputFile(bytes, fileName(result.title, video.ext || "mp4")), {
          caption,
          parse_mode: "HTML",
          supports_streaming: true,
          ...(result.duration > 0 ? { duration: result.duration } : {}),
          ...(video.width ? { width: video.width } : {}),
          ...(video.height ? { height: video.height } : {}),
          ...(thumb ? { thumbnail: new InputFile(thumb, "thumb.jpg") } : {}),
        });
      }
    } else if (images.length > 0) {
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await sendPhotos(ctx, images, result.title, caption);
    } else if (result.audio) {
      const ext = result.audioExt === "mp3" ? "mp3" : "m4a";
      const bytes = await fetchMedia(result.audio, 45 * 1024 * 1024);
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await ctx.replyWithAudio(new InputFile(bytes, fileName(result.title, ext)), {
        title: clip(result.title, 60),
        ...(result.author ? { performer: clip(result.author, 60) } : {}),
        ...(result.duration > 0 ? { duration: result.duration } : {}),
      });
    } else {
      throw new DownloadError("No file on that link.");
    }

    const extra = [
      humanDuration(result.duration) ? `${t("Length")}: ${humanDuration(result.duration)}` : "",
      images.length > 1 ? `${t("Photos")}: ${images.length}` : "",
      `${t("Saved with")}: ${result.engine}`,
    ];
    await sendCard(
      ctx,
      downloadDoneHtml(result.title, result.platform, extra),
      downloadDoneKeyboard(Boolean(result.audio) && video !== undefined, url),
    );
  } catch (error) {
    const message = error instanceof DownloadError ? error.message : String(error);
    console.warn("Download send failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(
        `✖ ${t("Could not send the file")}: ${escapeHtml(clip(message, 140))}\n\n${t("Try the link again, or open the post in a browser.")}`,
      ),
      downloadDoneKeyboard(false, url),
    );
  }
}

/** Convert one sent video file into an MP3 and send it back. */
async function runConvert(ctx: Context, fileId: string, name: string): Promise<void> {
  const notice = await ctx.reply(quote(`🎬 ${t("Making the MP3")}…`), { parse_mode: "HTML" });
  try {
    const file = await ctx.api.getFile(fileId);
    if (!file.file_path) throw new DownloadError("Telegram gave no file path.");
    // Telegram lets a bot download a file up to 20 MB only.
    if ((file.file_size ?? 0) > 20 * 1024 * 1024) {
      throw new DownloadError("Telegram lets a bot download a file up to 20 MB.");
    }
    const response = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
    if (!response.ok) throw new DownloadError(`The file host returned HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const ext = (name.split(".").pop() ?? "mp4").toLowerCase();
    const mp3 = await toMp3(bytes, ext);
    const title = name.replace(/\.[^.]+$/, "") || "audio";
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await ctx.replyWithAudio(new InputFile(mp3, fileName(title, "mp3")), {
      title: clip(title, 60),
    });
    await sendCard(ctx, musicDoneHtml(title, "MP4 → MP3", ""), converterKeyboard());
  } catch (error) {
    const message = error instanceof DownloadError ? error.message : String(error);
    console.warn("Convert failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not convert the file")}: ${escapeHtml(clip(message, 140))}`),
      converterKeyboard(),
    );
  }
}

bot.callbackQuery("menu:conv", async (ctx) => {
  convWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🎬 ${t("Send a video file")}` });
  await showCard(ctx, converterHtml(), converterKeyboard());
});

// ---------------------------------------------------------------------------
// Text to voice
// ---------------------------------------------------------------------------

async function runIp(ctx: Context, text: string): Promise<void> {
  const value = text.trim();
  if (!value || isLink(value)) {
    await sendCard(ctx, ipPromptHtml(), ipPromptKeyboard());
    return;
  }


  const notice = await ctx.reply(quote(`🛰 ${t("Reading the address")}…`), { parse_mode: "HTML" });
  try {
    const info = await ipLookup(value);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, ipCardHtml(info), ipCardKeyboard());
  } catch (error) {
    const message = error instanceof DevError ? error.message : String(error);
    console.warn("IP lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that address")}: ${escapeHtml(clip(message, 140))}`),
      ipPromptKeyboard(),
    );
  }
}

async function runPhone(ctx: Context, text: string): Promise<void> {
  const raw = text.trim();
  if (!raw || isLink(raw)) {
    await sendCard(ctx, phonePromptHtml(), phonePromptKeyboard());
    return;
  }

  let info: ReturnType<typeof parsePhone>;
  try {
    info = parsePhone(raw);
  } catch (error) {
    const message = error instanceof DevError ? error.message : String(error);
    await sendCard(ctx, quote(`✖ ${escapeHtml(clip(message, 140))}`), phonePromptKeyboard());
    return;
  }


  const notice = await ctx.reply(quote(`📱 ${t("Reading the number")}…`), { parse_mode: "HTML" });
  let profile: { name?: string; about?: string; publicProfile: boolean; photo?: string } | undefined;
  let problem: string | undefined;
  try {
    profile = await whatsappProfile(info.e164);
  } catch (error) {
    problem = error instanceof OmegaError ? error.message : String(error);
  }
  await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);

  const caption = phoneCardHtml(info, profile, problem);
  const waLink = `https://wa.me/${info.e164.replace(/[^\d]/g, "")}`;
  const photo = profile?.photo ? await fetchThumb(profile.photo) : undefined;
  if (photo) {
    await dropLastCard(ctx);
    const sent = await ctx.replyWithPhoto(new InputFile(photo, "profile.jpg"), {
      caption,
      parse_mode: "HTML",
      reply_markup: phoneCardKeyboard(waLink),
    });
    lastCard.set(sent.chat.id, sent.message_id);
    return;
  }
  await sendCard(ctx, caption, phoneCardKeyboard(waLink));
}

async function runDns(ctx: Context, text: string): Promise<void> {
  const value = text.trim();
  if (!value || isLink(value)) {
    await sendCard(ctx, dnsPromptHtml(), dnsPromptKeyboard());
    return;
  }


  const notice = await ctx.reply(quote(`🧭 ${t("Reading the records")}…`), { parse_mode: "HTML" });
  try {
    const info = await dnsLookup(value);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, dnsCardHtml(info), dnsCardKeyboard());
  } catch (error) {
    const message = error instanceof DevError ? error.message : String(error);
    console.warn("DNS lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that domain")}: ${escapeHtml(clip(message, 140))}`),
      dnsPromptKeyboard(),
    );
  }
}

async function runWhois(ctx: Context, text: string): Promise<void> {
  const value = text.trim();
  if (!value || isLink(value)) {
    await sendCard(ctx, whoisPromptHtml(), whoisPromptKeyboard());
    return;
  }


  const notice = await ctx.reply(quote(`🗂 ${t("Reading the domain data")}…`), { parse_mode: "HTML" });
  try {
    const info = await domainLookup(value);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, whoisCardHtml(info), whoisCardKeyboard());
  } catch (error) {
    const message = error instanceof DevError ? error.message : String(error);
    console.warn("Domain lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that domain")}: ${escapeHtml(clip(message, 140))}`),
      whoisPromptKeyboard(),
    );
  }
}

async function runHead(ctx: Context, text: string): Promise<void> {
  const value = text.trim();
  if (!value || !isLink(value)) {
    await sendCard(ctx, headPromptHtml(), headPromptKeyboard());
    return;
  }


  const notice = await ctx.reply(quote(`🛡 ${t("Reading the headers")}…`), { parse_mode: "HTML" });
  try {
    const scan = await headerScan(value);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, headCardHtml(scan), headCardKeyboard());
  } catch (error) {
    const message = error instanceof DevError ? error.message : String(error);
    console.warn("Header check failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that site")}: ${escapeHtml(clip(message, 140))}`),
      headPromptKeyboard(),
    );
  }
}

async function runShot(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  const device = shotDeviceOf(userId);
  const url = text.trim();
  if (!isLink(url)) {
    await sendCard(ctx, shotHtml(device), shotKeyboard(device));
    return;
  }


  const notice = await ctx.reply(quote(`🌐 ${t("Taking the picture")}…`), { parse_mode: "HTML" });
  try {
    const png = await websiteShot(url, device);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await dropLastCard(ctx);
    const sent = await ctx.replyWithPhoto(new InputFile(png, "website.png"), {
      caption: shotHtml(device),
      parse_mode: "HTML",
      reply_markup: shotKeyboard(device),
    });
    lastCard.set(sent.chat.id, sent.message_id);
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("Screenshot failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not take the picture")}: ${escapeHtml(clip(message, 140))}`),
      shotKeyboard(device),
    );
  }
}

bot.callbackQuery("menu:dev", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showCard(ctx, devHtml(), devKeyboard());
});

bot.callbackQuery("dev:ip", async (ctx) => {
  ipWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🛰 ${t("Send an IP address")}` });
  await showCard(ctx, ipPromptHtml(), ipPromptKeyboard());
});

bot.callbackQuery("dev:phone", async (ctx) => {
  phoneWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `📱 ${t("Send the number")}` });
  await showCard(ctx, phonePromptHtml(), phonePromptKeyboard());
});

bot.callbackQuery("dev:dns", async (ctx) => {
  dnsWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🧭 ${t("Send the domain")}` });
  await showCard(ctx, dnsPromptHtml(), dnsPromptKeyboard());
});

bot.callbackQuery("dev:whois", async (ctx) => {
  whoisWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🗂 ${t("Send the domain")}` });
  await showCard(ctx, whoisPromptHtml(), whoisPromptKeyboard());
});

bot.callbackQuery("dev:head", async (ctx) => {
  headWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🛡 ${t("Send the website link")}` });
  await showCard(ctx, headPromptHtml(), headPromptKeyboard());
});

bot.callbackQuery("dev:shot", async (ctx) => {
  shotWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🌐 ${t("Send the website link")}` });
  const device = shotDeviceOf(ctx.from.id);
  await showCard(ctx, shotHtml(device), shotKeyboard(device));
});

bot.callbackQuery(/^shot:d:(desktop|mobile)$/, async (ctx) => {
  const device = ctx.match[1] as "desktop" | "mobile";
  shotDevice.set(ctx.from.id, device);
  shotWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, shotHtml(device), shotKeyboard(device));
});

async function runVoice(ctx: Context, text: string): Promise<void> {
  const clean = text.trim();
  const userId = ctx.from?.id ?? 0;
  const prefs = prefsOf(userId);
  if (!clean || isLink(clean)) {
    await sendCard(ctx, voiceHtml(prefs), voiceKeyboard(prefs));
    return;
  }

  const notice = await ctx.reply(quote(`🗣 ${t("Making the voice")}…`), { parse_mode: "HTML" });
  try {
    const { mp3, engine, chars } = await textToSpeech(clean, prefs);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await ctx.replyWithVoice(new InputFile(mp3, fileName("voice", "mp3")));
    await sendCard(
      ctx,
      voiceDoneHtml(clean, engine === "free" ? t("free voice") : "ElevenLabs", chars, prefs),
      voiceKeyboard(prefs),
    );
  } catch (error) {
    const message = error instanceof VoiceError ? error.message : String(error);
    console.warn("Voice failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not make the voice")}: ${escapeHtml(clip(message, 160))}`),
      voiceKeyboard(prefs),
    );
  }
}

// ---------------------------------------------------------------------------
// Image and video maker
// ---------------------------------------------------------------------------

async function runImage(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  const view = creatorOf(imgPrefs, userId);
  const prompt = text.trim().slice(0, PROMPT_MAX_CHARS);
  if (!prompt || isLink(prompt)) {
    await sendCard(ctx, imageHtml(view), imageKeyboard(view));
    return;
  }


  const notice = await ctx.reply(quote(`🖼 ${t("Making the picture")}…`), { parse_mode: "HTML" });
  try {
    const { jpeg, seed } = await generateImage(prompt, view);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await dropLastCard(ctx);
    const sent = await ctx.replyWithPhoto(new InputFile(jpeg, "picture.jpg"), {
      caption: imageDoneHtml(prompt, view, seed),
      parse_mode: "HTML",
      reply_markup: creatorDoneKeyboard("img"),
    });
    lastCard.set(sent.chat.id, sent.message_id);
  } catch (error) {
    const message = error instanceof CreatorError ? error.message : String(error);
    console.warn("Image failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not make the picture")}: ${escapeHtml(clip(message, 160))}`),
      imageKeyboard(view),
    );
  }
}

async function runVideo(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  const view = creatorOf(vidPrefs, userId);
  const prompt = text.trim().slice(0, PROMPT_MAX_CHARS);
  if (!prompt || isLink(prompt)) {
    await sendCard(ctx, videoHtml(view), videoKeyboard(view));
    return;
  }


  const notice = await ctx.reply(quote(`🎬 ${t("Making the video")}…`), { parse_mode: "HTML" });
  try {
    const { mp4 } = await generateVideo(prompt, view);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await dropLastCard(ctx);
    const sent = await ctx.replyWithVideo(new InputFile(mp4, "video.mp4"), {
      caption: videoDoneHtml(prompt, view),
      parse_mode: "HTML",
      reply_markup: creatorDoneKeyboard("vid"),
      supports_streaming: true,
    });
    lastCard.set(sent.chat.id, sent.message_id);
  } catch (error) {
    const message = error instanceof CreatorError ? error.message : String(error);
    console.warn("Video failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not make the video")}: ${escapeHtml(clip(message, 160))}`),
      videoKeyboard(view),
    );
  }
}

bot.callbackQuery("menu:voice", async (ctx) => {
  voiceWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🗣 ${t("Send the words")}` });
  const prefs = prefsOf(ctx.from.id);
  await showCard(ctx, voiceHtml(prefs), voiceKeyboard(prefs));
});

bot.callbackQuery(/^voice:g:(female|male|deep)$/, async (ctx) => {
  const prefs: VoiceSettings = { ...prefsOf(ctx.from.id), gender: ctx.match[1] as VoiceGender };
  voicePrefs.set(ctx.from.id, prefs);
  voiceWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, voiceHtml(prefs), voiceKeyboard(prefs));
});

bot.callbackQuery(/^voice:c:(none|trump|spongebob|robot|narrator|kid)$/, async (ctx) => {
  const character = ctx.match[1] as VoiceCharacter;
  const prefs: VoiceSettings = { ...prefsOf(ctx.from.id), character };
  voicePrefs.set(ctx.from.id, prefs);
  voiceWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, voiceHtml(prefs), voiceKeyboard(prefs));
});

bot.callbackQuery(/^voice:t:(normal|calm|excited|whisper|angry)$/, async (ctx) => {
  const tone = ctx.match[1] as VoiceTone;
  const prefs: VoiceSettings = { ...prefsOf(ctx.from.id), tone };
  voicePrefs.set(ctx.from.id, prefs);
  voiceWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, voiceHtml(prefs), voiceKeyboard(prefs));
});

bot.callbackQuery("menu:img", async (ctx) => {
  imgWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🖼 ${t("Send the description")}` });
  const view = creatorOf(imgPrefs, ctx.from.id);
  await showCard(ctx, imageHtml(view), imageKeyboard(view));
});

bot.callbackQuery("menu:vid", async (ctx) => {
  vidWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🎬 ${t("Send the description")}` });
  const view = creatorOf(vidPrefs, ctx.from.id);
  await showCard(ctx, videoHtml(view), videoKeyboard(view));
});

bot.callbackQuery(/^(img|vid):s:(photo|anime|3d|cyber|cartoon|painting)$/, async (ctx) => {
  const tool = ctx.match[1] as "img" | "vid";
  const store = tool === "img" ? imgPrefs : vidPrefs;
  const view: CreatorView = { ...creatorOf(store, ctx.from.id), style: ctx.match[2] as ImageStyle };
  store.set(ctx.from.id, view);
  (tool === "img" ? imgWaiting : vidWaiting).add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(
    ctx,
    tool === "img" ? imageHtml(view) : videoHtml(view),
    tool === "img" ? imageKeyboard(view) : videoKeyboard(view),
  );
});

bot.callbackQuery(/^(img|vid):r:(square|portrait|landscape)$/, async (ctx) => {
  const tool = ctx.match[1] as "img" | "vid";
  const store = tool === "img" ? imgPrefs : vidPrefs;
  const view: CreatorView = { ...creatorOf(store, ctx.from.id), ratio: ctx.match[2] as ImageRatio };
  store.set(ctx.from.id, view);
  (tool === "img" ? imgWaiting : vidWaiting).add(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(
    ctx,
    tool === "img" ? imageHtml(view) : videoHtml(view),
    tool === "img" ? imageKeyboard(view) : videoKeyboard(view),
  );
});

bot.on("message:photo", async (ctx) => {
  const from = ctx.from;
  if (from && isAdmin(ctx) && broadcastPending.has(from.id)) {
    broadcastPending.delete(from.id);
    await broadcastMessage(ctx);
    return;
  }
  if (!(await guard(ctx))) return;
  if (!from) return;

  const tool = imageToolWaiting.get(from.id);
  if (tool) {
    imageToolWaiting.delete(from.id);
    const largest = ctx.message.photo[ctx.message.photo.length - 1];
    if (!largest) {
      await sendCard(ctx, imageToolPromptHtml(tool), imageToolPromptKeyboard(tool));
      return;
    }
    await runImageTool(ctx, tool, largest.file_id, `photo-${largest.file_unique_id}.jpg`, "image/jpeg");
    return;
  }

  await ctx.reply(quote(`📷 ${t("To use a photo, open More tools → AI tools first.")}`), {
    parse_mode: "HTML",
    reply_markup: aiKeyboard(),
  });
});

bot.on("message:video", async (ctx) => {
  const from = ctx.from;
  if (!(await guard(ctx))) return;
  if (from && convWaiting.delete(from.id)) {
    await runConvert(ctx, ctx.message.video.file_id, ctx.message.video.file_name ?? "video.mp4");
    return;
  }
  await ctx.reply(quote(`🎬 ${t("Tap MP4 to MP3 in the menu first.")}`), { parse_mode: "HTML" });
});

// ---------------------------------------------------------------------------
// XVideos search (name in, list out, then one tap to download)
// ---------------------------------------------------------------------------

/** Load one more page of results into the user's cache, when allowed. */
async function loadMoreXv(cache: { query: string; items: XvItem[]; pagesLoaded: number }, need: number): Promise<void> {
  while (cache.items.length < need && cache.pagesLoaded < XV_MAX_PAGES) {
    let more: XvItem[] = [];
    try {
      more = await searchVideos(cache.query, cache.pagesLoaded + 1);
    } catch (error) {
      console.warn("XVideos page failed:", error instanceof Error ? error.message : error);
    }
    cache.pagesLoaded += 1;
    if (more.length === 0) break;
    const known = new Set(cache.items.map((item) => item.url));
    cache.items.push(...more.filter((item) => !known.has(item.url)));
  }
}

function xvPageCard(cache: { query: string; items: XvItem[]; pagesLoaded: number }, page: number): {
  html: string;
  keyboard: ReturnType<typeof xvResultsKeyboard>;
} {
  const start = page * XV_PAGE_SIZE;
  const slice = cache.items.slice(start, start + XV_PAGE_SIZE);
  const hasNext =
    cache.items.length > start + XV_PAGE_SIZE ||
    (cache.pagesLoaded < XV_MAX_PAGES && slice.length === XV_PAGE_SIZE);
  return {
    html: xvResultsHtml(cache.query, slice, page),
    keyboard: xvResultsKeyboard(slice, start, page > 0, hasNext),
  };
}

async function runXvSearch(ctx: Context, query: string): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  const clean = query.trim().slice(0, 80);
  if (!clean || isLink(clean)) {
    await sendCard(ctx, xvPromptHtml(), xvPromptKeyboard());
    return;
  }

  const notice = await ctx.reply(
    quote(`🔎 ${t("Searching XVideos for")}: <b>${escapeHtml(clean)}</b>…`),
    { parse_mode: "HTML" },
  );

  try {
    const items = await searchVideos(clean, 1);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    if (items.length === 0) {
      await sendCard(
        ctx,
        quote(`✖ ${t("No result for")} <b>${escapeHtml(clean)}</b>.\n\n${t("Try other words.")}`),
        xvPromptKeyboard(),
      );
      return;
    }
    const cache = { query: clean, items, pagesLoaded: 1, at: Date.now() };
    xvCache.set(userId, cache);
    const card = xvPageCard(cache, 0);
    await sendCard(ctx, card.html, card.keyboard);
  } catch (error) {
    const message = error instanceof XvError ? error.message : String(error);
    console.warn("XVideos search failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("The search failed")}: ${escapeHtml(clip(message, 140))}`),
      xvPromptKeyboard(),
    );
  }
}

bot.callbackQuery(/^dl:site:([a-z]+)$/, async (ctx) => {
  const key = ctx.match[1] ?? "";
  if (!ctx.from || !dlSite(key)) {
    await ctx.answerCallbackQuery();
    return;
  }
  await ctx.answerCallbackQuery();
  await showCard(ctx, dlSiteHtml(key), dlSiteKeyboard(key));
});

bot.callbackQuery(/^dl:m:([a-z]+):(video|audio|image)$/, async (ctx) => {
  const key = ctx.match[1] ?? "";
  const mode = (ctx.match[2] ?? "video") as MediaMode;
  const userId = ctx.from?.id;
  if (userId === undefined || !dlSite(key)) {
    await ctx.answerCallbackQuery();
    return;
  }
  if (key === "xvideos") {
    // A name search needs its own flow with the Next button.
    xvMode.set(userId, mode);
    xvWaiting.add(userId);
    await ctx.answerCallbackQuery({ text: `🔞 ${t("Send a name")}` });
    await showCard(ctx, xvPromptHtml(), xvPromptKeyboard());
    return;
  }
  dlWaiting.set(userId, { site: key, mode });
  await ctx.answerCallbackQuery({ text: `📥 ${t("Send the link")}` });
  await showCard(ctx, dlModeHtml(key, mode), dlModeKeyboard(key));
});

bot.callbackQuery("dl:xv", async (ctx) => {
  xvWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🔞 ${t("Send a name")}` });
  await showCard(ctx, xvPromptHtml(), xvPromptKeyboard());
});

bot.callbackQuery(/^xv:page:(\d+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const page = Number(ctx.match[1] ?? 0);
  const cache = xvCache.get(userId);
  if (!cache || Date.now() - cache.at > DL_TTL_MS) {
    await ctx.answerCallbackQuery({ text: t("Search again first"), show_alert: true });
    return;
  }

  const need = (page + 1) * XV_PAGE_SIZE;
  if (cache.items.length < need && cache.pagesLoaded < XV_MAX_PAGES) {
    await ctx.answerCallbackQuery({ text: `⏳ ${t("Loading more")}…` });
    await loadMoreXv(cache, need);
  } else {
    await ctx.answerCallbackQuery();
  }

  if (page > 0 && cache.items.length <= page * XV_PAGE_SIZE) {
    await sendCard(ctx, quote(`✖ ${t("No more results.")}`), xvPromptKeyboard());
    return;
  }

  cache.at = Date.now();
  const card = xvPageCard(cache, page);
  await showCard(ctx, card.html, card.keyboard);
});

bot.callbackQuery(/^xv:dl:(\d+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const cache = xvCache.get(userId);
  const item = cache?.items[Number(ctx.match[1] ?? -1)];
  if (!cache || !item) {
    await ctx.answerCallbackQuery({ text: t("Search again first"), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({ text: `⬇️ ${t("Downloading")}…` });
  await runDownload(ctx, item.url, xvMode.get(userId) ?? "video", true);
});

bot.command(["xv", "xvideos"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) xvWaiting.add(ctx.from.id);
    await sendCard(ctx, xvPromptHtml(), xvPromptKeyboard());
    return;
  }
  await runXvSearch(ctx, payload);
});

bot.command(["dl", "download"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    await sendCard(ctx, downloaderHtml(), downloaderKeyboard());
    return;
  }
  await runDownload(ctx, payload);
});

bot.callbackQuery("dl:audio", async (ctx) => {
  const userId = ctx.from.id;
  const cache = dlCache.get(userId);
  if (!cache || Date.now() - cache.at > DL_TTL_MS || !cache.result.audio) {
    await ctx.answerCallbackQuery({ text: t("Send the link again"), show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({ text: `🎵 ${t("Preparing the audio")}…` });
  try {
    const ext = cache.result.audioExt === "mp3" ? "mp3" : "m4a";
    const bytes = await fetchMedia(cache.result.audio, 45 * 1024 * 1024);
    await ctx.replyWithAudio(new InputFile(bytes, fileName(cache.result.title, ext)), {
      title: clip(cache.result.title, 60),
      ...(cache.result.author ? { performer: clip(cache.result.author, 60) } : {}),
      ...(cache.result.duration > 0 ? { duration: cache.result.duration } : {}),
    });
    await showCard(
      ctx,
      downloadDoneHtml(cache.result.title, cache.result.platform, [t("The audio file is above.")]),
      downloadDoneKeyboard(false, cache.source),
    );
  } catch (error) {
    const message = error instanceof DownloadError ? error.message : String(error);
    console.warn("Audio download failed:", message);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not get the audio")}: ${escapeHtml(clip(message, 140))}`),
      downloadDoneKeyboard(false, cache.source),
    );
  }
});

// ---------------------------------------------------------------------------
// More tools: WhatsApp, Telegram, AI and info
// ---------------------------------------------------------------------------

function normalizeChannelUrl(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  if (!/^https?:\/\/(?:www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]+\/\d+/i.test(withScheme)) return undefined;
  return withScheme;
}

function parseStickerPackName(raw: string): string {
  const value = raw.trim();
  const match = value.match(/t\.me\/addstickers\/([A-Za-z0-9_]+)/i);
  if (match?.[1]) return match[1];
  return value.replace(/^@/, "").split(/[?#\s]/)[0] ?? "";
}

function imageExt(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  return "png";
}

/** Download a file the user sent to the bot. Telegram allows up to 20 MB. */
async function telegramFileBytes(ctx: Context, fileId: string): Promise<Buffer> {
  const file = await ctx.api.getFile(fileId);
  if (!file.file_path) throw new OmegaError("Telegram gave no file path.");
  if ((file.file_size ?? 0) > 20 * 1024 * 1024) {
    throw new OmegaError("Telegram lets a bot download a file up to 20 MB.");
  }
  const response = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`);
  if (!response.ok) throw new OmegaError(`Telegram file download failed (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0) throw new OmegaError("The photo is empty.");
  return bytes;
}

async function sendDocumentCard(
  ctx: Context,
  bytes: Buffer,
  filename: string,
  caption: string,
  keyboard: InlineKeyboard,
): Promise<void> {
  await dropLastCard(ctx);
  const sent = await ctx.replyWithDocument(new InputFile(bytes, filename), {
    caption,
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
  lastCard.set(sent.chat.id, sent.message_id);
}

async function runImageTool(
  ctx: Context,
  tool: ImageTool,
  fileId: string,
  filename: string,
  mime: string,
): Promise<void> {
  const noticeKey =
    tool === "hd" ? "Enhancing the photo" : tool === "bg" ? "Removing the background" : "Reading the photo";
  const notice = await ctx.reply(quote(`🖼 ${t(noticeKey)}…`), { parse_mode: "HTML" });
  try {
    const source = await telegramFileBytes(ctx, fileId);
    const link = await uploadTempFile(source, filename, mime);

    if (tool === "prompt") {
      const prompt = await imageToPrompt(link);
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await sendCard(ctx, imageToolDoneHtml("prompt", prompt), imageToolDoneKeyboard("prompt"));
      return;
    }

    if (tool === "hd") {
      const result = await enhancePhoto(link);
      await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
      await sendDocumentCard(
        ctx,
        result.bytes,
        fileName("hd-photo", imageExt(result.bytes)),
        imageToolDoneHtml("hd", result.engine),
        imageToolDoneKeyboard("hd"),
      );
      return;
    }

    const png = await removeBackground(link);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendDocumentCard(
      ctx,
      png,
      fileName("no-background", "png"),
      imageToolDoneHtml("bg", ""),
      imageToolDoneKeyboard("bg"),
    );
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn(`Image tool ${tool} failed:`, message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not finish the photo")}: ${escapeHtml(clip(message, 160))}`),
      imageToolPromptKeyboard(tool),
    );
  }
}

async function startImageTool(ctx: Context, tool: ImageTool, fromCallback: boolean): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  clearNewInput(userId);
  imageToolWaiting.set(userId, tool);
  if (fromCallback) {
    await ctx.answerCallbackQuery({ text: `📷 ${t("Send a photo")}` });
    await showCard(ctx, imageToolPromptHtml(tool), imageToolPromptKeyboard(tool));
  } else {
    await sendCard(ctx, imageToolPromptHtml(tool), imageToolPromptKeyboard(tool));
  }
}

async function runAiChat(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const question = text.trim().slice(0, 2000);
  if (!question || isLink(question)) {
    await sendCard(ctx, aiChatPromptHtml(), aiChatKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🤖 ${t("Thinking")}…`), { parse_mode: "HTML" });
  try {
    const reply = await aiChat(question);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, aiChatDoneHtml(question, reply), aiChatKeyboard());
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("AI chat failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not get an answer")}: ${escapeHtml(clip(message, 160))}`),
      aiChatKeyboard(),
    );
  }
}

async function runWeather(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const city = text.trim().slice(0, 60);
  if (!city || isLink(city)) {
    await sendCard(ctx, weatherPromptHtml(), weatherKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🌤 ${t("Reading the weather")}…`), { parse_mode: "HTML" });
  try {
    const info = await weatherByCity(city);
    if (!info.temp && info.days.length === 0) throw new OmegaError("No weather data for that city.");
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, weatherCardHtml(info), weatherKeyboard());
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("Weather failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read the weather")}: ${escapeHtml(clip(message, 160))}`),
      weatherKeyboard(),
    );
  }
}

async function runLyrics(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const query = text.trim().slice(0, 90);
  if (!query || isLink(query)) {
    await sendCard(ctx, lyricsPromptHtml(), lyricsKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🎤 ${t("Searching the lyrics")}…`), { parse_mode: "HTML" });
  try {
    const info = await searchLyrics(query);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, lyricsCardHtml(info), lyricsKeyboard(info.url));
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("Lyrics failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not find the lyrics")}: ${escapeHtml(clip(message, 160))}`),
      lyricsKeyboard(),
    );
  }
}

async function runYoutube(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const channel = text.trim().slice(0, 100);
  if (!channel) {
    await sendCard(ctx, youtubePromptHtml(), youtubeKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`▶️ ${t("Reading the channel")}…`), { parse_mode: "HTML" });
  try {
    const info = await youtubeChannel(channel);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, youtubeCardHtml(info), youtubeKeyboard(info.url));
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("YouTube lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that channel")}: ${escapeHtml(clip(message, 160))}`),
      youtubeKeyboard(),
    );
  }
}

async function runQuote(ctx: Context): Promise<void> {
  clearNewInput(ctx.from?.id ?? 0);
  try {
    const item = await randomQuote();
    await sendCard(ctx, quoteCardHtml(item.quote, item.author), quoteKeyboard());
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("Quote failed:", message);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not get a quote")}: ${escapeHtml(clip(message, 160))}`),
      quoteKeyboard(),
    );
  }
}

async function runStickerSearch(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const keyword = text.trim().slice(0, 60);
  if (!keyword || isLink(keyword)) {
    await sendCard(ctx, tgStickersPromptHtml(), tgCancelKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🔍 ${t("Searching sticker packs")}…`), { parse_mode: "HTML" });
  try {
    const packs = await searchStickerPacks(keyword);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    if (packs.length === 0) {
      await sendCard(
        ctx,
        quote(`✖ ${t("No sticker packs found for")} <b>${escapeHtml(keyword)}</b>.`),
        tgCancelKeyboard(),
      );
      return;
    }
    await sendCard(ctx, stickerResultsHtml(keyword, packs), stickerResultsKeyboard(packs));
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("Sticker search failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not search sticker packs")}: ${escapeHtml(clip(message, 160))}`),
      tgCancelKeyboard(),
    );
  }
}

async function runTgPack(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id ?? 0;
  clearNewInput(userId);
  const name = parseStickerPackName(text);
  if (!/^[A-Za-z0-9_]{3,64}$/.test(name)) {
    await sendCard(ctx, tgPackPromptHtml(), tgCancelKeyboard());
    return;
  }

  const notice = await ctx.reply(quote(`🧩 ${t("Reading the sticker pack")}…`), { parse_mode: "HTML" });
  try {
    const pack = await ctx.api.getStickerSet(name);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    const emojis = pack.stickers
      .map((sticker) => sticker.emoji ?? "")
      .filter((value) => value.length > 0)
      .slice(0, 12)
      .join(" ");
    await sendCard(
      ctx,
      tgPackHtml({
        name: pack.name,
        title: pack.title,
        count: pack.stickers.length,
        kind: String(pack.sticker_type),
        emojis,
      }),
      tgPackKeyboard(pack.name),
    );
    for (const sticker of pack.stickers.slice(0, 5)) {
      await ctx.replyWithSticker(sticker.file_id).catch(() => undefined);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Sticker pack lookup failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not read that sticker pack")}: ${escapeHtml(clip(message, 160))}`),
      tgCancelKeyboard(),
    );
  }
}

async function showTelegramId(ctx: Context, fromCallback: boolean): Promise<void> {
  const from = ctx.from;
  const chat = ctx.chat;
  if (!from || !chat) return;
  const reply = ctx.message?.reply_to_message;
  const card = tgIdHtml({
    userId: from.id,
    chatId: chat.id,
    chatType: chat.type,
    username: from.username,
    replyUserId: reply?.from?.id,
    replyChatId: reply?.chat?.id,
  });
  if (fromCallback) await showCard(ctx, card, tgIdKeyboard());
  else await sendCard(ctx, card, tgIdKeyboard());
}

async function runWaReact(ctx: Context, url: string, emoji: string): Promise<void> {
  const notice = await ctx.reply(quote(`🔥 ${t("Sending the reaction")}…`), { parse_mode: "HTML" });
  try {
    await reactWhatsAppChannel(url, emoji);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, waDoneHtml("reaction", url, emoji), waDoneKeyboard());
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("WhatsApp reaction failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not send the reaction")}: ${escapeHtml(clip(message, 160))}`),
      waKeyboard(),
    );
  }
}

async function runWaVote(ctx: Context, url: string, option: string): Promise<void> {
  const notice = await ctx.reply(quote(`🗳 ${t("Sending the vote")}…`), { parse_mode: "HTML" });
  try {
    await voteWhatsAppChannel(url, option);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(ctx, waDoneHtml("vote", url, option), waDoneKeyboard());
  } catch (error) {
    const message = error instanceof OmegaError ? error.message : String(error);
    console.warn("WhatsApp vote failed:", message);
    await ctx.api.deleteMessage(notice.chat.id, notice.message_id).catch(() => undefined);
    await sendCard(
      ctx,
      quote(`✖ ${t("Could not send the vote")}: ${escapeHtml(clip(message, 160))}`),
      waKeyboard(),
    );
  }
}

async function handleWaText(ctx: Context, text: string): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined) return;
  const pending = waPending.get(userId);
  if (!pending) return;
  const raw = text.trim();

  if (pending.step === "url") {
    const url = normalizeChannelUrl(raw);
    if (!url) {
      waPending.delete(userId);
      await sendCard(
        ctx,
        pending.mode === "react" ? waReactUrlHtml() : waVoteUrlHtml(),
        waCancelKeyboard(),
      );
      return;
    }
    pending.url = url;
    pending.step = pending.mode === "react" ? "emoji" : "option";
    waPending.set(userId, pending);
    if (pending.mode === "react") {
      await sendCard(ctx, waReactEmojiHtml(url), waEmojiKeyboard());
    } else {
      await sendCard(ctx, waVoteOptionHtml(url), waCancelKeyboard());
    }
    return;
  }

  if (pending.step === "emoji") {
    const emoji = raw.slice(0, 24);
    if (!emoji || !/^\p{Extended_Pictographic}/u.test(emoji)) {
      waPending.delete(userId);
      await sendCard(ctx, waReactEmojiHtml(pending.url), waCancelKeyboard());
      return;
    }
    waPending.delete(userId);
    await runWaReact(ctx, pending.url, emoji);
    return;
  }

  const option = raw.slice(0, 80);
  if (!option) {
    await sendCard(ctx, waVoteOptionHtml(pending.url), waCancelKeyboard());
    return;
  }
  waPending.delete(userId);
  await runWaVote(ctx, pending.url, option);
}

// Hub buttons.
bot.callbackQuery("menu:more", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, moreHtml(), moreKeyboard());
});

bot.callbackQuery("menu:wa", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, waHtml(), waKeyboard());
});

bot.callbackQuery("menu:tg", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, tgHtml(), tgKeyboard());
});

bot.callbackQuery("menu:ai", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, aiHtml(), aiKeyboard());
});

// WhatsApp buttons.
bot.callbackQuery("wa:profile", async (ctx) => {
  clearNewInput(ctx.from.id);
  phoneWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `👤 ${t("Send the number")}` });
  await showCard(ctx, phonePromptHtml(), phonePromptKeyboard());
});

bot.callbackQuery("wa:react", async (ctx) => {
  clearNewInput(ctx.from.id);
  waPending.set(ctx.from.id, { mode: "react", step: "url", url: "" });
  await ctx.answerCallbackQuery({ text: `🔗 ${t("Send the channel post link")}` });
  await showCard(ctx, waReactUrlHtml(), waCancelKeyboard());
});

bot.callbackQuery("wa:vote", async (ctx) => {
  clearNewInput(ctx.from.id);
  waPending.set(ctx.from.id, { mode: "vote", step: "url", url: "" });
  await ctx.answerCallbackQuery({ text: `🔗 ${t("Send the channel poll link")}` });
  await showCard(ctx, waVoteUrlHtml(), waCancelKeyboard());
});

bot.callbackQuery("wa:cancel", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showCard(ctx, waHtml(), waKeyboard());
});

bot.callbackQuery(/^wa:emoji:(.+)$/, async (ctx) => {
  const userId = ctx.from.id;
  const emoji = ctx.match[1] ?? "";
  const pending = waPending.get(userId);
  if (!pending || pending.mode !== "react" || !pending.url) {
    await ctx.answerCallbackQuery({ text: t("Start the reaction again."), show_alert: true });
    return;
  }
  waPending.delete(userId);
  await ctx.answerCallbackQuery({ text: `🔥 ${t("Sending the reaction")}…` });
  await runWaReact(ctx, pending.url, emoji);
});

// Telegram buttons.
bot.callbackQuery("tg:stickers", async (ctx) => {
  clearNewInput(ctx.from.id);
  stickerWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🔍 ${t("Send a word")}` });
  await showCard(ctx, tgStickersPromptHtml(), tgCancelKeyboard());
});

bot.callbackQuery("tg:pack", async (ctx) => {
  clearNewInput(ctx.from.id);
  tgPackWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🧩 ${t("Send the sticker pack link or name")}` });
  await showCard(ctx, tgPackPromptHtml(), tgCancelKeyboard());
});

bot.callbackQuery("tg:id", async (ctx) => {
  clearNewInput(ctx.from.id);
  await ctx.answerCallbackQuery();
  await showTelegramId(ctx, true);
});

// AI buttons.
bot.callbackQuery(/^ai:(chat|hd|bg|prompt)$/, async (ctx) => {
  const action = ctx.match[1] as "chat" | ImageTool;
  if (action === "chat") {
    clearNewInput(ctx.from.id);
    aiWaiting.add(ctx.from.id);
    await ctx.answerCallbackQuery({ text: `💬 ${t("Send your question")}` });
    await showCard(ctx, aiChatPromptHtml(), aiChatKeyboard());
    return;
  }
  await startImageTool(ctx, action, true);
});

// Info and fun buttons.
bot.callbackQuery("info:weather", async (ctx) => {
  clearNewInput(ctx.from.id);
  weatherWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🌤 ${t("Send a city name")}` });
  await showCard(ctx, weatherPromptHtml(), weatherKeyboard());
});

bot.callbackQuery("info:lyrics", async (ctx) => {
  clearNewInput(ctx.from.id);
  lyricsWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `🎤 ${t("Send the song name")}` });
  await showCard(ctx, lyricsPromptHtml(), lyricsKeyboard());
});

bot.callbackQuery("info:yt", async (ctx) => {
  clearNewInput(ctx.from.id);
  youtubeWaiting.add(ctx.from.id);
  await ctx.answerCallbackQuery({ text: `▶️ ${t("Send the channel name")}` });
  await showCard(ctx, youtubePromptHtml(), youtubeKeyboard());
});

bot.callbackQuery("info:quote", async (ctx) => {
  await ctx.answerCallbackQuery();
  await runQuote(ctx);
});

// Commands for the extra tools.
bot.command(["more", "tools"], async (ctx) => {
  if (!(await guard(ctx))) return;
  if (ctx.from) clearNewInput(ctx.from.id);
  await sendCard(ctx, moreHtml(), moreKeyboard());
});

bot.command(["wa", "whatsapp"], async (ctx) => {
  if (!(await guard(ctx))) return;
  if (ctx.from) clearNewInput(ctx.from.id);
  await sendCard(ctx, waHtml(), waKeyboard());
});

bot.command(["tg", "telegram"], async (ctx) => {
  if (!(await guard(ctx))) return;
  if (ctx.from) clearNewInput(ctx.from.id);
  await sendCard(ctx, tgHtml(), tgKeyboard());
});

bot.command(["ai", "ask"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      aiWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, aiChatPromptHtml(), aiChatKeyboard());
    return;
  }
  await runAiChat(ctx, payload);
});

bot.command(["weather", "w"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      weatherWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, weatherPromptHtml(), weatherKeyboard());
    return;
  }
  await runWeather(ctx, payload);
});

bot.command(["lyrics", "lyric"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      lyricsWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, lyricsPromptHtml(), lyricsKeyboard());
    return;
  }
  await runLyrics(ctx, payload);
});

bot.command(["yt", "youtube"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      youtubeWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, youtubePromptHtml(), youtubeKeyboard());
    return;
  }
  await runYoutube(ctx, payload);
});

bot.command("quote", async (ctx) => {
  if (!(await guard(ctx))) return;
  await runQuote(ctx);
});

bot.command("hd", async (ctx) => {
  if (!(await guard(ctx))) return;
  await startImageTool(ctx, "hd", false);
});

bot.command(["bg", "removebg"], async (ctx) => {
  if (!(await guard(ctx))) return;
  await startImageTool(ctx, "bg", false);
});

bot.command(["imgprompt", "toprompt"], async (ctx) => {
  if (!(await guard(ctx))) return;
  await startImageTool(ctx, "prompt", false);
});

bot.command(["stickers", "sticker"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      stickerWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, tgStickersPromptHtml(), tgCancelKeyboard());
    return;
  }
  await runStickerSearch(ctx, payload);
});

bot.command(["tgpack", "stickerset"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) {
      clearNewInput(ctx.from.id);
      tgPackWaiting.add(ctx.from.id);
    }
    await sendCard(ctx, tgPackPromptHtml(), tgCancelKeyboard());
    return;
  }
  await runTgPack(ctx, payload);
});

bot.command("id", async (ctx) => {
  if (!(await guard(ctx))) return;
  if (ctx.from) clearNewInput(ctx.from.id);
  await showTelegramId(ctx, false);
});

bot.command(["ip", "ipinfo"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) ipWaiting.add(ctx.from.id);
    await sendCard(ctx, ipPromptHtml(), ipPromptKeyboard());
    return;
  }
  await runIp(ctx, payload);
});

bot.command(["phone", "number"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) phoneWaiting.add(ctx.from.id);
    await sendCard(ctx, phonePromptHtml(), phonePromptKeyboard());
    return;
  }
  await runPhone(ctx, payload);
});

bot.command(["dns", "dig"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) dnsWaiting.add(ctx.from.id);
    await sendCard(ctx, dnsPromptHtml(), dnsPromptKeyboard());
    return;
  }
  await runDns(ctx, payload);
});

bot.command(["whois", "domain"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) whoisWaiting.add(ctx.from.id);
    await sendCard(ctx, whoisPromptHtml(), whoisPromptKeyboard());
    return;
  }
  await runWhois(ctx, payload);
});

bot.command(["head", "headers"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) headWaiting.add(ctx.from.id);
    await sendCard(ctx, headPromptHtml(), headPromptKeyboard());
    return;
  }
  await runHead(ctx, payload);
});

bot.command(["ss", "shot", "screenshot"], async (ctx) => {
  if (!(await guard(ctx))) return;
  const payload = ctx.match?.trim() ?? "";
  if (!payload) {
    if (ctx.from) shotWaiting.add(ctx.from.id);
    const device = ctx.from ? shotDeviceOf(ctx.from.id) : "desktop";
    await sendCard(ctx, shotHtml(device), shotKeyboard(device));
    return;
  }
  await runShot(ctx, payload);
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

// The share message. It has no parse mode, so the link stays plain text.
bot.command("share", async (ctx) => {
  await ctx.reply(
    [
      "Get a free panel and VPS to host your sites and bots:",
      "",
      SHARE_LINK,
    ].join("\n"),
  );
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
  await showCard(ctx, menuHtml(), menuKeyboard());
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

  // After the Free Fire button, the next message is a player UID.
  if (from && !text.startsWith("/") && ffWaiting.delete(from.id)) {
    await runFreeFireLookup(ctx, text);
    return;
  }

  // After the music button, the next message is the search text.
  if (from && !text.startsWith("/") && musicWaiting.delete(from.id)) {
    await runMusicSearch(ctx, text);
    return;
  }

  // After the XVideos button, the next message is a search name.
  if (from && !text.startsWith("/") && xvWaiting.delete(from.id)) {
    await runXvSearch(ctx, text);
    return;
  }

  // After the voice button, the next message is the words to speak.
  if (from && !text.startsWith("/") && voiceWaiting.delete(from.id)) {
    await runVoice(ctx, text);
    return;
  }

  // After the image button, the next message is the picture description.
  if (from && !text.startsWith("/") && imgWaiting.delete(from.id)) {
    await runImage(ctx, text);
    return;
  }

  // After the video button, the next message is the clip description.
  if (from && !text.startsWith("/") && vidWaiting.delete(from.id)) {
    await runVideo(ctx, text);
    return;
  }

  // After an extra tool button, the next message is its input.
  if (from && !text.startsWith("/") && aiWaiting.delete(from.id)) {
    await runAiChat(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && weatherWaiting.delete(from.id)) {
    await runWeather(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && lyricsWaiting.delete(from.id)) {
    await runLyrics(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && youtubeWaiting.delete(from.id)) {
    await runYoutube(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && tgPackWaiting.delete(from.id)) {
    await runTgPack(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && stickerWaiting.delete(from.id)) {
    await runStickerSearch(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && waPending.has(from.id)) {
    await handleWaText(ctx, text);
    return;
  }

  // After a dev tool button, the next message is its input.
  if (from && !text.startsWith("/") && ipWaiting.delete(from.id)) {
    await runIp(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && phoneWaiting.delete(from.id)) {
    await runPhone(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && dnsWaiting.delete(from.id)) {
    await runDns(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && whoisWaiting.delete(from.id)) {
    await runWhois(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && headWaiting.delete(from.id)) {
    await runHead(ctx, text);
    return;
  }
  if (from && !text.startsWith("/") && shotWaiting.delete(from.id)) {
    await runShot(ctx, text);
    return;
  }

  // After a platform and format choice, the next message is a link.
  if (from && !text.startsWith("/") && dlWaiting.has(from.id)) {
    const wait = dlWaiting.get(from.id)!;
    if (isLink(text)) {
      dlWaiting.delete(from.id);
      await runDownload(ctx, text, wait.mode);
      return;
    }
    // Audio from YouTube (or another site) can start from a song name.
    if (wait.mode === "audio" && (wait.site === "youtube" || wait.site === "other")) {
      dlWaiting.delete(from.id);
      await runMusicSearch(ctx, text);
      return;
    }
    await sendCard(ctx, dlModeHtml(wait.site, wait.mode), dlModeKeyboard(wait.site));
    return;
  }

  // Any link goes to the downloader.
  if (isLink(text)) {
    await runDownload(ctx, text);
    return;
  }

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
  // A photo sent as a file after an image tool button goes to that tool.
  const pendingImageTool = from ? imageToolWaiting.get(from.id) : undefined;
  if (from && pendingImageTool && (doc.mime_type ?? "").startsWith("image/")) {
    imageToolWaiting.delete(from.id);
    const name = doc.file_name ?? `photo-${doc.file_unique_id}.jpg`;
    await runImageTool(ctx, pendingImageTool, doc.file_id, name, doc.mime_type ?? "image/jpeg");
    return;
  }
  // A file sent after the MP4 to MP3 button goes to the converter.
  if (from && convWaiting.delete(from.id)) {
    const doc = ctx.message.document;
    const name = doc.file_name ?? "video.mp4";
    const mime = doc.mime_type ?? "";
    const looksLikeMedia =
      mime.startsWith("video/") ||
      mime.startsWith("audio/") ||
      /\.(mp4|mov|mkv|webm|m4v|avi|m4a|mp3)$/i.test(name);
    if (looksLikeMedia) {
      await runConvert(ctx, doc.file_id, name);
      return;
    }
    await sendCard(ctx, quote(`✖ ${t("Send a video file")}`), converterKeyboard());
    return;
  }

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
    { command: "menu", description: "Open the tool menu" },
    { command: "share", description: "Free panel and VPS link" },
    { command: "mail", description: "Free Gmail address and inbox" },
    { command: "play", description: "Search and download music" },
    { command: "ff", description: "Free Fire player profile from a UID" },
    { command: "dl", description: "Download a video from a link" },
    { command: "xv", description: "Search XVideos by name" },
    { command: "ip", description: "IP address data" },
    { command: "phone", description: "Phone and WhatsApp OSINT" },
    { command: "dns", description: "DNS records of a domain" },
    { command: "whois", description: "Registration data of a domain" },
    { command: "head", description: "Headers and security of a website" },
    { command: "ss", description: "Picture of a website" },
    { command: "more", description: "WhatsApp, Telegram, AI, weather and more" },
    { command: "wa", description: "WhatsApp profile and channel tools" },
    { command: "tg", description: "Telegram sticker packs and IDs" },
    { command: "ai", description: "Ask the AI a question" },
    { command: "hd", description: "Enhance a photo to HD" },
    { command: "bg", description: "Remove the background from a photo" },
    { command: "imgprompt", description: "Get a prompt from a photo" },
    { command: "weather", description: "Weather for a city" },
    { command: "lyrics", description: "Find song lyrics" },
    { command: "yt", description: "YouTube channel info" },
    { command: "quote", description: "Random quote" },
    { command: "stickers", description: "Search sticker packs" },
    { command: "tgpack", description: "Info for a Telegram sticker pack" },
    { command: "id", description: "Show your Telegram IDs" },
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
// Telegram only accepts A-Z, a-z, 0-9, _ and - in the secret token, but a
// generated host value (Render's generateValue) can contain "+", "/" or "=".
const webhookSecret =
  process.env.WEBHOOK_SECRET?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256) || undefined;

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
