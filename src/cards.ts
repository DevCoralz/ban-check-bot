// Cards for user-created tasks, the digital store, withdrawal requests and
// payout settings. Task, Gmail and review cards live in menu.ts.
import { InlineKeyboard } from "grammy";
import { box, escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";
import { formatReward, payoutLabel, type Payout, type Task } from "./tasks.js";
import { STORE_CATEGORIES, type StoreItem } from "./store.js";
import type { Withdrawal } from "./wallet.js";
import type { ButtonStyle } from "./menu.js";

function button(keyboard: InlineKeyboard, text: string, data: string, style: ButtonStyle): InlineKeyboard {
  const value = { text, callback_data: data, style };
  keyboard.add(value as unknown as Parameters<InlineKeyboard["add"]>[0]);
  return keyboard;
}

function short(text: string, limit = 60): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

function when(ms: number): string {
  if (!ms) return "?";
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

// ---------------------------------------------------------------------------
// User-created tasks
// ---------------------------------------------------------------------------

export function userTaskReviewHtml(task: Task): string {
  const inner = [
    `#${task.id} <b>${escapeHtml(short(task.title, 60))}</b>`,
    `<b>${t("From")}</b>: ${escapeHtml(task.creatorUsername ?? String(task.creatorId))} (<code>${task.creatorId}</code>)`,
    "",
    `<b>${t("Description")}</b>`,
    escapeHtml(task.description || "-"),
    "",
    `<b>${t("Instructions")}</b>`,
    escapeHtml(task.instructions),
    "",
    `<b>${t("Required proof")}</b>`,
    escapeHtml(task.proof || "-"),
    "",
    `<b>${t("Slots")}</b>: ${task.slotsTotal}`,
    `<b>${t("Reward each")}</b>: ${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))}`,
    `<b>${t("Reward pool")}</b>: ${escapeHtml(formatReward(task.rewardAmount * task.slotsTotal, "NGN"))}`,
    `<b>${t("Platform fee (10%)")}</b>: ${escapeHtml(formatReward(task.feeAmount, "NGN"))}`,
    `<b>${t("Photo")}</b>: ${task.imageFileId ? `✅ ${t("attached")}` : `✖ ${t("none")}`}`,
    `<b>${t("Link")}</b>: ${task.link ? escapeHtml(short(task.link, 80)) : `✖ ${t("none")}`}`,
    "",
    `⏳ ${t("Waiting for your decision. The creator paid the full amount, including the fee.")}`,
  ].join("\n");
  return [`🛠 <b>${t("User task review")}</b>`, "", quote(box(inner))].join("\n");
}

export function userTaskReviewKeyboard(taskId: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("Approve task")}`, `utask:ok:${taskId}`, "success");
  button(keyboard, `❌ ${t("Reject")}`, `utask:no:${taskId}`, "danger");
  return keyboard;
}

export function adminPendingUserTasksHtml(tasks: Task[]): string {
  const lines = tasks.map((task, index) => {
    const total = formatReward(task.rewardAmount * task.slotsTotal + task.feeAmount, "NGN");
    return `${index + 1}. #${task.id} <b>${escapeHtml(short(task.title, 40))}</b>\n   ${escapeHtml(short(task.creatorUsername ?? String(task.creatorId), 30))} · ${task.slotsTotal} ${t("slots")} · ${escapeHtml(total)}`;
  });
  if (lines.length === 0) lines.push(t("No user task is waiting for review."));
  const inner = [
    `<b>${t("User tasks waiting for review")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("Tap a task to open it. Approve to publish it, or reject to return the money to the creator.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminPendingUserTasksKeyboard(tasks: Task[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  tasks.forEach((task) => {
    button(keyboard, `#${task.id} ${short(task.title, 30)}`.slice(0, 64), `adm:utview:${task.id}`, "primary").row();
  });
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function userTaskPendingCreatorHtml(task: Task): string {
  const inner = [
    `<b>${escapeHtml(short(task.title, 60))}</b>`,
    `<code>#${task.id}</code>`,
    "",
    `⏳ ${t("Your task is waiting for the admin to review it.")}`,
    `${t("Slots")}: ${task.slotsTotal} · ${t("Reward each")}: ${escapeHtml(formatReward(task.rewardAmount, "NGN"))}`,
    "",
    `<i>${t("When it is approved, other users can do it and earn. If it is rejected, all your money goes back to your wallet.")}</i>`,
  ].join("\n");
  return [`📝 <b>${t("Task sent for review")}</b>`, "", quote(box(inner))].join("\n");
}

