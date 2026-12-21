// Tasks, submissions, payouts, rules, referrals and user-created tasks for the
// earning platform.
import { all, insert, one, run } from "./db.js";
import { scheduleTaskBackup } from "./taskBackup.js";
import { addTx, balanceOf, balances, debit } from "./wallet.js";

export type PayoutMethod = "bank" | "minipay" | "usdt";
export type SubmissionStatus = "pending" | "approved" | "rejected";
export type RewardCurrency = "NGN" | "USD";
export type TaskReviewStatus = "pending" | "approved" | "rejected";

// User task pricing. A user can post a task and other users do it.
export const USER_TASK_MIN_SLOTS = 100;
export const USER_TASK_MAX_SLOTS = 100_000;
export const USER_TASK_MIN_REWARD = 200;
export const USER_TASK_MAX_REWARD = 1000;
export const USER_TASK_MIN_POOL = 5000;
export const TASK_FEE_RATE = 0.1;
export const ADMIN_TASK_MAX_SLOTS = 100_000;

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
  description: string;
  instructions: string;
  proof: string;
  imageFileId?: string;
  link?: string;
  rewardAmount: number;
  rewardCurrency: RewardCurrency;
  slotsTotal: number;
  slotsFilled: number;
  active: boolean;
  reviewStatus: TaskReviewStatus;
  reviewNote?: string;
  creatorId: number;
  creatorUsername?: string;
  feeAmount: number;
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
  available: Record<RewardCurrency, number>;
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
  "Payment is added to your wallet only after the admin accepts your task.",
  "Add your payout details before you submit: a Nigeria bank account, MiniPay or USDT (TRC20).",
  "Give correct payout details. Wrong details can make you lose your pay.",
  "Withdrawals are open on Friday and Monday only, inside the admin limits.",
  "If you post your own task, other users do it. Your reward budget is held until the task ends.",
  "If you cheat, your submissions are rejected and you can be blocked.",
];

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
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
  const review = text(row.review_status);
  return {
    id: num(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    instructions: String(row.instructions ?? ""),
    proof: String(row.proof_instructions ?? ""),
    imageFileId: text(row.image_file_id),
    link: text(row.link),
    rewardAmount: num(row.reward_amount),
    rewardCurrency: currencyOf(row.reward_currency),
    slotsTotal: Math.max(1, num(row.slots_total, 1)),
    slotsFilled: Math.max(0, num(row.slots_filled, 0)),
    active: num(row.active) !== 0,
    reviewStatus: review === "pending" || review === "rejected" ? review : "approved",
    reviewNote: text(row.review_note),
    creatorId: num(row.creator_id),
    creatorUsername: text(row.creator_username),
    feeAmount: round2(num(row.fee_amount)),
    createdAt: num(row.created_at),
  };
}

export interface CreateTaskInput {
  title: string;
  description: string;
  instructions: string;
  proof: string;
  imageFileId?: string;
  link?: string;
  rewardAmount: number;
  rewardCurrency: RewardCurrency;
  slotsTotal: number;
  creatorId?: number;
  creatorUsername?: string;
  reviewStatus?: TaskReviewStatus;
  feeAmount?: number;
  active?: boolean;
}

