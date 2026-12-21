// Sends review cards to the admin chats: task submissions, user tasks, store
// items and withdrawal requests.
import type { Bot, InlineKeyboard } from "grammy";
import { reviewCardHtml, reviewKeyboard } from "./menu.js";
import { getPayout, type SubmissionView } from "./tasks.js";

/** Send one admin card (with an optional photo) to every admin chat. */
export async function sendAdminCard(
  bot: Bot,
  adminIds: number[],
  html: string,
  keyboard?: InlineKeyboard,
  photoFileId?: string,
  skip: number[] = [],
): Promise<void> {
  for (const adminId of adminIds) {
    if (skip.includes(adminId)) continue;
    try {
      if (photoFileId) {
        await bot.api.sendPhoto(adminId, photoFileId, {
          caption: html,
          parse_mode: "HTML",
          ...(keyboard ? { reply_markup: keyboard } : {}),
        });
        continue;
      }
      await bot.api.sendMessage(adminId, html, {
        parse_mode: "HTML",
        ...(keyboard ? { reply_markup: keyboard } : {}),
      });
    } catch (error) {
      console.warn(
        `Could not send the admin card to ${adminId}, trying text:`,
        error instanceof Error ? error.message : error,
      );
      try {
        await bot.api.sendMessage(adminId, html, {
          parse_mode: "HTML",
          ...(keyboard ? { reply_markup: keyboard } : {}),
        });
      } catch (inner) {
        console.warn(
          `Could not send the admin card to ${adminId}:`,
          inner instanceof Error ? inner.message : inner,
        );
      }
    }
  }
}

export async function notifyAdminsReview(
  bot: Bot,
  adminIds: number[],
  sub: SubmissionView,
  skip: number[] = [],
): Promise<void> {
  const payout = await getPayout(sub.userId);
  const html = reviewCardHtml(sub, payout, "pending");
  const keyboard = reviewKeyboard(sub.id, "pending");
  await sendAdminCard(bot, adminIds, html, keyboard, sub.screenshotFileId, skip);
}
