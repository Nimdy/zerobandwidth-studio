#!/usr/bin/env bash
# Spark STUDIO lifecycle. Runs ON the DGX Spark; never on the 5090.
#
#   studio-ensure.sh status
#   studio-ensure.sh up [--vlm]            STUDIO mode → brain → Comfy --gpu-only → Next
#   studio-ensure.sh down [--force] [--coding]
#   studio-ensure.sh deploy                 build the tree into the idle slot, then serve it
#   studio-ensure.sh node-packs             install the tree's ComfyUI node packs (comfy-nodes/)
#   studio-ensure.sh prune-sync-backups [NEW]
#                                           bounded .zb-sync-backup retention (studio:dgx --sync runs it
#                                           after a completed push; NEW is the backup that push wrote)
#
# `up` and `deploy` install the node packs too. A pack is copied into its own
# content-hashed folder and custom_nodes points at it through one rename, so a
# ComfyUI that starts mid-install loads the old pack or the new one, never half
# of one. When the pack ComfyUI LOADED differs from the one installed, this
# never restarts ComfyUI itself: it asks the cockpit's guardian
# (POST /api/system/comfy/node-packs), which restarts it only with an idle
# ledger, inside the heavy slot, written ahead in the switch journal, under the
# unit's own policy and owner (expected again after the mode lock), verified,
# with the residency marker cleared. Refused, it says the pack loads at
# ComfyUI's next start and why. At most one restart per pack version.
#
# Idempotent: each step checks what is already running and only starts what
# is missing. `down` refuses while a render is in flight unless --force.
# `--coding` restores the CODING mode (SGLang) after the studio is down.
# Loopback only. `scripts/studio-dgx.sh` pipes this file over ssh, so the
# Spark tree does not have to be synced before it can be started.
set -euo pipefail

ROOT="${ZB_STUDIO_ROOT:-${HOME:?}/work/zb-studio/zerobandwidth-studio}"
STUDIO_DIR="${ZB_STUDIO_DIR:-${HOME:?}/work/zb-studio}"
COMFY_URL="${ZB_COMFY_URL:-http://127.0.0.1:8188}"
NEXT_URL="${ZB_NEXT_URL:-http://127.0.0.1:3000}"
DSH_URL="${ZB_DSH_URL:-http://127.0.0.1:3080}"
COMFY_WAIT_SECS="${ZB_COMFY_WAIT_SECS:-240}"
NEXT_WAIT_SECS="${ZB_NEXT_WAIT_SECS:-420}"
FORENSICS_HEALTH_WAIT_SECS="${ZB_FORENSICS_HEALTH_WAIT_SECS:-120}"
UNIT_DIR="${HOME:?}/.config/systemd/user"
COMFY_ROOT="${ZB_COMFY_ROOT:-$STUDIO_DIR/ComfyUI}"
NODE_PACK_STORE="${ZB_NODE_PACK_STORE:-$STUDIO_DIR/comfy-node-packs}"
# Subject training's run folders (issue #181): each live run has a supervisor.pid there.
TRAINER_RUNS="${ZB_TRAINER_RUNS_DIR:-$STUDIO_DIR/trainers/runs}"
# The Cockpit's own ComfyUI node packs (comfy-nodes/<pack> in the tree), each
# with the node whose /object_info description carries the LOADED pack's hash.
# Sync-backup retention (2026-12-01 storage lifecycle; 271 backups had piled up since 2026-09-14). See
# cmd_prune_sync_backups.
SYNC_BACKUP_KEEP="${ZB_SYNC_BACKUP_KEEP:-10}"
NODE_PACKS=("cockpit-taps:CockpitTapManifest" "cockpit-attention-v1:CockpitAttentionManifestV1" "cockpit-attention-v2:CockpitAttentionManifestV2" "cockpit-attention-v3:CockpitAttentionManifestV3" "cockpit-attention-v4:CockpitAttentionManifestV4")
# RESEARCH, off by default (experiment F1, 2026-12-11): cockpit-features-v1 is installed only when the environment
# or this tree's .env.local says ZB_RESEARCH_LTX_F1=on. A fresh install never has it; public candidates carry no pack.
if [ "${ZB_RESEARCH_LTX_F1:-}" = on ] || grep -qx 'ZB_RESEARCH_LTX_F1=on' "$ROOT/.env.local" 2>/dev/null; then
  NODE_PACKS+=("cockpit-features-v1:CockpitFeaturesManifestV1")
fi

