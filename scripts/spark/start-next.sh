#!/usr/bin/env bash
# Spark STUDIO Next cockpit. Loopback only. Starts without ComfyUI (a warning); start ComfyUI from the System page.
# Does not start SGLang, does not flip CODING/STUDIO, does not bind the LAN.
set -euo pipefail
ROOT="${ZB_STUDIO_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export NVM_DIR="${NVM_DIR:-${HOME:?}/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh"
  nvm use 22.22.2 >/dev/null
fi
cd "$ROOT"
# Next.js telemetry off (owner, 2026-11-23): `next dev` records and posts it unless this is set. `next start`
# records none; it is set for every Next this launcher runs so the unit's environment says so either way.
export NEXT_TELEMETRY_DISABLED=1
export COMFY_URL="${COMFY_URL:-http://127.0.0.1:8188}"
# Declared topology for this launcher's canonical managed endpoint, not PID proof.
# Custom URLs (including tunnel ports) require an explicit opt-in. Preserve 0.
if [ -z "${COMFY_MEMORY_SAME_HOST+x}" ]; then
  if [ "$COMFY_URL" = "http://127.0.0.1:8188" ]; then
    export COMFY_MEMORY_SAME_HOST=1
  else
    export COMFY_MEMORY_SAME_HOST=0
  fi
else
  export COMFY_MEMORY_SAME_HOST
fi
export COMFY_DIR="${COMFY_DIR:-${HOME:?}/work/zb-studio/ComfyUI}"
export COMFY_START="${COMFY_START:-${HOME:?}/work/zb-studio/start-comfy.sh}"
export COMFY_MODELS_DIR="${COMFY_MODELS_DIR:-${COMFY_DIR}/models}"
export COMFY_INPUT_DIR="${COMFY_INPUT_DIR:-${COMFY_DIR}/input}"
export COMFY_OUTPUT_DIR="${COMFY_OUTPUT_DIR:-${COMFY_DIR}/output}"
export START_BRAIN="${START_BRAIN:-0}"
export COCKPIT_HARDWARE_PROFILE="${COCKPIT_HARDWARE_PROFILE:-dgx-spark}"
if [ ! -f "$ROOT/.env.local" ]; then
  echo "ERROR: missing $ROOT/.env.local" >&2
  exit 1
fi
# A stopped ComfyUI no longer keeps Next down (2026-11-23). The System page's Stop really stops it now, and
# zb-studio-next.service has Restart=no, so refusing here would leave the studio and its System page down after any
# Next restart or deploy, with nothing left to press Start on. Next runs without ComfyUI: nothing renders, the
# System page reads ComfyUI as stopped, and its Start goes through the guardian.
if ! curl -sf -m 2 "$COMFY_URL/system_stats" >/dev/null; then
  echo "WARNING: ComfyUI is not up at $COMFY_URL; starting Next anyway. Start ComfyUI from the System page." >&2
fi
# PRODUCTION WHEN A BUILD IS READY (2026-09-15): `studio-ensure.sh deploy`
# builds into a slot and names it in .zb-next-slot. Dev mode compiled every
# route on first use after each push (11 s for one image), so dev is only the
# fallback before the first build, or when ZB_NEXT_MODE=dev asks for it.
slot="$(head -1 "$ROOT/.zb-next-slot" 2>/dev/null || true)"
if [ "${ZB_NEXT_MODE:-production}" != dev ] && [[ "$slot" =~ ^slot-[ab]$ ]] && [ -f "$ROOT/.next/$slot/BUILD_ID" ]; then
  export ZB_NEXT_DIST_DIR=".next/$slot"
  exec node --disable-warning=ExperimentalWarning \
    ./node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "${ZB_NEXT_PORT:-3000}"
fi
# Initial installs can build the ordinary .next directory before using slots.
if [ "${ZB_NEXT_MODE:-production}" != dev ] && [ -f "$ROOT/.next/BUILD_ID" ]; then
  exec node --disable-warning=ExperimentalWarning \
    ./node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "${ZB_NEXT_PORT:-3000}"
fi
exec node --disable-warning=ExperimentalWarning \
  ./node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port "${ZB_NEXT_PORT:-3000}"
