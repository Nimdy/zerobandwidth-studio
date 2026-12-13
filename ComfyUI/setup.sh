#!/usr/bin/env bash
# One-shot setup for the ZeroBandwidth cockpit + its local WSL render stack.
# Idempotent: exact validated dependencies are reused. Existing Git checkouts
# are never updated in place: revision or worktree drift fails closed so setup
# cannot destroy a user's external ComfyUI installation.
#
#   ./ComfyUI/setup.sh            install the qualified public-alpha dependency profile
#   ./ComfyUI/setup.sh --full     install every preserved, byte-locked model artifact
#   ./ComfyUI/setup.sh --core     install the legacy reduced/developer model profile
#   ./ComfyUI/setup.sh --start    ...and start ComfyUI at the end
#   ./ComfyUI/setup.sh --public-alpha --start  combine profile/start options
#   ./ComfyUI/setup.sh --with-unqualified-extras  add paused developer-only nodes/AI
#
# Installs: cockpit npm deps, the cockpit audio/QA venv, a content-pinned ComfyUI
# runtime, its content-pinned custom nodes, and the required model files in the
# WSL install's own model library. See README.md / COMFYUI_SETUP.md.
#
# This script lives in the repo's ComfyUI/ support-scripts folder, so the repo
# root is one level up.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# Capture this before host preflight writes its installation report under data/.
# Setup is not an update/migration or restore command for existing user data.
PREEXISTING_APPLICATION_DATA=0
if [ -e "$REPO_DIR/data" ] || [ -L "$REPO_DIR/data" ]; then
  PREEXISTING_APPLICATION_DATA=1
fi
COMFY_DIR="${COMFY_DIR:-$HOME/ComfyUI}"
AUDIO_VENV="${COCKPIT_AUDIO_VENV:-$HOME/cockpit-audio-venv}"
PYTHON_BIN="${PYTHON_BIN:-python3}"
TORCH_INDEX="${COCKPIT_TORCH_INDEX:-https://download.pytorch.org/whl/cu130}"
# The AUDIO venv's lock pins torch 2.8.0+cu128 (its own qualification, no
# comfy-kitchen in it), and a +cu128 wheel exists only on the cu128 index. When
# TORCH_INDEX moved to cu130 for the ComfyUI venv on 2026-08-14, the audio lock
# kept being installed through cu130, where pip cannot find that torch: a fresh
# install died there, unnoticed because this machine's audio venv predates the
# move. Found by rehearsing a fresh install on 2026-09-03.
AUDIO_TORCH_INDEX="${COCKPIT_AUDIO_TORCH_INDEX:-https://download.pytorch.org/whl/cu128}"
ONNXRUNTIME_CUDA12_INDEX="${ONNXRUNTIME_CUDA12_INDEX:-https://aiinfra.pkgs.visualstudio.com/PublicPackages/_packaging/onnxruntime-cuda-12/pypi/simple/}"
RUNTIME_MANIFEST="$SCRIPT_DIR/validated-runtime.env"
PYTHON_LOCK_DIR="$SCRIPT_DIR/python-locks"
HOST_PREFLIGHT="$SCRIPT_DIR/check-host-profile.sh"
HOST_QUALIFICATION_REPORT="${COCKPIT_HOST_QUALIFICATION_REPORT:-$REPO_DIR/data/runtime/host-qualification.json}"
BOOTSTRAP_LOCK="$PYTHON_LOCK_DIR/bootstrap-py312-linux-x86_64.lock.txt"
COMFY_CORE_LOCK="$PYTHON_LOCK_DIR/comfy-core-py312-linux-x86_64-cu130.lock.txt"
AUDIO_QA_LOCK="$PYTHON_LOCK_DIR/audio-qa-py312-linux-x86_64-cu128.lock.txt"
INSIGHTFACE_LOCK="$PYTHON_LOCK_DIR/insightface-py312-linux-x86_64.lock.txt"
# The WSL ComfyUI's OWN models dir — self-contained, no Windows/Desktop coupling.
MODELS_DIR="${COMFY_MODELS_DIR:-$COMFY_DIR/models}"

say() { printf "\n\033[36m▸ %s\033[0m\n" "$*"; }
die() { echo "  ✗ $*" >&2; exit 1; }

# This installer owns the 5090 WSL public-alpha contract (x86_64 locks, ~/ComfyUI,
# check-host-profile). DGX Spark must not run it — sibling Comfy + arm64 llama.
if [ -r "$REPO_DIR/scripts/studio-host.sh" ]; then
  # shellcheck source=/dev/null
  . "$REPO_DIR/scripts/studio-host.sh"
  if [ "$(studio_host_id)" = "dgx-spark" ]; then
    die "ComfyUI/setup.sh is the RTX 5090 WSL installer. On DGX Spark run: $REPO_DIR/scripts/spark/setup-studio.sh"
  fi
