#!/usr/bin/env bash
# Drive the DGX Spark studio from this machine over SSH.
#
#   npm run studio:dgx                  make sure the Spark STUDIO is up (Next, ComfyUI, brain, picture
#                                       reader, forensics) and tunnel it here
#   npm run studio:dgx -- --no-vlm      ...without the picture reader (Film blocking waits on it)
#   npm run studio:dgx -- --sync        push this checkout's tracked files first (asks),
#                                       then build and serve them in production mode
#   npm run studio:dgx -- --deploy      build and serve the Spark tree as it is
#   npm run studio:dgx:status           what is running on the Spark, and the tunnel
#   npm run studio:dgx:stop             stop EVERYTHING the studio runs on the Spark (Next, ComfyUI, planner,
#                                       brain, picture reader, voice, forensics), say what still holds the
#                                       machine, and close the tunnel. Refuses while work is queued or running.
#   npm run studio:dgx:stop -- --coding ...then restore CODING mode (SGLang)
#   npm run studio:dgx:stop -- --force  stop even while work is queued or running (it is stranded)
#
# Configuration (environment or .env.local):
#   ZB_DGX_SSH            ssh destination or ~/.ssh/config alias (default: spark-dgx)
#   ZB_DGX_STUDIO_ROOT    studio tree on the Spark, relative to its home
#                         (default: work/zb-studio/zerobandwidth-studio)
#   ZB_DGX_LOCAL_PORT     local port for the cockpit tunnel (default: 3001)
#   ZB_DGX_DSH_LOCAL_PORT local port for DSH when it runs (default: 3080)
#
# The Spark keeps Next, ComfyUI and the brain on loopback; this script only
# ever reaches them through an ssh tunnel. It never touches this machine's
# own studio (that is `npm run studio`).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENSURE="$REPO_DIR/scripts/spark/studio-ensure.sh"

env_local() {
  [ -f "$REPO_DIR/.env.local" ] || return 0
  awk -F= -v key="$1" '$1==key {sub(/^[^=]*=/, ""); gsub(/^["'\'']|["'\'']$/, ""); print; exit}' "$REPO_DIR/.env.local"
}

DEST="${ZB_DGX_SSH:-$(env_local ZB_DGX_SSH)}"
DEST="${DEST:-spark-dgx}"
REMOTE_ROOT="${ZB_DGX_STUDIO_ROOT:-$(env_local ZB_DGX_STUDIO_ROOT)}"
REMOTE_ROOT="${REMOTE_ROOT:-work/zb-studio/zerobandwidth-studio}"
LOCAL_PORT="${ZB_DGX_LOCAL_PORT:-$(env_local ZB_DGX_LOCAL_PORT)}"
LOCAL_PORT="${LOCAL_PORT:-3001}"
DSH_LOCAL_PORT="${ZB_DGX_DSH_LOCAL_PORT:-$(env_local ZB_DGX_DSH_LOCAL_PORT)}"
DSH_LOCAL_PORT="${DSH_LOCAL_PORT:-3080}"

SSH_OPTS=(-o ConnectTimeout=10 -o ServerAliveInterval=30)
# Reuse one authenticated connection for every step (one password prompt).
if ssh -G "$DEST" 2>/dev/null | grep -qiE '^controlmaster (no|false)$'; then
  SSH_OPTS+=(-o ControlMaster=auto -o "ControlPath=$HOME/.ssh/zb-dgx-%C" -o ControlPersist=8h)
fi

