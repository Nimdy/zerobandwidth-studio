#!/usr/bin/env bash
# DGX Spark app-side audio/QA environment (the interpreter COCKPIT_PYTHON names, by
# default ~/cockpit-audio-venv): inspection instruments, OCR, song
# and beat measurement, the bundled ffmpeg, Demucs and faster-whisper.
#
#   setup-qa.sh --plan       read-only: what an install would do
#   setup-qa.sh --check      read-only: verify an installed environment
#   setup-qa.sh [--replace]  install; --replace first moves a non-conforming
#                            environment aside (renamed, never deleted)
#
# Installs ComfyUI/python-locks/audio-qa-py312-linux-aarch64-cpu.lock.txt, every
# distribution checked against its SHA-256. InsightFace and its separate --no-deps
# lock were removed on 2026-12-06 (owner; MEASURED_REFERENCE §8dz): an environment
# that still has it is non-conforming, and --replace rebuilds it without it.
# Wheels only, except demucs 4.0.1, which PyPI publishes as a
# pure-Python sdist only: it is built without build isolation against the hashed
# setuptools and wheel installed first, so nothing unhashed enters the environment.
# No GPU import or execution, no service start, no model download.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
LOCK_DIR="${ZB_QA_LOCK_DIR:-$REPO_DIR/ComfyUI/python-locks}"
QA_LOCK="$LOCK_DIR/audio-qa-py312-linux-aarch64-cpu.lock.txt"
VENV="${COCKPIT_AUDIO_VENV:-${HOME:?}/cockpit-audio-venv}"
PYTHON="${ZB_PYTHON:-python3.12}"
OPENCV="opencv-python-headless==4.10.0.84"

die() { echo "ERROR: $*" >&2; exit 1; }
# The last N characters, or all of a shorter text (bash's ${text: -N} is empty when the text is shorter).
last() { local text="$1" n="$2"; if [ "${#text}" -le "$n" ]; then printf '%s' "$text"; else printf '%s' "${text: -$n}"; fi; }
MODE=install
REPLACE=0
for argument in "$@"; do
  case "$argument" in
    --plan) MODE=plan ;;
    --check) MODE=check ;;
    --replace) REPLACE=1 ;;
    --help|-h) echo "Usage: $0 [--plan|--check|--replace]"; exit 0 ;;
    *) die "unknown argument $argument" ;;
  esac
