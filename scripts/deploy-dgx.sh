#!/usr/bin/env bash
# One-command deploy of a verified commit to the DGX Spark's Studio, from the development machine (2026-12-02).
#
#   bash scripts/deploy-dgx.sh <commit> [--tree <expected tree>] [--note "text"] [--plan]
#
# Ships `git archive <commit>` (no working-tree files, no private untracked state) to the Spark over the configured
# SSH alias (ZB_DGX_SSH, default spark-dgx; scripts/zb-ready.sh sets one up) and runs the commit's own
# scripts/spark/deploy-main.sh there: build into the idle slot, switch with scripts/spark/activate-next-slot.py,
# verify, keep the previous slot as the rollback. --tree refuses a commit whose tree is not the one the gates ran on.
# On the DGX itself (no separate development machine), ZB_DGX_SSH=local runs the same steps here without SSH.
# The Spark needs no GitHub access. Run the gates first (AGENTS.md §5); this command never runs them.
set -euo pipefail
DEST="${ZB_DGX_SSH:-spark-dgx}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT_REF=""; EXPECT_TREE=""; NOTE=""; PLAN=()
die() { echo "deploy-dgx: $*" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --tree) EXPECT_TREE=$2; shift 2 ;; --note) NOTE=$2; shift 2 ;; --plan) PLAN=(--plan); shift ;;
    -*) die "unknown option $1" ;; *) COMMIT_REF=$1; shift ;;
  esac
done
[ -n "$COMMIT_REF" ] || die 'usage: deploy-dgx.sh <commit> [--tree TREE] [--note TEXT] [--plan]'
COMMIT="$(git -C "$REPO" rev-parse --verify "$COMMIT_REF^{commit}")" || die "unknown commit $COMMIT_REF"
TREE="$(git -C "$REPO" rev-parse "$COMMIT^{tree}")"
[ -z "$EXPECT_TREE" ] || [ "$TREE" = "$EXPECT_TREE" ] || die "$COMMIT has tree $TREE, not the validated $EXPECT_TREE"
NOTE="${NOTE:-deploy $(git -C "$REPO" log -1 --format=%s "$COMMIT" | cut -c1-80)}"
NOTE="${NOTE//\"/\'}"
# ZB_DGX_SSH=local: working entirely on the DGX (installation lifecycle review, 2026-12-12). The same archive and the
# same commit's deploy-main.sh run on this machine, with no SSH login to itself to set up first.
[ "$DEST" = local ] || ssh -o BatchMode=yes -o ConnectTimeout=15 "$DEST" true || die "cannot reach $DEST without a password; run scripts/zb-ready.sh (or ZB_DGX_SSH=local on the DGX itself)"
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
# tar.umask 0022: the archive carries no group or other write bit (deploy-main.sh also stages under umask 022).
git -C "$REPO" -c tar.umask=0022 archive --format=tar "$COMMIT" > "$TMP"
git -C "$REPO" show "$COMMIT:scripts/spark/deploy-main.sh" > "$TMP.deploy-main.sh"
trap 'rm -f "$TMP" "$TMP.deploy-main.sh"' EXIT
if [ "$DEST" = local ]; then
  set +e
  bash "$TMP.deploy-main.sh" --tar "$TMP" --commit "$COMMIT" --tree "$TREE" --note "$NOTE" "${PLAN[@]}"
  rc=$?
  set -e
  exit "$rc"
fi
REMOTE="/tmp/zb-deploy-${COMMIT:0:12}-$$"
ssh -o BatchMode=yes "$DEST" "mkdir -m 700 '$REMOTE'"
scp -q -o BatchMode=yes "$TMP" "$DEST:$REMOTE/source.tar"
scp -q -o BatchMode=yes "$TMP.deploy-main.sh" "$DEST:$REMOTE/deploy-main.sh"
set +e
ssh -o BatchMode=yes "$DEST" "bash '$REMOTE/deploy-main.sh' --tar '$REMOTE/source.tar' --commit $COMMIT --tree $TREE --note \"$NOTE\" ${PLAN[*]:-}; rc=\$?; rm -rf '$REMOTE'; exit \$rc"
rc=$?
set -e
exit "$rc"
