#!/usr/bin/env bash
# One command to bring the whole studio up (run this yourself — it's YOUR
# command; agents prepare, the operator launches).
#
#   ./cockpit-up.sh           brain + cockpit (ComfyUI auto-starts via npm run dev)
#   ./cockpit-up.sh --vlm     ...and the VLM critic (:8091). Keep it DOWN during
#                             LTX batches — its host RAM stacks on the 22B spill
#                             (receipts: the 2026-07-03 WSL OOM was exactly this).
#   ./cockpit-up.sh --check   doctor-only: verify everything without starting anything
#   ./cockpit-up.sh --full --check  verify all 16 preserved artifact locks
# Model profile defaults to --public-alpha. --core is legacy/reduced and does
# not qualify a public-alpha installation.
set -euo pipefail
cd "$(dirname "$0")"

# Spark STUDIO is a different process (sibling Comfy, no npm run dev → ~/ComfyUI/start.sh).
if [ -r "./scripts/studio-host.sh" ]; then
  # shellcheck source=/dev/null
  . "./scripts/studio-host.sh"
  if [ "$(studio_host_id)" = "dgx-spark" ]; then
    exec ./scripts/spark/up-studio.sh "$@"
  fi
fi

MODEL_PROFILE="${COCKPIT_MODEL_PROFILE:-public-alpha}"
PROFILE_SOURCE="$([ -n "${COCKPIT_MODEL_PROFILE:-}" ] && echo environment || echo default)"
case "${MODELS_CORE:-}" in
  "") ;;
  --core)
    if [ "$PROFILE_SOURCE" = "environment" ] && [ "$MODEL_PROFILE" != "core" ]; then
      echo "✗ MODELS_CORE=--core conflicts with COCKPIT_MODEL_PROFILE=$MODEL_PROFILE." >&2
      exit 2
    fi
    MODEL_PROFILE="core"
    PROFILE_SOURCE="legacy-environment"
    ;;
  *) echo "✗ Unknown MODELS_CORE value: $MODELS_CORE (expected --core or empty)." >&2; exit 1 ;;
esac

ACTION="start"
for argument in "$@"; do
  case "$argument" in
    --public-alpha|--full|--core)
      if [ "$PROFILE_SOURCE" != "default" ]; then
        echo "✗ Choose the model profile once (CLI or environment, not both)." >&2
        exit 2
      fi
      MODEL_PROFILE="${argument#--}"
      PROFILE_SOURCE="command-line"
      ;;
    --check|--vlm)
      if [ "$ACTION" != "start" ]; then
        echo "✗ Choose at most one action: --check or --vlm." >&2
        exit 2
      fi
      ACTION="${argument#--}"
      ;;
    *) echo "✗ Unknown cockpit-up argument: $argument" >&2; exit 2 ;;
  esac
done

case "$MODEL_PROFILE" in
  public-alpha|full|core) ;;
  *) echo "✗ Unknown COCKPIT_MODEL_PROFILE: $MODEL_PROFILE (expected public-alpha, full, or core)." >&2; exit 2 ;;
esac
MODEL_PROFILE_ARGS=("--$MODEL_PROFILE")

if [ "$MODEL_PROFILE" = "core" ]; then
  echo "⚠ legacy --core model profile selected; this install is not public-alpha qualified"
fi

if [ "$ACTION" = "check" ]; then
  exec node scripts/doctor.mjs "${MODEL_PROFILE_ARGS[@]}"
fi

if [ "${START_BRAIN:-1}" = "0" ]; then
  echo "▸ brain skipped (START_BRAIN=0) — deterministic cockpit features remain available"
else
  echo "▸ brain (Qwen3-4B · CPU · :8090) — the Director thinks with this"
  if ! ./brain/brain-server.sh --start; then
    echo "⚠ optional brain did not start — continuing with AI commentary features offline"
    export START_BRAIN=0
  fi
fi

if [ "$ACTION" = "vlm" ]; then
  echo "▸ VLM critic (:8091) — remember: down during LTX batches"
  ./brain/vlm-server.sh --start
fi

echo "▸ fast preflight (venv sanity, services, models)"
node scripts/doctor.mjs --fast "${MODEL_PROFILE_ARGS[@]}" || {
  echo "✗ doctor found failures — fix before rendering (non-fast check: npm run doctor -- --$MODEL_PROFILE)"; exit 1;
}

# shellcheck source=/dev/null
. "./scripts/security-notice.sh"
zb_security_notice
echo "▸ cockpit + ComfyUI (npm run dev boots the render engine itself)"
exec npm run dev
