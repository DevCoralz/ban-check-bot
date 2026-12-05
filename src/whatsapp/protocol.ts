import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { request } from "node:https";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";

/**
 * Port of the ban-check engine from `whatsapp-banchecker-script-main`
 * (engine/engine.js): it registers a throwaway device against
 * v.whatsapp.net/v2/exist and reads the `reason` field from the reply, then
 * looks up the ban appeal status on graph.whatsapp.com when an appeal token
 * is returned.
 */

interface CurveKeyPair {
  public: Uint8Array;
  private: Uint8Array;
}

interface Curve25519 {
  generateKeyPair(seed: Uint8Array): CurveKeyPair;
  sign(privateKey: Uint8Array, msg: Uint8Array): Uint8Array;
  sharedKey(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array;
}

const require = createRequire(import.meta.url);
const curve = require("../../vendor/curve25519.cjs") as Curve25519;

const REGISTRATION_PUBLIC_KEY = Buffer.from(
  "8e8c0f74c3ebc5d7a6865c6c3c843856b06121cce8ea774d22fb6f122512302d",
  "hex",
);
const SIGNAL_KEY_TYPE = 5;
const RELEASE_CHANNEL = 0;
const WA_VERSION = process.env.WA_VERSION ?? "2.26.45.71";

const DEVICE = {
  os: "ios",
  model: "iPhone 15 Pro",
  osVersion: "17.4.1",
};

export interface WaResponse {
  status?: string;
  reason?: string;
  violation_type?: string | number;
  violated_policy?: string;
  violation_reason?: string;
  custom_block_screen?: string;
  appeal_token?: string;
  [key: string]: unknown;
}

export interface AppealStatus {
  parse_ok: boolean;
  status?: string | null;
  reason?: string | null;
  ban_time?: number | null;
  appeal_creation_time?: number | null;
  should_show_warning?: boolean | null;
  raw?: string;
}

export interface WaLookup {
  digits: string;
  http: number;
  wa: WaResponse;
  appeal?: AppealStatus;
}

interface Store {
  phoneNumber: string;
  noiseKeyPair: CurveKeyPair;
  identityKeyPair: CurveKeyPair;
  signedPreKey: {
    id: number;
    public: Buffer;
    private: Uint8Array;
    signature: Buffer;
  };
  registrationId: number;
  fdid: string;
  deviceId: Buffer;
  identityId: Buffer;
  accessSessionId: string;
}

function prefixPubKey(raw32: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from([0x05]), Buffer.from(raw32)]);
}

function stripKeyPrefix(buf: Buffer): Buffer {
  if (buf.length === 33 && buf[0] === 0x05) return buf.subarray(1);
  return buf;
}

function intToBytes(value: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  for (let i = length - 1; i >= 0; i--) {
    buf[i] = value & 0xff;
    value = Math.floor(value / 256);
  }
  return buf;
}

function toUrlHex(buf: Buffer): string {
  return Array.from(buf)
    .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
    .join("");
}

function toBase64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
}

function toBase64UrlNoPad(buf: Buffer): string {
  return toBase64Url(buf).replace(/=+$/, "");
}

function buildForm(pairs: Array<[string, string | number | null | undefined]>): string {
  const parts: string[] = [];
  for (const [key, value] of pairs) {
    if (value === null || value === undefined) continue;
    parts.push(`${key}=${value}`);
  }
  return parts.join("&");
}

const THREE_DIGIT_CCS = new Set(
  (
    "211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 " +
    "234 235 236 237 238 239 240 241 242 243 244 245 246 247 248 249 250 251 252 " +
    "253 254 255 256 257 258 260 261 262 263 264 265 266 267 268 269 290 291 297 " +
    "298 299 350 351 352 353 354 355 356 357 358 359 370 371 372 373 374 375 376 " +
    "377 378 380 381 382 383 385 386 387 389 420 421 423 500 501 502 503 504 505 " +
    "506 507 508 509 590 591 592 593 594 595 596 597 598 599 670 672 673 674 675 " +
    "676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692 850 852 853 " +
    "855 856 880 886 960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 " +
    "976 977 992 993 994 995 996 998"
  ).split(" "),
);

const TWO_DIGIT_CCS = new Set(
  (
    "20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 " +
    "58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98"
  ).split(" "),
);

interface CountryMeta {
  lg: string;
  lc: string;
}