fi

START_AFTER_SETUP=0
INSTALL_UNQUALIFIED_EXTRAS=0
MODEL_PROFILE="${COCKPIT_MODEL_PROFILE:-public-alpha}"
case "$MODEL_PROFILE" in
  public-alpha|full|core) ;;
  *) die "Unknown COCKPIT_MODEL_PROFILE value: $MODEL_PROFILE (expected public-alpha, full, or core)." ;;
esac
# MODELS_CORE predates the named profile contract. Keep it as a one-way
# compatibility input, but immediately normalize to COCKPIT_MODEL_PROFILE.
case "${MODELS_CORE:-}" in
  "") ;;
  --core)
    if [ -n "${COCKPIT_MODEL_PROFILE:-}" ] && [ "$MODEL_PROFILE" != "core" ]; then
      die "MODELS_CORE=--core conflicts with COCKPIT_MODEL_PROFILE=$MODEL_PROFILE."
    fi
    MODEL_PROFILE="core"
    ;;
  *) die "Unknown MODELS_CORE value: $MODELS_CORE (expected --core or empty)." ;;
esac
PROFILE_ARGUMENT_SEEN=0
select_model_profile() {
  local selected="$1"
  if [ "$PROFILE_ARGUMENT_SEEN" = "1" ] && [ "$MODEL_PROFILE" != "$selected" ]; then
    die "Choose exactly one model profile: --public-alpha, --full, or --core."
  fi
  MODEL_PROFILE="$selected"
  PROFILE_ARGUMENT_SEEN=1
}
for argument in "$@"; do
  case "$argument" in
    --start) START_AFTER_SETUP=1 ;;
    --public-alpha) select_model_profile "public-alpha" ;;
    --full) select_model_profile "full" ;;
    --core) select_model_profile "core" ;;
    --with-unqualified-extras) INSTALL_UNQUALIFIED_EXTRAS=1 ;;
    *) die "Unknown setup argument: $argument (expected one model profile, --start, and/or --with-unqualified-extras)." ;;
  esac
done
MODEL_PROFILE_ARGS=("--$MODEL_PROFILE")
# Preserve the selected profile if --start hands off to cockpit-up. Without
# this, its fast preflight could validate a different dependency contract.
export COCKPIT_MODEL_PROFILE="$MODEL_PROFILE"
export COCKPIT_HOST_QUALIFICATION_REPORT="$HOST_QUALIFICATION_REPORT"
unset MODELS_CORE

[ -r "$RUNTIME_MANIFEST" ] || die "validated runtime manifest missing: $RUNTIME_MANIFEST"
# shellcheck disable=SC1090
source "$RUNTIME_MANIFEST"

[ -x "$HOST_PREFLIGHT" ] || die "host preflight is missing or not executable: $HOST_PREFLIGHT"
COMFY_DIR="$COMFY_DIR" \
COCKPIT_AUDIO_VENV="$AUDIO_VENV" \
COMFY_MODELS_DIR="$MODELS_DIR" \
PYTHON_BIN="$PYTHON_BIN" \
COCKPIT_HOST_QUALIFICATION_REPORT="$HOST_QUALIFICATION_REPORT" \
  "$HOST_PREFLIGHT" "$MODEL_PROFILE"

require_exact_command_version() { # command expected_version
  local command_name="$1" expected="$2" actual
  command -v "$command_name" >/dev/null 2>&1 || die \
    "$command_name is missing; install the qualified $command_name $expected runtime."
  actual="$("$command_name" --version)"
  actual="${actual#v}"
  [ "$actual" = "$expected" ] || die \
    "$command_name $actual is unqualified; this runtime requires exactly $expected."
}

require_python_version() { # python_path
  local actual
  [ -x "$1" ] || command -v "$1" >/dev/null 2>&1 || die "Python executable not found: $1"
  actual="$("$1" -c 'import platform; print(platform.python_version())')"
  [ "$actual" = "$VALIDATED_PYTHON_VERSION" ] || die \
    "Python $actual at $1 is unqualified; this runtime requires $VALIDATED_PYTHON_VERSION. Set PYTHON_BIN to that interpreter."
}

require_exact_packages() { # python_path package=version ...
  local python_path="$1"
  shift
  "$python_path" - "$@" <<'PY'
from importlib.metadata import PackageNotFoundError, version
import sys

failures = []
for item in sys.argv[1:]:
    package, expected = item.split("=", 1)
    try:
        actual = version(package)
    except PackageNotFoundError:
        actual = "missing"
    if actual != expected:
        failures.append(f"{package}: expected {expected}, found {actual}")
if failures:
    raise SystemExit("; ".join(failures))
PY
}

