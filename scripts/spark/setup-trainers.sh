#!/usr/bin/env bash
# Install the subject-training backends on a DGX Spark (2026-12-02; before this, both were installed by hand and no
# repository file could recreate them). No arguments prints a plan and changes nothing.
#
#   bash scripts/spark/setup-trainers.sh --plan          read-only plan
#   bash scripts/spark/setup-trainers.sh --ai-toolkit    ostris/ai-toolkit at its pin, venv from the committed freeze
#   bash scripts/spark/setup-trainers.sh --ltx-trainer   Lightricks ltx-trainer 1.6.2 (LTX-2 v1.6.2), venv from the committed uv.lock
#   bash scripts/spark/setup-trainers.sh --all           both
#   bash scripts/spark/setup-trainers.sh --check         verify installed ones; no writes, no network
#
# Layout (lib/training/trainer-backends.ts reads exactly this): $ZB_TRAINERS_DIR (default ~/work/zb-studio/trainers)
#   ai-toolkit/{src,venv,venv-lock.txt,env.sh,hf-home,models}          models/ = read-only links into ComfyUI's models
#   ltx-trainer-1.6.2/{src/LTX-2,venv,tools,cache,hf-home,models}
# An install is ACCEPTED only when its environment equals the committed lock (ComfyUI/python-locks/trainers/); anything else
# ends "installed but NOT ACCEPTED" (exit 1). An existing install directory is refused, never modified. CPU and network
# only: CUDA_VISIBLE_DEVICES is empty for every step. No model weight is downloaded; the model links require weights
# that --models installs and weights of the OPTIONAL groups ltx25-dev, ltx25-dev-bf16 and ltx25-bf16
# (bash scripts/spark/fetch-models.sh <group>). Until they are all present nothing is installed and the exit is 3.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
LOCKS="$REPO/ComfyUI/python-locks/trainers"
ROOT="${ZB_TRAINERS_DIR:-$HOME/work/zb-studio/trainers}"
MODELS="${COMFY_MODELS_DIR:-${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}/models}"
PY=/usr/bin/python3.12
AITK_PIN=ecee894ed2b1f3716d9d7326693061ec1a3105bb
AITK_URL=https://github.com/ostris/ai-toolkit.git
AITK_LOCK="$LOCKS/ai-toolkit-ecee894.venv-lock.txt"
AITK_TORCH_INDEX=https://download.pytorch.org/whl/cu130
AITK_FILES=(
  diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors
  text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors
  vae/ltx-2.5-video-vae-conv-bf16.safetensors
  vae/ltx-2.5-audio-vae-bf16.safetensors
)
LTX_PIN=f0f2f8607189c78a72420b2b63cb1975b5eca179   # LTX-2 tag v1.6.2
LTX_URL=https://github.com/Lightricks/LTX-2.git
LTX_UV_LOCK="$LOCKS/ltx-trainer-1.6.2.uv.lock"
LTX_FREEZE="$LOCKS/ltx-trainer-1.6.2.venv-freeze.txt"
UV_VERSION=0.12.19
LTX_FILES=(
  diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors
  text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors
  vae/ltx-2.5-video-vae-conv-bf16.safetensors
)
export CUDA_VISIBLE_DEVICES="" PIP_DISABLE_PIP_VERSION_CHECK=1

die() { echo "setup-trainers: $*" >&2; exit 2; }
not_accepted() { echo "INSTALLED BUT NOT ACCEPTED: $*" >&2; exit 1; }
STAGES=(); MODE=plan
for arg in "$@"; do
  case "$arg" in
    --plan) MODE=plan ;;
    --check) MODE=check ;;
    --ai-toolkit) MODE=install; STAGES+=(aitk) ;;
    --ltx-trainer) MODE=install; STAGES+=(ltx) ;;
    --all) MODE=install; STAGES+=(aitk ltx) ;;
    *) die "unknown argument: $arg" ;;
  esac
done
[ "$(uname -m)" = aarch64 ] || die 'the trainer installs are qualified on the DGX Spark (aarch64) only'

links_ok() { # dir files...
  local dir=$1; shift; local f
  for f in "$@"; do
    [ -L "$dir/models/$f" ] && [ "$(readlink "$dir/models/$f")" = "$MODELS/$f" ] && [ -f "$MODELS/$f" ] || { echo "model link $dir/models/$f -> $MODELS/$f missing or wrong"; return 1; }
  done
}
make_links() { # dir files...
  local dir=$1; shift; local f
  for f in "$@"; do
    [ -f "$MODELS/$f" ] || not_accepted "model file $MODELS/$f is not installed; run setup-studio.sh --models first"
    mkdir -p "$(dirname "$dir/models/$f")"; ln -s "$MODELS/$f" "$dir/models/$f"
  done
}
aitk_freeze() { "$ROOT/ai-toolkit/venv/bin/python" -m pip freeze --all 2>/dev/null | grep -vE '^(pip|setuptools|wheel)==' ; }
ltx_freeze() { "$ROOT/ltx-trainer-1.6.2/tools/bin/uv" pip list --format=freeze --python "$ROOT/ltx-trainer-1.6.2/venv/bin/python" 2>/dev/null; }

