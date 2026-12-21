// Sends a task submission to the admin chats with the Accept / Reject buttons.
import type { Bot } from "grammy";
import { reviewCardHtml, reviewKeyboard } from "./menu.js";
import { getPayout, type SubmissionView } from "./tasks.js";

export async function notifyAdminsReview(
  bot: Bot,
  adminIds: number[],
  sub: SubmissionView,
  skip: number[] = [],
): Promise<void> {
  const payout = await getPayout(sub.userId);
  const html = reviewCardHtml(sub, payout, "pending");
  const keyboard = reviewKeyboard(sub.id, "pending");
  for (const adminId of adminIds) {
    if (skip.includes(adminId)) continue;
    try {
      await bot.api.sendPhoto(adminId, sub.screenshotFileId, {
        caption: html,
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    } catch (error) {
      console.warn(
        `Could not send the review photo to ${adminId}, sending text:`,
        error instanceof Error ? error.message : error,
      );
      try {
        await bot.api.sendMessage(adminId, html, {
          parse_mode: "HTML",
          reply_markup: keyboard,
        });
      } catch (inner) {
        console.warn(
          `Could not send the review card to ${adminId}:`,
          inner instanceof Error ? inner.message : inner,
        );
      }
    }
  }
}