say() { printf '%s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

require_spark() {
  local name
  name="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -1 || true)"
  grep -qiE 'GB10|DGX Spark' <<<"$name" || die "studio-ensure.sh is Spark-only (gpu='${name:-none}')"
}

mode_script() {
  if [ -x "$HOME/bin/zb-studio-mode.sh" ]; then
    printf '%s\n' "$HOME/bin/zb-studio-mode.sh"
  elif [ -x "$ROOT/scripts/spark/mode.sh" ]; then
    printf '%s\n' "$ROOT/scripts/spark/mode.sh"
  fi
}

answers() { curl -sf -m "${2:-3}" "$1" >/dev/null 2>&1; }
# Any HTTP answer, including 401 from a login-protected UI such as DSH.
responds() { [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null || true)" != "000" ]; }
comfy_up() { answers "$COMFY_URL/system_stats"; }
next_up() { answers "$NEXT_URL/api/health" 20; }

sglang_up() {
  docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${ZB_SGLANG_CONTAINER:-qwen38-sglang}"
}

# A PORT HELD BY SOMETHING ELSE (installation lifecycle review, 2026-12-12). Before starting a unit whose service does
# not answer, the port it listens on must be free. Otherwise the unit fails to bind, `up` waited out its whole timeout
# (240 s for ComfyUI, 420 s for Next) and said only "did not answer". A unit that is already active or starting owns its
# port, and the wait below decides; anything else listening there is another program or another installation.
port_of() { local url="${1%/}"; url="${url##*:}"; printf '%s\n' "${url%%/*}"; }
refuse_port_conflict() {  # NAME URL UNIT
  local name="$1" port unit="$3" holder state
  port="$(port_of "$2")"
  if state="$(systemctl --user is-active "$unit" 2>/dev/null)"; then return 0; fi
  case "$state" in active|activating|reloading|deactivating) return 0 ;; esac
  holder="$(ss -ltnpH "sport = :$port" 2>/dev/null | head -1 || true)"
  [ -z "$holder" ] && return 0
  die "port $port is already in use, so $name cannot start ($unit is $state, and $name does not answer there). Listener: $(tr -s ' ' <<<"$holder" | cut -c1-200). Another program or another ZeroBandwidth installation holds it: stop that program (ss -ltnp shows it), then run up again. Two Studios cannot share one machine's ports."
}

# Without linger, systemd stops every user service when the account's last login session ends: closing the SSH
# session that ran `up` (and the tunnel) takes the whole Studio down with it. Enabling it needs root, so it is said.
warn_without_linger() {
  local account
  account="$(id -un)"
  command -v loginctl >/dev/null 2>&1 || return 0
  [ "$(loginctl show-user "$account" -p Linger --value 2>/dev/null || true)" = yes ] && return 0
  say "  ⚠ linger is off for $account: systemd stops every Studio service when your last login session ends (closing"
  say "    this SSH session and the tunnel). To keep the Studio running while you are logged out, once, as root:"
  say "    sudo loginctl enable-linger $account"
}

wait_for() {
  local label="$1" seconds="$2" check="$3" i=0
  while [ "$i" -lt "$seconds" ]; do
    if "$check"; then return 0; fi
    sleep 2
    i=$((i + 2))
  done
  die "$label did not answer within ${seconds}s"
}

# One JSON field from a URL, or empty. Reads only.
json_field() {
  local url="$1" expr="$2"
  curl -sf -m 20 "$url" 2>/dev/null | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
    v = eval(sys.argv[1], {}, {'d': d})
    print('' if v is None else (str(v).lower() if isinstance(v, bool) else v))
except Exception:
    print('')
" "$expr" 2>/dev/null || true
}

# A TRAINING RUN IS LIVE (issue #181): a trainer supervisor the Cockpit started is
# running, read from the run folders and /proc, never from Next. A training run
# holds the GPU pool for hours in a systemd scope of its own, so it keeps training
# while Next is down or restarting; this is what lets every guard below see it
# then too. The pid must still be a trainer_supervisor.py (a recycled pid is not).
# Sets TRAINING_PID and TRAINING_RUN.
training_live() {
  local pidfile pid
  TRAINING_PID=""
  TRAINING_RUN=""
  for pidfile in "$TRAINER_RUNS"/*/supervisor.pid; do
    [ -f "$pidfile" ] || continue
    pid="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1])).get("pid", ""))' "$pidfile" 2>/dev/null || true)"
    [[ "$pid" =~ ^[0-9]+$ ]] || continue
    [ -r "/proc/$pid/cmdline" ] || continue
    if tr '\0' ' ' <"/proc/$pid/cmdline" 2>/dev/null | grep -q 'trainer_supervisor\.py'; then
      TRAINING_PID="$pid"
      TRAINING_RUN="$(basename "$(dirname "$pidfile")")"
      return 0
    fi
  done
  return 1
}

# A training Run on the ledger, queued or training (GET /api/queue lists it as a GPU row).
training_queued() {
  local n
  n="$(json_field "$NEXT_URL/api/queue" "sum(1 for r in d.get('items', []) if r.get('kind') == 'training')")"
  [ -n "$n" ] && [ "$n" != "0" ]
}

gpu_busy() {
  local running busy queued
  running="$(json_field "$NEXT_URL/api/system" "d.get('workers',{}).get('gpu',{}).get('running')")"
  busy="$(json_field "$NEXT_URL/api/system" "d.get('busy')")"
  queued="$(json_field "$COMFY_URL/queue" "len(d.get('queue_running',[]))+len(d.get('queue_pending',[]))")"
  [ "$running" = "true" ] || { [ -n "$busy" ] && [ "$busy" != "none" ]; } || { [ -n "$queued" ] && [ "$queued" != "0" ]; } \
    || training_queued || training_live
}

# ---- ComfyUI node packs -------------------------------------------------

# A node pack's content hash, by the pack's own hasher: the same code the pack
# runs at import to report what ComfyUI LOADED (comfy-nodes/<pack>/pack_hash.py).
pack_hash_of() { python3 "$1/pack_hash.py" "${@:2}"; }

# The hash of the pack the running ComfyUI loaded, from its probe node's
# description; empty when ComfyUI does not list the node.
loaded_pack_hash() {
  local probe="$1"
  json_field "$COMFY_URL/object_info/$probe" "(d.get('$probe') or {}).get('description', '')" \
    | grep -oE 'sha256:[0-9a-f]{64}' | head -1 | cut -d: -f2 || true
}

# Copy a pack into NODE_PACK_STORE/<pack>/<hash> and point custom_nodes/<pack>
# at it. Sets PACK_INSTALLED (its hash) and PACK_SWAPPED (1 when the link moved).
# The staging copy and the new link are made in the store, never in
# custom_nodes: ComfyUI loads EVERY entry there, dot names included
# (nodes.py:2353-2375), so a half-made pack beside the real one would load.
install_node_pack() {
  local pack="$1" src="$ROOT/comfy-nodes/$1" store="$NODE_PACK_STORE/$1" link="$COMFY_ROOT/custom_nodes/$1"
  local hash target staging copied old kept=0
  PACK_INSTALLED=""
  PACK_SWAPPED=0
  if [ ! -f "$COMFY_ROOT/main.py" ]; then
    say "  ⚠ no ComfyUI at $COMFY_ROOT; $pack is not installed"
    return 1
  fi
  if [ -e "$link" ] && [ ! -L "$link" ]; then
    say "  ⚠ $link is a folder someone put there, not the Cockpit's link; $pack is left as it is"
    return 1
  fi
  hash="$(pack_hash_of "$src" "$src" 2>/dev/null || true)"
  if ! [[ "$hash" =~ ^[0-9a-f]{64}$ ]]; then
    say "  ⚠ could not hash $src; $pack is not installed"
    return 1
  fi
  target="$store/$hash"
  mkdir -p "$store"
  if [ ! -d "$target" ] || [ "$(pack_hash_of "$src" "$target" 2>/dev/null || true)" != "$hash" ]; then
    staging="$(mktemp -d "$store/.staging-XXXXXX")"
    copied="$(pack_hash_of "$src" --copy "$src" "$staging/pack" 2>/dev/null || true)"
    if [ "$copied" != "$hash" ]; then
      rm -rf "$staging"
      say "  ⚠ the copy of $pack did not hash like its source; nothing installed"
      return 1
    fi
    rm -rf "$target"
    mv "$staging/pack" "$target"
    rmdir "$staging"
  fi
  if [ "$(readlink "$link" 2>/dev/null || true)" != "$target" ]; then
    mkdir -p "$COMFY_ROOT/custom_nodes"
    ln -sfn "$target" "$store/.link-$$"
    mv -Tf "$store/.link-$$" "$link"
    touch "$target"
    PACK_SWAPPED=1
  fi
  PACK_INSTALLED="$hash"
  # Keep this version and the two before it; ComfyUI may still be running one of them.
  while IFS= read -r old; do
    [[ "$(basename "$old")" =~ ^[0-9a-f]{64}$ ]] || continue
    [ "$old" = "$target" ] && continue
    kept=$((kept + 1))
    [ "$kept" -le 2 ] && continue
    rm -rf "$old"
  done < <(ls -1dt "$store"/*/ 2>/dev/null | sed 's:/$::')
  return 0
}

