// Telegram Mini App backend. Validates the Telegram initData (the same user id
// the bot sees), serves the app state and handles app actions: rules, payout
// details, task submissions, user tasks, the store, top-ups, withdrawals and
// ad rewards. Every change lands in the same database the bot uses.
import { createHmac, timingSafeEqual } from "node:crypto";
import { InputFile, type Bot } from "grammy";
import { ensureUser } from "./billing.js";
import {
  itemReviewHtml,
  itemReviewKeyboard,
  userTaskReviewHtml,
  userTaskReviewKeyboard,
} from "./cards.js";
import { reviewCardHtml, reviewKeyboard } from "./menu.js";
import { notifyAdminsReview, sendAdminCard } from "./review.js";
import {
  acceptRules,
  approveUserTask,
  createSubmission,
  createTask,
  createUserTask,
  deleteSubmission,
  formatReward,
  getPayout,
  getSubmission,
  getTask,
  hasAcceptedRules,
  latestSubmissionFor,
  listActiveTasks,
  listUserCreatedTasks,
  payoutLabel,
  referralCount,
  savePayout,
  setSubmissionScreenshot,
  setTaskImage,
  taskSubmitBlock,
  USER_TASK_MAX_REWARD,
  USER_TASK_MAX_SLOTS,
  USER_TASK_MIN_POOL,
  USER_TASK_MIN_REWARD,
  USER_TASK_MIN_SLOTS,
  TASK_FEE_RATE,
  TASK_RULES,
  walletFor,
  type Payout,
  type Task,
} from "./tasks.js";
import {
  becomeSeller,
  buyItem,
  countPendingItems,
  createItem,
  getItem,
  isSeller,
  listActiveItems,
  listPendingItems,
  listSellerItems,
  listUserPurchases,
  setItemImage,
  setItemStatus,
  SELLER_FEE,
  STORE_CATEGORIES,
  STORE_COMMISSION_RATE,
  STORE_TX_FEE_RATE,
  type StoreItem,
} from "./store.js";
import {
  balanceOf,
  createWithdrawal,
  getPayoutSettings,
  isPayoutDay,
  listTx,
  listUserWithdrawals,
  nextPayoutDay,
  startTopup,
  txLabel,
  verifyTopup,
} from "./wallet.js";
import { paystackEnabled } from "./paystack.js";
import { adsConfig, adsWatchedToday, claimAdReward } from "./ads.js";
import type { ChannelConfig } from "./config.js";
import { recordReferral } from "./tasks.js";
import { one } from "./db.js";

export interface TelegramAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

/**
 * Check the Telegram signature of the WebApp initData.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function validateInitData(initData: string, botToken: string): TelegramAppUser | undefined {
  if (!initData) return undefined;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return undefined;
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const calculated = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const left = Buffer.from(calculated);
  const right = Buffer.from(hash);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return undefined;

  const authDate = Number(params.get("auth_date") ?? 0);
  if (!Number.isFinite(authDate) || authDate <= 0) return undefined;
  // The app fetches data right after it opens, so a week-old initData is stale.
  if (Date.now() / 1000 - authDate > 7 * 24 * 3600) return undefined;

  const rawUser = params.get("user");
  if (!rawUser) return undefined;
  try {
    const user = JSON.parse(rawUser) as TelegramAppUser;
    if (!Number.isSafeInteger(user.id) || user.id <= 0) return undefined;
    return user;
  } catch {
    return undefined;
  }
}

export interface MiniAppDeps {
  bot: Bot;
  botToken: string;
  adminIds: () => number[];
  /** True for the owner and allowed admin ids, the same check the bot uses. */
  isAdminUser: (userId: number) => boolean;
  /** Required channels, same list the bot checks. */
  channels: ChannelConfig[];
  /** Channel gate, same check the bot uses on commands and buttons. */
  checkJoin: (userId: number) => Promise<{ ok: boolean; missing: ChannelConfig[] }>;
  /** Data URL of a task or item photo, so the app can show it. */
  taskImage: (fileId: string) => Promise<string | undefined>;
  botUsername?: () => string | undefined;
  /** Public Mini App link, used as the Paystack return page. */
  appUrl?: string;
}

export interface MiniAppResult {
  status: number;
  json: Record<string, unknown>;
}

