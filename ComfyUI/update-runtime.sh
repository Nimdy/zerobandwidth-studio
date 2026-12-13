#!/usr/bin/env bash
# Move the local render stack from the VALIDATED pins to the CANDIDATE pins,
# deliberately: plan, snapshot, apply, verify, then promote or roll back.
#
#   ./ComfyUI/update-runtime.sh                 plan: installed vs candidate, touches nothing
#   ./ComfyUI/update-runtime.sh --snapshot      write a rollback snapshot (revisions, pip freeze, start.sh)
#   ./ComfyUI/update-runtime.sh --apply         move checkouts + Python roots to the candidate pins
#   ./ComfyUI/update-runtime.sh --stage-text-encoder   download the vendor's newer encoder BESIDE the current one
#   ./ComfyUI/update-runtime.sh --rollback DIR  restore the checkouts and start.sh from a snapshot
#   ./ComfyUI/update-runtime.sh --promote       candidate-runtime.env -> validated-runtime.env, after a real render
#
# RULES, each one a lesson on this rig:
#   - It NEVER starts or stops ComfyUI. The owner owns the stack. --apply refuses
#     while :8188 answers, because a checkout moved under a running server is a
#     server running code it did not load.
#   - Torch stays cu130 and kornia stays 0.7.4 no matter what a requirements
#     file says: cu128 silently disables the comfy-kitchen CUDA backend, and
#     kornia 0.8 breaks the LTXVideo import.
#   - Nothing is promoted by this script's word. --promote copies pins; the
#     qualification is a real render the owner watched.
set -euo pipefail
SNAP_DIR=""
PRE_UPDATE_COPY=""
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMFY_DIR="${COMFY_DIR:-$HOME/ComfyUI}"
COMFY_PYTHON="${COMFY_PYTHON:-$COMFY_DIR/venv/bin/python}"
MODELS_DIR="${COMFY_MODELS_DIR:-$COMFY_DIR/models}"
PORT="${COMFY_PORT:-8188}"
VALIDATED="$SCRIPT_DIR/validated-runtime.env"
CANDIDATE="$SCRIPT_DIR/candidate-runtime.env"
TORCH_INDEX="${COCKPIT_TORCH_INDEX:-https://download.pytorch.org/whl/cu130}"
say() { printf "\n\033[36m▸ %s\033[0m\n" "$*"; }
die() { echo "  ✗ $*" >&2; exit 1; }
[ -r "$VALIDATED" ] || die "missing $VALIDATED"
[ -r "$CANDIDATE" ] || die "missing $CANDIDATE"
# shellcheck disable=SC1090
source "$VALIDATED"
# shellcheck disable=SC1090
source "$CANDIDATE"

is_up() { curl -sf -m 2 "http://127.0.0.1:$PORT/system_stats" >/dev/null 2>&1; }
rev_of() { if [ -e "$1/.git" ]; then git -C "$1" rev-parse HEAD 2>/dev/null || echo "not-a-checkout"; elif [ -e "$1" ]; then echo "plain-folder"; else echo "absent"; fi; }
short() { printf "%.12s" "$1"; }

plan() {
  say "Plan: installed → candidate (nothing is changed by this)"
  printf "  %-22s %-14s %-14s\n" "component" "installed" "candidate"
  printf "  %-22s %-14s %-14s\n" "ComfyUI" "$(short "$(rev_of "$COMFY_DIR")")" "$(short "$CANDIDATE_COMFYUI_REVISION") ($CANDIDATE_COMFYUI_TAG)"
  printf "  %-22s %-14s %-14s\n" "ComfyUI-LTXVideo" "$(short "$(rev_of "$COMFY_DIR/custom_nodes/ComfyUI-LTXVideo")")" "$(short "$CANDIDATE_COMFYUI_LTXVIDEO_REVISION")"
  printf "  %-22s %-14s %-14s\n" "ComfyUI-LTX2.5-MSR" "$(short "$(rev_of "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR")")" "$(short "$CANDIDATE_COMFYUI_MSR_REVISION")"
  printf "  %-22s %-14s %-14s\n" "ComfyUI-KJNodes" "$(short "$(rev_of "$COMFY_DIR/custom_nodes/ComfyUI-KJNodes")")" "$(short "$CANDIDATE_COMFYUI_KJNODES_REVISION")"
  echo
  echo "  Python roots that move (torch $COMFY_TORCH_VERSION, kornia $COMFY_KORNIA_VERSION, comfy-kitchen $COMFY_KITCHEN_VERSION stay):"
  for spec in "comfyui-frontend-package=$CANDIDATE_COMFYUI_FRONTEND_PACKAGE_VERSION" "comfyui-workflow-templates=$CANDIDATE_COMFYUI_WORKFLOW_TEMPLATES_VERSION" "comfyui-embedded-docs=$CANDIDATE_COMFYUI_EMBEDDED_DOCS_VERSION" "comfy-aimdo=$CANDIDATE_COMFY_AIMDO_VERSION"; do
    name="${spec%%=*}"; want="${spec#*=}"
    have="$("$COMFY_PYTHON" -m pip show "$name" 2>/dev/null | sed -n 's/^Version: //p')"
    printf "    %-32s %-10s → %s\n" "$name" "${have:-missing}" "$want"
  done
  echo
  local enc="$MODELS_DIR/$CANDIDATE_TEXT_ENCODER_SUBPATH"
  if [ -f "$enc" ]; then
    local bytes; bytes=$(stat -c %s "$enc")
    if [ "$bytes" = "$CANDIDATE_TEXT_ENCODER_BYTES" ]; then echo "  Text encoder: already the vendor's 2026-08-17 file ($bytes bytes)."
    else echo "  Text encoder: local $bytes bytes vs hub $CANDIDATE_TEXT_ENCODER_BYTES — the vendor's 2026-08-17 update is not installed. --stage-text-encoder downloads it beside this one."; fi
  fi
  echo
  echo "  ComfyUI is $(is_up && echo "UP — stop it (yours to do) before --apply" || echo "down — --apply may proceed")."
}

