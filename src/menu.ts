// Bot cards and keyboards: main menu, Gmail generator, tasks, payouts and
// admin review, in one consistent card style. Inline buttons use the only
// three colours Telegram accepts: "primary" (blue), "success" (green) and
// "danger" (red).
import { InlineKeyboard } from "grammy";
import type { InboxMessage } from "./emailnator.js";
import type { MailAccount, MailPrefs } from "./tempMailStore.js";
import type { Payout, RewardCurrency, SubmissionStatus, SubmissionView, Task } from "./tasks.js";
import { formatReward, payoutLabel, TASK_RULES } from "./tasks.js";
import { box, escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";

export type ButtonStyle = "primary" | "success" | "danger";

function button(
  keyboard: InlineKeyboard,
  text: string,
  data: string,
  style: ButtonStyle,
): InlineKeyboard {
  // grammY's button type does not know `style` yet; Telegram accepts it.
  const value = { text, callback_data: data, style };
  keyboard.add(value as unknown as Parameters<InlineKeyboard["add"]>[0]);
  return keyboard;
}

function short(text: string, limit = 60): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

function subRewardLabel(sub: SubmissionView): string {
  return formatReward(sub.taskRewardAmount, sub.taskRewardCurrency);
}

// ---------------------------------------------------------------------------
// Main menu
// ---------------------------------------------------------------------------

export function menuKeyboard(appUrl?: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `📬 ${t("Gmail generator")}`, "menu:mail", "success").row();
  button(keyboard, `🎯 ${t("Tasks")}`, "menu:tasks", "success");
  button(keyboard, `💵 ${t("Payout")}`, "task:payout", "primary").row();
  if (appUrl) keyboard.webApp(`📱 ${t("Open App")}`, appUrl).row();
  return keyboard;
}

export function menuHtml(): string {
  const inner = [
    `<b>${t("Task & Gmail Bot")}</b>`,
    "",
    `📬 <b>${t("Gmail generator")}</b>`,
    t("Get a free Gmail address and read its inbox for 24 hours."),
    "",
    `🎯 <b>${t("Tasks")}</b>`,
    t("Do a task, send a screenshot, and get paid when the admin accepts it."),
    "",
    `💵 <b>${t("Payout")}</b>`,
    t("Nigeria bank account, MiniPay or USDT (TRC20)."),
    "",
    `📱 <b>${t("Mini App")}</b>`,
    t("Home, Tasks, Refer and Wallet in one place."),
    "",
    `<i>${t("Join our channel to use the bot. All tools are free.")}</i>`,
  ].join("\n");

  return [`✨ <b>${t("Task & Gmail Bot")}</b>`, "", quote(box(inner))].join("\n");
}

// ---------------------------------------------------------------------------
// Gmail generator
// ---------------------------------------------------------------------------

function leftText(account: MailAccount, minutesLeft: number): string {
  const hours = Math.floor(minutesLeft / 60);
  const minutes = minutesLeft % 60;
  if (hours <= 0) return `${minutes} ${t("min")}`;
  return `${hours} ${t("h")} ${minutes} ${t("min")}`;
}

function optionList(prefs: MailPrefs): string {
  const list = [
    prefs.plus ? "+ɢᴍᴀɪʟ" : "",
    prefs.dot ? ".ɢᴍᴀɪʟ" : "",
    prefs.googlemail ? "ɢᴏᴏɢʟᴇᴍᴀɪʟ.ᴄᴏᴍ" : "",
    prefs.custom ? t("custom domain") : "",
  ].filter((value) => value.length > 0);
  return list.length > 0 ? list.join(" · ") : t("plain gmail.com");
}

