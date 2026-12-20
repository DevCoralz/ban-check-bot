// User records. Every tool in the bot is free: there is no invite gate and no
// wallet.
import { run } from "./db.js";
import { scheduleUserBackup } from "./userBackup.js";

export async function ensureUser(id: number, username?: string): Promise<void> {
  await run(
    `INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = COALESCE(excluded.username, users.username)`,
    [id, username ?? null, Date.now()],
  );
  scheduleUserBackup();
}
