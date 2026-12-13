#!/usr/bin/env bash
# Restart the Spark's ComfyUI user unit under a memory policy. Never run on the 5090.
#
#   ZB_COMFY_VRAM_POLICY=studio|d0|d1 ./restart-comfy-user.sh
#
# Two callers: a person, and the Cockpit's guardian, which switches ComfyUI to
# d0 for a BF16 LTX Run and back to studio afterwards
# (lib/lab/comfy-runtime-policy-server.ts). The guardian passes
# ZB_COMFY_POLICY_SET_BY=cockpit:<switchId> and ZB_COMFY_SWITCH_REQUIRE_UP=1;
# a person passes neither, so the unit records `hand` and the Cockpit never
# undoes that policy.
#
# ONE MANAGER JOB. The restart is a single `systemctl --user restart`, which
# systemd finishes even if this script's caller dies half way (Next restarted
# mid-switch), so a caller cannot leave ComfyUI stopped. There is no pkill and
# no stop/sleep/start pair: a ComfyUI started outside the unit is not ours to
# kill, and the restart then fails loudly instead.
#
# Exit codes, so a caller can say which refusal it met:
#   0 READY      ComfyUI answered /system_stats under the new unit
#   2            the policy or the set-by value is not one this script writes
#   3 NOT_READY  restarted, but /system_stats never answered in time
#   4            ComfyUI has work queued or running (or /queue is unreadable)
#   5            another CODING/STUDIO transition holds the mode lock
#   6            the Spark is in CODING mode: ComfyUI must not run
#   7            ComfyUI is not answering and the caller required it up
#                (a switch never starts a ComfyUI that is down; since
#                2026-11-23 the System page's start, inside the heavy slot,
#                passes require-up off to start one, startComfyUnit)
#   8 UNIT_MOVED the caller named the policy and owner it read
#                (ZB_COMFY_EXPECT_POLICY, ZB_COMFY_EXPECT_SET_BY) and the unit
#                no longer holds them once the lock is held: a switch or a
#                person moved it meanwhile, and restarting under what the
#                caller read would undo that. Nothing was written.
#   9 STILL_ANSWERING  (stop only) the unit was stopped, but something
#                outside it still answers /system_stats; it is not killed here
#
# STOP (2026-11-23). ZB_COMFY_ACTION=stop is the System page's Stop on the
# Spark (stopComfyUnit, lib/lab/comfy-runtime-policy-server.ts). It takes the
# same mode lock, the same CODING refusal (6), the same expectation (8) and the
# same queue refusal (4: work queued or running, or /queue unreadable), and
# with ZB_COMFY_SWITCH_REQUIRE_UP=1 refuses a ComfyUI that does not answer (7),
# whose idleness nothing can show. Then one manager job,
# `systemctl --user stop zb-comfy.service`, and a wait for /system_stats to
# stop answering: STOPPED (0), or STILL_ANSWERING (9) when something outside
# the unit serves the port. It writes nothing to the unit, so a later start
# runs it under the policy and owner it holds. The default action, restart,
# is unchanged.
#
# THE EXPECTATION (2026-09-27). The Cockpit restarts ComfyUI IN PLACE, under
# the unit's own policy and owner, to load node packs the Spark just installed
# (restartComfyInPlace, lib/lab/comfy-runtime-policy-server.ts). It reads the
# unit, then this script waits up to 30 s for the mode lock; a switch that
# started in between could hold the lock and switch first. So an in-place
# caller passes what it read, and it is compared here, AFTER the lock.
set -euo pipefail

