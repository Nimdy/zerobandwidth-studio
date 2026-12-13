#!/usr/bin/env bash
# Explicit CODING ↔ STUDIO mode on DGX Spark. Fail closed. Never called by DSH.
#
#   ./mode.sh status
#   ./mode.sh studio
#   ./mode.sh coding
#
# STUDIO means SGLang is down and MemAvailable cleared the floor.
# It does not start Comfy. CODING starts qwen38-sglang and waits for /v1/models.
# Do not query nvidia-smi GPU memory capacity: GB10 reports N/A.
#
# CODING is optional: on a machine without the SGLang system unit, STUDIO skips it and CODING refuses.
# Where it exists, Spark systemd is system-level with Restart=always. The operator account needs:
#   <operator> ALL=(root) NOPASSWD: /usr/bin/systemctl stop qwen38-sglang, /usr/bin/systemctl start qwen38-sglang, /usr/bin/systemctl restart qwen38-sglang, /usr/bin/systemctl is-active qwen38-sglang
set -euo pipefail

STATE_DIR="${ZB_STUDIO_STATE_DIR:-${HOME:?}/.config/zb-studio}"
MODE_FILE="$STATE_DIR/mode"
LOCK_FILE="$STATE_DIR/mode.lock"
MIN_STUDIO_MEM_KIB="${ZB_STUDIO_MIN_MEM_KIB:-$((64 * 1024 * 1024))}"
SGLANG_UNIT="${ZB_SGLANG_UNIT:-qwen38-sglang}"
SGLANG_CONTAINER="${ZB_SGLANG_CONTAINER:-qwen38-sglang}"
MODELS_URL="${ZB_SGLANG_MODELS_URL:-http://127.0.0.1:8000/v1/models}"
API_KEY_FILE="${ZB_SGLANG_API_KEY_FILE:-${HOME:?}/.config/qwen38/api-key}"
COMFY_HEALTH="${ZB_COMFY_HEALTH_URL:-http://127.0.0.1:8188/system_stats}"
WAIT_SECS="${ZB_MODE_WAIT_SECS:-600}"

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

acquire_lock() {
  mkdir -p "$STATE_DIR"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    die "MODE_IN_PROGRESS: another CODING/STUDIO transition holds the lock"
  fi
}

mem_available_kib() {
  awk '/^MemAvailable:/ {print $2; exit}' /proc/meminfo
}

sglang_container_up() {
  docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$SGLANG_CONTAINER"
}

comfy_up() {
  curl -sf -m 2 "$COMFY_HEALTH" >/dev/null 2>&1
}

read_mode() {
  if [ -f "$MODE_FILE" ]; then
    awk 'NR==1{print; exit}' "$MODE_FILE"
  else
    echo unknown
  fi
}

write_mode() {
  mkdir -p "$STATE_DIR"
  local tmp
  tmp="$(mktemp "$STATE_DIR/.mode.XXXXXX")"
  printf '%s\n%s\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$MODE_FILE"
}

# Is the CODING model's system unit installed on this machine at all? A fresh DGX has no such unit (it is one
# operator's coding stack, not part of the Studio). Stopping a unit that does not exist still asks polkit, and in a
# terminal polkit prompts for the account's password (measured 2026-12-12: "Authentication is required to stop
# 'qwen38-sglang.service'"), so STUDIO never touches a unit that is not there, and never asks for a password.
sglang_unit_installed() {
  command -v systemctl >/dev/null 2>&1 && systemctl cat "$SGLANG_UNIT" >/dev/null 2>&1
}

stop_sglang() {
  if sglang_unit_installed; then
    if sudo -n systemctl stop "$SGLANG_UNIT" 2>/dev/null; then
      :
    else
      systemctl stop --no-ask-password "$SGLANG_UNIT" 2>/dev/null || true
    fi
  fi
  docker rm -f "$SGLANG_CONTAINER" >/dev/null 2>&1 || true
}