export function mailPanelHtml(
  prefs: MailPrefs,
  account: MailAccount | undefined,
  minutesLeft: number,
): string {
  const inner = account
    ? [
        `<b>${t("Your address")}</b>`,
        `<code>${escapeHtml(account.display)}</code>`,
        `<i>${t("Tap the address to copy it.")}</i>`,
        "",
        `⏳ <b>${t("Time left")}</b>`,
        leftText(account, minutesLeft),
        "",
        `<b>${t("Options")}</b>`,
        optionList(prefs),
        "",
        `<i>${t("You can read the inbox of this address only. A new address replaces it, and the old inbox is gone.")}</i>`,
      ].join("\n")
    : [
        `<b>${t("No address yet")}</b>`,
        "",
        t("Tap the button below to get your free address."),
        "",
        `<b>${t("Options")}</b>`,
        optionList(prefs),
        "",
        `<i>${t("Every address lasts 24 hours. The inbox belongs to one address at a time.")}</i>`,
      ].join("\n");

  return [`📬 <b>${t("Free Gmail")}</b>`, "", quote(box(inner))].join("\n");
}

export function mailKeyboard(prefs: MailPrefs, hasMail: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `➕ ${t("New address")}`, "mail:new", "primary").row();
  if (hasMail) {
    button(keyboard, `📥 ${t("Inbox")}`, "mail:inbox", "success").row();
  }
  const mark = (on: boolean): string => (on ? "✅" : "▫️");
  button(keyboard, `${mark(prefs.plus)} +ɢᴍᴀɪʟ`, "mail:opt:plus", prefs.plus ? "success" : "danger");
  button(keyboard, `${mark(prefs.dot)} .ɢᴍᴀɪʟ`, "mail:opt:dot", prefs.dot ? "success" : "danger").row();
  button(
    keyboard,
    `${mark(prefs.googlemail)} ɢᴏᴏɢʟᴇᴍᴀɪʟ`,
    "mail:opt:googlemail",
    prefs.googlemail ? "success" : "danger",
  );
  button(
    keyboard,
    `${mark(prefs.custom)} ${t("domain")}`,
    "mail:opt:custom",
    prefs.custom ? "success" : "danger",
  ).row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function inboxHtml(account: MailAccount, messages: InboxMessage[]): string {
  if (messages.length === 0) {
    const inner = [
      `<code>${escapeHtml(account.display)}</code>`,
      `<i>${t("Tap the address to copy it.")}</i>`,
      "",
      t("The inbox is empty."),
      "",
      `<i>${t("Tap the inbox button again to refresh.")}</i>`,
    ].join("\n");
    return [`📥 <b>${t("Inbox")}</b>`, "", quote(box(inner))].join("\n");
  }

  const lines = messages.slice(0, 10).map((message, index) => {
    const subject = message.subject.trim() || t("no subject");
    const sender = message.from.trim() || t("unknown sender");
    const when = message.time.trim() ? ` · ${message.time.trim()}` : "";
    return `${index + 1}. <b>${escapeHtml(subject)}</b>\n   ${escapeHtml(sender)}${escapeHtml(when)}`;
  });

  const inner = [
    `<code>${escapeHtml(account.display)}</code>`,
    `<i>${t("Tap the address to copy it.")}</i>`,
    "",
    ...lines,
  ].join("\n");
  return [
    `📥 <b>${t("Inbox")}</b> (${messages.length})`,
    "",
    quote(box(inner)),
    "",
    `<i>${t("Tap a message below to read it.")}</i>`,
  ].join("\n");
}

