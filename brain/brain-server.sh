#!/usr/bin/env bash
# Control the cockpit's local brain (llama.cpp llama-server, CPU-only).
#   ./brain/brain-server.sh --start       launch detached + wait until it answers
#   ./brain/brain-server.sh --stop        stop it
#   ./brain/brain-server.sh --restart     stop, then start
#   ./brain/brain-server.sh --status      is it up?
#   ./brain/brain-server.sh --logs        tail the server log
#   ./brain/brain-server.sh --print-cmd   print the launch command; start nothing
#
# CPU-only. On the 5090 that was to keep the 32 GB card for ComfyUI renders,
# and 16 threads of a 32-core box push Qwen3-4B Q4_K_M at chat-friendly speeds.
# On the DGX Spark CPU placement saves no memory (the CPU's RAM IS the GPU's
# pool); it stays on the CPU because its anonymous pages can at least be
# swapped under a clip's peak, where a CUDA allocation cannot.
#
# THE SPARK BRANCH IS KEYED ON THE HARDWARE PROFILE, NOT ON `uname -m`
# (2026-09-26). With COCKPIT_HARDWARE_PROFILE=dgx-spark, which studio-ensure.sh
# refuses to start without and the Next unit pins, the 4B also gets
# `-cram 0`: llama.cpp's host prompt cache defaults to 8 GiB, and on the Spark
# it had filled ("cache size limit reached, removing oldest entry") and held
# about 7 of the 4B's 12.5 GiB, resident or in the 16 GiB swap it exhausted,
# inside the same pool the render peaks into. The cache only buys reuse speed;
# the answers are unchanged. BRAIN_CACHE_RAM=1024 keeps a small cache if Director
# chat latency matters more, 8192 restores llama.cpp's default. Since 2026-11-23
# the Spark 4B also runs `-np 1 -fa off` (one slot, flash attention off; see the
# Spark branch below and MEASURED_REFERENCE §8dr). Every other host, and an
# aarch64 box without the pin, launches exactly as before.
set -euo pipefail

BRAIN_DIR="${BRAIN_DIR:-$HOME/cockpit-brain}"
LLAMA_TAG="${LLAMA_TAG:-b9864}"
MODEL_FILE="${BRAIN_MODEL_FILE:-Qwen3-4B-Instruct-2507-Q4_K_M.gguf}"
PORT="${BRAIN_PORT:-8090}"
CTX="${BRAIN_CTX:-16384}"
if [ "${COCKPIT_HARDWARE_PROFILE:-}" = dgx-spark ]; then
  # Swept 2026-11-23 on an isolated copy (MEASURED_REFERENCE §8dr): 8 unpinned threads read and write exactly as 8
  # pinned to the X925 cores; 10 are 3-8% faster for 15% more CPU; 4 and 6 are proportionally slower; the A725 cores
  # take twice the CPU. Nothing reached the 30% that adoption needs, so 8, unpinned, stays. The same sweep found
  # what does set the speed: flash attention (`auto` is on here) and the four slots sharing one KV cache.
  #
  # -np 1 -fa off (adopted in code 2026-11-23, §8dr). On the copy, one slot with flash attention off cut a
  # 2,680-token full turn from 70.4 s to 26.5 s and take 7's 3,975-token turn from 124 s to 42.8 s:
  #   -fa off   llama.cpp's `auto` turns flash attention ON for this CPU build, and prompt reading then slows as the
  #             prompt grows (606 tokens at ~115 tok/s, 3,975 at ~34). Off, 3,975 read at 110-117 tok/s.
  #   -np 1     ONE SLOT. Left to `auto` llama-server opens four that share one 16,384-cell KV cache, and writing
  #             halves (23 to 12 tok/s) once another slot holds a prompt. With one slot it stays at 24-35 tok/s.
  #   Together they write at 15-33 tok/s: with flash attention off, writing slows as the context grows (32.5 tok/s
  #   after 606 tokens, 14.7 after 3,975), so a call that writes far more than it reads gains less (§8dr).
  # The cost: about 310 MiB more anonymous memory at peak, and every 4B caller now runs one at a time. They wait
  # in lib/brain/client.ts, which caps the chat server at its /props `total_slots`, so a caller's own timeout
  # starts only once it holds the slot, never while it queues.
  # REVERT: BRAIN_SLOTS= and BRAIN_FLASH_ATTN= (empty: llama.cpp's own defaults, the pre-2026-11-23 argv), then
  # `--restart`. The client caches the 4B's /props for the Next process: a restart through the System page's control
  # path (POST /api/system/service) makes it read them again; after one from a shell, restart Next.
  THREADS="${BRAIN_THREADS:-8}"
  CACHE_RAM="${BRAIN_CACHE_RAM:-0}"
  SLOTS="${BRAIN_SLOTS-1}"
  FLASH_ATTN="${BRAIN_FLASH_ATTN-off}"
