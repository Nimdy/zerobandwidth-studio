# F5 Reference Reconstruction (Lane B)

Isolated R&D reconstruction pipeline. **No forensic qualification authority. No production authority.**

Sealed Lane A trees (`oracle_*`, D1–D3, freeze.json, historical capsules) are never imported by this package.

## Run on DGX Spark

Use the rebuilt spatial environment (gsplat 1.6.0 @512d366 with an ahead-of-time sm_121 extension, torch
2.11.0+cu130), rebuilt 2026-12-10 by `provision_spatial.py`; its `BUILD.md` records the build. The candidate5 venv this
page used to name was removed. `ROOT` is a work root you create: the 2026-10-04 archive is no longer on the Spark.

```bash
export PYTHON=/home/user/.local/share/zerobandwidth/forensics-spatial-v1/work/env/bin/python
export ROOT=/home/user/.local/share/zerobandwidth/forensics-f5-reference-reconstruction-20261004
cd "$ROOT/code/forensics-server"
$PYTHON -m reference_reconstruction sanity-lego --lego-root "$ROOT/public/nerf_synthetic/lego" --out "$ROOT/runs/sanity-lego"
$PYTHON -m reference_reconstruction train-lego --lego-root "$ROOT/public/nerf_synthetic/lego" --out "$ROOT/runs/lego-30k" --steps 30000
$PYTHON -m reference_reconstruction train-d2 --d2-cameras "$ROOT/d2/cameras.json" --out "$ROOT/runs/d2-30k" --steps 30000
$PYTHON -m reference_reconstruction train-d2 --d2-cameras "$ROOT/d2/cameras.json" --d2-scene "$ROOT/d2/scene-definition.json" --init privileged-surfaces --out "$ROOT/runs/d2-privileged-30k" --steps 30000
```

Do not commit the public dataset into git.
