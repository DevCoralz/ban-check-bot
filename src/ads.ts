// Ads: the Mini App shows an AdsGram rewarded ad (users earn a small reward
// for watching) and an optional banner. The platform earns from the ad network.
import { all } from "./db.js";
import { addTx } from "./wallet.js";
import { scheduleTaskBackup } from "./taskBackup.js";

function numberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export interface AdsConfig {
  rewarded: boolean;
  blockId: string | null;
  rewardNgn: number;
  dailyLimit: number;
  bannerImage: string | null;
  bannerLink: string | null;
}

export function adsConfig(): AdsConfig {
  const blockId = process.env.ADSGRAM_BLOCK_ID?.trim() || "";
  return {
    rewarded: Boolean(blockId),
    blockId: blockId || null,
    rewardNgn: Math.min(100, Math.round(numberEnv("AD_REWARD_NGN", 5))),
    dailyLimit: Math.max(1, Math.min(50, Math.round(numberEnv("AD_DAILY_LIMIT", 10)))),
    bannerImage: process.env.AD_BANNER_IMAGE_URL?.trim() || null,
    bannerLink: process.env.AD_BANNER_LINK?.trim() || null,
  };
}

/** Start of the current day in Nigeria time (UTC+1), in milliseconds. */
function dayStart(now = Date.now()): number {
  const lagos = new Date(now + 3600_000);
  const midnight = Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate());
  return midnight - 3600_000;
}

export async function adsWatchedToday(userId: number): Promise<number> {
  const rows = await all<Record<string, unknown>>(
    "SELECT COUNT(*) AS n FROM wallet_tx WHERE user_id = ? AND kind = 'ad_reward' AND created_at >= ?",
    [userId, dayStart()],
  );
  return Number(rows[0]?.n ?? 0);
}

export type AdClaimResult = { ok: true; amount: number } | { ok: false; error: string };

/** Credit the reward for one finished rewarded ad, within the daily limit. */
export async function claimAdReward(userId: number): Promise<AdClaimResult> {
  const config = adsConfig();
  if (!config.rewarded) return { ok: false, error: "Ads are not set up yet." };
  if (config.rewardNgn <= 0) return { ok: false, error: "This ad has no reward." };
  const watched = await adsWatchedToday(userId);
  if (watched >= config.dailyLimit) {
    return { ok: false, error: `You reached the daily limit of ${config.dailyLimit} ads. Come back tomorrow.` };
  }
  await addTx(userId, "NGN", config.rewardNgn, "ad_reward", watched + 1, "Rewarded ad");
  scheduleTaskBackup();
  return { ok: true, amount: config.rewardNgn };
}