install_hashed_python_lock() { # python_path lock_path extra_index dependency_mode artifact_mode
  local python_path="$1" lock_path="$2" extra_index="${3:-}" dependency_mode="${4:-with-deps}"
  local artifact_mode="${5:-binary-only}"
  local arguments=(
    install
    -q
    --disable-pip-version-check
    --require-hashes
    -r "$lock_path"
  )
  [ -r "$lock_path" ] || die "Python lock missing: $lock_path"
  if [ -n "$extra_index" ]; then
    arguments+=(--extra-index-url "$extra_index")
  fi
  case "$dependency_mode" in
    with-deps) ;;
    no-deps) arguments+=(--no-deps) ;;
    *) die "Unknown Python lock dependency mode: $dependency_mode" ;;
  esac
  case "$artifact_mode" in
    binary-only) arguments+=(--only-binary=:all:) ;;
    hashed-sdists) arguments+=(--no-build-isolation) ;;
    *) die "Unknown Python lock artifact mode: $artifact_mode" ;;
  esac
  "$python_path" -m pip "${arguments[@]}"
}

require_hashed_lock_packages() { # python_path lock_path ...
  local python_path="$1"
  shift
  "$python_path" - "$@" <<'PY'
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
import re
import sys

requirement = re.compile(r"^([A-Za-z0-9_.-]+)==([^\s\\]+) \\$")
failures = []
for lock_name in sys.argv[1:]:
    for raw_line in Path(lock_name).read_text(encoding="utf-8").splitlines():
        if not raw_line or raw_line.startswith("#") or raw_line[0].isspace():
            continue
        match = requirement.fullmatch(raw_line)
        if match is None:
            failures.append(f"unparseable locked requirement in {lock_name}: {raw_line}")
            continue
        package, expected = match.groups()
        try:
            actual = version(package)
        except PackageNotFoundError:
            actual = "missing"
        if actual != expected:
            failures.append(f"{package}: expected {expected}, found {actual}")
if failures:
    raise SystemExit("; ".join(failures))
PY
}

require_single_audio_cv2_distribution() { # python_path expected_headless_version
  local python_path="$1" expected="$2"
  "$python_path" - "$expected" <<'PY'
from importlib.metadata import PackageNotFoundError, version
import sys

expected = sys.argv[1]
failures = []
try:
    actual = version("opencv-python-headless")
except PackageNotFoundError:
    actual = "missing"
if actual != expected:
    failures.append(f"opencv-python-headless: expected {expected}, found {actual}")

# Every OpenCV wheel owns the same cv2 package. More than one installed wheel
# makes the imported implementation depend on installation order.
for forbidden in (
    "opencv-python",
    "opencv-contrib-python",
    "opencv-contrib-python-headless",
):
    try:
        failures.append(f"forbidden cv2 distribution present: {forbidden}={version(forbidden)}")
    except PackageNotFoundError:
        pass

if failures:
    raise SystemExit("; ".join(failures))
PY
}

require_audio_pip_check_policy() { # python_path
  local python_path="$1" output
  local expected="insightface 1.0.1 requires opencv-python, which is not installed."

  if output="$("$python_path" -m pip check 2>&1)"; then
    return 0
  fi

  # InsightFace 1.0.1 declares the GUI OpenCV wheel by distribution name even
  # though the cockpit intentionally supplies the API-compatible headless
  # wheel. This exact metadata-only mismatch is the sole permitted exception.
  [ "$output" = "$expected" ] || {
    printf '%s\n' "$output" >&2
    return 1
  }
}

require_pinned_repo() { # directory label revision allow_installer_launcher
  local directory="$1" label="$2" revision="$3" allow_launcher="${4:-0}"
  local actual status
  [ -e "$directory/.git" ] || die "$label exists at $directory but is not a Git checkout; setup will not replace it."
  actual="$(git -C "$directory" rev-parse HEAD 2>/dev/null)" || die "$label at $directory has no readable revision."
  [ "$actual" = "$revision" ] || die \
    "$label revision drift at $directory: expected $revision, found $actual. Setup will not update it in place."
  status="$(git -C "$directory" status --porcelain --untracked-files=all)"
  if [ "$allow_launcher" = "1" ]; then
    status="$(printf '%s\n' "$status" | sed '/^?? start\.sh$/d')"
  fi
  [ -z "$status" ] || {
    echo "$status" >&2
    die "$label worktree is dirty at $directory. Preserve or resolve those changes before setup; nothing was reset."
  }
}

