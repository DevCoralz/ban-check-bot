import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export interface TrackedChat {
  id: number;
  type?: string;
  title?: string;
  username?: string;
}

const DB_DIR = "data";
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

const countStmt = db.prepare("SELECT COUNT(*) AS n FROM chats");
const idsStmt = db.prepare("SELECT chat_id FROM chats ORDER BY first_seen");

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
  } catch (error) {
    console.warn("Could not record chat:", error instanceof Error ? error.message : error);
  }
}

/** Every stored chat id, used by /broadcast. */
export function allChatIds(): number[] {
  const rows = idsStmt.all() as Array<{ chat_id: number }>;
  return rows.map((row) => row.chat_id);
}

export function chatCount(): number {
  const row = countStmt.get() as { n: number } | undefined;
  return row?.n ?? 0;
}
