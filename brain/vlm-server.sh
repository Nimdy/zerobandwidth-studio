#!/usr/bin/env bash
# Control the cockpit's VLM critic (llama.cpp multimodal server, CPU-only).
#   ./brain/vlm-server.sh --start       launch detached + wait until it answers
#   ./brain/vlm-server.sh --stop        stop it
#   ./brain/vlm-server.sh --restart     stop, then start
#   ./brain/vlm-server.sh --status      is it up?
#   ./brain/vlm-server.sh --logs        tail the server log
#   ./brain/vlm-server.sh --print-cmd   print the launch command; start nothing
#
# CPU-only. On the 5090 that kept the 32 GB card for ComfyUI renders: ~60s per
# keyframe review there, and the render QA gate calls it between GPU jobs and
# never blocks on it.
#
# THE SPARK BRANCH IS KEYED ON THE HARDWARE PROFILE, NOT ON `uname -m`
# (2026-09-26). With COCKPIT_HARDWARE_PROFILE=dgx-spark:
#
#   -cram 0     llama.cpp's host prompt cache defaults to 8 GiB. The critic's
#               entries are single keyframe reviews of ~340 MiB each, its log
#               repeated "cache size limit reached" 31 times, and the process
#               sat at 4 GiB resident plus 13 GiB of the 16 GiB swap it had
#               exhausted, in the pool a render peaks into. VLM_CACHE_RAM=8192
#               restores the default.
#   -t 10 on 5-9,15-19
#               the ten Cortex-X925 cores (3.9 GHz; 0-4 and 10-14 are the
#               2.8 GHz A725s). At the old unpinned -t 6, 56 of 56 fresh image
#               reviews took 310-341 s against the critic's 240 s client
#               timeout (lib/qa/vlm-critic.ts), so the keyframe gate never
#               judged a keyframe on first sight. Ten pinned threads is the
#               audit's starting point, NOT a measured optimum: time a fresh
#               review at -t 6, 10 pinned and 20 before treating it as settled.
#               VLM_THREADS overrides the count; VLM_CPUSET= (empty) runs
#               unpinned, and a host without `taskset` runs unpinned too.
#   -np 1       ONE SLOT (2026-11-22). Without it llama-server opens four that
#               share one 8,192-token cache, and each idle slot keeps its last
#               prompt. Every caller already waits its turn (lib/brain/vlm-gate.ts),
#               so the other three only hold stale prompts. Take 7's movie review
#               sent an 8-picture pass while three idle slots still held 1,981,
#               1,319 and 1,869 tokens; at 2,912 tokens the next picture found
#               no room ("failed to find a memory slot for batch of size 112",
#               "failed to process image") and the server died. Text batches
#               purge an idle slot and retry; a picture does not. An isolated
#               4-slot copy died the same way on an 8-picture question; started
#               with one slot, it answered three of them in a row, and two place
#               readings came back byte for byte as the 4-slot copy gave them.
#               VLM_SLOTS overrides it.
#
# Every other host, and an aarch64 box without the pin, launches exactly as
# before (tests/rtx5090-lane-frozen.test.mjs holds the x86 command).
set -euo pipefail

BRAIN_DIR="${BRAIN_DIR:-$HOME/cockpit-brain}"
LLAMA_TAG="${LLAMA_TAG:-b9864}"
VLM_MODEL_FILE="${VLM_MODEL_FILE:-Qwen3-VL-8B-Instruct-Q4_K_M.gguf}"
VLM_MMPROJ_FILE="${VLM_MMPROJ_FILE:-Qwen3-VL-8B-mmproj-F16.gguf}"
PORT="${VLM_PORT:-8091}"
CTX="${VLM_CTX:-8192}"
if [ "${COCKPIT_HARDWARE_PROFILE:-}" = dgx-spark ]; then
  THREADS="${VLM_THREADS:-10}"
  CPUSET="${VLM_CPUSET-5-9,15-19}"
  CACHE_RAM="${VLM_CACHE_RAM:-0}"
  SLOTS="${VLM_SLOTS:-1}"
else
  THREADS="${VLM_THREADS:-$( [ "$(uname -m)" = aarch64 ] && echo 6 || echo 12 )}"
  CPUSET="${VLM_CPUSET:-}"
  CACHE_RAM="${VLM_CACHE_RAM:-}"
  SLOTS="${VLM_SLOTS:-}"
fi
LOG="${VLM_LOG:-$BRAIN_DIR/vlm-server.log}"
PIDFILE="${VLM_PIDFILE:-$BRAIN_DIR/vlm-server.pid}"
BIN="$BRAIN_DIR/llama-$LLAMA_TAG/llama-server"

# ONE argv for --start and --print-cmd, so what is printed is what runs.
LAUNCH_DIR="$BRAIN_DIR/llama-$LLAMA_TAG"
LAUNCH=()
PIN_NOTE=""
if [ -n "$CPUSET" ]; then
  if command -v taskset >/dev/null 2>&1; then
    LAUNCH+=(taskset -c "$CPUSET")
  else
    PIN_NOTE="taskset is not installed here; the critic runs unpinned"
  fi
fi
LAUNCH+=(./llama-server
  -m "$BRAIN_DIR/models/$VLM_MODEL_FILE"
  --mmproj "$BRAIN_DIR/models/$VLM_MMPROJ_FILE"
  --host 127.0.0.1 --port "$PORT" -c "$CTX" -t "$THREADS" --jinja)
if [ -n "$CACHE_RAM" ]; then LAUNCH+=(-cram "$CACHE_RAM"); fi
if [ -n "$SLOTS" ]; then LAUNCH+=(-np "$SLOTS"); fi

