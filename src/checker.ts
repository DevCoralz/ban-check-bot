import type { Config } from "./config.js";
import { lookupNumber, type AppealStatus, type WaResponse } from "./whatsapp/protocol.js";

export type BanStatus = "permanently_banned" | "temporarily_banned" | "active" | "unknown";

export interface ResultField {
  label: string;
  value: string;
}

export interface CheckResult {
  number: string;
  status: BanStatus;
  detail?: string;
  /** Structured rows rendered as the quoted result card. */
  fields?: ResultField[];
}

export interface Checker {
  readonly name: string;
  check(number: string): Promise<CheckResult>;
}

/**
 * Deterministic stand-in so the bot is usable before the real lookup is wired
 * up. Numbers ending in an even digit are reported as active, odd as banned.
 */
export class MockChecker implements Checker {
  readonly name = "mock";

  async check(number: string): Promise<CheckResult> {
    await sleep(150);
    const last = Number(number.slice(-1));
    const banned = last % 2 === 1;
    return {
      number,
      status: banned ? "permanently_banned" : "active",
      detail: "demo checker - replace with your ban-check logic",
    };
  }
}

/**
 * Real lookup: asks WhatsApp directly via the registration endpoint
 * (`POST v.whatsapp.net/v2/exist`) and reads the ban appeal status.
 * Ported from `whatsapp-banchecker-script-main/engine/engine.js`.
 */
export class WhatsAppChecker implements Checker {
  readonly name = "whatsapp";

  async check(number: string): Promise<CheckResult> {
    try {
      const { wa, appeal, http } = await lookupNumber(number);
      const status = mapStatus(wa);
      const detail = describe(wa, appeal, http);
      return { number, status, detail, fields: buildFields(number, status, wa, appeal, detail) };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        number,
        status: "unknown",
        detail,
        fields: [
          { label: "Phone", value: number },
          { label: "Status", value: STATUS_LABELS.unknown },
          { label: "Reason", value: detail },
        ],
      };
    }
  }
}

const STATUS_LABELS: Record<BanStatus, string> = {
  permanently_banned: "🔴 permanent ban",
  temporarily_banned: "🟠 temporarily banned",
  active: "🟢 not banned",
  unknown: "⚪ unknown",
};

function buildFields(
  number: string,
  status: BanStatus,
  wa: WaResponse,
  appeal: AppealStatus | undefined,
  detail: string,
): ResultField[] {
  const fields: ResultField[] = [
    { label: "Phone", value: number },
    { label: "Status", value: STATUS_LABELS[status] },
  ];

  if (status === "permanently_banned" || status === "temporarily_banned") {
    const reason = wa.violated_policy ?? wa.violation_reason ?? wa.violation_type ?? wa.reason;
    fields.push({ label: "Reason", value: reason ? String(reason) : "blocked" });
    fields.push({ label: "Review", value: appeal?.status ? appeal.status.toLowerCase() : "unavailable" });
    fields.push({
      label: "Perma",
      value: status === "permanently_banned" ? "yes" : "no",
    });
    if (appeal?.ban_time) fields.push({ label: "Banned at", value: formatTimestamp(appeal.ban_time) });
    if (appeal?.appeal_creation_time) {
      fields.push({ label: "Review requested", value: formatTimestamp(appeal.appeal_creation_time) });
    }
  } else if (status === "active") {
    fields.push({ label: "Modban", value: "false" });
  } else {
    fields.push({ label: "Reason", value: detail });
  }

  return fields;
}

function formatTimestamp(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Reasons that mean "slow down", not "this number is banned". */
const MOD_BLOCK_REASONS = new Set([
  "too_recent",
  "too_many",
  "too_many_all_methods",
  "too_many_guesses",
  "temporarily_unavailable",
]);

function mapStatus(wa: WaResponse): BanStatus {
  if (wa.reason === "blocked") return "permanently_banned";
  if (wa.reason !== undefined && MOD_BLOCK_REASONS.has(wa.reason)) return "temporarily_banned";
  if (wa.reason === "incorrect" || wa.reason === "new") return "active";
  if (wa.reason === undefined && wa.status === "ok") return "active";
  return "unknown";
}

function describe(wa: WaResponse, appeal: AppealStatus | undefined, http: number): string {
  const reason = wa.reason;

  if (reason === "blocked") {
    const bits: string[] = [];
    const appealStatus = appeal?.status?.toUpperCase();
    if (appealStatus === "BANNED") bits.push("permanent ban");
    else if (appealStatus === "UNBANNED") bits.push("ban lifted");
    else bits.push("banned");

    const violation = wa.violation_type;
    if (violation !== undefined && violation !== null && violation !== "") {
      bits.push(`violation ${String(violation)}`);
    }
    if (wa.violated_policy) bits.push(String(wa.violated_policy));

    const banTime = appeal?.ban_time;
    if (typeof banTime === "number" && banTime > 0) {
      bits.push(`since ${new Date(banTime * 1000).toISOString().slice(0, 10)}`);
    }
    return bits.join(" · ");
  }

  if (reason === "incorrect" || reason === "new") return "not banned";
  if (reason === undefined && wa.status === "ok") return "not banned";
  if (reason && MOD_BLOCK_REASONS.has(reason)) return `temporary restriction (${reason})`;
  return reason ? `WhatsApp reason: ${reason}` : `unrecognised response (HTTP ${http})`;
}

/**
 * Talks to an existing checker script over HTTP. The endpoint receives
 * POST {"number":"+1415..."} and should answer {"banned":true|false,"detail":"..."}.
 */
export class HttpChecker implements Checker {
  readonly name = "http";

  constructor(
    private readonly url: string,
    private readonly token?: string,
    private readonly timeoutMs = 30_000,
  ) {}

  async check(number: string): Promise<CheckResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify({ number }),
        signal: controller.signal,
      });

      const body = (await response.json().catch(() => null)) as
        | { banned?: boolean; status?: string; detail?: string; error?: string }
        | null;

      if (!response.ok || !body) {
        return { number, status: "unknown", detail: body?.error ?? `checker HTTP ${response.status}` };
      }

      const status: BanStatus =
        typeof body.banned === "boolean"
          ? body.banned
            ? "permanently_banned"
            : "active"
          : body.status === "banned"
            ? "permanently_banned"
            : body.status === "temporary" || body.status === "temporarily_banned"
              ? "temporarily_banned"
              : body.status === "active"
                ? "active"
                : "unknown";

      return { number, status, detail: body.detail ?? body.error };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { number, status: "unknown", detail };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createChecker(config: Config): Checker {
  if (config.checker === "http" && config.checkerUrl) {
    return new HttpChecker(config.checkerUrl, config.checkerToken);
  }
  if (config.checker === "mock") return new MockChecker();
  return new WhatsAppChecker();
}

export interface RunOptions {
  concurrency?: number;
  delayMs?: number;
  onProgress?: (done: number, total: number) => void | Promise<void>;
}

/** Check numbers with a small concurrency limit and a pause between batches. */
export async function runChecks(
  checker: Checker,
  numbers: string[],
  options: RunOptions = {},
): Promise<CheckResult[]> {
  const concurrency = Math.max(1, options.concurrency ?? 2);
  const delayMs = Math.max(0, options.delayMs ?? 1200);
  const results: CheckResult[] = new Array(numbers.length);
  let done = 0;

  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < numbers.length) {
      const index = cursor++;
      const number = numbers[index]!;
      results[index] = await checker.check(number);
      done += 1;
      await options.onProgress?.(done, numbers.length);
      if (delayMs > 0 && cursor < numbers.length) await sleep(delayMs);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, numbers.length) }, worker));
  return results;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
