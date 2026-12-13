#!/usr/bin/env bash
# Explicit dedicated service control. GPU work is admitted only by Cockpit.
# FORENSICS_UNIT selects an isolated provisioning/inspection unit namespace.
# Actual controller execution retains its existing canonical cgroup requirement.
# plan is read-only; setup/setup-geometry optionally accept --offline.
set -euo pipefail
service_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
checkout_dir="$(cd -- "$service_dir/.." && pwd)"
runtime_dir="${FORENSICS_RUNTIME_DIR:-$HOME/.local/share/zerobandwidth/forensics-runtime-v1}"
geometry_dir="${FORENSICS_GEOMETRY_DIR:-$HOME/.local/share/zerobandwidth/forensics-geometry-v1}"
spatial_dir="${FORENSICS_SPATIAL_DIR:-$HOME/.local/share/zerobandwidth/forensics-spatial-v1}"
spatial_capsule="${FORENSICS_SPATIAL_CAPSULE:-$spatial_dir/spatial-environment.json}"
capsule_path="$runtime_dir/tool-capsule.json"
state_dir="${FORENSICS_STATE_DIR:-$HOME/.local/state/zerobandwidth/forensics}"
root_dir="${COCKPIT_FORENSICS_ROOT:-$checkout_dir/data/forensics}"
socket_path="${FORENSICS_SOCKET:-$state_dir/service.sock}"
unit="${FORENSICS_UNIT:-zb-forensics.service}"
[[ "$unit" =~ ^zb-forensics(-[A-Za-z0-9][A-Za-z0-9_.-]*)?\.service$ && ${#unit} -le 255 ]] || {
  echo 'FORENSICS_UNIT must be zb-forensics.service or a zb-forensics-<name>.service unit' >&2
  exit 2
}
action="${1:-status}"
[[ $# -eq 0 ]] || shift
provision_options=()
for argument in "$@"; do
  case "$argument" in
    --offline) provision_options=(--offline) ;;
    *) echo "Unknown argument: $argument" >&2; exit 2 ;;
  esac
done
if [[ ${#provision_options[@]} -gt 0 && "${action#--}" != setup && "${action#--}" != setup-geometry ]]; then
  echo '--offline is only valid for setup and setup-geometry' >&2
  exit 2
fi
if [[ "$unit" != zb-forensics.service && ( "${action#--}" == start || "${action#--}" == restart ) ]]; then
  echo 'Forensics controller execution requires canonical zb-forensics.service cgroup; custom units are for provisioning/inspection only' >&2
  exit 2
fi
case "${action#--}" in
  plan)
    architecture="$(uname -m)"
    printf 'Forensics installation plan (no changes)\nArchitecture: %s\n' "$architecture"
    if [[ "$architecture" == aarch64 ]]; then
      echo 'Provisioning: ARM64 F1-F4 tool locks available; native isolation must still be verified'
    else
      echo 'Provisioning: UNSUPPORTED - Forensics Lab is DGX Spark-only'
    fi
    printf 'Unit: %s\nRuntime: %s\nCapsule: %s\nGeometry: %s\nData: %s\nState: %s\nSocket: %s\n' \
      "$unit" "$runtime_dir" "$capsule_path" "$geometry_dir" "$root_dir" "$state_dir" "$socket_path"
    printf 'F5 capsule (not provisioned here): %s\n' "$spatial_capsule"
    printf 'Tool locks: %s\n            %s\n' "$service_dir/tool-lock.json" "$service_dir/geometry-tool-lock.json"
    echo 'OS prerequisites: python3 + python3-venv, ffmpeg/ffprobe, perl, ldd, libseccomp2, systemd user manager'
    for prerequisite in python3 ffmpeg ffprobe perl ldd systemctl systemd-run; do
      if command -v "$prerequisite" >/dev/null 2>&1; then
        printf '  %s: found\n' "$prerequisite"
      else
        printf '  %s: MISSING\n' "$prerequisite"
      fi
    done
    echo 'Setup inventories actual OS library bytes; archives alone do not qualify a fresh host.'
    echo 'Start creates a transient user unit; restart explicitly after a new login/reboot.'
    echo 'Controller execution requires the canonical zb-forensics.service cgroup; custom units are provisioning/inspection only.'
    echo 'F5 remains experimental/unqualified; this plan authorizes no scientific or GPU work.'
    ;;
  setup)
    [[ "$(uname -m)" == aarch64 ]] || { echo 'This provisioner is DGX aarch64 only' >&2; exit 1; }
    service_state="$(systemctl --user is-active "$unit" || true)"
    [[ "$service_state" == inactive || "$service_state" == failed || "$service_state" == unknown ]] || { echo 'Stop the forensic service before explicit provisioning' >&2; exit 1; }
    umask 077
    mkdir -p -- "$runtime_dir" "$state_dir"
    if [[ ! -x "$runtime_dir/venv/bin/python" ]]; then python3 -m venv --without-pip "$runtime_dir/venv"; fi
    "$runtime_dir/venv/bin/python" -B "$service_dir/provision.py" --runtime-root "$runtime_dir" "${provision_options[@]}"
    ;;
  setup-geometry)
    [[ "$(uname -m)" == aarch64 ]] || { echo 'This provisioner is DGX aarch64 only' >&2; exit 1; }
    service_state="$(systemctl --user is-active "$unit" || true)"
    [[ "$service_state" == inactive || "$service_state" == failed || "$service_state" == unknown ]] || { echo 'Stop the forensic service before explicit provisioning' >&2; exit 1; }
    [[ -r "$runtime_dir/tool-capsule.json" && -x "$runtime_dir/venv/bin/python" ]] || { echo 'Run F1-F3 explicit setup first' >&2; exit 1; }
    umask 077
    "$runtime_dir/venv/bin/python" -B "$service_dir/provision_geometry.py" --runtime-root "$geometry_dir" --existing-capsule "$runtime_dir/tool-capsule.json" "${provision_options[@]}"
    # Activation is an explicit setup action. Retain the accepted F1-F3 capsule.
    if [[ ! -e "$runtime_dir/tool-capsule-f1-f3.json" ]]; then cp -- "$runtime_dir/tool-capsule.json" "$runtime_dir/tool-capsule-f1-f3.json"; fi
    cp -- "$geometry_dir/tool-capsule.json" "$runtime_dir/tool-capsule.receiving"
    mv -- "$runtime_dir/tool-capsule.receiving" "$runtime_dir/tool-capsule.json"
    ;;
  start)
    # FORENSICS_DA3_CAPSULE has no default: empty means the learned-geometry analyzer is not provisioned (explicit opt-in,
    # docs/FORENSICS_RECONSTRUCTION_GPU_JOB.md §8a). scripts/spark/studio-ensure.sh passes it once the capsule exists.
    [[ -r "$capsule_path" && -x "$runtime_dir/venv/bin/python" ]] || { echo 'Run explicit setup first' >&2; exit 1; }
    if systemctl --user is-active --quiet "$unit"; then echo 'Forensic service already active'; exit 0; fi
    systemctl --user reset-failed "$unit" >/dev/null 2>&1 || true
    exec systemd-run --user --unit="$unit" --collect --property=Type=exec --property=TasksMax=32 --property=CPUQuota=100% --property=MemoryMax=2147483648 --property=MemorySwapMax=0 --property=KillMode=control-group --property=TimeoutStopSec=10 --property=UMask=0077 --property=NoNewPrivileges=yes --setenv="FORENSICS_SPATIAL_CAPSULE=$spatial_capsule" --setenv="FORENSICS_RESEARCH_SCENES=${FORENSICS_RESEARCH_SCENES:-}" --setenv="FORENSICS_DA3_CAPSULE=${FORENSICS_DA3_CAPSULE:-}" --working-directory="$checkout_dir" "$runtime_dir/venv/bin/python" -B "$service_dir/server.py" --root "$root_dir" --socket "$socket_path" --capsule "$capsule_path"
    ;;
  stop) exec systemctl --user stop "$unit" ;;
  restart)
    systemctl --user stop "$unit"
    exec "$service_dir/forensics-server.sh" start
    ;;
  status) exec systemctl --user show "$unit" --property=ActiveState,SubState,MainPID,ControlGroup,TasksMax,MemoryMax ;;
  qualify)
    exec systemd-run --user --scope --property=TasksMax=32 --property=MemoryMax=2147483648 --property=MemorySwapMax=0 "$runtime_dir/venv/bin/python" -B "$service_dir/qualification.py"
    ;;
  *) echo 'Usage: forensics-server.sh plan|setup [--offline]|setup-geometry [--offline]|start|stop|restart|status|qualify' >&2; exit 2 ;;
esac
