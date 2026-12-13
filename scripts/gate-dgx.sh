#!/usr/bin/env bash
# RUN THE VERIFICATION GATE ON THE DGX SPARK, not on the artist's workstation.
#
#   bash scripts/gate-dgx.sh                 tsc + npm test + Spark lane + research suite + scanners + hashes
#   bash scripts/gate-dgx.sh test            npm test + Spark lane + research suite
#   bash scripts/gate-dgx.sh test <file...>  just those test files
#
# GATE GREEN means npm test (the supported product) has zero failures and zero
# skips, `npm run test:spark` (the mandatory Spark qualification lane: the tests that
# need the pinned geometry interpreter, tests/spark/manifest.json) passes with zero
# failures and zero skips, AND `npm run test:research` shows no drift from
# tests/research/EXPECTED_FAILURES.json. The research suite is the frozen F5 lane,
# EXPERIMENTAL / UNQUALIFIED (owner, 2026-11-23): its recorded failures are printed
# by name on every run and are failures, not passes.
#
# WHY. The gate is pure CPU work — tsc, 4400 node tests, five scanners, two
# tracers — and running it on the owner's 5090 workstation put the load average
# over 39 while he was using it (2026-09-23). The Spark has 20 cores and 121 GB
# and is the machine this product targets anyway.
#
# It runs in a SEPARATE tree from the one serving the cockpit
# (~/work/zb-studio/zerobandwidth-studio), so a test run can never disturb a render, a
# build, or the live tunnel. `node_modules` is hard-linked from the serving tree
# on first setup, which costs no disk and no npm install.
#
# It rsyncs the WORKING TREE, including uncommitted changes — the point is to
# test what was just written, not what was last synced. Untracked junk is
# excluded so the owner's private media never travels.
#
# WHAT IT DOES NOT COVER, and why that is fine. About a dozen environment gates
# need things this tree deliberately lacks: the whitespace gate runs
# `git diff --check` and there is no `.git` here (scan-test-skips and two F5
# research tests, PR5 F and PR6 Q, read Git too, so here they fail or report
# research drift; run those in a Git tree), `db:init` wants a database,
# and the shell/Python syntax gates want those toolchains. Run those locally —
# they are seconds of work, where the 4,400-test suite is the part worth moving.
# Verified 2026-09-23: on a change to the LTX model manifests the Spark and the
# workstation reported the SAME failures and then the same green, so the runner
# is faithful on everything it does run.
set -uo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ZB_DGX_SSH:-spark-dgx}"
SERVING="${ZB_DGX_STUDIO_ROOT:-work/zb-studio/zerobandwidth-studio}"
TEST_ROOT="${ZB_DGX_TEST_ROOT:-work/zb-test/zerobandwidth-studio}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10)

say() { printf '%s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

ssh "${SSH_OPTS[@]}" "$DEST" true 2>/dev/null || die "cannot reach $DEST over ssh"

# One-time setup: the tree and a node_modules hard-link farm from the serving tree.
ssh "${SSH_OPTS[@]}" "$DEST" "bash -s" <<REMOTE || die "remote setup failed"
set -e
mkdir -p "\$HOME/$TEST_ROOT"
if [ ! -d "\$HOME/$TEST_ROOT/node_modules" ]; then
  if [ -d "\$HOME/$SERVING/node_modules" ]; then
    cp -al "\$HOME/$SERVING/node_modules" "\$HOME/$TEST_ROOT/node_modules"
    echo "linked node_modules from the serving tree"
  else
    echo "no node_modules to link; run npm ci in \$HOME/$TEST_ROOT first" >&2
    exit 1
  fi
fi
REMOTE

say "▸ syncing the working tree (including uncommitted changes)"
# --delete so a file removed locally cannot linger and pass a stale test, and
# `P node_modules` so --delete can never reach into the link farm. An earlier
# version excluded 'node_modules/' with a trailing slash, which matches only
# DIRECTORIES — the local path is a SYMLINK, so the exclude missed, --delete
# tried to make way for it, and it emptied the remote tree's modules before
# failing. A protect filter is belt and braces over a correct exclude.
rsync -a --delete --filter 'P node_modules' --filter 'P .next' \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' \
  --exclude 'data' --exclude 'output' --exclude 'public/zb-char-images' \
  --exclude 'public/sample-storypack' \
  -e "ssh ${SSH_OPTS[*]}" \
  "$REPO_DIR/" "$DEST:~/$TEST_ROOT/" || die "rsync failed"

MODE="${1:-all}"; shift || true
FILES="$*"

# Every exit path prints its own verdict line: a runner that coordinates by a log
# line has to emit one on the failure paths too, because those are the ones
# nobody rehearses.
ssh "${SSH_OPTS[@]}" "$DEST" "MODE='$MODE' FILES='$FILES' TEST_ROOT='$TEST_ROOT' bash -s" <<'REMOTE'
set -uo pipefail
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" && nvm use 22.22.2 >/dev/null 2>&1
command -v node >/dev/null || { echo "GATE FAILED: no node on the Spark"; exit 1; }
cd "$HOME/$TEST_ROOT" || { echo "GATE FAILED: no test tree"; exit 1; }
echo "node $(node -v) · $(nproc) cores"
# This rig's test interpreters (docs/RIG_DGX_SPARK.md, "Running npm test here"). Without
# them about thirty tests fail for want of NumPy or ComfyUI, not because of the code.
export FORENSICS_TEST_PYTHON="${FORENSICS_TEST_PYTHON:-$(python3 scripts/forensics-test-env.py verify --print-python 2>/dev/null)}"
export COMFY_DIR="${COMFY_DIR:-$HOME/work/zb-studio/ComfyUI}"
[ -n "$FORENSICS_TEST_PYTHON" ] || echo "no Forensics test interpreter: run python3 scripts/forensics-test-env.py provision once"
fail=0
run() { printf '\n▸ %s\n' "$1"; shift; "$@" || { echo "  ^ FAILED"; fail=1; }; }

if [ "$MODE" = "test" ] && [ -n "$FILES" ]; then
  run "targeted tests" node --experimental-strip-types --experimental-test-module-mocks \
    --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning \
    --conditions react-server --import ./tests/setup.mjs --test $FILES
elif [ "$MODE" = "test" ]; then
  run "npm test" npm test --silent
  run "Spark qualification lane" npm run test:spark --silent
  run "research suite (F5, recorded)" npm run test:research --silent
else
  run "tsc" npx tsc --noEmit
  run "npm test" npm test --silent
  run "Spark qualification lane" npm run test:spark --silent
  run "research suite (F5, recorded)" npm run test:research --silent
  for s in scan-ui-controls scan-module-reachability scan-comfy-submitters scan-test-skips scan-ui-api-calls; do
    run "$s" node "scripts/$s.mjs"
  done
  run "hash verify" node scripts/hash-workflow-package.mjs verify
fi

if [ "$fail" = "0" ]; then echo; echo "GATE GREEN"; else echo; echo "GATE RED"; fi
exit "$fail"
REMOTE
STATUS=$?
[ "$STATUS" = "0" ] || die "gate failed on $DEST (exit $STATUS)"
say "✓ gate green on $DEST"
