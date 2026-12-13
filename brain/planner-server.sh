#!/usr/bin/env bash
# Control the Director's planner brain (llama.cpp llama-server; the CUDA build
# when it is installed, the CPU build otherwise — see PLANNER_GPU below).
#   ./brain/planner-server.sh --start       launch detached + wait until it answers
#   ./brain/planner-server.sh --stop        stop it
#   ./brain/planner-server.sh --restart     stop, then start
#   ./brain/planner-server.sh --status      is it up?
#   ./brain/planner-server.sh --logs        follow the server log, across restarts
#   (the log is the latest start's; the starts before it are kept beside it,
#   planner-server.log.1 the most recent, up to .5: PLANNER_LOG_KEEP)
#   ./brain/planner-server.sh --print-cmd   print the launch command; start nothing
#
# DGX SPARK ONLY. Qwen3.6-35B-A3B (UD-Q4_K_M), a reasoning model, holds about
# 21 GB of the Spark's unified memory. Residency is by phase (owner decision
# D6, 2026-09-24): resident through the board gate, released for stills and
# clips, which need no brain.
#
# THE GUARDIAN ENFORCES THAT, SINCE 2026-09-25 (lib/projects/planner-residency.ts).
# It was left up under the first 22B two-stage clip that day and ComfyUI was
# OOM-killed two minutes in: a clip peaks near 85 GB of 121 without it. Now the
# cockpit runs this script itself: a still or a clip calls --stop before its
# model loads (after waiting for a planning pass in flight, never cutting one
# off), and a planning pass calls --start only when nothing is running or
# queued on the GPU ledger.
#
# EVERY START OBEYS THAT LEDGER RULE, BY HAND TOO. The --stop before the next
# load cannot reach a clip that is ALREADY rendering: a planner started under
# it maps 21 GB onto the clip's peak and can OOM-kill ComfyUI all the same.
# So --start run by hand first asks the cockpit (GET $COCKPIT_URL/api/system,
# field plannerStartRefusal) and refuses while anything is rendering or
# queued, or when the cockpit does not answer. The cockpit's own starts have
# already asked in process and pass PLANNER_GUARDIAN_CHECKED=1; set it by hand
# only when you know nothing can be rendering. A start that has not come up
# within PLANNER_START_WAIT_S (180 s) is STOPPED, never left mapping a 21 GB
# model that nothing is watching; the guardian also treats a planner still
# loading (/health 503) as resident and stops it before a load. Started
# from the cockpit it runs in a transient scope of its own, not in
# zb-studio-next.service's cgroup (own_scope below, since 2026-09-27), so a
# Next restart (--sync, --deploy) leaves it running; the guardian still
# releases it before the next still or clip, by its process. While it is
# down and cannot be started, a planner call fails as "not running" rather
# than falling back to the 4B. The 4B chat brain (brain-server.sh, :8090) is
# unaffected.
#
# -np 1: the planner writes one pass at a time (the planning runner is
# sequential), so its whole 65,536-token context belongs to that pass.
# -t 12: the design's starting thread split on the Spark's 20 cores (35B 12,
# 4B 4, VLM 4; design §3.1), to be re-measured under H16b. The hand-started
# A/B server of 2026-09-24 ran -t 16. It only matters with PLANNER_GPU=0: the
# CPU brains (4B 8, VLM 10 on the Spark) plus 12 are then 30 threads on 20
# cores, the oversubscription behind the 600 s cancels of 2026-09-23/24.
#
# -cram 1024 WITH COCKPIT_HARDWARE_PROFILE=dgx-spark (2026-09-26): llama.cpp's
# host prompt cache defaults to 8 GiB, held in the unified pool the renders
# peak into. One slot already reuses the previous pass's prefix from its own
# KV, so a small cache is all a sequential planner can use. PLANNER_CACHE_RAM
# sets another size (8192 is llama.cpp's default). Keyed on the profile, not on
# `uname -m`; a start anywhere else launches exactly as before.
set -euo pipefail

