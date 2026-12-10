// Video downloader for many sites.
//
// Three engines are used, in this order:
//   1. tikwm.com for TikTok. It returns the no-watermark file directly.
//   2. yt-dlp for Instagram, Facebook, X, xvideos and any other site.
//   3. A public cobalt instance for YouTube (it merges video and audio on its
//      own server) and as a fallback when yt-dlp fails.
//
// This module only finds the file links. The bot downloads the bytes itself,
// because Telegram often cannot fetch these links on its own.

import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** Telegram refuses a bot upload above 50 MB. Keep a little room. */
export const MAX_BYTES = 48 * 1024 * 1024;

/**
 * The most one download may take before it is cut into parts. A small host
 * (Render's free plan has 512 MB of memory) needs a lower limit, so set
 * SPLIT_MAX_MB in the environment to change it.
 */
export const SPLIT_MAX_BYTES =
  (Number(process.env.SPLIT_MAX_MB ?? 180) || 180) * 1024 * 1024;

export class DownloadError extends Error {}

export interface MediaItem {
  kind: "video" | "image";
  url: string;
  /** Other links to the same file, tried when the first one refuses. */
  alt?: string[];
  ext: string;
  width?: number;
  height?: number;
  size?: number;
}

export interface MediaResult {
  platform: string;
  title: string;
  author: string;
  thumbnail: string;
  duration: number;
  items: MediaItem[];
  /** A direct audio link, when the engine gives one. */
  audio?: string;
  audioExt?: string;
  engine: string;
}

const PLATFORM_NAMES: Record<string, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  twitter: "X (Twitter)",
  xvideos: "XVideos",
  xnxx: "XNXX",
  pornhub: "Pornhub",
  reddit: "Reddit",
  pinterest: "Pinterest",
  snapchat: "Snapchat",
  vimeo: "Vimeo",
  dailymotion: "Dailymotion",
  twitch: "Twitch",
  soundcloud: "SoundCloud",
  threads: "Threads",
  linkedin: "LinkedIn",
  bilibili: "Bilibili",
  vk: "VK",
  rumble: "Rumble",
  streamable: "Streamable",
  tumblr: "Tumblr",
  likee: "Likee",
  kwai: "Kwai",
  spotify: "Spotify",
};

/** The site name for a link, or the host when we do not know the site. */
export function platformName(url: string): string {
  const platform = detectPlatform(url);
  if (platform) return PLATFORM_NAMES[platform] ?? platform;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Link";
  }
}

export function detectPlatform(url: string): string | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return undefined;
  }
  const rules: Array<[RegExp, string]> = [
    [/(^|\.)tiktok\.com$/, "tiktok"],
    [/(^|\.)instagram\.com$/, "instagram"],
    [/(^|\.)facebook\.com$|(^|\.)fb\.watch$|(^|\.)fb\.me$/, "facebook"],
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, "youtube"],
    [/(^|\.)twitter\.com$|(^|\.)x\.com$/, "twitter"],
    [/(^|\.)xvideos\.com$/, "xvideos"],
    [/(^|\.)xnxx\.com$/, "xnxx"],
    [/(^|\.)pornhub\.com$/, "pornhub"],
    [/(^|\.)reddit\.com$|(^|\.)redd\.it$/, "reddit"],
    [/(^|\.)pinterest\.[a-z.]+$/, "pinterest"],
    [/(^|\.)snapchat\.com$/, "snapchat"],
    [/(^|\.)vimeo\.com$/, "vimeo"],
    [/(^|\.)dailymotion\.com$|(^|\.)dai\.ly$/, "dailymotion"],
    [/(^|\.)twitch\.tv$/, "twitch"],
    [/(^|\.)soundcloud\.com$/, "soundcloud"],
    [/(^|\.)threads\.net$|(^|\.)threads\.com$/, "threads"],
    [/(^|\.)linkedin\.com$/, "linkedin"],
    [/(^|\.)bilibili\.com$/, "bilibili"],
    [/(^|\.)vk\.com$/, "vk"],
    [/(^|\.)rumble\.com$/, "rumble"],
    [/(^|\.)streamable\.com$/, "streamable"],
    [/(^|\.)tumblr\.com$/, "tumblr"],
    [/(^|\.)likee\.video$/, "likee"],
    [/(^|\.)kwai\.com$/, "kwai"],
    [/(^|\.)spotify\.com$/, "spotify"],
  ];
  for (const [pattern, name] of rules) if (pattern.test(host)) return name;
  return undefined;
}