check_aitk() {
  local d="$ROOT/ai-toolkit"
  [ -d "$d" ] || { echo "ai-toolkit: not installed"; return 1; }
  [ "$(git -C "$d/src" rev-parse HEAD 2>/dev/null)" = "$AITK_PIN" ] || { echo "ai-toolkit: src is not at $AITK_PIN"; return 1; }
  diff -q <(aitk_freeze | sort) <(grep -vE '^(pip|setuptools|wheel)==' "$AITK_LOCK" | sort) >/dev/null || { echo "ai-toolkit: venv differs from the committed lock"; return 1; }
  cmp -s "$d/venv-lock.txt" "$AITK_LOCK" || { echo "ai-toolkit: venv-lock.txt differs from the committed lock"; return 1; }
  links_ok "$d" "${AITK_FILES[@]}" || return 1
  echo "ai-toolkit: OK ($AITK_PIN, venv equals the committed lock, model links resolve)"
}
check_ltx() {
  local d="$ROOT/ltx-trainer-1.6.2"
  [ -d "$d" ] || { echo "ltx-trainer 1.6.2: not installed"; return 1; }
  [ "$(git -C "$d/src/LTX-2" rev-parse HEAD 2>/dev/null)" = "$LTX_PIN" ] || { echo "ltx-trainer: src is not at $LTX_PIN"; return 1; }
  cmp -s "$d/src/LTX-2/uv.lock" "$LTX_UV_LOCK" || { echo "ltx-trainer: uv.lock differs from the committed lock"; return 1; }
  diff -q <(ltx_freeze | sort) <(sort "$LTX_FREEZE") >/dev/null || { echo "ltx-trainer: venv differs from the committed freeze"; return 1; }
  links_ok "$d" "${LTX_FILES[@]}" || return 1
  echo "ltx-trainer 1.6.2: OK ($LTX_PIN, venv equals the committed lock, model links resolve)"
}

if [ "$MODE" = plan ]; then
  printf 'PLAN ONLY: nothing changes\nroot=%s\nmodels=%s\n' "$ROOT" "$MODELS"
  printf 'ai-toolkit: %s @ %s; venv from %s (%s lines); torch from %s\n' "$AITK_URL" "$AITK_PIN" "${AITK_LOCK#$REPO/}" "$(wc -l < "$AITK_LOCK")" "$AITK_TORCH_INDEX"
  printf 'ltx-trainer 1.6.2: %s @ %s; uv %s; venv from %s\n' "$LTX_URL" "$LTX_PIN" "$UV_VERSION" "${LTX_UV_LOCK#$REPO/}"
  for d in ai-toolkit ltx-trainer-1.6.2; do [ -e "$ROOT/$d" ] && echo "existing $ROOT/$d will be refused (check it with --check)" || echo "$ROOT/$d will be created"; done
  for f in "${AITK_FILES[@]}" "${LTX_FILES[@]}"; do [ -f "$MODELS/$f" ] || echo "MISSING model file (run --models first): $f"; done
  exit 0
fi
if [ "$MODE" = check ]; then
  rc=0; check_aitk || rc=1; check_ltx || rc=1; exit $rc
fi

