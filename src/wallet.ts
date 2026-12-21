// Wallet ledger, payout limits and payout days, withdrawal requests and
// Paystack top-ups. Every balance is the sum of wallet_tx rows.
import { all, insert, one, run } from "./db.js";
import { scheduleTaskBackup } from "./taskBackup.js";
import { paystackInitialize, paystackSecretKey, paystackVerify } from "./paystack.js";

export type WalletCurrency = "NGN" | "USD";
export type WalletKind =
  | "task_reward"
  | "task_funding"
  | "task_refund"
  | "store_sale"
  | "store_purchase"
  | "seller_fee"
  | "topup"
  | "withdrawal"
  | "withdrawal_refund"
  | "ad_reward";

export interface WalletTx {
  id: number;
  userId: number;
  currency: WalletCurrency;
  amount: number;
  kind: WalletKind;
  ref: number | null;
  note: string | null;
  createdAt: number;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function currencyOf(value: unknown): WalletCurrency {
  return value === "USD" ? "USD" : "NGN";
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export async function addTx(
  userId: number,
  currency: WalletCurrency,
  amount: number,
  kind: WalletKind,
  ref?: number,
  note?: string,
): Promise<number> {
  const id = await insert(
    `INSERT INTO wallet_tx (user_id, currency, amount, kind, ref, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, currency, round2(amount), kind, ref ?? null, note ?? null, Date.now()],
  );
  scheduleTaskBackup();
  return id;
}

export async function balanceOf(userId: number, currency: WalletCurrency): Promise<number> {
  const row = await one<Record<string, unknown>>(
    "SELECT COALESCE(SUM(amount), 0) AS bal FROM wallet_tx WHERE user_id = ? AND currency = ?",
    [userId, currency],
  );
  return round2(num(row?.bal));
}

export async function balances(userId: number): Promise<Record<WalletCurrency, number>> {
  const rows = await all<Record<string, unknown>>(
    "SELECT currency, COALESCE(SUM(amount), 0) AS bal FROM wallet_tx WHERE user_id = ? GROUP BY currency",
    [userId],
  );
  const result: Record<WalletCurrency, number> = { NGN: 0, USD: 0 };
  for (const row of rows) {
    result[currencyOf(row.currency)] = round2(num(row.bal));
  }
  return result;
}

/** Take money from a balance. Returns false when the balance is too small. */
export async function debit(
  userId: number,
  currency: WalletCurrency,
  amount: number,
  kind: WalletKind,
  ref?: number,
  note?: string,
): Promise<boolean> {
  const clean = round2(amount);
  if (clean <= 0) return false;
  const current = await balanceOf(userId, currency);
  if (current + 0.0001 < clean) return false;
  await addTx(userId, currency, -clean, kind, ref, note);
  return true;
}

function rowToTx(row: Record<string, unknown>): WalletTx {
  const kind = text(row.kind) ?? "task_reward";
  return {
    id: num(row.id),
    userId: num(row.user_id),
    currency: currencyOf(row.currency),
    amount: round2(num(row.amount)),
    kind: kind as WalletKind,
    ref: row.ref === null || row.ref === undefined ? null : num(row.ref),
    note: text(row.note) ?? null,
    createdAt: num(row.created_at),
  };
}

export async function listTx(userId: number, limit = 20): Promise<WalletTx[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM wallet_tx WHERE user_id = ? ORDER BY id DESC LIMIT ?",
    [userId, limit],
  );
  return rows.map(rowToTx);
}

export function txLabel(tx: Pick<WalletTx, "kind" | "note" | "ref">): string {
  switch (tx.kind) {
    case "task_reward":
      return tx.note || "Task reward";
    case "task_funding":
      return tx.note || "Task funding";
    case "task_refund":
      return tx.note || "Task refund";
    case "store_sale":
      return tx.note || "Store sale";
    case "store_purchase":
      return tx.note || "Store purchase";
    case "seller_fee":
      return "Store seller fee (lifetime)";
    case "topup":
      return "Wallet top-up";
    case "withdrawal":
      return "Withdrawal request";
    case "withdrawal_refund":
      return "Withdrawal returned";
    case "ad_reward":
      return "Ad reward";
    default:
      return "Wallet change";
  }
}

// ---------------------------------------------------------------------------
// Settings: payout minimum / maximum
// ---------------------------------------------------------------------------

export const DEFAULT_PAYOUT_MIN = 2000;
export const DEFAULT_PAYOUT_MAX = 100000;

async function getSetting(key: string): Promise<string | undefined> {
  const row = await one<Record<string, unknown>>("SELECT value FROM settings WHERE key = ?", [key]);
  return text(row?.value);
}

export async function setSetting(key: string, value: string): Promise<void> {
  await run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
  scheduleTaskBackup();
}

export interface PayoutSettings {
  min: number;
  max: number;
}

export async function getPayoutSettings(): Promise<PayoutSettings> {
  const [minRaw, maxRaw] = await Promise.all([getSetting("payout_min"), getSetting("payout_max")]);
  const min = Number(minRaw);
  const max = Number(maxRaw);
  return {
    min: Number.isFinite(min) && min > 0 ? min : DEFAULT_PAYOUT_MIN,
    max: Number.isFinite(max) && max > 0 ? max : DEFAULT_PAYOUT_MAX,
  };
}

/** Save a payout limit. Returns an error message, or undefined when saved. */
export async function setPayoutLimit(kind: "min" | "max", amount: number): Promise<string | undefined> {
  if (!Number.isFinite(amount) || amount <= 0) return "Send an amount more than zero.";
  if (amount > 10_000_000) return "That amount is too large.";
  const clean = round2(amount);
  const current = await getPayoutSettings();
  if (kind === "min") {
    if (clean < 100) return "The minimum payout must be at least 100 NGN.";
    if (clean > current.max) return "The minimum cannot be more than the maximum.";
    await setSetting("payout_min", String(clean));
  } else {
    if (clean < current.min) return "The maximum cannot be less than the minimum.";
    await setSetting("payout_max", String(clean));
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Payout days: Friday and Monday (Nigeria time, UTC+1)
// ---------------------------------------------------------------------------

function lagosDay(now: number): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Africa/Lagos" }).format(new Date(now));
}

/** Payouts are done on Friday and Monday only. */
export function isPayoutDay(now = Date.now()): boolean {
  const day = lagosDay(now);
  return day === "Fri" || day === "Mon";
}

/** The next payout day name and how many days from today it is (0 = today). */
export function nextPayoutDay(now = Date.now()): { day: string; inDays: number } {
  for (let i = 0; i < 7; i += 1) {
    const time = now + i * 24 * 3600 * 1000;
    const day = lagosDay(time);
    if (day === "Fri" || day === "Mon") {
      return { day: day === "Fri" ? "Friday" : "Monday", inDays: i };
    }
  }
  return { day: "Friday", inDays: 1 };
}

/** Naira value of an amount, for comparing against the NGN payout limits. */
export function nairaValue(amount: number, currency: WalletCurrency): number {
  if (currency === "NGN") return round2(amount);
  const rate = Number(process.env.USD_NGN_RATE);
  return round2(amount * (Number.isFinite(rate) && rate > 0 ? rate : 1600));
}

// ---------------------------------------------------------------------------
// Withdrawal requests
// ---------------------------------------------------------------------------

export type WithdrawalStatus = "pending" | "approved" | "rejected";

export interface Withdrawal {
  id: number;
  userId: number;
  username?: string;
  currency: WalletCurrency;
  amount: number;
  nairaValue: number;
  status: WithdrawalStatus;
  adminNote?: string;
  createdAt: number;
  reviewedAt: number;
}

function rowToWithdrawal(row: Record<string, unknown>): Withdrawal {
  const status = text(row.status);
  return {
    id: num(row.id),
    userId: num(row.user_id),
    username: text(row.username),
    currency: currencyOf(row.currency),
    amount: round2(num(row.amount)),
    nairaValue: round2(num(row.naira_value)),
    status: status === "approved" || status === "rejected" ? status : "pending",
    adminNote: text(row.admin_note),
    createdAt: num(row.created_at),
    reviewedAt: num(row.reviewed_at),
  };
}

export type WithdrawalResult = { ok: true; withdrawal: Withdrawal } | { ok: false; error: string };

export async function createWithdrawal(
  userId: number,
  username: string | undefined,
  currency: WalletCurrency,
  amount: number,
  now = Date.now(),
): Promise<WithdrawalResult> {
  if (!isPayoutDay(now)) {
    const next = nextPayoutDay(now);
    return {
      ok: false,
      error: `Withdrawals open on Friday and Monday only (Nigeria time). Next payout day: ${next.day}.`,
    };
  }
  const clean = round2(amount);
  if (!Number.isFinite(clean) || clean <= 0) return { ok: false, error: "Send an amount more than zero." };
  const settings = await getPayoutSettings();
  const value = nairaValue(clean, currency);
  if (value < settings.min) {
    return { ok: false, error: `The minimum withdrawal is ₦${settings.min}.` };
  }
  if (value > settings.max) {
    return { ok: false, error: `The maximum withdrawal is ₦${settings.max}.` };
  }
  const current = await balanceOf(userId, currency);
  if (current + 0.0001 < clean) {
    return { ok: false, error: `Your ${currency} balance is not enough for this withdrawal.` };
  }
  const id = await insert(
    `INSERT INTO withdrawals (user_id, username, currency, amount, naira_value, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    [userId, username ?? null, currency, clean, value, now],
  );
  // Hold the money at once, so it cannot be spent twice.
  await addTx(userId, currency, -clean, "withdrawal", id, `Withdrawal #${id}`);
  const withdrawal = await getWithdrawal(id);
  if (!withdrawal) return { ok: false, error: "Could not save the withdrawal. Try again." };
  return { ok: true, withdrawal };
}

export async function getWithdrawal(id: number): Promise<Withdrawal | undefined> {
  const row = await one<Record<string, unknown>>("SELECT * FROM withdrawals WHERE id = ?", [id]);
  return row ? rowToWithdrawal(row) : undefined;
}

export async function listUserWithdrawals(userId: number, limit = 10): Promise<Withdrawal[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT ?",
    [userId, limit],
  );
  return rows.map(rowToWithdrawal);
}

export async function listPendingWithdrawals(): Promise<Withdrawal[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM withdrawals WHERE status = 'pending' ORDER BY id ASC LIMIT 25",
  );
  return rows.map(rowToWithdrawal);
}

export async function countPendingWithdrawals(): Promise<number> {
  const row = await one<Record<string, unknown>>("SELECT COUNT(*) AS n FROM withdrawals WHERE status = 'pending'");
  return num(row?.n);
}

export async function approveWithdrawal(id: number): Promise<Withdrawal | undefined> {
  await run("UPDATE withdrawals SET status = 'approved', reviewed_at = ? WHERE id = ? AND status = 'pending'", [
    Date.now(),
    id,
  ]);
  scheduleTaskBackup();
  return getWithdrawal(id);
}

/** Reject a pending request and give the held money back to the user. */
export async function rejectWithdrawal(id: number, note?: string): Promise<Withdrawal | undefined> {
  const existing = await getWithdrawal(id);
  if (!existing || existing.status !== "pending") return existing;
  const changed = await run(
    "UPDATE withdrawals SET status = 'rejected', admin_note = COALESCE(?, admin_note), reviewed_at = ? WHERE id = ? AND status = 'pending'",
    [note ?? null, Date.now(), id],
  );
  if (changed > 0) {
    await addTx(existing.userId, existing.currency, existing.amount, "withdrawal_refund", id, `Withdrawal #${id} returned`);
  }
  scheduleTaskBackup();
  return getWithdrawal(id);
}

export async function setWithdrawalNote(id: number, note: string): Promise<void> {
  await run("UPDATE withdrawals SET admin_note = ? WHERE id = ?", [note, id]);
  scheduleTaskBackup();
}

// ---------------------------------------------------------------------------
// Paystack top-ups
// ---------------------------------------------------------------------------

export interface Payment {
  reference: string;
  userId: number;
  amount: number;
  kind: string;
  status: string;
  createdAt: number;
  creditedAt: number;
}

function rowToPayment(row: Record<string, unknown>): Payment {
  return {
    reference: String(row.reference ?? ""),
    userId: num(row.user_id),
    amount: round2(num(row.amount)),
    kind: text(row.kind) ?? "topup",
    status: text(row.status) ?? "pending",
    createdAt: num(row.created_at),
    creditedAt: num(row.credited_at),
  };
}

export async function getPayment(reference: string): Promise<Payment | undefined> {
  const row = await one<Record<string, unknown>>("SELECT * FROM payments WHERE reference = ?", [reference]);
  return row ? rowToPayment(row) : undefined;
}

export type TopupStart = { ok: true; url: string; reference: string } | { ok: false; error: string };

export async function startTopup(
  userId: number,
  amountNgn: number,
  callbackUrl?: string,
): Promise<TopupStart> {
  if (!paystackSecretKey()) return { ok: false, error: "Top-up is not set up yet. Ask the admin." };
  const clean = Math.round(amountNgn);
  if (!Number.isFinite(clean) || clean < 100) return { ok: false, error: "The smallest top-up is ₦100." };
  if (clean > 1_000_000) return { ok: false, error: "The largest top-up is ₦1,000,000." };
  const reference = `tg${userId}_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  await run(
    "INSERT INTO payments (reference, user_id, amount, kind, status, created_at) VALUES (?, ?, ?, 'topup', 'pending', ?)",
    [reference, userId, clean, Date.now()],
  );
  scheduleTaskBackup();
  const started = await paystackInitialize({
    email: `user${userId}@taskgmailbot.app`,
    amountNgn: clean,
    reference,
    callbackUrl,
    metadata: { userId: String(userId), kind: "topup" },
  });
  if (!started.ok) {
    await run("DELETE FROM payments WHERE reference = ?", [reference]).catch(() => undefined);
    scheduleTaskBackup();
    return { ok: false, error: started.error };
  }
  return { ok: true, url: started.result.authorization_url ?? "", reference };
}

export type TopupVerify =
  | { ok: true; credited: boolean; amount: number }
  | { ok: false; error: string };

/** Ask Paystack about a payment and credit the wallet once when it succeeded. */
export async function verifyTopup(reference: string): Promise<TopupVerify> {
  const payment = await getPayment(reference);
  if (!payment) return { ok: false, error: "Payment not found." };
  if (payment.status === "success") return { ok: true, credited: false, amount: payment.amount };
  const verified = await paystackVerify(reference);
  if (!verified.ok) return { ok: false, error: verified.error };
  const data = verified.data;
  const paidKobo = Number(data.amount ?? 0);
  if (data.status !== "success" || Math.round(payment.amount * 100) !== paidKobo) {
    return { ok: false, error: "The payment is not complete yet." };
  }
  const changed = await run(
    "UPDATE payments SET status = 'success', credited_at = ? WHERE reference = ? AND status = 'pending'",
    [Date.now(), reference],
  );
  if (changed > 0) {
    await addTx(payment.userId, "NGN", payment.amount, "topup", undefined, `Top-up ${reference}`);
  }
  scheduleTaskBackup();
  return { ok: true, credited: changed > 0, amount: payment.amount };
}

// ---------------------------------------------------------------------------
// Platform earnings (from task fees and store commission)
// ---------------------------------------------------------------------------

export interface PlatformEarnings {
  taskFees: number;
  storeFees: number;
  sellerFees: number;
  total: number;
}

export async function platformEarnings(): Promise<PlatformEarnings> {
  const [taskRow, storeRow, sellerRow] = await Promise.all([
    one<Record<string, unknown>>(
      "SELECT COALESCE(SUM(fee_amount), 0) AS n FROM tasks WHERE creator_id > 0 AND review_status = 'approved'",
    ),
    one<Record<string, unknown>>("SELECT COALESCE(SUM(commission + fee), 0) AS n FROM store_purchases"),
    one<Record<string, unknown>>("SELECT COALESCE(SUM(fee), 0) AS n FROM store_sellers"),
  ]);
  const taskFees = round2(num(taskRow?.n));
  const storeFees = round2(num(storeRow?.n));
  const sellerFees = round2(num(sellerRow?.n));
  return { taskFees, storeFees, sellerFees, total: round2(taskFees + storeFees + sellerFees) };
}
