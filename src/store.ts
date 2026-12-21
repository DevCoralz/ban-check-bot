// Digital store: verified sellers (lifetime fee), item review, purchases and
// payouts to sellers. Only digital goods are allowed. The platform takes 5%
// commission and a 5% transaction fee on every sale; the seller gets 90%.
import { all, insert, one, run } from "./db.js";
import { scheduleTaskBackup } from "./taskBackup.js";
import { addTx, balanceOf, debit } from "./wallet.js";

export const SELLER_FEE = 3000;
export const STORE_COMMISSION_RATE = 0.05;
export const STORE_TX_FEE_RATE = 0.05;

export const STORE_CATEGORIES = [
  "Methods & Tips",
  "Hacks & Tricks",
  "Premium Accounts",
  "Premium Cookies",
  "Digital Tools",
  "Other Digital",
] as const;

export type StoreItemStatus = "pending" | "active" | "rejected" | "removed";

export interface StoreItem {
  id: number;
  sellerId: number;
  sellerUsername?: string;
  title: string;
  description: string;
  category: string;
  price: number;
  currency: "NGN";
  content: string;
  imageFileId?: string;
  status: StoreItemStatus;
  reviewNote?: string;
  salesCount: number;
  createdAt: number;
  reviewedAt: number;
}

export interface StorePurchase {
  id: number;
  itemId: number;
  buyerId: number;
  sellerId: number;
  price: number;
  commission: number;
  fee: number;
  sellerAmount: number;
  createdAt: number;
}

export interface PurchaseView extends StorePurchase {
  itemTitle: string;
  itemContent: string;
  category: string;
}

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

// ---------------------------------------------------------------------------
// Sellers
// ---------------------------------------------------------------------------

export async function isSeller(userId: number): Promise<boolean> {
  const row = await one<Record<string, unknown>>("SELECT user_id FROM store_sellers WHERE user_id = ?", [userId]);
  return row !== undefined;
}

export async function countSellers(): Promise<number> {
  const row = await one<Record<string, unknown>>("SELECT COUNT(*) AS n FROM store_sellers");
  return num(row?.n);
}

export type SellerResult = { ok: true } | { ok: false; error: string };

/** Pay the one-time ₦3000 seller fee from the NGN balance. Admins pay no fee. */
export async function becomeSeller(userId: number, free = false): Promise<SellerResult> {
  if (await isSeller(userId)) return { ok: true };
  if (!free) {
    const paid = await debit(userId, "NGN", SELLER_FEE, "seller_fee", undefined, "Store seller fee (lifetime)");
    if (!paid) {
      const balance = await balanceOf(userId, "NGN");
      return {
        ok: false,
        error: `The store seller fee is ₦${SELLER_FEE} for life. Your balance is ₦${balance}. Top up first.`,
      };
    }
  }
  await run("INSERT OR REPLACE INTO store_sellers (user_id, fee, paid_at) VALUES (?, ?, ?)", [
    userId,
    free ? 0 : SELLER_FEE,
    Date.now(),
  ]);
  scheduleTaskBackup();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

function rowToItem(row: Record<string, unknown>): StoreItem {
  const status = text(row.status);
  return {
    id: num(row.id),
    sellerId: num(row.seller_id),
    sellerUsername: text(row.seller_username),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    category: String(row.category ?? ""),
    price: round2(num(row.price)),
    currency: "NGN",
    content: String(row.content ?? ""),
    imageFileId: text(row.image_file_id),
    status: status === "active" || status === "rejected" || status === "removed" ? status : "pending",
    reviewNote: text(row.review_note),
    salesCount: num(row.sales_count),
    createdAt: num(row.created_at),
    reviewedAt: num(row.reviewed_at),
  };
}

// A few phrases that usually mean a physical product. Digital only.
const PHYSICAL_WORDS = [
  /\bphysical\b/i,
  /\bshipping\b/i,
  /\bcourier\b/i,
  /\bhard ?copy\b/i,
  /\bdeliver(y|ed)? to (your|an?) (house|home|address)\b/i,
  /\bhome delivery\b/i,
  /\bwaybill\b/i,
];

export interface ItemInput {
  title: string;
  description: string;
  category: string;
  price: number;
  content: string;
  imageFileId?: string;
}

export function validateItemInput(input: ItemInput): string | undefined {
  const title = input.title.replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > 80) return "Item name must have 3 to 80 letters.";
  if (!STORE_CATEGORIES.includes(input.category as (typeof STORE_CATEGORIES)[number])) {
    return "Choose an item category.";
  }
  if (input.description.trim().length < 10 || input.description.length > 600) {
    return "Description must have 10 to 600 letters.";
  }
  if (!Number.isFinite(input.price) || input.price < 100 || input.price > 1_000_000) {
    return "The price must be from ₦100 to ₦1,000,000.";
  }
  if (input.content.trim().length < 5 || input.content.length > 2000) {
    return "Add the content the buyer gets (5 to 2000 letters).";
  }
  const blob = `${input.title}\n${input.description}\n${input.content}`;
  for (const pattern of PHYSICAL_WORDS) {
    if (pattern.test(blob)) return "Only digital items are allowed. Physical goods cannot be sold.";
  }
  return undefined;
}