BRAIN_DIR="${BRAIN_DIR:-$HOME/cockpit-brain}"
LLAMA_TAG="${LLAMA_TAG:-b9864}"
MODEL_FILE="${PLANNER_MODEL_FILE:-Qwen3.6-35B-A3B-UD-Q4_K_M.gguf}"
MODEL_PATH="${PLANNER_MODEL_PATH:-$BRAIN_DIR/models/$MODEL_FILE}"
PORT="${PLANNER_PORT:-8092}"
CTX="${PLANNER_CTX:-65536}"
SLOTS="${PLANNER_SLOTS:-1}"
THREADS="${PLANNER_THREADS:-12}"
LOG="${PLANNER_LOG:-$BRAIN_DIR/planner-server.log}"
# Each start writes a fresh log, so "exited while starting" quotes this start's
# error and never an older one; the previous starts' logs are kept beside it as
# $LOG.1 (the last) to $LOG.$LOG_KEEP. Each start used to overwrite the log, so
# a failed start's log did not survive the guardian's retry seconds later
# (2026-11-23).
LOG_KEEP="${PLANNER_LOG_KEEP:-5}"
case "$LOG_KEEP" in ''|*[!0-9]*) LOG_KEEP=5 ;; esac
PIDFILE="${PLANNER_PIDFILE:-$BRAIN_DIR/planner-server.pid}"
BIN="$BRAIN_DIR/llama-$LLAMA_TAG/llama-server"
# THE GPU BUILD WHEN IT IS THERE (owner, 2026-09-25: "planner on the GPU").
# The same release built with CUDA (sm_121) decodes at 68.7 tok/s against 16
# on the CPU build. The guardian releases the planner before every still and
# clip load and starts it only on an idle ledger, so it never shares the GPU
# with a render. PLANNER_GPU=0 keeps the CPU build.
GPU_BIN="$BRAIN_DIR/src/llama.cpp-$LLAMA_TAG/build-cuda/bin/llama-server"
if [ "${PLANNER_GPU:-1}" = 1 ] && [ -x "$GPU_BIN" ]; then
  BIN="$GPU_BIN"; OFFLOAD=(-ngl 99); DEVICE="GPU"
else
  OFFLOAD=(); DEVICE="CPU x${PLANNER_THREADS:-12}"
fi
if [ "${COCKPIT_HARDWARE_PROFILE:-}" = dgx-spark ]; then
  CACHE_RAM="${PLANNER_CACHE_RAM:-1024}"
else
  CACHE_RAM="${PLANNER_CACHE_RAM:-}"
fi
# ONE argv for --start and --print-cmd, so what is printed is what runs.
LAUNCH=(./llama-server
  -m "$MODEL_PATH"
  --host 127.0.0.1 --port "$PORT"
  -c "$CTX" -np "$SLOTS" -t "$THREADS" --jinja "${OFFLOAD[@]}")
if [ -n "$CACHE_RAM" ]; then LAUNCH+=(-cram "$CACHE_RAM"); fi
COCKPIT_URL="${COCKPIT_URL:-http://127.0.0.1:3000}"
# A 21 GB model takes longer to map than the 4B; allow three minutes.
START_WAIT_S="${PLANNER_START_WAIT_S:-180}"
STOP_WAIT_S="${PLANNER_STOP_WAIT_S:-30}"

up() { curl -sf -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; }

print_cmd() { printf 'cd %s && LD_LIBRARY_PATH=. %s\n' "$(dirname "$BIN")" "${LAUNCH[*]}"; }

# The llama-server this script started, alive: answering, or still mapping its
# model. Its command line is read so a reused pid is never taken for it.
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
# its port otherwise. `--restart` started one second after the kill, and a
# dying server still answering /health then made it say "already up" and start
# nothing (found on the VLM critic, 2026-09-26; the same shape here).
gone() {
  local pid="${1:-}"
  for _ in $(seq 1 "$STOP_WAIT_S"); do
    if [ -n "$pid" ]; then running "$pid" || return 0; else up || return 0; fi
    sleep 1
  done
  echo "planner brain still running on :$PORT ${STOP_WAIT_S}s after it was stopped" >&2
  return 1
}

# The first error line a dead server left in its log, else its last line.
died_with() {
  local line=""
  line="$(grep -m 1 -i 'error' "$LOG" 2>/dev/null)" || line=""
  [ -n "$line" ] || line="$(tail -n 1 "$LOG" 2>/dev/null)" || line=""
  printf '%s' "${line:-no log at $LOG}" | cut -c1-240
}

