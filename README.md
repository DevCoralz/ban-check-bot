# Ban Check Bot

Telegram bot built with [grammY](https://grammy.dev) + TypeScript. Send it phone numbers and it reports
whether each one is banned.

```
? +27212345678
? +27212345678, 37312345678, 5512345678
```

The `?` is the command; commas separate several numbers, and spacing, dashes,
brackets or a missing `+` don't matter. `/check` still works as an alias.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`) and copy the token.
2. Install dependencies and create your env file:

   ```bash
   npm install
   cp .env.example .env
   # then put the token in BOT_TOKEN=
   ```

   In Freebuff Cloud the token and chat ID are picked up from project secrets
   (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`), which are written to `.env.local`;
   the bot loads `.env.local` before `.env`.

3. Run it:

   ```bash
   npm run dev      # reload on change
   npm start        # plain run (foreground)
   npm run worker   # background keep-alive worker (restarts on crash)
   ```

   `npm run worker` starts `scripts/worker.sh` detached from the shell, so the bot
   keeps running after the terminal closes. It relaunches the bot whenever it exits
   and appends to `logs/bot.log` (supervisor events in `logs/worker.log`).
   `npm run worker:status` shows whether it is up, `npm run worker:stop` stops it.

Then open a chat with your bot and send `/start`, followed by `? <number>`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `BOT_TOKEN` / `TELEGRAM_BOT_TOKEN` | — | BotFather token (required; either name works) |
| `TELEGRAM_CHAT_ID` | — | Owner chat: gets a startup message and is always allowed to use the bot |
| `CHECKER` | `wa` | `wa` for the real WhatsApp lookup, `mock` for demo logic, `http` to call your own checker |
| `CHECKER_URL` | — | Required when `CHECKER=http` |
| `CHECKER_TOKEN` | — | Sent as `Authorization: Bearer …` to `CHECKER_URL` |
| `ALLOWED_USER_IDS` | owner only | Telegram user IDs that skip the join gate (admins) |
| `REQUIRED_CHANNELS` | the four project channels | Channels a user must join; `@name`, or `@name\|Label\|url` |
| `GATE_IMAGE` | `assets/gate.*` | Picture shown above the join prompt |
| `CHECK_CONCURRENCY` | `2` | Parallel checks (max 5) |
| `CHECK_DELAY_MS` | `1200` | Pause between checks, to stay polite to the target service |

## Join gate

New users must join every channel in `REQUIRED_CHANNELS` before they can check a
number. `/start` (or any command) replies with a TinyCaps-styled image prompt and one
inline button per channel plus a **Verify** button; membership is re-checked on every
request, so leaving a channel blocks the user again. The owner chat and
`ALLOWED_USER_IDS` skip the gate.

The prompt is sent as the banner in `assets/gate.jpg` with a quoted card caption,
and each result is sent the same way (image + quoted card: Phone, Status, Reason,
Review, Perma, Banned at, Review requested) to match the bot's UI style.

> **Required:** `@srankcheck_bot` must be an **administrator** of each channel —
> Telegram only lets admins call `getChatMember`. A channel the bot cannot read
> ("member list is inaccessible") is **skipped** rather than blocking users, so the
> gate only enforces channels it can actually see. Drop the banner at
> `assets/gate.jpg` (or set `GATE_IMAGE`) to show it in the prompt;
> `npx tsx scripts/check-channels.ts` verifies the bot's access to every channel.

## The real ban check

Status keys: 🟢 not banned · 🟠 temporarily banned (`too_many`, `too_recent`,
`temporarily_unavailable`, …) · 🔴 permanent ban (`reason=blocked`) · ⚪ unknown.


The default `wa` checker ports the engine from `whatsapp-banchecker-script-main`
(`engine/engine.js`) to TypeScript in `src/whatsapp/protocol.ts`: it registers a
throwaway device against `POST v.whatsapp.net/v2/exist`, reads `reason`/`status`
from the reply, and looks up the ban appeal status on `graph.whatsapp.com` when an
appeal token comes back. `src/checker.ts` maps those fields to
`banned` (`reason=blocked`), `active` (`incorrect`, `new`, or `status=ok`) and
`unknown` (rate limits such as `too_many`, network errors).

The original PHP/Node script is kept unmodified under
`reference/whatsapp-banchecker-script-main/` for comparison, and
`npx tsx scripts/probe.ts 447700900123` runs a single lookup from the terminal.

> Unofficial: these are internal WhatsApp endpoints, so usage may violate the
> WhatsApp Terms of Service — use at your own risk.

`src/checker.ts` defines the `Checker` interface:

```ts
interface Checker {
  readonly name: string;
  check(number: string): Promise<CheckResult>; // { number, status: "banned" | "active" | "unknown", detail? }
}
```

The other two backends are still available:

- **Keep the logic here** — add a class to `src/checker.ts` that ports the check from
  `whatsapp-banchecker-script-main` and return it from `createChecker()`.
- **Keep it separate** — wrap the script in a tiny HTTP endpoint that accepts
  `POST {"number":"+1415..."}` and answers `{"banned":true,"detail":"..."}`, then set
  `CHECKER=http` and `CHECKER_URL` to that endpoint.

`mock` is deterministic demo logic (even last digit → active, odd → banned) so you can test the
whole flow before the real checker is wired up.

## Hosting notes

The bot uses long polling, so it needs a process that stays alive. The Cloud workspace here is fine
for testing, but it is not a permanent host — deploy to a VPS, Railway, Fly.io or a small container
when you go live.

## Free hosting (webhook mode)

The bot can run as a webhook service instead of long polling, which is what
makes a free always-on host possible. If `WEBHOOK_URL` (or Render's
`RENDER_EXTERNAL_URL`) is set, the bot serves `POST /webhook` and `GET /health`
on `PORT` and registers the webhook itself; otherwise it long-polls as before.

### Render (free, no credit card)

1. On [Render](https://render.com), choose **New → Blueprint** and pick this
   repository. The included `render.yaml` creates a free Docker web service.
2. Fill in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` when asked.
3. Deploy. The log shows `→ Webhook mode on port 8080`.

Free instances spin down after 15 minutes without traffic. Telegram wakes the
service when a message arrives (the first reply after a nap is slow), or point a
free uptime pinger (cron-job.org, UptimeRobot) at `https://<service>.onrender.com/health`
every 5–10 minutes to keep it awake.

### Notes

- The free instance disk is ephemeral, so `data/chats.db` alone would be reset
  on every deploy or restart. Set `CHATS_GIST_ID` and `GITHUB_TOKEN` (a token
  with the `gist` scope) to keep the broadcast list in a private GitHub Gist:
  the bot restores it on boot and saves it a few seconds after each new chat.
  Without those two variables it stays local-only, and users are re-added
  anyway when they next message the bot.
- Long polling cannot be used on hosts that sleep; use webhook mode there.
- Only one mode can be active: while a webhook is registered, a local
  `npm start` will not receive updates until the webhook is deleted
  (`https://api.telegram.org/bot<TOKEN>/deleteWebhook`).