export function userTaskApprovedCreatorHtml(task: Task): string {
  const inner = [
    `<b>${escapeHtml(short(task.title, 60))}</b>`,
    `<code>#${task.id}</code>`,
    "",
    `✅ ${t("Your task is now open. Users can see it in Tasks and start doing it.")}`,
    `${t("Slots")}: ${task.slotsTotal} · ${t("Reward each")}: ${escapeHtml(formatReward(task.rewardAmount, "NGN"))}`,
    "",
    `<i>${t("Each accepted submission pays the worker from your reward pool. Unused slots come back to you if the admin ends the task.")}</i>`,
  ].join("\n");
  return [`🎉 <b>${t("Task approved")}</b>`, "", quote(box(inner))].join("\n");
}

export function userTaskRejectedCreatorHtml(task: Task): string {
  const quoteTotal = task.rewardAmount * task.slotsTotal + task.feeAmount;
  const inner = [
    `<b>${escapeHtml(short(task.title, 60))}</b>`,
    `<code>#${task.id}</code>`,
    "",
    `❌ ${t("The admin rejected your task.")}`,
    task.reviewNote ? `<b>${t("Reason")}</b>: ${escapeHtml(short(task.reviewNote, 200))}` : "",
    `💰 ${t("Returned to your wallet")}: <b>${escapeHtml(formatReward(quoteTotal, "NGN"))}</b>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`❌ <b>${t("Task rejected")}</b>`, "", quote(box(inner))].join("\n");
}

export function userTaskEndedCreatorHtml(task: Task, refund: number): string {
  const inner = [
    `<b>${escapeHtml(short(task.title, 60))}</b>`,
    `<code>#${task.id}</code>`,
    "",
    `⏸ ${t("The admin ended this task. It is no longer open to users.")}`,
    `${t("Completed")}: ${task.slotsFilled} / ${task.slotsTotal}`,
    refund > 0
      ? `💰 ${t("Unused slots returned to your wallet")}: <b>${escapeHtml(formatReward(refund, "NGN"))}</b>`
      : "",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`⏸ <b>${t("Task ended")}</b>`, "", quote(box(inner))].join("\n");
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export function itemReviewHtml(item: StoreItem): string {
  const inner = [
    `#${item.id} <b>${escapeHtml(short(item.title, 60))}</b>`,
    `<b>${t("Seller")}</b>: ${escapeHtml(item.sellerUsername ?? String(item.sellerId))} (<code>${item.sellerId}</code>)`,
    `<b>${t("Category")}</b>: ${escapeHtml(item.category)}`,
    `<b>${t("Price")}</b>: <b>${escapeHtml(formatReward(item.price, "NGN"))}</b>`,
    "",
    `<b>${t("Description")}</b>`,
    escapeHtml(item.description),
    "",
    `<b>${t("What the buyer gets")}</b>`,
    `<pre>${escapeHtml(short(item.content, 400))}</pre>`,
    "",
    `⏳ ${t("Digital item waiting for review. The seller gets 90%. Platform takes 5% commission and 5% transaction fee.")}`,
  ].join("\n");
  return [`🛒 <b>${t("Store item review")}</b>`, "", quote(box(inner))].join("\n");
}

export function itemReviewKeyboard(itemId: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("Approve item")}`, `item:ok:${itemId}`, "success");
  button(keyboard, `❌ ${t("Reject")}`, `item:no:${itemId}`, "danger");
  return keyboard;
}

export function adminPendingItemsHtml(items: StoreItem[]): string {
  const lines = items.map(
    (item, index) =>
      `${index + 1}. #${item.id} <b>${escapeHtml(short(item.title, 40))}</b>\n   ${escapeHtml(short(item.sellerUsername ?? String(item.sellerId), 30))} · ${escapeHtml(item.category)} · ${escapeHtml(formatReward(item.price, "NGN"))}`,
  );
  if (lines.length === 0) lines.push(t("No store item is waiting for review."));
  const inner = [
    `<b>${t("Store items waiting for review")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("Only digital items are allowed. Reject physical goods or anything that breaks the rules.")}</i>`,
  ].join("\n");
  return [`🛒 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminPendingItemsKeyboard(items: StoreItem[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  items.forEach((item) => {
    button(keyboard, `#${item.id} ${short(item.title, 30)}`.slice(0, 64), `adm:itemview:${item.id}`, "primary").row();
  });
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function itemApprovedSellerHtml(item: StoreItem): string {
  const inner = [
    `<b>${escapeHtml(short(item.title, 60))}</b>`,
    `<code>#${item.id}</code>`,
    "",
    `✅ ${t("Your item is now on sale in the store.")}`,
    `<b>${t("Price")}</b>: ${escapeHtml(formatReward(item.price, "NGN"))}`,
    `<i>${t("You get 90% of each sale. The platform takes 5% commission and 5% transaction fee.")}</i>`,
  ].join("\n");
  return [`🛒 <b>${t("Item approved")}</b>`, "", quote(box(inner))].join("\n");
}