# Ask the cockpit's guardian to restart ComfyUI for the packs just installed
# (app/api/system/comfy/node-packs, lib/projects/model-residency.ts
# reloadComfyNodePacksWhenIdle). Sets RELOAD_CODE, the HTTP status (000 when
# the cockpit did not answer), and RELOAD_SAYS, its reason in its own words.
# A restart and its verification can take four minutes and more.
cockpit_reload_packs() {
  local body="$1" out
  out="$(mktemp)"
  RELOAD_CODE="$(curl -s -m "${ZB_PACK_RELOAD_SECS:-480}" -o "$out" -w '%{http_code}' -X POST \
    -H 'content-type: application/json' --data "$body" "$NEXT_URL/api/system/comfy/node-packs" 2>/dev/null || true)"
  [[ "$RELOAD_CODE" =~ ^[0-9]{3}$ ]] || RELOAD_CODE=000
  RELOAD_SAYS="$(python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print("no answer the installer can read")
    sys.exit(0)
print(d.get("reason") or d.get("error") or d.get("outcome") or "no reason given")
' <"$out" 2>/dev/null || true)"
  rm -f "$out"
}

ensure_node_packs() {
  local entry pack probe src loaded listed marker short
  for entry in "${NODE_PACKS[@]}"; do
    pack="${entry%%:*}"
    probe="${entry#*:}"
    src="$ROOT/comfy-nodes/$pack"
    if [ ! -f "$src/__init__.py" ] || [ ! -f "$src/pack_hash.py" ]; then
      say "  · this tree has no comfy-nodes/$pack; nothing installed"
      continue
    fi
    install_node_pack "$pack" || continue
    short="${PACK_INSTALLED:0:12}"
    if [ "$PACK_SWAPPED" = 1 ]; then say "  ✓ $pack $short installed"; else say "  ✓ $pack $short already installed"; fi
    if ! comfy_up; then
      say "  · ComfyUI is not running; it loads $pack when it starts"
      continue
    fi
    loaded="$(loaded_pack_hash "$probe")"
    if [ "$loaded" = "$PACK_INSTALLED" ]; then
      say "  ✓ ComfyUI has $pack $short loaded"
      continue
    fi
    listed="no $pack"
    [ -z "$loaded" ] || listed="$pack ${loaded:0:12}"
    marker="$NODE_PACK_STORE/$pack/.restarted-for"
    if [ "$(cat "$marker" 2>/dev/null || true)" = "$PACK_INSTALLED" ]; then
      say "  ⚠ ComfyUI was already restarted for $pack $short and lists $listed; not restarting it again. See journalctl --user -u zb-comfy.service"
      continue
    fi
    if ! next_up; then
      say "  · ComfyUI lists $listed; it loads $pack $short at its next start (the cockpit is not answering, so its guardian cannot restart ComfyUI)"
      continue
    fi
    say "  ▸ ComfyUI lists $listed; asking the cockpit's guardian to restart it for $pack $short"
    cockpit_reload_packs "{\"packs\":[{\"pack\":\"$pack\",\"sha256\":\"$PACK_INSTALLED\"}]}"
    case "$RELOAD_CODE" in
      200)
        printf '%s\n' "$PACK_INSTALLED" > "$marker"
        loaded="$(loaded_pack_hash "$probe")"
        if [ "$loaded" = "$PACK_INSTALLED" ]; then
          say "  ✓ ComfyUI has $pack $short loaded"
        else
          listed="no $pack"
          [ -z "$loaded" ] || listed="$pack ${loaded:0:12}"
          say "  ⚠ ComfyUI restarted but lists $listed; see journalctl --user -u zb-comfy.service"
        fi
        ;;
      409)
        say "  · ComfyUI lists $listed; it loads $pack $short at its next start (the guardian refused: $RELOAD_SAYS)"
        ;;
      000)
        say "  ⚠ the cockpit did not answer the restart request for $pack $short in time; a restart may still be finishing. See /api/queue, then run node-packs again"
        ;;
      *)
        say "  ⚠ the guardian's restart for $pack $short did not verify (HTTP $RELOAD_CODE: $RELOAD_SAYS); it loads at ComfyUI's next start. See /api/queue and journalctl --user -u zb-comfy.service"
        ;;
    esac
  done
}

load_env() {
  if [ -f "$ROOT/.env.local" ]; then
    set -a
    # shellcheck source=/dev/null
    . "$ROOT/.env.local"
    set +a
  fi
}

# ---- Sharing the Spark: everything the studio runs, stopped and started as one ----------------------------------
#
# WHO ELSE USES THIS MACHINE (owner, 2026-11-21: "if somebody wants to shut down the ZB Studio they should be able to
# do that because other people might want to do something else on the DGX"). `down` stops every process the studio
# runs and says what is still holding the machine; `up` brings every one of them back, the ones a reboot leaves down
# included. Measured the same day after a kernel/driver reboot: `up` started Next, ComfyUI and the brain, but left
# the picture reader (Film blocking waits on it) and the forensic service (every deploy requires it) down, and `down`
# had never stopped the planner (about 21 GB of the pool), the voice server or forensics at all.

PLANNER_URL="${ZB_PLANNER_URL:-http://127.0.0.1:8092}"
VOICE_URL="${ZB_VOICE_URL:-http://127.0.0.1:8095}"
VLM_URL="${ZB_VLM_URL:-http://127.0.0.1:8091}"
FORENSICS_RUNTIME="${FORENSICS_RUNTIME_DIR:-${HOME:?}/.local/share/zerobandwidth/forensics-runtime-v1}"

forensics_active() { systemctl --user is-active --quiet zb-forensics.service 2>/dev/null; }
forensics_installed() { [ -x "$FORENSICS_RUNTIME/venv/bin/python" ] && [ -r "$FORENSICS_RUNTIME/tool-capsule.json" ]; }

# Every row GET /api/queue lists that stopping Next would strand: a render batch between two clips (its ledger row
# keeps claiming "running" with nothing under it and refuses every new batch for twelve minutes; AGENTS.md), a Lab
# chain, a queued job, a ComfyUI memory-mode switch. A planning pass is the one row that is not stranded: its runner
# re-queues it at the next start. Sets QUEUE_READ (yes|no), QUEUE_HELD (one line per row) and QUEUE_PASSES.
read_queue() {
  local out
  QUEUE_READ=no
  QUEUE_HELD=""
  QUEUE_PASSES=0
  out="$(curl -sf -m 20 "$NEXT_URL/api/queue" 2>/dev/null | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    items = d["items"]
except Exception:
    sys.exit(0)
passes = 0
for r in items:
    if r.get("kind") == "planning pass":
        passes += 1
        continue
    words = [r.get("kind") or "job", r.get("status") or "", r.get("shotLabel") or r.get("resourceId") or r.get("projectId") or ""]
    print("held=" + " · ".join(w for w in words if w))
print("passes=%d" % passes)
' 2>/dev/null || true)"
  grep -q '^passes=' <<<"$out" || return 0
  QUEUE_READ=yes
  QUEUE_HELD="$(sed -n 's/^held=//p' <<<"$out")"
  QUEUE_PASSES="$(sed -n 's/^passes=//p' <<<"$out")"
}

