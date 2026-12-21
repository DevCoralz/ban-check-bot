// Small SQLite database for users, tasks, submissions, payouts, wallet, store,
// withdrawals, payments and referrals.
//
// On a host with an ephemeral disk (Render free) the data must live outside the
// container, so Turso (hosted SQLite) is used when TURSO_DATABASE_URL is set.
// Without it the bot keeps a local file, which is enough for a dev machine,
// and the GitHub gist backup keeps a copy off the box.
import { mkdirSync } from "node:fs";
import { createClient, type Client, type InValue } from "@libsql/client";

let client: Client | undefined;

export function db(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (url) {
    client = createClient({ url, authToken });
    console.log("→ Database: Turso");
  } else {
    mkdirSync("data", { recursive: true });
    client = createClient({ url: "file:data/srank.db" });
    console.warn(
      "⚠ TURSO_DATABASE_URL is not set: data is kept in data/srank.db and will be lost when the container is replaced.",
    );
  }
  return client;
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY,
     username TEXT,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS payouts (
     user_id INTEGER PRIMARY KEY,
     method TEXT NOT NULL,
     bank_name TEXT,
     account_number TEXT,
     account_name TEXT,
     wallet_address TEXT,
     updated_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS task_rules (
     user_id INTEGER PRIMARY KEY,
     accepted_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS tasks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     instructions TEXT NOT NULL,
     proof_instructions TEXT NOT NULL DEFAULT '',
     image_file_id TEXT,
     link TEXT,
     reward_amount REAL NOT NULL DEFAULT 0,
     reward_currency TEXT NOT NULL DEFAULT 'NGN',
     slots_total INTEGER NOT NULL DEFAULT 1,
     slots_filled INTEGER NOT NULL DEFAULT 0,
     active INTEGER NOT NULL DEFAULT 1,
     review_status TEXT NOT NULL DEFAULT 'approved',
     review_note TEXT,
     creator_id INTEGER NOT NULL DEFAULT 0,
     creator_username TEXT,
     fee_amount REAL NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS task_submissions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     task_id INTEGER NOT NULL,
     user_id INTEGER NOT NULL,
     username TEXT,
     screenshot_file_id TEXT NOT NULL DEFAULT '',
     note TEXT,
     status TEXT NOT NULL DEFAULT 'pending',
     review_note TEXT,
     created_at INTEGER NOT NULL DEFAULT 0,
     reviewed_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS referrals (
     invitee_id INTEGER PRIMARY KEY,
     inviter_id INTEGER NOT NULL,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS wallet_tx (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL,
     currency TEXT NOT NULL DEFAULT 'NGN',
     amount REAL NOT NULL DEFAULT 0,
     kind TEXT NOT NULL,
     ref INTEGER,
     note TEXT,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS store_sellers (
     user_id INTEGER PRIMARY KEY,
     fee REAL NOT NULL DEFAULT 0,
     paid_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS store_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     seller_id INTEGER NOT NULL,
     seller_username TEXT,
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     category TEXT NOT NULL DEFAULT '',
     price REAL NOT NULL DEFAULT 0,
     currency TEXT NOT NULL DEFAULT 'NGN',
     content TEXT NOT NULL DEFAULT '',
     image_file_id TEXT,
     status TEXT NOT NULL DEFAULT 'pending',
     review_note TEXT,
     sales_count INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0,
     reviewed_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS store_purchases (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     item_id INTEGER NOT NULL,
     buyer_id INTEGER NOT NULL,
     seller_id INTEGER NOT NULL,
     price REAL NOT NULL DEFAULT 0,
     currency TEXT NOT NULL DEFAULT 'NGN',
     commission REAL NOT NULL DEFAULT 0,
     fee REAL NOT NULL DEFAULT 0,
     seller_amount REAL NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS withdrawals (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL,
     username TEXT,
     currency TEXT NOT NULL DEFAULT 'NGN',
     amount REAL NOT NULL DEFAULT 0,
     naira_value REAL NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'pending',
     admin_note TEXT,
     created_at INTEGER NOT NULL DEFAULT 0,
     reviewed_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS payments (
     reference TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL,
     amount REAL NOT NULL DEFAULT 0,
     kind TEXT NOT NULL DEFAULT 'topup',
     status TEXT NOT NULL DEFAULT 'pending',
     created_at INTEGER NOT NULL DEFAULT 0,
     credited_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE INDEX IF NOT EXISTS idx_submissions_task ON task_submissions(task_id, user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals(inviter_id)`,
  `CREATE INDEX IF NOT EXISTS idx_wallet_user ON wallet_tx(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_items_status ON store_items(status)`,
];

// Columns added after the first release: add them to an existing table.
const ADDED_COLUMNS: Array<[table: string, column: string, ddl: string]> = [
  ["tasks", "description", "TEXT NOT NULL DEFAULT ''"],
  ["tasks", "proof_instructions", "TEXT NOT NULL DEFAULT ''"],
  ["tasks", "slots_total", "INTEGER NOT NULL DEFAULT 1"],
  ["tasks", "slots_filled", "INTEGER NOT NULL DEFAULT 0"],
  ["tasks", "review_status", "TEXT NOT NULL DEFAULT 'approved'"],
  ["tasks", "review_note", "TEXT"],
  ["tasks", "creator_id", "INTEGER NOT NULL DEFAULT 0"],
  ["tasks", "creator_username", "TEXT"],
  ["tasks", "fee_amount", "REAL NOT NULL DEFAULT 0"],
];

async function ensureColumn(table: string, column: string, ddl: string): Promise<void> {
  const info = await db().execute(`PRAGMA table_info(${table})`);
  const exists = info.rows.some((row) => String((row as Record<string, unknown>).name) === column);
  if (!exists) await db().execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

export async function migrate(): Promise<void> {
  for (const sql of SCHEMA) await db().execute(sql);
  for (const [table, column, ddl] of ADDED_COLUMNS) await ensureColumn(table, column, ddl);
}

/** First row as a plain object, or undefined. */
export async function one<T extends Record<string, unknown>>(
  sql: string,
  args: InValue[] = [],
): Promise<T | undefined> {
  const result = await db().execute({ sql, args });
  return result.rows[0] as T | undefined;
}

/** Every row as plain objects. */
export async function all<T extends Record<string, unknown>>(
  sql: string,
  args: InValue[] = [],
): Promise<T[]> {
  const result = await db().execute({ sql, args });
  return result.rows as unknown as T[];
}

/** Run a statement and tell how many rows it changed. */
export async function run(sql: string, args: InValue[] = []): Promise<number> {
  const result = await db().execute({ sql, args });
  return result.rowsAffected;
}

/** Insert a row and return its new id. */
export async function insert(sql: string, args: InValue[] = []): Promise<number> {
  const result = await db().execute({ sql, args });
  return Number(result.lastInsertRowid ?? 0);
}
