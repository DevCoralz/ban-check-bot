// Apple Music search and download, through the Omegatech API.
// Search returns a short list of songs; download returns a direct MP3 link
// that we fetch ourselves, so Telegram receives an upload and not a URL.

const API = "https://api.omegatech.app/api/Search/Applemusic";

export interface Track {
  title: string;
  artist: string;
  explicit: boolean;
  cover: string;
  url: string;
}

export interface TrackFile {
  title: string;
  artist: string;
  album: string;
  duration: string;
  cover: string;
  downloadUrl: string;
}

export class MusicError extends Error {}

interface SearchBody {
  success?: boolean;
  data?: {
    total?: number;
    results?: Array<{
      title?: string;
      artist?: string;
      explicit?: boolean;
      cover?: string;
      url?: string;
    }>;
  };
}

interface DownloadBody {
  success?: boolean;
  data?: {
    title?: string;
    artist?: string;
    album?: string;
    duration?: string;
    thumb?: string;
    downloadUrl?: string;
    url?: string;
  };
  downloadUrl?: string;
  url?: string;
}

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new MusicError(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error instanceof MusicError) throw error;
    throw new MusicError("The music service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

/** Up to five songs that match the text. */
export async function searchTracks(query: string): Promise<Track[]> {
  const body = (await getJson(
    `${API}?action=search&query=${encodeURIComponent(query)}`,
    30_000,
  )) as SearchBody;

  const results = body.data?.results ?? [];
  if (!body.success || results.length === 0) {
    throw new MusicError("No song found.");
  }

  return results.slice(0, 5).map((row) => ({
    title: (row.title ?? "").trim() || "Unknown title",
    artist: (row.artist ?? "").trim() || "Unknown artist",
    explicit: row.explicit === true,
    cover: row.cover ?? "",
    url: row.url ?? "",
  }));
}

/** The direct MP3 link for one song. */
export async function getTrackFile(query: string, trackUrl: string): Promise<TrackFile> {
  const body = (await getJson(
    `${API}?action=download&query=${encodeURIComponent(query)}&url=${encodeURIComponent(trackUrl)}`,
    60_000,
  )) as DownloadBody;

  const link =
    body.data?.downloadUrl ?? body.downloadUrl ?? body.data?.url ?? body.url ?? "";
  if (!body.success || !link) {
    throw new MusicError("The download link is not ready.");
  }

  return {
    title: (body.data?.title ?? "").trim(),
    artist: (body.data?.artist ?? "").trim(),
    album: (body.data?.album ?? "").trim(),
    duration: (body.data?.duration ?? "").trim(),
    cover: (body.data?.thumb ?? "").trim(),
    downloadUrl: link,
  };
}

/**
 * A small JPEG of the album cover, for the audio thumbnail.
 * Apple serves the same art as JPEG when the name ends in `.jpg`, and
 * Telegram refuses thumbnails above 200 KB, so a small size is asked for.
 */
export async function fetchCover(url: string): Promise<Buffer | undefined> {
  if (!url) return undefined;
  const small = url.replace(/\/\d+x\d+bb\.(webp|jpg|png)$/i, "/320x320bb.jpg");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(small, { signal: controller.signal });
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

/** Fetch the MP3 bytes. Telegram rejects a link with spaces, so we upload. */
export async function fetchAudio(url: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new MusicError(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new MusicError("The file is empty.");
    return bytes;
  } catch (error) {
    if (error instanceof MusicError) throw error;
    throw new MusicError("Could not fetch the song file.");
  } finally {
    clearTimeout(timer);
  }
}
