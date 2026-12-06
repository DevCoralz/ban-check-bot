import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export interface TrackedChat {
  id: number;
  type?: string;
  title?: string;
  username?: string;
}

const DB_DIR = process.env.DATA_DIR?.trim() || "data";
const DB_PATH = `${DB_DIR}/chats.db`;
const LEGACY_JSON = `${DB_DIR}/broadcast-targets.json`;

mkdirSync(DB_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    chat_id    INTEGER PRIMARY KEY,
    type       TEXT,
    title      TEXT,
    username   TEXT,
    first_seen INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL
  )
`);

const upsertStmt = db.prepare(`
  INSERT INTO chats (chat_id, type, title, username, first_seen, last_seen)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(chat_id) DO UPDATE SET
    type     = COALESCE(excluded.type, chats.type),
    title    = COALESCE(excluded.title, chats.title),
    username = COALESCE(excluded.username, chats.username),
    last_seen = excluded.last_seen
`);

// Merge used when restoring a snapshot: keep the earliest first_seen and the
// latest last_seen, and never drop details we already know.
const mergeStmt = db.prepare(`
  INSERT INTO chats (chat_id, type, title, username, first_seen, last_seen)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(chat_id) DO UPDATE SET
    type       = COALESCE(excluded.type, chats.type),
    title      = COALESCE(excluded.title, chats.title),
    username   = COALESCE(excluded.username, chats.username),
    first_seen = MIN(chats.first_seen, excluded.first_seen),
    last_seen  = MAX(chats.last_seen, excluded.last_seen)
