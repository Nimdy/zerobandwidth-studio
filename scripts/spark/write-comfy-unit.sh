#!/usr/bin/env bash
# Write the Spark STUDIO ComfyUI user unit and reload systemd. Never run on the 5090.
#
# Restart=on-failure (2026-09-14): a ComfyUI killed for memory used to stay dead
# until someone ran the launcher. It now comes back by itself after RestartSec.
# BOTH GPU LANES settle a prompt the dead ComfyUI had accepted, as lost, once
# it has been absent from a readable ComfyUI for 45 s (the shot clip lane since
# 2026-09-26; before that its Run said "running" until a person killed it,
# lib/projects/accepted-prompt-absence.ts). A lost Run is still a lost render,
# so a restart on purpose happens only with nothing accepted
# (restart-comfy-user.sh checks /queue, and the Cockpit's guardian checks its
# ledger first).
# StartLimitBurst stops a crash loop: three failures in fifteen minutes and it
# stays down for a person to look at.
#
# OOMScoreAdjust=500: when unified memory runs out, the kernel kills ComfyUI
# first rather than the cockpit, the brain or the SSH session. On 2026-09-14 a
# long clip effect took the box to 0 GB available and nothing was killed for
# thirteen minutes. The score applies when ComfyUI next starts.
#
# ZB_COMFY_POLICY_SET_BY records WHO chose the policy: `hand` (the default, a
# person) or `cockpit:<switchId>` (the guardian switched it for a BF16 Run).
# The Cockpit only ever returns a policy it set itself; a unit written before
# this line existed reads as `hand`.
#
# Writing the unit does not stop or start ComfyUI; systemd applies Restart= to
# a running service at the reload. The file is written beside itself and moved
# into place, so a writer killed half way leaves the old unit or the new one.
set -euo pipefail
POLICY="${ZB_COMFY_VRAM_POLICY:-studio}"
SET_BY="${ZB_COMFY_POLICY_SET_BY:-hand}"
case "$POLICY" in
  studio|d0|d1) ;;
  *) echo "ERROR: ZB_COMFY_VRAM_POLICY must be studio, d0 or d1, got '$POLICY'" >&2; exit 2 ;;
esac
if ! [[ "$SET_BY" =~ ^(hand|cockpit:[A-Za-z0-9._-]+)$ ]]; then
  echo "ERROR: ZB_COMFY_POLICY_SET_BY must be hand or cockpit:<switch id>, got '$SET_BY'" >&2
  exit 2
fi
# ZB_UNIT_DIR and --no-reload exist for isolated installation checks (as in
# install-next-user.sh). A unit written outside the user manager's own directory is
# never reloaded: the user manager does not read it.
DEFAULT_UNIT_DIR="${HOME:?}/.config/systemd/user"
UNIT_DIR="${ZB_UNIT_DIR:-$DEFAULT_UNIT_DIR}"
RELOAD=1
for arg in "$@"; do
  case "$arg" in --no-reload) RELOAD=0 ;; *) echo "ERROR: unknown option $arg" >&2; exit 2 ;; esac
done
[[ "$UNIT_DIR" == /* ]] || { echo 'ERROR: ZB_UNIT_DIR must be an absolute path' >&2; exit 2; }
[ "$UNIT_DIR" = "$DEFAULT_UNIT_DIR" ] || RELOAD=0
# The default roots (selected or implied) keep the %h-relative lines this unit has always
# had, so rewriting the installed unit changes nothing. Another root is written as an
# absolute path.
# WorkingDirectory= takes its path unquoted: systemd keeps quote characters as part of
# that path and then refuses the whole unit ("path is not absolute").
WORKING_DIRECTORY='%h/work/zb-studio/ComfyUI'
ROOT_ENVIRONMENT=''
EXEC_START='/bin/bash %h/work/zb-studio/start-comfy.sh'
COMFY_ROOT="${ZB_COMFY_ROOT:-${HOME:?}/work/zb-studio/ComfyUI}"
STUDIO_DIR="${ZB_STUDIO_DIR:-${HOME:?}/work/zb-studio}"
# systemd expands %h from the account's passwd entry, not from $HOME. The %h form is
# written only when $HOME is that home; a unit rendered under any other HOME (an
# isolated installation) names its own roots instead of the account's live ComfyUI.
# ZB_TEST_ACCOUNT_HOME stands in for the passwd entry in tests only.
ACCOUNT_HOME="${ZB_TEST_ACCOUNT_HOME:-$(getent passwd "$(id -u)" | cut -d: -f6)}"
if [ "${HOME%/}" != "${ACCOUNT_HOME%/}" ] \
  || [ "$COMFY_ROOT" != "$HOME/work/zb-studio/ComfyUI" ] || [ "$STUDIO_DIR" != "$HOME/work/zb-studio" ]; then
  [[ "$COMFY_ROOT" == /* && "$STUDIO_DIR" == /* && "$COMFY_ROOT$STUDIO_DIR" != *[$'\n\r\"\\%']* \
    && "$COMFY_ROOT" != *[[:space:]] && "$STUDIO_DIR" != *[[:space:]] ]] || {
    echo 'ERROR: Comfy/service roots must be absolute paths without unit control characters or trailing whitespace' >&2; exit 2;
  }
  WORKING_DIRECTORY="$COMFY_ROOT"
  ROOT_ENVIRONMENT=$'\n'"Environment=\"ZB_COMFY_ROOT=$COMFY_ROOT\""
  EXEC_START="/bin/bash \"$STUDIO_DIR/start-comfy.sh\""
fi
mkdir -p "$UNIT_DIR"
tmp="$(mktemp "$UNIT_DIR/.zb-comfy.service.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<UNIT
[Unit]
Description=ZeroBandwidth Spark STUDIO ComfyUI (${POLICY})
After=network.target
StartLimitIntervalSec=900
StartLimitBurst=3
[Service]
Type=simple
WorkingDirectory=${WORKING_DIRECTORY}
Environment=HOME=%h
Environment=TRITON_PTXAS_PATH=/usr/local/cuda/bin/ptxas
Environment=PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
Environment=HF_HUB_DISABLE_TELEMETRY=1
Environment=ZB_COMFY_VRAM_POLICY=${POLICY}
Environment=ZB_COMFY_POLICY_SET_BY=${SET_BY}${ROOT_ENVIRONMENT}
ExecStart=${EXEC_START}
Restart=on-failure
RestartSec=20
OOMScoreAdjust=500
[Install]
WantedBy=default.target
UNIT
chmod 644 "$tmp"
mv -f "$tmp" "$UNIT_DIR/zb-comfy.service"
trap - EXIT
if [ "$RELOAD" = 1 ]; then systemctl --user daemon-reload; fi
echo "wrote $UNIT_DIR/zb-comfy.service (policy ${POLICY}, set by ${SET_BY}, Restart=on-failure, OOMScoreAdjust=500)"