export async function createTask(input: CreateTaskInput): Promise<number> {
  const reviewStatus = input.reviewStatus ?? "approved";
  const active = input.active ?? reviewStatus === "approved";
  const id = await insert(
    `INSERT INTO tasks (title, description, instructions, proof_instructions, image_file_id, link, reward_amount, reward_currency,
       slots_total, slots_filled, active, review_status, creator_id, creator_username, fee_amount, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    [
      input.title,
      input.description,
      input.instructions,
      input.proof,
      input.imageFileId ?? null,
      input.link ?? null,
      input.rewardAmount,
      input.rewardCurrency,
      input.slotsTotal,
      active ? 1 : 0,
      reviewStatus,
      input.creatorId ?? 0,
      input.creatorUsername ?? null,
      round2(input.feeAmount ?? 0),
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
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM tasks WHERE active = 1 AND review_status = 'approved' ORDER BY id ASC",
  );
  return rows.map(rowToTask);
}

export async function listAllTasks(): Promise<Task[]> {
  const rows = await all<Record<string, unknown>>("SELECT * FROM tasks ORDER BY id DESC");
  return rows.map(rowToTask);
}

export async function listUserCreatedTasks(creatorId: number, limit = 10): Promise<Task[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM tasks WHERE creator_id = ? ORDER BY id DESC LIMIT ?",
    [creatorId, limit],
  );
  return rows.map(rowToTask);
}

export async function listPendingUserTasks(): Promise<Task[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM tasks WHERE creator_id > 0 AND review_status = 'pending' ORDER BY id ASC LIMIT 25",
  );
  return rows.map(rowToTask);
}

export async function countPendingUserTasks(): Promise<number> {
  const row = await one<Record<string, unknown>>(
    "SELECT COUNT(*) AS n FROM tasks WHERE creator_id > 0 AND review_status = 'pending'",
  );
  return num(row?.n);
}

export async function setTaskActive(id: number, active: boolean): Promise<void> {
  await run("UPDATE tasks SET active = ? WHERE id = ?", [active ? 1 : 0, id]);
  scheduleTaskBackup();
}

/** Remove a task that has no submissions. A task with submissions is paused instead. */
export async function deleteTask(id: number): Promise<"deleted" | "paused" | "missing"> {
  const task = await getTask(id);
  if (!task) return "missing";
  if (task.reviewStatus === "pending" && task.creatorId > 0) {
    // Not published yet: reject and return the money.
    await rejectUserTask(id);
    return "deleted";
  }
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
// User-created tasks: pricing, funding, review and refunds
// ---------------------------------------------------------------------------

export interface UserTaskQuote {
  slots: number;
  reward: number;
  pool: number;
  fee: number;
  total: number;
}

/** Price for a user task: slots × reward, plus the 10% platform fee. */
export function quoteUserTask(slots: number, reward: number): UserTaskQuote {
  const pool = round2(slots * reward);
  const fee = round2(pool * TASK_FEE_RATE);
  return { slots, reward, pool, fee, total: round2(pool + fee) };
}

export interface UserTaskInput {
  title: string;
  description: string;
  instructions: string;
  proof: string;
  imageFileId?: string;
  link?: string;
  slots: number;
  reward: number;
}

export type UserTaskResult = { ok: true; taskId: number; quote: UserTaskQuote } | { ok: false; error: string };

/** Check the rules for a user task. Returns a plain error message, or undefined. */
export function validateUserTaskInput(input: UserTaskInput): string | undefined {
  const title = input.title.replace(/\s+/g, " ").trim();
  if (title.length < 2 || title.length > 80) return "Task name must have 2 to 80 letters.";
  if (input.description.trim().length < 5 || input.description.length > 300) {
    return "Task description must have 5 to 300 letters.";
  }
  if (input.instructions.trim().length < 5 || input.instructions.length > 500) {
    return "Instructions must have 5 to 500 letters.";
  }
  if (input.proof.trim().length < 5 || input.proof.length > 300) {
    return "Say what the user must send as proof (5 to 300 letters).";
  }
  if (!Number.isInteger(input.slots) || input.slots < USER_TASK_MIN_SLOTS) {
    return `A task needs at least ${USER_TASK_MIN_SLOTS} slots.`;
  }
  if (input.slots > USER_TASK_MAX_SLOTS) return `A task can have at most ${USER_TASK_MAX_SLOTS} slots.`;
  if (!Number.isFinite(input.reward) || input.reward < USER_TASK_MIN_REWARD || input.reward > USER_TASK_MAX_REWARD) {
    return `Each completed task pays ₦${USER_TASK_MIN_REWARD} to ₦${USER_TASK_MAX_REWARD}.`;
  }
  if (input.link && !/^https?:\/\/\S+$/i.test(input.link)) return "The link must start with http:// or https://.";
  if (input.link && input.link.length > 500) return "That link is too long.";
  return undefined;
}

/** Take the money from the creator, hold it, and create the task for review. */
export async function createUserTask(
  creatorId: number,
  creatorUsername: string | undefined,
  input: UserTaskInput,
): Promise<UserTaskResult> {
  const error = validateUserTaskInput(input);
  if (error) return { ok: false, error };
  const reward = round2(input.reward);
  const quote = quoteUserTask(input.slots, reward);
  if (quote.pool < USER_TASK_MIN_POOL) {
    return { ok: false, error: `A task budget must start from ₦${USER_TASK_MIN_POOL}.` };
  }
  const paid = await debit(creatorId, "NGN", quote.total, "task_funding", undefined, `Funding task: ${input.title}`);
  if (!paid) {
    const balance = await balanceOf(creatorId, "NGN");
    return {
      ok: false,
      error: `This task costs ₦${quote.total} (₦${quote.pool} rewards + ₦${quote.fee} fee). Your balance is ₦${balance}. Top up first.`,
    };
  }
  const taskId = await createTask({
    title: input.title.replace(/\s+/g, " ").trim(),
    description: input.description.trim(),
    instructions: input.instructions.trim(),
    proof: input.proof.trim(),
    imageFileId: input.imageFileId,
    link: input.link,
    rewardAmount: reward,
    rewardCurrency: "NGN",
    slotsTotal: input.slots,
    creatorId,
    creatorUsername,
    reviewStatus: "pending",
    feeAmount: quote.fee,
    active: false,
  });
  // Store the task id on the funding entry for a clear history line.
  await run("UPDATE wallet_tx SET ref = ?, note = ? WHERE user_id = ? AND kind = 'task_funding' AND note = ?", [
    taskId,
    `Funding task #${taskId}`,
    creatorId,
    `Funding task: ${input.title.replace(/\s+/g, " ").trim()}`,
  ]);
  scheduleTaskBackup();
  return { ok: true, taskId, quote };
}