snapshot() {
  local dir="${1:-$HOME/comfy-runtime-snapshot-$(date +%Y-%m-%d-%H%M%S)}"
  say "Snapshot → $dir"
  mkdir -p "$dir"
  {
    echo "taken=$(date -u +%FT%TZ)"
    echo "comfyui=$(rev_of "$COMFY_DIR")"
    for n in ComfyUI-LTXVideo ComfyUI-LTX2.5-MSR ComfyUI-KJNodes ComfyUI-Manager comfyui_controlnet_aux ComfyUI-PromptRelay; do
      [ -e "$COMFY_DIR/custom_nodes/$n" ] && echo "$n=$(rev_of "$COMFY_DIR/custom_nodes/$n")"
    done
    echo "torch=$("$COMFY_PYTHON" -c 'import torch;print(torch.__version__)' 2>/dev/null || echo unknown)"
  } > "$dir/revisions.txt"
  "$COMFY_PYTHON" -m pip freeze > "$dir/venv-freeze.txt" 2>/dev/null || true
  [ -f "$COMFY_DIR/start.sh" ] && cp "$COMFY_DIR/start.sh" "$dir/start.sh.bak"
  if [ -e "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR" ] && [ ! -e "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR/.git" ]; then
    cp -a "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR" "$dir/ComfyUI-LTX2.5-MSR.folder"
  fi
  cat "$dir/revisions.txt" | sed 's/^/  /'
  echo "$dir"
}

move_checkout() { # directory repository revision label
  local directory="$1" repository="$2" revision="$3" label="$4"
  if [ ! -e "$directory/.git" ]; then
    if [ -e "$directory" ]; then
      # OUT of custom_nodes, into the snapshot: a folder left beside the checkout is
      # imported by ComfyUI as a second node pack (seen 2026-09-03: both registered).
      local kept="${SNAP_DIR:-$HOME}/$(basename "$directory").pre-update"
      echo "  $label is a plain folder; moving it to $kept and cloning the pin"
      mv "$directory" "$kept"
      PRE_UPDATE_COPY="$kept"
    fi
    git init -q "$directory"
    git -C "$directory" remote add origin "$repository"
  fi
  local dirty; dirty="$(git -C "$directory" status --porcelain --untracked-files=no)"
  if [ -n "$dirty" ]; then
    echo "$dirty" >&2
    echo "  A deleted or edited TRACKED file blocks the move (untracked files such as start.sh do not)." >&2
    echo "  To put the tracked files back exactly as the pinned revision has them:" >&2
    printf "    git -C %q checkout -- %s\n" "$directory" "$(printf "%s\n" "$dirty" | awk "{print \$2}" | tr "\n" " ")" >&2
    die "$label worktree has modified tracked files; resolve them first (nothing was reset)."
  fi
  git -C "$directory" fetch -q origin "$revision" || git -C "$directory" fetch -q origin
  git -C "$directory" checkout -q --detach "$revision"
  echo "  ✓ $label @ $(rev_of "$directory")"
  if [ -n "${PRE_UPDATE_COPY:-}" ] && [ -e "$PRE_UPDATE_COPY/nodes.py" ] && [ -e "$directory/nodes.py" ]; then
    if cmp -s "$PRE_UPDATE_COPY/nodes.py" "$directory/nodes.py"; then echo "    nodes.py identical to the folder that was there"; else echo "    ⚠ nodes.py differs from the folder that was there (kept at $PRE_UPDATE_COPY)"; fi
    PRE_UPDATE_COPY=""
  fi
}

