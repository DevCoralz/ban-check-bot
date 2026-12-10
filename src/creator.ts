// Image and short video maker. Both use free picture services, so the tools
// work with no account and no key.
//
// Two picture engines are used, in this order:
//   1. Pollinations, which gives a large picture. Its free tier allows one
//      picture every 45 seconds per server, so it fails under load.
//   2. a0.dev, which answers every time but gives a smaller picture.
//
// The video is 20 seconds long. It is made from one AI picture with five slow
// camera moves, which keeps it inside the free limits of both engines. A real
// text to video service needs a paid account.

import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export class CreatorError extends Error {}

/** Longest prompt one request accepts. */
export const PROMPT_MAX_CHARS = 400;

/** The length of a generated video, in seconds. */
export const VIDEO_SECONDS = 20;

/** One camera move per this many seconds of video. */
const SCENE_SECONDS = 4;

export type ImageStyle = "photo" | "anime" | "3d" | "cyber" | "cartoon" | "painting";
export type ImageRatio = "square" | "portrait" | "landscape";

export interface CreatorSettings {
  style: ImageStyle;
  ratio: ImageRatio;
}

export const STYLE_LABEL: Record<ImageStyle, string> = {
  photo: "Photo",
  anime: "Anime",
  "3d": "3D render",
  cyber: "Cyberpunk",
  cartoon: "Cartoon",
  painting: "Painting",
};

export const RATIO_LABEL: Record<ImageRatio, string> = {
  square: "Square 1:1",
  portrait: "Portrait 9:16",
  landscape: "Landscape 16:9",
};

const STYLE_PROMPT: Record<ImageStyle, string> = {
  photo: "photograph, realistic, natural light, sharp focus, 50mm lens",
  anime: "anime artwork, clean line art, vivid colors",
  "3d": "3d render, octane, soft studio light, detailed",
  cyber: "cyberpunk, neon lights, night city, cinematic",
  cartoon: "cartoon illustration, bold outlines, flat colors",
  painting: "oil painting, textured brush strokes, fine art",
};

const RATIO_SIZE: Record<ImageRatio, [number, number]> = {
  square: [1024, 1024],
  portrait: [768, 1344],
  landscape: [1344, 768],
};

/** The a0.dev API takes the shape as `9:16` style text. */
const RATIO_ASPECT: Record<ImageRatio, string> = {
  square: "1:1",
  portrait: "9:16",
  landscape: "16:9",
};

function buildPrompt(prompt: string, style: ImageStyle): string {
  return `${prompt.trim()}, ${STYLE_PROMPT[style]}`;
}

/** A Pollinations key is optional; it lifts the free limit. */
function pollinationsKey(): string | undefined {
  return process.env.POLLINATIONS_API_KEY?.trim() || undefined;
}

function pollinationsUrl(prompt: string, settings: CreatorSettings, seed: number): string {
  const [width, height] = RATIO_SIZE[settings.ratio];
  const key = pollinationsKey();
  return (
    `https://image.pollinations.ai/prompt/${encodeURIComponent(buildPrompt(prompt, settings.style))}` +
    `?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux` +
    (key ? `&token=${encodeURIComponent(key)}` : "")
  );
}

function a0Url(prompt: string, settings: CreatorSettings): string {
  return (
    `https://api.a0.dev/assets/image?aspect=${RATIO_ASPECT[settings.ratio]}` +
    `&text=${encodeURIComponent(buildPrompt(prompt, settings.style))}`
  );
}