else
  # 16 on the 5090 host. Spark STUDIO shares 20 ARM cores with Comfy — default 8.
  THREADS="${BRAIN_THREADS:-$( [ "$(uname -m)" = aarch64 ] && echo 8 || echo 16 )}"
  CACHE_RAM="${BRAIN_CACHE_RAM:-}"
  # Every other host launches exactly as before, whatever BRAIN_SLOTS or BRAIN_FLASH_ATTN say.
  SLOTS=""
  FLASH_ATTN=""
fi
LOG="${BRAIN_LOG:-$BRAIN_DIR/server.log}"
PIDFILE="${BRAIN_PIDFILE:-$BRAIN_DIR/server.pid}"
BIN="$BRAIN_DIR/llama-$LLAMA_TAG/llama-server"

# ONE argv for --start and --print-cmd, so what is printed is what runs.
LAUNCH_DIR="$BRAIN_DIR/llama-$LLAMA_TAG"
LAUNCH=(./llama-server
  -m "$BRAIN_DIR/models/$MODEL_FILE"
  --host 127.0.0.1 --port "$PORT"
  -c "$CTX" -t "$THREADS" --jinja)
if [ -n "$CACHE_RAM" ]; then LAUNCH+=(-cram "$CACHE_RAM"); fi
if [ -n "$SLOTS" ]; then LAUNCH+=(-np "$SLOTS"); fi
if [ -n "$FLASH_ATTN" ]; then LAUNCH+=(-fa "$FLASH_ATTN"); fi

STOP_WAIT_S="${BRAIN_STOP_WAIT_S:-30}"

up() { curl -sf -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; }

print_cmd() { printf 'cd %s && LD_LIBRARY_PATH=. %s\n' "$LAUNCH_DIR" "${LAUNCH[*]}"; }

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
# its port otherwise. `--restart` used to start one second after the kill,
# find the dying server still answering /health, say "already up" and start
# nothing, which left no server at all once the old one finished exiting (the
# VLM critic on the Spark, 2026-09-26, releasing 14 GiB of swapped cache).
gone() {
  local pid="${1:-}"
  for _ in $(seq 1 "$STOP_WAIT_S"); do
    if [ -n "$pid" ]; then running "$pid" || return 0; else up || return 0; fi
    sleep 1
  done
  echo "brain still running on :$PORT ${STOP_WAIT_S}s after it was stopped" >&2
  return 1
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
  if up; then echo "brain already up on :$PORT"; return; fi
  [ -x "$BIN" ] || { echo "missing $BIN — run ./brain/setup.sh first"; exit 1; }
  [ -s "$BRAIN_DIR/models/$MODEL_FILE" ] || { echo "missing model — run ./brain/setup.sh"; exit 1; }
  echo "starting brain (Qwen3-4B-Instruct, CPU x$THREADS, ctx $CTX${SLOTS:+, slots $SLOTS}${FLASH_ATTN:+, flash attention $FLASH_ATTN}${CACHE_RAM:+, prompt cache ${CACHE_RAM} MiB}) on :$PORT"
  # `exec`, so the pid recorded IS llama-server's and nothing is left holding
  # the caller's pipes. The old form, `( cd … && nohup … & echo $! >pidfile )`,
  # backgrounded the whole `cd && nohup` list: a wrapper shell held this
  # script's stdout and waited on the server for its whole life, so
  # `--start | sed` in studio-ensure.sh and a start from the System page never
  # returned once a brain actually started, and the pidfile named the wrapper
  # (planner-server.sh was fixed 2026-09-25; this one hung on the Spark
  # 2026-09-26).
  own_scope brain
  ( cd "$LAUNCH_DIR" && \
    LD_LIBRARY_PATH=. exec "${OWN_SCOPE[@]}" nohup "${LAUNCH[@]}" \
      </dev/null >"$LOG" 2>&1 ) &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do
    up && { echo "brain online — http://127.0.0.1:$PORT"; return; }
    sleep 1
  done
  echo "brain did not come up — check $LOG"; exit 1
}

stop() {
  local pid=""
  if started_alive; then
    pid="$(cat "$PIDFILE")"
    kill "$pid" && rm -f "$PIDFILE" && echo "brain stopped"
  elif pkill -f "llama-server.*--port $PORT" 2>/dev/null; then
    rm -f "$PIDFILE"
    echo "brain stopped"
  else
    rm -f "$PIDFILE"
    echo "brain not running"
    return 0
  fi
  gone "$pid"
}

case "${1:-}" in
  --start) start ;;
  --stop) stop ;;
  --restart) stop; start ;;
  --status) up && echo "brain UP on :$PORT" || echo "brain DOWN" ;;
  --logs) exec tail -f "$LOG" ;;
  --print-cmd) print_cmd ;;
  *) echo "usage: $0 --start|--stop|--restart|--status|--logs|--print-cmd"; exit 1 ;;
esac
