// Small SQLite database for users, tasks, submissions, payouts and referrals.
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
     instructions TEXT NOT NULL,
     image_file_id TEXT,
     link TEXT,
     reward_amount REAL NOT NULL DEFAULT 0,
     reward_currency TEXT NOT NULL DEFAULT 'NGN',
     active INTEGER NOT NULL DEFAULT 1,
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
  `CREATE INDEX IF NOT EXISTS idx_submissions_task ON task_submissions(task_id, user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals(inviter_id)`,
];

// Tables left over from removed systems.
const DROP: string[] = [
  "DROP TABLE IF EXISTS products",
  "DROP TABLE IF EXISTS purchases",
  "DROP TABLE IF EXISTS payments",
];

export async function migrate(): Promise<void> {
  for (const sql of DROP) await db().execute(sql).catch(() => undefined);
  for (const sql of SCHEMA) await db().execute(sql);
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
