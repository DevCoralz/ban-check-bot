#!/usr/bin/env bash
# Keeps the live status dashboard running in the background.
#
#   npm run dashboard        # start it (survives the shell)
#   npm run dashboard:stop   # stop it
#   npm run dashboard:status # is it running?
#
# The dashboard serves the status page and restarts the bot supervisor if the
# bot is ever down, so the preview page doubles as the bot's keep-alive.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

PID_FILE=".dashboard.pid"
LOG_DIR="logs"
LOG="$LOG_DIR/dashboard.log"

mkdir -p "$LOG_DIR"

running_pid() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE" 2>/dev/null)"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  printf '%s' "$pid"
}

if [ "${1:-start}" = "run" ]; then
  echo $$ >"$PID_FILE"
  trap 'rm -f "$PID_FILE"; exit 0' TERM INT
  while :; do
    if [ -x "node_modules/.bin/tsx" ]; then
      node_modules/.bin/tsx src/dashboard.ts
    else
      npx --no-install tsx src/dashboard.ts
    fi
    echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') dashboard exited, restarting in 3s" >>"$LOG"
    sleep 3
  done
fi

case "${1:-start}" in
  start)
    if pid="$(running_pid)"; then
      echo "Dashboard already running (pid $pid). Logs: $LOG"
      exit 0
    fi
    rm -f "$PID_FILE"
    setsid nohup bash "$0" run >>"$LOG" 2>&1 </dev/null &
    for _ in $(seq 1 50); do
      [ -f "$PID_FILE" ] && break
      sleep 0.1
    done
    if pid="$(running_pid)"; then
      echo "Dashboard started (pid $pid). Logs: $LOG"
    else
      echo "Dashboard failed to start; see $LOG" >&2
      tail -n 20 "$LOG" >&2
      exit 1
    fi
    ;;
  stop)
    if ! pid="$(running_pid)"; then
      echo "Dashboard is not running."
      rm -f "$PID_FILE"
      exit 0
    fi
    kill -TERM "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
    for _ in $(seq 1 50); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    rm -f "$PID_FILE"
    echo "Dashboard stopped."
    ;;
  status)
    if pid="$(running_pid)"; then
      echo "Dashboard running (pid $pid)"
      exit 0
    fi
    echo "Dashboard not running"
    exit 1
    ;;
  *)
    echo "Usage: bash scripts/dashboard.sh [start|stop|status]" >&2
    exit 2
    ;;
esac