export async function approveUserTask(id: number): Promise<Task | undefined> {
  await run("UPDATE tasks SET review_status = 'approved', active = 1, review_note = NULL WHERE id = ? AND review_status = 'pending'", [
    id,
  ]);
  scheduleTaskBackup();
  return getTask(id);
}

/** Reject a pending user task and give the creator all their money back. */
export async function rejectUserTask(id: number, reason?: string): Promise<Task | undefined> {
  const task = await getTask(id);
  if (!task || task.reviewStatus !== "pending" || task.creatorId <= 0) return task;
  const changed = await run(
    "UPDATE tasks SET review_status = 'rejected', active = 0, review_note = COALESCE(?, review_note) WHERE id = ? AND review_status = 'pending'",
    [reason ?? null, id],
  );
  if (changed > 0) {
    const quote = quoteUserTask(task.slotsTotal, task.rewardAmount);
    await addTx(task.creatorId, "NGN", quote.total, "task_refund", id, `Task #${id} rejected, money returned`);
  }
  scheduleTaskBackup();
  return getTask(id);
}

export async function setTaskImage(id: number, fileId: string): Promise<void> {
  await run("UPDATE tasks SET image_file_id = ? WHERE id = ?", [fileId, id]);
  scheduleTaskBackup();
}

export async function setTaskReviewNote(id: number, note: string): Promise<void> {
  await run("UPDATE tasks SET review_note = ? WHERE id = ?", [note, id]);
  scheduleTaskBackup();
}

/** Stop a task. Unused reward slots go back to the creator (the fee is kept). */
export async function endTaskWithRefund(id: number): Promise<{ task?: Task; refund: number }> {
  const task = await getTask(id);
  if (!task) return { refund: 0 };
  await setTaskActive(id, false);
  let refund = 0;
  if (task.creatorId > 0 && task.reviewStatus === "approved") {
    const unused = Math.max(0, task.slotsTotal - task.slotsFilled);
    refund = round2(unused * task.rewardAmount);
    if (refund > 0) {
      await addTx(task.creatorId, "NGN", refund, "task_refund", id, `Task #${id} ended, unused slots returned`);
    }
  }
  scheduleTaskBackup();
  return { task, refund };
}

