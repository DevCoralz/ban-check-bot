// Off-box backup of tasks, submissions, wallet, store, payouts, rules,
// referrals, withdrawals, payments and settings, so they survive a redeploy on
// a host with an ephemeral disk.
//
// Uses the same private GitHub gist as the users backup (CHATS_GIST_ID +
// GITHUB_TOKEN / GITHUB_ACCESS_TOKEN) in a separate file, and does nothing
// when Turso is set.
import { all, run } from "./db.js";

const GIST_FILE = "tasks.json";
const PUSH_DELAY_MS = 5_000;

// Table name -> column list. Every column is copied to and from the backup.
const TABLES: Record<string, string[]> = {
  payouts: ["user_id", "method", "bank_name", "account_number", "account_name", "wallet_address", "updated_at"],
  task_rules: ["user_id", "accepted_at"],
  tasks: [
    "id",
    "title",
    "description",
    "instructions",
    "proof_instructions",
    "image_file_id",
    "link",
    "reward_amount",
    "reward_currency",
    "slots_total",
    "slots_filled",
    "active",
    "review_status",
    "review_note",
    "creator_id",
    "creator_username",
    "fee_amount",
    "created_at",
  ],
  task_submissions: [
    "id",
    "task_id",
    "user_id",
    "username",
    "screenshot_file_id",
    "note",
    "status",
    "review_note",
    "created_at",
    "reviewed_at",
  ],
  referrals: ["invitee_id", "inviter_id", "created_at"],
  wallet_tx: ["id", "user_id", "currency", "amount", "kind", "ref", "note", "created_at"],
  store_sellers: ["user_id", "fee", "paid_at"],
  store_items: [
    "id",
    "seller_id",
    "seller_username",
    "title",
    "description",
    "category",
    "price",
    "currency",
    "content",
    "image_file_id",
    "status",
    "review_note",
    "sales_count",
    "created_at",
    "reviewed_at",
  ],
  store_purchases: [
    "id",
    "item_id",
    "buyer_id",
    "seller_id",
    "price",
    "currency",
    "commission",
    "fee",
    "seller_amount",
    "created_at",
  ],
  withdrawals: [
    "id",
    "user_id",
    "username",
    "currency",
    "amount",
    "naira_value",
    "status",
    "admin_note",
    "created_at",
    "reviewed_at",
  ],
  payments: ["reference", "user_id", "amount", "kind", "status", "created_at", "credited_at"],
  settings: ["key", "value"],
};

interface GistConfig {
  id: string;
  token: string;
}

type Row = Record<string, unknown>;

function gistConfig(): GistConfig | undefined {
  if (process.env.TURSO_DATABASE_URL?.trim()) return undefined;
  const id = process.env.CHATS_GIST_ID?.trim() || process.env.USERS_GIST_ID?.trim();
  const token = (process.env.GITHUB_TOKEN ?? process.env.GITHUB_ACCESS_TOKEN ?? process.env.GH_TOKEN)?.trim();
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

function cleanValue(value: unknown): string | number | null {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null || value === undefined) return null;
  return String(value);
}

/** Load the saved platform data back into the database when a table is empty. */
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
    const data = JSON.parse(content) as Record<string, Row[] | undefined>;

    let restored = 0;
    for (const [table, columns] of Object.entries(TABLES)) {
      if ((await countRows(table)) > 0) continue;
      const rows = Array.isArray(data[table]) ? data[table]! : [];
      const placeholders = columns.map(() => "?").join(", ");
      const sql = `INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`;
      for (const row of rows) {
        try {
          await run(
            sql,
            columns.map((column) => cleanValue(row[column])),
          );
          restored += 1;
        } catch (error) {
          console.warn(
            `⚠ Skipped one ${table} backup row:`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    }
    if (restored > 0) console.log(`→ Restored ${restored} row(s) of platform data from the backup`);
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
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const table of Object.keys(TABLES)) {
      payload[table] = await all<Row>(`SELECT * FROM ${table}`);
    }
    const content = `${JSON.stringify(payload, null, 2)}\n`;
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

/** Save the platform data soon. A burst of changes costs one write. */
export function scheduleTaskBackup(): void {
  if (!taskBackupEnabled()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void saveNow();
  }, PUSH_DELAY_MS);
  timer.unref?.();
}
