#!/usr/bin/env bash
# Render/install the selected checkout's Next user unit. Never starts it.
#
# SuccessExitStatus=143: on SIGTERM Next stops listening, lets every open request
# finish and exits 143 on purpose; without this line systemd records that clean
# stop as a failure. The event streams end on the stop signal (lib/server/shutdown.ts),
# so an open Glass Box or status pill no longer holds a stop open (2026-11-07).
#
# TimeoutStopSec=15 is the backstop for a request that is legitimately long: a
# brain the cockpit starts lives in a scope of its own (brain/*-server.sh,
# 2026-09-27), so a planning pass's request to it can stay open through Next's
# graceful shutdown. A pass cut by the kill is re-claimed by the next Next (its
# row is still running), and GPU work is ComfyUI's unit.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT="${ZB_STUDIO_ROOT:-$REPO_DIR}"
COMFY_ROOT="${ZB_COMFY_ROOT:-${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}}"
STUDIO_DIR="${ZB_STUDIO_DIR:-$HOME/work/zb-studio}"
MODELS_DIR="${COMFY_MODELS_DIR:-$COMFY_ROOT/models}"
INPUT_DIR="${COMFY_INPUT_DIR:-$COMFY_ROOT/input}"
OUTPUT_DIR="${COMFY_OUTPUT_DIR:-$COMFY_ROOT/output}"
UNIT="${ZB_NEXT_UNIT:-zb-studio-next.service}"
UNIT_DIR="${ZB_UNIT_DIR:-$HOME/.config/systemd/user}"
# The installation's ComfyUI endpoint. Only setup-studio.sh --services sets this, from
# the validated loopback COMFY_URL it also wrote into .env.local; start-next.sh exports
# the unit's value and Next does not override it from .env.local, so a unit for another
# installation must not name the live ComfyUI. Every other caller keeps the default.
COMFY_URL_VALUE="${ZB_UNIT_COMFY_URL:-http://127.0.0.1:8188}"
PLAN=0
RELOAD=1
for arg in "$@"; do
  case "$arg" in --plan) PLAN=1 ;; --no-reload) RELOAD=0 ;; *) echo "Unknown option: $arg" >&2; exit 2 ;; esac
done
# A unit written outside the user manager's own directory is never reloaded.
[ "$UNIT_DIR" = "$HOME/.config/systemd/user" ] || RELOAD=0
[[ "$UNIT" =~ ^zb-[A-Za-z0-9_.-]+\.service$ ]] || { echo 'Invalid ZB_NEXT_UNIT' >&2; exit 2; }
[[ "$COMFY_URL_VALUE" =~ ^http://127\.0\.0\.1:[1-9][0-9]{0,4}$ ]] || { echo 'ZB_UNIT_COMFY_URL must be http://127.0.0.1:<port>' >&2; exit 2; }
[[ "$ROOT" == /* && "$COMFY_ROOT" == /* && "$STUDIO_DIR" == /* ]] || { echo 'Service roots must be absolute paths' >&2; exit 2; }
# systemd trims trailing whitespace from WorkingDirectory=, which would select another directory.
[[ "$ROOT" != *[[:space:]] ]] || { echo 'The checkout path must not end in whitespace' >&2; exit 2; }
for value in "$ROOT" "$COMFY_ROOT" "$STUDIO_DIR" "$MODELS_DIR" "$INPUT_DIR" "$OUTPUT_DIR" "$HOME" "${NVM_DIR:-$HOME/.nvm}"; do
  [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || { echo 'Control character in service path' >&2; exit 2; }
done
quote() {
  local value="$1"
  [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || { echo 'Control character in service path' >&2; exit 2; }
  value="${value//\\/\\\\}"; value="${value//\"/\\\"}"; value="${value//%/%%}"
  printf '"%s"' "$value"
}
# WorkingDirectory= is the one line written unquoted: systemd keeps quote characters as
# part of that path and then refuses the unit ("path is not absolute"). It expands
# specifiers there too, so % is doubled.
render() {
  cat <<EOF
[Unit]
Description=ZeroBandwidth Spark STUDIO Next cockpit
After=network.target
[Service]
Type=simple
WorkingDirectory=${ROOT//%/%%}
Environment=$(quote "ZB_STUDIO_ROOT=$ROOT")
Environment=$(quote "HOME=$HOME")
Environment=$(quote "NVM_DIR=${NVM_DIR:-$HOME/.nvm}")
Environment=START_BRAIN=0
Environment=COMFY_URL=$COMFY_URL_VALUE
Environment=$(quote "COMFY_DIR=$COMFY_ROOT")
Environment=$(quote "COMFY_START=$STUDIO_DIR/start-comfy.sh")
Environment=$(quote "COMFY_MODELS_DIR=$MODELS_DIR")
Environment=$(quote "COMFY_INPUT_DIR=$INPUT_DIR")
Environment=$(quote "COMFY_OUTPUT_DIR=$OUTPUT_DIR")
Environment=COCKPIT_HARDWARE_PROFILE=dgx-spark
Environment=$(quote "PATH=${NVM_DIR:-$HOME/.nvm}/versions/node/v22.22.2/bin:/usr/bin:/bin")
ExecStart=/bin/bash $(quote "$ROOT/scripts/spark/start-next.sh")
Restart=no
SuccessExitStatus=143
TimeoutStopSec=15
[Install]
WantedBy=default.target
EOF
}
if [ "$PLAN" = 1 ]; then render; exit 0; fi
[ -f "$ROOT/scripts/spark/start-next.sh" ] || { echo "Missing start-next.sh in $ROOT" >&2; exit 1; }
mkdir -p "$UNIT_DIR"
tmp="$(mktemp "$UNIT_DIR/.$UNIT.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
render > "$tmp"
chmod 644 "$tmp"
mv -f "$tmp" "$UNIT_DIR/$UNIT"
trap - EXIT
if [ "$RELOAD" = 1 ]; then systemctl --user daemon-reload; fi
echo "installed $UNIT (source=$ROOT; not started)"
