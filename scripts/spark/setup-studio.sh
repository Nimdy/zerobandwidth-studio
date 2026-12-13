#!/usr/bin/env bash
# Explicit initial-install stages for Spark. No arguments prints a plan.
# Does not install 5090 x86 wheels or run the WSL ComfyUI/setup.sh path.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
. "$REPO_DIR/scripts/studio-host.sh"
# shellcheck source=/dev/null
. "$REPO_DIR/scripts/security-notice.sh"
COMFY_DIR="${COMFY_DIR:-${ZB_COMFY_ROOT:-$HOME/work/zb-studio/ComfyUI}}"
STUDIO_DIR="${ZB_STUDIO_DIR:-$HOME/work/zb-studio}"
NEXT_UNIT="${ZB_NEXT_UNIT:-zb-studio-next.service}"
# --services writes here. A directory other than the user manager's own (an
# isolated installation check) is written without reloading systemd.
UNIT_DIR="${ZB_UNIT_DIR:-$HOME/.config/systemd/user}"
COMFY_URL_SETTING="${COMFY_URL:-http://127.0.0.1:8188}"
PLAN=0
START_AFTER=0
NO_RELOAD=0
STAGES=()
SKIPPED=()
die() { echo "ERROR: $*" >&2; exit 1; }
usage() { echo 'Usage: setup-studio.sh [--plan] [--app] [--comfy] [--qa] [--ai] [--models] [--trainers] [--services] [--build] [--all] [--start] [--no-reload]'; }
for argument in "$@"; do
  case "$argument" in
    --plan) PLAN=1 ;;
    --app|--comfy|--qa|--ai|--models|--trainers|--services|--build) STAGES+=("${argument#--}") ;;
    --all) STAGES=(comfy qa app ai models trainers build services) ;;
    --start) START_AFTER=1 ;;
    --no-reload) NO_RELOAD=1 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; die "unknown argument $argument" ;;
  esac