const COUNTRY_META: Record<string, CountryMeta> = {
  "90": { lg: "tr", lc: "TR" },
  "63": { lg: "tl", lc: "PH" },
  "1": { lg: "en", lc: "US" },
  "49": { lg: "de", lc: "DE" },
  "44": { lg: "en", lc: "GB" },
  "40": { lg: "ro", lc: "RO" },
  "31": { lg: "nl", lc: "NL" },
  "33": { lg: "fr", lc: "FR" },
  "34": { lg: "es", lc: "ES" },
  "39": { lg: "it", lc: "IT" },
  "7": { lg: "ru", lc: "RU" },
  "55": { lg: "pt", lc: "BR" },
  "52": { lg: "es", lc: "MX" },
  "62": { lg: "id", lc: "ID" },
  "91": { lg: "hi", lc: "IN" },
  "92": { lg: "ur", lc: "PK" },
  "20": { lg: "ar", lc: "EG" },
  "966": { lg: "ar", lc: "SA" },
  "971": { lg: "ar", lc: "AE" },
};

function parsePhone(phoneDigits: string): { cc: string; national: string } {
  const digits = phoneDigits.replace(/\D/g, "");
  const cc3 = digits.slice(0, 3);
  if (THREE_DIGIT_CCS.has(cc3)) {
    return { cc: cc3, national: String(BigInt(digits.slice(3) || "0")) };
  }
  const cc2 = digits.slice(0, 2);
  if (TWO_DIGIT_CCS.has(cc2)) {
    return { cc: cc2, national: String(BigInt(digits.slice(2) || "0")) };
  }
  return { cc: digits.slice(0, 1), national: String(BigInt(digits.slice(1) || "0")) };
}

function makeStore(digits: string): Store {
  const noiseKeyPair = curve.generateKeyPair(randomBytes(32));
  const identityKeyPair = curve.generateKeyPair(randomBytes(32));
  const skeyKeyPair = curve.generateKeyPair(randomBytes(32));
  const signedPreKeyId = randomBytes(3).readUIntBE(0, 3) & 0xffffff || 1;

  const signature = Buffer.from(
    curve.sign(Buffer.from(identityKeyPair.private), prefixPubKey(skeyKeyPair.public)),
  );
  const registrationId = (randomBytes(2).readUInt16BE(0) & 0x3fff) + 1;

  return {
    phoneNumber: digits.replace(/^\+/, ""),
    noiseKeyPair,
    identityKeyPair,
    signedPreKey: {
      id: signedPreKeyId,
      public: prefixPubKey(skeyKeyPair.public),
      private: skeyKeyPair.private,
      signature,
    },
    registrationId,
    fdid: randomUUID(),
    deviceId: Buffer.from(randomUUID().replace(/-/g, ""), "hex"),
    identityId: randomBytes(16),
    accessSessionId: toBase64UrlNoPad(randomBytes(16)),
  };
}

function buildPayload(store: Store): string {
  const { cc, national } = parsePhone(store.phoneNumber);
  const meta = COUNTRY_META[cc] ?? { lg: "en", lc: "US" };

  return buildForm([
    ["cc", cc],
    ["in", national],
    ["rc", String(RELEASE_CHANNEL)],
    ["lg", meta.lg],
    ["lc", meta.lc],
    ["authkey", toBase64UrlNoPad(stripKeyPrefix(Buffer.from(store.noiseKeyPair.public)))],
    ["e_regid", toBase64UrlNoPad(intToBytes(store.registrationId, 4))],
    ["e_keytype", toBase64UrlNoPad(Buffer.from([SIGNAL_KEY_TYPE]))],
    ["e_ident", toBase64UrlNoPad(stripKeyPrefix(Buffer.from(store.identityKeyPair.public)))],
    ["e_skey_id", toBase64UrlNoPad(intToBytes(store.signedPreKey.id, 3))],
    ["e_skey_val", toBase64UrlNoPad(stripKeyPrefix(store.signedPreKey.public))],
    ["e_skey_sig", toBase64UrlNoPad(store.signedPreKey.signature)],
    ["fdid", store.fdid.toUpperCase()],
    ["expid", toBase64UrlNoPad(store.deviceId)],
    ["id", toUrlHex(store.identityId)],
    ["access_session_id", store.accessSessionId],
  ]);
}

