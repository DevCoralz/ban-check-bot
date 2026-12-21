// Telegram Mini App backend. Validates the Telegram WebApp initData and serves
// the app state and actions: rules agreement, payout details and task
// submissions with a screenshot.
import { createHmac, timingSafeEqual } from "node:crypto";
import { InputFile, type Bot } from "grammy";
import { ensureUser } from "./billing.js";
import { reviewCardHtml, reviewKeyboard } from "./menu.js";
import { notifyAdminsReview } from "./review.js";
import {
  acceptRules,
  createSubmission,
  deleteSubmission,
  formatReward,
  getPayout,
  getSubmission,
  getTask,
  hasAcceptedRules,
  latestSubmissionFor,
  listActiveTasks,
  payoutLabel,
  referralCount,
  savePayout,
  setSubmissionScreenshot,
  walletFor,
  TASK_RULES,
  type Payout,
} from "./tasks.js";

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
  /** Data URL of a task photo, so the app can show it. */
  taskImage: (fileId: string) => Promise<string | undefined>;
  botUsername?: () => string | undefined;
}

export interface MiniAppResult {
  status: number;
  json: Record<string, unknown>;
}

function fail(status: number, error: string, code?: string): MiniAppResult {
  return { status, json: code ? { ok: false, error, code } : { ok: false, error } };
}

async function buildState(user: TelegramAppUser, deps: MiniAppDeps): Promise<Record<string, unknown>> {
  const id = user.id;
  const payout = await getPayout(id);
  const rulesAccepted = await hasAcceptedRules(id);

  const tasks = [];
  for (const task of await listActiveTasks()) {
    const last = await latestSubmissionFor(id, task.id);
    tasks.push({
      id: task.id,
      title: task.title,
      instructions: task.instructions,
      link: task.link ?? null,
      rewardLabel: formatReward(task.rewardAmount, task.rewardCurrency),
      rewardCurrency: task.rewardCurrency,
      image: task.imageFileId ? (await deps.taskImage(task.imageFileId)) ?? null : null,
      status: last?.status ?? "none",
      reviewNote: last?.status === "rejected" ? last.reviewNote ?? null : null,
    });
  }

  const wallet = await walletFor(id);
  const referrals = await referralCount(id);
  const username = deps.botUsername?.();

  return {
    ok: true,
    user: {
      id,
      name: [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "User",
      username: user.username ?? null,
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
    tasks,
    wallet,
    referrals,
    referralLink: username ? `https://t.me/${username}?start=ref_${id}` : null,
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

export async function handleMiniApp(
  deps: MiniAppDeps,
  action: string,
  body: Record<string, unknown>,
): Promise<MiniAppResult> {
  const initData = typeof body.initData === "string" ? body.initData : "";
  const tgUser = validateInitData(initData, deps.botToken);
  if (!tgUser) return fail(401, "Open this app from inside Telegram.");

  await ensureUser(tgUser.id, tgUser.username);

  if (action === "data") return { status: 200, json: await buildState(tgUser, deps) };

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
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
    const image = typeof body.image === "string" ? body.image : "";

    const task = await getTask(taskId);
    if (!task || !task.active) return fail(400, "This task is no longer open.", "closed");
    if (!(await hasAcceptedRules(tgUser.id))) {
      return fail(400, "Read and agree to the task rules first.", "rules");
    }
    const payout = await getPayout(tgUser.id);
    if (!payout) {
      return fail(400, "Add your payout details before you submit.", "payout");
    }
    const last = await latestSubmissionFor(tgUser.id, taskId);
    if (last?.status === "pending") {
      return fail(400, "Your submission for this task is already under review.", "pending");
    }
    if (last?.status === "approved") {
      return fail(400, "The admin already accepted this task.", "approved");
    }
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
      username: tgUser.username ? `@${tgUser.username}` : tgUser.first_name ?? "User",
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

  return fail(404, "Unknown action.");
}