function fail(status: number, error: string, code?: string): MiniAppResult {
  return { status, json: code ? { ok: false, error, code } : { ok: false, error } };
}

function str(value: unknown, max = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function userName(user: TelegramAppUser): string {
  return [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "User";
}

function displayUser(user: TelegramAppUser): string {
  return user.username ? `@${user.username}` : userName(user);
}

async function buildState(user: TelegramAppUser, deps: MiniAppDeps): Promise<Record<string, unknown>> {
  const id = user.id;
  const isAdmin = deps.isAdminUser(id);
  const join = isAdmin ? { ok: true, missing: [] } : await deps.checkJoin(id).catch(() => ({ ok: false, missing: deps.channels }));
  const payout = await getPayout(id);
  const rulesAccepted = await hasAcceptedRules(id);

  const tasks = [];
  for (const task of await listActiveTasks()) {
    const last = await latestSubmissionFor(id, task.id);
    tasks.push({
      id: task.id,
      title: task.title,
      description: task.description,
      instructions: task.instructions,
      proof: task.proof,
      link: task.link ?? null,
      rewardLabel: formatReward(task.rewardAmount, task.rewardCurrency),
      rewardCurrency: task.rewardCurrency,
      image: task.imageFileId ? (await deps.taskImage(task.imageFileId)) ?? null : null,
      status: last?.status ?? "none",
      reviewNote: last?.status === "rejected" ? last.reviewNote ?? null : null,
      slotsTotal: task.slotsTotal,
      slotsFilled: task.slotsFilled,
      isOwn: task.creatorId > 0 && task.creatorId === id,
      byUser: task.creatorId > 0,
      creator: task.creatorUsername ?? null,
    });
  }

  const myTasks = [];
  for (const task of await listUserCreatedTasks(id)) {
    const pool = task.rewardAmount * task.slotsTotal;
    myTasks.push({
      id: task.id,
      title: task.title,
      reviewStatus: task.reviewStatus,
      reviewNote: task.reviewNote ?? null,
      active: task.active,
      slotsTotal: task.slotsTotal,
      slotsFilled: task.slotsFilled,
      reward: task.rewardAmount,
      rewardLabel: formatReward(task.rewardAmount, "NGN"),
      pool,
      fee: task.feeAmount,
      total: Math.round((pool + task.feeAmount) * 100) / 100,
      createdAt: task.createdAt,
    });
  }

  const wallet = await walletFor(id);
  const txRows = await listTx(id, 20);
  const withdrawals = await listUserWithdrawals(id, 10);
  const payoutSettings = await getPayoutSettings();
  const referrals = await referralCount(id);
  const username = deps.botUsername?.();

  const storeItems = [];
  for (const item of await listActiveItems()) {
    storeItems.push({
      id: item.id,
      title: item.title,
      description: item.description,
      category: item.category,
      price: item.price,
      priceLabel: formatReward(item.price, "NGN"),
      image: item.imageFileId ? (await deps.taskImage(item.imageFileId)) ?? null : null,
      seller: item.sellerUsername ?? null,
      salesCount: item.salesCount,
      mine: item.sellerId === id,
      owned: false,
    });
  }
  const purchases = await listUserPurchases(id, 20);
  const ownedIds = new Set(purchases.map((p) => p.itemId));
  for (const item of storeItems) {
    if (ownedIds.has(item.id as number)) item.owned = true;
  }
  const myItems = (await listSellerItems(id)).map((item) => ({
    id: item.id,
    title: item.title,
    description: item.description,
    category: item.category,
    priceLabel: formatReward(item.price, "NGN"),
    status: item.status,
    reviewNote: item.reviewNote ?? null,
    salesCount: item.salesCount,
  }));
  const seller = await isSeller(id);

  const ads = adsConfig();
  const watchedToday = await adsWatchedToday(id);
  const next = nextPayoutDay();

  return {
    ok: true,
    user: {
      id,
      name: userName(user),
      username: user.username ?? null,
      isAdmin,
    },
    // Channel gate: the same check the bot makes on commands and buttons.
    gate: {
      required: !isAdmin && deps.channels.length > 0,
      joined: join.ok,
      channels: deps.channels.map((channel) => ({ label: channel.label, url: channel.url })),
    },
    rulesAccepted,
    rules: TASK_RULES,
    payout: payout
      ? {
          method: payout.method,
          bankName: payout.bankName ?? null,
          accountNumber: payout.accountNumber ?? null,
          accountName: payout.accountName ?? null,
          walletAddress: payout.walletAddress ?? null,
          label: payoutLabel(payout),
        }
      : null,
    payoutSettings: {
      min: payoutSettings.min,
      max: payoutSettings.max,
      isPayoutDay: isPayoutDay(),
      days: ["Friday", "Monday"],
      nextDay: next.day,
      nextInDays: next.inDays,
      usdRate: Number(process.env.USD_NGN_RATE) > 0 ? Number(process.env.USD_NGN_RATE) : 1600,
    },
    tasks,
    myTasks,
    wallet,
    walletTx: txRows.map((tx) => ({
      id: tx.id,
      kind: tx.kind,
      label: txLabel(tx),
      amount: tx.amount,
      currency: tx.currency,
      createdAt: tx.createdAt,
    })),
    withdrawals: withdrawals.map((w) => ({
      id: w.id,
      currency: w.currency,
      amount: w.amount,
      amountLabel: formatReward(w.amount, w.currency),
      status: w.status,
      adminNote: w.adminNote ?? null,
      createdAt: w.createdAt,
    })),
    referrals,
    referralLink: username ? `https://t.me/${username}?start=ref_${id}` : null,
    taskPolicy: {
      minSlots: USER_TASK_MIN_SLOTS,
      maxSlots: USER_TASK_MAX_SLOTS,
      minReward: USER_TASK_MIN_REWARD,
      maxReward: USER_TASK_MAX_REWARD,
      minPool: USER_TASK_MIN_POOL,
      feeRate: TASK_FEE_RATE,
      currency: "NGN",
    },
    store: {
      sellerFee: SELLER_FEE,
      commissionRate: STORE_COMMISSION_RATE,
      txFeeRate: STORE_TX_FEE_RATE,
      categories: [...STORE_CATEGORIES],
      isSeller: seller,
      isAdmin,
      canSell: seller || isAdmin,
      items: storeItems,
      myItems,
      purchases: purchases.map((p) => ({
        id: p.id,
        itemId: p.itemId,
        itemTitle: p.itemTitle,
        category: p.category,
        content: p.itemContent,
        priceLabel: formatReward(p.price, "NGN"),
        createdAt: p.createdAt,
      })),
    },
    ads: {
      ...ads,
      watchedToday,
      remaining: Math.max(0, ads.dailyLimit - watchedToday),
    },
    paystackEnabled: paystackEnabled(),
  };
}

type PayoutParse = { ok: true; payout: Payout } | { ok: false; error: string };

function parsePayout(body: Record<string, unknown>, userId: number): PayoutParse {
  const method = body.method;
  const now = Date.now();
  if (method === "bank") {
    const bankName = typeof body.bankName === "string" ? body.bankName.replace(/\s+/g, " ").trim() : "";
    const accountNumber =
      typeof body.accountNumber === "string" ? body.accountNumber.replace(/[\s-]+/g, "") : "";
    const accountName =
      typeof body.accountName === "string" ? body.accountName.replace(/\s+/g, " ").trim() : "";
    if (bankName.length < 2 || bankName.length > 60) {
      return { ok: false, error: "Send a bank name with 2 to 60 letters." };
    }
    if (!/^\d{10}$/.test(accountNumber)) {
      return { ok: false, error: "Send a 10-digit Nigeria account number." };
    }
    if (accountName.length < 2 || accountName.length > 80) {
      return { ok: false, error: "Send the full name on the bank account." };
    }
    return {
      ok: true,
      payout: { userId, method: "bank", bankName, accountNumber, accountName, updatedAt: now },
    };
  }
  if (method === "minipay") {
    const walletAddress = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
    if (!/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
      return { ok: false, error: "MiniPay address must start with 0x and have 42 characters." };
    }
    return { ok: true, payout: { userId, method: "minipay", walletAddress, updatedAt: now } };
  }
  if (method === "usdt") {
    const walletAddress = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(walletAddress)) {
      return { ok: false, error: "USDT TRC20 address must start with T and have 34 characters." };
    }
    return { ok: true, payout: { userId, method: "usdt", walletAddress, updatedAt: now } };
  }
  return { ok: false, error: "Choose bank, MiniPay or USDT TRC20." };
}

const IMAGE_PATTERN = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

function decodeImage(dataUrl: string): Buffer | undefined {
  const match = IMAGE_PATTERN.exec(dataUrl);
  if (!match) return undefined;
  const bytes = Buffer.from(match[2] ?? "", "base64");
  if (bytes.length < 100 || bytes.length > 6 * 1024 * 1024) return undefined;
  return bytes;
}

/** Send a photo review card to the first admin and return the stored file_id. */
async function sendPhotoReview(
  deps: MiniAppDeps,
  firstAdmin: number,
  bytes: Buffer,
  html: string,
  keyboard: ReturnType<typeof userTaskReviewKeyboard>,
): Promise<string | undefined> {
  try {
    const sent = await deps.bot.api.sendPhoto(firstAdmin, new InputFile(bytes, "image.jpg"), {
      caption: html,
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
    return sent.photo.at(-1)?.file_id;
  } catch (error) {
    console.warn(
      "Could not send the uploaded image to the admin:",
      error instanceof Error ? error.message : error,
    );
    return undefined;
  }
}

async function gatePass(user: TelegramAppUser, deps: MiniAppDeps): Promise<boolean> {
  if (deps.isAdminUser(user.id)) return true;
  if (deps.channels.length === 0) return true;
  const join = await deps.checkJoin(user.id).catch(() => ({ ok: false, missing: deps.channels }));
  return join.ok;
}

export async function handleMiniApp(
  deps: MiniAppDeps,
  action: string,
  body: Record<string, unknown>,
): Promise<MiniAppResult> {
  const initData = typeof body.initData === "string" ? body.initData : "";
  const tgUser = validateInitData(initData, deps.botToken);
  if (!tgUser) return fail(401, "Open this app from inside Telegram.");

  const known = await one<Record<string, unknown>>("SELECT id FROM users WHERE id = ?", [tgUser.id]).catch(
    () => undefined,
  );
  await ensureUser(tgUser.id, tgUser.username);

  // A referral that arrives through the app carries the same id as the bot.
  const startParam = str(body.startParam, 64);
  if (!known && startParam.startsWith("ref_")) {
    const inviterId = Number(startParam.slice(4));
    if (Number.isSafeInteger(inviterId) && inviterId > 0) {
      await recordReferral(tgUser.id, inviterId).catch(() => undefined);
    }
  }

  if (action === "data") return { status: 200, json: await buildState(tgUser, deps) };

  // Every action below needs channel membership, the same as the bot buttons.
  if (!(await gatePass(tgUser, deps))) {
    return fail(403, "Join our channels first, then try again.", "gate");
  }

  if (action === "accept_rules") {
    await acceptRules(tgUser.id);
    return { status: 200, json: await buildState(tgUser, deps) };
  }

  if (action === "save_payout") {
    const parsed = parsePayout(body, tgUser.id);
    if (!parsed.ok) return fail(400, parsed.error);
    await savePayout(parsed.payout);
    return { status: 200, json: await buildState(tgUser, deps) };
  }

  if (action === "submit") {
    const taskId = Number(body.taskId);
    const note = str(body.note, 300);
    const image = typeof body.image === "string" ? body.image : "";

    const task = await getTask(taskId);
    if (!task) return fail(400, "This task is no longer open.", "closed");
    if (!(await hasAcceptedRules(tgUser.id))) {
      return fail(400, "Read and agree to the task rules first.", "rules");
    }
    const payout = await getPayout(tgUser.id);
    if (!payout) {
      return fail(400, "Add your payout details before you submit.", "payout");
    }
    const block = await taskSubmitBlock(tgUser.id, task);
    if (block) return fail(400, block.error, block.code);
    const bytes = decodeImage(image);
    if (!bytes) return fail(400, "Attach a screenshot as a JPG or PNG image.", "image");
    const admins = deps.adminIds();
    const firstAdmin = admins[0];
    if (firstAdmin === undefined) {
      return fail(500, "No admin chat is set. Try again later.");
    }

    const subId = await createSubmission({
      taskId,
      userId: tgUser.id,
      username: displayUser(tgUser),
      screenshotFileId: "",
      note: note || undefined,
    });
    const sub = await getSubmission(subId);
    if (!sub) return fail(500, "Could not save your submission.");

    // Upload the screenshot by sending the review card to the first admin.
    let fileId: string | undefined;
    try {
      const sent = await deps.bot.api.sendPhoto(firstAdmin, new InputFile(bytes, "screenshot.jpg"), {
        caption: reviewCardHtml(sub, payout, "pending"),
        parse_mode: "HTML",
        reply_markup: reviewKeyboard(sub.id, "pending"),
      });
      fileId = sent.photo.at(-1)?.file_id;
    } catch (error) {
      console.warn(
        "Could not send the mini app screenshot to the admin:",
        error instanceof Error ? error.message : error,
      );
    }
    if (!fileId) {
      await deleteSubmission(subId);
      return fail(500, "Could not send the screenshot. Try a smaller photo.");
    }
    await setSubmissionScreenshot(subId, fileId);
    const saved = await getSubmission(subId);
    if (saved) await notifyAdminsReview(deps.bot, admins, saved, [firstAdmin]);
    return { status: 200, json: await buildState(tgUser, deps) };
  }

  // -------------------------------------------------------------------------
  // User-created tasks
  // -------------------------------------------------------------------------

  if (action === "create_task") {
    const admins = deps.adminIds();
    if (admins.length === 0) return fail(500, "No admin chat is set. Try again later.");
    const image = typeof body.image === "string" ? body.image : "";
    let bytes: Buffer | undefined;
    if (image) {
      bytes = decodeImage(image);
      if (!bytes) return fail(400, "The example screenshot must be a JPG or PNG image.", "image");
    }
    const link = str(body.link, 600) || undefined;
    if (link && !/^https?:\/\/\S+$/i.test(link)) {
      return fail(400, "The link must start with http:// or https://.", "link");
    }
    const created = await createUserTask(tgUser.id, displayUser(tgUser), {
      title: str(body.title, 100),
      description: str(body.description, 400),
      instructions: str(body.instructions, 700),
      proof: str(body.proof, 400),
      link,
      slots: Number(body.slots),
      reward: Number(body.reward),
    });
    if (!created.ok) return fail(400, created.error, "task");
    let task = await getTask(created.taskId);
    if (!task) return fail(500, "Could not save your task.");
    const html = userTaskReviewHtml(task);
    const keyboard = userTaskReviewKeyboard(task.id);
    if (bytes) {
      const fileId = await sendPhotoReview(deps, admins[0]!, bytes, html, keyboard);
      if (fileId) {
        await setTaskImage(task.id, fileId);
        await sendAdminCard(deps.bot, admins, html, keyboard, fileId, [admins[0]!]);
        task = (await getTask(task.id)) ?? task;
      } else {
        await sendAdminCard(deps.bot, admins, html, keyboard);
      }
    } else {
      await sendAdminCard(deps.bot, admins, html, keyboard);
    }
    return { status: 200, json: { ...(await buildState(tgUser, deps)), notice: `Task #${task.id} sent for review.` } };
  }

  // -------------------------------------------------------------------------
  // Store
  // -------------------------------------------------------------------------

  if (action === "become_seller") {
    const result = await becomeSeller(tgUser.id, deps.isAdminUser(tgUser.id));
    if (!result.ok) return fail(400, result.error, "balance");
    return { status: 200, json: await buildState(tgUser, deps) };
  }

  if (action === "create_item") {
    if (deps.isAdminUser(tgUser.id)) await becomeSeller(tgUser.id, true);
    if (!(await isSeller(tgUser.id))) {
      return fail(400, `Pay the ₦${SELLER_FEE} lifetime seller fee before you post items.`, "seller");
    }
    const admins = deps.adminIds();
    if (admins.length === 0) return fail(500, "No admin chat is set. Try again later.");
    const image = typeof body.image === "string" ? body.image : "";
    let bytes: Buffer | undefined;
    if (image) {
      bytes = decodeImage(image);
      if (!bytes) return fail(400, "The item photo must be a JPG or PNG image.", "image");
    }
    const category = str(body.category, 60);
    const created = await createItem(tgUser.id, displayUser(tgUser), {
      title: str(body.title, 100),
      description: str(body.description, 700),
      category,
      price: Number(body.price),
      content: str(body.content, 2200),
    });
    if (!created.ok) return fail(400, created.error, "item");
    let item = await getItem(created.itemId);
    if (!item) return fail(500, "Could not save the item.");
    const html = itemReviewHtml(item);
    const keyboard = itemReviewKeyboard(item.id);
    if (bytes) {
      const fileId = await sendPhotoReview(deps, admins[0]!, bytes, html, keyboard);
      if (fileId) {
        await setItemImage(item.id, fileId);
        await sendAdminCard(deps.bot, admins, html, keyboard, fileId, [admins[0]!]);
        item = (await getItem(item.id)) ?? item;
      } else {
        await sendAdminCard(deps.bot, admins, html, keyboard);
      }
    } else {
      await sendAdminCard(deps.bot, admins, html, keyboard);
    }
    return { status: 200, json: { ...(await buildState(tgUser, deps)), notice: `Item #${item.id} sent for review.` } };
  }

  if (action === "buy_item") {
    const itemId = Number(body.itemId);
    const result = await buyItem(itemId, tgUser.id);
    if (!result.ok) return fail(400, result.error, "store");
    const item = await getItem(itemId);
    if (item && item.sellerId !== tgUser.id) {
      const net = result.purchase.sellerAmount;
      deps.bot.api
        .sendMessage(
          item.sellerId,
          `🛒 <b>New sale</b>\n\n<b>${item.title.replace(/[<>&]/g, "")}</b>\nSale price: ₦${result.purchase.price}\nAdded to your wallet (after 10% fees): <b>₦${net}</b>`,
          { parse_mode: "HTML" },
        )
        .catch(() => undefined);
    }
    return {
      status: 200,
      json: { ...(await buildState(tgUser, deps)), notice: `Purchase complete. Open My purchases to see it.` },
    };
  }

  if (action === "remove_item") {
    const itemId = Number(body.itemId);
    const item = await getItem(itemId);
    if (!item || item.sellerId !== tgUser.id) return fail(400, "Item not found.", "store");
    await setItemStatus(itemId, "removed");
    return { status: 200, json: await buildState(tgUser, deps) };
  }

  // -------------------------------------------------------------------------
  // Wallet: top-up, withdrawal, ads
  // -------------------------------------------------------------------------

  if (action === "topup") {
    const started = await startTopup(tgUser.id, Number(body.amount), deps.appUrl);
    if (!started.ok) return fail(400, started.error, "topup");
    return { status: 200, json: { ok: true, url: started.url, reference: started.reference } };
  }

  if (action === "verify_topup") {
    const reference = str(body.reference, 120);
    if (!reference) return fail(400, "Missing payment reference.");
    const verified = await verifyTopup(reference);
    if (!verified.ok) return fail(400, verified.error, "topup");
    return {
      status: 200,
      json: {
        ...(await buildState(tgUser, deps)),
        topup: { credited: verified.credited, amount: verified.amount },
      },
    };
  }

  if (action === "withdraw") {
    const currency = body.currency === "USD" ? "USD" : "NGN";
    const result = await createWithdrawal(tgUser.id, displayUser(tgUser), currency, Number(body.amount));
    if (!result.ok) return fail(400, result.error, "withdraw");
    const payout = await getPayout(tgUser.id);
    deps.bot.api
      .sendMessage(
        tgUser.id,
        `💸 <b>Withdrawal requested</b>\n\nAmount: <b>${formatReward(result.withdrawal.amount, result.withdrawal.currency)}</b>\nRequest #${result.withdrawal.id}\n\nYour request is waiting for the admin.`,
        { parse_mode: "HTML" },
      )
      .catch(() => undefined);
    void payout;
    return {
      status: 200,
      json: { ...(await buildState(tgUser, deps)), notice: `Withdrawal #${result.withdrawal.id} requested. Wait for the admin to approve it.` },
    };
  }

  if (action === "claim_ad") {
    const result = await claimAdReward(tgUser.id);
    if (!result.ok) return fail(400, result.error, "ads");
    return {
      status: 200,
      json: {
        ...(await buildState(tgUser, deps)),
        notice: `₦${result.amount} added to your wallet for watching the ad.`,
      },
    };
  }

  return fail(404, "Unknown action.");
}

// Keep the import used when the bot needs the same pending counts.
export async function appCounts(): Promise<{ pendingItems: number }> {
  return { pendingItems: await countPendingItems() };
}

// Keep the type used for the task photo helper.
export type { Task, StoreItem };
