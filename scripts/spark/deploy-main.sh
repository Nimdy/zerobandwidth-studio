#!/usr/bin/env bash
# The Spark side of the one-command deploy (scripts/deploy-dgx.sh runs it; 2026-12-02). It builds one exact source
# tree into the IDLE slot and switches to it with scripts/spark/activate-next-slot.py, which records everything and
# rolls back completely. Nothing here replaces the activator: this script stages its inputs and runs it.
#
#   bash deploy-main.sh --tar FILE --commit SHA --tree TREE [--note TEXT] [--wait-idle SECONDS] [--plan]
#
# 1. Stage a deploy root: $ZB_DEPLOY_ROOTS/dev-deploy-<sha7>-main-<UTC date>[-N]/ with the source in
#    candidate/build-source (extracted from FILE, its Git tree checked against TREE).
# 2. Build it into candidate/build-source/.next/<idle slot> with the live tree's node_modules (refused when
#    package-lock.json differs: a dependency change is an `npm ci` in the live tree during a quiet window first).
# 3. Write tooling/activation.json and run the activator's preflight, then execute (it waits for an idle queue, copies
#    changed source files into the live tree, never .next/node_modules/data/.env.local/forensics-server/ComfyUI,
#    installs the slot, writes the pointers, restarts only Next and verifies the served build).
# 4. Install the content-hashed ComfyUI node packs (studio-ensure.sh node-packs) and run GET-only checks.
# The rollback, printed at the end: python3 -I -B <live>/scripts/spark/activate-next-slot.py rollback --record <root>/controlled-deployment
set -euo pipefail
LIVE="${ZB_STUDIO_ROOT:-$HOME/work/zb-studio/zerobandwidth-studio}"
ROOTS="${ZB_DEPLOY_ROOTS:-$HOME/.local/share/zerobandwidth/qualification}"
NEXT_URL="${ZB_NEXT_URL:-http://127.0.0.1:3000}"
TAR=""; COMMIT=""; TREE=""; NOTE="one-command deploy"; WAIT=14400; PLAN=0
die() { echo "deploy-main: $*" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --tar) TAR=$2; shift 2 ;; --commit) COMMIT=$2; shift 2 ;; --tree) TREE=$2; shift 2 ;;
    --note) NOTE=$2; shift 2 ;; --wait-idle) WAIT=$2; shift 2 ;; --plan) PLAN=1; shift ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || die '--commit must be a full 40-hex commit'
[[ "$TREE" =~ ^[0-9a-f]{40}$ ]] || die '--tree must be a full 40-hex tree id'
[ -f "$TAR" ] || die "--tar $TAR is not a file"
[[ "$NOTE" != *$'\n'* ]] || die '--note is one line'
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
# shellcheck source=/dev/null
if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh"; nvm use 22.22.2 >/dev/null; fi

[ -d "$LIVE" ] || die "no live tree at $LIVE"
POINTER="$LIVE/.zb-next-slot"
[ -f "$POINTER" ] || die "$LIVE serves no slot yet; initialize it with scripts/spark/setup-studio.sh --build (an install stage)"
ACTIVE="$(head -1 "$POINTER")"
case "$ACTIVE" in slot-a) TARGET=slot-b ;; slot-b) TARGET=slot-a ;; *) die "unreadable slot pointer: $ACTIVE" ;; esac
ACTIVE_BUILD="$(cat "$LIVE/.next/$ACTIVE/BUILD_ID")"
SHORT="${COMMIT:0:7}"
NEXT_VERSION="$(node -p "require('$LIVE/node_modules/next/package.json').version")"
echo "live $LIVE serves $ACTIVE ($ACTIVE_BUILD); deploying $SHORT into $TARGET"
[ "$PLAN" = 0 ] || exit 0

# 1. stage
# Everything staged, built and installed from here is owner-writable only. The Spark's login umask is 002 and
# `git archive` writes 0664/0775 entries, so without this the candidate tree (and the files the activator copies
# from it with their modes) is group-writable, and the forensics capsules refuse a group-writable source leaf
# (spatial_candidate_bundle.py: "Candidate source must be a non-writable regular leaf").
umask 022
mkdir -p "$ROOTS"
BASE="$ROOTS/dev-deploy-$SHORT-main-$(date -u +%Y%m%d)"; D="$BASE"; n=1
while [ -e "$D" ]; do n=$((n + 1)); D="$BASE-$n"; done
SRC="$D/candidate/build-source"
mkdir -p "$SRC" "$D/tooling" "$D/evidence"
tar -xf "$TAR" -C "$SRC"
( cd "$SRC" && git init -q && git config gc.auto 0 && git add -A && git -c user.name=deploy -c user.email=deploy@localhost commit -q -m "$SHORT" )
GOT="$(git -C "$SRC" rev-parse 'HEAD^{tree}')"
[ "$GOT" = "$TREE" ] || die "the shipped source's tree is $GOT, not $TREE; nothing was built"
rm -rf "$SRC/.git"
printf '{"commit":"%s","tree":"%s","note":"%s","stagedAt":"%s"}\n' "$COMMIT" "$TREE" "$NOTE" "$(date -u +%FT%TZ)" > "$D/evidence/source.json"
echo "staged $D (tree $TREE)"

