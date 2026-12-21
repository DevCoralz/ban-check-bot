// Tasks, submissions, payout details, task rules and referrals for the
// earning platform.
import { all, insert, one, run } from "./db.js";
import { scheduleTaskBackup } from "./taskBackup.js";

export type PayoutMethod = "bank" | "minipay" | "usdt";
export type SubmissionStatus = "pending" | "approved" | "rejected";
export type RewardCurrency = "NGN" | "USD";

export interface Payout {
  userId: number;
  method: PayoutMethod;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
  walletAddress?: string;
  updatedAt: number;
}

export interface Task {
  id: number;
  title: string;
  instructions: string;
  imageFileId?: string;
  link?: string;
  rewardAmount: number;
  rewardCurrency: RewardCurrency;
  active: boolean;
  createdAt: number;
}

export interface Submission {
  id: number;
  taskId: number;
  userId: number;
  username?: string;
  screenshotFileId: string;
  note?: string;
  status: SubmissionStatus;
  reviewNote?: string;
  createdAt: number;
  reviewedAt: number;
}

export interface SubmissionView extends Submission {
  taskTitle: string;
  taskRewardAmount: number;
  taskRewardCurrency: RewardCurrency;
}

export interface WalletTotals {
  approved: Record<RewardCurrency, number>;
  pending: Record<RewardCurrency, number>;
  completed: number;
  underReview: number;
  rejected: number;
}

/** The rules a user must agree to before doing tasks. Plain text. */
export const TASK_RULES: string[] = [
  "Complete the task exactly as the instructions say.",
  "Use your own real account and your own work. Do not cheat.",
  "Send a clear screenshot of your finished task. A fake screenshot is cheating.",
  "Send one submission for each task. Wait for the admin to review it.",
  "Do not send the same screenshot for more than one task.",
  "The admin can accept or reject any submission. The admin's decision is final.",
  "Payment is sent only after the admin accepts your task.",
  "Add your payout details before you submit: a Nigeria bank account, MiniPay or USDT (TRC20).",
  "Give correct payout details. Wrong details can make you lose your pay.",
  "If you cheat, your submissions are rejected and you can be blocked.",
];

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function currencyOf(value: unknown): RewardCurrency {
  return text(value) === "USD" ? "USD" : "NGN";
}

/** "500 NGN", "₦500", "2 USD", "$2", "2.5" (NGN by default) -> amount + currency. */
export function parseReward(raw: string): { amount: number; currency: RewardCurrency } | undefined {
  const value = raw.replace(/,/g, "").trim();
  const match = /^(₦|\$)?\s*(\d+(?:\.\d{1,2})?)\s*(NGN|NAIRA|USD|USDT|USDC|\$|₦)?$/i.exec(value);
  if (!match) return undefined;
  const prefix = match[1] ?? "";
  const amount = Number(match[2]);
  const unit = (match[3] ?? "").toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return undefined;
  const isUsd = prefix === "$" || unit === "$" || unit === "usd" || unit === "usdt" || unit === "usdc";
  return { amount: Math.round(amount * 100) / 100, currency: isUsd ? "USD" : "NGN" };
}

export function formatReward(amount: number, currency: RewardCurrency): string {
  const clean = String(Math.round(amount * 100) / 100);
  return currency === "USD" ? `$${clean}` : `₦${clean}`;
}

export function taskRewardLabel(task: Pick<Task, "rewardAmount" | "rewardCurrency">): string {
  return formatReward(task.rewardAmount, task.rewardCurrency);
}

export function payoutLabel(payout: Payout): string {
  if (payout.method === "bank") {
    return `Bank: ${payout.bankName ?? "?"} | Account: ${payout.accountNumber ?? "?"} | Name: ${payout.accountName ?? "?"}`;
  }
  if (payout.method === "minipay") return `MiniPay (USD): ${payout.walletAddress ?? "?"}`;
  return `USDT TRC20: ${payout.walletAddress ?? "?"}`;
}

// ---------------------------------------------------------------------------
// Payout details
// ---------------------------------------------------------------------------

function rowToPayout(row: Record<string, unknown>): Payout {
  const method = text(row.method);
  return {
    userId: num(row.user_id),
    method: method === "bank" || method === "minipay" ? method : "usdt",
    bankName: text(row.bank_name),
    accountNumber: text(row.account_number),
    accountName: text(row.account_name),
    walletAddress: text(row.wallet_address),
    updatedAt: num(row.updated_at),
  };
}

export async function getPayout(userId: number): Promise<Payout | undefined> {
  const row = await one<Record<string, unknown>>("SELECT * FROM payouts WHERE user_id = ?", [userId]);
  return row ? rowToPayout(row) : undefined;
}