# The forensic service, started exactly as the release tools start it (a transient unit a reboot deletes; a deploy
# refuses without it). Only the settings the release records are passed; nothing else of this shell leaks in. The
# DA3-BASE capsule (learned-geometry, docs/FORENSICS_RECONSTRUCTION_GPU_JOB.md §8a) is passed only when it has been
# explicitly provisioned at its runbook path; otherwise it is empty and the analyzer reports it is not provisioned.
start_forensics() {
  local da3="${HOME}/.local/share/zerobandwidth/forensics-da3-capsule-v1/da3-environment.json"
  [ -f "$da3" ] || da3=""
  if forensics_active; then
    say "  ✓ already running"
  elif ! forensics_installed; then
    say "  · not installed on this machine (run ./forensics-server/forensics-server.sh setup); skipped"
  elif [ ! -x "$ROOT/forensics-server/forensics-server.sh" ]; then
    say "  ⚠ this tree has no forensics-server/forensics-server.sh; not started"
  else
    (cd "$ROOT" && env -i HOME="$HOME" USER="${USER:-$(id -un)}" LOGNAME="${LOGNAME:-$(id -un)}" \
      XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}" \
      ${DBUS_SESSION_BUS_ADDRESS:+DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"} \
      PATH=/usr/local/bin:/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 FORENSICS_RESEARCH_SCENES= \
      FORENSICS_SPATIAL_CAPSULE="${HOME}/.local/share/zerobandwidth/forensics-spatial-v1/spatial-environment.json" \
      FORENSICS_DA3_CAPSULE="$da3" \
      ./forensics-server/forensics-server.sh start) 2>&1 | sed 's/^/  /' || true
    forensics_active && say "  ✓ started" || say "  ⚠ did not start; see journalctl --user -u zb-forensics.service"
  fi
}

# After Next answers: is the forensic service HEALTHY, not just running? It fails closed when the OS packages under
# its pinned tool capsule change (the 2026-11-21 kernel/driver update moved 110 pinned files), and then every deploy's
# activation rolls itself back. Re-pinning is an owner decision, so this only says so.
# The health probe is a registry call with a 1.5 s budget (lib/forensics/service-client.ts). Right after a reboot the
# first registry call re-hashes the pinned capsule on a cold page cache and misses that budget, so one early "false"
# is a slow first answer, not a failed check (2026-12-11: the warning printed after a clean reboot and the same probe
# answered true a minute later). Ask again for FORENSICS_HEALTH_WAIT_SECS before warning.
check_forensics_health() {
  local healthy i=0
  forensics_active || return 0
  while :; do
    healthy="$(json_field "$NEXT_URL/api/system" "next((s.get('running') for s in d.get('services', []) if s.get('id') == 'forensics'), None)")"
    [ "$healthy" = "false" ] && [ "$i" -lt "$FORENSICS_HEALTH_WAIT_SECS" ] || break
    [ "$i" -eq 0 ] && say "  · forensics is answering its first registry call (cold after a start); waiting up to ${FORENSICS_HEALTH_WAIT_SECS}s"
    sleep 5
    i=$((i + 5))
  done
  if [ "$healthy" = "false" ]; then
    say "  ⚠ forensics is running but failed its own isolation check. After an OS update this means its pinned tool"
    say "    capsule drifted; re-pinning it (stop, setup --offline, setup-geometry --offline, start) is the owner's call,"
    say "    and deploys refuse until it is done. Film and the Lab do not need it."
  fi
}

