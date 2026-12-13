#!/usr/bin/env bash
# Spark Comfy launch. Loopback only. Do not start this in CODING.
#
# ZB_COMFY_VRAM_POLICY=studio  (Studio default) --gpu-only, models stay on GB10
# ZB_COMFY_VRAM_POLICY=d0      5090-style --lowvram, the D0 control experiment
# ZB_COMFY_VRAM_POLICY=d1      D0 flags without --lowvram (still disables dynamic VRAM)
set -euo pipefail
ROOT="${ZB_COMFY_ROOT:-${HOME:?}/work/zb-studio/ComfyUI}"
POLICY="${ZB_COMFY_VRAM_POLICY:-studio}"
cd "$ROOT"
# shellcheck source=/dev/null
source "$ROOT/venv/bin/activate"
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
export TRITON_PTXAS_PATH="${TRITON_PTXAS_PATH:-/usr/local/cuda/bin/ptxas}"
# Hugging Face telemetry off for every library in ComfyUI's process (2026-11-23; the unit sets it too). It stops
# huggingface_hub's telemetry requests and trims its user agent. It does not stop a download a node asks for:
# HF_HUB_OFFLINE=1 would, and is deliberately not set (SECURITY.md, "What leaves the machine").
export HF_HUB_DISABLE_TELEMETRY=1
export LD_LIBRARY_PATH="$(echo "$ROOT"/venv/lib/python*/site-packages/nvidia/*/lib | tr ' ' ':')${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

flags=(
  --listen 127.0.0.1
  --port 8188
  --disable-cuda-malloc
)
if [ "$POLICY" = studio ]; then
  flags+=(--gpu-only)
elif [ "$POLICY" = d0 ]; then
  flags+=(--lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3)
elif [ "$POLICY" = d1 ]; then
  flags+=(--disable-pinned-memory --disable-dynamic-vram --reserve-vram 3)
else
  echo "ERROR: ZB_COMFY_VRAM_POLICY must be studio, d0, or d1, got $POLICY" >&2
  exit 1
fi
# NO --enable-cors-header (owner's security decision, 2026-11-23). In ComfyUI that flag REPLACES its own origin
# check, which answers 403 to a browser's cross-site request and to an Origin that does not match a loopback Host;
# with the flag, any page open in a browser on this machine could queue a workflow on POST /prompt. No Studio page
# calls ComfyUI from the browser, and the cockpit's server-side fetch and WebSocket send no Origin, so they pass.
# The RTX 5090's start.sh keeps the flag: that lane is frozen (SECURITY.md, "Known gaps").
#
# NO PARTNER NODES (2026-11-23). ComfyUI's partner (paid API) nodes call outside services when a workflow names one,
# and no shipped template, Lab package or graph the code builds names one (checked 2026-11-23 against the 350 node
# ids ComfyUI v0.45.0's comfy_api_nodes define). The flag exists from v0.45; the v0.34 install kept for rollback
# refuses an argument it does not know and would not start, so the flag goes only to a ComfyUI that declares it.
if grep -qF -- '"--disable-partner-nodes"' "$ROOT/comfy/cli_args.py" 2>/dev/null; then
  flags+=(--disable-partner-nodes)
else
  echo "NOTE: this ComfyUI does not know --disable-partner-nodes; its partner nodes load" >&2
fi

printf 'EXEC: python main.py %s\n' "${flags[*]}" >&2
printf 'ZB_COMFY_VRAM_POLICY=%s\n' "$POLICY" >&2
exec python main.py "${flags[@]}" "$@"
