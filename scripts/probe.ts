import { lookupNumber } from "../src/whatsapp/protocol.js";

const digits = (process.argv[2] ?? "").replace(/\D/g, "");
if (!digits) {
  console.error("usage: npx tsx scripts/probe.ts 447700900123");
  process.exit(2);
}

const started = Date.now();
try {
  const lookup = await lookupNumber(digits);
  console.log(JSON.stringify({ ms: Date.now() - started, ...lookup }, null, 2));
} catch (error) {
  console.error("FAILED:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