export function inboxKeyboard(messages: InboxMessage[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  messages.slice(0, 10).forEach((message, index) => {
    const label = `📩 ${index + 1}. ${message.subject.trim() || t("no subject")}`.slice(0, 64);
    button(keyboard, label, `mail:read:${index}`, "primary").row();
  });
  button(keyboard, `🔄 ${t("Refresh")}`, "mail:inbox", "success");
  button(keyboard, `⬅️ ${t("Back")}`, "menu:mail", "danger");
  return keyboard;
}

/** Back to the inbox and the menu from a single opened message. */
export function readKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Inbox")}`, "mail:inbox", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Task rules, list and cards
// ---------------------------------------------------------------------------

function taskStatusText(status: SubmissionStatus): string {
  if (status === "pending") return `⏳ ${t("Under review")}`;
  if (status === "approved") return `✅ ${t("Accepted")}`;
  return `❌ ${t("Rejected")}`;
}

export function taskRulesHtml(): string {
  const lines = TASK_RULES.map((rule, index) => `${index + 1}. ${t(rule)}`);
  const inner = [
    `<b>${t("Task rules")}</b>`,
    "",
    t("Read these rules before you start. You must agree to them."),
    "",
    ...lines,
    "",
    `<i>${t("Tap I agree only if you will follow all the rules.")}</i>`,
  ].join("\n");
  return [`🎯 <b>${t("Tasks")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskRulesKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("I agree")}`, "task:agree", "success").row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function taskBackKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🎯 ${t("All tasks")}`, "task:list", "success").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function tasksListHtml(tasks: Task[], payout?: Payout): string {
  const shown = tasks.slice(0, 12);
  const lines: string[] = [];
  if (shown.length === 0) {
    lines.push(t("No task is open right now. Come back later."));
  } else {
    shown.forEach((task, index) => {
      lines.push(`${index + 1}. <b>${escapeHtml(short(task.title, 50))}</b>`);
      lines.push(
        `   ${t("Reward")}: <b>${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))}</b> · ${task.slotsFilled}/${task.slotsTotal} ${t("slots")}`,
      );
    });
    if (tasks.length > shown.length) {
      lines.push(t("And more in the Mini App."));
    }
  }
  const inner = [
    `<b>${t("Open tasks")}</b>`,
    "",
    ...lines,
    "",
    `<b>${t("Payout")}</b>: ${payout ? escapeHtml(short(payoutLabel(payout), 90)) : t("not set yet")}`,
    "",
    `<i>${t("Tap a task to read the instructions and do it.")}</i>`,
  ].join("\n");
  return [`🎯 <b>${t("Tasks")}</b>`, "", quote(box(inner))].join("\n");
}

export function tasksListKeyboard(tasks: Task[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const colors: ButtonStyle[] = ["primary", "success", "danger"];
  tasks.slice(0, 12).forEach((task, index) => {
    button(
      keyboard,
      `🎯 ${short(task.title, 40)}`.slice(0, 64),
      `task:open:${task.id}`,
      colors[index % 3]!,
    ).row();
  });
  button(keyboard, `💵 ${t("Payout details")}`, "task:payout", "success");
  button(keyboard, `📄 ${t("My submissions")}`, "task:mine", "primary").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function taskCardHtml(task: Task, status?: SubmissionStatus): string {
  const statusLine =
    status === "pending"
      ? `⏳ ${t("Your submission is under review.")}`
      : status === "approved"
        ? `✅ ${t("You completed this task.")}`
        : status === "rejected"
          ? `❌ ${t("Your last submission was rejected. You can try again.")}`
          : "";
  const inner = [
    `<b>${escapeHtml(task.title)}</b>`,
    task.description ? escapeHtml(task.description) : "",
    "",
    `${t("Reward")}: <b>${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))}</b>`,
    `${t("Slots")}: <b>${task.slotsFilled}/${task.slotsTotal}</b>`,
    statusLine,
    "",
    `<b>${t("Instructions")}</b>`,
    escapeHtml(task.instructions),
    task.proof ? `\n<b>${t("Required proof")}</b>\n${escapeHtml(task.proof)}` : "",
    "",
    `<i>${t("Do the task, take a screenshot, then tap Submit.")}</i>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`🎯 <b>${t("Task")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskCardKeyboard(task: Task): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (task.link && /^https?:\/\//i.test(task.link)) {
    keyboard.url(`🔗 ${t("DO TASK")}`, task.link).row();
  }
  button(keyboard, `📸 ${t("Submit / Mark as done")}`, `task:submit:${task.id}`, "success").row();
  button(keyboard, `🎯 ${t("All tasks")}`, "task:list", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function taskSubmitPromptHtml(task: Task): string {
  const inner = [
    `<b>${escapeHtml(task.title)}</b>`,
    "",
    `${t("Reward")}: <b>${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))}</b>`,
    "",
    `<b>${t("Send your screenshot")}</b>`,
    t("Send a clear screenshot of the finished task as a photo or an image file."),
    t("Add a short note in the caption if you want."),
    "",
    `<i>${t("The screenshot goes to the admin for review. You will get a message when it is accepted or rejected.")}</i>`,
    `<i>${t("A fake screenshot is cheating. Your submission will be rejected.")}</i>`,
  ].join("\n");
  return [`📸 <b>${t("Submit task")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskSubmitKeyboard(taskId: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⬅️ ${t("Task")}`, `task:open:${taskId}`, "primary").row();
  button(keyboard, `🎯 ${t("All tasks")}`, "task:list", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function taskSubmittedHtml(task: Task): string {
  const inner = [
    `<b>${escapeHtml(task.title)}</b>`,
    "",
    `✅ ${t("Screenshot sent for review.")}`,
    `${t("Reward")}: <b>${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))}</b>`,
    "",
    `<i>${t("The admin will accept or reject it. You will get a message with the result.")}</i>`,
  ].join("\n");
  return [`📨 <b>${t("Submission sent")}</b>`, "", quote(box(inner))].join("\n");
}

export function mySubmissionsHtml(rows: SubmissionView[]): string {
  const lines = rows.slice(0, 10).map((row, index) => {
    const reason =
      row.status === "rejected" && row.reviewNote
        ? `\n   <i>${escapeHtml(short(row.reviewNote, 90))}</i>`
        : "";
    return `${index + 1}. <b>${escapeHtml(short(row.taskTitle, 45))}</b>\n   ${taskStatusText(row.status)} · ${escapeHtml(subRewardLabel(row))}${reason}`;
  });
  if (lines.length === 0) lines.push(t("You have not submitted a task yet."));
  const inner = [
    `<b>${t("My submissions")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("The admin reviews each screenshot. Payment comes after acceptance.")}</i>`,
  ].join("\n");
  return [`📄 <b>${t("Tasks")}</b>`, "", quote(box(inner))].join("\n");
}

export function mySubmissionsKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🎯 ${t("All tasks")}`, "task:list", "success").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Payout details
// ---------------------------------------------------------------------------

