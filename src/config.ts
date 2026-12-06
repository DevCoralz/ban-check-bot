import { existsSync } from "node:fs";

export class ConfigError extends Error {}

export interface ChannelConfig {
  /** Chat id or @username used with getChatMember. */
  chatId: string;
  /** Human name shown on the join button. */
  label: string;
  /** Public link the button opens. */
  url: string;
}

const DEFAULT_CHANNELS: ChannelConfig[] = [
  { chatId: "@theodore_labs", label: "Theodore Labs", url: "https://t.me/theodore_labs" },
  {
    chatId: "@theodore_labs_backup",
    label: "Theodore Labs Backup",
    url: "https://t.me/theodore_labs_backup",
  },
  { chatId: "@srankempire", label: "Srank Empire", url: "https://t.me/srankempire" },
  { chatId: "@kagextech", label: "KageX Tech", url: "https://t.me/kagextech" },
  { chatId: "@bosscybertech", label: "Boss Cyber Tech", url: "https://t.me/bosscybertech" },
];

function parseChannels(raw: string | undefined): ChannelConfig[] {
  if (!raw?.trim()) return DEFAULT_CHANNELS;
  const channels: ChannelConfig[] = [];
  for (const entry of raw.split(",")) {
    const [chatId, label, url] = entry.split("|").map((part) => part.trim());
    if (!chatId) continue;
    const handle = chatId.startsWith("@") ? chatId : chatId.startsWith("http") ? chatId : `@${chatId}`;
    channels.push({
      chatId: handle,
      label: label || handle.replace(/^@/, ""),
      url: url || `https://t.me/${handle.replace(/^@/, "")}`,
    });
  }
  return channels.length > 0 ? channels : DEFAULT_CHANNELS;
}

export interface Config {
  botToken: string;
  checker: "wa" | "mock" | "http";
  checkerUrl?: string;
  checkerToken?: string;
  allowedUserIds: Set<number>;
  /** From TELEGRAM_CHAT_ID: the chat treated as the owner's and notified on start. */
  ownerChatId?: number;
  concurrency: number;
  delayMs: number;
  /** Channels a user must join before using the bot. Empty disables the gate. */
  channels: ChannelConfig[];
  /** Optional image shown above the join prompt (from the project root). */
  gateImage?: string;
}

function parseIds(raw: string | undefined): Set<number> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((value) => Number(value))
      .filter((value) => Number.isSafeInteger(value) && value > 0),
  );
}

function parseChatId(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value !== 0 ? value : undefined;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const botToken = (env.BOT_TOKEN ?? env.TELEGRAM_BOT_TOKEN)?.trim();
  if (!botToken) {
    throw new ConfigError(
      "Bot token is missing. Add TELEGRAM_BOT_TOKEN to this project's secrets (or set BOT_TOKEN in .env).",
    );
  }

  const rawChecker = env.CHECKER?.trim().toLowerCase();
  const checker: Config["checker"] =
    rawChecker === "http" ? "http" : rawChecker === "mock" ? "mock" : "wa";
  const checkerUrl = env.CHECKER_URL?.trim() || undefined;
  if (checker === "http" && !checkerUrl) {
    throw new ConfigError("CHECKER=http requires CHECKER_URL to point at your checker endpoint.");
  }

  const ownerChatId = parseChatId(env.TELEGRAM_CHAT_ID);
  const allowedUserIds = parseIds(env.ALLOWED_USER_IDS);
  // A positive TELEGRAM_CHAT_ID is the owner's private chat, so it doubles as
  // the default allowlist when no explicit user IDs were configured.
  if (allowedUserIds.size === 0 && ownerChatId !== undefined && ownerChatId > 0) {
    allowedUserIds.add(ownerChatId);
  }

  return {
    botToken,
    checker,
    checkerUrl,
    checkerToken: env.CHECKER_TOKEN?.trim() || undefined,
    allowedUserIds,
    ownerChatId,
    concurrency: Math.min(parsePositiveInt(env.CHECK_CONCURRENCY, 2), 5),
    delayMs: parsePositiveInt(env.CHECK_DELAY_MS, 1200),
    channels: parseChannels(env.REQUIRED_CHANNELS),
    gateImage: env.GATE_IMAGE?.trim() || resolveDefaultGateImage(),
  };
}

/** Use the bundled UI image when one exists, without needing configuration. */
function resolveDefaultGateImage(): string | undefined {
  for (const candidate of ["assets/gate.jpg", "assets/gate.png", "assets/gate.webp"]) {
    try {
      if (existsSync(new URL(`../${candidate}`, import.meta.url))) return candidate;
    } catch {
      // ignore and try the next candidate
    }
  }
  return undefined;
}