done
[[ "$VENV" == /* ]] || die "COCKPIT_AUDIO_VENV must be an absolute path (got $VENV)"
case "$VENV" in /|"$HOME"|"$HOME/") die "COCKPIT_AUDIO_VENV must be a dedicated directory, not $VENV" ;; esac
[[ "$(uname -m)" == aarch64 ]] || die "the Spark audio/QA lock is linux aarch64; this machine is $(uname -m)"
[ -f "$QA_LOCK" ] || die "missing lock $QA_LOCK"
LOCK_COUNT=$(grep -cE '^[A-Za-z0-9][A-Za-z0-9._-]*==' "$QA_LOCK")

# The environment must equal the lock: nothing missing, different or extra.
verify_environment() { # python
  "$1" -I -B - "$QA_LOCK" <<'PY'
import re, sys
from importlib import metadata
canonical = lambda name: re.sub(r"[-_.]+", "-", name).lower()
locked = {}
for path in sys.argv[1:]:
    for match in re.finditer(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+) \\$", open(path, encoding="utf-8").read(), re.M):
        locked[canonical(match.group(1))] = match.group(2)
installed = {canonical(d.metadata["Name"]): d.version for d in metadata.distributions()}
problems = [f"missing {n}=={v}" for n, v in sorted(locked.items()) if n not in installed]
problems += [f"{n}: locked {v}, installed {installed[n]}" for n, v in sorted(locked.items()) if n in installed and installed[n] != v]
problems += [f"not in lock: {n}=={v}" for n, v in sorted(installed.items()) if n not in locked]
cv2 = sorted(n for n in installed if "opencv" in n)
if cv2 != ["opencv-python-headless"]:
    problems.append(f"OpenCV distributions are {cv2}, not exactly opencv-python-headless")
if problems:
    raise SystemExit("; ".join(problems))
print(f"OK environment equals the locks: {len(locked)} distributions, one cv2 provider")
PY
}

# What the app runs here, exercised rather than imported: no GPU, no network.
smoke_environment() { # python
  "$1" -I -B - <<'PY'
import json, re, subprocess, tempfile, os
import numpy as np, soundfile, librosa, cv2, torch, torchaudio, torchvision
import imageio_ffmpeg, easyocr, faster_whisper, onnxruntime, demucs, skimage, scipy
facts = {}
assert cv2.__version__.startswith("4.10") and hasattr(cv2, "CascadeClassifier"), cv2.__version__
assert os.path.isfile(os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
facts["cv2"] = cv2.__version__
facts["torch"] = f"{torch.__version__}/{torchvision.__version__}/{torchaudio.__version__}"
with tempfile.TemporaryDirectory() as tmp:
    wav = os.path.join(tmp, "tone.wav")
    t = np.linspace(0, 2, 32000, endpoint=False)
    soundfile.write(wav, (0.5 * np.sin(2 * np.pi * 220 * t)).astype("float32"), 16000)
    audio, rate = librosa.load(wav, sr=None)
    assert rate == 16000 and abs(len(audio) / rate - 2.0) < 0.01, (rate, len(audio))
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    run = subprocess.run([ffmpeg, "-hide_banner", "-i", wav, "-map", "0:a:0", "-f", "null", "-"], capture_output=True, text=True, timeout=120)
    times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", run.stderr)
    seconds = 0 if not times else int(times[-1][0]) * 3600 + int(times[-1][1]) * 60 + float(times[-1][2])
    assert abs(seconds - 2.0) < 0.05, run.stderr[-300:]
    facts["ffmpeg"] = f"{os.path.basename(ffmpeg)} measures {seconds:.2f}s"
    png = os.path.join(tmp, "frame.png")
    assert cv2.imwrite(png, np.zeros((64, 64, 3), dtype=np.uint8)) and cv2.imread(png).shape == (64, 64, 3)
facts["onnxruntime"] = ",".join(onnxruntime.get_available_providers())
print("OK smoke " + json.dumps(facts, sort_keys=True))
PY
}

pip_check_policy() { # python
  local output
  if output="$("$1" -I -B -m pip check 2>&1)"; then return 0; fi
  printf '%s\n' "$output" >&2
  return 1
}

check_environment() {
  local python="$VENV/bin/python" out
  [ -x "$python" ] || die "no interpreter at $python"
  [ "$("$python" -I -B -c 'import platform; print(platform.python_version())')" = 3.12.3 ] || die "$python is not CPython 3.12.3"
  out="$(verify_environment "$python" 2>&1)" || die "the environment at $VENV does not equal the locks: $out"
  echo "$out"
  pip_check_policy "$python" || die "pip check failed for $VENV"
  out="$(smoke_environment "$python" 2>&1)" || die "the environment at $VENV failed its smoke run: $(last "$out" 600)"
  echo "$out"
}

echo "AUDIO/QA: $LOCK_COUNT exact, SHA-256-locked distributions from ${QA_LOCK#"$REPO_DIR"/}"
echo "VENV: $VENV"
if [ "$MODE" = plan ]; then
  if [ -e "$VENV" ] || [ -L "$VENV" ]; then
    if out="$(verify_environment "$VENV/bin/python" 2>&1)"; then echo "PRESENT: $out"
    else echo "PRESENT BUT NON-CONFORMING: $(last "$out" 400)"; echo "PLAN: install refuses it; --replace moves it aside first"; fi
  else
    echo "MISSING: $VENV; install creates it with $PYTHON"
  fi
  echo "PLAN ONLY: no files changed"
  exit 0
fi
if [ "$MODE" = check ]; then
  check_environment
  echo "QA_CHECK_OK (no GPU import or execution)"
  exit 0
fi

if [ -e "$VENV" ] || [ -L "$VENV" ]; then
  if [ ! -L "$VENV" ] && out="$(check_environment 2>&1)"; then
    echo "$out"
    echo "OK existing environment equals the locks; preserved without pip install"
    echo "QA_OK (no GPU import or execution)"
    exit 0
  fi
  [ "$REPLACE" = 1 ] || die "the environment at $VENV is not this lock ($(last "$out" 300)); it was preserved. Run with --replace to move it aside and install"
  aside="$VENV.replaced-$(date -u +%Y%m%dT%H%M%SZ)"
  [ ! -e "$aside" ] || die "$aside already exists"
  mv "$VENV" "$aside"
  echo "MOVED ASIDE: the previous environment is at $aside (nothing deleted)"
fi
[ "$("$PYTHON" -I -B -c 'import platform; print(platform.python_version())')" = 3.12.3 ] || die "$PYTHON is not CPython 3.12.3"
"$PYTHON" -m venv "$VENV"
python="$VENV/bin/python"
tools="$(mktemp)"
trap 'rm -f "$tools"' EXIT
# The build tools first, from the same lock and hashes, so demucs builds against them.
awk '/^(pip|setuptools|wheel)==/{take=1} take{print} take && !/\\$/{take=0}' "$QA_LOCK" > "$tools"
[ "$(grep -cE '^(pip|setuptools|wheel)==' "$tools")" = 3 ] || die "the lock does not pin pip, setuptools and wheel"
"$python" -I -B -m pip install --disable-pip-version-check --no-input --require-hashes --only-binary=:all: --no-deps -r "$tools"
"$python" -I -B -m pip install --disable-pip-version-check --no-input --require-hashes --only-binary=:all: --no-binary=demucs \
  --no-build-isolation -r "$QA_LOCK"
check_environment
echo "QA_OK (no GPU import or execution)"