export function payoutHtml(payout?: Payout): string {
  const current = payout
    ? [`<b>${t("Your payout details")}</b>`, escapeHtml(payoutLabel(payout))]
    : [`<b>${t("No payout details yet")}</b>`, t("Add them before you submit a task.")];
  const inner = [
    `<b>${t("How you get paid")}</b>`,
    "",
    `🏦 <b>${t("Nigeria bank account")}</b>`,
    t("Bank name, 10-digit account number and account name."),
    "",
    `💵 <b>${t("MiniPay (USD)")}</b>`,
    t("Your MiniPay wallet address."),
    "",
    `🪙 <b>${t("USDT (TRC20)")}</b>`,
    t("Your Tether USDT wallet address on the TRC20 network."),
    "",
    ...current,
    "",
    `<i>${t("Choose one method below. You can change it later.")}</i>`,
  ].join("\n");
  return [`💵 <b>${t("Payout")}</b>`, "", quote(box(inner))].join("\n");
}

export function payoutKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🏦 ${t("Nigeria bank")}`, "task:payout:bank", "success").row();
  button(keyboard, `💵 ${t("MiniPay (USD)")}`, "task:payout:minipay", "primary").row();
  button(keyboard, `🪙 ${t("USDT TRC20")}`, "task:payout:usdt", "danger").row();
  button(keyboard, `🎯 ${t("Tasks")}`, "task:list", "primary").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "success");
  return keyboard;
}

export function payoutSavedHtml(payout: Payout): string {
  const inner = [
    `<b>${t("Payout details saved")}</b>`,
    "",
    escapeHtml(payoutLabel(payout)),
    "",
    `<i>${t("You can change these details at any time before you submit a task.")}</i>`,
  ].join("\n");
  return [`💵 <b>${t("Payout")}</b>`, "", quote(box(inner))].join("\n");
}

export function payoutSavedKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🎯 ${t("Tasks")}`, "task:list", "success").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export type PayoutPrompt = "bankName" | "accountNumber" | "accountName" | "minipay" | "usdt";

