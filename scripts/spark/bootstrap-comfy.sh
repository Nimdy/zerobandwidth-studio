#!/usr/bin/env bash
# Sibling aarch64/CUDA 13 Comfy environment. Does not touch the 5090 pin.
# --plan and --check are read-only. No mode starts services or downloads models.
#
# Python comes from ONE exact, SHA-256-locked closure
# (ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.lock.txt), installed
# with --require-hashes --only-binary=:all:, then verified to equal that lock with
# nothing missing and nothing extra. pip check stays strict except for one upstream
# metadata defect, accepted only once proven (see the README beside the lock).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
LOCK="${ZB_COMFY_LOCK:-$REPO_DIR/ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.lock.txt}"
# The exact `pip check` report caused by NVIDIA's nvidia-cusparselt-cu13 0.8.0 aarch64
# wheel declaring the platform tag manylinux2014_sbsa. Accepted only with proof
# (verify_known_pip_check_report); never filtered or matched loosely.
KNOWN_UPSTREAM_PIP_CHECK='nvidia-cusparselt-cu13 0.8.0 is not supported on this platform'
ROOT="${ZB_COMFY_ROOT:-${HOME:?}/work/zb-studio/ComfyUI}"
COMFY_SHA="${ZB_COMFY_SHA:-989d93d0d968e704c589ce0146bb18c77f6b50cc}"
LTX_SHA="${ZB_LTXVIDEO_SHA:-220e1d45aa0469f518e982102fca4dca92a61862}"
KJ_SHA="${ZB_KJNODES_SHA:-ab72eda7ffad6280422d71ab7d54d3fb87c0ba18}"
# The Licon MSR nodes (no Python dependencies). The 5090 keeps its own validated pin in
# ComfyUI/validated-runtime.env; this is the Spark's.
MSR_SHA="${ZB_MSR_SHA:-03061c18f8a79d26f3c63931dd8e28f5e5d872a6}"
PYTHON="${ZB_PYTHON:-python3.12}"

MODE=install
case "${1:-}" in
  "") ;;
  --plan) MODE=plan ;;
  --check) MODE=check ;;
  --help|-h)
    echo "Usage: $0 [--plan|--check]"
    echo "Install missing pinned sources and a fresh ARM64 venv; preserve existing environments."
    exit 0 ;;
  *) echo "Unknown argument: $1" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "Only one mode is accepted." >&2; exit 2; }
die() { echo "Comfy bootstrap refused: $*" >&2; exit 1; }
# PIP_CONFIG_FILE=/dev/null: a user or site pip.conf cannot add indexes, --user or
# other options to the locked install.
export GIT_OPTIONAL_LOCKS=0 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_INPUT=1 \
  PIP_CONFIG_FILE=/dev/null

