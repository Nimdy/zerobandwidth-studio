#!/usr/bin/env bash
# Resolve the first-party studio host. Env pin wins. Do not write files.
# Prints: rtx5090 | dgx-spark | generic-nvidia | unknown
studio_host_id() {
  case "${COCKPIT_HARDWARE_PROFILE:-}" in
    rtx5090|dgx-spark|generic-nvidia)
      printf '%s\n' "$COCKPIT_HARDWARE_PROFILE"
      return 0
      ;;
  esac
  local name=""
  if command -v nvidia-smi >/dev/null 2>&1; then
    name="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -1 || true)"
  fi
  if printf '%s\n' "$name" | grep -qi "GeForce RTX 5090"; then
    printf '%s\n' "rtx5090"
    return 0
  fi
  if printf '%s\n' "$name" | grep -qiE "GB10|DGX Spark"; then
    printf '%s\n' "dgx-spark"
    return 0
  fi
  printf '%s\n' "unknown"
}
