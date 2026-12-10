// XVideos search. yt-dlp cannot search the site, so we read the public search
// page and take the video blocks from its HTML. Nothing is stored on disk.

export class XvError extends Error {}

export interface XvItem {
  /** Full page link, ready for the downloader. */
  url: string;
  title: string;
  thumb: string;
  duration: string;
  quality: string;
}

const BASE = "https://www.xvideos.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** Decode the few entities that appear in titles and links. */
function decode(value: string): string {
  return value
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function first(block: string, pattern: RegExp): string {
  const match = block.match(pattern);
  return match?.[1] ? decode(match[1]) : "";
}

/** Read one page of search results. Page 1 is the first page. */
export async function searchVideos(query: string, page = 1): Promise<XvItem[]> {
  const target = `${BASE}/?k=${encodeURIComponent(query)}&p=${Math.max(1, page)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  let html: string;
  try {
    const response = await fetch(target, {
      signal: controller.signal,
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml",
        "accept-language": "en-US,en;q=0.9",
      },
    });
    if (!response.ok) throw new XvError(`XVideos returned HTTP ${response.status}.`);
    html = await response.text();
  } catch (error) {
    if (error instanceof XvError) throw error;
    throw new XvError("The XVideos search did not answer.");
  } finally {
    clearTimeout(timer);
  }

  // Each result is one thumb block. Split on its wrapper, then read the parts.
  const blocks = html.split('<div id="video_').slice(1);
  const items: XvItem[] = [];
  const seen = new Set<string>();

  for (const raw of blocks) {
    const block = raw.slice(0, raw.indexOf("</script>") + 9 || undefined);
    const path = first(block, /<p class="title"><a href="([^"]+)"/);
    if (!path.startsWith("/video.")) continue;
    const url = `${BASE}${path}`;
    if (seen.has(url)) continue;
    seen.add(url);

    const title =
      first(block, /<p class="title"><a [^>]*title="([^"]*)"/) ||
      first(block, /<p class="title"><a [^>]*>([^<]*)</) ||
      "Untitled";
    const thumb = first(block, /data-mzl="([^"]+)"/) || first(block, /data-src="([^"]+)"/);
    const duration = first(block, /<span class="duration">([^<]+)</);
    const quality = first(block, /class="video-hd-mark">([^<]+)</);

    items.push({ url, title, thumb, duration, quality });
  }

  return items;
}
