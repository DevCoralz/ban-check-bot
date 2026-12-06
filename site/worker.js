// Public status page for @srankcheck_bot.
//
// The bot runs in a Freebuff workspace and pushes a heartbeat here every few
// seconds, so this site can be opened by anyone without the private workspace
// preview gate. Only aggregate numbers are stored: no usernames or chat ids.
const TABLE_SQL = `CREATE TABLE IF NOT EXISTS heartbeat (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  at   INTEGER NOT NULL,
  data TEXT NOT NULL
)`;

const ONLINE_WINDOW_MS = 45_000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function readStatus(env) {
  if (!env.DB) return { online: false, configured: false, error: "database not attached" };
  try {
    await env.DB.prepare(TABLE_SQL).run();
    const row = await env.DB.prepare("SELECT at, data FROM heartbeat WHERE id = 1").first();
    if (!row) return { online: false, configured: true, heartbeat: null };
    const data = JSON.parse(row.data ?? "{}");
    const at = Number(row.at) || 0;
    return {
      configured: true,
      online: Date.now() - at < ONLINE_WINDOW_MS,
      heartbeatAt: new Date(at).toISOString(),
      ageMs: Math.max(0, Date.now() - at),
      ...data,
    };
  } catch (error) {
    return { online: false, configured: false, error: String(error?.message ?? error) };
  }
}

async function saveHeartbeat(request, env) {
  const key = request.headers.get("x-heartbeat-key") || "";
  if (!env.HEARTBEAT_KEY || key !== env.HEARTBEAT_KEY) return json({ ok: false }, 401);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  const clean = {
    telegramOk: Boolean(body.telegramOk),
    username: typeof body.username === "string" ? body.username.slice(0, 64) : undefined,
    mode: typeof body.mode === "string" ? body.mode.slice(0, 120) : "long polling",
    botAlive: Boolean(body.botAlive),
    workerAlive: Boolean(body.workerAlive),
    botPid: Number.isSafeInteger(body.botPid) ? body.botPid : undefined,
    workerPid: Number.isSafeInteger(body.workerPid) ? body.workerPid : undefined,
    chats: Number.isFinite(body.chats) ? Math.max(0, Math.trunc(body.chats)) : 0,
    uptimeSec: Number.isFinite(body.uptimeSec) ? Math.max(0, Math.trunc(body.uptimeSec)) : 0,
    snapshot: Boolean(body.snapshot),
  };
  try {
    await env.DB.prepare(TABLE_SQL).run();
    await env.DB.prepare(
      "INSERT INTO heartbeat (id, at, data) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, data = excluded.data",
    )
      .bind(Date.now(), JSON.stringify(clean))
      .run();
  } catch (error) {
    return json({ ok: false, error: String(error?.message ?? error) }, 500);
  }
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/status") return json(await readStatus(env));
    if (url.pathname === "/api/heartbeat" && request.method === "POST") return saveHeartbeat(request, env);
    if (url.pathname === "/health") {
      return new Response("ok", { headers: { "content-type": "text/plain" } });
    }
    return env.ASSETS.fetch(request);
  },
};
