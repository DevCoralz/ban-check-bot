// Credits, referrals, daily claims, paid products and Paystack top-ups.
//
// Every feature has a price in coins. A price of 0 means "free". The owner can
// change any price, switch a feature between paid and free, and turn payments
// off from the admin panel.
import { all, one, run } from "./db.js";

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

export interface Feature {
  key: string;
  label: string;
  price: number;
}

/** Default price of every paid feature. Free features have no entry. */
export const FEATURES: Feature[] = [
  { key: "dl_video", label: "Download video", price: 30 },
  { key: "dl_audio", label: "Download audio", price: 20 },
  { key: "dl_image", label: "Download image", price: 20 },
  { key: "music", label: "Music download", price: 20 },
  { key: "xv", label: "XVideos download", price: 20 },
  { key: "conv", label: "MP4 to MP3", price: 15 },
  { key: "mail", label: "Gmail generator", price: 30 },
  { key: "voice", label: "Text to voice", price: 10 },
  { key: "img", label: "Image gen", price: 15 },
  { key: "vid", label: "Video gen", price: 25 },
  { key: "ip", label: "IP lookup", price: 10 },
  { key: "phone", label: "Phone OSINT", price: 10 },
  { key: "dns", label: "DNS lookup", price: 10 },
  { key: "whois", label: "WHOIS lookup", price: 10 },
  { key: "head", label: "Header check", price: 10 },
  { key: "shot", label: "Website picture", price: 10 },
  { key: "like", label: "Free Fire likes", price: 10 },
];

const priceCache = new Map<string, number>();

function defaultPrice(key: string): number {
  return FEATURES.find((feature) => feature.key === key)?.price ?? 0;
}

export function featureLabel(key: string): string {
  return FEATURES.find((feature) => feature.key === key)?.label ?? key;
}

/** Read every saved price into memory. Run once at boot. */
export async function loadPrices(): Promise<void> {
  const rows = await all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key LIKE 'price:%'",
  );
  priceCache.clear();
  for (const row of rows) {
    const key = row.key.slice("price:".length);
    const value = Number(row.value);
    if (Number.isFinite(value) && value >= 0) priceCache.set(key, Math.floor(value));
  }
}

/** Current price, from the cache filled by loadPrices(). */
export function priceOf(key: string): number {
  return priceCache.get(key) ?? defaultPrice(key);
}

export async function setPrice(key: string, price: number): Promise<void> {
  const clean = Math.max(0, Math.floor(price));
  await setSetting(`price:${key}`, String(clean));
  priceCache.set(key, clean);
}

/** "30 🪙" or "Free", for buttons and cards. */
export function priceText(key: string): string {
  const price = priceOf(key);
  return price === 0 ? "Free" : `${price} 🪙`;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSetting(key: string): Promise<string | undefined> {
  const row = await one<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  return row?.value;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}

export async function paymentsEnabled(): Promise<boolean> {
  return (await getSetting("payments_on")) !== "0";
}

export async function setPaymentsEnabled(on: boolean): Promise<void> {
  await setSetting("payments_on", on ? "1" : "0");
}

// ---------------------------------------------------------------------------
// Users and credits
// ---------------------------------------------------------------------------

export async function ensureUser(id: number, username?: string): Promise<void> {
  await run(
    `INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = COALESCE(excluded.username, users.username)`,
    [id, username ?? null, Date.now()],
  );
}

export async function getBalance(id: number): Promise<number> {
  const row = await one<{ credits: number }>("SELECT credits FROM users WHERE id = ?", [id]);
  return Number(row?.credits ?? 0);
}

export async function addCredits(id: number, delta: number): Promise<number> {
  await ensureUser(id);
  await run("UPDATE users SET credits = MAX(0, credits + ?) WHERE id = ?", [Math.floor(delta), id]);
  return getBalance(id);
}

export interface SpendResult {
  ok: boolean;
  price: number;
  balance: number;
}

/** Take an exact amount of coins from the user's balance. */
export async function spendCoins(id: number, price: number): Promise<SpendResult> {
  const cost = Math.max(0, Math.floor(price));
  if (cost === 0) return { ok: true, price: 0, balance: await getBalance(id) };
  await ensureUser(id);
  const changed = await run("UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?", [
    cost,
    id,
    cost,
  ]);
  const balance = await getBalance(id);
  return { ok: changed > 0, price: cost, balance };
}

/** Take the price of a feature from the user's balance. */
export async function spend(id: number, key: string): Promise<SpendResult> {
  const price = priceOf(key);
  if (price <= 0) return { ok: true, price: 0, balance: await getBalance(id) };
  return spendCoins(id, price);
}

export async function refund(id: number, amount: number): Promise<void> {
  if (amount > 0) await addCredits(id, amount);
}

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

export const REFERRAL_COINS = 5;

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
  return true;
}

