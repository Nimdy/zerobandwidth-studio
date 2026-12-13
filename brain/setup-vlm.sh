#!/usr/bin/env bash
# One-shot setup for the VLM CRITIC: Qwen3-VL-8B on llama.cpp, CPU-only —
# reviews rendered keyframes (score + named problems) and answers the binary
# mouth-visibility gate for lip-sync shots. The render QA gate degrades
# gracefully when this server is down, but retakes get much smarter with it.
# Existing artifacts are SHA-256 checked; mismatched bytes are never overwritten.
#
#   ./brain/setup-vlm.sh            install pinned runtime + model + projector
#   ./brain/setup-vlm.sh --plan     show locked artifacts, no writes/network
#   ./brain/setup-vlm.sh --verify   verify local bytes, no writes/network
#   ./brain/setup-vlm.sh --start    install, then explicitly start the critic
#
# Reuses the llama.cpp runtime installed by ./brain/setup.sh (same tag).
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
"${PYTHON_BIN:-python3}" "$HERE/install-artifacts.py" vlm "${OPTIONS[@]}"
if [ "$START_AFTER" = 1 ]; then exec "$HERE/vlm-server.sh" --start; fi