install_or_verify_repo() { # repository directory label revision allow_installer_launcher
  local repository="$1" directory="$2" label="$3" revision="$4" allow_launcher="${5:-0}"
  if [ -e "$directory" ]; then
    require_pinned_repo "$directory" "$label" "$revision" "$allow_launcher"
    echo "  ✓ $label @ $revision"
    return
  fi
  echo "  cloning $label @ $revision…"
  mkdir -p "$(dirname "$directory")"
  git init -q "$directory"
  git -C "$directory" remote add origin "$repository"
  git -C "$directory" fetch -q --depth 1 origin "$revision"
  git -C "$directory" checkout -q --detach FETCH_HEAD
  require_pinned_repo "$directory" "$label" "$revision" "$allow_launcher"
  echo "  ✓ $label @ $revision"
}

# Refuse external checkout drift before installing anything elsewhere. start.sh
# is the one installer-owned untracked file allowed in the ComfyUI checkout.
if [ -e "$COMFY_DIR" ]; then
  require_pinned_repo "$COMFY_DIR" "ComfyUI" "$COMFYUI_REVISION" 1
fi
node_specs=("ComfyUI-LTXVideo|$COMFYUI_LTXVIDEO_REVISION")
# The LTX 2.5 multi-subject-reference nodes (promoted 2026-09-03): the two-wisp
# clip lane's node pack, no Python requirements of its own.
[ -n "${COMFYUI_MSR_REVISION:-}" ] && node_specs+=("ComfyUI-LTX2.5-MSR|$COMFYUI_MSR_REVISION")
if [ "$INSTALL_UNQUALIFIED_EXTRAS" = "1" ]; then
  node_specs+=(
    "ComfyUI-Manager|$COMFYUI_MANAGER_REVISION"
    "comfyui_controlnet_aux|$COMFYUI_CONTROLNET_AUX_REVISION"
  )
  [ -n "${COMFYUI_KJNODES_REVISION:-}" ] && node_specs+=("ComfyUI-KJNodes|$COMFYUI_KJNODES_REVISION")
fi
for node_spec in "${node_specs[@]}"
do
  node_name="${node_spec%%|*}"
  node_revision="${node_spec#*|}"
  if [ -e "$COMFY_DIR/custom_nodes/$node_name" ]; then
    require_pinned_repo "$COMFY_DIR/custom_nodes/$node_name" "$node_name" "$node_revision"
  fi
done

# The selected interpreter is part of the qualified runtime, so prove its exact
# version before npm ci, database initialization, or any environment creation.
require_python_version "$PYTHON_BIN"

