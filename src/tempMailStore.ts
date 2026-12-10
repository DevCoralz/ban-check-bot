// Per-user temporary mail state for the email generator feature.
//
// Only ONE address per user is kept. A new address replaces the old one, so the
// inbox of the previous address can no longer be read (that is the rule the
// feature follows: the inbox always belongs to the current address).
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export interface MailPrefs {
  dot: boolean;
  plus: boolean;
  googlemail: boolean;
  custom: boolean;
}

export interface MailAccount {
  /** Address as emailnator knows it (always queried in this form). */
  address: string;
  /** Address shown to the user (may use the googlemail.com domain). */
  display: string;
  createdAt: number;
}

const DB_DIR = process.env.DATA_DIR?.trim() || "data";
mkdirSync(DB_DIR, { recursive: true });

const db = new DatabaseSync(`${DB_DIR}/chats.db`);

db.exec(`
  CREATE TABLE IF NOT EXISTS temp_mail (
    user_id    INTEGER PRIMARY KEY,
    address    TEXT NOT NULL,
    display    TEXT,
    created_at INTEGER NOT NULL
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS mail_prefs (
    user_id INTEGER PRIMARY KEY,
    dot     INTEGER NOT NULL DEFAULT 1,
    plus    INTEGER NOT NULL DEFAULT 1,
    googlemail INTEGER NOT NULL DEFAULT 0,
    custom  INTEGER NOT NULL DEFAULT 0
  )
`);

const getMailStmt = db.prepare(
  "SELECT address, display, created_at FROM temp_mail WHERE user_id = ?",
);
const putMailStmt = db.prepare(`
  INSERT INTO temp_mail (user_id, address, display, created_at)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    address = excluded.address,
    display = excluded.display,
    created_at = excluded.created_at
`);
const deleteMailStmt = db.prepare("DELETE FROM temp_mail WHERE user_id = ?");
const getPrefsStmt = db.prepare(
  "SELECT dot, plus, googlemail, custom FROM mail_prefs WHERE user_id = ?",
);
const putPrefsStmt = db.prepare(`
  INSERT INTO mail_prefs (user_id, dot, plus, googlemail, custom)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    dot = excluded.dot,
    plus = excluded.plus,
    googlemail = excluded.googlemail,
    custom = excluded.custom
`);

export const MAIL_TTL_MS = 24 * 60 * 60 * 1000;

export function getPrefs(userId: number): MailPrefs {
  const row = getPrefsStmt.get(userId) as
    | { dot: number; plus: number; googlemail: number; custom: number }
    | undefined;
  if (!row) return { dot: true, plus: true, googlemail: false, custom: false };
  return {
    dot: row.dot === 1,
    plus: row.plus === 1,
    googlemail: row.googlemail === 1,
    custom: row.custom === 1,
  };
}

export function setPrefs(userId: number, prefs: MailPrefs): void {
  putPrefsStmt.run(
    userId,
    prefs.dot ? 1 : 0,
    prefs.plus ? 1 : 0,
    prefs.googlemail ? 1 : 0,
    prefs.custom ? 1 : 0,
  );
}

/** The user's current address, or undefined when it is gone (24h passed). */
export function getMail(userId: number): MailAccount | undefined {
  const row = getMailStmt.get(userId) as
    | { address: string; display: string | null; created_at: number }
    | undefined;
  if (!row) return undefined;
  if (Date.now() - row.created_at > MAIL_TTL_MS) {
    deleteMailStmt.run(userId);
    return undefined;
  }
  return { address: row.address, display: row.display ?? row.address, createdAt: row.created_at };
}

export function putMail(userId: number, address: string, display: string): MailAccount {
  const createdAt = Date.now();
  putMailStmt.run(userId, address, display, createdAt);
  return { address, display, createdAt };
}

export function clearMail(userId: number): void {
  deleteMailStmt.run(userId);
}

/** Remaining life of an address, in minutes (for the card). */
export function mailMinutesLeft(account: MailAccount): number {
  const left = MAIL_TTL_MS - (Date.now() - account.createdAt);
  return Math.max(0, Math.ceil(left / 60_000));
}