export type ItemCreate = { ok: true; itemId: number } | { ok: false; error: string };

export async function createItem(
  sellerId: number,
  sellerUsername: string | undefined,
  input: ItemInput,
): Promise<ItemCreate> {
  if (!(await isSeller(sellerId))) {
    return { ok: false, error: `Pay the ₦${SELLER_FEE} lifetime seller fee before you post items.` };
  }
  const error = validateItemInput(input);
  if (error) return { ok: false, error };
  const itemId = await insert(
    `INSERT INTO store_items (seller_id, seller_username, title, description, category, price, currency, content, image_file_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'NGN', ?, ?, 'pending', ?)`,
    [
      sellerId,
      sellerUsername ?? null,
      input.title.replace(/\s+/g, " ").trim(),
      input.description.trim(),
      input.category,
      round2(input.price),
      input.content.trim(),
      input.imageFileId ?? null,
      Date.now(),
    ],
  );
  scheduleTaskBackup();
  return { ok: true, itemId };
}

export async function getItem(id: number): Promise<StoreItem | undefined> {
  const row = await one<Record<string, unknown>>("SELECT * FROM store_items WHERE id = ?", [id]);
  return row ? rowToItem(row) : undefined;
}

export async function listActiveItems(): Promise<StoreItem[]> {
  const rows = await all<Record<string, unknown>>("SELECT * FROM store_items WHERE status = 'active' ORDER BY id DESC LIMIT 60");
  return rows.map(rowToItem);
}

export async function listSellerItems(sellerId: number): Promise<StoreItem[]> {
  const rows = await all<Record<string, unknown>>(
    "SELECT * FROM store_items WHERE seller_id = ? ORDER BY id DESC LIMIT 25",
    [sellerId],
  );
  return rows.map(rowToItem);
}

export async function listPendingItems(): Promise<StoreItem[]> {
  const rows = await all<Record<string, unknown>>("SELECT * FROM store_items WHERE status = 'pending' ORDER BY id ASC LIMIT 25");
  return rows.map(rowToItem);
}

export async function countPendingItems(): Promise<number> {
  const row = await one<Record<string, unknown>>("SELECT COUNT(*) AS n FROM store_items WHERE status = 'pending'");
  return num(row?.n);
}

export async function approveItem(id: number): Promise<StoreItem | undefined> {
  await run("UPDATE store_items SET status = 'active', reviewed_at = ?, review_note = NULL WHERE id = ? AND status = 'pending'", [
    Date.now(),
    id,
  ]);
  scheduleTaskBackup();
  return getItem(id);
}

export async function rejectItem(id: number, reason?: string): Promise<StoreItem | undefined> {
  await run(
    "UPDATE store_items SET status = 'rejected', reviewed_at = ?, review_note = COALESCE(?, review_note) WHERE id = ? AND status = 'pending'",
    [Date.now(), reason ?? null, id],
  );
  scheduleTaskBackup();
  return getItem(id);
}