export function itemRejectedSellerHtml(item: StoreItem): string {
  const inner = [
    `<b>${escapeHtml(short(item.title, 60))}</b>`,
    `<code>#${item.id}</code>`,
    "",
    `❌ ${t("The admin rejected your store item.")}`,
    item.reviewNote ? `<b>${t("Reason")}</b>: ${escapeHtml(short(item.reviewNote, 200))}` : "",
    "",
    `<i>${t("You can post it again after you fix the problem.")}</i>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`❌ <b>${t("Item rejected")}</b>`, "", quote(box(inner))].join("\n");
}

export function saleNoticeHtml(itemTitle: string, gross: number, net: number): string {
  const inner = [
    `<b>${escapeHtml(short(itemTitle, 60))}</b>`,
    "",
    `🎉 ${t("You made a sale in the store.")}`,
    `<b>${t("Sale price")}</b>: ${escapeHtml(formatReward(gross, "NGN"))}`,
    `<b>${t("Added to your wallet (after 10% fees)")}</b>: <b>${escapeHtml(formatReward(net, "NGN"))}</b>`,
  ].join("\n");
  return [`🛒 <b>${t("New sale")}</b>`, "", quote(box(inner))].join("\n");
}

export function storeCategoriesList(): string {
  return STORE_CATEGORIES.map((category, index) => `${index + 1}. ${t(category)}`).join("\n");
}

// ---------------------------------------------------------------------------
// Withdrawal requests
// ---------------------------------------------------------------------------

export function adminPendingWithdrawalsHtml(rows: Withdrawal[]): string {
  const lines = rows.map(
    (w, index) =>
      `${index + 1}. #${w.id} <b>${escapeHtml(short(w.username ?? String(w.userId), 30))}</b> · ${escapeHtml(formatReward(w.amount, w.currency))} (≈ ₦${w.nairaValue})`,
  );
  if (lines.length === 0) lines.push(t("No withdrawal request is waiting."));
  const inner = [
    `<b>${t("Withdrawal requests")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("Tap a request to see the payout details. Mark it paid after you send the money.")}</i>`,
  ].join("\n");
  return [`💸 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminPendingWithdrawalsKeyboard(rows: Withdrawal[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  rows.forEach((w) => {
    button(
      keyboard,
      `#${w.id} ${w.username ?? w.userId} ${formatReward(w.amount, w.currency)}`.slice(0, 64),
      `adm:wdview:${w.id}`,
      "primary",
    ).row();
  });
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function withdrawalReviewHtml(w: Withdrawal, payout: Payout | undefined): string {
  const inner = [
    `#${w.id} <b>${escapeHtml(short(w.username ?? String(w.userId), 40))}</b>`,
    `<b>${t("User ID")}</b>: <code>${w.userId}</code>`,
    `<b>${t("Amount")}</b>: <b>${escapeHtml(formatReward(w.amount, w.currency))}</b>`,
    `<b>${t("Requested")}</b>: ${when(w.createdAt)}`,
    "",
    `<b>${t("Payout details")}</b>`,
    payout ? escapeHtml(short(payoutLabel(payout), 140)) : t("No payout details."),
    "",
    `⏳ ${t("Waiting for your decision. Send the money first, then tap Mark paid.")}`,
  ].join("\n");
  return [`💸 <b>${t("Withdrawal review")}</b>`, "", quote(box(inner))].join("\n");
}

