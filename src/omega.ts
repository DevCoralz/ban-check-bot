// Free tools from the OmegaTech API (api.omegatech.app), which needs no key:
// song lyrics, a WhatsApp profile from a number, a website screenshot and
// emoji reactions on a WhatsApp channel post.

const BASE = "https://api.omegatech.app";

export class OmegaError extends Error {}

interface OmegaBody {
  success?: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

async function getJson(path: string, timeoutMs = 60_000): Promise<OmegaBody> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    const text = await response.text();
    let body: OmegaBody;
    try {
      body = JSON.parse(text) as OmegaBody;
    } catch {
      throw new OmegaError("The tool service sent no answer.");
    }
    if (!response.ok || body.success === false) {
      const detail = typeof body.error === "string" ? body.error : `HTTP ${response.status}`;
      throw new OmegaError(detail);
    }
    return body;
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The tool service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Lyrics
// ---------------------------------------------------------------------------

export interface SongLyrics {
  title: string;
  artist: string;
  lyrics: string;
}

export async function findLyrics(query: string): Promise<SongLyrics> {
  const body = await getJson(`/api/tools/lyrics?query=${encodeURIComponent(query)}`, 45_000);
  const lyrics = typeof body.lyrics === "string" ? body.lyrics.trim() : "";
  if (body.found === false || !lyrics) throw new OmegaError("No lyrics found for that song.");
  return {
    title: typeof body.title === "string" ? body.title : query,
    artist: typeof body.artist === "string" ? body.artist : "",
    lyrics,
  };
}

// ---------------------------------------------------------------------------
// WhatsApp profile
// ---------------------------------------------------------------------------

export interface WaProfile {
  e164: string;
  name?: string;
  about?: string;
  photo?: string;
  publicProfile: boolean;
}

export async function whatsappProfile(number: string): Promise<WaProfile> {
  const clean = number.replace(/[^\d]/g, "");
  if (clean.length < 7) throw new OmegaError("Send the number with the country code.");
  const body = await getJson(`/api/tools/whatsapp-profile?number=${encodeURIComponent(clean)}`, 45_000);
  const data = (body.data ?? {}) as Record<string, unknown>;
  return {
    e164: typeof data.e164 === "string" ? data.e164 : `+${clean}`,
    name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : undefined,
    about: typeof data.about === "string" && data.about.trim() ? data.about.trim() : undefined,
    photo: typeof data.profilePic === "string" ? data.profilePic : undefined,
    publicProfile: data.hasPublicProfile === true,
  };
}

// ---------------------------------------------------------------------------
// Website screenshot
// ---------------------------------------------------------------------------

export type ShotDevice = "desktop" | "mobile";

export async function websiteShot(url: string, device: ShotDevice): Promise<Buffer> {
  const body = await getJson(
    `/api/tools/ssweb?action=screenshot&device=${device}&url=${encodeURIComponent(url)}`,
    90_000,
  );
  const data = (body.data ?? {}) as Record<string, unknown>;
  const link = typeof data.screenshot_url === "string" ? data.screenshot_url : "";
  if (!link) throw new OmegaError("The screenshot service sent no picture.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(link, { signal: controller.signal });
    if (!response.ok) throw new OmegaError("The screenshot did not download.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new OmegaError("The screenshot is empty.");
    if (bytes.length > 9 * 1024 * 1024) throw new OmegaError("The screenshot is too big for Telegram.");
    return bytes;
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The screenshot did not download.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// WhatsApp channel reactions
// ---------------------------------------------------------------------------

/** A channel post link looks like https://whatsapp.com/channel/CODE/123. */
export function isChannelPost(url: string): boolean {
  return /^https?:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]+\/\d+/i.test(url.trim());
}

/**
 * Put emojis on a channel post. Two free services are tried, because either
 * of them can be down on a given day.
 */
export async function reactToChannel(link: string, emojis: string): Promise<string> {
  const url = link.trim();
  if (!isChannelPost(url)) {
    throw new OmegaError("Send a channel post link that ends with the post number.");
  }
  const list = emojis.trim() || "🔥";
  const query = `url=${encodeURIComponent(url)}&emojis=${encodeURIComponent(list)}&reaction=${encodeURIComponent(list)}`;
  const attempts = [`/api/tools/react-channel?action=react&${query}`, `/api/fun/ReactCH?action=react&${query}`];

  let lastError = "The reaction service did not answer.";
  for (const path of attempts) {
    try {
      const body = await getJson(path, 90_000);
      const text =
        typeof body.message === "string"
          ? body.message
          : typeof body.result === "string"
            ? body.result
            : "Reaction sent.";
      return text;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new OmegaError(lastError);
}