export function payoutPromptHtml(kind: PayoutPrompt): string {
  const lines: Record<PayoutPrompt, string[]> = {
    bankName: [
      `<b>${t("Nigeria bank")}</b>`,
      "",
      t("Send the name of your bank."),
      `<code>? Opay, Palmpay, GTBank, Kuda</code>`,
    ],
    accountNumber: [
      `<b>${t("Nigeria bank")}</b>`,
      "",
      t("Send your 10-digit account number."),
      `<code>? 0123456789</code>`,
    ],
    accountName: [
      `<b>${t("Nigeria bank")}</b>`,
      "",
      t("Send the full name on the bank account."),
      `<code>? Ada Obi</code>`,
    ],
    minipay: [
      `<b>${t("MiniPay (USD)")}</b>`,
      "",
      t("Send your MiniPay wallet address."),
      `<code>? 0x1234...abcd</code>`,
    ],
    usdt: [
      `<b>${t("USDT TRC20")}</b>`,
      "",
      t("Send your Tether USDT wallet address on the TRC20 network."),
      `<code>? T...</code>`,
    ],
  };
  const inner = [...lines[kind], "", `<i>${t("Tap Cancel or send /cancel to stop.")}</i>`].join("\n");
  return [`💵 <b>${t("Payout")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskCancelKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✖ ${t("Cancel")}`, "task:cancel", "danger").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

// ---------------------------------------------------------------------------
// User result messages
// ---------------------------------------------------------------------------

export function taskAcceptedUserHtml(taskTitle: string, rewardLabel: string, payout: string): string {
  const inner = [
    `<b>${escapeHtml(taskTitle)}</b>`,
    "",
    `✅ ${t("The admin accepted your task.")}`,
    `${t("Reward")}: <b>${escapeHtml(rewardLabel)}</b>`,
    `${t("Added to your wallet balance.")}`,
    "",
    `<b>${t("Payout details")}</b>`,
    escapeHtml(short(payout || t("not set"), 140)),
    "",
    `<i>${t("Withdraw from the Mini App on Friday or Monday, inside the payout limits.")}</i>`,
  ].join("\n");
  return [`🎉 <b>${t("Task accepted")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskRejectedUserHtml(taskTitle: string, reason?: string): string {
  const inner = [
    `<b>${escapeHtml(taskTitle)}</b>`,
    "",
    `❌ ${t("The admin rejected your submission.")}`,
    reason ? `<b>${t("Reason")}</b>: ${escapeHtml(short(reason, 250))}` : "",
    "",
    `<i>${t("Read the task again and try with a clear screenshot.")}</i>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`❌ <b>${t("Task rejected")}</b>`, "", quote(box(inner))].join("\n");
}

export function taskRejectedReasonHtml(taskTitle: string, reason: string): string {
  const inner = [
    `<b>${escapeHtml(taskTitle)}</b>`,
    "",
    `<b>${t("Admin reason")}</b>: ${escapeHtml(short(reason, 280))}`,
  ].join("\n");
  return [`❌ <b>${t("Task rejected")}</b>`, "", quote(box(inner))].join("\n");
}

// ---------------------------------------------------------------------------
// Admin: add task step by step
// ---------------------------------------------------------------------------

export interface AdminCounts {
  pendingSubs: number;
  pendingTasks: number;
  pendingItems: number;
  pendingWithdrawals: number;
  taskCount: number;
}

export function adminHtml(counts: AdminCounts): string {
  const inner = [
    `<b>${t("Admin panel")}</b>`,
    "",
    `${t("Tasks")}: <b>${counts.taskCount}</b>`,
    `${t("Pending reviews")}: <b>${counts.pendingSubs}</b>`,
    `${t("User tasks waiting")}: <b>${counts.pendingTasks}</b>`,
    `${t("Store items waiting")}: <b>${counts.pendingItems}</b>`,
    `${t("Withdrawals waiting")}: <b>${counts.pendingWithdrawals}</b>`,
    "",
    `<b>${t("Add a task step by step")}</b>`,
    t("1. Task name"),
    t("2. Task description"),
    t("3. Example screenshot"),
    t("4. Task instructions"),
    t("5. Slots"),
    t("6. Required submission proof"),
    t("7. Reward for the task"),
    t("8. Task link (optional)"),
    "",
    `<i>${t("When a user submits a screenshot, the bot sends it here for you to accept or reject.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminKeyboard(counts: AdminCounts): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `➕ ${t("Add task")}`, "adm:add", "success").row();
  button(keyboard, `📋 ${t("Tasks")}`, "adm:list", "primary").row();
  button(keyboard, `🛡 ${t("Pending reviews")} (${counts.pendingSubs})`, "adm:pending", "danger").row();
  button(keyboard, `📝 ${t("User tasks")} (${counts.pendingTasks})`, "adm:utasks", "primary").row();
  button(keyboard, `🛒 ${t("Store items")} (${counts.pendingItems})`, "adm:items", "success").row();
  button(keyboard, `💸 ${t("Withdrawals")} (${counts.pendingWithdrawals})`, "adm:withdrawals", "danger").row();
  button(keyboard, `⚙️ ${t("Payout settings")}`, "adm:settings", "primary").row();
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "primary");
  return keyboard;
}

export function adminDraftKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✖ ${t("Cancel")}`, "adm:cancel", "danger").row();
  return keyboard;
}

export function adminSkipKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `⏭ ${t("Skip")}`, "adm:skip", "primary").row();
  button(keyboard, `✖ ${t("Cancel")}`, "adm:cancel", "danger").row();
  return keyboard;
}

