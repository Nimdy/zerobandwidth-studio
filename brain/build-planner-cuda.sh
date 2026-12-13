#!/usr/bin/env bash
# Build the GPU (CUDA) llama-server the Director's planner uses on a DGX Spark (2026-12-02; it was built by hand
# before and no repository file recorded how). brain/planner-server.sh runs this build when it exists and the CPU
# build from brain/setup.sh otherwise (PLANNER_GPU=0 forces the CPU build). Measured: 68.7 tok/s against 16 on CPU.
#
#   bash brain/build-planner-cuda.sh --plan     read-only
#   bash brain/build-planner-cuda.sh            clone llama.cpp at the pinned tag, build llama-server with CUDA (sm_121)
#   bash brain/build-planner-cuda.sh --check    verify an existing build; no writes
#
# Source: ggml-org/llama.cpp tag b9864 at commit b5315e16 (the same release as brain/artifacts.json's CPU runtime).
# Output: $BRAIN_DIR/src/llama.cpp-b9864/build-cuda/bin/llama-server. Needs the CUDA toolkit (/usr/local/cuda/bin/nvcc),
# cmake and a C++ compiler; compiles on the CPU (about 10-20 minutes) and never starts a server or touches the GPU.
# llama-server always embeds llama.cpp's web UI. With -DLLAMA_BUILD_UI=OFF it is not built with npm; the prebuilt UI
# of the SAME release is fetched (and checked against its published SHA-256) by llama.cpp's own script. The release
# is named explicitly (HF_UI_VERSION): a shallow clone has no tag history, so the build number would read as 1 and
# ask for a UI version that does not exist.
set -euo pipefail
BRAIN_DIR="${BRAIN_DIR:-$HOME/cockpit-brain}"
TAG=b9864
COMMIT=b5315e16e0c3d19707d4a3e3a9f727f1141d2282
URL=https://github.com/ggml-org/llama.cpp.git
SRC="$BRAIN_DIR/src/llama.cpp-$TAG"
BIN="$SRC/build-cuda/bin/llama-server"
NVCC="${CUDACXX:-/usr/local/cuda/bin/nvcc}"
MODE=build
case "${1:-}" in --plan) MODE=plan ;; --check) MODE=check ;; '') ;; *) echo "unknown argument: $1" >&2; exit 2 ;; esac
[ "$(uname -m)" = aarch64 ] || { echo 'the CUDA planner build is for the DGX Spark (aarch64, sm_121)' >&2; exit 2; }

check() {
  [ -x "$BIN" ] || { echo "no CUDA llama-server at $BIN"; return 1; }
  [ "$(git -C "$SRC" rev-parse HEAD 2>/dev/null)" = "$COMMIT" ] || { echo "source is not at $COMMIT ($TAG)"; return 1; }
  grep -q '^GGML_CUDA:BOOL=ON$' "$SRC/build-cuda/CMakeCache.txt" || { echo "build is not a CUDA build"; return 1; }
  echo "planner CUDA build: OK ($TAG $COMMIT, $BIN)"
}
if [ "$MODE" = plan ]; then
  printf 'PLAN ONLY\nsource=%s @ %s (%s)\nbuild=%s\nnvcc=%s\n' "$URL" "$COMMIT" "$TAG" "$BIN" "$NVCC"
  [ -x "$NVCC" ] || echo "MISSING CUDA compiler at $NVCC"
  command -v cmake >/dev/null || echo 'MISSING cmake'
  [ -e "$SRC" ] && echo "existing $SRC will be checked, not replaced" || echo "$SRC will be created"
  exit 0
fi
if [ "$MODE" = check ]; then check; exit; fi
[ -x "$NVCC" ] || { echo "no CUDA compiler at $NVCC" >&2; exit 2; }
if [ -e "$SRC" ]; then
  [ "$(git -C "$SRC" rev-parse HEAD 2>/dev/null)" = "$COMMIT" ] || { echo "$SRC exists at another commit; preserved, move it aside to rebuild" >&2; exit 2; }
else
  mkdir -p "$BRAIN_DIR/src"
  git clone --quiet --depth 1 --branch "$TAG" "$URL" "$SRC"
  [ "$(git -C "$SRC" rev-parse HEAD)" = "$COMMIT" ] || { echo "tag $TAG does not resolve to $COMMIT; refusing" >&2; exit 2; }
fi
export CUDA_VISIBLE_DEVICES="" HF_UI_VERSION="$TAG"
cmake -S "$SRC" -B "$SRC/build-cuda" -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=121 \
  -DCMAKE_CUDA_COMPILER="$NVCC" -DBUILD_SHARED_LIBS=ON -DGGML_NATIVE=ON -DLLAMA_CURL=OFF -DLLAMA_BUILD_UI=OFF > "$BRAIN_DIR/cuda-build.log" 2>&1
cmake --build "$SRC/build-cuda" --config Release --target llama-server -j "$(nproc)" >> "$BRAIN_DIR/cuda-build.log" 2>&1
check
