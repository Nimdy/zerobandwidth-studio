#!/usr/bin/env bash
# Qualify the one public-alpha workstation profile before setup downloads or
# installs anything. Compatibility drift can be explored with an explicit
# override. Safety prerequisites cannot be waived by that override.
set -euo pipefail

if [ "$#" -gt 1 ]; then
  echo "host preflight: expected at most one profile argument" >&2
  exit 2
fi
PROFILE="${1:-public-alpha}"
case "$PROFILE" in
  public-alpha|--public-alpha) PROFILE="public-alpha"; REQUIRED_DISK_GIB=150 ;;
  full|--full) PROFILE="full"; REQUIRED_DISK_GIB=220 ;;
  core|--core) PROFILE="core"; REQUIRED_DISK_GIB=150 ;;
  *) echo "host preflight: expected profile 'public-alpha', 'full', or 'core', got '$PROFILE'" >&2; exit 2 ;;
esac

SCRIPT_PATH="${BASH_SOURCE[0]}"
SCRIPT_DIR="$(cd -- "${SCRIPT_PATH%/*}" && pwd -P)"
REPO_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
PYTHON_BIN="${PYTHON_BIN:-python3}"
COMFY_DIR="${COMFY_DIR:-${HOME:-}/ComfyUI}"
MODELS_DIR="${COMFY_MODELS_DIR:-$COMFY_DIR/models}"
AUDIO_VENV="${COCKPIT_AUDIO_VENV:-${HOME:-}/cockpit-audio-venv}"
REPORT_PATH="${COCKPIT_HOST_QUALIFICATION_REPORT:-}"
REPORT_PATH_VALID=1
ALLOW_UNQUALIFIED="${COCKPIT_ALLOW_UNQUALIFIED_HOST:-0}"
FIXTURE_ROOT="${COCKPIT_HOST_PREFLIGHT_FIXTURE_ROOT:-}"
FIXTURE_MODE=0

hard_issues=()
compatibility_issues=()
add_hard_issue() { hard_issues+=("$*"); }
add_compatibility_issue() { compatibility_issues+=("$*"); }

if [ "$ALLOW_UNQUALIFIED" != "0" ] && [ "$ALLOW_UNQUALIFIED" != "1" ]; then
  add_hard_issue "COCKPIT_ALLOW_UNQUALIFIED_HOST must be 0 or 1"
fi
if [ -z "${HOME:-}" ]; then
  add_hard_issue "HOME is required to locate the qualified install targets"
fi
if [ -n "$REPORT_PATH" ] && [[ "$REPORT_PATH" != /* ]]; then
  add_hard_issue "COCKPIT_HOST_QUALIFICATION_REPORT must be an absolute path"
  REPORT_PATH_VALID=0
fi
if [ -n "$FIXTURE_ROOT" ]; then
  if [ "${COCKPIT_HOST_PREFLIGHT_TESTING:-0}" != "1" ]; then
    add_hard_issue "COCKPIT_HOST_PREFLIGHT_FIXTURE_ROOT is reserved for the executable test harness"
    FIXTURE_ROOT=""
  else
    FIXTURE_MODE=1
  fi
fi

# Invalidate existing attestation bytes using shell builtins before command
# discovery can bail out. A normal file is atomically truncated by the shell.
# Symlinks and other special files are unlinked through Bash's trusted default
# command path so they are never followed or allowed to block this process.
if [ -n "$REPORT_PATH" ] && [ "$REPORT_PATH_VALID" = "1" ] \
  && { [ -e "$REPORT_PATH" ] || [ -L "$REPORT_PATH" ]; }; then
  if [ -f "$REPORT_PATH" ] && [ ! -L "$REPORT_PATH" ]; then
    if ! : > "$REPORT_PATH"; then
      add_hard_issue "cannot invalidate stale host qualification report: $REPORT_PATH"
    fi
  elif ! command -p rm -f -- "$REPORT_PATH" 2>/dev/null; then
    add_hard_issue "cannot safely unlink stale host qualification report: $REPORT_PATH"
  fi
fi

required_commands=(
  bash git curl tar sha256sum node npm awk sed grep df du stat nvidia-smi
  cc c++ cat uname head mktemp rm mkdir mv chmod date
)
missing_commands=()
for required in "${required_commands[@]}"; do
  command -v "$required" >/dev/null 2>&1 || missing_commands+=("$required")
done
if ! [ -x "$PYTHON_BIN" ] && ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  missing_commands+=("selected Python ($PYTHON_BIN)")
fi
for missing in "${missing_commands[@]}"; do
  add_hard_issue "missing required command: $missing"
done

print_hard_failure() {
  echo "Host preflight failed non-waivable safety prerequisites:" >&2
  printf '  - %s\n' "${hard_issues[@]}" >&2
  if [ "${#compatibility_issues[@]}" -gt 0 ]; then
    echo "Compatibility mismatches were also observed:" >&2
    printf '  - %s\n' "${compatibility_issues[@]}" >&2
  fi
  if [ "$ALLOW_UNQUALIFIED" = "1" ]; then
    echo "  ! COCKPIT_ALLOW_UNQUALIFIED_HOST=1 cannot bypass hard safety failures." >&2
  fi
}

# Do not continue with probes that themselves depend on missing commands. This
# still reports every missing command in one invocation.
if [ "${#missing_commands[@]}" -gt 0 ]; then
  print_hard_failure
  exit 1
fi

# Once command prerequisites pass, invalidate a stale success report before any
# fallible probe. Later hard failures therefore cannot leave it looking current.
if [ -n "$REPORT_PATH" ] && [ "$REPORT_PATH_VALID" = "1" ] && ! rm -f -- "$REPORT_PATH"; then
  add_hard_issue "cannot invalidate stale host qualification report: $REPORT_PATH"
fi

host_path() { # absolute host path
  if [ "$FIXTURE_MODE" = "1" ]; then
    printf '%s%s\n' "$FIXTURE_ROOT" "$1"
  else
    printf '%s\n' "$1"
  fi
}

OS_RELEASE_PATH="$(host_path /etc/os-release)"
KERNEL_RELEASE_PATH="$(host_path /proc/sys/kernel/osrelease)"
MEMINFO_PATH="$(host_path /proc/meminfo)"
TRUST_STORE_PATH="$(host_path /etc/ssl/certs/ca-certificates.crt)"

if [ "$(uname -s 2>/dev/null || true)" != "Linux" ]; then
  add_compatibility_issue "qualified OS kernel is Linux"
fi
if [ "$(uname -m 2>/dev/null || true)" != "x86_64" ]; then
  add_compatibility_issue "qualified architecture is x86_64"
fi

OS_ID=""
OS_VERSION=""
if [ -r "$OS_RELEASE_PATH" ]; then
  OS_ID="$(awk -F= '$1 == "ID" { value=$2; gsub(/^"|"$/, "", value); print value; exit }' "$OS_RELEASE_PATH")"
  OS_VERSION="$(awk -F= '$1 == "VERSION_ID" { value=$2; gsub(/^"|"$/, "", value); print value; exit }' "$OS_RELEASE_PATH")"
fi
[ "$OS_ID" = "ubuntu" ] || add_compatibility_issue "qualified distribution is Ubuntu"
[ "$OS_VERSION" = "24.04" ] || add_compatibility_issue "qualified Ubuntu release is 24.04"

KERNEL_RELEASE="$(cat -- "$KERNEL_RELEASE_PATH" 2>/dev/null || true)"
# WSL_DISTRO_NAME exists under both WSL1 and WSL2. Qualification requires the
# kernel's own WSL2 marker as well as Microsoft's kernel marker.
if ! printf '%s' "$KERNEL_RELEASE" | grep -qi 'microsoft' \
  || ! printf '%s' "$KERNEL_RELEASE" | grep -qi 'WSL2'; then
  add_compatibility_issue "qualified topology is WSL2 (kernel evidence required)"
fi

[ -r "$TRUST_STORE_PATH" ] || add_hard_issue "ca-certificates trust store is missing: $TRUST_STORE_PATH"

# Prove the selected interpreter can create a venv and run ensurepip. The probe
# is confined to /tmp and removed on every exit; it never mutates the repo.
VENV_PROBE_ROOT=""
cleanup_probe() {
  if [ -n "$VENV_PROBE_ROOT" ]; then
    rm -rf -- "$VENV_PROBE_ROOT"
  fi
}
trap cleanup_probe EXIT
if VENV_PROBE_ROOT="$(mktemp -d /tmp/zb-host-python-probe.XXXXXX 2>/dev/null)"; then
  if ! "$PYTHON_BIN" -m venv "$VENV_PROBE_ROOT/venv" >/dev/null 2>&1; then
    add_hard_issue "selected Python cannot create a venv: $PYTHON_BIN"
  elif [ ! -x "$VENV_PROBE_ROOT/venv/bin/python" ]; then
    add_hard_issue "selected Python created no executable venv interpreter: $PYTHON_BIN"
  elif ! "$VENV_PROBE_ROOT/venv/bin/python" -m ensurepip --version >/dev/null 2>&1; then
    add_hard_issue "selected Python venv cannot run ensurepip: $PYTHON_BIN"
  fi
else
  add_hard_issue "cannot create the non-repo Python probe directory under /tmp"
fi
cleanup_probe
VENV_PROBE_ROOT=""

MEM_KIB="$(awk '/^MemTotal:/ {print $2; exit}' "$MEMINFO_PATH" 2>/dev/null || true)"
SWAP_KIB="$(awk '/^SwapTotal:/ {print $2; exit}' "$MEMINFO_PATH" 2>/dev/null || true)"
MIN_MEM_KIB=$((47 * 1024 * 1024))
MIN_SWAP_KIB=$((24 * 1024 * 1024))
if ! [[ "$MEM_KIB" =~ ^[0-9]+$ ]] || [ "$MEM_KIB" -lt "$MIN_MEM_KIB" ]; then
  add_compatibility_issue "qualified WSL memory is at least 47 GiB"
fi
if ! [[ "$SWAP_KIB" =~ ^[0-9]+$ ]] || [ "$SWAP_KIB" -lt "$MIN_SWAP_KIB" ]; then
  add_compatibility_issue "qualified WSL swap is at least 24 GiB"
fi

QUALIFIED_COMFY_DIR="${HOME:-}/ComfyUI"
QUALIFIED_MODELS_DIR="$QUALIFIED_COMFY_DIR/models"
QUALIFIED_AUDIO_VENV="${HOME:-}/cockpit-audio-venv"
[ "$COMFY_DIR" = "$QUALIFIED_COMFY_DIR" ] \
  || add_compatibility_issue "custom COMFY_DIR is outside the qualified root: $COMFY_DIR"
[ "$MODELS_DIR" = "$QUALIFIED_MODELS_DIR" ] \
  || add_compatibility_issue "custom COMFY_MODELS_DIR is outside the qualified root: $MODELS_DIR"
[ "$AUDIO_VENV" = "$QUALIFIED_AUDIO_VENV" ] \
  || add_compatibility_issue "custom COCKPIT_AUDIO_VENV is outside the qualified root: $AUDIO_VENV"
if [ -n "${MODEL_ARTIFACT_MANIFEST_FILE:-}" ]; then
  add_compatibility_issue "an external model artifact manifest is not release-qualified"
fi

GPU_ROW="$(nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader,nounits 2>/dev/null | head -n 1 || true)"
IFS=',' read -r GPU_NAME GPU_DRIVER GPU_MEMORY <<<"$GPU_ROW"
GPU_NAME="$(printf '%s' "${GPU_NAME:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
GPU_DRIVER="$(printf '%s' "${GPU_DRIVER:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
GPU_MEMORY="$(printf '%s' "${GPU_MEMORY:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
[ "$GPU_NAME" = "NVIDIA GeForce RTX 5090" ] || add_compatibility_issue "qualified GPU is NVIDIA GeForce RTX 5090"
[ "$GPU_DRIVER" = "591.86" ] || add_compatibility_issue "qualified NVIDIA driver is 591.86"
if ! [[ "$GPU_MEMORY" =~ ^[0-9]+$ ]] || [ "$GPU_MEMORY" -lt 32607 ]; then
  add_compatibility_issue "qualified GPU exposes at least 32607 MiB VRAM"
fi

# Resolve each install target to the nearest existing ancestor before asking
# df. This checks the filesystem that will actually receive a new directory.
nearest_existing_ancestor() {
  local candidate="$1" parent
  while [ ! -e "$candidate" ]; do
    parent="${candidate%/*}"
    [ -n "$parent" ] || parent="/"
    if [ "$parent" = "$candidate" ]; then
      return 1
    fi
    candidate="$parent"
  done
  printf '%s\n' "$candidate"
}

declare -A FS_FREE_KIB=()
declare -A FS_TARGETS=()
RESOLVED_DEVICE=""
filesystem_for_path() { # path [record-target=1]; sets RESOLVED_DEVICE on success
  local requested="$1" record_target="${2:-1}" existing row device free
  RESOLVED_DEVICE=""
  if ! existing="$(nearest_existing_ancestor "$requested")"; then
    add_hard_issue "cannot resolve an existing ancestor for disk target: $requested"
    return 1
  fi
  row="$(df -Pk -- "$existing" 2>/dev/null | awk 'END {print $1 "|" $4}')"
  IFS='|' read -r device free <<<"$row"
  if [ -z "$device" ] || ! [[ "$free" =~ ^[0-9]+$ ]]; then
    add_hard_issue "cannot measure available disk on target filesystem: $requested"
    return 1
  fi
  # Concurrent filesystem activity can change free blocks between probes. Keep
  # the conservative minimum rather than demanding an impossible exact repeat.
  if [ -n "${FS_FREE_KIB[$device]+x}" ] && [ "$free" -gt "${FS_FREE_KIB[$device]}" ]; then
    free="${FS_FREE_KIB[$device]}"
  fi
  FS_FREE_KIB["$device"]="$free"
  if [ "$record_target" = "1" ]; then
    FS_TARGETS["$device"]="${FS_TARGETS[$device]:-}${FS_TARGETS[$device]:+, }$requested"
  fi
  RESOLVED_DEVICE="$device"
}

MODEL_DEVICE=""
if filesystem_for_path "$MODELS_DIR"; then MODEL_DEVICE="$RESOLVED_DEVICE"; fi
filesystem_for_path "$COMFY_DIR" || true
filesystem_for_path "$AUDIO_VENV" || true
filesystem_for_path "$REPO_DIR/node_modules" || true

# Preserve enough genuinely free space for temporary files and safe operation,
# even when a completed prior install supplies all of the profile's bytes.
MIN_LIVE_FREE_KIB=$((20 * 1024 * 1024))
for device in "${!FS_FREE_KIB[@]}"; do
  if [ "${FS_FREE_KIB[$device]}" -lt "$MIN_LIVE_FREE_KIB" ]; then
    add_hard_issue "target filesystem $device requires at least 20 GiB genuinely free (${FS_TARGETS[$device]})"
  fi
done

# Existing managed dependencies count toward idempotent capacity. Credit only
# exact locked model paths and setup-owned dependency roots. In particular, no
# ComfyUI input, output, temp, or arbitrary model bytes are credited.
declare -A CREDITED_PATHS=()
declare -A FS_MANAGED_KIB=()
credit_managed_path() {
  local path="$1" device size
  [ -e "$path" ] || return 0
  [ -z "${CREDITED_PATHS[$path]+x}" ] || return 0
  CREDITED_PATHS["$path"]=1
  if ! filesystem_for_path "$path" 0; then return 0; fi
  device="$RESOLVED_DEVICE"
  [ -n "$device" ] || return 0
  size="$(du -sk -- "$path" 2>/dev/null | awk 'END {print $1}')"
  if ! [[ "$size" =~ ^[0-9]+$ ]]; then
    add_hard_issue "cannot measure installed managed dependency bytes: $path"
    return 0
  fi
  FS_MANAGED_KIB["$device"]=$(( ${FS_MANAGED_KIB[$device]:-0} + size ))
}

MANIFEST_SOURCE="$SCRIPT_DIR/download-models.sh"
MANIFEST_ROW_COUNT=0
if [ ! -r "$MANIFEST_SOURCE" ]; then
  add_hard_issue "cannot read the model artifact manifest source: $MANIFEST_SOURCE"
else
  while IFS='|' read -r subpath _rest; do
    [ -n "$subpath" ] || continue
    case "$subpath" in
      /*|..|../*|*/../*|*/..) add_hard_issue "unsafe locked model subpath in manifest: $subpath"; continue ;;
    esac
    MANIFEST_ROW_COUNT=$((MANIFEST_ROW_COUNT + 1))
    credit_managed_path "$MODELS_DIR/$subpath"
  done < <(awk '/^MANIFEST=\$\(cat <<'\''EOF'\''$/ { inside=1; next } inside && /^EOF$/ { exit } inside { print }' "$MANIFEST_SOURCE")
  if [ "$MANIFEST_ROW_COUNT" -eq 0 ]; then
    add_hard_issue "no locked model rows were found in: $MANIFEST_SOURCE"
  fi
fi
for managed_root in \
  "$COMFY_DIR/venv" \
  "$COMFY_DIR/custom_nodes/ComfyUI-LTXVideo" \
  "$COMFY_DIR/custom_nodes/ComfyUI-Manager" \
  "$COMFY_DIR/custom_nodes/comfyui_controlnet_aux" \
  "$AUDIO_VENV" \
  "$REPO_DIR/node_modules"; do
  credit_managed_path "$managed_root"
done

MIN_DISK_KIB=$((REQUIRED_DISK_GIB * 1024 * 1024))
if [ -n "$MODEL_DEVICE" ]; then
  MODEL_CAPACITY_KIB=$(( ${FS_FREE_KIB[$MODEL_DEVICE]:-0} + ${FS_MANAGED_KIB[$MODEL_DEVICE]:-0} ))
  if [ "$MODEL_CAPACITY_KIB" -lt "$MIN_DISK_KIB" ]; then
    add_hard_issue "$PROFILE profile requires $REQUIRED_DISK_GIB GiB of free plus already-installed managed dependencies on the model target filesystem"
  fi
fi

write_report() { # qualified | unsupported-override
  local status="$1" directory temporary script_sha issued_at eligible fixture_json override_json
  [ -n "$REPORT_PATH" ] || return 0
  [ "$REPORT_PATH_VALID" = "1" ] || return 1
  directory="${REPORT_PATH%/*}"
  [ -n "$directory" ] || directory="/"
  if ! mkdir -p -- "$directory"; then
    echo "Host preflight cannot create report directory: $directory" >&2
    return 1
  fi
  temporary="$(mktemp "$directory/.host-qualification.XXXXXX")" || return 1
  script_sha="$(sha256sum -- "$SCRIPT_PATH" | awk '{print $1}')"
  issued_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  eligible=true
  fixture_json=false
  override_json=false
  if [ "$status" != "qualified" ] || [ "$PROFILE" != "public-alpha" ] \
    || [ "$FIXTURE_MODE" = "1" ] || [ "$ALLOW_UNQUALIFIED" = "1" ]; then eligible=false; fi
  if [ "$FIXTURE_MODE" = "1" ]; then fixture_json=true; fi
  if [ "$ALLOW_UNQUALIFIED" = "1" ]; then override_json=true; fi
  if ! printf '{\n  "schemaVersion": "cockpit-host-qualification-v1",\n  "status": "%s",\n  "profile": "%s",\n  "preflightSha256": "%s",\n  "issuedAt": "%s",\n  "compatibilityIssueCount": %d,\n  "hardSafetyIssueCount": 0,\n  "fixtureMode": %s,\n  "overrideEnabled": %s,\n  "releaseEvidenceEligible": %s\n}\n' \
      "$status" "$PROFILE" "$script_sha" "$issued_at" \
      "${#compatibility_issues[@]}" "$fixture_json" "$override_json" "$eligible" > "$temporary"; then
    rm -f -- "$temporary"
    return 1
  fi
  chmod 600 -- "$temporary" || { rm -f -- "$temporary"; return 1; }
  mv -f -- "$temporary" "$REPORT_PATH"
}

if [ "${#hard_issues[@]}" -gt 0 ]; then
  print_hard_failure
  exit 1
fi

if [ "${#compatibility_issues[@]}" -gt 0 ]; then
  echo "Host preflight found an unqualified compatibility boundary:" >&2
  printf '  - %s\n' "${compatibility_issues[@]}" >&2
  if [ "$ALLOW_UNQUALIFIED" = "1" ]; then
    if ! write_report "unsupported-override"; then
      echo "Host preflight could not atomically write its unsupported report." >&2
      exit 1
    fi
    echo "  ! COCKPIT_ALLOW_UNQUALIFIED_HOST=1: continuing as an explicit unsupported experiment." >&2
    echo "  ! This run cannot satisfy public-alpha clean-machine acceptance." >&2
    exit 0
  fi
  echo "Set COCKPIT_ALLOW_UNQUALIFIED_HOST=1 only for an unsupported local experiment." >&2
  exit 1
fi

if ! write_report "qualified"; then
  echo "Host preflight could not atomically write its qualification report." >&2
  exit 1
fi
if [ "$FIXTURE_MODE" = "1" ]; then
  echo "Host preflight fixture passed for $PROFILE; fixture evidence is never release-eligible."
else
  echo "Host preflight passed: Ubuntu 24.04 / WSL2 / x86_64 / RTX 5090 / driver 591.86 / $PROFILE disk budget."
fi
