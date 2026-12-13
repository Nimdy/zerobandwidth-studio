#!/usr/bin/env bash
# Explicit acquisition of the existing Spark-only 35B planner, never inference.
# --plan / --verify are non-mutating. --runtime-only omits the 22 GB GGUF.
# No implicit start: the existing planner/guardian owns residency and admission.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
for argument in "$@"; do
  case "$argument" in
    --plan|--verify|--runtime-only) ;;
    *) echo "Expected --plan, --verify and/or --runtime-only; start the planner separately through its existing guardian." >&2; exit 2 ;;
  esac
done
exec "${PYTHON_BIN:-python3}" "$HERE/install-artifacts.py" planner "$@"
