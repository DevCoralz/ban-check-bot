// Free tools from the OmegaTech API (api.omegatech.app), which needs no key:
// AI pictures, AI video clips, a WhatsApp profile from a number and a website
// screenshot.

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

/** Download a file the API points at. */
async function fetchFile(link: string, timeoutMs = 120_000): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(link, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) throw new OmegaError("The file did not download.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new OmegaError("The file is empty.");
    return bytes;
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The file did not download.");
  } finally {
    clearTimeout(timer);
  }
}

/** Pick the first text value that looks like a link. */
function firstLink(data: Record<string, unknown>): string {
  for (const key of ["imageUrl", "image_url", "url", "videoUrl", "video_url", "output", "result"]) {
    const value = data[key];
    if (typeof value === "string" && value.startsWith("http")) return value;
  }
  return "";
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export type OmegaRatio = "square" | "portrait" | "landscape";

const RATIO_TEXT: Record<OmegaRatio, string> = {
  square: "1:1",
  portrait: "9:16",
  landscape: "16:9",
};



/**
 * Make one picture. Three free OmegaTech makers are tried in turn, because
 * any one of them can be down on a given day.
 */
export async function omegaImage(prompt: string, ratio: OmegaRatio): Promise<Buffer> {
  const text = prompt.trim();
  if (!text) throw new OmegaError("Send a description of the picture.");

  // Only the first maker takes the shape of the picture. The other two give a
  // square one, which the caller fits to the picked size.
  const attempts: string[] = [
    `/api/ai/Ai-gen-image?prompt=${encodeURIComponent(text)}&ratio=${RATIO_TEXT[ratio]}`,
    `/api/ai/easemate-image?action=generate&prompt=${encodeURIComponent(text)}`,
    `/api/ai/Z-text2image?action=generate&prompt=${encodeURIComponent(text)}`,
  ];

  let lastError = "The picture service did not answer.";
  for (const path of attempts) {
    try {
      const body = await getJson(path, 120_000);
      const data = (body.data ?? body) as Record<string, unknown>;
      const link = firstLink(data);
      if (!link) throw new OmegaError("The picture service sent no picture.");
      const bytes = await fetchFile(link);
      if (bytes.length > 9 * 1024 * 1024) throw new OmegaError("The picture is too big for Telegram.");
      return bytes;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new OmegaError(lastError);
}

// ---------------------------------------------------------------------------
// Video clips
// ---------------------------------------------------------------------------

/**
 * Make one short AI video clip (about 5 seconds). `sound` asks the service for
 * its own audio track.
 */
export async function omegaVideo(
  prompt: string,
  ratio: OmegaRatio,
  sound = true,
): Promise<Buffer> {
  const text = prompt.trim();
  if (!text) throw new OmegaError("Send a description of the clip.");
  const path =
    `/api/ai/Txt2video?action=generate&prompt=${encodeURIComponent(text)}` +
    `&ratio=${RATIO_TEXT[ratio]}&sound=${sound ? "true" : "false"}`;
  const body = await getJson(path, 240_000);
  const data = (body.data ?? body) as Record<string, unknown>;
  const link = firstLink(data);
  if (!link) throw new OmegaError("The video service sent no video.");
  const bytes = await fetchFile(link, 180_000);
  if (bytes.length < 10_000) throw new OmegaError("The video came out empty.");
  return bytes;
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
  const data = (body.data ?? body) as Record<string, unknown>;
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
  const data = (body.data ?? body) as Record<string, unknown>;
  const link = typeof data.screenshot_url === "string" ? data.screenshot_url : firstLink(data);
  if (!link) throw new OmegaError("The screenshot service sent no picture.");
  const bytes = await fetchFile(link, 60_000);
  if (bytes.length > 9 * 1024 * 1024) throw new OmegaError("The screenshot is too big for Telegram.");
  return bytes;
}
