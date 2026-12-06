// Live status page for the ban-check bot. Serves an auto-refreshing HTML
// dashboard on PORT (3004 by default) and, as a side job, restarts the bot
// supervisor whenever the bot is not running. That way the page stays in the
// workspace preview and the bot stays online without a terminal.
import "./env.js";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chatCount, listChats, remoteSnapshotEnabled } from "./chatStore.js";
import { loadConfig } from "./config.js";

const PORT = Number(process.env.DASHBOARD_PORT ?? process.env.PORT ?? 3004);
const KEEP_ALIVE_MS = 15_000;
const STARTED_AT = Date.now();
const LOG_DIR = "logs";
const DASHBOARD_LOG = `${LOG_DIR}/dashboard.log`;
const BOT_LOG = `${LOG_DIR}/bot.log`;
const WORKER_LOG = `${LOG_DIR}/worker.log`;

mkdirSync(LOG_DIR, { recursive: true });

function log(message: string): void {
  const line = `${new Date().toISOString()} ${message}\n`;
  try {
    appendFileSync(DASHBOARD_LOG, line);
  } catch {
    // never crash the dashboard because of logging
  }
}

function readPid(file: string): number | undefined {
  try {
    const pid = Number(readFileSync(file, "utf8").trim());
    return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

function isAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function tail(file: string, lines: number): string[] {
  try {
    const text = readFileSync(file, "utf8");
    return text.trimEnd().split("\n").slice(-lines);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Keep-alive: make sure the worker (and therefore the bot) is running.
// ---------------------------------------------------------------------------
let startingWorker = false;

// Any supervisor counts, even one whose pid file is momentarily missing during
// a restart: starting a second one makes two pollers and Telegram answers 409.
function anyWorkerRunning(): boolean {
  try {
    for (const entry of readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      if (Number(entry) === process.pid) continue;
      try {
        const cmdline = readFileSync(`/proc/${entry}/cmdline`, "utf8");
        if (cmdline.includes("scripts/worker.sh") && cmdline.includes("run")) return true;
      } catch {
        // process vanished or is not ours
      }
    }
  } catch {
    // /proc is unavailable; fall back to the pid files only
  }
  return false;
}

function ensureBotAlive(): void {
  if (startingWorker) return;
  const workerPid = readPid(".worker.pid");
  if (isAlive(workerPid)) return;
  if (anyWorkerRunning()) return;
  // A bot started by hand (npm start) is fine too; do not add a second poller.
  if (isAlive(readPid(".bot.pid"))) return;

  startingWorker = true;
  log("bot is not running, starting the supervisor");
  try {
    const child = spawn("bash", ["scripts/worker.sh", "start"], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } catch (error) {
    log(`could not start the supervisor: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    setTimeout(() => {
      startingWorker = false;
    }, 10_000).unref();
  }
}

// ---------------------------------------------------------------------------
// Telegram status (getMe / getWebhookInfo do not interfere with polling).
// ---------------------------------------------------------------------------
interface TelegramStatus {
  ok: boolean;
  username?: string;
  error?: string;
  webhook?: string;
  pending?: number;
  lastError?: string;
  checkedAt: number;
}

const telegram: TelegramStatus = { ok: false, checkedAt: 0 };

async function refreshTelegram(): Promise<void> {
  let token: string | undefined;
  try {
    token = loadConfig().botToken;
  } catch (error) {
    telegram.ok = false;
    telegram.error = error instanceof Error ? error.message : String(error);
    telegram.checkedAt = Date.now();
    return;
  }
  try {
    const me = (await (
      await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(8_000) })
    ).json()) as { ok: boolean; result?: { username?: string }; description?: string };
    telegram.ok = Boolean(me.ok);
    telegram.username = me.result?.username;
    telegram.error = me.ok ? undefined : me.description;
    if (me.ok) {
      const info = (await (
        await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, {
          signal: AbortSignal.timeout(8_000),
        })
      ).json()) as {
        ok: boolean;
        result?: { url?: string; pending_update_count?: number; last_error_message?: string };
      };
      telegram.webhook = info.result?.url || "";
      telegram.pending = info.result?.pending_update_count ?? 0;
      telegram.lastError = info.result?.last_error_message;
    }
  } catch (error) {
    telegram.ok = false;
    telegram.error = error instanceof Error ? error.message : String(error);
  }
  telegram.checkedAt = Date.now();
}

// ---------------------------------------------------------------------------
// Status payload for the page
// ---------------------------------------------------------------------------
function statusPayload() {
  const workerPid = readPid(".worker.pid");
  const botPid = readPid(".bot.pid");
  const workerAlive = isAlive(workerPid);
  const botAlive = isAlive(botPid);
  let chats: Array<{ id: number; type?: string; title?: string; username?: string; last_seen: number }> = [];
  let total = 0;
  try {
    chats = listChats();
    total = chatCount();
  } catch (error) {
    log(`could not read chats: ${error instanceof Error ? error.message : String(error)}`);
  }
  const allLogs = [
    ...tail(WORKER_LOG, 8).map((line) => `[worker] ${line}`),
    ...tail(BOT_LOG, 12).map((line) => `[bot] ${line}`),
  ].slice(-20);

  return {
    online: botAlive || (workerAlive && telegram.ok),
    botAlive,
    workerAlive,
    botPid: botAlive ? botPid : undefined,
    workerPid: workerAlive ? workerPid : undefined,
    telegram,
    mode: telegram.webhook ? `webhook (${telegram.webhook})` : "long polling",
    dashboardUptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
    snapshot: remoteSnapshotEnabled(),
    chatCount: total,
    chats: chats.slice(-30).reverse(),
    logs: allLogs,
    time: new Date().toISOString(),
  };
}

function page(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="300">
<title>Ban Check Bot — Live</title>
<style>
  :root { color-scheme: dark; --bg:#0b1120; --panel:#111a2e; --line:#1e293b; --text:#e2e8f0; --muted:#94a3b8; --ok:#22c55e; --bad:#ef4444; --accent:#38bdf8; }
  * { box-sizing: border-box; }
  body { margin:0; padding:24px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background:radial-gradient(1200px 600px at 20% -10%, #123 0%, var(--bg) 55%); color:var(--text); min-height:100vh; }
  h1 { font-size:20px; margin:0; letter-spacing:.02em; }
  .wrap { max-width:1000px; margin:0 auto; }
  header { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:18px; flex-wrap:wrap; }
  .sub { color:var(--muted); font-size:13px; margin-top:4px; }
  .pill { display:inline-flex; align-items:center; gap:8px; padding:8px 14px; border-radius:999px; background:var(--panel); border:1px solid var(--line); font-weight:600; font-size:14px; }
  .dot { width:10px; height:10px; border-radius:50%; background:#64748b; box-shadow:0 0 0 0 rgba(34,197,94,.6); }
  .dot.on { background:var(--ok); animation:pulse 2s infinite; }
  .dot.off { background:var(--bad); }
  @keyframes pulse { 0% { box-shadow:0 0 0 0 rgba(34,197,94,.5); } 70% { box-shadow:0 0 0 10px rgba(34,197,94,0); } 100% { box-shadow:0 0 0 0 rgba(34,197,94,0); } }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin-bottom:16px; }
  .card { background:linear-gradient(180deg,#131e35,#0f1728); border:1px solid var(--line); border-radius:14px; padding:14px 16px; }
  .card .k { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.12em; margin-bottom:6px; }
  .card .v { font-size:16px; font-weight:600; word-break:break-word; }
  .panel { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:16px; margin-bottom:16px; }
  .panel h2 { font-size:13px; text-transform:uppercase; letter-spacing:.12em; color:var(--muted); margin:0 0 12px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:7px 8px; border-bottom:1px solid #1c2740; }
  th { color:var(--muted); font-weight:500; font-size:11px; text-transform:uppercase; letter-spacing:.08em; }
  td.mono, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  pre { margin:0; padding:12px; background:#070d1a; border:1px solid var(--line); border-radius:10px; font-size:12px; line-height:1.55; color:#cbd5e1; overflow:auto; max-height:260px; white-space:pre-wrap; }
  footer { color:var(--muted); font-size:12px; display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  .muted { color:var(--muted); }
  a { color:var(--accent); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Ban Check Bot — Live</h1>
      <div class="sub">@srankcheck_bot · status page kept open in the workspace preview</div>
    </div>
    <div class="pill"><span id="dot" class="dot"></span><span id="state">checking…</span></div>
  </header>

  <div class="grid">
    <div class="card"><div class="k">Telegram</div><div class="v" id="tg">—</div></div>
    <div class="card"><div class="k">Mode</div><div class="v" id="mode">—</div></div>
    <div class="card"><div class="k">Bot PID</div><div class="v mono" id="botpid">—</div></div>
    <div class="card"><div class="k">Worker PID</div><div class="v mono" id="workerpid">—</div></div>
    <div class="card"><div class="k">Tracked chats</div><div class="v" id="chatcount">—</div></div>
    <div class="card"><div class="k">Dashboard uptime</div><div class="v" id="uptime">—</div></div>
  </div>

  <div class="panel">
    <h2>Broadcast targets</h2>
    <table>
      <thead><tr><th>Chat</th><th>Type</th><th>ID</th><th>Last seen</th></tr></thead>
      <tbody id="chats"><tr><td colspan="4" class="muted">loading…</td></tr></tbody>
    </table>
  </div>

  <div class="panel">
    <h2>Recent activity</h2>
    <pre id="logs">loading…</pre>
  </div>

  <footer>
    <span>Snapshot backup: <span id="snapshot">—</span></span>
    <span id="updated" class="muted">—</span>
  </footer>
</div>
<script>
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function ago(ms) {
    if (!ms) return "—";
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return s + "s ago";
    if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    return Math.round(s / 86400) + "d ago";
  }
  function dur(sec) {
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + "h " : "") + (h || m ? m + "m " : "") + s + "s";
  }
  async function tick() {
    try {
      var r = await fetch("/api/status", { cache: "no-store" });
      var d = await r.json();
      var dot = document.getElementById("dot");
      var live = d.online;
      dot.className = "dot " + (live ? "on" : "off");
      document.getElementById("state").textContent = live ? "ONLINE" : "OFFLINE";
      document.getElementById("tg").textContent = d.telegram.ok
        ? "@" + (d.telegram.username || "?")
        : (d.telegram.error || "unreachable");
      document.getElementById("mode").textContent = d.mode;
      document.getElementById("botpid").textContent = d.botPid || "not running";
      document.getElementById("workerpid").textContent = d.workerPid || "not running";
      document.getElementById("chatcount").textContent = d.chatCount;
      document.getElementById("uptime").textContent = dur(d.dashboardUptimeSec);
      document.getElementById("snapshot").textContent = d.snapshot ? "on" : "off (local only)";
      document.getElementById("updated").textContent = "updated " + new Date(d.time).toLocaleTimeString();
      var body = document.getElementById("chats");
      if (!d.chats.length) {
        body.innerHTML = '<tr><td colspan="4" class="muted">No chats recorded yet.</td></tr>';
      } else {
        body.innerHTML = d.chats.map(function (c) {
          var name = c.title || (c.username ? "@" + c.username : String(c.id));
          return "<tr><td>" + esc(name) + "</td><td>" + esc(c.type || "—") + '</td><td class="mono">' + c.id + '</td><td class="muted">' + ago(c.last_seen) + "</td></tr>";
        }).join("");
      }
      document.getElementById("logs").textContent = d.logs.length ? d.logs.join("\\n") : "No log output yet.";
    } catch (e) {
      document.getElementById("dot").className = "dot off";
      document.getElementById("state").textContent = "PAGE DISCONNECTED";
    }
  }
  tick();
  setInterval(tick, 5000);
</script>
</body>
</html>`;
}

const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/" || path === "/index.html") {
    const html = page();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(html);
    return;
  }
  if (path === "/api/status") {
    const body = JSON.stringify(statusPayload());
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
    return;
  }
  if (path === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" }).end("not found");
});

server.listen(PORT, "0.0.0.0", () => {
  log(`dashboard listening on http://0.0.0.0:${PORT}`);
});

// Mirror the status to the public site, so the page can be opened at its
// .freebuff.site address without the private workspace preview gate.
const PUBLIC_URL = process.env.PUBLIC_STATUS_URL?.trim();
const PUBLIC_KEY = process.env.PUBLIC_STATUS_KEY?.trim();

async function pushPublicStatus(): Promise<void> {
  if (!PUBLIC_URL || !PUBLIC_KEY) return;
  const payload = statusPayload();
  try {
    await fetch(`${PUBLIC_URL.replace(/\/+$/, "")}/api/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-heartbeat-key": PUBLIC_KEY },
      body: JSON.stringify({
        telegramOk: payload.telegram.ok,
        username: payload.telegram.username,
        mode: payload.mode,
        botAlive: payload.botAlive,
        workerAlive: payload.workerAlive,
        botPid: payload.botPid,
        workerPid: payload.workerPid,
        chats: payload.chatCount,
        uptimeSec: payload.dashboardUptimeSec,
        snapshot: payload.snapshot,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    log(`public status push failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

void pushPublicStatus();
setInterval(() => void pushPublicStatus(), 10_000).unref();

// Poll Telegram a couple of times a minute and keep the bot running.
void refreshTelegram();
setInterval(() => void refreshTelegram(), 30_000).unref();
ensureBotAlive();
setInterval(ensureBotAlive, KEEP_ALIVE_MS).unref();

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    log(`${signal} received, shutting down dashboard`);
    server.close(() => process.exit(0));
  });
}