/** Why a user cannot submit this task now, or undefined when they can. */
export async function taskSubmitBlock(
  userId: number,
  task: Task,
): Promise<{ code: "closed" | "own" | "full" | "pending" | "approved"; error: string } | undefined> {
  if (!task.active || task.reviewStatus !== "approved") {
    return { code: "closed", error: "This task is no longer open." };
  }
  if (task.creatorId > 0 && task.creatorId === userId) {
    return { code: "own", error: "You cannot do your own task." };
  }
  if (task.slotsFilled >= task.slotsTotal) {
    return { code: "full", error: "All slots for this task are filled." };
  }
  const last = await latestSubmissionFor(userId, task.id);
  if (last?.status === "pending") {
    return { code: "pending", error: "Your submission for this task is already under review." };
  }
  if (last?.status === "approved") {
    return { code: "approved", error: "The admin already accepted this task." };
  }
  return undefined;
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

/**
 * Accept a submission: mark it approved, add the reward to the worker's wallet,
 * fill one slot, and close the task when all slots are filled.
 */
export async function approveSubmission(id: number): Promise<{ sub?: SubmissionView; task?: Task }> {
  const sub = await getSubmission(id);
  if (!sub) return {};
  const changed = await run(
    "UPDATE task_submissions SET status = 'approved', reviewed_at = ? WHERE id = ? AND status = 'pending'",
    [Date.now(), id],
  );
  if (changed > 0) {
    await addTx(sub.userId, sub.taskRewardCurrency, sub.taskRewardAmount, "task_reward", sub.id, `Task: ${sub.taskTitle}`);
    await run("UPDATE tasks SET slots_filled = slots_filled + 1 WHERE id = ?", [sub.taskId]);
    const task = await getTask(sub.taskId);
    if (task && task.slotsFilled >= task.slotsTotal) {
      await setTaskActive(task.id, false);
    }
  }
  scheduleTaskBackup();
  return { sub: await getSubmission(id), task: await getTask(sub.taskId) };
}

/**
 * Approved submissions from before the wallet ledger existed get their reward
 * entry once, so old earnings show up in the wallet balance.
 */
export async function backfillTaskRewards(): Promise<number> {
  const rows = await all<Record<string, unknown>>(
    `SELECT s.id AS id, s.user_id AS user_id, t.title AS title, t.reward_amount AS reward_amount, t.reward_currency AS reward_currency
     FROM task_submissions s JOIN tasks t ON t.id = s.task_id
     WHERE s.status = 'approved'
       AND NOT EXISTS (SELECT 1 FROM wallet_tx w WHERE w.kind = 'task_reward' AND w.ref = s.id)`,
  );
  for (const row of rows) {
    await addTx(num(row.user_id), currencyOf(row.reward_currency), num(row.reward_amount), "task_reward", num(row.id), `Task: ${String(row.title ?? "")}`);
  }
  if (rows.length > 0) scheduleTaskBackup();
  return rows.length;
}

export async function rejectSubmission(id: number): Promise<SubmissionView | undefined> {
  await run("UPDATE task_submissions SET status = 'rejected', reviewed_at = ? WHERE id = ? AND status = 'pending'", [
    Date.now(),
    id,
  ]);
  scheduleTaskBackup();
  return getSubmission(id);
}

export async function setReviewNote(id: number, note: string): Promise<void> {
  await run("UPDATE task_submissions SET review_note = ? WHERE id = ?", [note, id]);
  scheduleTaskBackup();
}

/** Earned, pending and spendable money per currency, plus submission counts. */
export async function walletFor(userId: number): Promise<WalletTotals> {
  const rows = await all<Record<string, unknown>>(
    `SELECT s.status AS status, t.reward_amount AS reward_amount, t.reward_currency AS reward_currency
     FROM task_submissions s JOIN tasks t ON t.id = s.task_id WHERE s.user_id = ?`,
    [userId],
  );
  const totals: WalletTotals = {
    approved: { NGN: 0, USD: 0 },
    pending: { NGN: 0, USD: 0 },
    available: { NGN: 0, USD: 0 },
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
    totals.approved[currency] = round2(totals.approved[currency]);
    totals.pending[currency] = round2(totals.pending[currency]);
  }
  totals.available = await balances(userId);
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