POLICY="${ZB_COMFY_VRAM_POLICY:-studio}"
SET_BY="${ZB_COMFY_POLICY_SET_BY:-hand}"
REQUIRE_UP="${ZB_COMFY_SWITCH_REQUIRE_UP:-0}"
EXPECT_POLICY="${ZB_COMFY_EXPECT_POLICY:-}"
EXPECT_SET_BY="${ZB_COMFY_EXPECT_SET_BY:-}"
FORCE="${ZB_COMFY_FORCE:-0}"
ACTION="${ZB_COMFY_ACTION:-restart}"
READY_SECS="${ZB_COMFY_READY_SECS:-180}"
STOP_SECS="${ZB_COMFY_STOP_SECS:-30}"
COMFY_URL="${ZB_COMFY_URL:-http://127.0.0.1:8188}"
STATE_DIR="${ZB_STUDIO_STATE_DIR:-${HOME:?}/.config/zb-studio}"
UNIT_FILE="${HOME:?}/.config/systemd/user/zb-comfy.service"
MODE_FILE="$STATE_DIR/mode"
LOCK_FILE="$STATE_DIR/mode.lock"
UNIT="zb-comfy.service"

case "$POLICY" in
  studio|d0|d1) ;;
  *) echo "ERROR: ZB_COMFY_VRAM_POLICY must be studio, d0 or d1, got '$POLICY'" >&2; exit 2 ;;
esac
case "$ACTION" in
  restart|stop) ;;
  *) echo "ERROR: ZB_COMFY_ACTION must be restart or stop, got '$ACTION'" >&2; exit 2 ;;
esac
if ! [[ "$SET_BY" =~ ^(hand|cockpit:[A-Za-z0-9._-]+)$ ]]; then
  echo "ERROR: ZB_COMFY_POLICY_SET_BY must be hand or cockpit:<switch id>, got '$SET_BY'" >&2
  exit 2
fi
if [ -n "$EXPECT_POLICY$EXPECT_SET_BY" ]; then
  case "$EXPECT_POLICY" in
    studio|d0|d1) ;;
    *) echo "ERROR: ZB_COMFY_EXPECT_POLICY must be studio, d0 or d1 when an expectation is given, got '$EXPECT_POLICY'" >&2; exit 2 ;;
  esac
  if ! [[ "$EXPECT_SET_BY" =~ ^(hand|cockpit:[A-Za-z0-9._-]+)$ ]]; then
    echo "ERROR: ZB_COMFY_EXPECT_SET_BY must be hand or cockpit:<switch id> when an expectation is given, got '$EXPECT_SET_BY'" >&2
    exit 2
  fi
fi

# The same lock mode.sh takes, so a CODING/STUDIO transition and a policy
# switch never interleave.
mkdir -p "$STATE_DIR"
exec 9>"$LOCK_FILE"
if ! flock -w 30 9; then
  echo "ERROR: MODE_IN_PROGRESS: a CODING/STUDIO transition holds $LOCK_FILE" >&2
  exit 5
fi

if [ -f "$MODE_FILE" ] && [ "$(awk 'NR==1{print; exit}' "$MODE_FILE")" = coding ]; then
  echo "ERROR: the Spark is in CODING mode; ComfyUI is not started or restarted there" >&2
  exit 6
fi

# What the caller read, compared with what the unit holds NOW that the lock is
# ours. The owner reads as the Cockpit parses it (lib/lab/comfy-runtime-policy.ts
# parseComfyUnitOwnership): cockpit:<id>, or hand for anything else.
if [ -n "$EXPECT_POLICY" ]; then
  unit_value() { awk -F= -v key="$1" '$1 == "Environment" && $2 == key { print $3; exit }' "$UNIT_FILE" 2>/dev/null || true; }
  have_policy="$(unit_value ZB_COMFY_VRAM_POLICY)"
  have_set_by="$(unit_value ZB_COMFY_POLICY_SET_BY)"
  [[ "$have_set_by" =~ ^cockpit:[A-Za-z0-9._-]+$ ]] || have_set_by=hand
  if [ "$have_policy" != "$EXPECT_POLICY" ] || [ "$have_set_by" != "$EXPECT_SET_BY" ]; then
    echo "ERROR: UNIT_MOVED: the unit now holds policy '${have_policy:-none}' set by $have_set_by, not $EXPECT_POLICY set by $EXPECT_SET_BY as the caller read it; nothing was written or restarted" >&2
    exit 8
  fi