[ "${COCKPIT_HARDWARE_PROFILE:-}" != rtx5090 ] || die "rtx5090 must use ComfyUI/setup.sh"
[ "$(uname -m)" = aarch64 ] || die "requires aarch64; no x86_64 wheels or host overrides are supported"
command -v git >/dev/null 2>&1 || die "git is missing"
command -v "$PYTHON" >/dev/null 2>&1 || die "Python 3.12.3 is missing (ZB_PYTHON=$PYTHON)"
[ "$("$PYTHON" -I -B -c 'import platform; print(platform.python_version())')" = 3.12.3 ] || die "requires Python 3.12.3"
while [[ "$ROOT" = */ ]]; do ROOT="${ROOT%/}"; done
[[ "$ROOT" = /* && "$ROOT" != / && "$ROOT" != "$HOME" ]] || die "ZB_COMFY_ROOT must be a dedicated absolute directory"
[[ "$ROOT" != *'|'* && "$ROOT" != *$'\n'* && "$ROOT" != *$'\r'* ]] || die "install path contains unsupported control/delimiter characters"
for revision in "$COMFY_SHA" "$LTX_SHA" "$KJ_SHA" "$MSR_SHA"; do
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || die "every source revision must be a full lowercase commit SHA"
done

# The lock is validated before anything is read from or written to the target.
# Accepted lines: comments, the two index options it was resolved against, an exact
# `name==version \` requirement and its `--hash=sha256:<64 hex>` continuations.
# Anything else (a range, a URL, -e, -r, --find-links, a requirement with no hash)
# refuses the whole lock.
[ -f "$LOCK" ] && [ ! -L "$LOCK" ] || die "Python lock is missing or not a regular file: $LOCK"
case "$(basename "$LOCK")" in
  *-linux-aarch64-*.lock.txt) ;;
  *) die "Python lock is not an aarch64 lock: $LOCK" ;;
esac
LOCK_COUNT="$(awk '
  function fail(text) { bad = text; exit 1 }
  /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
  $0 == "--index-url https://pypi.org/simple" || $0 == "--extra-index-url https://download.pytorch.org/whl/cu130" { next }
  /^[A-Za-z0-9][A-Za-z0-9._-]*==[^ \\]+ \\$/ {
    if (open != "") fail(open " has no hash")
    open = $1; hashes = 0; count++; next
  }
  /^    --hash=sha256:[0-9a-f]+( \\)?$/ {
    if (open == "") fail($0)
    digest = $1; sub(/^--hash=sha256:/, "", digest)
    if (length(digest) != 64) fail(open " has a malformed sha256")
    hashes++
    if ($0 !~ / \\$/) open = ""
    next
  }
  { fail($0) }
  END {
    if (bad == "" && open != "") bad = open " has no hash"
    if (bad == "" && count == 0) bad = "no locked requirements"
    if (bad != "") { print "invalid lock entry: " bad > "/dev/stderr"; exit 1 }
    print count
  }' "$LOCK")" || die "Python lock is not an exact, fully hashed lock: $LOCK"

SOURCES=(
  "$ROOT|https://github.com/comfyanonymous/ComfyUI.git|$COMFY_SHA"
  "$ROOT/custom_nodes/ComfyUI-LTXVideo|https://github.com/Lightricks/ComfyUI-LTXVideo.git|$LTX_SHA"
  "$ROOT/custom_nodes/ComfyUI-KJNodes|https://github.com/kijai/ComfyUI-KJNodes.git|$KJ_SHA"
  "$ROOT/custom_nodes/ComfyUI-LTX2.5-MSR|https://github.com/liconstudio/ComfyUI-LTX2.5-MSR.git|$MSR_SHA"
)
MISSING=0
inspect_source() {
  local directory="$1" origin="$2" revision="$3" top worktree_status ancestor
  ancestor="$directory"
  while [ "$ancestor" != / ]; do
    [ ! -L "$ancestor" ] || die "source directory or ancestor is a symlink: $ancestor"
    ancestor="$(dirname "$ancestor")"
  done
  if [ ! -e "$directory" ]; then
    echo "MISSING source: $directory ($origin @ $revision)"
    MISSING=$((MISSING + 1))
    return
  fi
  [ -d "$directory/.git" ] || [ -f "$directory/.git" ] || die "existing source is not a Git checkout: $directory"
  top="$(git -C "$directory" rev-parse --show-toplevel)" || die "cannot inspect $directory"
  [ "$top" = "$(cd "$directory" && pwd -P)" ] || die "source is not its own checkout: $directory"
  [ "$(git -C "$directory" remote get-url origin)" = "$origin" ] || die "origin differs at $directory; nothing was rewritten"
  [ "$(git -C "$directory" rev-parse HEAD)" = "$revision" ] || die "revision differs at $directory; nothing was checked out"
  # ComfyUI's input/ and output/ are its media directories, not source: a reset that
  # clears them removes the tracked placeholder files there, and that is not drift.
  local pathspec=()
  [ "$directory" != "$ROOT" ] || pathspec=(-- . ':(exclude)input' ':(exclude)output')
  worktree_status="$(git -C "$directory" status --porcelain=v1 --untracked-files=all "${pathspec[@]}")" \
    || die "cannot inspect worktree at $directory"
  [ -z "$worktree_status" ] || die "worktree is dirty at $directory; nothing was reset"
  echo "OK source: $directory @ $revision"
}
for spec in "${SOURCES[@]}"; do
  IFS='|' read -r directory origin revision <<< "$spec"
  inspect_source "$directory" "$origin" "$revision"
done

check_venv() {
  local python="$ROOT/venv/bin/python" output
  [ -x "$python" ] || die "existing venv is incomplete at $ROOT/venv; choose a fresh install root or repair it explicitly"
  [ "$("$python" -I -B -c 'import platform; print(platform.python_version())')" = 3.12.3 ] || die "existing venv Python differs; it was preserved"
  "$python" -I -B - "$ROOT" "$LOCK" <<'PY' || die "installed distributions differ from the lock or the pinned sources; the venv was preserved"
import importlib.metadata as metadata
import pathlib
import re
import sys
from packaging.requirements import Requirement

root, lock = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
expected = {"torch": "2.11.0+cu130", "torchvision": "0.26.0+cu130",
            "torchaudio": "2.11.0+cu130", "comfy-kitchen": "0.2.41", "kornia": "0.7.4"}
for name, version in expected.items():
    actual = metadata.version(name)
    if actual != version:
        raise RuntimeError(f"{name}: expected {version}, found {actual}; existing venv preserved")

# The venv must be exactly the lock: same names, same versions, nothing extra.
def canonical(name):
    return re.sub(r"[-_.]+", "-", name).lower()
locked = {}
for line in lock.read_text(encoding="utf-8").splitlines():
    match = re.match(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+) \\$", line)
    if match:
        locked[canonical(match.group(1))] = match.group(2)
installed = {canonical(item.metadata["Name"]): item.version for item in metadata.distributions()}
problems = [f"missing {name}=={version}" for name, version in sorted(locked.items()) if name not in installed]
problems += [f"{name}: locked {version}, installed {installed[name]}"
             for name, version in sorted(locked.items()) if name in installed and installed[name] != version]
problems += [f"not in lock: {name}=={version}" for name, version in sorted(installed.items()) if name not in locked]
if problems:
    raise SystemExit("; ".join(problems))
print(f"OK venv equals the lock: {len(locked)} distributions")

seen = set()
def require(requirement):
    if requirement.marker and not requirement.marker.evaluate():
        return
    key = (requirement.name.lower(), tuple(sorted(requirement.extras)))
    actual = metadata.version(requirement.name)
    if requirement.url or (requirement.specifier and actual not in requirement.specifier):
        raise RuntimeError(f"Cannot verify installed requirement: {requirement}")
    if key in seen:
        return
    seen.add(key)
    for extra in requirement.extras:
        for text in metadata.requires(requirement.name) or ():
            dependency = Requirement(text)
            if dependency.marker and dependency.marker.evaluate({"extra": extra}):
                dependency.marker = None
                require(dependency)

for source in (root, root / "custom_nodes/ComfyUI-LTXVideo", root / "custom_nodes/ComfyUI-KJNodes"):
    requirements = source / "requirements.txt"
    if not requirements.is_file():
        raise RuntimeError(f"Missing requirements file: {requirements}")
    for line in requirements.read_text().splitlines():
        line = line.split(" #", 1)[0].strip()
        if line and not line.startswith("#"):
            require(Requirement(line))
PY
  [ -x "$ROOT/venv/bin/hf" ] || die "the hf command (huggingface_hub) is missing from $ROOT/venv; scripts/spark/fetch-models.sh needs it"
  local output proof
  if ! output="$("$python" -I -B -m pip check 2>&1)"; then
    printf '%s\n' "$output" >&2
    if [ "$output" != "$KNOWN_UPSTREAM_PIP_CHECK" ]; then
      die "pip check failed; the environment at $ROOT/venv is installed but NOT ACCEPTED"
    fi
    # The exact known report and nothing else: accepted only once proven to be NVIDIA's
    # mislabelled platform tag on an intact, loadable library (python-locks/README.md).
    if ! proof="$(verify_known_pip_check_report "$python" 2>&1)"; then
      printf '%s\n' "$proof" >&2
      echo "NOTE: pip check reported only the known cuSPARSELt platform tag, but its proof failed above." >&2
      die "pip check failed; the environment at $ROOT/venv is installed but NOT ACCEPTED"
    fi
    echo "ACCEPTED pip check report: $KNOWN_UPSTREAM_PIP_CHECK"
    echo "  $proof"
  fi
}

# THE ONE pip check REPORT THIS INSTALLER ACCEPTS (owner decision, 2026-11-07), and only
# with proof that it is NVIDIA's platform-tag mislabel, not a dependency problem: the exact
# distribution torch requires, whose own WHEEL declares only manylinux2014_sbsa (a tag pip
# does not know), on Linux aarch64, every installed file equal to its RECORD hash, and its
# library a 64-bit little-endian AArch64 ELF. Read from disk only: no torch import, so the
# check stays free of GPU libraries. Any other pip check output, alone or beside it, is refused.
verify_known_pip_check_report() { # python
  "$1" -I -B - verify-cusparselt <<'PY'
import base64, csv, hashlib, io, platform, struct, sys
from importlib import metadata

NAME, VERSION, TAG, LIBRARY = "nvidia-cusparselt-cu13", "0.8.0", "py3-none-manylinux2014_sbsa", "libcusparseLt.so.0"
EM_AARCH64 = 183
problems = []
if sys.platform != "linux" or platform.machine() != "aarch64":
    problems.append(f"platform is {sys.platform}/{platform.machine()}, not linux/aarch64")
dist = metadata.distribution(NAME)
if dist.version != VERSION:
    problems.append(f"{NAME} is {dist.version}, not {VERSION}")
tags = [line.split(":", 1)[1].strip() for line in (dist.read_text("WHEEL") or "").splitlines() if line.startswith("Tag:")]
if tags != [TAG]:
    problems.append(f"WHEEL tags are {tags}, not [{TAG!r}]")
checked, library = 0, None
for row in csv.reader(io.StringIO(dist.read_text("RECORD") or "")):
    if len(row) < 2 or not row[1]:
        continue
    algorithm, _, expected = row[1].partition("=")
    if algorithm != "sha256":
        problems.append(f"{row[0]}: RECORD hash {algorithm} is not sha256")
        continue
    data = dist.locate_file(row[0]).read_bytes()
    if base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode() != expected:
        problems.append(f"{row[0]} differs from its RECORD hash")
    checked += 1
    if row[0].endswith("/" + LIBRARY):
        library = data
if library is None:
    problems.append(f"RECORD lists no {LIBRARY}")
elif not (library[:4] == b"\x7fELF" and library[4] == 2 and library[5] == 1 and struct.unpack_from("<H", library, 18)[0] == EM_AARCH64):
    problems.append(f"{LIBRARY} is not a 64-bit little-endian AArch64 ELF")
if problems:
    print("; ".join(problems))
    sys.exit(1)
print(f"proven: {NAME} {VERSION} declares only {TAG}; linux/aarch64; "
      f"{checked} installed files equal RECORD; {LIBRARY} is an AArch64 ELF")
PY
}

EXISTING_VENV=0
if [ -e "$ROOT/venv" ] || [ -L "$ROOT/venv" ]; then
  [ ! -L "$ROOT/venv" ] || die "venv is a symlink; it was preserved"
  [ "$MISSING" -eq 0 ] || die "existing venv has missing pinned sources; no source or environment was changed"
  check_venv
  EXISTING_VENV=1
  echo "OK existing venv: preserved without pip install"
else
  MISSING=$((MISSING + 1))
  echo "MISSING venv: $ROOT/venv (Python 3.12.3, torch 2.11.0/CUDA 13.0)"
fi
echo "PYTHON: $LOCK_COUNT exact, SHA-256-locked distributions from ${LOCK#"$REPO_DIR"/} (pip --require-hashes --only-binary=:all:)"
echo "PIP CHECK: strict, except the one report '$KNOWN_UPSTREAM_PIP_CHECK' (upstream WHEEL tag manylinux2014_sbsa),"
echo "           accepted only when proven to be that mislabel on an intact AArch64 library (python-locks/README.md)."
echo "NOTE: audio/QA environments are separate; no x86_64 audio or CUDA lock is applied."
if [ "$MODE" = plan ]; then
  echo "PLAN: install only the missing sources/venv above; no files, services or models changed."
  exit 0
fi
if [ "$MODE" = check ]; then
  [ "$MISSING" -eq 0 ] || die "$MISSING installation component(s) missing; run --plan before explicit install"
  echo "BOOTSTRAP_CHECK_OK (source and installed metadata; no GPU import/execution)"
  exit 0
fi

# All existing sources and any existing venv passed read-only checks before writes.
for spec in "${SOURCES[@]}"; do
  IFS='|' read -r directory origin revision <<< "$spec"
  if [ ! -e "$directory" ]; then
    mkdir -p "$(dirname "$directory")"
    git clone --no-checkout "$origin" "$directory"
    git -C "$directory" fetch --depth 1 origin "$revision"
    git -C "$directory" checkout --detach FETCH_HEAD
  fi
  inspect_source "$directory" "$origin" "$revision"
done
if [ "$EXISTING_VENV" -eq 0 ]; then
  mkdir "$ROOT/venv" || die "venv appeared after preflight; it was not overwritten"
  "$PYTHON" -I -B -m venv "$ROOT/venv"
  PYTHON_ENV="$ROOT/venv/bin/python"
  # One resolver pass over the exact closure (it includes pip, setuptools and wheel).
  # Every artifact must be a wheel matching a locked SHA-256; a dependency missing
  # from the lock is refused by --require-hashes rather than fetched unpinned.
  "$PYTHON_ENV" -I -B -m pip install --require-hashes --only-binary=:all: -r "$LOCK"
  # A record of what this run installed, written before verification so a refused
  # environment still says what it holds. It is not a lock; the lock is in the tree.
  "$PYTHON_ENV" -I -B -m pip freeze > "$ROOT/venv/pip-freeze-aarch64.txt"
  check_venv
fi
echo "BOOTSTRAP_OK (no service start, model download or GPU import/execution)"
