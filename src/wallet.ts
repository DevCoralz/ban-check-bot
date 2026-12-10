// Cards and buttons for coins: the wallet, the daily claim, referrals, top-ups,
// the paid products made by the owner, and the owner's admin panel.
import { InlineKeyboard } from "grammy";
import { box, escapeHtml, quote, tinyCaps as t } from "./lib/tinycaps.js";
import type { ButtonStyle } from "./menu.js";
import { FEATURES, PACKAGES, type Product } from "./billing.js";

function button(
  keyboard: InlineKeyboard,
  text: string,
  data: string,
  style: ButtonStyle,
): InlineKeyboard {
  const value = { text, callback_data: data, style };
  keyboard.add(value as unknown as Parameters<InlineKeyboard["add"]>[0]);
  return keyboard;
}

export function coins(value: number): string {
  return `${value} 🪙`;
}

/** The wallet card: balance, invite link, daily claim and top-up. */
export function walletHtml(
  balance: number,
  invited: number,
  link: string,
  paymentsOn: boolean,
): string {
  const inner = [
    `<b>${t("Balance")}</b>`,
    `💰 <b>${coins(balance)}</b>`,
    "",
    `<b>${t("Invite and earn")}</b>`,
    t("You get 5 coins when a person joins the channels with your link."),
    `<code>${escapeHtml(link)}</code>`,
    `${t("Joined with your link")}: <b>${invited}</b>`,
    "",
    `<b>${t("Daily claim")}</b>`,
    t("Tap the button to get 10 free coins once a day."),
    "",
    paymentsOn
      ? `<i>${t("Top up: N500 = 100 coins. Pay, come back and tap Verify.")}</i>`
      : `<i>${t("Payments are turned off right now.")}</i>`,
  ].join("\n");

  return [`💰 <b>${t("Wallet")}</b>`, "", quote(box(inner))].join("\n");
}