/** True when the text is a link we can try. */
export function isLink(text: string): boolean {
  const clean = text.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  try {
    const url = new URL(clean);
    return url.hostname.includes(".");
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// yt-dlp
// ---------------------------------------------------------------------------

let ytDlpPath: string | undefined | null = null;

/** Find the yt-dlp program once and remember the result. */
function findYtDlp(): string | undefined {
  if (ytDlpPath !== null) return ytDlpPath;

  const candidates = [
    process.env.YT_DLP_PATH ?? "",
    ".venv/bin/yt-dlp",
    "vendor/yt-dlp",
    "/usr/local/bin/yt-dlp",
    "/usr/bin/yt-dlp",
    "yt-dlp",
  ].filter((value) => value.length > 0);

  const onPath = (name: string): string | undefined => {
    for (const dir of (process.env.PATH ?? "").split(":")) {
      if (!dir) continue;
      const full = `${dir}/${name}`;
      if (existsSync(full)) return full;
    }
    return undefined;
  };

  for (const candidate of candidates) {
    if (!candidate.includes("/")) {
      // A bare name is only good when it is really on PATH.
      const found = onPath(candidate);
      if (found) {
        ytDlpPath = found;
        return found;
      }
      continue;
    }
    if (!existsSync(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      ytDlpPath = candidate;
      return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

export function hasYtDlp(): boolean {
  return findYtDlp() !== undefined;
}

interface YtFormat {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  width?: number;
  filesize?: number;
  filesize_approx?: number;
  format_note?: string;
  protocol?: string;
}

interface YtInfo {
  _type?: string;
  url?: string;
  ext?: string;
  title?: string;
  fulltitle?: string;
  uploader?: string;
  channel?: string;
  creator?: string;
  description?: string;
  duration?: number;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string; preference?: number; height?: number }>;
  width?: number;
  height?: number;
  filesize?: number;
  filesize_approx?: number;
  entries?: YtInfo[];
  formats?: YtFormat[];
  vcodec?: string;
  acodec?: string;
  webpage_url?: string;
  extractor_key?: string;
}

/** True when the link is one file, not a playlist that needs a player. */
function isOneFile(format: YtFormat): boolean {
  return typeof format.url === "string" && !/m3u8|dash/i.test(format.protocol ?? "");
}

/** The playable file of one yt-dlp entry: video plus audio in a single file. */
function pickFile(info: YtInfo): YtFormat | undefined {
  const formats = (info.formats ?? []).filter(isOneFile);
  const usable = formats.filter(
    (format) => format.vcodec !== "none" && format.acodec !== "none" && format.url,
  );
  const mp4 = usable.filter((format) => format.ext === "mp4");
  const pool = (mp4.length > 0 ? mp4 : usable).sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  if (pool.length > 0) {
    // Prefer the best file that Telegram will accept.
    const fits = pool.find((format) => {
      const size = format.filesize ?? format.filesize_approx;
      return typeof size === "number" && size > 0 && size <= MAX_BYTES;
    });
    if (fits) return fits;
    const known = pool.filter((format) => (format.filesize ?? format.filesize_approx ?? 0) > 0);
    // Every file is too big: take the smallest, so the size error is the true one.
    if (known.length === pool.length) return known[known.length - 1];
    return pool[0];
  }
  // Some extractors give one direct url and no format list.
  if (typeof info.url === "string" && (info.vcodec ?? "x") !== "none") {
    return {
      url: info.url,
      ext: info.ext ?? "mp4",
      height: info.height,
      width: info.width,
      filesize: info.filesize ?? info.filesize_approx,
      vcodec: info.vcodec,
      acodec: info.acodec,
    };
  }
  return undefined;
}

function pickAudio(info: YtInfo): { url: string; ext: string } | undefined {
  const formats = (info.formats ?? []).filter(
    (format) => isOneFile(format) && format.acodec !== "none" && format.vcodec === "none",
  );
  if (formats.length === 0) return undefined;
  const m4a = formats.filter((format) => format.ext === "m4a");
  const best = (m4a.length > 0 ? m4a : formats).sort(
    (a, b) => (b.filesize ?? 0) - (a.filesize ?? 0),
  )[0];
  if (!best?.url) return undefined;
  return { url: best.url, ext: best.ext ?? "m4a" };
}

function pickThumb(info: YtInfo): string {
  if (info.thumbnail) return info.thumbnail;
  const list = (info.thumbnails ?? []).filter((item) => typeof item.url === "string");
  if (list.length === 0) return "";
  return list.sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0]?.url ?? "";
}

/** Ask the host for the file size when yt-dlp does not know it. */
async function headSize(url: string): Promise<number | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      signal: controller.signal,
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0" },
    });
    const length = Number(response.headers.get("content-length") ?? 0);
    return length > 0 ? length : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function toItem(info: YtInfo): MediaItem | undefined {
  const file = pickFile(info);
  if (file?.url) {
    return {
      kind: "video",
      url: file.url,
      ext: file.ext ?? "mp4",
      width: file.width,
      height: file.height,
      size: file.filesize ?? file.filesize_approx,
    };
  }
  // A photo post: the entry has a direct image url and no video codec.
  if (typeof info.url === "string" && /\.(jpe?g|png|webp)$/i.test(info.url)) {
    return { kind: "image", url: info.url, ext: info.url.split(".").pop() ?? "jpg" };
  }
  return undefined;
}

async function resolveYtDlp(url: string): Promise<MediaResult> {
  const binary = findYtDlp();
  if (!binary) throw new DownloadError("The downloader engine is not installed.");

  const args = [
    "--dump-single-json",
    "--no-warnings",
    "--no-progress",
    "--no-cache-dir",
    "--socket-timeout",
    "20",
    "--retries",
    "2",
    "--playlist-items",
    "1-10",
    "-f",
    "b[ext=mp4]/b/bv*+ba/b",
    url,
  ];

  let stdout: string;
  try {
    const run = await exec(binary, args, {
      timeout: 120_000,
      maxBuffer: 40 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    stdout = run.stdout;
  } catch (error) {
    if (error instanceof DownloadError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const reason = message.split("\n").find((line) => line.includes("ERROR:")) ?? message;
    throw new DownloadError(
      reason.replace(/^.*ERROR:\s*/i, "").split(";")[0]?.slice(0, 160) || "The link did not work.",
    );
  }

  let info: YtInfo;
  try {
    info = JSON.parse(stdout) as YtInfo;
  } catch {
    throw new DownloadError("The link did not give a usable answer.");
  }

  const entries = info.entries ?? [];
  const list = entries.length > 0 ? entries : [info];
  const items: MediaItem[] = [];
  for (const entry of list) {
    if (entry._type === "playlist") continue;
    const item = toItem(entry);
    if (item) items.push(item);
  }
  const first = list[0] ?? info;
  const audio = pickAudio(first);
  // Many hosts hide the size; one HEAD request lets the bot warn before it
  // downloads a file that Telegram will refuse.
  const videoItem = items.find((item) => item.kind === "video");
  if (videoItem && !videoItem.size) {
    videoItem.size = await headSize(videoItem.url);
  }
  // An audio-only site (SoundCloud, Spotify) has no video file.
  if (items.length === 0 && !audio) {
    throw new DownloadError("No video or photo found on that link.");
  }
  const title = (info.title ?? first.title ?? "").trim();

  return {
    platform: platformName(url),
    title: title && title !== "NA" ? title : "Download",
    author: (first.uploader ?? first.channel ?? first.creator ?? "").trim(),
    thumbnail: pickThumb(first),
    duration: Math.round(first.duration ?? info.duration ?? 0),
    items: items.slice(0, 10),
    audio: audio?.url,
    audioExt: audio?.ext,
    engine: "yt-dlp",
  };
}

// ---------------------------------------------------------------------------
// TikTok (tikwm.com)
// ---------------------------------------------------------------------------

interface TikwmBody {
  code?: number;
  msg?: string;
  data?: {
    title?: string;
    id?: string;
    play?: string;
    hdplay?: string;
    wmplay?: string;
    music?: string;
    duration?: number;
    size?: number;
    hd_size?: number;
    images?: string[];
    author?: { unique_id?: string; nickname?: string };
    music_info?: { title?: string; author?: string };
  };
}

function absolute(url: string | undefined): string {
  if (!url) return "";
  if (url.startsWith("http")) return url;
  return `https://www.tikwm.com${url}`;
}

/** Follow a vm.tiktok.com short link to the full post link. */
async function expandShortLink(url: string): Promise<string> {
  if (!/^https?:\/\/(vm|vt)\.tiktok\.com\//i.test(url)) return url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      },
    });
    return response.url || url;
  } catch {
    return url;
  } finally {
    clearTimeout(timer);
  }
}

/** Ask tikwm for the media links. The GET call is tried first, then a POST. */
async function tikwmLookup(link: string): Promise<TikwmBody | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 40_000);
  const headers = {
    accept: "application/json",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  };
  try {
    const get = await fetch(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(link)}&hd=1`,
      { signal: controller.signal, headers },
    );
    if (get.ok) {
      const body = (await get.json()) as TikwmBody;
      if (body.code === 0 && body.data) return body;
    }

    const post = await fetch("https://www.tikwm.com/api/", {
      method: "POST",
      signal: controller.signal,
      headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ url: link, hd: "1" }).toString(),
    });
    if (!post.ok) return undefined;
    return (await post.json()) as TikwmBody;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Stable file links tikwm serves for one post, used when the signed link fails. */
function tikwmFallbacks(id: string | undefined): string[] {
  if (!id) return [];
  return [
    `https://www.tikwm.com/video/media/hdplay/${id}.mp4`,
    `https://www.tikwm.com/video/media/play/${id}.mp4`,
  ];
}

async function resolveTikTok(url: string): Promise<MediaResult> {
  const full = await expandShortLink(url);
  let body = await tikwmLookup(full);
  if ((!body || body.code !== 0) && full !== url) body = await tikwmLookup(url);
  if (!body) throw new DownloadError("The TikTok service did not answer.");

  const data = body.data;
  if (body.code !== 0 || !data) {
    throw new DownloadError(body.msg && body.msg !== "success" ? body.msg : "TikTok link not found.");
  }

  const images = (data.images ?? []).map(absolute).filter((item) => item.length > 0);
  if (images.length > 0) {
    return {
      platform: "TikTok",
      title: (data.title ?? "TikTok photos").trim(),
      author: (data.author?.unique_id ?? "").trim(),
      thumbnail: images[0] ?? "",
      duration: 0,
      items: images.map((item) => ({ kind: "image" as const, url: item, ext: "jpg" })),
      audio: absolute(data.music),
      audioExt: "mp3",
      engine: "tikwm",
    };
  }

  const video = absolute(data.hdplay || data.play || data.wmplay);
  if (!video) throw new DownloadError("TikTok gave no video file.");

  return {
    platform: "TikTok",
    title: (data.title ?? "TikTok video").trim() || "TikTok video",
    author: (data.author?.unique_id ?? "").trim(),
    thumbnail: absolute(data.images?.[0]) || "",
    duration: Math.round(data.duration ?? 0),
    items: [
      {
        kind: "video",
        url: video,
        alt: [absolute(data.play), absolute(data.wmplay), ...tikwmFallbacks(data.id)].filter(
          (item) => item.length > 0 && item !== video,
        ),
        ext: "mp4",
        size: data.hdplay ? (data.hd_size ?? data.size) : data.size,
      },
    ],
    audio: absolute(data.music),
    audioExt: "mp3",
    engine: "tikwm",
  };
}

// ---------------------------------------------------------------------------
// YouTube through the OmegaTech API
// ---------------------------------------------------------------------------

interface OmegaYtBody {
  success?: boolean;
  error?: string;
  data?: {
    title?: string;
    author?: string | null;
    duration?: string;
    durationSeconds?: number;
    thumbnail?: string | null;
    downloadUrl?: string;
    mimeType?: string;
  };
}

/**
 * YouTube refuses this server, but the OmegaTech API resolves the file from
 * its own system, so this engine is tried first for a YouTube link.
 */
async function resolveYouTubeOmega(url: string, quality = "480p"): Promise<MediaResult | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(
      "https://api.omegatech.app/api/download/yt-dl?action=download" +
        `&quality=${quality}&url=${encodeURIComponent(url)}`,
      { signal: controller.signal, headers: { accept: "application/json" } },
    );
    if (!response.ok) return undefined;
    const body = (await response.json()) as OmegaYtBody;
    const data = body.data;
    if (!body.success || !data?.downloadUrl) return undefined;
    return {
      platform: "YouTube",
      title: (data.title ?? "YouTube video").trim(),
      author: (data.author ?? "").trim(),
      thumbnail: data.thumbnail ?? "",
      duration: Math.round(data.durationSeconds ?? 0),
      items: [{ kind: "video", url: data.downloadUrl, ext: "mp4" }],
      engine: "omegatech",
    };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// cobalt (public instances)
// ---------------------------------------------------------------------------

/** Public cobalt instances. The first one that answers is used. */
const COBALT_INSTANCES = [
  "https://co.otomir23.me",
  "https://cobaltapi.cjs.nz",
];

interface CobaltBody {
  status?: string;
  url?: string;
  filename?: string;
  error?: { code?: string };
  picker?: Array<{ type?: string; url?: string; thumb?: string }>;
}

async function tryCobalt(url: string): Promise<MediaResult | undefined> {
  for (const host of COBALT_INSTANCES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await fetch(`${host}/`, {
        method: "POST",
        signal: controller.signal,
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ url, videoQuality: "720", filenameStyle: "basic" }),
      });
      if (!response.ok) continue;
      const body = (await response.json()) as CobaltBody;

      if (body.status === "picker" && body.picker?.length) {
        const images = body.picker.filter((item) => item.type === "photo" && item.url);
        if (images.length > 0) {
          return {
            platform: platformName(url),
            title: "Photos",
            author: "",
            thumbnail: images[0]?.thumb ?? images[0]?.url ?? "",
            duration: 0,
            items: images.map((item) => ({ kind: "image" as const, url: item.url as string, ext: "jpg" })),
            engine: "cobalt",
          };
        }
        const video = body.picker.find((item) => item.url);
        if (!video?.url) continue;
        return {
          platform: platformName(url),
          title: "Video",
          author: "",
          thumbnail: "",
          duration: 0,
          items: [{ kind: "video", url: video.url, ext: "mp4" }],
          engine: "cobalt",
        };
      }

      if ((body.status === "tunnel" || body.status === "redirect") && body.url) {
        const name = (body.filename ?? "").replace(/\.[a-z0-9]+$/i, "");
        return {
          platform: platformName(url),
          title: name || "Video",
          author: "",
          thumbnail: "",
          duration: 0,
          items: [{ kind: "video", url: body.url, ext: "mp4" }],
          engine: "cobalt",
        };
      }
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Page fallback: read og:video / og:image from the page itself
// ---------------------------------------------------------------------------

/** All values of one meta tag name on a page. */
function metaValues(html: string, names: string[]): string[] {
  const values: string[] = [];
  const tags = html.match(/<meta[^>]+>/gi) ?? [];
  for (const tag of tags) {
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!key || !names.includes(key)) continue;
    const content = /content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (content && /^https?:\/\//i.test(content)) values.push(content);
  }
  return values;
}

/**
 * Some sites (Pinterest image pins, for example) have no video format that
 * yt-dlp can read. The page still tells a browser what to show, so read the
 * same meta tags a link preview uses.
 */
async function resolveFromPage(url: string): Promise<MediaResult | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        accept: "text/html,application/xhtml+xml",
      },
    });
    if (!response.ok) return undefined;
    // Some pages (Pinterest) put the preview tags far down the file.
    const html = (await response.text()).slice(0, 4_000_000);
    const title =
      metaValues(html, ["og:title", "twitter:title"])[0] ??
      (/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] ?? "").trim();
    const video = metaValues(html, [
      "og:video:secure_url",
      "og:video:url",
      "og:video",
      "twitter:player:stream",
    ]).find((item) => !/\.m3u8|adapt|manifest/i.test(item));
    const images = [
      ...new Set(
        metaValues(html, ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]),
      ),
    ];
    const thumb = images[0] ?? "";

    if (video) {
      return {
        platform: platformName(url),
        title: title || "Video",
        author: "",
        thumbnail: thumb,
        duration: 0,
        items: [{ kind: "video", url: video, ext: "mp4" }],
        engine: "page",
      };
    }
    if (images.length > 0) {
      return {
        platform: platformName(url),
        title: title || "Photos",
        author: "",
        thumbnail: thumb,
        duration: 0,
        items: images.slice(0, 10).map((item) => ({
          kind: "image" as const,
          url: item,
          ext: (item.split("?")[0]?.split(".").pop() ?? "jpg").toLowerCase(),
        })),
        engine: "page",
      };
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/** Find the file links behind a page link. */
export async function resolve(url: string): Promise<MediaResult> {
  const platform = detectPlatform(url);
  let firstError: Error | undefined;

  if (platform === "tiktok") {
    try {
      return await resolveTikTok(url);
    } catch (error) {
      firstError = error instanceof Error ? error : undefined;
    }
  }

  if (platform === "youtube") {
    // The OmegaTech API does the YouTube lookup on its own servers.
    const omega = await resolveYouTubeOmega(url);
    if (omega) return omega;

    // A hosted cobalt instance merges video and audio for YouTube, which a
    // server without ffmpeg cannot do here.
    const cobalt = await tryCobalt(url);
    if (cobalt) return cobalt;
  }

  try {
    return await resolveYtDlp(url);
  } catch (error) {
    firstError = error instanceof Error ? error : undefined;
  }

  if (platform !== "tiktok") {
    const cobalt = await tryCobalt(url);
    if (cobalt) return cobalt;
  }

  // Last resort: read the preview tags of the page itself.
  const page = await resolveFromPage(url);
  if (page) return page;

  let message =
    firstError?.message && firstError.message.length > 3
      ? firstError.message
      : "Could not read that link.";
  if (platform === "youtube" && /sign in|not a bot/i.test(message)) {
    message =
      "YouTube blocks this server right now. Try again later, or search a song name to get the audio.";
  }
  throw new DownloadError(message);
}

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/**
 * Header sets to try on a file host. TikTok CDNs answer some requests with a
 * 403 when the referer is wrong, so the same link is tried without it too.
 */
const HEADER_SETS: Array<Record<string, string>> = [
  { "user-agent": BROWSER_UA, accept: "*/*", referer: "https://www.tiktok.com/" },
  { "user-agent": BROWSER_UA, accept: "*/*" },
  { "user-agent": "com.zhiliaoapp.musically/2023408030 (Linux; U; Android 13)", accept: "*/*" },
];

/** Fetch the file bytes for one media item. `alts` are tried when a link fails. */
export async function fetchMedia(
  url: string,
  maxBytes = MAX_BYTES,
  alts: string[] = [],
): Promise<Buffer> {
  let lastError: Error = new DownloadError("The file did not download.");

  for (const link of [url, ...alts]) {
    for (const headers of HEADER_SETS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 180_000);
      try {
        const response = await fetch(link, { signal: controller.signal, headers });
        if (!response.ok) {
          lastError = new DownloadError(`The file host returned HTTP ${response.status}.`);
          continue;
        }
        // Stop before a huge file fills the memory.
        const length = Number(response.headers.get("content-length") ?? 0);
        if (length > maxBytes) throw new DownloadError("The file is too big for Telegram.");
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length === 0) {
          lastError = new DownloadError("The file is empty.");
          continue;
        }
        if (bytes.length > maxBytes) throw new DownloadError("The file is too big for Telegram.");
        // An HTML error page is not the file we asked for.
        if (bytes[0] === 0x3c) {
          lastError = new DownloadError("The file host sent a page instead of the file.");
          continue;
        }
        return bytes;
      } catch (error) {
        if (error instanceof DownloadError && /too big/.test(error.message)) throw error;
        lastError = error instanceof Error ? error : new DownloadError(String(error));
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (lastError instanceof DownloadError) throw lastError;
  throw new DownloadError("The file did not download.");
}

/** Fetch the audio of a video, when the engine gave a link. */
export async function fetchAudioOf(result: MediaResult): Promise<Buffer> {
  if (!result.audio) throw new DownloadError("This post has no separate audio.");
  return fetchMedia(result.audio, 45 * 1024 * 1024);
}

/** A markdown-safe short name for the uploaded file. */
export function fileName(title: string, ext: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|\n\r\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${clean || "download"}.${ext}`;
}

// ---------------------------------------------------------------------------
// ffmpeg: cut a big video into parts Telegram accepts
// ---------------------------------------------------------------------------

let ffmpegPath: string | undefined | null = null;

function findFfmpeg(): string | undefined {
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

export function hasFfmpeg(): boolean {
  return findFfmpeg() !== undefined;
}

/** Read the length of a file in seconds, or 0 when it cannot be read. */
async function probeDuration(file: string): Promise<number> {
  const binary = findFfmpeg();
  if (!binary) return 0;
  try {
    await exec(binary, ["-hide_banner", "-i", file], { timeout: 60_000 });
    return 0;
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? "");
    const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
    if (!match) return 0;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
}

export interface VideoPart {
  name: string;
  bytes: Buffer;
}

/** What the user wants back from a link. */
export type MediaMode = "video" | "audio" | "image";

/** Turn any video or audio file into an MP3 file. */
export async function toMp3(bytes: Buffer, ext = "mp4"): Promise<Buffer> {
  const binary = findFfmpeg();
  if (!binary) throw new DownloadError("The converter is not installed on this server.");
  const dir = await mkdtemp(join(tmpdir(), "mp3-"));
  const input = join(dir, `input.${ext || "mp4"}`);
  const output = join(dir, "output.mp3");
  try {
    await writeFile(input, bytes);
    try {
      await exec(
        binary,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          input,
          "-vn",
          "-map",
          "0:a:0",
          "-c:a",
          "libmp3lame",
          "-b:a",
          "192k",
          output,
        ],
        { timeout: 240_000, maxBuffer: 8 * 1024 * 1024 },
      );
    } catch (error) {
      const text = String((error as { stderr?: string }).stderr ?? "");
      console.warn("ffmpeg mp3 failed:", text.slice(0, 300));
      throw new DownloadError("The file has no sound that can be converted.");
    }
    const mp3 = await readFile(output);
    if (mp3.length === 0) throw new DownloadError("The MP3 file came out empty.");
    return mp3;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Cut a video into parts of about `partBytes` each, without a re-encode.
 * The parts play on their own. Join them to get the full video back.
 */
export async function splitVideo(
  bytes: Buffer,
  ext: string,
  duration: number,
  partBytes = 45 * 1024 * 1024,
  maxParts = 8,
): Promise<VideoPart[]> {
  const binary = findFfmpeg();
  if (!binary) throw new DownloadError("This file is too big for Telegram.");

  const count = Math.ceil(bytes.length / partBytes);
  if (count > maxParts) throw new DownloadError("This file is too big for Telegram.");

  const dir = await mkdtemp(join(tmpdir(), "dlparts-"));
  const input = join(dir, `input.${ext || "mp4"}`);
  try {
    await writeFile(input, bytes);
    const seconds = duration > 0 ? duration : await probeDuration(input);
    if (seconds <= 0) throw new DownloadError("This file is too big for Telegram.");

    const segment = Math.max(3, Math.floor(seconds / count));
    await exec(
      binary,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        input,
        "-c",
        "copy",
        "-map",
        "0",
        "-f",
        "segment",
        "-segment_time",
        String(segment),
        "-reset_timestamps",
        "1",
        join(dir, `part%03d.${ext || "mp4"}`),
      ],
      { timeout: 240_000, maxBuffer: 8 * 1024 * 1024 },
    );

    const files = (await readdir(dir)).filter((name) => name.startsWith("part")).sort();
    if (files.length < 2) throw new DownloadError("This file is too big for Telegram.");
    const parts: VideoPart[] = [];
    for (const name of files.slice(0, maxParts)) {
      const data = await readFile(join(dir, name));
      // A part that is still too big cannot be sent at all.
      if (data.length > MAX_BYTES) throw new DownloadError("This file is too big for Telegram.");
      parts.push({ name, bytes: data });
    }
    return parts;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Fetch a small cover image for the video thumbnail. */
export async function fetchThumb(url: string): Promise<Buffer | undefined> {
  if (!url) return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0" },
    });
    if (!response.ok) return undefined;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 200_000) return undefined;
    return bytes;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