apply() {
  is_up && die "ComfyUI answers on :$PORT. Stop it first (it is yours to stop); this script never does."
  [ -d "$COMFY_DIR/.git" ] || die "$COMFY_DIR is not a Git checkout"
  say "Snapshot first"
  local snap; snap="$(snapshot | tail -1)"
  SNAP_DIR="$snap"
  say "Checkouts → candidate pins"
  move_checkout "$COMFY_DIR" "$COMFYUI_REPOSITORY" "$CANDIDATE_COMFYUI_REVISION" "ComfyUI"
  move_checkout "$COMFY_DIR/custom_nodes/ComfyUI-LTXVideo" "$COMFYUI_LTXVIDEO_REPOSITORY" "$CANDIDATE_COMFYUI_LTXVIDEO_REVISION" "ComfyUI-LTXVideo"
  move_checkout "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR" "$CANDIDATE_COMFYUI_MSR_REPOSITORY" "$CANDIDATE_COMFYUI_MSR_REVISION" "ComfyUI-LTX2.5-MSR"
  move_checkout "$COMFY_DIR/custom_nodes/ComfyUI-KJNodes" "$CANDIDATE_COMFYUI_KJNODES_REPOSITORY" "$CANDIDATE_COMFYUI_KJNODES_REVISION" "ComfyUI-KJNodes"
  say "Python roots → candidate versions (torch/kornia/comfy-kitchen held)"
  "$COMFY_PYTHON" -m pip install -q --disable-pip-version-check \
    "comfyui-frontend-package==$CANDIDATE_COMFYUI_FRONTEND_PACKAGE_VERSION" \
    "comfyui-workflow-templates==$CANDIDATE_COMFYUI_WORKFLOW_TEMPLATES_VERSION" \
    "comfyui-embedded-docs==$CANDIDATE_COMFYUI_EMBEDDED_DOCS_VERSION" \
    "comfy-aimdo==$CANDIDATE_COMFY_AIMDO_VERSION" \
    "av>=$CANDIDATE_AV_MIN_VERSION" \
    "torch==$COMFY_TORCH_VERSION" "torchvision==$COMFY_TORCHVISION_VERSION" "kornia==$COMFY_KORNIA_VERSION" "comfy-kitchen==$COMFY_KITCHEN_VERSION" \
    --extra-index-url "$TORCH_INDEX"
  verify
  echo
  echo "  Applied. Snapshot: $snap"
  echo "  Now: start ComfyUI yourself, run 'node scripts/doctor.mjs', render ONE clip at a fixed seed"
  echo "  against a kept take, and only then './ComfyUI/update-runtime.sh --promote'. To undo:"
  echo "    ./ComfyUI/update-runtime.sh --rollback $snap"
}

verify() {
  say "Verify the venv"
  "$COMFY_PYTHON" - <<'PY'
import torch, importlib.metadata as m
assert torch.version.cuda and torch.version.cuda.startswith("13"), f"torch cuda {torch.version.cuda}: cu130 is mandatory"
print("  ✓ torch", torch.__version__, "cuda", torch.version.cuda)
print("  ✓ kornia", m.version("kornia"), "comfy-kitchen", m.version("comfy-kitchen"), "comfy-aimdo", m.version("comfy-aimdo"))
PY
  ( cd "$COMFY_DIR" && "$COMFY_PYTHON" -c "import comfy.quant_ops, comfy_kitchen as ck; impl = ck.registry.get_implementation('int8_linear').__module__; assert 'cuda' in impl, impl; print('  ✓ comfy-kitchen int8_linear ->', impl)" ) \
    || die "comfy-kitchen CUDA backend is not active; int8 would run eager"
}

stage_text_encoder() {
  local token="${HF_TOKEN:-}"
  if [ -z "$token" ] && [ -r "$SCRIPT_DIR/../.env.local" ]; then
    token="$(sed -n 's/^[[:space:]]*HF_TOKEN[[:space:]]*=[[:space:]]*\(.*\)$/\1/p' "$SCRIPT_DIR/../.env.local" | head -1 | sed "s/[\"']//g")"
  fi
  [ -n "$token" ] || die "HF_TOKEN is needed (Lightricks/LTX-2.5 is gated); put it in .env.local or the shell"
  local sub="$CANDIDATE_TEXT_ENCODER_SUBPATH" url dest
  url="https://huggingface.co/Lightricks/LTX-2.5/resolve/$CANDIDATE_TEXT_ENCODER_HUB_COMMIT/$sub"
  dest="$MODELS_DIR/$sub.candidate-$CANDIDATE_TEXT_ENCODER_HUB_COMMIT"
  say "Staging the vendor's 2026-08-17 text encoder → $dest"
  mkdir -p "$(dirname "$dest")"
  curl -L --fail --retry 3 -C - -H "Authorization: Bearer $token" -o "$dest" "$url"
  local bytes sha; bytes=$(stat -c %s "$dest"); sha=$(sha256sum "$dest" | awk '{print $1}')
  [ "$bytes" = "$CANDIDATE_TEXT_ENCODER_BYTES" ] || die "staged $bytes bytes, expected $CANDIDATE_TEXT_ENCODER_BYTES"
  echo "  ✓ staged: $bytes bytes, sha256 $sha"
  echo
  echo "  To A/B: with ComfyUI stopped, swap the files (keep the old one as .previous), start ComfyUI,"
  echo "  render the same shot at the same seed, compare. The manifest row for download-models.sh, if it wins:"
  echo "  $sub|$url|1|0|1|$bytes|$sha"
}