say() { printf '%s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

remote_ensure() {
  ssh "${SSH_OPTS[@]}" "$DEST" \
    "ZB_STUDIO_ROOT=\"\$HOME/$REMOTE_ROOT\" bash -s -- $*" < "$ENSURE"
}

connect() {
  say "▸ connecting to $DEST"
  ssh "${SSH_OPTS[@]}" "$DEST" true || die "cannot reach $DEST over ssh (set ZB_DGX_SSH)"
}

port_listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

tunnel_serves_spark() {
  curl -sf -m 20 "http://127.0.0.1:$LOCAL_PORT/api/health" 2>/dev/null | grep -q '"profileId":"dgx-spark"'
}

forward() {
  # $1 = -O verb (forward|cancel), $2 = local port, $3 = remote port
  ssh "${SSH_OPTS[@]}" -O "$1" -L "$2:127.0.0.1:$3" "$DEST" >/dev/null 2>&1
}

open_tunnel() {
  local remote_dsh="$1"
  if tunnel_serves_spark; then
    say "  ✓ tunnel already serves the Spark on 127.0.0.1:$LOCAL_PORT"
  elif port_listening "$LOCAL_PORT"; then
    die "local port $LOCAL_PORT is used by something that is not the Spark studio; set ZB_DGX_LOCAL_PORT"
  elif forward forward "$LOCAL_PORT" 3000 || ssh "${SSH_OPTS[@]}" -f -N -o ExitOnForwardFailure=yes -L "$LOCAL_PORT:127.0.0.1:3000" "$DEST"; then
    tunnel_serves_spark || die "tunnel opened but 127.0.0.1:$LOCAL_PORT does not answer as the Spark studio"
    say "  ✓ tunnel 127.0.0.1:$LOCAL_PORT → Spark :3000"
  else
    die "could not open the tunnel on 127.0.0.1:$LOCAL_PORT"
  fi
  if [ "$remote_dsh" = up ]; then
    if port_listening "$DSH_LOCAL_PORT"; then
      say "  ✓ DSH port 127.0.0.1:$DSH_LOCAL_PORT already open"
    elif forward forward "$DSH_LOCAL_PORT" 3080; then
      say "  ✓ tunnel 127.0.0.1:$DSH_LOCAL_PORT → Spark DSH :3080"
    else
      say "  ⚠ could not forward DSH to 127.0.0.1:$DSH_LOCAL_PORT"
    fi
  fi
}

close_tunnel() {
  forward cancel "$LOCAL_PORT" 3000 && say "  ✓ closed 127.0.0.1:$LOCAL_PORT" || say "  · no cockpit forward on 127.0.0.1:$LOCAL_PORT through $DEST"
  forward cancel "$DSH_LOCAL_PORT" 3080 && say "  ✓ closed 127.0.0.1:$DSH_LOCAL_PORT" || true
}

field() { awk -F= -v key="$1" '$1==key {sub(/^[^=]*=/, ""); print; exit}' <<<"$2"; }

sync_tree() {
  local assume_yes="$1" status changes count answer revision file_list backup_dir
  command -v rsync >/dev/null || die "rsync is required for --sync"
  git -C "$REPO_DIR" rev-parse --git-dir >/dev/null 2>&1 || die "--sync must run from a git checkout"
  status="$(remote_ensure status)"
  if [ "$(field trainingLive "$status")" = yes ]; then
    die "a training run is live on the Spark ($(field training "$status")); never sync under one. Stop it at a checkpoint (the Lab's Training tab), then sync."
  fi
  if [ "$(field gpuBusy "$status")" = yes ]; then
    die "the Spark is rendering; source writes would supersede the running worker. Sync after it finishes."
  fi
  say "▸ comparing tracked files with the Spark tree (checksums)"
  file_list="$(mktemp)"
  trap 'rm -f "${file_list:-}"; trap - RETURN' RETURN
  git -C "$REPO_DIR" ls-files -z > "$file_list"
  changes="$(cd "$REPO_DIR" && rsync -ani --checksum --from0 --files-from="$file_list" \
    -e "ssh ${SSH_OPTS[*]}" ./ "$DEST:$REMOTE_ROOT/")" || die "could not compare with the Spark tree (rsync failed)"
  changes="$(awk '$1 ~ /^[<>c]f/ {sub(/^[^ ]+ /, ""); print}' <<<"$changes")"
  count="$(grep -c . <<<"$changes" || true)"
  if [ "$count" = 0 ]; then
    say "  ✓ the Spark tree already matches this checkout"
  else
    say "  $count file(s) differ:"
    head -25 <<<"$changes" | sed 's/^/    /'
    [ "$count" -gt 25 ] && say "    … and $((count - 25)) more"
    if [ "$assume_yes" != 1 ]; then
      [ -t 0 ] || die "refusing to overwrite Spark files without a terminal; pass --yes"
      read -r -p "  Overwrite these on the Spark with this checkout's copies? [y/N] " answer
      case "$answer" in y|Y|yes) ;; *) die "sync cancelled; nothing was written" ;; esac
    fi
    backup_dir=".zb-sync-backup/$(date -u +%Y%m%dT%H%M%SZ)"
    (cd "$REPO_DIR" && rsync -a --checksum --backup --backup-dir="$backup_dir" --from0 --files-from="$file_list" \
      -e "ssh ${SSH_OPTS[*]}" ./ "$DEST:$REMOTE_ROOT/") || die "rsync failed; the Spark tree may be partly updated, run --sync again"
    say "  ✓ pushed $count file(s); the Spark's previous copies are in ~/$REMOTE_ROOT/$backup_dir"
    # Bounded retention, only now that this push (and so its backup) is complete: studio-ensure keeps the newest
    # ten stamped backups, this one and any listed in .zb-sync-backup/PINNED, and never a named checkpoint.
    remote_ensure prune-sync-backups "${backup_dir#.zb-sync-backup/}" | grep -vE '^[a-zA-Z]+=' \
      || say "  ⚠ old sync backups were not pruned; the push itself is complete"
    SYNC_CHANGED=1
    if grep -qx 'package-lock.json' <<<"$changes"; then
      say "  ⚠ dependencies changed: stop the studio and run npm ci in ~/$REMOTE_ROOT on the Spark"
    fi
  fi
  revision="$(git -C "$REPO_DIR" rev-parse --short HEAD)$(git -C "$REPO_DIR" diff --quiet HEAD -- && echo '' || echo '+dirty')"
  ssh "${SSH_OPTS[@]}" "$DEST" "printf '%s\n%s\n' '$revision' \"\$(date -u +%Y-%m-%dT%H:%M:%SZ)\" > \"\$HOME/$REMOTE_ROOT/.zb-deploy-revision\""
  say "  ✓ Spark tree marked $revision"
}

