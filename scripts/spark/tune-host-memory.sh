#!/usr/bin/env bash
# Spark STUDIO host memory. Never run this on the 5090.
#
# GB10 has ~122 GiB unified RAM. Ubuntu still ships a 16 GiB /swap.img and
# vm.swappiness=60, so idle Brain/VLM llama gets paged while Comfy generates.
# That fills the swap gauge; it is not the LTX wall-clock (GPU stays ~96%).
# This script only drops swappiness so the kernel stops paging idle GGUFs.
# It does not disable swap, does not change Comfy flags, and does not touch
# 5090 --lowvram / WSL swap=32G.
set -euo pipefail

gpu_name="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -1 || true)"
if ! grep -qiE 'GB10|DGX Spark' <<<"$gpu_name"; then
  echo "ERROR: tune-host-memory.sh is Spark-only (gpu='$gpu_name')" >&2
  exit 1
fi

want="${ZB_SPARK_SWAPPINESS:-1}"
current="$(cat /proc/sys/vm/swappiness)"
echo "vm.swappiness current=${current} want=${want}"
echo "swap:"
swapon --show || true
awk '/^MemAvailable:|^SwapTotal:|^SwapFree:/ {print}' /proc/meminfo

if [ "$current" = "$want" ]; then
  echo "swappiness already ${want}"
  exit 0
fi

if [ -w /proc/sys/vm/swappiness ]; then
  printf '%s\n' "$want" > /proc/sys/vm/swappiness
  echo "wrote /proc/sys/vm/swappiness=${want}"
  exit 0
fi

if sudo -n sysctl -w "vm.swappiness=${want}" >/dev/null 2>&1; then
  echo "sysctl vm.swappiness=${want}"
  exit 0
fi

# The hint is for anyone on a DGX Spark (installation lifecycle review, 2026-12-12). It used to end with an optional
# sudoers line "next to the existing qwen38-sglang NOPASSWD line", a private unit a fresh DGX does not have; and the
# sysctl.d file below already makes the setting survive reboots, so no sudoers rule is needed (a wildcard sysctl rule
# would also let that account set any other kernel parameter as root).
cat >&2 <<EOF
swappiness stays ${current}: this account cannot write it.
Once, as root (DGX Spark only); the second line keeps it after a reboot:

  sudo sysctl -w vm.swappiness=${want}
  echo 'vm.swappiness=${want}' | sudo tee /etc/sysctl.d/99-zb-spark-studio.conf
EOF
exit 0
