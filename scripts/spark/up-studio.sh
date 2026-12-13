#!/usr/bin/env bash
# Bring Spark STUDIO up. Never calls npm run dev (that boots ~/ComfyUI/start.sh).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
. "$REPO_DIR/scripts/studio-host.sh"
# shellcheck source=/dev/null
. "$REPO_DIR/scripts/security-notice.sh"
if [ "$(studio_host_id)" = "rtx5090" ]; then
  echo "✗ up-studio.sh is Spark-only. On the 5090 use ./cockpit-up.sh" >&2
  exit 1
fi
cd "$REPO_DIR"
# shellcheck source=/dev/null
set -a
[ -f .env.local ] && . ./.env.local
set +a
export ZB_COMFY_ROOT="${ZB_COMFY_ROOT:-${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}}"
export ZB_STUDIO_DIR="${ZB_STUDIO_DIR:-$(dirname "${COMFY_START:-$HOME/work/zb-studio/start-comfy.sh}")}"

ACTION="start"
for argument in "$@"; do
  case "$argument" in
    --vlm) ACTION="vlm" ;;
    --no-vlm) ACTION="no-vlm" ;;
    --check)
      export COMFY_DIR="${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}"
      exec node scripts/doctor.mjs --fast --public-alpha
      ;;
    --public-alpha|--full|--core) ;;
    *) echo "✗ Unknown up-studio argument: $argument" >&2; exit 2 ;;
  esac
done

# One owner for the start order (STUDIO mode → brain → picture reader → forensics → Comfy --gpu-only → Next).
# It checks what is already running, so re-running on a live studio is a no-op
# instead of a refused mode switch.
UP_ARGS=()
[ "$ACTION" = "vlm" ] && UP_ARGS+=(--vlm)
[ "$ACTION" = "no-vlm" ] && UP_ARGS+=(--no-vlm)
ZB_STUDIO_ROOT="$REPO_DIR" bash "$REPO_DIR/scripts/spark/studio-ensure.sh" up "${UP_ARGS[@]}"
# How to open it (installation lifecycle review, 2026-12-12): on the DGX itself, or through an SSH tunnel from another
# computer. The last line used to suggest `npm run studio:dgx`, a tool of the split development setup that a user
# working only on the DGX does not have.
echo
echo "  on this DGX: http://127.0.0.1:3000"
echo "  from another computer: ssh -N -L 3001:127.0.0.1:3000 <user>@<this DGX>, then open http://127.0.0.1:3001"
echo
zb_security_notice
