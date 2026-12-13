#!/usr/bin/env bash
# DGX Spark model weights, hash-pinned in scripts/spark/models.tsv. Spark only; the 5090 never runs this.
#
#   ./scripts/spark/fetch-models.sh                      required dependencies
#   ./scripts/spark/fetch-models.sh --all                include optional groups
#   ./scripts/spark/fetch-models.sh ltx25-creative-lab   one group
#   ./scripts/spark/fetch-models.sh --check              report only, download nothing
#
# Each file downloads into models-stage, is verified against its published sha256, then moves
# into ComfyUI's models tree as a single real file: the residency guardian refuses hardlinks.
# A present file with the right hash is left alone; one with a different hash is reported and
# never overwritten. Gated repos (the Lightricks Creative Lab LoRAs) need a Hugging Face token
# whose account has accepted each model's licence. Credential lookup is shared
# with ComfyUI/download-models.sh; --check never reads credentials.
set -uo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
. "$REPO_DIR/scripts/studio-host.sh"
if [ "$(studio_host_id)" != "dgx-spark" ]; then
  echo "✗ fetch-models.sh is for the DGX Spark only (this host is $(studio_host_id))" >&2
  exit 1
fi
COMFY_DIR="${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}"
MODELS="${COMFY_MODELS_DIR:-$COMFY_DIR/models}"
STAGE="${ZB_MODELS_STAGE:-$HOME/work/zb-studio/models-stage}"
HF_BIN="${ZB_HF_BIN:-$COMFY_DIR/venv/bin/hf}"
LIST="${ZB_MODELS_LIST:-$REPO_DIR/scripts/spark/models.tsv}"
CHECK=0
ALL=0
GROUP=""
for argument in "$@"; do
  case "$argument" in
    --check) CHECK=1 ;;
    --all) ALL=1 ;;
    -*) echo "✗ unknown option $argument" >&2; exit 2 ;;
    *) GROUP="$argument" ;;
  esac
done
if [ "$CHECK" = 0 ]; then
  [ -x "$HF_BIN" ] || { echo "✗ hf CLI missing at $HF_BIN (install huggingface_hub in the Comfy venv)" >&2; exit 1; }
  set +x
  CREDENTIAL_HELPER="$REPO_DIR/scripts/huggingface-credentials.py"
  HF_TOKEN="$(python3 "$CREDENTIAL_HELPER" --repo-dir "$REPO_DIR")" || exit 1
  export HF_TOKEN
  mkdir -p "$STAGE"
fi
failed=0
while IFS=$'\t' read -r repo path sub sha size group requirement extra; do
  case "$repo" in ""|\#*) continue ;; esac
  requirement="${requirement:-required}"
  if [ -n "${extra:-}" ] || ! [[ "$sha" =~ ^[0-9a-f]{64}$ && "$size" =~ ^[1-9][0-9]*$ ]] || ! [[ "$requirement" = required || "$requirement" = optional ]]; then
    echo "✗ invalid model lock row: $repo $path" >&2; failed=1; continue
  fi
  [ -n "$GROUP" ] && [ "$group" != "$GROUP" ] && continue
  if [ -z "$GROUP" ] && [ "$ALL" = 0 ] && [ "$requirement" = optional ]; then
    echo "· optional $sub/$(basename "$path") ($group; select this group or --all explicitly)"
    continue
  fi
  name="$(basename "$path")"
  target="$MODELS/$sub/$name"
  if [ -e "$target" ]; then
    if [ "$(stat -c %s "$target")" != "$size" ]; then echo "✗ $sub/$name is present with a different size; left alone"; failed=1; continue; fi
    have="$(sha256sum "$target" | cut -d' ' -f1)"
    if [ "$have" = "$sha" ]; then echo "✓ $sub/$name"; else echo "✗ $sub/$name is present with a different sha256 ($have); left alone"; failed=1; fi
    continue
  fi
  if [ "$CHECK" = 1 ]; then echo "· missing $sub/$name ($group)"; failed=1; continue; fi
  echo "▸ $repo $path ($((size / 1000000)) MB) $(date -u +%H:%M:%S)"
  mkdir -p "$STAGE/$group" "$MODELS/$sub"
  diagnostic="$(umask 077; mktemp "$STAGE/$group/.hf-error.XXXXXX")" || { failed=1; continue; }
  if ! "$HF_BIN" download "$repo" "$path" --local-dir "$STAGE/$group" >"$diagnostic" 2>&1; then
    error_log="$STAGE/$group/hf-errors.log"
    if [ -L "$error_log" ] || { [ -e "$error_log" ] && [ ! -f "$error_log" ]; }; then
      echo '✗ diagnostic log is not a regular file; left unchanged' >&2
    else
      (umask 077; python3 "$CREDENTIAL_HELPER" --redact < "$diagnostic" >> "$error_log")
      chmod 600 "$error_log"
    fi
    rm -f -- "$diagnostic"
    echo "✗ download failed: $repo $path (gated? accept the licence on huggingface.co and check the token; see $STAGE/$group/hf-errors.log)"
    failed=1; continue
  fi
  rm -f -- "$diagnostic"
  got="$(sha256sum "$STAGE/$group/$path" | cut -d' ' -f1)"
  # The damaged file stays staged, and `hf download --local-dir` may keep it on a retry: say to delete it (C9, 2026-12-12).
  if [ "$got" != "$sha" ]; then echo "✗ sha256 mismatch for $name: got $got, want $sha. Delete the damaged download $STAGE/$group/$path, then run this again."; failed=1; continue; fi
  if mv -n "$STAGE/$group/$path" "$target" && [ "$(stat -c %h "$target")" = 1 ]; then
    echo "✓ installed $sub/$name"
  else
    echo "✗ could not install $sub/$name as a single real file"; failed=1
  fi
done < "$LIST"
exit "$failed"