/** Pay the inviter, once, after the invited user joins the channels. */
export async function confirmReferral(
  invitee: number,
): Promise<{ inviter: number; coins: number } | null> {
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

  const inviter = Number(row.referrer);
  await addCredits(inviter, REFERRAL_COINS);
  await run("UPDATE referrals SET coins = ? WHERE invitee = ?", [REFERRAL_COINS, invitee]);
  return { inviter, coins: REFERRAL_COINS };
}

/** How many people this user invited and got paid for. */
export async function referralCount(inviter: number): Promise<number> {
  const row = await one<{ total: number }>(
    "SELECT COUNT(*) AS total FROM users WHERE referrer = ? AND referral_paid = 1",
    [inviter],
  );
  return Number(row?.total ?? 0);
}

// ---------------------------------------------------------------------------
// Daily claim
// ---------------------------------------------------------------------------

export const DAILY_COINS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DailyResult {
  ok: boolean;
  coins: number;
  waitMs: number;
}

export async function claimDaily(id: number): Promise<DailyResult> {
  await ensureUser(id);
  const now = Date.now();
  const changed = await run(
    "UPDATE users SET last_claim = ? WHERE id = ? AND last_claim <= ?",
    [now, id, now - DAY_MS],
  );
  if (changed === 0) {
    const row = await one<{ last_claim: number }>("SELECT last_claim FROM users WHERE id = ?", [id]);
    const wait = Math.max(0, DAY_MS - (now - Number(row?.last_claim ?? 0)));
    return { ok: false, coins: 0, waitMs: wait };
  }
  await addCredits(id, DAILY_COINS);
  return { ok: true, coins: DAILY_COINS, waitMs: 0 };
}

// ---------------------------------------------------------------------------
// Paid products made by the owner
// ---------------------------------------------------------------------------

export interface ProductFile {
  type: "document" | "photo" | "video" | "audio";
  id: string;
  name?: string;
}

export interface Product {
  id: number;
  name: string;
  price: number;
  files: ProductFile[];
  active: number;
}

function toProduct(row: Record<string, unknown>): Product {
  let files: ProductFile[] = [];
  try {
    files = JSON.parse(String(row.files ?? "[]")) as ProductFile[];
  } catch {
    files = [];
  }
  return {
    id: Number(row.id),
    name: String(row.name),
    price: Number(row.price),
    files,
    active: Number(row.active ?? 1),
  };
}

export async function createProduct(
  name: string,
  price: number,
  files: ProductFile[],
): Promise<number> {
  const result = await run(
    "INSERT INTO products (name, price, files, active, created_at) VALUES (?, ?, ?, 1, ?)",
    [name, Math.max(1, Math.floor(price)), JSON.stringify(files), Date.now()],
  );
  if (result === 0) throw new Error("Product was not saved.");
  const row = await one<{ id: number }>("SELECT MAX(id) AS id FROM products");
  return Number(row?.id ?? 0);
}

export async function listProducts(): Promise<Product[]> {
  const rows = await all("SELECT * FROM products WHERE active = 1 ORDER BY id ASC");
  return rows.map(toProduct);
}

export async function listAllProducts(): Promise<Product[]> {
  const rows = await all("SELECT * FROM products ORDER BY id ASC");
  return rows.map(toProduct);
}

export async function getProduct(id: number): Promise<Product | undefined> {
  const row = await one("SELECT * FROM products WHERE id = ? AND active = 1", [id]);
  return row ? toProduct(row) : undefined;
}

export async function removeProduct(id: number): Promise<void> {
  await run("UPDATE products SET active = 0 WHERE id = ?", [id]);
}