function encryptPayload(plaintext: string): string {
  const ephemeral = curve.generateKeyPair(randomBytes(32));
  const ephemeralPublic = Buffer.from(ephemeral.public);
  const sharedKey = Buffer.from(
    curve.sharedKey(Buffer.from(ephemeral.private), REGISTRATION_PUBLIC_KEY),
  );
  const cipher = createCipheriv("aes-256-gcm", sharedKey, Buffer.alloc(12));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return toBase64Url(Buffer.concat([ephemeralPublic, encrypted, cipher.getAuthTag()]));
}

interface HttpResponse {
  http: number;
  text: string;
}

function post(
  hostname: string,
  path: string,
  body: string,
  headers: Record<string, string | number>,
  timeoutMs: number,
): Promise<HttpResponse> {
  const bodyBuf = Buffer.from(body, "utf8");
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname,
        port: 443,
        path,
        method: "POST",
        timeout: timeoutMs,
        headers: { ...headers, "Content-Length": bodyBuf.length },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          let buf = Buffer.concat(chunks);
          if (/gzip/i.test(String(res.headers["content-encoding"] ?? ""))) {
            try {
              buf = gunzipSync(buf);
            } catch {
              // keep the raw body when it is not actually gzipped
            }
          }
          resolve({ http: res.statusCode ?? 0, text: buf.toString("utf8") });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("request timed out")));
    req.write(bodyBuf);
    req.end();
  });
}

const DEVICE_UA = `WhatsApp/${WA_VERSION} iOS/${DEVICE.osVersion} Device/${DEVICE.model}`;

function lookupAppeal(appealToken: string): Promise<AppealStatus> {
  const payload =
    '{"variables":' +
    JSON.stringify(
      JSON.stringify({ app_id: "dev.app.id", request_token: appealToken }),
    ) +
    ',"access_token":"WA|1015890928915437|3201f239340c1c8ec6262a6dad04200e"' +
    ',"doc_id":27883644401256929' +
    ',"lang":"tr-TR"' +
    ',"Content-Type":"application/json"}';

  return post(
    "graph.whatsapp.com",
    "/graphql",
    payload,
    { "User-Agent": DEVICE_UA, "Content-Type": "application/json", "Accept-Encoding": "gzip" },
    20_000,
  )
    .then(({ text }) => parseAppeal(text))
    .catch((error: unknown) => ({
      parse_ok: false,
      raw: error instanceof Error ? error.message : String(error),
    }));
}

function parseAppeal(text: string): AppealStatus {
  try {
    const json = JSON.parse(text) as {
      data?: { whatsapp_support_ban_appeal_status?: Record<string, unknown> };
    };
    const status = json.data?.whatsapp_support_ban_appeal_status;
    if (!status || typeof status !== "object") {
      return { parse_ok: false, raw: text.slice(0, 500) };
    }
    const num = (value: unknown): number | null => {
      if (typeof value === "number") return value;
      if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    };
    return {
      parse_ok: true,
      status: typeof status.status === "string" ? status.status : null,
      reason: typeof status.reason === "string" ? status.reason : null,
      ban_time: num(status.ban_time),
      appeal_creation_time: num(status.appeal_creation_time),
      should_show_warning:
        typeof status.should_show_warning === "boolean" ? status.should_show_warning : null,
    };
  } catch {
    return { parse_ok: false, raw: text.slice(0, 500) };
  }
}

/** Ask WhatsApp for the ban status of a number in digits-only E.164 form. */
export async function lookupNumber(digits: string): Promise<WaLookup> {
  const clean = digits.replace(/\D/g, "");
  if (!/^\d{7,15}$/.test(clean)) {
    throw new Error("number must have 7-15 digits");
  }

  const store = makeStore(clean);
  const body = `ENC=${encryptPayload(buildPayload(store))}`;

  const { http, text } = await post(
    "v.whatsapp.net",
    "/v2/exist",
    body,
    {
      "User-Agent": DEVICE_UA,
      WaMsysRequest: "1",
      request_token: randomUUID().toUpperCase(),
      "Content-Type": "application/x-www-form-urlencoded",
      Connection: "Keep-Alive",
      "Accept-Encoding": "gzip",
    },
    20_000,
  );

  let parsed: WaResponse | null = null;
  try {
    parsed = JSON.parse(text) as WaResponse;
  } catch {
    parsed = null;
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error(`unexpected response (HTTP ${http}): ${text.slice(0, 160)}`);
  }

  const lookup: WaLookup = { digits: clean, http, wa: parsed };
  if (typeof parsed.appeal_token === "string" && parsed.appeal_token) {
    lookup.appeal = await lookupAppeal(parsed.appeal_token);
  }
  return lookup;
}
