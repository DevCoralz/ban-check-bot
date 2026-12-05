/** Unicode small-caps ("TinyCaps") styling used across the bot's UI. */
const SMALL_CAPS: Record<string, string> = {
  a: "ᴀ",
  b: "ʙ",
  c: "ᴄ",
  d: "ᴅ",
  e: "ᴇ",
  f: "ғ",
  g: "ɢ",
  h: "ʜ",
  i: "ɪ",
  j: "ᴊ",
  k: "ᴋ",
  l: "ʟ",
  m: "ᴍ",
  n: "ɴ",
  o: "ᴏ",
  p: "ᴘ",
  q: "ǫ",
  r: "ʀ",
  s: "ꜱ",
  t: "ᴛ",
  u: "ᴜ",
  v: "ᴠ",
  w: "ᴡ",
  x: "x",
  y: "ʏ",
  z: "ᴢ",
};

/**
 * Convert the letters in `text` to small caps. HTML tags are left untouched so
 * the result can still be used with parse_mode "HTML".
 */
export function tinyCaps(text: string): string {
  let out = "";
  let inTag = false;

  for (const char of text) {
    if (char === "<") inTag = true;
    if (inTag) {
      out += char;
      if (char === ">") inTag = false;
      continue;
    }
    const lower = char.toLowerCase();
    out += SMALL_CAPS[lower] ?? char;
  }
  return out;
}

/** Wrap HTML in Telegram's quote block, the bot's card style. */
export function quote(html: string): string {
  return `<blockquote>${html}</blockquote>`;
}

/**
 * Wrap a multi-line HTML card in a simple side-line border: a short top/bottom
 * rule (╭──── / ╰────) and a left │ on each line. Matches the user's sample.
 */
export function box(html: string, rule = 12, pre = true): string {
  const lines = html.split("\n");
  const top = "╭" + "─".repeat(rule);
  const bottom = "╰" + "─".repeat(rule);
  const body = lines.map((line) => `│${line}`).join("\n");
  const framed = `${top}\n${body}\n${bottom}`;
  return pre ? `<pre>${framed}</pre>` : framed;
}

/** Escape user-supplied text for Telegram HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