export async function savePayout(payout: Payout): Promise<void> {
  await run(
    `INSERT INTO payouts (user_id, method, bank_name, account_number, account_name, wallet_address, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       method = excluded.method,
       bank_name = excluded.bank_name,
       account_number = excluded.account_number,
       account_name = excluded.account_name,
       wallet_address = excluded.wallet_address,
       updated_at = excluded.updated_at`,
    [
      payout.userId,
      payout.method,
      payout.bankName ?? null,
      payout.accountNumber ?? null,
      payout.accountName ?? null,
      payout.walletAddress ?? null,
      payout.updatedAt || Date.now(),
    ],
  );
  scheduleTaskBackup();
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export async function hasAcceptedRules(userId: number): Promise<boolean> {
  const row = await one<Record<string, unknown>>("SELECT user_id FROM task_rules WHERE user_id = ?", [userId]);
  return row !== undefined;
}

export async function acceptRules(userId: number): Promise<void> {
  await run("INSERT OR REPLACE INTO task_rules (user_id, accepted_at) VALUES (?, ?)", [userId, Date.now()]);
  scheduleTaskBackup();
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

function rowToTask(row: Record<string, unknown>): Task {
  return {
    id: num(row.id),
    title: String(row.title ?? ""),
    instructions: String(row.instructions ?? ""),
    imageFileId: text(row.image_file_id),
    link: text(row.link),
    rewardAmount: num(row.reward_amount),
    rewardCurrency: currencyOf(row.reward_currency),
    active: num(row.active) !== 0,
    createdAt: num(row.created_at),
  };
}

export async function createTask(input: {
  title: string;
  instructions: string;
  imageFileId?: string;
  link?: string;
  rewardAmount: number;
  rewardCurrency: RewardCurrency;
}): Promise<number> {
  const id = await insert(
    `INSERT INTO tasks (title, instructions, image_file_id, link, reward_amount, reward_currency, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      input.title,
      input.instructions,
      input.imageFileId ?? null,
      input.link ?? null,
      input.rewardAmount,
      input.rewardCurrency,
      Date.now(),
    ],
  );
  scheduleTaskBackup();
  return id;
}

export async function getTask(id: number): Promise<Task | undefined> {
  const row = await one<Record<string, unknown>>("SELECT * FROM tasks WHERE id = ?", [id]);
  return row ? rowToTask(row) : undefined;
}

export async function listActiveTasks(): Promise<Task[]> {
  const rows = await all<Record<string, unknown>>("SELECT * FROM tasks WHERE active = 1 ORDER BY id ASC");
  return rows.map(rowToTask);
}

export async function listAllTasks(): Promise<Task[]> {
  const rows = await all<Record<string, unknown>>("SELECT * FROM tasks ORDER BY id DESC");
  return rows.map(rowToTask);
}

export async function setTaskActive(id: number, active: boolean): Promise<void> {
  await run("UPDATE tasks SET active = ? WHERE id = ?", [active ? 1 : 0, id]);
  scheduleTaskBackup();
}

/** Remove a task that has no submissions. A task with submissions is paused instead. */
export async function deleteTask(id: number): Promise<"deleted" | "paused" | "missing"> {
  const task = await getTask(id);
  if (!task) return "missing";
  const row = await one<Record<string, unknown>>("SELECT COUNT(*) AS n FROM task_submissions WHERE task_id = ?", [id]);
  if (num(row?.n) > 0) {
    await setTaskActive(id, false);
    return "paused";
  }
  await run("DELETE FROM tasks WHERE id = ?", [id]);
  scheduleTaskBackup();
  return "deleted";
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

function rowToSubmission(row: Record<string, unknown>): Submission {
  const status = text(row.status);
  return {
    id: num(row.id),
    taskId: num(row.task_id),
    userId: num(row.user_id),
    username: text(row.username),
    screenshotFileId: String(row.screenshot_file_id ?? ""),
    note: text(row.note),
    status: status === "approved" || status === "rejected" ? status : "pending",
    reviewNote: text(row.review_note),
    createdAt: num(row.created_at),
    reviewedAt: num(row.reviewed_at),
  };
}

function rowToView(row: Record<string, unknown>): SubmissionView {
  return {
    ...rowToSubmission(row),
    taskTitle: String(row.task_title ?? ""),
    taskRewardAmount: num(row.task_reward_amount),
    taskRewardCurrency: currencyOf(row.task_reward_currency),
  };
}

const VIEW_SELECT = `SELECT s.*, t.title AS task_title, t.reward_amount AS task_reward_amount, t.reward_currency AS task_reward_currency
  FROM task_submissions s JOIN tasks t ON t.id = s.task_id`;

export async function createSubmission(input: {
  taskId: number;
  userId: number;
  username?: string;
  screenshotFileId: string;
  note?: string;
}): Promise<number> {
  const id = await insert(
    `INSERT INTO task_submissions (task_id, user_id, username, screenshot_file_id, note, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    [
      input.taskId,
      input.userId,
      input.username ?? null,
      input.screenshotFileId,
      input.note ?? null,
      Date.now(),
    ],
  );
  scheduleTaskBackup();
  return id;
}

export async function deleteSubmission(id: number): Promise<void> {
  await run("DELETE FROM task_submissions WHERE id = ?", [id]);
  scheduleTaskBackup();
}

export async function setSubmissionScreenshot(id: number, fileId: string): Promise<void> {
  await run("UPDATE task_submissions SET screenshot_file_id = ? WHERE id = ?", [fileId, id]);
  scheduleTaskBackup();
}

export async function getSubmission(id: number): Promise<SubmissionView | undefined> {
  const row = await one<Record<string, unknown>>(`${VIEW_SELECT} WHERE s.id = ?`, [id]);
  return row ? rowToView(row) : undefined;
}

export async function latestSubmissionFor(userId: number, taskId: number): Promise<Submission | undefined> {
  const row = await one<Record<string, unknown>>(
    "SELECT * FROM task_submissions WHERE user_id = ? AND task_id = ? ORDER BY id DESC LIMIT 1",
    [userId, taskId],
  );
  return row ? rowToSubmission(row) : undefined;
}

export async function listPendingSubmissions(): Promise<SubmissionView[]> {
  const rows = await all<Record<string, unknown>>(`${VIEW_SELECT} WHERE s.status = 'pending' ORDER BY s.id ASC LIMIT 25`);
  return rows.map(rowToView);
}

export async function countPendingSubmissions(): Promise<number> {
  const row = await one<Record<string, unknown>>("SELECT COUNT(*) AS n FROM task_submissions WHERE status = 'pending'");
  return num(row?.n);
}

export async function listUserSubmissions(userId: number): Promise<SubmissionView[]> {
  const rows = await all<Record<string, unknown>>(
    `${VIEW_SELECT} WHERE s.user_id = ? ORDER BY s.id DESC LIMIT 15`,
    [userId],
  );
  return rows.map(rowToView);
}

export async function setSubmissionStatus(
  id: number,
  status: SubmissionStatus,
  reviewNote?: string,
): Promise<void> {
  await run(
    "UPDATE task_submissions SET status = ?, reviewed_at = ?, review_note = COALESCE(?, review_note) WHERE id = ?",
    [status, Date.now(), reviewNote ?? null, id],
  );
  scheduleTaskBackup();
}

export async function setReviewNote(id: number, note: string): Promise<void> {
  await run("UPDATE task_submissions SET review_note = ? WHERE id = ?", [note, id]);
  scheduleTaskBackup();
}

/** Approved and pending earnings per currency, plus submission counts. */
export async function walletFor(userId: number): Promise<WalletTotals> {
  const rows = await all<Record<string, unknown>>(
    `SELECT s.status AS status, t.reward_amount AS reward_amount, t.reward_currency AS reward_currency
     FROM task_submissions s JOIN tasks t ON t.id = s.task_id WHERE s.user_id = ?`,
    [userId],
  );
  const totals: WalletTotals = {
    approved: { NGN: 0, USD: 0 },
    pending: { NGN: 0, USD: 0 },
    completed: 0,
    underReview: 0,
    rejected: 0,
  };
  for (const row of rows) {
    const status = text(row.status);
    const currency = currencyOf(row.reward_currency);
    const amount = num(row.reward_amount);
    if (status === "approved") {
      totals.approved[currency] += amount;
      totals.completed += 1;
    } else if (status === "pending") {
      totals.pending[currency] += amount;
      totals.underReview += 1;
    } else if (status === "rejected") {
      totals.rejected += 1;
    }
  }
  for (const currency of ["NGN", "USD"] as RewardCurrency[]) {
    totals.approved[currency] = Math.round(totals.approved[currency] * 100) / 100;
    totals.pending[currency] = Math.round(totals.pending[currency] * 100) / 100;
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

/** Record that `inviteeId` was invited by `inviterId`. Only the first inviter counts. */
export async function recordReferral(inviteeId: number, inviterId: number): Promise<boolean> {
  if (inviteeId === inviterId) return false;
  const inviter = await one<Record<string, unknown>>("SELECT id FROM users WHERE id = ?", [inviterId]);
  if (!inviter) return false;
  const changed = await run(
    "INSERT OR IGNORE INTO referrals (invitee_id, inviter_id, created_at) VALUES (?, ?, ?)",
    [inviteeId, inviterId, Date.now()],
  );
  if (changed > 0) {
    scheduleTaskBackup();
    return true;
  }
  return false;
}

export async function referralCount(userId: number): Promise<number> {
  const row = await one<Record<string, unknown>>(
    "SELECT COUNT(*) AS n FROM referrals WHERE inviter_id = ?",
    [userId],
  );
  return num(row?.n);
}