STOP_WAIT_S="${VLM_STOP_WAIT_S:-30}"

up() { curl -sf -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; }

# The llama-server this script started, alive. Its command line is read, so a
# pidfile left by the old launch form (which named a wrapper shell) or a reused
# pid is never taken for it.
started_alive() {
  local pid
  [ -f "$PIDFILE" ] || return 1
  pid="$(cat "$PIDFILE" 2>/dev/null)" || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  tr '\0' ' ' <"/proc/$pid/cmdline" 2>/dev/null | grep -q llama-server
}

# Alive and not a zombie: an exited server its parent has not reaped yet has
# already let go of its port and its memory.
running() {
  local stat=""
  kill -0 "$1" 2>/dev/null || return 1
  read -r stat <"/proc/$1/stat" 2>/dev/null || return 0
  stat="${stat##*) }"
  [ "${stat%% *}" != Z ]
}

# Returns once a stopped server is gone: its pid when this script started it,
# its port otherwise. `--restart` used to start straight after the kill, find
# the dying critic still answering /health, say "already up" and start
# nothing, which left no critic at all once the old one finished exiting (the
# Spark, 2026-09-26, while it released 14 GiB of swapped prompt cache).
gone() {
  local pid="${1:-}"
  for _ in $(seq 1 "$STOP_WAIT_S"); do
    if [ -n "$pid" ]; then running "$pid" || return 0; else up || return 0; fi
    sleep 1
  done
  echo "vlm critic still running on :$PORT ${STOP_WAIT_S}s after it was stopped" >&2
  return 1
}

print_cmd() {
  if [ -n "$PIN_NOTE" ]; then echo "# $PIN_NOTE" >&2; fi
  printf 'cd %s && %s\n' "$LAUNCH_DIR" "${LAUNCH[*]}"
}

# A brain the cockpit starts (a planning pass, the System page) was a child of
# zb-studio-next.service's cgroup, which stops with KillMode=control-group: every
# Next restart, so every deploy, killed the planner mid-answer, and Next, still
# shutting down, recorded the pass as failed ("not running"), so the runner never
# resumed it (2026-09-27, shots 8 and 9 of 5e658fe5). Started in a transient scope
# of its own it outlives Next. `systemd-run --scope` execs the command, so the pid
# recorded is still the server's. With no user manager to ask (a plain WSL shell,
# the tests' host) it starts as before; BRAIN_OWN_SCOPE=0 turns it off.
own_scope() {
  OWN_SCOPE=()
  [ "${BRAIN_OWN_SCOPE:-1}" = 1 ] || return 0
  command -v systemd-run >/dev/null 2>&1 || return 0
  systemd-run --user --scope --quiet --collect true </dev/null >/dev/null 2>&1 || return 0
  OWN_SCOPE=(systemd-run --user --scope --quiet --collect "--unit=zb-$1-$$-$RANDOM")
}

start() {
  if up; then echo "vlm critic already up on :$PORT"; return; fi
  [ -x "$BIN" ] || { echo "missing $BIN — run ./brain/setup.sh first"; exit 1; }
  [ -s "$BRAIN_DIR/models/$VLM_MODEL_FILE" ] || { echo "missing model — run ./brain/setup-vlm.sh"; exit 1; }
  [ -s "$BRAIN_DIR/models/$VLM_MMPROJ_FILE" ] || { echo "missing mmproj — run ./brain/setup-vlm.sh"; exit 1; }
  if [ -n "$PIN_NOTE" ]; then echo "⚠ $PIN_NOTE"; fi
  echo "starting vlm critic (Qwen3-VL-8B, CPU x$THREADS${CPUSET:+ on cores $CPUSET}, ctx $CTX${CACHE_RAM:+, prompt cache ${CACHE_RAM} MiB}) on :$PORT"
  # `exec`, so the pid recorded IS llama-server's (taskset execs it in turn)
  # and nothing is left holding the caller's pipes. The old form backgrounded
  # the whole `cd && nohup` list, so a wrapper shell held this script's stdout
  # and waited on the critic for its whole life: `--start | sed` in
  # studio-ensure.sh and a start from the System page never returned, and the
  # pidfile named the wrapper (see planner-server.sh, fixed 2026-09-25).
  own_scope vlm
  ( cd "$LAUNCH_DIR" && \
    exec "${OWN_SCOPE[@]}" nohup "${LAUNCH[@]}" \
      </dev/null >"$LOG" 2>&1 ) &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do up && { echo "vlm critic ready on :$PORT"; return; }; sleep 2; done
  echo "vlm critic did not come up — check $LOG" >&2; exit 1
}

stop() {
  local pid=""
  if started_alive; then
    pid="$(cat "$PIDFILE")"
    kill "$pid" && rm -f "$PIDFILE"
    echo "vlm critic stopped"
  elif pkill -f "llama-server.*$VLM_MODEL_FILE" 2>/dev/null; then
    rm -f "$PIDFILE"
    echo "vlm critic stopped"
  else
    rm -f "$PIDFILE"
    echo "vlm critic not running"
    return 0
  fi
  gone "$pid"
}

case "${1:---status}" in
  --start) start ;;
  --stop) stop ;;
  --restart) stop; start ;;
  --status) up && echo "vlm critic up on :$PORT" || echo "vlm critic down" ;;
  --logs) tail -f "$LOG" ;;
  --print-cmd) print_cmd ;;
  *) echo "usage: $0 --start|--stop|--restart|--status|--logs|--print-cmd"; exit 1 ;;
esac
