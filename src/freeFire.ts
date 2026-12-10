// Free Fire player profile, from the free `freefireapis.lat` API.
// No key and no login. The API needs a region, so we try the common regions
// until one answers with a real account.

const API = "https://freefireapis.lat/GetPlayer";

/** Regions the API knows. The first ones are the most used. */
export const REGIONS = [
  "IND",
  "BR",
  "SG",
  "ID",
  "ME",
  "PK",
  "US",
  "VN",
  "TH",
  "RU",
  "CIS",
  "BD",
  "EU",
  "NA",
  "SAC",
] as const;

export interface FreeFireGuild {
  name: string;
  level: number;
  members: number;
  capacity: number;
}

export interface FreeFireProfile {
  uid: string;
  region: string;
  nickname: string;
  level: number;
  exp: string;
  rank: string;
  rankPoints: string;
  maxRank: string;
  csRank: string;
  csRankPoints: string;
  liked: string;
  elitePass: boolean;
  lastLogin: string;
  created: string;
  guild?: FreeFireGuild;
  cardImage?: string;
  bannerImage?: string;
}

export class FreeFireError extends Error {}

interface PlayerBody {
  success?: boolean;
  result?: {
    basicInfo?: {
      accountId?: string;
      nickname?: string;
      region?: string;
      level?: number;
      exp?: string | number;
      rank?: string;
      rankingPoints?: string | number;
      maxRank?: string;
      csRank?: string;
      csRankingPoints?: string | number;
      liked?: string | number;
      hasElitePass?: boolean;
      lastLoginAt?: string;
      createAt?: string;
      seasonId?: number;
    };
    clanBasicInfo?: {
      clanName?: string;
      clanLevel?: number;
      memberNum?: number;
      capacity?: number;
    };
    profileCard?: { jpg?: string; png?: string; webp?: string };
    clothesCard?: { jpg?: string; png?: string; webp?: string };
  };
}

function text(value: string | number | undefined): string {
  return value === undefined ? "" : String(value).trim();
}

async function fetchRegion(uid: string, region: string): Promise<FreeFireProfile | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const url = `${API}?uid=${encodeURIComponent(uid)}&region=${region}&formatar=true&images=true`;
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return undefined;
    const body = (await response.json()) as PlayerBody;
    const info = body.result?.basicInfo;
    if (!body.success || !info || !text(info.accountId)) return undefined;

    const clan = body.result?.clanBasicInfo;
    const card = body.result?.profileCard;
    const clothes = body.result?.clothesCard;

    return {
      uid: text(info.accountId) || uid,
      region: text(info.region) || region,
      nickname: text(info.nickname) || "Unknown",
      level: info.level ?? 0,
      exp: text(info.exp),
      rank: text(info.rank),
      rankPoints: text(info.rankingPoints),
      maxRank: text(info.maxRank),
      csRank: text(info.csRank),
      csRankPoints: text(info.csRankingPoints),
      liked: text(info.liked),
      elitePass: info.hasElitePass === true,
      lastLogin: text(info.lastLoginAt),
      created: text(info.createAt),
      guild: clan?.clanName
        ? {
            name: text(clan.clanName),
            level: clan.clanLevel ?? 0,
            members: clan.memberNum ?? 0,
            capacity: clan.capacity ?? 0,
          }
        : undefined,
      cardImage: card?.jpg ?? card?.png ?? card?.webp,
      bannerImage: clothes?.jpg ?? clothes?.png ?? clothes?.webp,
    };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Find the account behind a UID. The region is unknown to the user, so try
 * the list a few at a time and stop at the first hit.
 */
export async function findProfile(uid: string, hint?: string): Promise<FreeFireProfile> {
  const clean = uid.replace(/[^\d]/g, "");
  if (clean.length < 4 || clean.length > 15) {
    throw new FreeFireError("A Free Fire UID has 4 to 15 digits.");
  }

  const order = hint
    ? [hint.toUpperCase(), ...REGIONS.filter((region) => region !== hint.toUpperCase())]
    : [...REGIONS];

  const size = 4;
  for (let index = 0; index < order.length; index += size) {
    const group = order.slice(index, index + size);
    const found = await Promise.all(group.map((region) => fetchRegion(clean, region)));
    const hit = found.find((profile) => profile !== undefined);
    if (hit) return hit;
  }

  throw new FreeFireError("No account found for this UID in the known regions.");
}

/** Download a profile image, for the photo card. */
export async function fetchImage(url: string): Promise<Buffer | undefined> {
  if (!url) return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return undefined;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 ? bytes : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