export async function recordPurchase(userId: number, productId: number, price: number): Promise<void> {
  await run("INSERT INTO purchases (user_id, product_id, price, created_at) VALUES (?, ?, ?, ?)", [
    userId,
    productId,
    price,
    Date.now(),
  ]);
}

// ---------------------------------------------------------------------------
// Paystack top-ups: N500 = 100 coins
// ---------------------------------------------------------------------------

export interface TopupPackage {
  naira: number;
  coins: number;
}

export const COIN_NAIRA = 5;

export const PACKAGES: TopupPackage[] = [
  { naira: 500, coins: 100 },
  { naira: 1000, coins: 200 },
  { naira: 2500, coins: 500 },
  { naira: 5000, coins: 1000 },
];

export function coinsForNaira(naira: number): number {
  return Math.floor(naira / COIN_NAIRA);
}

export function paystackReady(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
}

function paystackKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!key) throw new Error("Paystack is not set up yet.");
  return key;
}

export interface PaymentStart {
  reference?: string;
  url?: string;
  error?: string;
}

export async function startPayment(
  userId: number,
  naira: number,
  callbackUrl: string,
): Promise<PaymentStart> {
  if (!(await paymentsEnabled())) return { error: "Payments are turned off right now." };
  if (!paystackReady()) return { error: "Payments are not set up yet." };

  const coins = coinsForNaira(naira);
  const reference = `srank-${userId}-${Date.now().toString(36)}`;
  try {
    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackKey()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: `${userId}@srankempire.com`,
        amount: naira * 100,
        currency: "NGN",
        reference,
        callback_url: callbackUrl,
        metadata: { userId, coins },
      }),
    });
    const body = (await response.json()) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string };
    };
    if (!body.status || !body.data?.authorization_url) {
      return { error: body.message || "Paystack refused the payment." };
    }
    await run(
      "INSERT INTO payments (reference, user_id, naira, coins, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
      [reference, userId, naira, coins, Date.now()],
    );
    return { reference, url: body.data.authorization_url };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export interface PaymentCheck {
  ok: boolean;
  coins?: number;
  alreadyPaid?: boolean;
  error?: string;
}

/** Ask Paystack about a payment and add the coins once. */
export async function verifyPayment(reference: string): Promise<PaymentCheck> {
  const row = await one<{ user_id: number; coins: number; naira: number; status: string }>(
    "SELECT user_id, coins, naira, status FROM payments WHERE reference = ?",
    [reference],
  );
  if (!row) return { ok: false, error: "Unknown payment." };
  if (row.status === "paid") return { ok: true, alreadyPaid: true, coins: Number(row.coins) };
  if (!paystackReady()) return { ok: false, error: "Payments are not set up yet." };

  try {
    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${paystackKey()}` } },
    );
    const body = (await response.json()) as {
      status?: boolean;
      message?: string;
      data?: { status?: string; amount?: number; currency?: string };
    };
    if (!body.status || !body.data) {
      return { ok: false, error: body.message || "Paystack could not verify this payment." };
    }
    if (body.data.status !== "success") {
      return { ok: false, error: `The payment is ${body.data.status ?? "not complete"}.` };
    }
    if (Number(body.data.amount ?? 0) < Number(row.naira) * 100) {
      return { ok: false, error: "The paid amount is too small." };
    }
    const changed = await run("UPDATE payments SET status = 'paid' WHERE reference = ? AND status <> 'paid'", [
      reference,
    ]);
    if (changed === 0) return { ok: true, alreadyPaid: true, coins: Number(row.coins) };
    await addCredits(Number(row.user_id), Number(row.coins));
    return { ok: true, coins: Number(row.coins) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Last pending payment of a user, so the verify button knows the reference. */
export async function lastPendingPayment(userId: number): Promise<string | undefined> {
  const row = await one<{ reference: string }>(
    "SELECT reference FROM payments WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
  return row?.reference;
}

export async function coinStats(): Promise<{ users: number; invites: number; spent: number }> {
  const users = await one<{ total: number }>("SELECT COUNT(*) AS total FROM users");
  const invites = await one<{ total: number }>(
    "SELECT COUNT(*) AS total FROM users WHERE referral_paid = 1",
  );
  return { users: Number(users?.total ?? 0), invites: Number(invites?.total ?? 0), spent: 0 };
}