export async function setItemImage(id: number, fileId: string): Promise<void> {
  await run("UPDATE store_items SET image_file_id = ? WHERE id = ?", [fileId, id]);
  scheduleTaskBackup();
}

export async function setItemNote(id: number, note: string): Promise<void> {
  await run("UPDATE store_items SET review_note = ? WHERE id = ?", [note, id]);
  scheduleTaskBackup();
}

export async function setItemStatus(id: number, status: StoreItemStatus): Promise<void> {
  await run("UPDATE store_items SET status = ? WHERE id = ?", [status, id]);
  scheduleTaskBackup();
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------

function rowToPurchase(row: Record<string, unknown>): StorePurchase {
  return {
    id: num(row.id),
    itemId: num(row.item_id),
    buyerId: num(row.buyer_id),
    sellerId: num(row.seller_id),
    price: round2(num(row.price)),
    commission: round2(num(row.commission)),
    fee: round2(num(row.fee)),
    sellerAmount: round2(num(row.seller_amount)),
    createdAt: num(row.created_at),
  };
}

function rowToPurchaseView(row: Record<string, unknown>): PurchaseView {
  return {
    ...rowToPurchase(row),
    itemTitle: String(row.item_title ?? ""),
    itemContent: String(row.item_content ?? ""),
    category: String(row.item_category ?? ""),
  };
}

export type BuyResult = { ok: true; purchase: PurchaseView } | { ok: false; error: string };

export async function buyItem(itemId: number, buyerId: number): Promise<BuyResult> {
  const item = await getItem(itemId);
  if (!item || item.status !== "active") return { ok: false, error: "This item is not for sale." };
  if (item.sellerId === buyerId) return { ok: false, error: "You cannot buy your own item." };
  const already = await one<Record<string, unknown>>(
    "SELECT id FROM store_purchases WHERE item_id = ? AND buyer_id = ?",
    [itemId, buyerId],
  );
  if (already) return { ok: false, error: "You already bought this item. Open My purchases to see it." };
  const price = item.price;
  if (!(await debit(buyerId, "NGN", price, "store_purchase", itemId, `Store purchase: ${item.title}`))) {
    const balance = await balanceOf(buyerId, "NGN");
    return { ok: false, error: `This item costs ₦${price}. Your balance is ₦${balance}. Top up first.` };
  }
  const commission = round2(price * STORE_COMMISSION_RATE);
  const fee = round2(price * STORE_TX_FEE_RATE);
  const sellerAmount = round2(price - commission - fee);
  const purchaseId = await insert(
    `INSERT INTO store_purchases (item_id, buyer_id, seller_id, price, currency, commission, fee, seller_amount, created_at)
     VALUES (?, ?, ?, ?, 'NGN', ?, ?, ?, ?)`,
    [itemId, buyerId, item.sellerId, price, commission, fee, sellerAmount, Date.now()],
  );
  await addTx(item.sellerId, "NGN", sellerAmount, "store_sale", itemId, `Sale: ${item.title}`);
  await run("UPDATE store_items SET sales_count = sales_count + 1 WHERE id = ?", [itemId]);
  scheduleTaskBackup();
  const row = await one<Record<string, unknown>>(
    `SELECT p.*, i.title AS item_title, i.content AS item_content, i.category AS item_category
     FROM store_purchases p JOIN store_items i ON i.id = p.item_id WHERE p.id = ?`,
    [purchaseId],
  );
  if (!row) return { ok: false, error: "Could not save the purchase. Try again." };
  return { ok: true, purchase: rowToPurchaseView(row) };
}

export async function listUserPurchases(buyerId: number, limit = 20): Promise<PurchaseView[]> {
  const rows = await all<Record<string, unknown>>(
    `SELECT p.*, i.title AS item_title, i.content AS item_content, i.category AS item_category
     FROM store_purchases p JOIN store_items i ON i.id = p.item_id WHERE p.buyer_id = ? ORDER BY p.id DESC LIMIT ?`,
    [buyerId, limit],
  );
  return rows.map(rowToPurchaseView);
}