rollback() {
  local dir="$1"; [ -r "$dir/revisions.txt" ] || die "no snapshot at $dir"
  is_up && die "ComfyUI answers on :$PORT. Stop it first; this script never does."
  say "Rollback ← $dir"
  while IFS='=' read -r name rev; do
    case "$name" in
      comfyui) [ "$rev" != "not-a-checkout" ] && git -C "$COMFY_DIR" checkout -q --detach "$rev" && echo "  ✓ ComfyUI @ $(short "$rev")";;
      ComfyUI-*|comfyui_*) d="$COMFY_DIR/custom_nodes/$name"; if [ -e "$d/.git" ] && [ "$rev" != "not-a-checkout" ]; then git -C "$d" checkout -q --detach "$rev" && echo "  ✓ $name @ $(short "$rev")"; fi;;
    esac
  done < "$dir/revisions.txt"
  if [ -d "$dir/ComfyUI-LTX2.5-MSR.folder" ] && [ -e "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR/.git" ]; then
    rm -rf "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR" && cp -a "$dir/ComfyUI-LTX2.5-MSR.folder" "$COMFY_DIR/custom_nodes/ComfyUI-LTX2.5-MSR" && echo "  ✓ MSR folder restored as it was"
  fi
  [ -f "$dir/start.sh.bak" ] && cp "$dir/start.sh.bak" "$COMFY_DIR/start.sh" && echo "  ✓ start.sh restored"
  [ -f "$dir/venv-freeze.txt" ] && echo "  Python packages: reinstall from $dir/venv-freeze.txt if the roots moved (pip install -r, with --extra-index-url $TORCH_INDEX)."
}

promote() {
  say "Promote candidate → validated"
  echo "  This copies pins. The qualification is the real render you watched on them."
  read -r -p "  A render on the candidate pins was watched and kept? [type yes] " ok
  [ "$ok" = "yes" ] || die "not promoted"
  cp "$VALIDATED" "$VALIDATED.previous"
  sed -i \
    -e "s|^COMFYUI_REVISION=.*|COMFYUI_REVISION=$CANDIDATE_COMFYUI_REVISION|" \
    -e "s|^COMFYUI_LTXVIDEO_REVISION=.*|COMFYUI_LTXVIDEO_REVISION=$CANDIDATE_COMFYUI_LTXVIDEO_REVISION|" \
    -e "s|^COMFY_AIMDO_VERSION=.*|COMFY_AIMDO_VERSION=$CANDIDATE_COMFY_AIMDO_VERSION|" \
    "$VALIDATED"
  grep -q "^COMFYUI_MSR_REVISION=" "$VALIDATED" || printf "\n# Promoted %s from candidate-runtime.env\nCOMFYUI_MSR_REPOSITORY=%s\nCOMFYUI_MSR_REVISION=%s\nCOMFYUI_KJNODES_REPOSITORY=%s\nCOMFYUI_KJNODES_REVISION=%s\n" "$(date -u +%F)" "$CANDIDATE_COMFYUI_MSR_REPOSITORY" "$CANDIDATE_COMFYUI_MSR_REVISION" "$CANDIDATE_COMFYUI_KJNODES_REPOSITORY" "$CANDIDATE_COMFYUI_KJNODES_REVISION" >> "$VALIDATED"
  echo "  ✓ validated-runtime.env updated (previous kept as validated-runtime.env.previous)"
  echo "  Still yours: regenerate ComfyUI/python-locks/comfy-core-py312-linux-x86_64-cu130.{in,lock.txt} from"
  echo "  the new requirements.txt with uv (see python-locks/README.md), and re-run ./ComfyUI/setup.sh."
}

case "${1:-}" in
  ""|--plan) plan ;;
  --snapshot) snapshot "${2:-}" ;;
  --apply) apply ;;
  --verify) verify ;;
  --stage-text-encoder) stage_text_encoder ;;
  --rollback) rollback "${2:?snapshot dir}" ;;
  --promote) promote ;;
  *) die "unknown option $1 (see the header)";;
esac
