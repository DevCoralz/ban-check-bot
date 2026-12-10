// Likes for a Free Fire account, sent from our own guest accounts.
//
// The game only accepts a like from a logged-in guest account, so this needs a
// pool of guest accounts (uid plus password hash) for each region. We keep them
// in `data/ff-guests.json`, which is never committed, and copy the pool into the
// library's credential folder just before use.
//
// File shape:
//   { "IND": [ { "uid": "123", "password": "SHA256HASH" } ] }

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { FreeFireError } from "./freeFire.js";

// The package's ESM entry points at a chunk it does not publish, so we load
// its CommonJS build, which is one complete file.
const require = createRequire(import.meta.url);
const ffapis = require("ffapis") as {
  LikeAPI: new (obVersion?: string) => {
    sendLikes: (
      uid: string,
      region: string,
      count: number,
    ) => Promise<{ success?: boolean; successCount?: number; failedCount?: number; message?: string }>;
  };
};

const GUEST_FILE = "data/ff-guests.json";
const CRED_DIR = join("node_modules", "ffapis", "config", "credentials");

export interface Guest {
  uid: string;
  password: string;
}

export interface LikeSummary {
  sent: number;
  failed: number;
  detail: string;
}

/** The guest accounts the user provides, per region. */
export function loadGuests(): Record<string, Guest[]> {
  if (!existsSync(GUEST_FILE)) return {};
  try {
    const parsed = JSON.parse(readFileSync(GUEST_FILE, "utf8")) as Record<string, Guest[]>;
    const clean: Record<string, Guest[]> = {};
    for (const [region, list] of Object.entries(parsed)) {
      if (!Array.isArray(list)) continue;
      const rows = list.filter(
        (row) => typeof row?.uid === "string" && typeof row?.password === "string" && row.uid.length > 0,
      );
      if (rows.length > 0) clean[region.toUpperCase()] = rows;
    }
    return clean;
  } catch {
    return {};
  }
}

export function guestsFor(region: string): Guest[] {
  return loadGuests()[region.toUpperCase()] ?? [];
}

/**
 * The library reads `config/credentials/<REGION>.yaml` from its own folder.
 * We clear that folder first: the accounts that ship with the package belong
 * to other people and must never be used.
 */
function writeCredentials(region: string, guests: Guest[]): void {
  mkdirSync(CRED_DIR, { recursive: true });
  for (const name of readdirSync(CRED_DIR)) {
    if (name.endsWith(".yaml")) unlinkSync(join(CRED_DIR, name));
  }
  const body = guests.map((guest) => `- uid: "${guest.uid}"\n  password: "${guest.password}"`).join("\n");
  writeFileSync(join(CRED_DIR, `${region.toUpperCase()}.yaml`), `${body}\n`);
}

/** Send up to 100 likes from the guest pool. One like per guest per target. */
export async function sendFreeFireLikes(
  uid: string,
  region: string,
  count = 100,
): Promise<LikeSummary> {
  const area = region.toUpperCase();
  const guests = guestsFor(area);
  if (guests.length === 0) {
    throw new FreeFireError(`No guest accounts for ${area}. Add them in data/ff-guests.json.`);
  }

  writeCredentials(area, guests);

  const like = new ffapis.LikeAPI(process.env.FF_OB_VERSION ?? "OB55");
  const result = await like.sendLikes(uid, area, Math.min(Math.max(count, 1), 100));

  return {
    sent: result.successCount ?? 0,
    failed: result.failedCount ?? 0,
    detail: result.message ?? "",
  };
}
