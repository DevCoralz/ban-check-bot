// Off-box backup of tasks, submissions, payout details, rule acceptances and
// referrals, so they survive a redeploy on a host with an ephemeral disk.
//
// Uses the same private GitHub gist as the users backup (CHATS_GIST_ID +
// GITHUB_TOKEN / GITHUB_ACCESS_TOKEN) in a separate file, and does nothing
// when Turso is set.
import { all, run } from "./db.js";

const GIST_FILE = "tasks.json";
const PUSH_DELAY_MS = 5_000;

interface GistConfig {
  id: string;
  token: string;
}

type Row = Record<string, unknown>;

/** A stored text value, or null when it is missing. */
function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function gistConfig(): GistConfig | undefined {
  if (process.env.TURSO_DATABASE_URL?.trim()) return undefined;
  const id = process.env.CHATS_GIST_ID?.trim() || process.env.USERS_GIST_ID?.trim();
  const token = (
    process.env.GITHUB_TOKEN ??
    process.env.GITHUB_ACCESS_TOKEN ??
    process.env.GH_TOKEN
  )?.trim();
  return id && token ? { id, token } : undefined;
}

export function taskBackupEnabled(): boolean {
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

async function countRows(table: string): Promise<number> {
  const rows = await all<Row>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(rows[0]?.n ?? 0);
}

/** Load the saved task data back into the database when the local tables are empty. */
export async function restoreTasks(): Promise<void> {
  const gist = gistConfig();
  if (!gist) return;
  try {
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      headers: headers(gist.token),
    });
    if (!response.ok) {
      console.warn(`⚠ Task backup not restored (HTTP ${response.status})`);
      return;
    }
    const body = (await response.json()) as { files?: Record<string, { content?: string }> };
    const content = body.files?.[GIST_FILE]?.content;
    if (!content?.trim()) return;
    const data = JSON.parse(content) as {
      payouts?: Row[];
      rules?: Row[];
      tasks?: Row[];
      submissions?: Row[];
      referrals?: Row[];
    };

    let restored = 0;
    if ((await countRows("payouts")) === 0) {
      for (const row of data.payouts ?? []) {
        await run(
          `INSERT OR REPLACE INTO payouts (user_id, method, bank_name, account_number, account_name, wallet_address, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            Number(row.user_id),
            String(row.method ?? "bank"),
            nullableText(row.bank_name),
            nullableText(row.account_number),
            nullableText(row.account_name),
            nullableText(row.wallet_address),
            Number(row.updated_at ?? 0),
          ],
        );
        restored += 1;
      }
    }
    if ((await countRows("task_rules")) === 0) {
      for (const row of data.rules ?? []) {
        await run("INSERT OR REPLACE INTO task_rules (user_id, accepted_at) VALUES (?, ?)", [
          Number(row.user_id),
          Number(row.accepted_at ?? 0),
        ]);
        restored += 1;
      }
    }
    if ((await countRows("tasks")) === 0) {
      for (const row of data.tasks ?? []) {
        await run(
          `INSERT OR REPLACE INTO tasks (id, title, instructions, image_file_id, link, reward_amount, reward_currency, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            Number(row.id),
            String(row.title ?? ""),
            String(row.instructions ?? ""),
            nullableText(row.image_file_id),
            nullableText(row.link),
            Number(row.reward_amount ?? 0),
            String(row.reward_currency ?? "NGN"),
            Number(row.active ?? 1),
            Number(row.created_at ?? 0),
          ],
        );
        restored += 1;
      }
    }
    if ((await countRows("task_submissions")) === 0) {
      for (const row of data.submissions ?? []) {
        await run(
          `INSERT OR REPLACE INTO task_submissions (id, task_id, user_id, username, screenshot_file_id, note, status, review_note, created_at, reviewed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            Number(row.id),
            Number(row.task_id),
            Number(row.user_id),
            nullableText(row.username),
            String(row.screenshot_file_id ?? ""),
            nullableText(row.note),
            String(row.status ?? "pending"),
            nullableText(row.review_note),
            Number(row.created_at ?? 0),
            Number(row.reviewed_at ?? 0),
          ],
        );
        restored += 1;
      }
    }
    if ((await countRows("referrals")) === 0) {
      for (const row of data.referrals ?? []) {
        const inviteeId = Number(row.invitee_id);
        const inviterId = Number(row.inviter_id);
        if (!Number.isSafeInteger(inviteeId) || !Number.isSafeInteger(inviterId)) continue;
        if (inviteeId === 0 || inviterId === 0) continue;
        await run(
          "INSERT OR REPLACE INTO referrals (invitee_id, inviter_id, created_at) VALUES (?, ?, ?)",
          [inviteeId, inviterId, Number(row.created_at ?? 0)],
        );
        restored += 1;
      }
    }
    if (restored > 0) console.log(`→ Restored ${restored} row(s) of task data from the backup`);
  } catch (error) {
    console.warn(
      "⚠ Could not restore the task backup:",
      error instanceof Error ? error.message : error,
    );
  }
}

let timer: NodeJS.Timeout | undefined;
let saving = false;

async function saveNow(): Promise<void> {
  const gist = gistConfig();
  if (!gist || saving) return;
  saving = true;
  try {
    const [payouts, rules, tasks, submissions, referrals] = await Promise.all([
      all<Row>("SELECT * FROM payouts"),
      all<Row>("SELECT * FROM task_rules"),
      all<Row>("SELECT * FROM tasks"),
      all<Row>("SELECT * FROM task_submissions"),
      all<Row>("SELECT * FROM referrals"),
    ]);
    const content = `${JSON.stringify(
      { updated_at: new Date().toISOString(), payouts, rules, tasks, submissions, referrals },
      null,
      2,
    )}\n`;
    const response = await fetch(`https://api.github.com/gists/${gist.id}`, {
      method: "PATCH",
      headers: headers(gist.token),
      body: JSON.stringify({ files: { [GIST_FILE]: { content } } }),
    });
    if (!response.ok) console.warn(`⚠ Task backup save failed (HTTP ${response.status})`);
  } catch (error) {
    console.warn(
      "⚠ Could not save the task backup:",
      error instanceof Error ? error.message : error,
    );
  } finally {
    saving = false;
  }
}

/** Save the task data soon. A burst of changes costs one write. */
export function scheduleTaskBackup(): void {
  if (!taskBackupEnabled()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void saveNow();
  }, PUSH_DELAY_MS);
  timer.unref?.();
}