install_aitk() {
  local d="$ROOT/ai-toolkit"
  [ ! -e "$d" ] || die "$d exists; it is preserved (verify it with --check, or move it aside to reinstall)"
  mkdir -p "$d"
  echo "== ai-toolkit: source $AITK_PIN"
  git clone --quiet "$AITK_URL" "$d/src"
  git -C "$d/src" checkout --quiet --detach "$AITK_PIN"
  echo "== ai-toolkit: venv ($($PY --version))"
  "$PY" -m venv "$d/venv"
  export PIP_CACHE_DIR="$d/.pip-cache"
  "$d/venv/bin/python" -m pip install --quiet --upgrade pip wheel
  # The torch trio first from its own index (as ai-toolkit's manager does for cu130), then every other pin from the
  # committed freeze, with the torch pages as find-links so the +cu130 local versions resolve.
  local fl=(--find-links "$AITK_TORCH_INDEX/torch/" --find-links "$AITK_TORCH_INDEX/torchaudio/" --find-links "$AITK_TORCH_INDEX/torchvision/")
  "$d/venv/bin/python" -m pip install --quiet $(grep -E '^(torch|torchvision|torchaudio)==' "$AITK_LOCK" | sed 's/+cu130//') --index-url "$AITK_TORCH_INDEX"
  "$d/venv/bin/python" -m pip install --quiet --no-deps -r "$AITK_LOCK" "${fl[@]}"
  "$d/venv/bin/python" -m pip check || echo "(pip check output above is reported, not hidden)"
  cp "$AITK_LOCK" "$d/venv-lock.txt"
  mkdir -p "$d/hf-home"
  cat > "$d/env.sh" <<EOF
# Source before running ai-toolkit by hand:  . $d/env.sh   (written by scripts/spark/setup-trainers.sh)
export AITK_ROOT="$d"
export HF_HUB_OFFLINE=1
export HF_HOME="$d/hf-home"
export MODELS_PATH="$d/models"
export TRITON_PTXAS_BLACKWELL_PATH=/usr/local/cuda/bin/ptxas
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
export TOKENIZERS_PARALLELISM=false
export PYTHONUNBUFFERED=1
EOF
  make_links "$d" "${AITK_FILES[@]}"
  check_aitk || not_accepted "ai-toolkit (see the line above)"
}
install_ltx() {
  local d="$ROOT/ltx-trainer-1.6.2"
  [ ! -e "$d" ] || die "$d exists; it is preserved (verify it with --check, or move it aside to reinstall)"
  mkdir -p "$d/src"
  echo "== ltx-trainer: uv $UV_VERSION"
  "$PY" -m venv "$d/tools"
  "$d/tools/bin/python" -m pip install --quiet "uv==$UV_VERSION"
  [ "$("$d/tools/bin/uv" --version | awk '{print $2}')" = "$UV_VERSION" ] || not_accepted "uv is not $UV_VERSION"
  echo "== ltx-trainer: source $LTX_PIN (v1.6.2)"
  git clone --quiet "$LTX_URL" "$d/src/LTX-2"
  git -C "$d/src/LTX-2" checkout --quiet --detach "$LTX_PIN"
  cp "$LTX_UV_LOCK" "$d/src/LTX-2/uv.lock"
  # Every workspace package and the default groups, as the working 1.6.2 install had (151 distributions: ltx-core,
  # ltx-pipelines, ltx-trainer and their dev tools). --package ltx-trainer alone leaves 30 of them out.
  echo "== ltx-trainer: venv from the committed uv.lock"
  ( cd "$d/src/LTX-2" && UV_CACHE_DIR="$d/cache/uv" UV_PROJECT_ENVIRONMENT="$d/venv" UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy \
      "$d/tools/bin/uv" sync --frozen --all-packages --python "$PY" )
  mkdir -p "$d/hf-home"
  make_links "$d" "${LTX_FILES[@]}"
  check_ltx || not_accepted "ltx-trainer (see the line above)"
}
# THE MODEL FILES COME FIRST (installation lifecycle review, 2026-12-12). Several of them belong to OPTIONAL model groups
# that the default --models stage does not fetch. Checked only at the end, a fresh install cloned and built a
# multi-gigabyte environment, then ended "NOT ACCEPTED" and left the directory a rerun refuses. Now nothing is created
# until every file each selected backend links is in place; exit 3 names the groups to fetch.
missing_groups=() missing_files=()
for stage in "${STAGES[@]}"; do
  case "$stage" in aitk) wanted=("${AITK_FILES[@]}") ;; ltx) wanted=("${LTX_FILES[@]}") ;; esac
  for f in "${wanted[@]}"; do
    [ -f "$MODELS/$f" ] && continue
    missing_files+=("$f")
    group="$(awk -F'\t' -v sub_dir="${f%%/*}" -v name="${f##*/}" '$1 !~ /^#/ && $3 == sub_dir { n = split($2, p, "/"); if (p[n] == name) { print $6; exit } }' "$REPO/scripts/spark/models.tsv")"
    [ -n "$group" ] || group="the default --models stage"
    [[ " ${missing_groups[*]} " == *" $group "* ]] || missing_groups+=("$group")
  done
done
if [ "${#missing_files[@]}" -gt 0 ]; then
  echo "setup-trainers: nothing installed: the trainers link model files that are not in $MODELS:" >&2
  printf '  missing %s\n' "${missing_files[@]}" >&2
  echo "Fetch them first (model licence acceptance may be required), then run this again:" >&2
  for group in "${missing_groups[@]}"; do
    case "$group" in
      "the default --models stage") echo "  bash scripts/spark/setup-studio.sh --models" >&2 ;;
      *) echo "  bash scripts/spark/fetch-models.sh $group" >&2 ;;
    esac
  done
  exit 3
fi
mkdir -p "$ROOT"
for stage in "${STAGES[@]}"; do
  case "$stage" in aitk) install_aitk ;; ltx) install_ltx ;; esac
done
echo 'Trainer installs ACCEPTED. This is an installation check, not a training qualification.'