start_sglang() {
  sglang_unit_installed || die "no $SGLANG_UNIT unit on this machine: CODING mode needs that SGLang system unit (it is not part of the Studio)"
  if sudo -n systemctl start "$SGLANG_UNIT" 2>/dev/null; then
    return 0
  fi
  systemctl start --no-ask-password "$SGLANG_UNIT" 2>/dev/null && return 0
  die "cannot start $SGLANG_UNIT (need systemd permission)"
}

models_ok() {
  local key=""
  if [ -r "$API_KEY_FILE" ]; then
    key="$(tr -d '\n' < "$API_KEY_FILE")"
  fi
  local code
  code="$(curl -sS -m 8 -o /dev/null -w '%{http_code}' \
    ${key:+-H "Authorization: Bearer $key"} \
    "$MODELS_URL" 2>/dev/null || echo 000)"
  [ "$code" = "200" ]
}

cmd_status() {
  local mode avail
  mode="$(read_mode)"
  avail="$(mem_available_kib || echo 0)"
  printf 'mode=%s\n' "$mode"
  printf 'memAvailableKiB=%s\n' "$avail"
  printf 'sglangContainer=%s\n' "$(sglang_container_up && echo up || echo down)"
  printf 'comfy=%s\n' "$(comfy_up && echo up || echo down)"
  printf 'models=%s\n' "$(models_ok && echo ok || echo down)"
}

cmd_studio() {
  acquire_lock
  if comfy_up; then
    die "Comfy already answering; refuse to overlap a second generation owner"
  fi
  stop_sglang
  local i=0 avail
  while [ "$i" -lt "$WAIT_SECS" ]; do
    if sglang_container_up; then
      sleep 1
      i=$((i + 1))
      continue
    fi
    avail="$(mem_available_kib || echo 0)"
    if [ "$avail" -ge "$MIN_STUDIO_MEM_KIB" ]; then
      write_mode studio
      printf 'STUDIO ready memAvailableKiB=%s\n' "$avail"
      return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  die "STUDIO_MODE_FAILED: SGLang did not release ${MIN_STUDIO_MEM_KIB} KiB MemAvailable"
}

# The ComfyUI unit restarts itself after a crash (write-comfy-unit.sh), so a
# ComfyUI that is not answering may be twenty seconds from answering again.
comfy_unit_pending() {
  command -v systemctl >/dev/null 2>&1 || return 1
  case "$(systemctl --user show -p ActiveState --value zb-comfy.service 2>/dev/null)" in
    active|activating|reloading) return 0 ;;
    *) return 1 ;;
  esac
}

# The Studio's own app (Next) answering means the Studio is active (owner, 2026-11-29): leave it through
# `studio-ensure.sh down --coding`, which refuses while authorized work is queued or running.
studio_next_up() { curl -sf -m 5 "${ZB_NEXT_URL:-http://127.0.0.1:3000}/api/health" >/dev/null 2>&1; }

cmd_coding() {
  acquire_lock
  if studio_next_up; then
    die "STUDIO_UP: the Studio is active; leave it with studio-ensure.sh down --coding (it refuses while work is queued or running)"
  fi
  if comfy_up; then
    die "COMFY_STILL_UP: stop Studio generation before restoring CODING"
  fi
  if comfy_unit_pending; then
    die "COMFY_RESTARTING: the ComfyUI unit is active or waiting to restart; stop it (npm run studio:dgx:stop) before restoring CODING"
  fi
  start_sglang
  local i=0
  while [ "$i" -lt "$WAIT_SECS" ]; do
    if models_ok; then
      write_mode coding
      printf 'CODING ready /v1/models=200\n'
      return 0
    fi
    sleep 2
    i=$((i + 2))
  done
  die "CODING_MODE_FAILED: /v1/models did not become healthy"
}

case "${1:-status}" in
  status) cmd_status ;;
  studio) cmd_studio ;;
  coding) cmd_coding ;;
  *) die "usage: $0 status|studio|coding" ;;
esac
