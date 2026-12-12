// Keep-alive service. It pings the bot's /health page on a timer, so the bot
// does not sleep. The bot pings this service back with WATCHDOG_URL, so neither
// one goes idle long enough for the host to stop it.
//
// This file has no dependencies: it runs with plain Node.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8080);
const TARGET_URL = (process.env.TARGET_URL ?? "https://ban-check-bot-no39.onrender.com/health").trim();
const GAP_MS = Math.max(60_000, Number(process.env.PING_GAP_SECONDS ?? 600) * 1000);
const TIMEOUT_MS = 25_000;

let lastOk = 0;
let lastProblem = "none yet";
let pings = 0;
let firstPing = 0;

/** Ping the target once and remember the result. */
async function ping() {
  const started = Date.now();
  try {
    const response = await fetch(TARGET_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "srank-watchdog/1.0" },
    });
    await response.text().catch(() => "");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    lastOk = Date.now();
    lastProblem = "none";
    if (firstPing === 0) {
      firstPing = started;
      console.log(`→ Watchdog pinging ${TARGET_URL} every ${GAP_MS / 1000}s`);
    }
    console.log(`✔ ping ${++pings} ok in ${Date.now() - started}ms`);
  } catch (error) {
    lastProblem = error instanceof Error ? error.message : String(error);
    console.warn(`✖ ping failed: ${lastProblem}`);
  }
}

// Ping at once, then on the timer. A new ping never overlaps the old one.
await ping();
setInterval(() => {
  void ping();
}, GAP_MS);

const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/" || path === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  if (path === "/status") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        target: TARGET_URL,
        pings,
        lastOk: lastOk ? new Date(lastOk).toISOString() : null,
        lastProblem,
        up: lastOk > 0,
      }),
    );
    return;
  }
  res.writeHead(404).end("not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`→ Watchdog listening on port ${PORT}, target ${TARGET_URL}`);
});