export function adminTitlePromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 1/8 — ${t("Task name")}</b>`,
    "",
    t("Send the name of the task."),
    `<code>? Follow @srankempire on Telegram</code>`,
    "",
    `<i>${t("Send /cancel to stop.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminDescriptionPromptHtml(title: string): string {
  const inner = [
    `<b>${t("Task name")}</b>: ${escapeHtml(title)}`,
    "",
    `<b>${t("Step")} 2/8 — ${t("Task description")}</b>`,
    t("Tell the user in one or two lines what this task is about."),
    `<code>? Join our Telegram channel and stay in it.</code>`,
    "",
    `<i>${t("Up to 300 letters.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminImagePromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 3/8 — ${t("Example screenshot")}</b>`,
    t("Send a photo that shows the user an example of the finished task."),
    t("This helps the user know what to do and what proof to send."),
    "",
    `<i>${t("Send one photo or image file. Tap Skip if you have no example.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminInstructionsPromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 4/8 — ${t("Task instructions")}</b>`,
    t("Send the full instructions for the user. Explain each step in simple words."),
    "",
    `<code>? Open the channel link, tap Join, then stay in the channel.</code>`,
    "",
    `<i>${t("Up to 500 letters and 20 lines. Emoji are fine.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminSlotsPromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 5/8 — ${t("Slots")}</b>`,
    t("How many users can complete this task?"),
    t("Each user who completes it uses one slot."),
    `<code>? 100</code>`,
    "",
    `<i>${t("Send a whole number from 1 to 100000.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminProofPromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 6/8 — ${t("Required submission proof")}</b>`,
    t("Tell the user exactly what to send as proof and where to take the screenshot."),
    `<code>? Screenshot the channel page with the Join button showing Joined.</code>`,
    `<code>? Screenshot your profile page and show your balance.</code>`,
    "",
    `<i>${t("Up to 300 letters.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminRewardPromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 7/8 — ${t("Reward")}</b>`,
    t("Send the pay for one accepted task."),
    `<code>? 500 NGN</code>`,
    `<code>? 2 USD</code>`,
    "",
    `<i>${t("The user sees this amount on the task. You pay it yourself after you accept the task.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminLinkPromptHtml(): string {
  const inner = [
    `<b>${t("Step")} 8/8 — ${t("Task link")}</b>`,
    t("Send the link the user must open to do the task. It is optional."),
    `<code>? https://t.me/srankempire</code>`,
    "",
    `<i>${t("The link shows as a DO TASK button under the task. Send Skip if the task needs no link.")}</i>`,
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export interface TaskDraftView {
  title: string;
  description: string;
  instructions: string;
  proof: string;
  imageFileId?: string;
  link?: string;
  slotsTotal: number;
  rewardLabel: string;
}

export function adminConfirmHtml(draft: TaskDraftView): string {
  const inner = [
    `<b>${t("Check the task before publishing")}</b>`,
    "",
    `<b>${t("Name")}</b>: ${escapeHtml(draft.title)}`,
    `<b>${t("Description")}</b>: ${escapeHtml(short(draft.description, 160))}`,
    `<b>${t("Reward")}</b>: ${escapeHtml(draft.rewardLabel)}`,
    `<b>${t("Slots")}</b>: ${draft.slotsTotal}`,
    `<b>${t("Photo")}</b>: ${draft.imageFileId ? `✅ ${t("attached")}` : `✖ ${t("none")}`}`,
    `<b>${t("Link")}</b>: ${draft.link ? escapeHtml(short(draft.link, 100)) : `✖ ${t("none")}`}`,
    "",
    `<b>${t("Instructions")}</b>`,
    escapeHtml(draft.instructions),
    "",
    `<b>${t("Required proof")}</b>`,
    escapeHtml(draft.proof),
  ].join("\n");
  return [`🛠 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminConfirmKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("Publish task")}`, "adm:publish", "success").row();
  button(keyboard, `✖ ${t("Cancel")}`, "adm:cancel", "danger").row();
  return keyboard;
}

export function taskPublishedHtml(id: number, title: string): string {
  const inner = [
    `<b>${escapeHtml(title)}</b>`,
    `<code>#${id}</code>`,
    "",
    `✅ ${t("The task is open. Users can see it in Tasks.")}`,
  ].join("\n");
  return [`🎯 <b>${t("Task published")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminDoneKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `➕ ${t("Add another")}`, "adm:add", "success").row();
  button(keyboard, `📋 ${t("Tasks")}`, "adm:list", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function adminTasksHtml(tasks: Task[]): string {
  const lines = tasks.slice(0, 20).map((task, index) => {
    const state =
      task.reviewStatus === "pending"
        ? `⏳ ${t("waiting review")}`
        : task.reviewStatus === "rejected"
          ? `❌ ${t("rejected")}`
          : task.active
            ? `🟢 ${t("open")}`
            : `🔴 ${t("paused")}`;
    const owner = task.creatorId > 0 ? ` · ${t("by")} ${escapeHtml(short(task.creatorUsername ?? String(task.creatorId), 24))}` : "";
    return `${index + 1}. #${task.id} <b>${escapeHtml(short(task.title, 45))}</b>\n   ${escapeHtml(formatReward(task.rewardAmount, task.rewardCurrency))} · ${task.slotsFilled}/${task.slotsTotal} ${t("slots")} · ${state}${owner}`;
  });
  if (lines.length === 0) lines.push(t("No task yet. Tap Add task to make one."));
  const inner = [
    `<b>${t("All tasks")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("Pause a task to hide it from users. End returns unused slots to the creator. Delete removes a task with no submissions.")}</i>`,
  ].join("\n");
  return [`📋 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminTasksKeyboard(tasks: Task[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  tasks.slice(0, 20).forEach((task) => {
    if (task.reviewStatus === "pending") {
      button(keyboard, `⏳ ${t("Review")} #${task.id}`, `adm:utview:${task.id}`, "primary").row();
      return;
    }
    if (task.active) {
      button(keyboard, `⏸ ${t("Pause")} #${task.id}`, `adm:toggle:${task.id}`, "primary");
    } else {
      button(keyboard, `▶️ ${t("Open")} #${task.id}`, `adm:toggle:${task.id}`, "success");
    }
    button(keyboard, `🗑 ${t("Delete")} #${task.id}`, `adm:del:${task.id}`, "danger");
    if (task.creatorId > 0 && task.reviewStatus === "approved" && task.active) {
      button(keyboard, `⏹ ${t("End")} #${task.id}`, `adm:end:${task.id}`, "danger");
    }
    keyboard.row();
  });
  button(keyboard, `➕ ${t("Add task")}`, "adm:add", "success").row();
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "primary");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

