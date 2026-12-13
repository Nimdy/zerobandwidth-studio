#!/usr/bin/env bash
# One-shot setup for the cockpit BRAIN: a local llama.cpp server running
# Qwen3-4B-Instruct on CPU (never touches the GPU — renders keep the 5090).
# Existing files are reused only after SHA-256 verification; drift is preserved.
#
#   ./brain/setup.sh                 install pinned runtime + chat model
#   ./brain/setup.sh --plan          show paths/locks, change nothing
#   ./brain/setup.sh --verify        verify local bytes, no writes/network
#   ./brain/setup.sh --runtime-only  install only the small CPU runtime
#   ./brain/setup.sh --start         install, then explicitly start the brain
#
# Layout it creates:
#   ~/cockpit-brain/llama-<tag>/            llama.cpp prebuilt binaries
#   ~/cockpit-brain/models/<model>.gguf     the chat model (~2.4GB)
#
# Note: the qwen_3_4b.safetensors in the ComfyUI model library is Z-Image's
# TEXT ENCODER (no lm_head) — it cannot chat. This GGUF is the chat-tuned
# sibling of the same model family.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
START_AFTER=0
OPTIONS=()
for argument in "$@"; do
  case "$argument" in
    --start) START_AFTER=1 ;;
    --plan|--verify|--runtime-only) OPTIONS+=("$argument") ;;
    *) echo "Unknown setup argument: $argument" >&2; exit 2 ;;
  esac
done
if [ "$START_AFTER" = 1 ] && [ "${#OPTIONS[@]}" -gt 0 ]; then
  echo "--start cannot be combined with plan, verify or runtime-only." >&2
  exit 2
fi
"${PYTHON_BIN:-python3}" "$HERE/install-artifacts.py" chat "${OPTIONS[@]}"
if [ "$START_AFTER" = 1 ]; then exec "$HERE/brain-server.sh" --start; fi
