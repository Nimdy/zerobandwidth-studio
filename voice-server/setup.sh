#!/usr/bin/env bash
# Voice Designer setup — Kokoro-82M TTS (Apache-2.0), CPU-only, ~360MB total.
#   ./voice-server/setup.sh            install venv + model
#   ./voice-server/setup.sh --verify   report every dependency, change nothing
set -euo pipefail

VENV="${VOICE_VENV:-$HOME/cockpit-voice-venv}"
VOICE_HOME="${VOICE_HOME:-$HOME/.cockpit-voice}"
MODELS="${VOICE_MODEL_DIR:-$VOICE_HOME/models}"
BASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
miss() { printf '  \033[31m✗\033[0m %s\n' "$*"; }

verify() {
  local bad=0
  say "voice designer dependency check"
  command -v python3 >/dev/null 2>&1 && ok "python3 ($(python3 --version 2>&1 | cut -d' ' -f2))" || { miss "python3"; bad=1; }
  [ -x "$VENV/bin/python" ] && ok "venv ($VENV)" || { miss "venv — run ./voice-server/setup.sh"; bad=1; }
  "$VENV/bin/python" -c "import kokoro_onnx" 2>/dev/null && ok "kokoro-onnx" || { miss "kokoro-onnx (pip)"; bad=1; }
  "$VENV/bin/python" -c "import soundfile" 2>/dev/null && ok "soundfile" || { miss "soundfile (pip)"; bad=1; }
  [ -s "$MODELS/kokoro-v1.0.onnx" ] && ok "kokoro-v1.0.onnx ($(du -h "$MODELS/kokoro-v1.0.onnx" | cut -f1))" || { miss "kokoro-v1.0.onnx"; bad=1; }
  [ -s "$MODELS/voices-v1.0.bin" ] && ok "voices-v1.0.bin (54 base voices)" || { miss "voices-v1.0.bin"; bad=1; }
  return $bad
}

if [ "${1:-}" = "--verify" ]; then
  verify && { say "voice designer ready — ./voice-server/voice-server.sh --start"; exit 0; } || { say "missing pieces above — run ./voice-server/setup.sh"; exit 1; }
fi

say "1/3 python venv + packages (kokoro-onnx, soundfile — CPU only, no torch)"
[ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"
"$VENV/bin/pip" install --quiet --upgrade kokoro-onnx soundfile

say "2/3 model files (~355MB, Apache-2.0)"
mkdir -p "$MODELS"
[ -s "$MODELS/kokoro-v1.0.onnx" ] || curl -L --progress-bar -o "$MODELS/kokoro-v1.0.onnx" "$BASE/kokoro-v1.0.onnx"
[ -s "$MODELS/voices-v1.0.bin" ] || curl -L --progress-bar -o "$MODELS/voices-v1.0.bin" "$BASE/voices-v1.0.bin"

say "3/3 verify"
verify
say "done — start it with ./voice-server/voice-server.sh --start (or the System page)"
