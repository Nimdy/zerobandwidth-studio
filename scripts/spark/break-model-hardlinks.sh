#!/usr/bin/env bash
# Guardian refuses nlink>1. Spark bootstrap hardlinked models-stage ↔ Comfy models.
# Keep the Comfy copy; replace the stage path with a symlink so nlink becomes 1.
set -euo pipefail
COMFY_MODELS="${COMFY_MODELS_DIR:-${HOME:?}/work/zb-studio/ComfyUI/models}"
STAGE="${ZB_MODELS_STAGE:-${HOME:?}/work/zb-studio/models-stage}"
python3 - "$COMFY_MODELS" "$STAGE" <<'PY'
import os, sys
from pathlib import Path
comfy, stage = Path(sys.argv[1]), Path(sys.argv[2])
if not comfy.is_dir():
    raise SystemExit(f"missing {comfy}")
fixed = 0
for p in comfy.rglob("*"):
    if not p.is_file() or p.is_symlink():
        continue
    st = p.lstat()
    if st.st_nlink < 2:
        continue
    rel = p.relative_to(comfy)
    other = stage / rel
    if not other.exists():
        print(f"SKIP nlink={st.st_nlink} no-stage {rel}")
        continue
    ost = other.lstat()
    if (ost.st_dev, ost.st_ino) != (st.st_dev, st.st_ino):
        print(f"SKIP different-inode {rel}")
        continue
    other.unlink()
    other.parent.mkdir(parents=True, exist_ok=True)
    os.symlink(p, other)
    now = p.stat().st_nlink
    print(f"OK nlink {st.st_nlink}->{now} {rel}")
    if now != 1:
        raise SystemExit(f"still nlink={now} {rel}")
    fixed += 1
print(f"fixed={fixed}")
PY
