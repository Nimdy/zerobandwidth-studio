#!/usr/bin/env bash
# Stop everything: dev server + ComfyUI + brain + VLM. The inverse of
# cockpit-up.sh. Safe to run anytime; each stop is best-effort.
cd "$(dirname "$0")"

# Spark STUDIO runs as user systemd units; stop those instead (never on the 5090).
if [ -r "./scripts/studio-host.sh" ]; then
  # shellcheck source=/dev/null
  . "./scripts/studio-host.sh"
  if [ "$(studio_host_id)" = "dgx-spark" ]; then
    exec bash ./scripts/spark/studio-ensure.sh down "$@"
  fi
fi
echo "▸ stopping cockpit dev server"
pkill -f "next dev" 2>/dev/null || true
pkill -f "dev-with-comfy" 2>/dev/null || true
echo "▸ stopping ComfyUI"
./ComfyUI/comfyui-server.sh --stop 2>/dev/null || true
echo "▸ stopping brain"
./brain/brain-server.sh --stop 2>/dev/null || true
echo "▸ stopping VLM critic"
./brain/vlm-server.sh --stop 2>/dev/null || true
echo "✓ studio down"