done
[ "${#STAGES[@]}" -gt 0 ] || PLAN=1
HOST_ID="$(studio_host_id)"
[ "$HOST_ID" != rtx5090 ] || die 'Spark setup-studio.sh refused: this host is rtx5090. Use ./ComfyUI/setup.sh'
[ "$HOST_ID" = dgx-spark ] || die "requires GB10 / COCKPIT_HARDWARE_PROFILE=dgx-spark (got $HOST_ID)"
# The app stage writes this into a new .env.local. Loopback HTTP only, as every launcher here.
[[ "$COMFY_URL_SETTING" =~ ^http://127\.0\.0\.1:[1-9][0-9]{0,4}$ ]] \
  || die "COMFY_URL must be http://127.0.0.1:<port> (got $COMFY_URL_SETTING)"
[[ "$UNIT_DIR" == /* ]] || die 'ZB_UNIT_DIR must be an absolute path'
if [ "$PLAN" = 1 ]; then
  printf 'PLAN ONLY — no files, downloads, databases or services changed\nsource=%s\nprofile=%s\narchitecture=%s\ncomfy=%s\ncomfyUrl=%s\nnextUnit=%s\nunitDir=%s\nstages=%s\n' \
    "$REPO_DIR" "$HOST_ID" "$(uname -m)" "$COMFY_DIR" "$COMFY_URL_SETTING" "$NEXT_UNIT" "$UNIT_DIR" "${STAGES[*]:-comfy qa app ai models trainers build services}"
  for tool in git curl tar python3.12 node npm ffmpeg cmake make g++; do
    command -v "$tool" >/dev/null 2>&1 || printf 'MISSING prerequisite: %s\n' "$tool"
  done
  [ -f "$COMFY_DIR/main.py" ] || echo 'MISSING ComfyUI: run --comfy (bootstrap-comfy.sh), not the WSL installer'
  [ -f "$REPO_DIR/.env.local" ] && echo 'Existing .env.local will be preserved' || echo 'App stage will create private .env.local'
  [ ! -e "$REPO_DIR/data" ] && [ ! -L "$REPO_DIR/data" ] || echo 'Existing data path will be preserved; no automatic database reinitialization'
  { bash "$REPO_DIR/scripts/spark/setup-qa.sh" --plan 2>&1 || echo 'audio/QA plan unavailable on this machine'; } | sed 's/^/qa: /'
  { bash "$REPO_DIR/brain/build-planner-cuda.sh" --plan 2>&1 || true; } | sed 's/^/planner-cuda: /'
  { bash "$REPO_DIR/scripts/spark/setup-trainers.sh" --plan 2>&1 || true; } | sed 's/^/trainers: /'
  echo 'See docs/CLEAN_INSTALL_AND_RECOVERY.md for credentials and verification limits.'
  zb_security_notice
  exit 0
fi
[[ "$(uname -m)" == aarch64 ]] || die 'native installation requires aarch64; a profile pin does not qualify another architecture'
cd "$REPO_DIR"
DATA_EXISTED=0
[ ! -e data ] && [ ! -L data ] || DATA_EXISTED=1
export COMFY_DIR ZB_COMFY_ROOT="$COMFY_DIR" ZB_STUDIO_ROOT="$REPO_DIR" ZB_STUDIO_DIR="$STUDIO_DIR"
export COMFY_MODELS_DIR="${COMFY_MODELS_DIR:-$COMFY_DIR/models}"
export COMFY_INPUT_DIR="${COMFY_INPUT_DIR:-$COMFY_DIR/input}"
export COMFY_OUTPUT_DIR="${COMFY_OUTPUT_DIR:-$COMFY_DIR/output}"
if [ "$COMFY_MODELS_DIR" != "$COMFY_DIR/models" ] || [ "$COMFY_INPUT_DIR" != "$COMFY_DIR/input" ] || [ "$COMFY_OUTPUT_DIR" != "$COMFY_DIR/output" ]; then
  die 'initial managed Comfy installation requires models/input/output under COMFY_DIR; preserve custom storage and configure its Comfy owner separately'
fi
require_node() {
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  [ ! -s "$NVM_DIR/nvm.sh" ] || . "$NVM_DIR/nvm.sh"
  if command -v nvm >/dev/null 2>&1; then nvm use 22.22.2 >/dev/null; fi
  command -v node >/dev/null 2>&1 && [ "$(node --version)" = v22.22.2 ] || die 'install Node 22.22.2 first'
  command -v npm >/dev/null 2>&1 && [ "$(npm --version)" = 10.9.7 ] || die 'install npm 10.9.7 first'
}
app() {
  require_node
  if [ ! -e .env.local ] && [ ! -L .env.local ]; then
    (umask 077; cat > .env.local <<EOF
COCKPIT_HARDWARE_PROFILE=dgx-spark
COMFY_URL=$COMFY_URL_SETTING
COMFY_DIR=$COMFY_DIR
COMFY_START=$STUDIO_DIR/start-comfy.sh
COMFY_MODELS_DIR=$COMFY_MODELS_DIR
COMFY_INPUT_DIR=$COMFY_INPUT_DIR
COMFY_OUTPUT_DIR=$COMFY_OUTPUT_DIR
ZB_COMFY_ROOT=$COMFY_DIR
ZB_STUDIO_DIR=$STUDIO_DIR
START_BRAIN=0
NEXT_TELEMETRY_DISABLED=1
EOF
    )
  elif [ ! -f .env.local ] || [ -L .env.local ]; then
    die '.env.local is not a regular private config file; preserve and review it explicitly'
  else
    grep -qx 'COCKPIT_HARDWARE_PROFILE=dgx-spark' .env.local || die 'existing .env.local must pin dgx-spark; left unchanged'
  fi
  [ ! -L data ] || [ -d data ] || die 'data is a broken symlink; repair the storage mount rather than replacing it'
  [ ! -e data ] || [ -d data ] || die 'data exists and is not a directory; left unchanged'
  npm ci --no-audit --no-fund
  local db="${COCKPIT_DB_PATH:-$REPO_DIR/data/cockpit.db}"
  if [ "$DATA_EXISTED" = 1 ] || [ -e "$db" ] || [ -L "$db" ]; then
    echo 'Existing data/configuration preserved. Database initialization/migration was not run.'
  elif [ -z "${COCKPIT_DB_PATH:-}" ] && grep -qE '^[[:space:]]*COCKPIT_DB_PATH=' .env.local; then
    die 'private config selects COCKPIT_DB_PATH; export that exact path before initializing a new database'
  else
    npm run db:init
  fi
}
services() {
  local unit_dir="$UNIT_DIR" reload_flag=()
  { [ "$NO_RELOAD" = 0 ] && [ "$unit_dir" = "$HOME/.config/systemd/user" ]; } || reload_flag=(--no-reload)
  [ ! -e "$unit_dir/$NEXT_UNIT" ] && [ ! -L "$unit_dir/$NEXT_UNIT" ] || die "existing $NEXT_UNIT preserved; service updates require separate review"
  [ ! -e "$unit_dir/zb-comfy.service" ] && [ ! -L "$unit_dir/zb-comfy.service" ] || die 'existing zb-comfy.service preserved; service updates require separate review'
  for setting in "COMFY_URL=$COMFY_URL_SETTING" "COMFY_DIR=$COMFY_DIR" "COMFY_MODELS_DIR=$COMFY_MODELS_DIR" "COMFY_INPUT_DIR=$COMFY_INPUT_DIR" "COMFY_OUTPUT_DIR=$COMFY_OUTPUT_DIR"; do
    [ -f .env.local ] && grep -Fxq "$setting" .env.local || die 'private Comfy paths differ from selected install paths; left unchanged, review/export the intended configuration before installing services'
  done
  [ -f "$COMFY_DIR/main.py" ] && [ -x "$COMFY_DIR/venv/bin/python" ] || die 'install ComfyUI first with --comfy'
  mkdir -p "$STUDIO_DIR"
  if [ -L "$STUDIO_DIR/start-comfy.sh" ] || { [ -e "$STUDIO_DIR/start-comfy.sh" ] && ! cmp -s "$REPO_DIR/scripts/spark/start-comfy.sh" "$STUDIO_DIR/start-comfy.sh"; }; then die 'existing start-comfy.sh differs or is a link; left unchanged'; fi
  install -m 0755 "$REPO_DIR/scripts/spark/start-comfy.sh" "$STUDIO_DIR/start-comfy.sh"
  ZB_UNIT_DIR="$unit_dir" ZB_NEXT_UNIT="$NEXT_UNIT" ZB_UNIT_COMFY_URL="$COMFY_URL_SETTING" \
    bash "$REPO_DIR/scripts/spark/install-next-user.sh" "${reload_flag[@]}"
  ZB_UNIT_DIR="$unit_dir" ZB_COMFY_VRAM_POLICY=studio bash "$REPO_DIR/scripts/spark/write-comfy-unit.sh" "${reload_flag[@]}"
}
# The first production build goes into a SLOT (2026-12-02): .next/slot-a plus the pointer files, built exactly as
# `studio-ensure.sh deploy` builds. From then on every update is a slot switch with a rollback
# (scripts/deploy-dgx.sh, which runs scripts/spark/deploy-main.sh and scripts/spark/activate-next-slot.py). An
# installation that already has a slot is refused: updating it is a deploy, not an install stage.
init_slot() {
  [ ! -e .zb-next-slot ] || die '.zb-next-slot exists: this installation already serves a slot; update it with scripts/deploy-dgx.sh'
  local log=.zb-next-build.log revision stamp build next_version
  revision="$(git rev-parse --short=7 HEAD 2>/dev/null || echo unknown)"
  rm -rf .next/slot-a
  ZB_NEXT_DIST_DIR=.next/slot-a ZB_NEXT_SKIP_TYPECHECK=1 COCKPIT_HARDWARE_PROFILE=dgx-spark NEXT_TELEMETRY_DISABLED=1 \
    node --disable-warning=ExperimentalWarning ./node_modules/next/dist/bin/next build --webpack > "$log" 2>&1 \
    || { tail -20 "$log" >&2; die "the build failed; the whole log is $log"; }
  node scripts/check-next-build-log.mjs "$log" || die "the build has unresolved imports; the whole log is $log"
  [ -f .next/slot-a/BUILD_ID ] || die 'the build finished without .next/slot-a/BUILD_ID'
  build="$(cat .next/slot-a/BUILD_ID)"; stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  next_version="$(node -p 'require("./node_modules/next/package.json").version')"
  printf 'slot-a\n%s BUILD_ID=%s %s\n' "$revision" "$build" "$stamp" > .zb-next-slot
  printf '%s+native-next%s\n%s initial installation\n' "$revision" "$next_version" "$stamp" > .zb-deploy-revision
  echo "initial slot: .next/slot-a BUILD_ID=$build ($revision); Next serves it from its next start"
}
for stage in "${STAGES[@]}"; do
  printf '\nINSTALL STAGE: %s\n' "$stage"
  case "$stage" in
    comfy) bash "$REPO_DIR/scripts/spark/bootstrap-comfy.sh" ;;
    qa) bash "$REPO_DIR/scripts/spark/setup-qa.sh" ;;
    app) app ;;
    ai)
      bash "$REPO_DIR/brain/setup.sh"; bash "$REPO_DIR/brain/setup-vlm.sh"; bash "$REPO_DIR/brain/setup-planner.sh"
      # The planner's GPU build (brain/planner-server.sh prefers it; the CPU build above is its fallback).
      bash "$REPO_DIR/brain/build-planner-cuda.sh"
      ;;
    models)
      # Spark extras omit shared base weights. Reuse their existing exact lock;
      # --core excludes the 5090-only Qwen Edit set, without changing any policy.
      bash "$REPO_DIR/ComfyUI/download-models.sh" --core
      bash "$REPO_DIR/scripts/spark/fetch-models.sh"
      ;;
    trainers)
      # Training is optional and needs optional model groups. Exit 3 means "nothing installed, these groups first":
      # the remaining stages (build, services) still run, and the end of the run says what was skipped.
      trainers_status=0
      bash "$REPO_DIR/scripts/spark/setup-trainers.sh" --all || trainers_status=$?
      if [ "$trainers_status" = 3 ]; then
        SKIPPED+=("trainers (needs optional model groups; see the lines above, then run setup-studio.sh --trainers)")
        echo 'SKIPPED STAGE: trainers. Nothing was installed for it; the remaining stages continue.'
      elif [ "$trainers_status" != 0 ]; then
        exit "$trainers_status"
      fi
      ;;
    build) require_node; init_slot ;;
    services) services ;;
  esac
done
if [ "${#SKIPPED[@]}" -gt 0 ]; then
  printf 'Selected stages completed, except:\n'
  printf '  SKIPPED %s\n' "${SKIPPED[@]}"
else
  echo 'Selected stages completed.'
fi
echo 'This is not fresh-OS, GPU or scientific qualification.'
zb_security_notice
if [ "$START_AFTER" = 1 ]; then exec "$REPO_DIR/scripts/spark/up-studio.sh" --vlm; fi
