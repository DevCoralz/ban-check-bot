#!/usr/bin/env bash
# Keep-alive worker for the Telegram bot.
#
#   npm run worker        # start it in the background (survives the shell)
#   npm run worker:stop   # stop the worker and the bot it supervises
#
# The worker restarts the bot whenever it exits (crash, network drop, 409
# conflict, …) so the bot stays online without anyone watching the terminal.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

PID_FILE=".worker.pid"
BOT_PID_FILE=".bot.pid"
LOG_DIR="logs"
BOT_LOG="$LOG_DIR/bot.log"
WORKER_LOG="$LOG_DIR/worker.log"
RESTART_DELAY="${RESTART_DELAY:-5}"

mkdir -p "$LOG_DIR"

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >>"$WORKER_LOG"
}

running_pid() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE" 2>/dev/null)"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  printf '%s' "$pid"
}

# ---------------------------------------------------------------------------
# run: the supervisor loop itself (started detached by `start`)
# ---------------------------------------------------------------------------
if [ "${1:-start}" = "run" ]; then
  echo $$ >"$PID_FILE"
  child=""

  cleanup() {
    log "worker stopping (pid $$)"
    if [ -n "$child" ] && kill -0 "$child" 2>/dev/null; then
      kill -TERM "$child" 2>/dev/null
      wait "$child" 2>/dev/null
    fi
    # Only remove pid files this worker owns: a newer worker may already have
    # written its own pids, and deleting them breaks stop/status for it.
    [ "$(cat "$PID_FILE" 2>/dev/null)" = "$$" ] && rm -f "$PID_FILE"
    [ -n "$child" ] && [ "$(cat "$BOT_PID_FILE" 2>/dev/null)" = "$child" ] && rm -f "$BOT_PID_FILE"
    exit 0
  }
  trap cleanup TERM INT

  log "worker started (pid $$)"

  while :; do
    log "starting bot"
    if [ -x "node_modules/.bin/tsx" ]; then
      node_modules/.bin/tsx src/bot.ts >>"$BOT_LOG" 2>&1 &
    else
      npx --no-install tsx src/bot.ts >>"$BOT_LOG" 2>&1 &
    fi
    child=$!
    echo "$child" >"$BOT_PID_FILE"

    wait "$child"
    code=$?
    [ "$(cat "$BOT_PID_FILE" 2>/dev/null)" = "$child" ] && rm -f "$BOT_PID_FILE"
    child=""
    log "bot exited with status $code, restarting in ${RESTART_DELAY}s"
    sleep "$RESTART_DELAY"
  done
fi

# ---------------------------------------------------------------------------
# start / stop / status / restart
# ---------------------------------------------------------------------------
case "${1:-start}" in
  start)
    if pid="$(running_pid)"; then
      echo "Worker already running (pid $pid). Logs: $WORKER_LOG, $BOT_LOG"
      exit 0
    fi
    rm -f "$PID_FILE" "$BOT_PID_FILE"
    # setsid detaches the worker into its own session, so it keeps running
    # after this shell (and the agent's terminal) goes away.
    setsid nohup bash "$0" run >>"$WORKER_LOG" 2>&1 </dev/null &
    for _ in $(seq 1 50); do
      [ -f "$PID_FILE" ] && break
      sleep 0.1
    done
    if pid="$(running_pid)"; then
      echo "Worker started (pid $pid). Bot logs: $BOT_LOG"
    else
      echo "Worker failed to start; see $WORKER_LOG" >&2
      tail -n 20 "$WORKER_LOG" >&2
      exit 1
    fi
    ;;
  stop)
    if ! pid="$(running_pid)"; then
      echo "Worker is not running."
      rm -f "$PID_FILE" "$BOT_PID_FILE"
      exit 0
    fi
    # The worker is a session/process-group leader, so signal the whole group:
    # this stops the supervisor and the bot it runs.
    kill -TERM "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
    for _ in $(seq 1 50); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    rm -f "$PID_FILE" "$BOT_PID_FILE"
    echo "Worker stopped."
    ;;
  restart)
    bash "$0" stop
    sleep 1
    exec bash "$0" start
    ;;
  status)
    if pid="$(running_pid)"; then
      echo "Worker running (pid $pid)"
      [ -f "$BOT_PID_FILE" ] && echo "Bot pid: $(cat "$BOT_PID_FILE")"
      exit 0
    fi
    echo "Worker not running"
    exit 1
    ;;
  *)
    echo "Usage: bash scripts/worker.sh [start|stop|restart|status]" >&2
    exit 2
    ;;
esac