# ── 1. Cockpit dependencies ───────────────────────────────────────────────────
say "Cockpit (Next.js) dependencies"
require_exact_command_version node "$VALIDATED_NODE_VERSION"
require_exact_command_version npm "$VALIDATED_NPM_VERSION"
( cd "$REPO_DIR" && node --disable-warning=ExperimentalWarning scripts/check-runtime.mjs )
( cd "$REPO_DIR" && npm ci )
DATABASE_PATH="${COCKPIT_DB_PATH:-$REPO_DIR/data/cockpit.db}"
case "$DATABASE_PATH" in /*) ;; *) DATABASE_PATH="$REPO_DIR/$DATABASE_PATH" ;; esac
PRIVATE_DATABASE_CONFIG=0
if [ -z "${COCKPIT_DB_PATH:-}" ]; then
  for config in "$REPO_DIR"/.env "$REPO_DIR"/.env.local "$REPO_DIR"/.env.production "$REPO_DIR"/.env.production.local; do
    if [ -f "$config" ] && grep -Eq '^[[:space:]]*COCKPIT_DB_PATH[[:space:]]*=' "$config"; then
      PRIVATE_DATABASE_CONFIG=1
    fi
  done
fi
if [ "$PREEXISTING_APPLICATION_DATA" = 1 ] || [ "$PRIVATE_DATABASE_CONFIG" = 1 ] \
  || [ -e "$DATABASE_PATH" ] || [ -L "$DATABASE_PATH" ]; then
  echo "  ✓ npm ci complete; existing data/private database configuration preserved."
  echo "    Automatic db:init skipped. Database migration/restoration is a separate operation."
else
  ( cd "$REPO_DIR" && npm run db:init )
  echo "  ✓ npm ci + new empty SQLite job/intelligence schema init complete"
fi

# ── 2. Cockpit audio venv (analysis + stem separation) ───────────────────────
say "Cockpit audio venv ($AUDIO_VENV)"
if [ -x "$AUDIO_VENV/bin/python" ]; then
  require_python_version "$AUDIO_VENV/bin/python"
else
  "$PYTHON_BIN" -m venv "$AUDIO_VENV"
  echo "  ✓ created"
fi
install_hashed_python_lock "$AUDIO_VENV/bin/python" "$BOOTSTRAP_LOCK"
audio_packages=(
  "librosa=$AUDIO_LIBROSA_VERSION"
  "soundfile=$AUDIO_SOUNDFILE_VERSION"
  "numpy=$AUDIO_NUMPY_VERSION"
  "torch=$AUDIO_TORCH_VERSION"
  "torchvision=$AUDIO_TORCHVISION_VERSION"
  "torchaudio=$AUDIO_TORCHAUDIO_VERSION"
  "demucs=$AUDIO_DEMUCS_VERSION"
  "opencv-python-headless=$AUDIO_OPENCV_VERSION"
  "easyocr=$AUDIO_EASYOCR_VERSION"
  "faster-whisper=$AUDIO_FASTER_WHISPER_VERSION"
  "insightface=$AUDIO_INSIGHTFACE_VERSION"
  "onnxruntime=$AUDIO_ONNXRUNTIME_VERSION"
  "imageio-ffmpeg=$AUDIO_IMAGEIO_FFMPEG_VERSION"
)
if require_hashed_lock_packages "$AUDIO_VENV/bin/python" "$BOOTSTRAP_LOCK" "$AUDIO_QA_LOCK" "$INSIGHTFACE_LOCK" >/dev/null 2>&1 \
  && require_exact_packages "$AUDIO_VENV/bin/python" "${audio_packages[@]}" >/dev/null 2>&1 \
  && require_single_audio_cv2_distribution "$AUDIO_VENV/bin/python" "$AUDIO_OPENCV_VERSION" >/dev/null 2>&1 \
  && require_audio_pip_check_policy "$AUDIO_VENV/bin/python" >/dev/null 2>&1; then
  echo "  ✓ validated audio/QA package set already present"
else
  echo "  Installing the validated audio/QA package set…"
  "$AUDIO_VENV/bin/pip" uninstall -y torchcodec >/dev/null 2>&1 || true
  # Purge ANY other opencv distribution first: two opencv packages fight over
  # the same cv2/ module dir and the winner is install-order luck — opencv 5.0
  # shadowing headless 4.10 silently killed the QA gate for a whole batch
  # (receipts: 2026-07-05, "QA gate skipped" ×67).
  "$AUDIO_VENV/bin/pip" uninstall -y -q \
    opencv-python \
    opencv-python-headless \
    opencv-contrib-python \
    opencv-contrib-python-headless \
    >/dev/null 2>&1 || true
  install_hashed_python_lock "$AUDIO_VENV/bin/python" "$AUDIO_QA_LOCK" "$AUDIO_TORCH_INDEX" with-deps hashed-sdists
  install_hashed_python_lock "$AUDIO_VENV/bin/python" "$INSIGHTFACE_LOCK" "" no-deps
  require_hashed_lock_packages "$AUDIO_VENV/bin/python" "$BOOTSTRAP_LOCK" "$AUDIO_QA_LOCK" "$INSIGHTFACE_LOCK"
  require_exact_packages "$AUDIO_VENV/bin/python" "${audio_packages[@]}"
  require_single_audio_cv2_distribution "$AUDIO_VENV/bin/python" "$AUDIO_OPENCV_VERSION"
  require_audio_pip_check_policy "$AUDIO_VENV/bin/python"
  # Warm up easyocr so its detector models download now, not mid-render.
  "$AUDIO_VENV/bin/python" - <<'PY2'
import easyocr
easyocr.Reader(["en"], gpu=False, verbose=False)
print("  ✓ validated audio/QA stack ready (easyocr models cached)")
PY2
fi
# The cockpit finds it via COCKPIT_PYTHON (defaults to this path).

# ── 3. ComfyUI render server ──────────────────────────────────────────────────
say "ComfyUI render server ($COMFY_DIR)"
install_or_verify_repo \
  "$COMFYUI_REPOSITORY" \
  "$COMFY_DIR" \
  "ComfyUI" \
  "$COMFYUI_REVISION" \
  1
if [ -x "$COMFY_DIR/venv/bin/python" ]; then
  require_python_version "$COMFY_DIR/venv/bin/python"
else
  "$PYTHON_BIN" -m venv "$COMFY_DIR/venv"
  echo "  ✓ created ComfyUI Python venv"
fi
COMFY_PYTHON="$COMFY_DIR/venv/bin/python"
COMFY_PIP="$COMFY_DIR/venv/bin/pip"
install_hashed_python_lock "$COMFY_PYTHON" "$BOOTSTRAP_LOCK"
install_hashed_python_lock "$COMFY_PYTHON" "$COMFY_CORE_LOCK" "$TORCH_INDEX"

# ── 3b. Custom nodes the cockpit's templates DEPEND on (idempotent) ───────────
# Every active LTX-2.3 template needs ComfyUI-LTXVideo. Manager,
# controlnet_aux, and DWPose remain preserved but unqualified developer extras.
say "Custom nodes"
mkdir -p "$COMFY_DIR/custom_nodes"
add_node() { # repository dir_name revision install_unqualified_requirements
  local repository="$1" node_name="$2" revision="$3" install_requirements="${4:-0}"
  local directory="$COMFY_DIR/custom_nodes/$node_name"
  install_or_verify_repo "$repository" "$directory" "$node_name" "$revision"
  if [ "$install_requirements" = "1" ] && [ -f "$directory/requirements.txt" ]; then
    "$COMFY_PIP" install -q -r "$directory/requirements.txt"
  fi
}
add_node "$COMFYUI_LTXVIDEO_REPOSITORY" ComfyUI-LTXVideo "$COMFYUI_LTXVIDEO_REVISION"
[ -n "${COMFYUI_MSR_REVISION:-}" ] && add_node "$COMFYUI_MSR_REPOSITORY" ComfyUI-LTX2.5-MSR "$COMFYUI_MSR_REVISION"
comfy_packages=(
  "torch=$COMFY_TORCH_VERSION"
  "torchvision=$COMFY_TORCHVISION_VERSION"
  "kornia=$COMFY_KORNIA_VERSION"
  # comfy-kitchen supplies the quantized CUDA kernels (int8_linear, scaled_mm_nvfp4)
  # that LTX 2.5's int8-convrot and nvfp4 weights depend on. Verified explicitly
  # because a silently-old comfy-kitchen does not error — it simply fails to
  # register those ops and every quantized matmul falls back to eager PyTorch.
  "comfy-kitchen=$COMFY_KITCHEN_VERSION"
  "comfy-aimdo=$COMFY_AIMDO_VERSION"
)
if [ "$INSTALL_UNQUALIFIED_EXTRAS" = "1" ]; then
  add_node "$COMFYUI_MANAGER_REPOSITORY" ComfyUI-Manager "$COMFYUI_MANAGER_REVISION" 1
  add_node "$COMFYUI_CONTROLNET_AUX_REPOSITORY" comfyui_controlnet_aux "$COMFYUI_CONTROLNET_AUX_REVISION" 1
  # KJNodes (LTXVAddGuideMulti and friends): pinned as an unqualified extra; no app template loads it yet.
  [ -n "${COMFYUI_KJNODES_REVISION:-}" ] && add_node "$COMFYUI_KJNODES_REPOSITORY" ComfyUI-KJNodes "$COMFYUI_KJNODES_REVISION" 1
  # DWPose is preserved but unqualified for public alpha. The explicit developer
  # extras profile retains it for future re-promotion; ordinary installs never
  # resolve its large, mutable auxiliary dependency tree.
  "$COMFY_PIP" uninstall -y onnxruntime >/dev/null 2>&1 || true
  "$COMFY_PIP" install -q \
    "onnxruntime-gpu==$COMFY_ONNXRUNTIME_GPU_VERSION" \
    --extra-index-url "$ONNXRUNTIME_CUDA12_INDEX"
  comfy_packages+=("onnxruntime-gpu=$COMFY_ONNXRUNTIME_GPU_VERSION")
else
  echo "  → unqualified extras omitted: ComfyUI-Manager, controlnet_aux, and DWPose"
fi
require_hashed_lock_packages "$COMFY_PYTHON" "$BOOTSTRAP_LOCK" "$COMFY_CORE_LOCK"
require_exact_packages "$COMFY_PYTHON" "${comfy_packages[@]}"
echo "  ✓ validated ComfyUI package set and custom nodes ready"

# start.sh is installer-owned when created here. An existing operator-authored
# launcher is preserved, but it must expose the same safety contract. Validate
# parsed active commands rather than substrings: comments, echoed examples, and
# variable-held dead strings cannot make an unsafe invocation appear qualified.
validate_existing_comfy_launcher() { # launcher_path
  local launcher_path="$1"
  bash -n "$launcher_path" >/dev/null 2>&1 || die \
    "$launcher_path is not valid Bash. It was not overwritten."

  if "$PYTHON_BIN" - "$launcher_path" <<'PY'
# EXISTING_COMFY_LAUNCHER_VALIDATOR_BEGIN
from pathlib import Path
import shlex
import sys

launcher_path = Path(sys.argv[1])
source = launcher_path.read_text(encoding="utf-8")

required_value_options = {
    "--listen": "127.0.0.1",
    "--port": "8188",
    "--enable-cors-header": "http://localhost:3000",
    # Make ComfyUI treat the 5090 as ~29GB so it offloads BEFORE WDDM starts
    # spilling to system RAM. Under WSL2 the driver's "Prefer No Sysmem Fallback"
    # setting is not honoured (microsoft/WSL#11050), so this is the only
    # in-guest mechanism that turns oversubscription into offload instead of a
    # whole-machine freeze.
    "--reserve-vram": "3",
}
required_switches = {
    "--disable-cuda-malloc",
    "--lowvram",
    "--disable-pinned-memory",
    # ComfyUI v0.33.1 (PR #15562) removed the is_wsl() guard, so DynamicVRAM now
    # self-enables here for the first time — and cli_args.py:170 states --lowvram
    # "doesn't do anything if dynamic vram is enabled". Keeping DynamicVRAM off
    # preserves the behaviour this rig is qualified against: --lowvram runs the
    # text encoders on the CPU, which is exactly what keeps the 15.4GB Gemma-4
    # encoder out of VRAM alongside the 20GB DiT. Re-evaluate as its own
    # experiment, not as a side effect of the version bump.
    "--disable-dynamic-vram",
}
data_only_commands = {"echo", "printf"}
control_prefixes = {"if", "then", "elif", "else", "while", "until", "do", "!"}


def fail(message: str) -> None:
    raise SystemExit(f"{launcher_path}: {message}")


def segments_for_line(raw_line: str, line_number: int) -> list[list[str]]:
    stripped = raw_line.lstrip()
    if not stripped or stripped.startswith("#"):
        return []
    if raw_line.rstrip().endswith("\\"):
        fail(f"line {line_number}: command continuations are not accepted in the launcher contract")
    try:
        lexer = shlex.shlex(raw_line, posix=True, punctuation_chars=";&|()")
        lexer.whitespace_split = True
        lexer.commenters = "#"
        tokens = list(lexer)
    except ValueError as error:
        fail(f"line {line_number}: cannot parse command: {error}")

    segments: list[list[str]] = []
    current: list[str] = []
    for token in tokens:
        if token and all(character in ";&|()" for character in token):
            if current:
                segments.append(current)
                current = []
        else:
            current.append(token)
    if current:
        segments.append(current)
    return segments


def effective_command(segment: list[str]) -> str | None:
    index = 0
    while index < len(segment) and segment[index] in control_prefixes:
        index += 1
    if index >= len(segment):
        return None
    return segment[index]


def validate_launch(segment: list[str], line_number: int) -> None:
    if segment[:3] != ["exec", "python", "main.py"]:
        fail(
            f"line {line_number}: active main.py command must be exactly one "
            "'exec python main.py' invocation"
        )

    seen_values: dict[str, str] = {}
    seen_switches: set[str] = set()
    index = 3
    while index < len(segment):
        token = segment[index]
        if token in required_switches:
            if token in seen_switches:
                fail(f"line {line_number}: duplicate launcher switch {token}")
            seen_switches.add(token)
            index += 1
            continue
        if token in required_value_options:
            if token in seen_values:
                fail(f"line {line_number}: duplicate launcher option {token}")
            if index + 1 >= len(segment):
                fail(f"line {line_number}: launcher option {token} has no value")
            seen_values[token] = segment[index + 1]
            index += 2
            continue
        fail(f"line {line_number}: unqualified launcher token {token!r}")

    if seen_values != required_value_options:
        fail(
            f"line {line_number}: loopback, port, or CORS values differ from the qualified contract"
        )
    if seen_switches != required_switches:
        missing = sorted(required_switches - seen_switches)
        fail(f"line {line_number}: missing required launcher switches: {', '.join(missing)}")


allocator_exports = 0
launches = 0
for line_number, raw_line in enumerate(source.splitlines(), start=1):
    for segment in segments_for_line(raw_line, line_number):
        command = effective_command(segment)
        if command in data_only_commands:
            continue

        allocator_tokens = [
            token for token in segment if token.startswith("PYTORCH_CUDA_ALLOC_CONF=")
        ]
        mentions_allocator = allocator_tokens or "PYTORCH_CUDA_ALLOC_CONF" in segment
        if mentions_allocator:
            if segment == ["export", "PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True"]:
                allocator_exports += 1
            else:
                fail(
                    f"line {line_number}: allocator policy must be one exact active export and cannot be overridden"
                )

        if any(token == "main.py" or token.endswith("/main.py") for token in segment):
            validate_launch(segment, line_number)
            launches += 1

if allocator_exports != 1:
    fail(f"expected exactly one active allocator export, found {allocator_exports}")
if launches != 1:
    fail(f"expected exactly one active ComfyUI invocation, found {launches}")
# EXISTING_COMFY_LAUNCHER_VALIDATOR_END
PY
  then
    return 0
  fi
  die "$launcher_path does not satisfy the loopback-only WSL launcher contract. It was not overwritten."
}

if [ -f "$COMFY_DIR/start.sh" ]; then
  validate_existing_comfy_launcher "$COMFY_DIR/start.sh"
  chmod +x "$COMFY_DIR/start.sh"
  echo "  ✓ validated $COMFY_DIR/start.sh"
else
  cat > "$COMFY_DIR/start.sh" <<'LAUNCH'
#!/usr/bin/env bash
# Start the ZeroBandwidth WSL ComfyUI render server.
# Binds 127.0.0.1:8188 by default — exactly what the cockpit's COMFY_URL expects.
# The native allocator, pageable low-VRAM offload, and growable segments are the
# validated 32 GB / WSL safety profile for LTX-2.3 22B.
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
cd "$(dirname "$0")"
source venv/bin/activate
# DWPose (onnxruntime-gpu, CUDA-12 build) needs torch's bundled CUDA/cuDNN libs on
# the loader path, or it imports no CUDA provider and silently falls back to CPU.
export LD_LIBRARY_PATH="$(echo venv/lib/python*/site-packages/nvidia/*/lib | tr ' ' ':')${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec python main.py --listen 127.0.0.1 --port 8188 --disable-cuda-malloc --lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3 --enable-cors-header "http://localhost:3000"
LAUNCH
  chmod +x "$COMFY_DIR/start.sh"
  echo "  ✓ wrote $COMFY_DIR/start.sh"
fi

# Models live in the WSL install's own $COMFY_DIR/models (the primary path
# ComfyUI reads with no extra_model_paths needed). If a stale extra_model_paths
# from an old Windows/Comfy-Desktop shared setup is present, leave it to the user
# to remove — but the default install is self-contained.

# ── 4. Models: DOWNLOAD them (self-contained, into $COMFY_DIR/models) ──────────
say "Models (downloading into $MODELS_DIR)"
# The selected profile may include gated Z-Image and LTX IC-LoRA artifacts.
# Other failures (network or byte-lock drift) are also reported by the downloader.
if COMFY_MODELS_DIR="$MODELS_DIR" "$SCRIPT_DIR/download-models.sh" "${MODEL_PROFILE_ARGS[@]}"; then
  echo "  ✓ all models present"
else
  echo "  ⚠ the selected $MODEL_PROFILE model profile did not download or verify completely."
  echo "    Review the downloader failure above. Gated rows require accepted licenses"
  echo "    and HF_TOKEN; network failures and byte-lock drift must be resolved separately."
  echo "    Retry the same selected profile with:"
  echo "      export HF_TOKEN=hf_...   &&   ./ComfyUI/download-models.sh ${MODEL_PROFILE_ARGS[*]}"
fi

# ── 5–6. Optional local AI (outside the ordinary release install) ─────────────
if [ "$INSTALL_UNQUALIFIED_EXTRAS" = "1" ]; then
  say "Local brain (Qwen3-4B-Instruct via llama.cpp, CPU-only)"
  if ! "$REPO_DIR/brain/setup.sh"; then
    echo "  ⚠ local brain setup failed (optional) — core cockpit and render lanes remain available."
    echo "    Re-run later: ./brain/setup.sh"
  fi

  # Advisory, not core: keyframe QA degrades gracefully without it, so a flaky
  # ~6GB download here must not abort the full developer setup.
  say "VLM critic (Qwen3-VL-8B via llama.cpp, CPU-only)"
  if ! "$REPO_DIR/brain/setup-vlm.sh"; then
    echo "  ⚠ VLM setup failed (optional) — keyframe QA runs without it."
    echo "    Re-run later: ./brain/setup-vlm.sh"
  fi
else
  say "Optional local AI"
  echo "  → unqualified extras omitted: brain and VLM downloads"
fi

# ── 7. Doctor: exercise bridges and verify the selected profile
# Imports and version strings can lie (the opencv-5 shadow "imported fine").
# Doctor runs the QA/audio bridges on real fixtures, probes services, and checks
# selected model bytes. Setup above owns exact Python and repository revisions.
say "Doctor (execute-and-verify)"
if ! ( cd "$REPO_DIR" && node scripts/doctor.mjs "${MODEL_PROFILE_ARGS[@]}" ); then
  echo ""
  echo "  ✗ Setup is INCOMPLETE — fix the failures above and re-run ./ComfyUI/setup.sh" >&2
  exit 1
fi

# ── Done ──────────────────────────────────────────────────────────────────────
say "Setup complete"
# shellcheck source=/dev/null
. "$REPO_DIR/scripts/security-notice.sh"
zb_security_notice
if [ "$START_AFTER_SETUP" = "1" ]; then
  exec "$REPO_DIR/cockpit-up.sh"
else
  echo "Next: ./cockpit-up.sh"
  echo "  → starts the brain (:8090), runs a fast preflight, then npm run dev"
  echo "    (npm run dev boots ComfyUI :8188 itself; add --vlm for the critic on :8091)"
  echo "  Stop everything later with ./cockpit-down.sh"
fi
