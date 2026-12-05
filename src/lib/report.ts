import type { BanStatus, CheckResult, ResultField } from "../checker.js";
import { box, escapeHtml, quote, tinyCaps as t } from "./tinycaps.js";

const LABELS: Record<BanStatus, string> = {
  permanently_banned: "🔴 ʙᴀɴɴᴇᴅ",
  temporarily_banned: "🟠 ᴛᴇᴍᴘ ʙᴀɴ",
  active: "🟢 ɴᴏᴛ ʙᴀɴɴᴇᴅ",
  unknown: "⚪ ᴜɴᴋɴᴏᴡɴ",
};

/**
 * Each status gets its own colour band at the top of the quoted card. Telegram
 * cannot colour text, so the band is drawn with the matching colour emoji.
 */
const STATUS_BAND: Record<BanStatus, string> = {
  permanently_banned: "🟥🟥🟥🟥🟥🟥🟥🟥",
  temporarily_banned: "🟧🟧🟧🟧🟧🟧🟧🟧",
  active: "🟩🟩🟩🟩🟩🟩🟩🟩",
  unknown: "⬜⬜⬜⬜⬜⬜⬜⬜",
};

/** Digits kept visible before the rest of the number is hidden as a spoiler. */
const PHONE_VISIBLE_CHARS = 6;

/** `+23481` stays visible, every digit after it is hidden behind a spoiler. */
export function maskPhone(number: string): string {
  const shown = number.slice(0, PHONE_VISIBLE_CHARS);
  const hidden = number.slice(PHONE_VISIBLE_CHARS);
  if (!hidden) return escapeHtml(shown);
  return `${escapeHtml(shown)}<tg-spoiler>${escapeHtml(hidden)}</tg-spoiler>`;
}

export function summarize(results: CheckResult[]): string {
  const counts: Record<BanStatus, number> = {
    permanently_banned: 0,
    temporarily_banned: 0,
    active: 0,
    unknown: 0,
  };
  for (const result of results) counts[result.status] += 1;

  const parts = [`${t("Checked")} ${results.length} ${t(results.length === 1 ? "number" : "numbers")}`];
  if (counts.permanently_banned) parts.push(`🔴 ${counts.permanently_banned} ${t("permanent")}`);
  if (counts.temporarily_banned) parts.push(`🟠 ${counts.temporarily_banned} ${t("temp banned")}`);
  if (counts.active) parts.push(`🟢 ${counts.active} ${t("not banned")}`);
  if (counts.unknown) parts.push(`⚪ ${counts.unknown} ${t("unknown")}`);
  return parts.join(" · ");
}

function fieldsFor(result: CheckResult): ResultField[] {
  if (result.fields?.length) return result.fields;
  const fields: ResultField[] = [{ label: "Status", value: LABELS[result.status] }];
  if (result.detail) fields.push({ label: "Reason", value: result.detail });
  return fields;
}

/** One result rendered as the quoted card used across the bot's replies. */
export function formatResultCard(result: CheckResult): string {
  const rows = fieldsFor(result)
    .map((field) => {
      const value = field.label === "Phone" ? maskPhone(field.value) : escapeHtml(field.value);
      return `│<b>${escapeHtml(t(field.label))}:</b> ${value}`;
    })
    .join("\n");
  const framed = `╭${"─".repeat(12)}\n${rows}\n╰${"─".repeat(12)}`;
  return quote(`${STATUS_BAND[result.status]}\n${framed}`);
}

export function formatSkipped(invalid: string[]): string | undefined {
  if (invalid.length === 0) return undefined;
  const lines = [`⚠️ <b>${t("Skipped")} ${invalid.length} ${t(invalid.length === 1 ? "entry" : "entries")}</b>`];
  for (const entry of invalid) lines.push(`• <code>${escapeHtml(entry)}</code>`);
  return quote(lines.join("\n"));
}
