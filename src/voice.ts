// Text to speech. Two engines: a free one that needs no account, and
// ElevenLabs as the fallback when the bot owner sets ELEVENLABS_API_KEY.
// Nothing is stored on disk; the audio goes straight back to the chat.

export class VoiceError extends Error {}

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

/**
 * Speak the text. The free engine goes first and ElevenLabs is the fallback,
 * so the tool works with no account and gets better when a key is present.
 */
export async function textToSpeech(text: string): Promise<VoiceResult> {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new VoiceError("Send the words to speak.");
  const body = clean.slice(0, VOICE_MAX_CHARS);

  let freeError: string | undefined;
  try {
    return { mp3: await freeSpeech(body), engine: "free", chars: body.length };
  } catch (error) {
    freeError = error instanceof Error ? error.message : String(error);
  }

  const key = elevenKey();
  if (key) {
    return { mp3: await elevenSpeech(body, key), engine: "elevenlabs", chars: body.length };
  }

  throw new VoiceError(
    `${freeError ?? "The free voice service failed."} Add ELEVENLABS_API_KEY as a fallback voice.`,
  );
}
