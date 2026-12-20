// More free tools from the OmegaTech API (api.omegatech.app), which needs no key:
// WhatsApp channel actions, AI chat, HD photo enhance, background removal,
// image-to-prompt, weather, lyrics, YouTube channel info, sticker packs, quotes.
import { OmegaError } from "./omega.js";

const BASE = "https://api.omegatech.app";
type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function unwrap(body: Json): Json {
  return isObject(body.data) ? body.data : body;
}

function errorFromBody(body: Json, status: number): string {
  const raw = body.error;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (isObject(raw)) {
    const message = textOf(raw.message) || textOf(raw.error) || textOf(raw.code);
    if (message) return message;
  }
  const message = textOf(body.message);
  return message || `HTTP ${status}`;
}

async function parseAnswer(response: Response): Promise<Json> {
  const raw = await response.text();
  let body: Json;
  try {
    body = JSON.parse(raw) as Json;
  } catch {
    throw new OmegaError("The tool service sent no answer.");
  }
  if (!response.ok || body.success === false || body.status === false) {
    throw new OmegaError(errorFromBody(body, response.status));
  }
  return body;
}

async function apiGet(path: string, timeoutMs = 60_000): Promise<Json> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    return await parseAnswer(response);
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The tool service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

async function apiPostForm(path: string, form: FormData, timeoutMs = 60_000): Promise<Json> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      method: "POST",
      body: form,
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    return await parseAnswer(response);
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The tool service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

async function downloadBytes(link: string, timeoutMs = 120_000): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(link, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) throw new OmegaError("The result file did not download.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new OmegaError("The result file is empty.");
    if (bytes.length > 45 * 1024 * 1024) throw new OmegaError("The result is too big for Telegram.");
    return bytes;
  } catch (error) {
    if (error instanceof OmegaError) throw error;
    throw new OmegaError("The result file did not download.");
  } finally {
    clearTimeout(timer);
  }
}

function linkFrom(data: Json, keys: string[]): string {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  }
  return "";
}

// ---------------------------------------------------------------------------
// Temporary upload (needed by the photo tools)
// ---------------------------------------------------------------------------

