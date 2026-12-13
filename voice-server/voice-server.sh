#!/usr/bin/env bash
# Control the Voice Designer server (Kokoro TTS, CPU-only).
#   ./voice-server/voice-server.sh --start | --stop | --restart | --status | --logs
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VOICE_HOME="${VOICE_HOME:-$HOME/.cockpit-voice}"
VENV="${VOICE_VENV:-$HOME/cockpit-voice-venv}"
PORT="${VOICE_PORT:-8095}"
LOG="$VOICE_HOME/server.log"
PIDFILE="$VOICE_HOME/server.pid"

up() { curl -sf -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; }

# A voice server the System page starts was a child of zb-studio-next.service's
# cgroup, which stops with KillMode=control-group, so every deploy killed it
# (2026-09-29, the first deploy after it was installed on the Spark). The brains
# had the same trap and the same fix (brain/brain-server.sh, 2026-09-27): start
# in a transient scope of its own when a user manager answers. `systemd-run
# --scope` execs the command, so the pid recorded is still the server's. With no
# user manager (a plain WSL shell, the tests' host) it starts as before;
# VOICE_OWN_SCOPE=0 turns it off.
own_scope() {
  OWN_SCOPE=()
  [ "${VOICE_OWN_SCOPE:-1}" = 1 ] || return 0
  command -v systemd-run >/dev/null 2>&1 || return 0
  systemd-run --user --scope --quiet --collect true </dev/null >/dev/null 2>&1 || return 0
  OWN_SCOPE=(systemd-run --user --scope --quiet --collect "--unit=zb-voice-$$-$RANDOM")
}

start() {
  if up; then echo "voice-server already up on :$PORT"; return; fi
  [ -x "$VENV/bin/python" ] || { echo "missing venv — run ./voice-server/setup.sh first"; exit 1; }
  [ -s "$VOICE_HOME/models/kokoro-v1.0.onnx" ] || { echo "missing model — run ./voice-server/setup.sh"; exit 1; }
  mkdir -p "$VOICE_HOME"
  echo "starting voice-server (Kokoro-82M, CPU) on :$PORT"
  own_scope
  # `exec`, so the pid recorded IS the server's, and stdin from /dev/null so no
  # caller's pipe is held open for the server's whole life.
  ( exec "${OWN_SCOPE[@]}" nohup "$VENV/bin/python" "$HERE/server.py" </dev/null >"$LOG" 2>&1 ) &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 30); do
    up && { echo "voice-server online — http://127.0.0.1:$PORT"; return; }
    sleep 1
  done
  echo "voice-server did not come up — check $LOG"; exit 1
}

stop() {
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    kill "$(cat "$PIDFILE")" && rm -f "$PIDFILE" && echo "voice-server stopped"
  else
    pkill -f "voice-server/server.py" 2>/dev/null && echo "voice-server stopped" || echo "voice-server not running"
  fi
}

case "${1:---status}" in
  --start) start ;;
  --stop) stop ;;
  --restart) stop; sleep 1; start ;;
  --status) up && echo "voice-server up on :$PORT" || { echo "voice-server down"; exit 1; } ;;
  --logs) tail -n 100 -f "$LOG" ;;
  *) echo "usage: $0 --start|--stop|--restart|--status|--logs"; exit 2 ;;
esac
