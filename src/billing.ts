// Referrals. A person must invite 4 friends before the bot's tools unlock.
import { one, run } from "./db.js";
import { scheduleUserBackup } from "./userBackup.js";

export const INVITES_NEEDED = 4;

export async function ensureUser(id: number, username?: string): Promise<void> {
  await run(
    `INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = COALESCE(excluded.username, users.username)`,
    [id, username ?? null, Date.now()],
  );
  scheduleUserBackup();
}

/** Remember who invited this user. Only the first inviter counts. */
export async function addReferral(invitee: number, referrer: number): Promise<boolean> {
  if (invitee === referrer) return false;
  await ensureUser(referrer);
  const changed = await run(
    `UPDATE users SET referrer = ? WHERE id = ? AND referrer IS NULL AND referral_paid = 0`,
    [referrer, invitee],
  );
  if (changed === 0) return false;
  await run(
    `INSERT INTO referrals (invitee, referrer, coins, created_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(invitee) DO UPDATE SET referrer = excluded.referrer`,
    [invitee, referrer, Date.now()],
  );
  scheduleUserBackup();
  return true;
}

/** Mark the invite as done, once, after the invited user joins the channels. */
export async function confirmReferral(
  invitee: number,
): Promise<{ inviter: number } | null> {
  const row = await one<{ referrer: number | null; referral_paid: number }>(
    "SELECT referrer, referral_paid FROM users WHERE id = ?",
    [invitee],
  );
  if (!row?.referrer || Number(row.referral_paid) === 1) return null;
  const changed = await run(
    "UPDATE users SET referral_paid = 1 WHERE id = ? AND referral_paid = 0",
    [invitee],
  );
  if (changed === 0) return null;
  scheduleUserBackup();
  return { inviter: Number(row.referrer) };
}

/** How many people this user invited and who joined the channels. */
export async function referralCount(inviter: number): Promise<number> {
  const row = await one<{ total: number }>(
    "SELECT COUNT(*) AS total FROM users WHERE referrer = ? AND referral_paid = 1",
    [inviter],
  );
  return Number(row?.total ?? 0);
}