# What is still holding the machine after a stop: our listeners, our processes, and anything on the GPU.
# THE STUDIO-ACTIVE WORKLOAD POLICY (owner, 2026-11-29, round 12). While the studio is up nothing unrelated starts by
# itself and competes for the unified pool, the CPU or the logs. STUDIO-OWNED (never classified as competing): Next
# (zb-studio-next), ComfyUI (zb-comfy), the forensic service (zb-forensics), the brain, picture reader, planner and voice
# (their zb-* scopes, started by brain/*-server.sh and the guardian) and subject-training supervisors. COMPETING: the
# CODING stack, the user units below and SGLang (qwen38-sglang, a SYSTEM unit disabled at boot and started only by
# `mode.sh coding`). `up` stops a competing user unit that is running; `status` names any that is running or enabled to
# start at login. Nothing is masked, disabled or deleted here (that is a recorded decision, see docs/RIG_DGX_SPARK.md
# "Studio-active workload policy"), and a system unit is only reported: this script has no authority over one.
# Split on spaces only, never glob-expanded; a zb-* name is the Studio's own and is never treated as competing (review r12).
read -r -a STUDIO_COMPETING_USER_UNITS <<<"${ZB_STUDIO_COMPETING_USER_UNITS:-dsh.service cic-proxy.service cic-ui.service}"
for _unit in "${STUDIO_COMPETING_USER_UNITS[@]}"; do case "$_unit" in zb-*|*/*|*'*'*|*'?'*) die "refusing to treat $_unit as a competing workload (a Studio unit or a pattern)";; esac; done
STUDIO_OWNED_PROCESSES='llama-server .*--port 80(90|91|92)|main\.py .*--port 8188|next-server|voice-server|forensics-server/server\.py|trainer_supervisor\.py|train(er)?[_-]'
competing_workloads() {
  local unit pid name
  for unit in "${STUDIO_COMPETING_USER_UNITS[@]}"; do
    if systemctl --user is-active --quiet "$unit" 2>/dev/null; then printf '%s running\n' "$unit"
    elif [ "$(systemctl --user is-enabled "$unit" 2>/dev/null || true)" = enabled ]; then printf '%s enabled-at-login\n' "$unit"; fi
  done
  sglang_up && printf 'SGLang container %s running\n' "${ZB_SGLANG_CONTAINER:-qwen38-sglang}"
  # GPU compute processes that are not the studio's own (GB10 has no per-process memory cap; any of them shares the pool).
  while IFS=, read -r pid name _; do
    pid="${pid// /}"; [ -n "$pid" ] || continue
    local cmd; cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    grep -qE "$STUDIO_OWNED_PROCESSES" <<<"$cmd" || printf 'GPU process %s (%s)\n' "$pid" "${name# }"
  done < <(nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader 2>/dev/null | grep -E '^[0-9]+,' || true)
  return 0
}
# The guard systemd itself enforces (round 13): while the Studio answers, a competing user unit's start, and any automatic
# restart of it, is SKIPPED by its ExecCondition (a skip is not a failure, so Restart= does not loop). After an explicit
# `down`, nothing answers and the unit can start. Installed by `up`; a masked unit needs none.
STUDIO_ACTIVE_CONDITION="/bin/sh -c '! curl -sf -m 5 $NEXT_URL/api/health >/dev/null 2>&1 && ! curl -sf -m 5 $COMFY_URL/system_stats >/dev/null 2>&1'"
guard_competing_units() {
  local unit dir changed=0
  for unit in "${STUDIO_COMPETING_USER_UNITS[@]}"; do
    [ -f "$UNIT_DIR/$unit" ] || continue
    dir="$UNIT_DIR/$unit.d"
    if ! grep -qsF "$STUDIO_ACTIVE_CONDITION" "$dir/zb-studio-active.conf"; then
      mkdir -p "$dir"
      printf '# Installed by studio-ensure.sh (Studio-active workload policy): never starts while the Studio answers.\n[Service]\nExecCondition=%s\n' "$STUDIO_ACTIVE_CONDITION" > "$dir/zb-studio-active.conf"
      changed=1
    fi
  done
  [ "$changed" = 0 ] || systemctl --user daemon-reload
}
competing_guarded() {
  local unit missing=""
  for unit in "${STUDIO_COMPETING_USER_UNITS[@]}"; do
    if [ ! -f "$UNIT_DIR/$unit" ]; then
      # A unit installed elsewhere (or masked) gets no drop-in here; a masked one cannot start at all (review r13).
      [ "$(systemctl --user is-enabled "$unit" 2>/dev/null || true)" = masked ] && continue
      systemctl --user cat "$unit" >/dev/null 2>&1 && missing="$missing $unit(outside-$UNIT_DIR)"
      continue
    fi
    grep -qsF "$STUDIO_ACTIVE_CONDITION" "$UNIT_DIR/$unit.d/zb-studio-active.conf" || missing="$missing $unit"
  done
  [ -z "$missing" ] && echo yes || echo "no:${missing# }"
}
enforce_studio_active() {
  guard_competing_units
  local unit left
  for unit in "${STUDIO_COMPETING_USER_UNITS[@]}"; do
    if systemctl --user is-active --quiet "$unit" 2>/dev/null; then
      systemctl --user stop "$unit" && say "  ✓ stopped $unit (competing with the studio; its unit file and data are untouched)"
    fi
  done
  left="$(competing_workloads)"
  if [ -n "$left" ]; then say "  ⚠ still competing with the studio (not changed by this script):"; sed 's/^/      /' <<<"$left"
  else say "  ✓ nothing unrelated is running or set to start at login"; fi
}

report_leftovers() {
  local left=0 name url line apps
  for line in "Next $NEXT_URL/api/health" "ComfyUI $COMFY_URL/system_stats" "brain http://127.0.0.1:8090/health" \
      "picture-reader $VLM_URL/health" "planner $PLANNER_URL/health" "voice $VOICE_URL/health"; do
    name="${line%% *}"; url="${line#* }"
    if answers "$url"; then say "  ⚠ $name still answers on ${url%/*}"; left=1; fi
  done
  if forensics_active; then say "  ⚠ zb-forensics.service is still active"; left=1; fi
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    say "  ⚠ still running: $line"; left=1
  done < <(pgrep -af 'llama-server .*--port 80(90|91|92)|main\.py --listen 127\.0\.0\.1 --port 8188|next-server|voice-server|forensics-server/server\.py|trainer_supervisor\.py' 2>/dev/null \
    | grep -v -e pgrep -e studio-ensure | cut -c1-160 || true)
  apps="$(nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader 2>/dev/null | grep -E '^[0-9]+,' || true)"
  if [ -n "$apps" ]; then
    say "  · on the GPU now (not necessarily the studio's):"
    sed 's/^/      /' <<<"$apps"
  fi
  [ "$left" = 0 ] && say "  ✓ nothing of the studio is left running"
  return 0
}

cmd_status() {
  local mode="unknown" ms
  ms="$(mode_script)"
  if [ -n "$ms" ]; then mode="$("$ms" status 2>/dev/null | awk -F= '$1=="mode"{print $2}')"; fi
  say "host=$(hostname)"
  say "mode=${mode:-unknown}"
  say "memAvailableGiB=$(awk '/^MemAvailable:/ {printf "%.1f", $2/1048576}' /proc/meminfo)"
  say "sglang=$(sglang_up && echo up || echo down)"
  say "comfy=$(comfy_up && echo up || echo down)"
  say "comfyGpuOnly=$(pgrep -af 'main.py --listen 127.0.0.1' | grep -q -- '--gpu-only' && echo yes || echo no)"
  say "brain=$(answers http://127.0.0.1:8090/health && echo up || echo down)"
  say "vlm=$(answers "$VLM_URL/health" && echo up || echo down)"
  say "planner=$(answers "$PLANNER_URL/health" && echo up || echo down)"
  say "voice=$(answers "$VOICE_URL/health" && echo up || echo down)"
  say "forensics=$(forensics_active && echo up || echo down)"
  say "dsh=$(responds "$DSH_URL" && echo up || echo down)"
  say "competing=$(competing_workloads | paste -sd ';' - | sed 's/^$/none/')"
  say "competingGuarded=$(competing_guarded)"
  if training_live; then
    say "trainingLive=yes"
    say "training=run $TRAINING_RUN supervisor pid $TRAINING_PID"
  else
    say "trainingLive=no"
  fi
  if next_up; then
    say "next=up"
    say "profile=$(json_field "$NEXT_URL/api/health" "d.get('profileId')")"
    say "generationQualified=$(json_field "$NEXT_URL/api/health" "d.get('generationQualified')")"
    say "gpuBusy=$(gpu_busy && echo yes || echo no)"
  else
    say "next=down"
  fi
  if [ -f "$ROOT/.zb-next-slot" ] && [ -f "$ROOT/.next/$(head -1 "$ROOT/.zb-next-slot")/BUILD_ID" ]; then
    say "nextMode=production"
    say "nextBuild=$(sed -n 2p "$ROOT/.zb-next-slot")"
  elif [ "${ZB_NEXT_MODE:-production}" != dev ] && [ -f "$ROOT/.next/BUILD_ID" ]; then
    # An initial install serves its ordinary .next build before any slot exists (start-next.sh does the same).
    say "nextMode=production"
    say "nextBuild=initial BUILD_ID=$(cat "$ROOT/.next/BUILD_ID")"
  else
    say "nextMode=dev"
  fi
  local taps_installed taps_loaded
  taps_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-taps" 2>/dev/null || true)"
  taps_installed="${taps_installed##*/}"
  if comfy_up; then taps_loaded="$(loaded_pack_hash CockpitTapManifest)"; else taps_loaded="comfy-down"; fi
  [ -n "$taps_installed" ] || taps_installed=none
  [ -n "$taps_loaded" ] || taps_loaded=none
  say "cockpitTaps=installed ${taps_installed:0:12} loaded ${taps_loaded:0:12}"
  local attention_installed attention_loaded
  attention_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-attention-v1" 2>/dev/null || true)"
  attention_installed="${attention_installed##*/}"
  if comfy_up; then attention_loaded="$(loaded_pack_hash CockpitAttentionManifestV1)"; else attention_loaded="comfy-down"; fi
  [ -n "$attention_installed" ] || attention_installed=none
  [ -n "$attention_loaded" ] || attention_loaded=none
  say "cockpitAttention=installed ${attention_installed:0:12} loaded ${attention_loaded:0:12}"
  local attention_v2_installed attention_v2_loaded
  attention_v2_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-attention-v2" 2>/dev/null || true)"
  attention_v2_installed="${attention_v2_installed##*/}"
  if comfy_up; then attention_v2_loaded="$(loaded_pack_hash CockpitAttentionManifestV2)"; else attention_v2_loaded="comfy-down"; fi
  [ -n "$attention_v2_installed" ] || attention_v2_installed=none
  [ -n "$attention_v2_loaded" ] || attention_v2_loaded=none
  say "cockpitAttentionV2=installed ${attention_v2_installed:0:12} loaded ${attention_v2_loaded:0:12}"
  local attention_v3_installed attention_v3_loaded
  attention_v3_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-attention-v3" 2>/dev/null || true)"
  attention_v3_installed="${attention_v3_installed##*/}"
  if comfy_up; then attention_v3_loaded="$(loaded_pack_hash CockpitAttentionManifestV3)"; else attention_v3_loaded="comfy-down"; fi
  [ -n "$attention_v3_installed" ] || attention_v3_installed=none
  [ -n "$attention_v3_loaded" ] || attention_v3_loaded=none
  say "cockpitAttentionV3=installed ${attention_v3_installed:0:12} loaded ${attention_v3_loaded:0:12}"
  local attention_v4_installed attention_v4_loaded
  attention_v4_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-attention-v4" 2>/dev/null || true)"
  attention_v4_installed="${attention_v4_installed##*/}"
  if comfy_up; then attention_v4_loaded="$(loaded_pack_hash CockpitAttentionManifestV4)"; else attention_v4_loaded="comfy-down"; fi
  [ -n "$attention_v4_installed" ] || attention_v4_installed=none
  [ -n "$attention_v4_loaded" ] || attention_v4_loaded=none
  say "cockpitAttentionV4=installed ${attention_v4_installed:0:12} loaded ${attention_v4_loaded:0:12}"
  if [[ " ${NODE_PACKS[*]} " == *" cockpit-features-v1:"* ]]; then
    local features_installed features_loaded
    features_installed="$(readlink "$COMFY_ROOT/custom_nodes/cockpit-features-v1" 2>/dev/null || true)"
    features_installed="${features_installed##*/}"
    if comfy_up; then features_loaded="$(loaded_pack_hash CockpitFeaturesManifestV1)"; else features_loaded="comfy-down"; fi
    [ -n "$features_installed" ] || features_installed=none
    [ -n "$features_loaded" ] || features_loaded=none
    say "researchLtxF1Features=installed ${features_installed:0:12} loaded ${features_loaded:0:12}"
  fi
  if [ -f "$ROOT/.zb-deploy-revision" ]; then
    say "deployedRevision=$(head -1 "$ROOT/.zb-deploy-revision")"
  else
    say "deployedRevision=unknown"
  fi
}