print_summary() {
  local status="$1" local_rev deployed
  local_rev="$(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
  deployed="$(field deployedRevision "$status")"
  say ""
  say "  Spark      $(field host "$status") · mode $(field mode "$status") · $(field memAvailableGiB "$status") GiB available"
  say "  services   next $(field next "$status") ($(field nextMode "$status")) · comfy $(field comfy "$status") (gpu-only $(field comfyGpuOnly "$status")) · brain $(field brain "$status") · vlm $(field vlm "$status")"
  say "             planner $(field planner "$status") · voice $(field voice "$status") · forensics $(field forensics "$status") · dsh $(field dsh "$status") · sglang $(field sglang "$status")"
  [ "$(field next "$status")" = up ] && say "  profile    $(field profile "$status") · rendering $(field gpuBusy "$status")"
  local built
  built="$(field nextBuild "$status")"; built="${built%% *}"
  if [ "$deployed" = unknown ]; then
    say "  code       Spark tree never synced by this script (this checkout: $local_rev); use -- --sync"
  elif [ "${deployed%+dirty}" != "$local_rev" ]; then
    say "  code       ⚠ Spark tree has $deployed, this checkout is $local_rev; use -- --sync"
  else
    say "  code       tree $deployed"
  fi
  if [ "$(field nextMode "$status")" = production ]; then
    if [ "$built" = "$deployed" ]; then
      say "  serving    build of $built"
    else
      say "  serving    ⚠ build of ${built:-unknown}, NOT the tree ($deployed); use -- --deploy"
    fi
  fi
  if tunnel_serves_spark; then
    say "  open       http://127.0.0.1:$LOCAL_PORT"
  else
    say "  tunnel     closed"
  fi
}

cmd_up() {
  local sync=0 yes=0 deploy=0 ensure_args=() arg status
  for arg in "$@"; do
    case "$arg" in
      --sync) sync=1 ;;
      --deploy) deploy=1 ;;
      --yes) yes=1 ;;
      --vlm|--no-vlm) ensure_args+=("$arg") ;;
      *) die "unknown studio:dgx argument: $arg" ;;
    esac
  done
  connect
  SYNC_CHANGED=0
  [ "$sync" = 1 ] && sync_tree "$yes"
  remote_ensure up "${ensure_args[@]}" | grep -vE '^[a-zA-Z]+=' || die "the Spark studio did not come up"
  # A sync that pushed files whose build was then refused (a render started) leaves the tree ahead
  # of the served build; the next sync finds nothing to push. Compare the tree's revision with the
  # build the studio serves and build whenever they differ (2026-09-28: a refused build was
  # reported as deployed and the Spark kept serving the previous build).
  if [ "$sync" = 1 ] && [ "$deploy" = 0 ] && [ "$SYNC_CHANGED" = 0 ]; then
    status="$(remote_ensure status)"
    local built tree
    built="$(field nextBuild "$status")"; built="${built%% *}"
    tree="$(field deployedRevision "$status")"
    if [ -n "$tree" ] && [ "$tree" != unknown ] && [ "$built" != "$tree" ]; then
      say "  ⚠ the studio serves ${built:-no production build} but the Spark tree is $tree (a pushed tree was never built); building it now"
      deploy=1
    fi
  fi
  if [ "$deploy" = 1 ] || [ "$SYNC_CHANGED" = 1 ]; then
    remote_ensure deploy | grep -vE '^[a-zA-Z]+=' || die "the production build was not deployed; the studio still serves what it served"
  fi
  status="$(remote_ensure status)"
  say "▸ tunnel"
  open_tunnel "$(field dsh "$status")"
  print_summary "$status"
}

cmd_down() {
  local ensure_args=() arg status
  for arg in "$@"; do
    case "$arg" in
      --force|--coding) ensure_args+=("$arg") ;;
      *) die "unknown studio:dgx:stop argument: $arg" ;;
    esac
  done
  connect
  remote_ensure down "${ensure_args[@]}" | grep -vE '^[a-zA-Z]+=' || die "the Spark studio did not stop cleanly"
  say "▸ tunnel"
  close_tunnel
  status="$(remote_ensure status)"
  print_summary "$status"
}

cmd_status() {
  connect
  print_summary "$(remote_ensure status)"
}

case "${1:-up}" in
  up) shift || true; cmd_up "$@" ;;
  down|stop) shift; cmd_down "$@" ;;
  status) shift; cmd_status ;;
  *) die "usage: $0 up [--sync] [--yes] [--deploy] [--no-vlm] | down [--force] [--coding] | status" ;;
esac