// ---------------------------------------------------------------------------
// Admin: pending reviews and one submission
// ---------------------------------------------------------------------------

function when(ms: number): string {
  if (!ms) return "?";
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function adminPendingHtml(subs: SubmissionView[]): string {
  const lines = subs.map(
    (sub, index) =>
      `${index + 1}. #${sub.id} <b>${escapeHtml(short(sub.taskTitle, 40))}</b>\n   ${escapeHtml(short(sub.username ?? String(sub.userId), 40))} · ${escapeHtml(subRewardLabel(sub))}`,
  );
  if (lines.length === 0) lines.push(t("No submission is waiting for review."));
  const inner = [
    `<b>${t("Pending reviews")}</b>`,
    "",
    ...lines,
    "",
    `<i>${t("Tap a submission to open it with the screenshot and the Accept / Reject buttons.")}</i>`,
  ].join("\n");
  return [`🛡 <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminPendingKeyboard(subs: SubmissionView[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  subs.forEach((sub) => {
    button(
      keyboard,
      `#${sub.id} ${short(sub.taskTitle, 30)}`.slice(0, 64),
      `adm:view:${sub.id}`,
      "primary",
    ).row();
  });
  button(keyboard, `⬅️ ${t("Admin")}`, "adm:home", "success");
  button(keyboard, `🏠 ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function reviewCardHtml(
  sub: SubmissionView,
  payout: Payout | undefined,
  status: SubmissionStatus,
  reviewNote?: string,
): string {
  const state =
    status === "pending"
      ? `⏳ ${t("Waiting for your decision.")}`
      : status === "approved"
        ? `✅ ${t("Accepted")}`
        : `❌ ${t("Rejected")}`;
  const inner = [
    `<b>${t("Task")}</b>: ${escapeHtml(short(sub.taskTitle, 60))}`,
    `<b>${t("Reward")}</b>: ${escapeHtml(subRewardLabel(sub))}`,
    "",
    `<b>${t("User")}</b>: ${escapeHtml(short(sub.username ?? String(sub.userId), 40))}`,
    `<b>${t("User ID")}</b>: <code>${sub.userId}</code>`,
    `<b>${t("Submitted")}</b>: ${when(sub.createdAt)}`,
    "",
    `<b>${t("Payout details")}</b>`,
    payout ? escapeHtml(short(payoutLabel(payout), 120)) : t("No payout details."),
    sub.note ? `<b>${t("User note")}</b>: ${escapeHtml(short(sub.note, 200))}` : "",
    "",
    state,
    status === "rejected" && reviewNote
      ? `<b>${t("Reason sent to user")}</b>: ${escapeHtml(short(reviewNote, 180))}`
      : "",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  return [`🛡 <b>${t("Task review")}</b>`, "", quote(box(inner))].join("\n");
}

export function reviewKeyboard(subId: number, status: SubmissionStatus): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (status !== "pending") return keyboard;
  button(keyboard, `✅ ${t("Accept")}`, `task:ok:${subId}`, "success");
  button(keyboard, `❌ ${t("Reject")}`, `task:no:${subId}`, "danger");
  return keyboard;
}