# The Next unit, upgraded before Next is started or restarted (install-next-user.sh):
# SuccessExitStatus=143, so Next's graceful SIGTERM exit is a clean stop rather than
# a failure (2026-11-07), and TimeoutStopSec=15, since a planning pass's open request
# to a brain that now outlives Next held every restart at stop-sigterm for 90 s
# (2026-09-27). A unit missing either line is rewritten.
ensure_next_unit() {
  grep -qs '^SuccessExitStatus=143$' "$UNIT_DIR/zb-studio-next.service" \
    && grep -qs '^TimeoutStopSec=15$' "$UNIT_DIR/zb-studio-next.service" && return 0
  if [ -f "$ROOT/scripts/spark/install-next-user.sh" ]; then
    bash "$ROOT/scripts/spark/install-next-user.sh" >/dev/null
  elif [ -f "$UNIT_DIR/zb-studio-next.service" ]; then
    say "  ⚠ this tree has no scripts/spark/install-next-user.sh; a restart during a planning pass waits systemd's 90 s"
  else
    die "this tree has no scripts/spark/install-next-user.sh and there is no Next unit to start"
  fi
}

cmd_up() {
  # The picture reader starts by default (2026-11-21): Film's blocking step waits on it, and on the Spark it is a CPU
  # GGUF pinned to its own cores, so it takes nothing from a render. --vlm is kept for old command lines.
  local vlm=1 arg ms
  for arg in "$@"; do
    case "$arg" in
      --vlm) vlm=1 ;;
      --no-vlm) vlm=0 ;;
      *) die "unknown up argument: $arg" ;;
    esac
  done
  [ -d "$ROOT" ] || die "missing studio tree $ROOT"
  grep -qx 'COCKPIT_HARDWARE_PROFILE=dgx-spark' "$ROOT/.env.local" 2>/dev/null \
    || die "$ROOT/.env.local must pin COCKPIT_HARDWARE_PROFILE=dgx-spark"
  load_env
  # The profile-derived env for the helper brains: brain/*-server.sh read it
  # for their Spark flags (no host prompt cache, the critic's ten threads
  # pinned to the X925 cores). Exported explicitly, not left to what .env.local
  # happens to export; the line above just proved the pin. The cockpit's own
  # starts inherit the same value from zb-studio-next.service.
  export COCKPIT_HARDWARE_PROFILE=dgx-spark

  say "▸ STUDIO mode"
  if comfy_up && sglang_up; then
    die "ComfyUI and SGLang are both up; stop one before starting the studio"
  elif comfy_up; then
    say "  ✓ already STUDIO (ComfyUI answering, SGLang down)"
  else
    ms="$(mode_script)"
    [ -n "$ms" ] || die "no mode script (expected ~/bin/zb-studio-mode.sh or $ROOT/scripts/spark/mode.sh)"
    "$ms" studio
  fi

  say "▸ workloads (Studio-active policy)"
  enforce_studio_active

  say "▸ host memory"
  if [ -f "$ROOT/scripts/spark/tune-host-memory.sh" ]; then
    bash "$ROOT/scripts/spark/tune-host-memory.sh" | sed 's/^/  /' || true
  fi

  say "▸ brain"
  "$ROOT/brain/brain-server.sh" --start 2>&1 | sed 's/^/  /' || say "  ⚠ brain did not start; the Director stays offline"
  if [ "$vlm" = 1 ]; then
    say "▸ picture reader (VLM critic, CPU)"
    if answers "$VLM_URL/health"; then
      say "  ✓ already answering"
    else
      "$ROOT/brain/vlm-server.sh" --start 2>&1 | sed 's/^/  /' || say "  ⚠ the picture reader did not start; Film's blocking step waits for it (System page → Start)"
    fi
  fi

  say "▸ forensic service"
  start_forensics

  # Before ComfyUI starts, so a ComfyUI started below loads the tree's packs.
  say "▸ ComfyUI node packs"
  ensure_node_packs

  say "▸ ComfyUI (--gpu-only)"
  if ! grep -qs '^Restart=on-failure' "$UNIT_DIR/zb-comfy.service"; then
    if [ -f "$ROOT/scripts/spark/write-comfy-unit.sh" ]; then
      ZB_COMFY_VRAM_POLICY=studio bash "$ROOT/scripts/spark/write-comfy-unit.sh" >/dev/null
      say "  ✓ unit now restarts ComfyUI after a crash and makes it the first kill when memory runs out"
    else
      say "  ⚠ this tree has no scripts/spark/write-comfy-unit.sh; ComfyUI will not restart itself after a crash"
    fi
  fi
  if comfy_up; then
    say "  ✓ already answering"
  elif refuse_port_conflict ComfyUI "$COMFY_URL" zb-comfy.service && [ -f "$UNIT_DIR/zb-comfy.service" ]; then
    systemctl --user start zb-comfy.service
    wait_for "ComfyUI" "$COMFY_WAIT_SECS" comfy_up
    say "  ✓ started"
  else
    # The script exits 3 when ComfyUI is slow to answer; wait_for below owns that wait.
    ZB_COMFY_VRAM_POLICY=studio bash "$ROOT/scripts/spark/restart-comfy-user.sh" >/dev/null || true
    wait_for "ComfyUI" "$COMFY_WAIT_SECS" comfy_up
    say "  ✓ unit installed and started"
  fi
  if ! pgrep -af 'main.py --listen 127.0.0.1' | grep -q -- '--gpu-only'; then
    if grep -qs '^Environment=ZB_COMFY_POLICY_SET_BY=cockpit:' "$UNIT_DIR/zb-comfy.service"; then
      say "  ⚠ ComfyUI is running without --gpu-only: the Cockpit switched it to d0 for a BF16 Run; it returns to studio on its own"
    else
      say "  ⚠ ComfyUI is running without --gpu-only (an experiment policy); restart it to return to STUDIO"
    fi
  fi

  say "▸ Next cockpit (127.0.0.1:3000)"
  if next_up; then
    say "  ✓ already answering"
  else
    refuse_port_conflict Next "$NEXT_URL" zb-studio-next.service
    ensure_next_unit
    systemctl --user start zb-studio-next.service
    wait_for "Next" "$NEXT_WAIT_SECS" next_up
    say "  ✓ started"
  fi

  local profile
  profile="$(json_field "$NEXT_URL/api/health" "d.get('profileId')")"
  [ "$profile" = "dgx-spark" ] || die "Next reports hardware profile '${profile:-unknown}', expected dgx-spark"
  check_forensics_health
  warn_without_linger
  say "✓ Spark STUDIO is up (the planner starts itself for a planning pass; the voice server starts from the System page)"
  cmd_status
}