/** Upload a file to shz.al and return the raw file link the APIs can read. */
export async function uploadTempFile(bytes: Buffer, filename: string, mime = "application/octet-stream"): Promise<string> {
  const form = new FormData();
  form.set("action", "upload");
  form.set("expire", "1h");
  form.set("file", new Blob([new Uint8Array(bytes)], { type: mime || "application/octet-stream" }), filename);
  const body = await apiPostForm("/api/tools/shz-uploader", form, 60_000);
  const data = unwrap(body);
  const files = Array.isArray(data.files) ? data.files : [];
  const first = isObject(files[0]) ? files[0] : undefined;
  if (!first || first.status === false) throw new OmegaError("The photo upload failed.");
  const link = textOf(first.rawUrl) || textOf(first.url) || textOf(first.normalUrl);
  if (!link || !/^https?:\/\//i.test(link)) throw new OmegaError("The photo upload returned no link.");
  return link;
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

export interface EnhancedPhoto {
  bytes: Buffer;
  engine: string;
}

/** Make a photo sharper and 4x larger. Three free engines are tried in turn. */
export async function enhancePhoto(imageUrl: string): Promise<EnhancedPhoto> {
  const source = encodeURIComponent(imageUrl);
  const attempts: Array<{ engine: string; path: string; keys: string[] }> = [
    {
      engine: "Enhanzo 4x",
      path: `/api/tools/Enhanzo?action=upscale&image=${source}&scale=4&faceEnhance=true`,
      keys: ["resultUrl"],
    },
    {
      engine: "Real-ESRGAN 4x",
      path: `/api/tools/Real-ESRGAN?image=${source}&scale=4&faceEnhance=true`,
      keys: ["resultUrl"],
    },
    {
      engine: "HD upscaler",
      path: `/api/ai/Hd?action=upscale&image=${source}&scene=normal&outputFormat=jpg`,
      keys: ["outputUrl"],
    },
  ];

  let last = "The photo service did not answer.";
  for (const attempt of attempts) {
    try {
      const body = await apiGet(attempt.path, 150_000);
      const data = unwrap(body);
      const link = linkFrom(data, attempt.keys) || linkFrom(data, ["imageUrl", "image_url", "url", "output", "result"]);
      if (!link) throw new OmegaError("The photo service sent no picture.");
      const bytes = await downloadBytes(link, 150_000);
      return { bytes, engine: attempt.engine };
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      console.warn(`Photo enhance (${attempt.engine}) failed:`, last);
    }
  }
  throw new OmegaError(last);
}

/** Remove the background from a photo and send back a PNG. */
export async function removeBackground(imageUrl: string): Promise<Buffer> {
  const body = await apiGet(
    `/api/ai/Rwmove-Bg?action=remove&imageUrl=${encodeURIComponent(imageUrl)}`,
    120_000,
  );
  const data = unwrap(body);
  const link = linkFrom(data, ["image_url", "preview_url", "imageUrl", "url"]);
  if (!link) throw new OmegaError("The background service sent no picture.");
  return downloadBytes(link, 120_000);
}

/** Describe a photo as a prompt that can recreate it. */
export async function imageToPrompt(imageUrl: string): Promise<string> {
  const body = await apiGet(
    `/api/ai/imagetoprompt?action=generate&imageUrl=${encodeURIComponent(imageUrl)}`,
    90_000,
  );
  const data = unwrap(body);
  const prompt = textOf(data.prompt) || textOf(body.prompt);
  if (!prompt) throw new OmegaError("The service sent no prompt.");
  return prompt;
}

// ---------------------------------------------------------------------------
// AI chat
// ---------------------------------------------------------------------------

export async function aiChat(message: string): Promise<string> {
  const body = await apiGet(`/api/ai/Deep-ai?action=chat&message=${encodeURIComponent(message)}`, 90_000);
  const data = unwrap(body);
  const reply = textOf(data.reply) || textOf(body.reply);
  if (!reply) throw new OmegaError("The AI sent no answer.");
  return reply;
}

// ---------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------

export interface WeatherDay {
  date: string;
  low: string;
  high: string;
  condition: string;
}

export interface WeatherInfo {
  place: string;
  now: string;
  temp: string;
  condition: string;
  feels: string;
  humidity: string;
  wind: string;
  uv: string;
  visibility: string;
  days: WeatherDay[];
}

const WEATHER_WORDS: Array<[string, string]> = [
  ["晴间多云", "Partly cloudy"],
  ["大部晴朗", "Mostly sunny"],
  ["局部多云", "Partly cloudy"],
  ["大部多云", "Mostly cloudy"],
  ["雷阵雨", "Thunderstorms"],
  ["特大暴雨", "Heavy rain"],
  ["暴雨", "Heavy rain"],
  ["大雨", "Heavy rain"],
  ["中雨", "Moderate rain"],
  ["小雨", "Light rain"],
  ["阵雨", "Showers"],
  ["大雪", "Heavy snow"],
  ["中雪", "Snow"],
  ["小雪", "Light snow"],
  ["多云", "Cloudy"],
  ["阴", "Overcast"],
  ["晴", "Sunny"],
  ["雾", "Fog"],
  ["霾", "Haze"],
  ["浮尘", "Dust"],
  ["大风", "Windy"],
  ["炎热", "Hot"],
  ["寒冷", "Cold"],
  ["雪", "Snow"],
];

function englishCondition(raw: string): string {
  let out = raw;
  for (const [zh, en] of WEATHER_WORDS) out = out.split(zh).join(en);
  return out.replace(/，/g, ", ").trim();
}

export async function weatherByCity(city: string): Promise<WeatherInfo> {
  const body = await apiGet(
    `/api/Search/weather?action=byCity&query=${encodeURIComponent(city)}&lang=en`,
    45_000,
  );
  const data = unwrap(body);
  const location = isObject(data.location) ? data.location : {};
  const current = isObject(data.current) ? data.current : {};
  const cityName = textOf(location.city) || textOf(location.nameEn) || textOf(location.nameZh) || city;
  const country = textOf(location.countryEn) || textOf(location.countryZh);
  const place = country ? `${cityName}, ${country}` : cityName;

  const tempValue = textOf(current.temp);
  const feelsValue = textOf(current.realfeel);
  const humidityValue = textOf(current.humidity);
  const windValue = textOf(current.windSpeed);
  const visibilityValue = textOf(current.visibility);

  const rawDays = Array.isArray(data.daily) ? data.daily.filter(isObject) : [];
  const days: WeatherDay[] = rawDays.slice(0, 3).map((day) => {
    const low = textOf(day.minTemp);
    const high = textOf(day.maxTemp);
    const condition = englishCondition(textOf(day.conditionDay) || textOf(day.conditionNight));
    return {
      date: textOf(day.date),
      low: low ? `${low}°` : "",
      high: high ? `${high}°` : "",
      condition,
    };
  });

  return {
    place,
    now: textOf(current.localTime),
    temp: tempValue ? `${tempValue}°C` : "",
    condition: englishCondition(textOf(current.condition)),
    feels: feelsValue ? `${feelsValue}°C` : "",
    humidity: humidityValue ? `${humidityValue.replace(/%$/, "")}%` : "",
    wind: windValue ? `${windValue.replace(/\s*km\/h$/i, "")} km/h` : "",
    uv: textOf(current.uvIndex),
    visibility: visibilityValue ? `${visibilityValue.replace(/\s*km$/i, "")} km` : "",
    days,
  };
}

// ---------------------------------------------------------------------------
// Lyrics
// ---------------------------------------------------------------------------

export interface LyricsInfo {
  title: string;
  artist: string;
  lyrics: string;
  url: string;
}

export async function searchLyrics(query: string): Promise<LyricsInfo> {
  const body = await apiGet(`/api/tools/lyrics?query=${encodeURIComponent(query)}`, 45_000);
  if (body.found === false) throw new OmegaError("No lyrics found for that song.");
  const lyrics = textOf(body.lyrics);
  if (!lyrics) throw new OmegaError("No lyrics found for that song.");
  return {
    title: textOf(body.title) || query,
    artist: textOf(body.artist),
    lyrics,
    url: textOf(body.url),
  };
}

// ---------------------------------------------------------------------------
// YouTube channel info
// ---------------------------------------------------------------------------

export interface YoutubeInfo {
  name: string;
  url: string;
  subscribers: string;
  videos: string;
  verified: boolean;
  about: string;
}

export async function youtubeChannel(channel: string): Promise<YoutubeInfo> {
  const body = await apiGet(
    `/api/Stalk/Youtube?action=stalk&channel=${encodeURIComponent(channel)}`,
    45_000,
  );
  const data = unwrap(body);
  const name = textOf(data.name) || channel;
  const rawVideos = textOf(data.video_count);
  return {
    name,
    url: textOf(data.url),
    subscribers: textOf(data.subscribers),
    videos: rawVideos && rawVideos !== "-1" ? rawVideos : "",
    verified: data.verified === true,
    about: textOf(data.about),
  };
}

// ---------------------------------------------------------------------------
// Sticker packs (Sticker.ly)
// ---------------------------------------------------------------------------

export interface StickerPack {
  name: string;
  author: string;
  shareUrl: string;
}

export async function searchStickerPacks(keyword: string): Promise<StickerPack[]> {
  const body = await apiGet(
    `/api/tools/Sticker?action=search&keyword=${encodeURIComponent(keyword)}`,
    45_000,
  );
  const data = unwrap(body);
  const result = isObject(data.result) ? data.result : data;
  const raw = Array.isArray(result.stickerPacks)
    ? result.stickerPacks
    : Array.isArray(data.stickerPacks)
      ? data.stickerPacks
      : [];
  const packs: StickerPack[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const packId = textOf(item.packId);
    const shareUrl = textOf(item.shareUrl) || (packId ? `https://sticker.ly/s/${packId}` : "");
    if (!shareUrl) continue;
    const user = isObject(item.user) ? item.user : {};
    packs.push({
      name: textOf(item.name) || packId || "Sticker pack",
      author: textOf(item.authorName) || textOf(user.userName),
      shareUrl,
    });
    if (packs.length >= 8) break;
  }
  return packs;
}

// ---------------------------------------------------------------------------
// WhatsApp channel tools
// ---------------------------------------------------------------------------

/** React to a WhatsApp channel post. Several free providers are tried in turn. */
export async function reactWhatsAppChannel(url: string, emoji: string): Promise<void> {
  const target = encodeURIComponent(url);
  const reaction = encodeURIComponent(emoji);
  const attempts: Array<[string, string]> = [
    ["rch2", `/api/Fun/rch2?action=react&url=${target}&reaction=${reaction}`],
    ["Rch", `/api/Fun/Rch?action=react&url=${target}&emoji=${reaction}`],
    ["ReactCH", `/api/fun/ReactCH?action=react&url=${target}&reaction=${reaction}`],
    ["react-channel", `/api/tools/react-channel?action=react&url=${target}&emojis=${reaction}`],
    ["wa-tool", `/api/tools/wa-tool?action=react&url=${target}&emoji=${reaction}`],
  ];

  for (const [name, path] of attempts) {
    try {
      await apiGet(path, 35_000);
      return;
    } catch (error) {
      console.warn(`WhatsApp reaction (${name}) failed:`, error instanceof Error ? error.message : error);
    }
  }
  throw new OmegaError("The WhatsApp channel service is not available right now. Try again later.");
}

/** Vote in a WhatsApp channel poll. Several free providers are tried in turn. */
export async function voteWhatsAppChannel(url: string, option: string): Promise<void> {
  const target = encodeURIComponent(url);
  const choice = encodeURIComponent(option);
  const attempts: Array<[string, string, number]> = [
    ["wa-tool", `/api/tools/wa-tool?action=vote&url=${target}&option=${choice}`, 20_000],
    ["Rch", `/api/Fun/Rch?action=vote&url=${target}&option=${choice}`, 20_000],
    ["chpoll", `/api/Fun/chpoll?action=vote&url=${target}&message=${choice}`, 20_000],
    ["Yogapoll", `/api/tools/Yogapoll?action=vote&url=${target}&option=${choice}`, 60_000],
  ];

  for (const [name, path, timeoutMs] of attempts) {
    try {
      await apiGet(path, timeoutMs);
      return;
    } catch (error) {
      console.warn(`WhatsApp vote (${name}) failed:`, error instanceof Error ? error.message : error);
    }
  }
  throw new OmegaError("The WhatsApp channel service is not available right now. Try again later.");
}

// ---------------------------------------------------------------------------
// Random quote
// ---------------------------------------------------------------------------

export interface QuoteInfo {
  quote: string;
  author: string;
}

export async function randomQuote(): Promise<QuoteInfo> {
  const body = await apiGet("/api/random/quotes", 30_000);
  const raw = Array.isArray(body.results) ? body.results.filter(isObject) : [];
  if (raw.length === 0) throw new OmegaError("No quote came back.");
  const pick = raw[Math.floor(Math.random() * raw.length)]!;
  return {
    quote: textOf(pick.quote),
    author: textOf(pick.author) || "Unknown",
  };
}