`);

const countStmt = db.prepare("SELECT COUNT(*) AS n FROM chats");
const idsStmt = db.prepare("SELECT chat_id FROM chats ORDER BY first_seen");
const allStmt = db.prepare(
  "SELECT chat_id, type, title, username, first_seen, last_seen FROM chats ORDER BY first_seen",
);

// ---------------------------------------------------------------------------
// Optional off-box snapshot: a private GitHub Gist keeps the broadcast targets
// across redeploys on hosts with an ephemeral disk (Render's free plan).
// Enabled by CHATS_GIST_ID + GITHUB_TOKEN; silently local-only otherwise.
// ---------------------------------------------------------------------------
const GIST_FILE = "chats.json";

interface GistConfig {
  id: string;
  token: string;
}

// Read lazily: this module may be imported before dotenv has run.
function gistConfig(): GistConfig | undefined {
  const id = process.env.CHATS_GIST_ID?.trim();
  const token = (
    process.env.GITHUB_TOKEN ??
    process.env.GITHUB_ACCESS_TOKEN ??
    process.env.GH_TOKEN
  )?.trim();
  return id && token ? { id, token } : undefined;
}

export function remoteSnapshotEnabled(): boolean {
  return Boolean(gistConfig());
}

interface SnapshotRow {
  id: number;
  type?: string;
  title?: string;
  username?: string;
  first_seen: number;
  last_seen: number;
}

function snapshot(): SnapshotRow[] {
  const rows = allStmt.all() as Array<{
    chat_id: number;
    type: string | null;
    title: string | null;
    username: string | null;
    first_seen: number;
    last_seen: number;
  }>;
  return rows.map((row) => ({
    id: row.chat_id,
    type: row.type ?? undefined,
    title: row.title ?? undefined,
    username: row.username ?? undefined,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
  }));
}

function gistHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ban-check-bot",
    "Content-Type": "application/json",
  };
}

/** Pull the gist snapshot into SQLite. Safe to call when a snapshot is missing. */
export async function restoreFromRemote(): Promise<number> {
  const gist = gistConfig();
  if (!gist) return 0;
  try {
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      headers: gistHeaders(gist.token),
    });
    if (!response.ok) {
      console.warn(`⚠ Chat snapshot not restored (HTTP ${response.status})`);
      return 0;
    }
    const body = (await response.json()) as {
      files?: Record<string, { content?: string; truncated?: boolean }>;
    };
    const content = body.files?.[GIST_FILE]?.content;
    if (!content?.trim()) return 0;
    const parsed = JSON.parse(content) as { chats?: SnapshotRow[] } | SnapshotRow[];
    const rows = Array.isArray(parsed) ? parsed : (parsed.chats ?? []);
    let restored = 0;
    for (const row of rows) {
      if (!Number.isSafeInteger(row?.id) || row.id === 0) continue;
      mergeStmt.run(
        row.id,
        row.type ?? null,
        row.title ?? null,
        row.username ?? null,
        Number.isFinite(row.first_seen) ? row.first_seen : Date.now(),
        Number.isFinite(row.last_seen) ? row.last_seen : Date.now(),
      );
      restored += 1;
    }
    if (restored > 0) console.log(`→ Restored ${restored} chat(s) from remote snapshot`);
    return restored;
  } catch (error) {
    console.warn("⚠ Could not restore chat snapshot:", error instanceof Error ? error.message : error);
    return 0;
  }
}

let pushTimer: NodeJS.Timeout | undefined;
let pushing = false;

async function pushSnapshot(): Promise<void> {
  const gist = gistConfig();
  if (!gist || pushing) return;
  pushing = true;
  try {
    const content = `${JSON.stringify({ updated_at: new Date().toISOString(), chats: snapshot() }, null, 2)}\n`;
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      method: "PATCH",
      headers: gistHeaders(gist.token),
      body: JSON.stringify({ files: { [GIST_FILE]: { content } } }),
    });
    if (!response.ok) {
      console.warn(`⚠ Chat snapshot save failed (HTTP ${response.status})`);
    }
  } catch (error) {
    console.warn("⚠ Could not save chat snapshot:", error instanceof Error ? error.message : error);
  } finally {
    pushing = false;
  }
}

/** Debounced snapshot save, so a burst of messages costs one write. */
function schedulePush(): void {
  if (!remoteSnapshotEnabled()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    void pushSnapshot();
  }, 5_000);
  pushTimer.unref?.();
}

// One-time migration from the old JSON list, if any.
function migrateLegacy(): void {
  const row = countStmt.get() as { n: number } | undefined;
  if ((row?.n ?? 0) > 0) return;
  if (!existsSync(LEGACY_JSON)) return;
  try {
    const arr = JSON.parse(readFileSync(LEGACY_JSON, "utf8"));
    if (!Array.isArray(arr)) return;
    const now = Date.now();
    for (const value of arr) {
      const id = Number(value);
      if (Number.isSafeInteger(id) && id !== 0) {
        upsertStmt.run(id, null, null, null, now, now);
      }
    }
  } catch {
    // ignore a corrupt legacy file
  }
}

migrateLegacy();

/** Insert or refresh a chat the bot has seen. */
export function recordChat(chat: TrackedChat): void {
  if (!Number.isSafeInteger(chat.id) || chat.id === 0) return;
  try {
    const now = Date.now();
    upsertStmt.run(
      chat.id,
      chat.type ?? null,
      chat.title ?? null,
      chat.username ?? null,
      now,
      now,
    );
    schedulePush();
  } catch (error) {
    console.warn("Could not record chat:", error instanceof Error ? error.message : error);
  }
}

/** Every stored chat id, used by /broadcast. */
export function allChatIds(): number[] {
  const rows = idsStmt.all() as Array<{ chat_id: number }>;
  return rows.map((row) => row.chat_id);
}

export interface ChatRow {
  id: number;
  type?: string;
  title?: string;
  username?: string;
  last_seen: number;
}

/** Every tracked chat with its details, used by the status dashboard. */
export function listChats(): ChatRow[] {
  const rows = allStmt.all() as Array<{
    chat_id: number;
    type: string | null;
    title: string | null;
    username: string | null;
    last_seen: number;
  }>;
  return rows.map((row) => ({
    id: row.chat_id,
    type: row.type ?? undefined,
    title: row.title ?? undefined,
    username: row.username ?? undefined,
    last_seen: row.last_seen,
  }));
}

export function chatCount(): number {
  const row = countStmt.get() as { n: number } | undefined;
  return row?.n ?? 0;
}