fi

comfy_answers() { curl -sf -m 2 "$COMFY_URL/system_stats" >/dev/null 2>&1; }

# Empty means neither running nor pending. Unreadable is busy: a restart must
# never be the thing that finds out a workflow was running.
queue_empty() {
  local body
  body="$(curl -sf -m 3 "$COMFY_URL/queue" 2>/dev/null)" || return 1
  printf '%s' "$body" | python3 -c '
import json, sys
try:
    queue = json.load(sys.stdin)
except Exception:
    sys.exit(1)
sys.exit(0 if not queue.get("queue_running") and not queue.get("queue_pending") else 1)
'
}

if [ "$ACTION" = stop ]; then
  if comfy_answers; then
    if [ "$FORCE" != 1 ] && ! queue_empty; then
      echo "ERROR: ComfyUI has work queued or running (or its /queue is unreadable); nothing was stopped. ZB_COMFY_FORCE=1 overrides this by hand." >&2
      exit 4
    fi
  elif [ "$REQUIRE_UP" = 1 ]; then
    echo "ERROR: ComfyUI is not answering, so nothing can show that it is idle; nothing was stopped." >&2
    exit 7
  fi
  systemctl --user stop "$UNIT"
  gone=""
  for i in $(seq 1 "$STOP_SECS"); do
    if ! comfy_answers; then
      gone="$i"
      break
    fi
    sleep 1
  done
  if [ -z "$gone" ]; then
    echo "STILL_ANSWERING: $UNIT is stopped, but something outside it still answers $COMFY_URL/system_stats after ${STOP_SECS}s; it was not started by the unit and is not killed here"
    exit 9
  fi
  echo "STOPPED"
  echo "ActiveState=$(systemctl --user show -p ActiveState --value "$UNIT" 2>/dev/null || true)"
  exit 0
fi

if comfy_answers; then
  if [ "$FORCE" != 1 ] && ! queue_empty; then
    echo "ERROR: ComfyUI has work queued or running (or its /queue is unreadable); nothing was restarted. ZB_COMFY_FORCE=1 overrides this by hand." >&2
    exit 4
  fi
elif [ "$REQUIRE_UP" = 1 ]; then
  echo "ERROR: ComfyUI is not answering; the Cockpit never starts a ComfyUI that is down. Nothing was written." >&2
  exit 7
fi

ZB_COMFY_VRAM_POLICY="$POLICY" ZB_COMFY_POLICY_SET_BY="$SET_BY" bash "$(dirname "$0")/write-comfy-unit.sh"
# A deliberate switch is not a crash: clear the failure counter so manual
# switches never trip StartLimitBurst, which still stops a crash loop.
systemctl --user reset-failed "$UNIT" || true
systemctl --user restart "$UNIT"

ready=""
for i in $(seq 1 "$READY_SECS"); do
  if comfy_answers; then
    ready="$i"
    break
  fi
  sleep 1
done
if [ -z "$ready" ]; then
  echo "NOT_READY: ComfyUI did not answer /system_stats within ${READY_SECS}s under ${POLICY}"
  journalctl --user -u "$UNIT" --no-pager -n 40 || true
  exit 3
fi

echo "READY=${ready}"
echo "ZB_COMFY_VRAM_POLICY=${POLICY}"
echo "ZB_COMFY_POLICY_SET_BY=${SET_BY}"
pid="$(systemctl --user show -p MainPID --value "$UNIT" 2>/dev/null || true)"
if [ -n "$pid" ] && [ "$pid" != 0 ] && [ -r "/proc/$pid/cmdline" ]; then
  tr '\0' ' ' < "/proc/$pid/cmdline"
  echo
fi
exit 0