cmd_down() {
  local force=0 coding=0 arg ms
  for arg in "$@"; do
    case "$arg" in
      --force) force=1 ;;
      --coding) coding=1 ;;
      *) die "unknown down argument: $arg" ;;
    esac
  done
  if [ "$force" = 0 ] && training_live; then
    die "a training run is live (run $TRAINING_RUN, supervisor pid $TRAINING_PID); it keeps training without the studio, but stop it at a checkpoint first (the Lab's Training tab) or pass --force"
  fi
  if [ "$force" = 0 ] && next_up && gpu_busy; then
    die "a render is in flight; wait for it or pass --force"
  fi
  QUEUE_READ=no QUEUE_HELD="" QUEUE_PASSES=0
  if next_up; then
    read_queue
    if [ "$force" = 0 ] && [ "$QUEUE_READ" = no ]; then
      die "the cockpit answers but its queue (GET /api/queue) does not, so nothing can tell whether work would be stranded; try again, or pass --force"
    fi
    if [ "$force" = 0 ] && [ -n "$QUEUE_HELD" ]; then
      printf '✗ work is queued or running; stopping now would strand it:\n' >&2
      sed 's/^/    /' <<<"$QUEUE_HELD" >&2
      die "wait for it, stop it from the queue in the app, or pass --force"
    fi
  fi
  local before
  before="$(awk '/^MemAvailable:/ {printf "%.1f", $2/1048576}' /proc/meminfo 2>/dev/null || echo "?")"

  # Next first: it holds the GPU worker and the planning runner, so nothing new is admitted while the rest stops.
  say "▸ Next cockpit"
  [ "$QUEUE_PASSES" -gt 0 ] 2>/dev/null && say "  · $QUEUE_PASSES planning pass(es) stop here and start again by themselves at the next up"
  systemctl --user stop zb-studio-next.service 2>/dev/null || true
  say "▸ ComfyUI"
  systemctl --user stop zb-comfy.service 2>/dev/null || true
  if comfy_up; then
    pkill -f 'python main.py --listen 127.0.0.1 --port 8188' 2>/dev/null || true
    sleep 2
  fi
  comfy_up && say "  ⚠ something still answers on $COMFY_URL"
  say "▸ planner, brain, picture reader, voice"
  local script
  for script in brain/planner-server.sh brain/brain-server.sh brain/vlm-server.sh voice-server/voice-server.sh; do
    [ -x "$ROOT/$script" ] || continue
    "$ROOT/$script" --stop 2>&1 | sed 's/^/  /' || true
  done
  say "▸ forensic service"
  if forensics_active; then
    if [ -x "$ROOT/forensics-server/forensics-server.sh" ]; then
      "$ROOT/forensics-server/forensics-server.sh" stop 2>&1 | sed 's/^/  /' || true
    else
      systemctl --user stop zb-forensics.service 2>/dev/null || true
    fi
    forensics_active && say "  ⚠ still active" || say "  ✓ stopped"
  else
    say "  · not running"
  fi
  if training_live; then
    say "  ⚠ training run $TRAINING_RUN keeps the GPU (supervisor pid $TRAINING_PID); stop it at a checkpoint in the Lab's Train tab"
  fi

  if [ "$coding" = 1 ]; then
    say "▸ CODING mode (SGLang)"
    ms="$(mode_script)"
    [ -n "$ms" ] || die "no mode script to restore CODING"
    "$ms" coding
  fi
  say "▸ what is left"
  report_leftovers
  say "✓ Spark STUDIO is down · memory available ${before} GiB before, $(awk '/^MemAvailable:/ {printf "%.1f", $2/1048576}' /proc/meminfo 2>/dev/null || echo "?") GiB now"
  # On the DGX, in the installed tree (2026-12-12; it named the split development setup's `npm run studio:dgx` first).
  say "  Bring it back with: bash $ROOT/scripts/spark/up-studio.sh"
  cmd_status
}