# 2. build into the idle slot with the live dependencies
cmp -s "$SRC/package-lock.json" "$LIVE/package-lock.json" \
  || die "package-lock.json differs from the live tree's: run npm ci in $LIVE in a quiet window first (staged root kept: $D)"
ln -s "$LIVE/node_modules" "$SRC/node_modules"
LOG="$D/evidence/build.log"
if ! ( cd "$SRC" && ZB_NEXT_DIST_DIR=".next/$TARGET" ZB_NEXT_SKIP_TYPECHECK=1 COCKPIT_HARDWARE_PROFILE=dgx-spark NEXT_TELEMETRY_DISABLED=1 \
      node --disable-warning=ExperimentalWarning ./node_modules/next/dist/bin/next build --webpack > "$LOG" 2>&1 ); then
  tail -20 "$LOG" >&2; die "the build failed; nothing was switched (log $LOG)"
fi
( cd "$SRC" && node scripts/check-next-build-log.mjs "$LOG" ) || die "the build has unresolved imports; nothing was switched"
rm -f "$SRC/node_modules"
TARGET_BUILD="$(cat "$SRC/.next/$TARGET/BUILD_ID")"
echo "built $TARGET_BUILD into $TARGET"

# 3. activate
PROTECTED=()
for unit in zb-comfy.service zb-forensics.service; do
  systemctl --user is-active --quiet "$unit" && PROTECTED+=("\"$unit\"")
done
CONFIG="$D/tooling/activation.json"
cat > "$CONFIG" <<EOF
{"schema": "zb-next-activation-config/v1",
 "liveRoot": "$LIVE", "deployRoot": "$D", "candidateSource": "$SRC",
 "source": "$SHORT", "activeSlot": "$ACTIVE", "activeBuild": "$ACTIVE_BUILD",
 "targetSlot": "$TARGET", "targetBuild": "$TARGET_BUILD", "port": 3000,
 "service": {"adapter": "systemd-unit", "unit": "zb-studio-next.service"},
 "protectedUnits": [$(IFS=,; echo "${PROTECTED[*]:-}")],
 "exclude": ["forensics-server/", "ComfyUI/"],
 "nodeModules": {"requireDirectory": true, "nextVersion": "$NEXT_VERSION"},
 "deployRevision": "{source}+native-next{nextVersion}",
 "deployNote": "$NOTE",
 "database": "data/cockpit.db", "schemaFiles": ["lib/server/sqlite.ts"],
 "dataProbes": [{"kind": "status", "path": "/api/projects", "expect": 200}],
 "verifySeconds": 180}
EOF
ACT="$SRC/scripts/spark/activate-next-slot.py"
python3 -I -B "$ACT" preflight --config "$CONFIG" --wait-idle "$WAIT" > "$D/evidence/preflight.log" 2>&1 \
  || { tail -5 "$D/evidence/preflight.log" >&2; die "preflight refused; nothing changed (log $D/evidence/preflight.log)"; }
set +e
python3 -I -B "$ACT" execute --config "$CONFIG" --wait-idle "$WAIT" 2>&1 | tee "$D/evidence/execute.log"
rc=${PIPESTATUS[0]}
set -e
[ "$rc" = 0 ] || { echo "the activation did not finish (exit $rc); its record is $D/controlled-deployment" >&2; exit "$rc"; }

# 4. node packs and GET-only checks
ZB_STUDIO_ROOT="$LIVE" bash "$LIVE/scripts/spark/studio-ensure.sh" node-packs | tail -3
for path in /api/health /api/queue /api/system /api/projects; do
  printf '%s %s\n' "$path" "$(curl -s -o /dev/null -w '%{http_code}' -m 60 "$NEXT_URL$path")"
done
SERVED="$(curl -s -m 30 "$NEXT_URL/api/health" | python3 -c 'import json,sys; b=json.load(sys.stdin).get("build") or {}; print(b.get("slot"), b.get("buildId"))')"
[ "$SERVED" = "$TARGET $TARGET_BUILD" ] || die "serving '$SERVED', expected '$TARGET $TARGET_BUILD'"
echo "DEPLOYED $SHORT: $TARGET $TARGET_BUILD (previous $ACTIVE $ACTIVE_BUILD stays as the rollback)"
echo "rollback: python3 -I -B $LIVE/scripts/spark/activate-next-slot.py rollback --record $D/controlled-deployment"
