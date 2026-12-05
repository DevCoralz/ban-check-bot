export interface ParsedNumbers {
  valid: string[];
  invalid: string[];
}

const ALLOWED_CHARS = /^\+?[\d\s\-().]+$/;

/**
 * Turn user input such as "0044 7700 900123" or "(415) 555-0123" into
 * "+447700900123" style numbers. Returns null when it is not a usable number.
 */
export function normalizeNumber(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !ALLOWED_CHARS.test(trimmed)) return null;

  let digits = trimmed.replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);

  if (!/^\d{7,15}$/.test(digits)) return null;
  return `+${digits}`;
}

/**
 * Split a message into numbers. Entries are separated by newlines, commas or
 * semicolons; spaces inside an entry are treated as grouping, so
 * "+1 (415) 555-0123" is one number rather than five.
 */
export function parseNumbers(input: string): ParsedNumbers {
  const entries = input
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  const add = (number: string) => {
    if (seen.has(number)) return;
    seen.add(number);
    valid.push(number);
  };

  for (const entry of entries) {
    const whole = normalizeNumber(entry);
    if (whole) {
      add(whole);
      continue;
    }

    // Fall back to space-separated entries, e.g. "123 +4567".
    const parts = entry.split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      invalid.push(entry);
      continue;
    }
    for (const part of parts) {
      const normalized = normalizeNumber(part);
      if (normalized) add(normalized);
      else invalid.push(part);
    }
  }

  return { valid, invalid };
}