export function walletKeyboard(paymentsOn: boolean, admin: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🎁 ${t("Daily claim")}`, "wallet:daily", "success").row();
  if (paymentsOn) button(keyboard, `💳 ${t("Top up")}`, "wallet:topup", "primary").row();
  button(keyboard, `🛍 ${t("Store")}`, "store", "success");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "danger").row();
  if (admin) button(keyboard, `⚙️ ${t("Admin")}`, "adm", "primary");
  return keyboard;
}

/** Shown when a feature costs more than the user has. */
export function paywallHtml(label: string, price: number, balance: number): string {
  const inner = [
    `<b>${escapeHtml(label)}</b>`,
    `${t("Price")}: ${coins(price)}`,
    `${t("Balance")}: ${coins(balance)}`,
    `${t("You need")}: ${coins(price - balance)}`,
    "",
    t("Invite friends or top up to get more coins."),
  ].join("\n");
  return [`🔒 <b>${t("Not enough coins")}</b>`, "", quote(box(inner))].join("\n");
}

export function paywallKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `💰 ${t("Wallet")}`, "wallet", "success").row();
  button(keyboard, `💳 ${t("Top up")}`, "wallet:topup", "primary").row();
  return keyboard;
}

export function topupHtml(balance: number, on: boolean): string {
  const list = PACKAGES.map((pack) => `• N${pack.naira} = ${coins(pack.coins)}`).join("\n");
  const inner = [
    `<b>${t("Balance")}</b>: ${coins(balance)}`,
    "",
    `<b>${t("Pick a pack")}</b>`,
    list,
    "",
    on
      ? t("Pay with Paystack, then come back and tap Verify payment.")
      : t("Payments are turned off right now. Ask the owner."),
  ].join("\n");
  return [`💳 <b>${t("Top up")}</b>`, "", quote(box(inner))].join("\n");
}

export function topupKeyboard(on: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (on) {
    for (const pack of PACKAGES) {
      button(keyboard, `N${pack.naira} · ${pack.coins} 🪙`, `pay:go:${pack.naira}`, "success").row();
    }
  }
  button(keyboard, `✅ ${t("Verify payment")}`, "pay:verify", "primary").row();
  button(keyboard, `⬅️ ${t("Wallet")}`, "wallet", "danger");
  return keyboard;
}

export function payLinkHtml(naira: number, coins: number, reference: string): string {
  const inner = [
    `<b>${t("You pay")}</b>: N${naira}`,
    `<b>${t("You get")}</b>: ${coins} 🪙`,
    `${t("Code")}: <code>${escapeHtml(reference)}</code>`,
    "",
    t("1. Tap Pay and finish the payment."),
    t("2. Come back to this chat and tap Verify payment."),
  ].join("\n");
  return [`💳 <b>${t("Payment ready")}</b>`, "", quote(box(inner))].join("\n");
}

export function payLinkKeyboard(url: string, reference: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  keyboard.url(`💳 ${t("Pay now")}`, url).row();
  button(keyboard, `✅ ${t("Verify payment")}`, `pay:check:${reference}`, "success").row();
  button(keyboard, `⬅️ ${t("Wallet")}`, "wallet", "danger");
  return keyboard;
}

export function storeHtml(products: Product[], balance: number): string {
  if (products.length === 0) {
    const inner = [
      `<b>${t("Balance")}</b>: ${coins(balance)}`,
      "",
      t("No packs yet. The owner adds them from the admin panel."),
    ].join("\n");
    return [`🛍 <b>${t("Store")}</b>`, "", quote(box(inner))].join("\n");
  }
  const list = products
    .map((product) => `• <b>${escapeHtml(product.name)}</b> — ${coins(product.price)}`)
    .join("\n");
  const inner = [
    `<b>${t("Balance")}</b>: ${coins(balance)}`,
    "",
    `<b>${t("Packs")}</b>`,
    list,
    "",
    t("Pay with coins and the bot sends the files."),
  ].join("\n");
  return [`🛍 <b>${t("Store")}</b>`, "", quote(box(inner))].join("\n");
}

export function storeKeyboard(products: Product[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const product of products.slice(0, 20)) {
    button(
      keyboard,
      `${product.name.slice(0, 28)} · ${product.price} 🪙`,
      `store:buy:${product.id}`,
      "success",
    ).row();
  }
  button(keyboard, `💰 ${t("Wallet")}`, "wallet", "primary");
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

/** Owner panel: payments switch, prices and products. */
export function adminHtml(
  paymentsOn: boolean,
  userCount: number,
  invites: number,
  productCount: number,
  paystack: boolean,
): string {
  const inner = [
    `<b>${t("Payments")}</b>: ${paymentsOn ? "✅ " + t("on") : "⛔️ " + t("off")}`,
    `<b>Paystack</b>: ${paystack ? "✅ " + t("key found") : "✖ " + t("no key")}`,
    `<b>${t("Users")}</b>: ${userCount}`,
    `<b>${t("Paid invites")}</b>: ${invites}`,
    `<b>${t("Packs")}</b>: ${productCount}`,
    "",
    `<b>${t("Prices")}</b>`,
    FEATURES.map((feature) => `• ${feature.label}`).join("\n"),
    "",
    t("Pick a feature to change its price or make it free."),
  ].join("\n");
  return [`⚙️ <b>${t("Admin")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminKeyboard(paymentsOn: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(
    keyboard,
    paymentsOn ? `⛔️ ${t("Turn payments off")}` : `✅ ${t("Turn payments on")}`,
    "adm:pay",
    paymentsOn ? "danger" : "success",
  ).row();
  for (const feature of FEATURES) {
    button(keyboard, `✏️ ${feature.label}`, `adm:p:${feature.key}`, "primary").row();
  }
  button(keyboard, `➕ ${t("Add a pack")}`, "adm:add", "success");
  button(keyboard, `📦 ${t("Packs")}`, "adm:list", "success").row();
  button(keyboard, `⬅️ ${t("Menu")}`, "menu", "danger");
  return keyboard;
}

export function priceAskHtml(label: string, price: number): string {
  const inner = [
    `<b>${escapeHtml(label)}</b>`,
    `${t("Price now")}: ${price === 0 ? t("free") : coins(price)}`,
    "",
    t("Send the new price in coins. Send 0 to make it free."),
  ].join("\n");
  return [`✏️ <b>${t("Change price")}</b>`, "", quote(box(inner))].join("\n");
}

export function priceAskKeyboard(key: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `🆓 ${t("Make it free")}`, `adm:free:${key}`, "success").row();
  button(keyboard, `⬅️ ${t("Admin")}`, "adm", "danger");
  return keyboard;
}

export function productNameHtml(): string {
  const inner = t("Send the name of the new pack, for example: ban method 2026.");
  return [`➕ <b>${t("New pack")}</b>`, "", quote(box(inner))].join("\n");
}

export function productFilesHtml(name: string, count: number): string {
  const inner = [
    `<b>${escapeHtml(name)}</b>`,
    `${t("Files added")}: <b>${count}</b> / 10`,
    "",
    t("Send the files the buyer gets. You can send up to 10."),
    t("Tap Continue when all files are in."),
  ].join("\n");
  return [`📎 <b>${t("Pack files")}</b>`, "", quote(box(inner))].join("\n");
}

export function productFilesKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  button(keyboard, `✅ ${t("Continue")}`, "adm:files-done", "success");
  button(keyboard, `✖ ${t("Cancel")}`, "adm:cancel", "danger");
  return keyboard;
}

export function productPriceHtml(name: string, count: number): string {
  const inner = [
    `<b>${escapeHtml(name)}</b>`,
    `${t("Files")}: ${count}`,
    "",
    t("Send the price in coins."),
  ].join("\n");
  return [`🪙 <b>${t("Pack price")}</b>`, "", quote(box(inner))].join("\n");
}

export function adminProductsHtml(products: Product[]): string {
  if (products.length === 0) {
    return [`📦 <b>${t("Packs")}</b>`, "", quote(box(t("No packs yet.")))].join("\n");
  }
  const list = products
    .map(
      (product, index) =>
        `${index + 1}. <b>${escapeHtml(product.name)}</b> — ${coins(product.price)} · ${product.files.length} ${t("files")}`,
    )
    .join("\n");
  return [`📦 <b>${t("Packs")}</b>`, "", quote(box(list))].join("\n");
}

export function adminProductsKeyboard(products: Product[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const product of products.slice(0, 15)) {
    button(keyboard, `🗑 ${product.name.slice(0, 24)}`, `adm:del:${product.id}`, "danger").row();
  }
  button(keyboard, `➕ ${t("Add a pack")}`, "adm:add", "success").row();
  button(keyboard, `⬅️ ${t("Admin")}`, "adm", "primary");
  return keyboard;
}