/** Read one picture from a URL. Returns bytes and their type. */
async function fetchPicture(url: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    // a0.dev answers with a redirect to the file.
    const response = await fetch(url, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const wait = /(\d+)\s*s/i.exec(body);
      throw new CreatorError(
        response.status === 402 || response.status === 429
          ? `The picture service is busy. Try again in ${wait?.[1] ?? "45"} seconds.`
          : `The picture service returned HTTP ${response.status}.`,
      );
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1_000) throw new CreatorError("The picture service sent no picture.");
    // An HTML page is not a picture.
    if (bytes[0] === 0x3c && bytes[1] !== 0x3f) {
      throw new CreatorError("The picture service sent a page instead of a picture.");
    }
    return bytes;
  } catch (error) {
    if (error instanceof CreatorError) throw error;
    throw new CreatorError("The picture service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// ffmpeg helpers
// ---------------------------------------------------------------------------

let ffmpegPath: string | undefined | null = null;

export function findFfmpeg(): string | undefined {
  if (ffmpegPath !== null) return ffmpegPath;
  const candidates = [
    process.env.FFMPEG_PATH ?? "",
    ".venv/bin/ffmpeg",
    "vendor/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/usr/bin/ffmpeg",
    "ffmpeg",
  ].filter((value) => value.length > 0);

  for (const candidate of candidates) {
    if (!candidate.includes("/")) {
      for (const dir of (process.env.PATH ?? "").split(":")) {
        if (!dir) continue;
        const full = `${dir}/${candidate}`;
        if (existsSync(full)) {
          ffmpegPath = full;
          return full;
        }
      }
      continue;
    }
    if (!existsSync(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      ffmpegPath = candidate;
      return candidate;
    } catch {
      continue;
    }
  }
  ffmpegPath = undefined;
  return undefined;
}

/** Telegram shows a JPEG or PNG as a photo; a0.dev sends WebP. */
async function toJpeg(bytes: Buffer): Promise<Buffer> {
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (isJpeg) return bytes;
  const binary = findFfmpeg();
  if (!binary) return bytes;
  const dir = await mkdtemp(join(tmpdir(), "pic-"));
  const input = join(dir, "in.img");
  const output = join(dir, "out.jpg");
  try {
    await writeFile(input, bytes);
    await exec(
      binary,
      ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-frames:v", "1", "-q:v", "3", output],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return await readFile(output);
  } catch (error) {
    console.warn("Picture convert failed:", String(error).slice(0, 200));
    return bytes;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** One picture, from the large engine first and the fast engine second. */
async function makePicture(prompt: string, settings: CreatorSettings, seed: number): Promise<Buffer> {
  let firstError: unknown;
  try {
    return await fetchPicture(pollinationsUrl(prompt, settings, seed));
  } catch (error) {
    firstError = error;
  }
  try {
    return await fetchPicture(a0Url(prompt, settings));
  } catch (error) {
    throw firstError instanceof CreatorError ? firstError : error;
  }
}

/** Make one picture from a prompt. */
export async function generateImage(
  prompt: string,
  settings: CreatorSettings,
): Promise<{ jpeg: Buffer; seed: number }> {
  const clean = prompt.replace(/\s+/g, " ").trim();
  if (!clean) throw new CreatorError("Send a description of the picture.");
  const seed = Math.floor(Math.random() * 1_000_000);
  const bytes = await makePicture(clean.slice(0, PROMPT_MAX_CHARS), settings, seed);
  return { jpeg: await toJpeg(bytes), seed };
}

// ---------------------------------------------------------------------------
// Video: one picture, five slow camera moves, 20 seconds
// ---------------------------------------------------------------------------

/** The camera moves. Each one lasts SCENE_SECONDS. */
const MOVES: Array<{ zoom: string; x: string; y: string }> = [
  { zoom: "min(1+0.25*on/96,1.25)", x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" },
  { zoom: "max(1.25-0.25*on/96,1)", x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" },
  { zoom: "1.2", x: "(iw-iw/zoom)*on/96", y: "ih/2-(ih/zoom/2)" },
  { zoom: "1.2", x: "iw/2-(iw/zoom/2)", y: "(ih-ih/zoom)*(1-on/96)" },
  { zoom: "min(1+0.15*on/96,1.15)", x: "(iw-iw/zoom)/2", y: "(ih-ih/zoom)/2" },
];

async function pictureToJpegFile(bytes: Buffer, dir: string): Promise<string> {
  const file = join(dir, "scene.jpg");
  await writeFile(file, bytes);
  return file;
}

/** Make the 20 second video. It needs ffmpeg on this server. */
export async function generateVideo(
  prompt: string,
  settings: CreatorSettings,
): Promise<{ mp4: Buffer; scenes: number }> {
  const clean = prompt.replace(/\s+/g, " ").trim();
  if (!clean) throw new CreatorError("Send a description of the video.");

  const binary = findFfmpeg();
  if (!binary) throw new CreatorError("The video maker is not installed on this server.");

  const [width, height] = RATIO_SIZE[settings.ratio];
  const seed = Math.floor(Math.random() * 1_000_000);

  const dir = await mkdtemp(join(tmpdir(), "video-"));
  try {
    const picture = await makePicture(clean.slice(0, PROMPT_MAX_CHARS), settings, seed);
    const source = await pictureToJpegFile(picture, dir);

    const total = Math.ceil(VIDEO_SECONDS / SCENE_SECONDS);
    const frames = SCENE_SECONDS * 24;
    const clips: string[] = [];

    for (let index = 0; index < total; index += 1) {
      const move = MOVES[index % MOVES.length]!;
      const out = join(dir, `clip${index}.mp4`);
      // A little larger than the target keeps the zoom smooth without using
      // too much memory on a small server.
      const bigWidth = Math.round(width * 1.6);
      const bigHeight = Math.round(height * 1.6);
      const filter =
        `scale=${bigWidth}:${bigHeight}:force_original_aspect_ratio=increase,` +
        `crop=${bigWidth}:${bigHeight},` +
        `zoompan=z='${move.zoom}':x='${move.x}':y='${move.y}':` +
        `d=${frames}:s=${width}x${height}:fps=24,format=yuv420p`;
      await exec(
        binary,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-loop",
          "1",
          "-i",
          source,
          "-vf",
          filter,
          "-t",
          String(SCENE_SECONDS),
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "26",
          out,
        ],
        { timeout: 200_000, maxBuffer: 8 * 1024 * 1024 },
      );
      clips.push(out);
    }

    const list = join(dir, "list.txt");
    await writeFile(list, clips.map((file) => `file '${file}'`).join("\n"));
    const output = join(dir, "video.mp4");
    await exec(
      binary,
      ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", output],
      { timeout: 200_000, maxBuffer: 8 * 1024 * 1024 },
    );

    const mp4 = await readFile(output);
    if (mp4.length === 0) throw new CreatorError("The video came out empty.");
    return { mp4, scenes: clips.length };
  } catch (error) {
    if (error instanceof CreatorError) throw error;
    console.warn("Video build failed:", String(error).slice(0, 300));
    throw new CreatorError("Could not make the video. Try again.");
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
