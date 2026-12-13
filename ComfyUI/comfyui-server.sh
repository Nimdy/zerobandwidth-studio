#!/usr/bin/env bash
# Control the local WSL ComfyUI render server the cockpit talks to.
#   ./ComfyUI/comfyui-server.sh --start     launch it (detached) + wait until it answers
#   ./ComfyUI/comfyui-server.sh --stop      stop it
#   ./ComfyUI/comfyui-server.sh --restart   stop, then start
#   ./ComfyUI/comfyui-server.sh --status    is it up?
#   ./ComfyUI/comfyui-server.sh --logs      tail the server log
#
# Wraps ~/ComfyUI/start.sh (which sets the CUDA alloc guard + binds 127.0.0.1:8188).
set -euo pipefail

COMFY_DIR="${COMFY_DIR:-$HOME/ComfyUI}"
PORT="${COMFY_PORT:-8188}"
LOG="${COMFY_LOG:-$COMFY_DIR/comfyui-server.log}"
PIDFILE="${COMFY_PIDFILE:-$COMFY_DIR/comfyui-server.pid}"

is_up()     { curl -sf -m 2 "http://127.0.0.1:$PORT/system_stats" >/dev/null 2>&1; }
pid_alive() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

start() {
  if is_up; then echo "✓ ComfyUI already running on http://127.0.0.1:$PORT"; return 0; fi
  if [ ! -x "$COMFY_DIR/start.sh" ]; then
    echo "✗ No launcher at $COMFY_DIR/start.sh — run ./setup.sh first." >&2; exit 1
  fi
  echo "Starting ComfyUI ($COMFY_DIR)…"
  # nohup + </dev/null detaches so it outlives this shell/terminal. start.sh
  # exec's python, so $! is the python PID (exec keeps the PID).
  nohup bash "$COMFY_DIR/start.sh" >"$LOG" 2>&1 </dev/null &
  echo $! > "$PIDFILE"
  for i in $(seq 1 90); do
    if is_up; then echo "✓ ComfyUI up on http://127.0.0.1:$PORT  (log: $LOG)"; return 0; fi
    sleep 1
  done
  echo "✗ Started (pid $(cat "$PIDFILE")) but not answering yet — check: tail -f $LOG" >&2
  return 1
}

stop() {
  if pid_alive; then kill "$(cat "$PIDFILE")" 2>/dev/null || true; fi
  pkill -f "$COMFY_DIR/main.py" 2>/dev/null || true   # belt + suspenders
  rm -f "$PIDFILE"
  echo "✓ ComfyUI stopped."
}

case "${1:---start}" in
  --start|start)     start ;;
  --stop|stop)       stop ;;
  --restart|restart) stop; sleep 2; start ;;
  --status|status)   is_up && echo "✓ ComfyUI: UP (http://127.0.0.1:$PORT)" || echo "✗ ComfyUI: down"; ;;
  --logs|logs)       tail -f "$LOG" ;;
  *) echo "usage: $0 --start|--stop|--restart|--status|--logs" >&2; exit 2 ;;
esac
