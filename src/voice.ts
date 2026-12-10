// Text to speech. Two engines: a free one that needs no account, and
// ElevenLabs as the fallback when the bot owner sets ELEVENLABS_API_KEY.
// Each user picks a gender, a character and a tone; ffmpeg shifts the pitch
// and the speed of the voice to sound like that pick.
// Nothing is stored on disk; the audio goes straight back to the chat.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { findFfmpeg } from "./creator.js";

const exec = promisify(execFile);

export class VoiceError extends Error {}

export type VoiceGender = "female" | "male" | "deep";
export type VoiceCharacter = "none" | "trump" | "spongebob" | "robot" | "narrator" | "kid";
export type VoiceTone = "normal" | "calm" | "excited" | "whisper" | "angry";

export interface VoiceSettings {
  gender: VoiceGender;
  character: VoiceCharacter;
  tone: VoiceTone;
}

export const DEFAULT_VOICE: VoiceSettings = {
  gender: "female",
  character: "none",
  tone: "normal",
};

/** Pitch and speed each pick adds to the voice. */
const GENDER_PITCH: Record<VoiceGender, number> = { female: 1.05, male: 0.88, deep: 0.76 };
const CHARACTER_PITCH: Record<VoiceCharacter, number> = {
  none: 1,
  trump: 0.85,
  spongebob: 1.45,
  robot: 0.96,
  narrator: 0.9,
  kid: 1.3,
};
const CHARACTER_SPEED: Record<VoiceCharacter, number> = {
  none: 1,
  trump: 0.97,
  spongebob: 1.04,
  robot: 0.95,
  narrator: 0.93,
  kid: 1.02,
};
const TONE_SPEED: Record<VoiceTone, number> = {
  normal: 1,
  calm: 0.92,
  excited: 1.15,
  whisper: 0.9,
  angry: 1.12,
};
const TONE_VOLUME: Record<VoiceTone, number> = {
  normal: 1,
  calm: 1,
  excited: 1.12,
  whisper: 0.7,
  angry: 1.2,
};

/** Longest text one request may send. */
export const VOICE_MAX_CHARS = 1200;

/** Free engine: Google's translate voice. It takes about 190 letters at once. */
const FREE_LIMIT = 180;

/** A default ElevenLabs voice (Rachel) when none is configured. */
const DEFAULT_ELEVEN_VOICE = "21m00Tcm4TlvDq8ikWAM";

export type VoiceEngine = "free" | "elevenlabs";

export interface VoiceResult {
  mp3: Buffer;
  engine: VoiceEngine;
  chars: number;
}

/** True when the owner added their own ElevenLabs key. */
export function elevenKey(): string | undefined {
  return process.env.ELEVENLABS_API_KEY?.trim() || undefined;
}

/** Cut the text into pieces the free engine accepts, on spaces where possible. */
function chunkText(text: string, limit: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const chunks: string[] = [];
  let current = "";
  for (const word of words) {
    if (word.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += limit) chunks.push(word.slice(i, i + limit));
      continue;
    }
    if ((current ? `${current} ${word}` : word).length > limit) {
      chunks.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function freeSpeech(text: string): Promise<Buffer> {
  const parts = chunkText(text, FREE_LIMIT);
  const buffers: Buffer[] = [];
  for (const part of parts) {
    const url =
      "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en" +
      `&q=${encodeURIComponent(part)}`;
    const response = await fetch(url, {
      headers: {
        // The endpoint answers a plain bot user agent with an error page.
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        referer: "https://translate.google.com/",
      },
    });
    if (!response.ok) throw new VoiceError(`The free voice service returned HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    // MP3 frames start with 0xFF; an HTML error page does not.
    if (bytes.length < 200 || bytes[0] !== 0xff) {
      throw new VoiceError("The free voice service returned no audio.");
    }
    buffers.push(bytes);
  }
  if (buffers.length === 0) throw new VoiceError("The text is empty.");
  return Buffer.concat(buffers);
}

async function elevenSpeech(text: string, key: string): Promise<Buffer> {
  const voice = process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_ELEVEN_VOICE;
  const model = process.env.ELEVENLABS_MODEL?.trim() || "eleven_multilingual_v2";
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model }),
    },
  );
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: { message?: string } | string };
      const message = typeof body.detail === "string" ? body.detail : body.detail?.message;
      if (message) detail = `${detail}: ${message}`;
    } catch {
      // keep the status code
    }
    throw new VoiceError(`ElevenLabs refused the request (${detail}).`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0) throw new VoiceError("ElevenLabs returned no audio.");
  return bytes;
}

/** The ffmpeg filter that turns the plain voice into the user's pick. */
export function voiceFilter(settings: VoiceSettings): string {
  const pitch = GENDER_PITCH[settings.gender] * CHARACTER_PITCH[settings.character];
  const speed = CHARACTER_SPEED[settings.character] * TONE_SPEED[settings.tone];
  const volume = TONE_VOLUME[settings.tone];
  const parts = [
    "aresample=44100",
    `asetrate=${Math.round(44100 * pitch)}`,
    "aresample=44100",
    `atempo=${Math.min(1.4, Math.max(0.7, speed)).toFixed(2)}`,
  ];
  // The robot gets a flat, ringing voice.
  if (settings.character === "robot") parts.push("aecho=0.8:0.9:40:0.3");
  if (settings.tone === "whisper") parts.push("highpass=f=300", "lowpass=f=7000");
  if (volume !== 1) parts.push(`volume=${volume.toFixed(2)}`);
  return parts.join(",");
}

/** Apply the pitch and speed picks to an MP3 file, when ffmpeg is present. */
async function applyVoice(settings: VoiceSettings, mp3: Buffer): Promise<Buffer> {
  const binary = findFfmpeg();
  const plain =
    settings.gender === "female" &&
    settings.character === "none" &&
    settings.tone === "normal";
  if (!binary || plain) return mp3;

  const dir = await mkdtemp(join(tmpdir(), "voice-"));
  const input = join(dir, "in.mp3");
  const output = join(dir, "out.mp3");
  try {
    await writeFile(input, mp3);
    await exec(
      binary,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        input,
        "-af",
        voiceFilter(settings),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        output,
      ],
      { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const bytes = await readFile(output);
    return bytes.length > 0 ? bytes : mp3;
  } catch (error) {
    console.warn("Voice effect failed:", String(error).slice(0, 200));
    return mp3;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Speak the text. The free engine goes first and ElevenLabs is the fallback,
 * so the tool works with no account and gets better when a key is present.
 */
export async function textToSpeech(
  text: string,
  settings: VoiceSettings = DEFAULT_VOICE,
): Promise<VoiceResult> {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new VoiceError("Send the words to speak.");
  const body = clean.slice(0, VOICE_MAX_CHARS);

  let freeError: string | undefined;
  try {
    const mp3 = await applyVoice(settings, await freeSpeech(body));
    return { mp3, engine: "free", chars: body.length };
  } catch (error) {
    freeError = error instanceof Error ? error.message : String(error);
  }

  const key = elevenKey();
  if (key) {
    const mp3 = await applyVoice(settings, await elevenSpeech(body, key));
    return { mp3, engine: "elevenlabs", chars: body.length };
  }

  throw new VoiceError(
    `${freeError ?? "The free voice service failed."} Add ELEVENLABS_API_KEY as a fallback voice.`,
  );
}
