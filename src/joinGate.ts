import { InlineKeyboard, type Api } from "grammy";
import type { ChannelConfig } from "./config.js";
import { box, quote, tinyCaps } from "./lib/tinycaps.js";

const JOINED_STATUSES = new Set(["creator", "administrator", "member"]);

export interface MembershipStatus {
  ok: boolean;
  missing: ChannelConfig[];
  /** Channels the bot cannot inspect (not admin); they are skipped, not fatal. */
  skipped: Array<{ channel: ChannelConfig; error: string }>;
}

/**
 * Check that the user is in every configured channel. The bot has to be an
 * administrator in each channel for getChatMember to work.
 */
export async function checkMembership(
  api: Api,
  channels: ChannelConfig[],
  userId: number,
): Promise<MembershipStatus> {
  const results = await Promise.all(
    channels.map(async (channel) => {
      try {
        const member = await api.getChatMember(channel.chatId, userId);
        return { channel, joined: JOINED_STATUSES.has(member.status), error: undefined };
      } catch (error) {
        return {
          channel,
          joined: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );

  // A channel the bot cannot read (no admin rights, deleted chat, …) is skipped
  // instead of blocking everyone who tries to verify.
  const missing = results
    .filter((result) => result.error === undefined && !result.joined)
    .map((result) => result.channel);
  const skipped = results
    .filter((result) => result.error !== undefined)
    .map((result) => ({ channel: result.channel, error: result.error as string }));

  return { ok: missing.length === 0, missing, skipped };
}

export function joinKeyboard(channels: ChannelConfig[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const channel of channels) {
    keyboard.url(`📣 ${tinyCaps(channel.label)}`.slice(0, 64), channel.url).row();
  }
  keyboard.text("✅ ᴠᴇʀɪꜰʏ", "verify_join");
  return keyboard;
}

export function joinPromptHtml(channels: ChannelConfig[]): string {
  const list = channels
    .map((channel, index) => `${index + 1}. 📣 ${tinyCaps(channel.label)}`)
    .join("\n");

  const inner = [
    tinyCaps("To use this bot you must join all of our channels first."),
    "",
    `📢 <b>${tinyCaps("Our channels")}</b>`,
    list,
    "",
    `<b>${tinyCaps("How to verify")}</b>`,
    tinyCaps("1. Tap each button below and join the channel."),
    tinyCaps("2. Come back here and tap") + " ✅ " + tinyCaps("Verify"),
    "",
    `<i>${tinyCaps("If you leave a channel, access is blocked again until you rejoin.")}</i>`,
  ].join("\n");

  return [
    `🔒 <b>${tinyCaps("Access required")}</b>`,
    "",
    quote(box(inner)),
  ].join("\n");
}

export function verifiedHtml(): string {
  const inner = [
    tinyCaps("You now have access to the ban checker."),
    "",
    `<b>${tinyCaps("How to check a number")}</b>`,
    "<code>? +27212345678</code>",
    "",
    tinyCaps("Several at once, separated by commas:"),
    "<code>? +27212345678, 37312345678, 5512345678</code>",
    "",
    tinyCaps("Number format doesn't matter — spaces, dashes, brackets and a leading + are all fine."),
    "",
    `<b>${tinyCaps("Status keys")}</b>`,
    "🟢 " + tinyCaps("not banned"),
    "🟠 " + tinyCaps("temporarily banned"),
    "🔴 " + tinyCaps("permanent ban"),
    "⚪ " + tinyCaps("unknown"),
  ].join("\n");

  return [
    `✅ <b>${tinyCaps("Verified")}</b>`,
    "",
    quote(box(inner)),
  ].join("\n");
}

export function homeHtml(): string {
  const inner = [
    `<b>${tinyCaps("Usage")}</b>`,
    "<code>? +27212345678</code>",
    "",
    tinyCaps("Check several at once by separating them with commas:"),
    "<code>? +27212345678, 37312345678, 5512345678</code>",
    "",
    tinyCaps("Number format doesn't matter."),
    "",
    `<b>${tinyCaps("Status keys")}</b>`,
    "🟢 " + tinyCaps("not banned"),
    "🟠 " + tinyCaps("temporarily banned"),
    "🔴 " + tinyCaps("permanent ban"),
    "⚪ " + tinyCaps("unknown"),
  ].join("\n");

  return [
    `🔍 <b>${tinyCaps("Ban checker")}</b>`,
    "",
    quote(box(inner)),
  ].join("\n");
}