# Moves the last start's log to $LOG.1, shifting the older ones up and dropping
# the oldest past LOG_KEEP. LOG_KEEP=0 keeps none: the launch overwrites the log,
# as every start did before. Only a regular file is moved: PLANNER_LOG=/dev/null
# must never be renamed. A start never depends on it (see the caller).
keep_last_log() {
  local keep=$((10#$LOG_KEEP)) i
  [ -f "$LOG" ] && [ "$keep" -ge 1 ] || return 0
  rm -f "$LOG.$keep"
  for ((i = keep - 1; i >= 1; i--)); do
    if [ -e "$LOG.$i" ]; then mv -f "$LOG.$i" "$LOG.$((i + 1))"; fi
  done
  mv -f "$LOG" "$LOG.1"
}

# Ask the cockpit's guardian whether a start is safe now (see the header).
guardian_allows_start() {
  if [ "${PLANNER_GUARDIAN_CHECKED:-0}" = 1 ]; then return 0; fi
  local answer status=0
  answer="$(curl -sf -m 20 "$COCKPIT_URL/api/system" 2>/dev/null | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(2)
if not isinstance(d, dict) or "plannerStartRefusal" not in d:
    sys.exit(2)
if d["plannerStartRefusal"]:
    print(d["plannerStartRefusal"])
    sys.exit(1)
' 2>/dev/null)" || status=$?
  case "$status" in
    0) return 0 ;;
    1) echo "$answer"; return 1 ;;
    *) echo "planner brain not started: could not ask the cockpit at $COCKPIT_URL whether a still or a clip is rendering, and a 21 GB start under a clip can OOM-kill ComfyUI. Start it from the System page, or set PLANNER_GUARDIAN_CHECKED=1 if you know nothing can be rendering."
       return 1 ;;
  esac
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
  if up; then echo "planner brain already up on :$PORT"; return; fi
  # The 5090 host is out of scope for this lane (owner, 2026-09-22) and its
  # 64 GB of host RAM is what a clip render already peaks into.
  if [ "$(uname -m)" != aarch64 ] && [ "${PLANNER_ALLOW_NON_SPARK:-0}" != 1 ]; then
    echo "the planner brain is a DGX Spark service; set PLANNER_ALLOW_NON_SPARK=1 to start it here anyway"; exit 1
  fi
  [ -x "$BIN" ] || { echo "missing $BIN — run ./brain/setup.sh first"; exit 1; }
  [ -s "$MODEL_PATH" ] || { echo "missing model $MODEL_PATH — set PLANNER_MODEL_FILE or PLANNER_MODEL_PATH"; exit 1; }
  if started_alive; then
    # Already mapping its model (/health says 503 until it is done): wait for
    # that one rather than start a second and lose its pid.
    echo "planner brain already loading on :$PORT (pid $(cat "$PIDFILE")); waiting for it"
  else
    guardian_allows_start || exit 1
    # Best effort, and quiet: a log that cannot be moved (a read-only directory,
    # or another start rotating at the same moment) is overwritten as before.
    # Under `set -e` a failed mv here exited before the launch line, which the
    # guardian reads as a script refusal that no retry helps.
    keep_last_log 2>/dev/null || echo "planner brain: the last start's log could not be kept; this start overwrites $LOG"
    echo "starting planner brain (Qwen3.6-35B-A3B, $DEVICE, ctx $CTX, slots $SLOTS${CACHE_RAM:+, prompt cache ${CACHE_RAM} MiB}) on :$PORT"
    # `exec`, so the pid recorded IS llama-server's. The old form,
    # `( cd … && nohup ./llama-server … & echo $! >pidfile )`, backgrounded the
    # whole `cd && nohup` list: $! was a wrapper subshell, --stop killed only
    # that wrapper and reported "stopped" while the 21 GB server ran on, and
    # the wrapper held this script's stdout open, so a start run from the
    # cockpit (execFile) waited out its 240 s timeout (measured 2026-09-25).
    own_scope planner
    ( cd "$(dirname "$BIN")" && \
      LD_LIBRARY_PATH=. exec "${OWN_SCOPE[@]}" nohup "${LAUNCH[@]}" \
        </dev/null >"$LOG" 2>&1 ) &
    echo $! >"$PIDFILE"
  fi
  local pid=""
  pid="$(cat "$PIDFILE" 2>/dev/null)" || pid=""
  for _ in $(seq 1 "$START_WAIT_S"); do
    up && { echo "planner brain online — http://127.0.0.1:$PORT"; return; }
    # A server that dies while it loads is said at once, with its own error
    # (2026-11-20: "CUDA error: out of memory" in ggml_cuda_init, twelve
    # seconds after an LTX Run, with ComfyUI still holding 48 GB). Waiting out
    # the whole START_WAIT_S for a process that is gone only delays the
    # cockpit's guardian, which empties ComfyUI and starts it once more.
    if [ -n "$pid" ] && ! running "$pid"; then
      rm -f "$PIDFILE"
      echo "planner brain exited while starting: $(died_with)"; exit 1
    fi
    sleep 1
  done
  # A start that gives up must not leave a 21 GB model mapping behind it,
  # finishing under whatever the GPU is doing by then with nothing watching.
  stop || true
  echo "planner brain did not come up within ${START_WAIT_S}s and was stopped — check $LOG"; exit 1
}

stop() {
  local pid=""
  if started_alive; then
    pid="$(cat "$PIDFILE")"
    kill "$pid" && rm -f "$PIDFILE" && echo "planner brain stopped"
  elif pkill -f "llama-server.*--port $PORT" 2>/dev/null; then
    echo "planner brain stopped"
  else
    echo "planner brain not running"
    return 0
  fi
  gone "$pid"
}

case "${1:-}" in
  --start) start ;;
  --stop) stop ;;
  --restart) stop; start ;;
  --status) up && echo "planner brain UP on :$PORT" || echo "planner brain DOWN" ;;
  # -F, by name: each start moves the old log to $LOG.1, and `tail -f` follows
  # the file it opened, so it would go on showing the moved log in silence.
  --logs) exec tail -F "$LOG" ;;
  --print-cmd) print_cmd ;;
  *) echo "usage: $0 --start|--stop|--restart|--status|--logs|--print-cmd"; exit 1 ;;
esac
