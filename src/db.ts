// Small SQLite database for users, credits, referrals, products and payments.
//
// On a host with an ephemeral disk (Render free) the data must live outside the
// container, so Turso (hosted SQLite) is used when TURSO_DATABASE_URL is set.
// Without it the bot keeps a local file, which is enough for a dev machine.
import { mkdirSync } from "node:fs";
import { createClient, type Client, type InValue } from "@libsql/client";

let client: Client | undefined;

export function db(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (url) {
    client = createClient({ url, authToken });
    console.log("→ Credits database: Turso");
  } else {
    mkdirSync("data", { recursive: true });
    client = createClient({ url: "file:data/srank.db" });
    console.warn(
      "⚠ TURSO_DATABASE_URL is not set: credits are kept in data/srank.db and will be lost when the container is replaced.",
    );
  }
  return client;
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY,
     username TEXT,
     credits INTEGER NOT NULL DEFAULT 0,
     referrer INTEGER,
     referral_paid INTEGER NOT NULL DEFAULT 0,
     last_claim INTEGER NOT NULL DEFAULT 0,
     payments_blocked INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS referrals (
     invitee INTEGER PRIMARY KEY,
     referrer INTEGER NOT NULL,
     coins INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS products (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     price INTEGER NOT NULL,
     files TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS purchases (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL,
     product_id INTEGER NOT NULL,
     price INTEGER NOT NULL,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS payments (
     reference TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL,
     naira INTEGER NOT NULL,
     coins INTEGER NOT NULL,
     status TEXT NOT NULL,
     created_at INTEGER NOT NULL DEFAULT 0
   )`,
];

export async function migrate(): Promise<void> {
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
