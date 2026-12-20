// Off-box backup of the users table.
//
// Render's free plan throws the container disk away on every deploy, so the
// local SQLite file alone loses the user list. When a GitHub gist and a
// token are configured, the users table is copied to that gist after each
// change and loaded back on boot. Turso (see db.ts) takes over when it is set,
// and this backup then does nothing.
import { all, run } from "./db.js";

const GIST_FILE = "users.json";
const PUSH_DELAY_MS = 5_000;

interface GistConfig {
  id: string;
  token: string;
}

interface UserRow {
  id: number;
  username?: string | null;
  created_at?: number;
}

function gistConfig(): GistConfig | undefined {
  // Turso already keeps the data, so the copy is not needed.
  if (process.env.TURSO_DATABASE_URL?.trim()) return undefined;
  const id = process.env.CHATS_GIST_ID?.trim() || process.env.USERS_GIST_ID?.trim();
  const token = (
    process.env.GITHUB_TOKEN ??
    process.env.GITHUB_ACCESS_TOKEN ??
    process.env.GH_TOKEN
  )?.trim();
  return id && token ? { id, token } : undefined;
}

export function userBackupEnabled(): boolean {
  return Boolean(gistConfig());
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ban-check-bot",
    "Content-Type": "application/json",
  };
}

/** Load the saved users back into the database. Safe when none is saved. */
export async function restoreUsers(): Promise<number> {
  const gist = gistConfig();
  if (!gist) return 0;
  try {
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      headers: headers(gist.token),
    });
    if (!response.ok) {
      console.warn(`⚠ User backup not restored (HTTP ${response.status})`);
      return 0;
    }
    const body = (await response.json()) as {
      files?: Record<string, { content?: string; truncated?: boolean }>;
    };
    const content = body.files?.[GIST_FILE]?.content;
    if (!content?.trim()) return 0;
    const parsed = JSON.parse(content) as { users?: UserRow[] } | UserRow[];
    const rows = Array.isArray(parsed) ? parsed : (parsed.users ?? []);
    let restored = 0;

    for (const row of rows) {
      const id = Number(row?.id);
      if (!Number.isSafeInteger(id) || id === 0) continue;
      await run(
        `INSERT INTO users (id, username, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           username   = COALESCE(users.username, excluded.username),
           created_at = CASE WHEN users.created_at > 0 THEN users.created_at
                             ELSE excluded.created_at END`,
        [id, row.username ?? null, Number(row.created_at ?? 0) || Date.now()],
      );
      restored += 1;
    }

    if (restored > 0) console.log(`→ Restored ${restored} user(s) from the backup`);
    return restored;
  } catch (error) {
    console.warn(
      "⚠ Could not restore the user backup:",
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

let timer: NodeJS.Timeout | undefined;
let saving = false;

async function saveNow(): Promise<void> {
  const gist = gistConfig();
  if (!gist || saving) return;
  saving = true;
  try {
    const rows = await all<Record<string, unknown>>(
      "SELECT id, username, created_at FROM users",
    );
    const content = `${JSON.stringify({ updated_at: new Date().toISOString(), users: rows }, null, 2)}\n`;
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      method: "PATCH",
      headers: headers(gist.token),
      body: JSON.stringify({ files: { [GIST_FILE]: { content } } }),
    });
    if (!response.ok) console.warn(`⚠ User backup save failed (HTTP ${response.status})`);
  } catch (error) {
    console.warn(
      "⚠ Could not save the user backup:",
      error instanceof Error ? error.message : error,
    );
  } finally {
    saving = false;
  }
}

/** Save the users soon. A burst of changes costs one write. */
export function scheduleUserBackup(): void {
  if (!userBackupEnabled()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void saveNow();
  }, PUSH_DELAY_MS);
  timer.unref?.();
}