export function withdrawalReviewKeyboard(id: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("Mark paid")}`, `wd:ok:${id}`, "success");
  button(keyboard, `❌ ${t("Reject")}`, `wd:no:${id}`, "danger");
  return keyboard;
}

export function withdrawalRequestedUserHtml(w: Withdrawal): string {
  const inner = [
    `<b>${escapeHtml(formatReward(w.amount, w.currency))}</b>`,
    `<code>#${w.id}</code>`,
    "",
    `⏳ ${t("Your withdrawal request is waiting for the admin.")}`,
    `<i>${t("The money is held from your balance now. If the admin rejects it, the money goes back to your wallet.")}</i>`,
  ].join("\n");
  return [`💸 <b>${t("Withdrawal requested")}</b>`, "", quote(box(inner))].join("\n");
}

export function withdrawalPaidUserHtml(w: Withdrawal, payout: Payout | undefined): string {
  const inner = [
    `<b>${escapeHtml(formatReward(w.amount, w.currency))}</b>`,
    `<code>#${w.id}</code>`,
    "",
    `✅ ${t("The admin marked your withdrawal as paid.")}`,
    `<b>${t("Sent to")}</b>: ${payout ? escapeHtml(short(payoutLabel(payout), 140)) : t("your payout details")}`,
  ].join("\n");
  return [`🎉 <b>${t("Withdrawal paid")}</b>`, "", quote(box(inner))].join("\n");
}

export function withdrawalRejectedUserHtml(w: Withdrawal): string {
  const inner = [
    `<b>${escapeHtml(formatReward(w.amount, w.currency))}</b>`,
    `<code>#${w.id}</code>`,
    "",
    `❌ ${t("The admin rejected your withdrawal request.")}`,
    w.adminNote ? `<b>${t("Reason")}</b>: ${escapeHtml(short(w.adminNote, 200))}` : "",
    `💰 ${t("The money is back in your wallet.")}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`❌ <b>${t("Withdrawal rejected")}</b>`, "", quote(box(inner))].join("\n");
}

// ---------------------------------------------------------------------------
// Payout settings
// ---------------------------------------------------------------------------

export function adminSettingsHtml(min: number, max: number): string {
  const inner = [
    `<b>${t("Payout settings")}</b>`,
    "",
    `<b>${t("Minimum withdrawal")}</b>: <b>${escapeHtml(formatReward(min, "NGN"))}</b>`,
    `<b>${t("Maximum withdrawal")}</b>: <b>${escapeHtml(formatReward(max, "NGN"))}</b>`,
    `<b>${t("Payout days")}</b>: ${t("Friday and Monday")}`,
    "",
    `<i>${t("Users can request a withdrawal on Friday and Monday only, inside these limits. USD withdrawals are compared by naira value.")}</i>`,
  ].join("\n");
  return [`⚙️ <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminSettingsKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `📉 ${t("Set minimum")}`, "adm:set:min", "primary");
  button(keyboard, `📈 ${t("Set maximum")}`, "adm:set:max", "success").row();
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function adminSettingPromptHtml(kind: "min" | "max", current: number): string {
  const inner = [
    `<b>${t(kind === "min" ? "Set minimum withdrawal" : "Set maximum withdrawal")}</b>`,
    "",
    `<b>${t("Now")}</b>: ${escapeHtml(formatReward(current, "NGN"))}`,
    t(kind === "min" ? "Send the new minimum amount in NGN." : "Send the new maximum amount in NGN."),
    `<code>? ${kind === "min" ? "1000" : "50000"}</code>`,
    "",
    `<i>${t("Send /cancel to stop.")}</i>`,
  ].join("\n");
  return [`⚙️ <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}