require_spark
# Pages the artist opens first, loaded once after a switch so nobody waits on a cold route.
WARM_PATHS=("/" "/api/health" "/api/system" "/api/projects" "/api/characters" "/api/locations" "/api/brain/status")

cmd_deploy() {
  local current target log revision
  require_spark
  [ -d "$ROOT" ] || die "missing studio tree $ROOT"
  # Read from the run folders, so it holds while Next is down too.
  if training_live; then
    die "a training run is live (run $TRAINING_RUN, supervisor pid $TRAINING_PID); never deploy under one. Stop it at a checkpoint (the Lab's Training tab), then deploy."
  fi
  if next_up && gpu_busy; then
    die "a render is in flight; building would compete with it and the switch would stop it. Deploy after it finishes."
  fi
  load_env
  current="$(head -1 "$ROOT/.zb-next-slot" 2>/dev/null || true)"
  if [ "$current" = slot-a ]; then target=slot-b; else target=slot-a; fi
  log="$ROOT/.zb-next-build.log"
  revision="$(head -1 "$ROOT/.zb-deploy-revision" 2>/dev/null || echo unknown)"
  say "▸ building the cockpit into .next/$target (the studio keeps serving meanwhile)"
  rm -rf "${ROOT:?}/.next/$target"
  export NVM_DIR="${NVM_DIR:-${HOME:?}/.nvm}"
  # shellcheck source=/dev/null
  if [ -s "$NVM_DIR/nvm.sh" ]; then . "$NVM_DIR/nvm.sh"; nvm use 22.22.2 >/dev/null; fi
  # NEXT_TELEMETRY_DISABLED: `next build` records and posts Next.js telemetry unless it is set (owner, 2026-11-23).
  if ! (cd "$ROOT" && ZB_NEXT_DIST_DIR=".next/$target" ZB_NEXT_SKIP_TYPECHECK=1 COCKPIT_HARDWARE_PROFILE=dgx-spark \
        NEXT_TELEMETRY_DISABLED=1 node --disable-warning=ExperimentalWarning ./node_modules/next/dist/bin/next build --webpack >"$log" 2>&1); then
    tail -20 "$log" | sed 's/^/  /' >&2
    die "the build failed; the studio still serves the previous build. The whole log is $log"
  fi
  if ! node "$ROOT/scripts/check-next-build-log.mjs" "$log"; then
    die "the build has unresolved module imports/exports; the previous build remains active. The whole log is $log"
  fi
  [ -f "$ROOT/.next/$target/BUILD_ID" ] || die "the build finished without .next/$target/BUILD_ID; nothing was switched"
  if training_live || { next_up && gpu_busy; }; then
    die "a render or a training run started while building; .next/$target is ready but the server was not restarted. Deploy again after it finishes."
  fi
  printf '%s\n%s %s\n' "$target" "$revision" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$ROOT/.zb-next-slot"
  say "  ✓ built $revision"
  say "▸ switching the cockpit to the production build"
  ensure_next_unit
  systemctl --user restart zb-studio-next.service
  wait_for "Next" "$NEXT_WAIT_SECS" next_up
  local path
  for path in "${WARM_PATHS[@]}"; do curl -s -o /dev/null -m 120 "$NEXT_URL$path" || true; done
  say "  ✓ serving .next/$target"
  # After the switch, so the guardian the installer asks (and its route) is this build's.
  say "▸ ComfyUI node packs"
  ensure_node_packs
}

# `studio:dgx --sync` keeps the Spark's overwritten copies in .zb-sync-backup/<UTC stamp>/. Called only after a
# push has COMPLETED (so the newest backup is whole), this keeps the newest SYNC_BACKUP_KEEP stamped backups, the
# one that push just wrote, and every stamp listed in .zb-sync-backup/PINNED (one per line: a recovery checkpoint
# that a deploy or rollback record still names), and removes the older stamped ones. A backup whose name is not a
# bare UTC stamp (the named F5/oracle checkpoints) is never pruned: nothing here wrote it.
cmd_prune_sync_backups() {
  local current="${1:-}" dir="$ROOT/.zb-sync-backup" pinned="" name index=0 kept=0 pruned=0
  case "$SYNC_BACKUP_KEEP" in ''|*[!0-9]*) die "ZB_SYNC_BACKUP_KEEP must be a whole number (got '$SYNC_BACKUP_KEEP')" ;; esac
  [ "$SYNC_BACKUP_KEEP" -ge 1 ] || die "ZB_SYNC_BACKUP_KEEP must be at least 1"
  if [ ! -d "$dir" ]; then say "  · no sync backups to prune"; return 0; fi
  [ ! -f "$dir/PINNED" ] || pinned="$(grep -oE '^[0-9]{8}T[0-9]{6}Z' "$dir/PINNED" || true)"
  while IFS= read -r name; do
    index=$((index + 1))
    if [ "$index" -le "$SYNC_BACKUP_KEEP" ] || [ "$name" = "$current" ] || grep -qxF "$name" <<<"$pinned"; then
      kept=$((kept + 1))
    else
      rm -rf -- "${dir:?}/$name" && pruned=$((pruned + 1))
    fi
  done < <(find "$dir" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}T[0-9]{6}Z' -printf '%f\n' | sort -r)
  say "  ✓ sync backups: kept $kept stamped (newest $SYNC_BACKUP_KEEP, the new one, PINNED), pruned $pruned; named checkpoints untouched"
}

cmd_node_packs() {
  say "▸ ComfyUI node packs"
  ensure_node_packs
}

case "${1:-status}" in
  status) shift || true; cmd_status ;;
  up) shift; cmd_up "$@" ;;
  down) shift; cmd_down "$@" ;;
  deploy) shift || true; cmd_deploy ;;
  node-packs) shift || true; cmd_node_packs ;;
  prune-sync-backups) shift || true; require_spark; cmd_prune_sync_backups "${1:-}" ;;
  *) die "usage: $0 status | up [--no-vlm] | down [--force] [--coding] | deploy | node-packs | prune-sync-backups [NEW]" ;;
esac
