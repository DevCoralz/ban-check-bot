// Premium (custom animated) emoji for Telegram.
//
// Telegram only lets a bot send custom emoji if the bot owner has a Telegram
// Premium subscription (or the bot bought an extra username on Fragment). When
// that is not true, Telegram silently replaces the tag with the plain emoji we
// put inside it, so the same text is safe for every account.
//
// The ids below were checked with getCustomEmojiStickers; `char` is the emoji
// the sticker stands for, which is also the fallback.
//
// Inline button labels cannot hold the tag. Buttons keep the plain emoji.

export interface PremiumEmoji {
  id: string;
  char: string;
}

export const EMOJI = {
  search: { id: "5874960879434338403", char: "🔎" },
  ban: { id: "5877413297170419326", char: "🚫" },
  mail: { id: "5350421256627838238", char: "📬" },
  inbox: { id: "5433811242135331842", char: "📥" },
  message: { id: "5406631276042002796", char: "📨" },
  gift: { id: "5875180111744995604", char: "🎁" },
  plus: { id: "5397916757333654639", char: "➕" },
  refresh: { id: "5375338737028841420", char: "🔄" },
  back: { id: "5875082500023258804", char: "⬅️" },
  home: { id: "5416041192905265756", char: "🏠" },
  time: { id: "5258419835922030550", char: "🕔" },
  user: { id: "5879770735999717115", char: "👤" },
  warning: { id: "5447644880824181073", char: "⚠️" },
  ok: { id: "5260726538302660868", char: "✅" },
  check: { id: "5206607081334906820", char: "✔️" },
  link: { id: "5271604874419647061", char: "🔗" },
  announce: { id: "5424818078833715060", char: "📣" },
  wait: { id: "5451732530048802485", char: "⏳" },
  party: { id: "5436040291507247633", char: "🎉" },
  sparkle: { id: "5222108309795908493", char: "✨" },
} as const satisfies Record<string, PremiumEmoji>;

export type EmojiName = keyof typeof EMOJI;

/** HTML tag for a message body; falls back to the plain emoji. */
export function em(name: EmojiName): string {
  const item = EMOJI[name];
  return `<tg-emoji emoji-id="${item.id}">${item.char}</tg-emoji>`;
}

/** Custom emoji id, for `icon_custom_emoji_id` on an inline button. */
export function emojiId(name: EmojiName): string {
  return EMOJI[name].id;
}
