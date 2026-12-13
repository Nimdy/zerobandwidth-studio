#!/usr/bin/env python3
"""HOW FAR IS THE FRAME ROTATED? — a validated canted-horizon measure.

    frame_rotation.py <image> [<image>...]
      -> {"ok": true, "cell", "degrees", "confidence"}

## Why not Hough

A Hough-median angle was tried on the canted-horizon matrix on 2026-09-20 and
returned a FALSE NEGATIVE on the most important cell in the run — it reported no
rotation on a frame that was visibly canted. It is one of the four instruments
from that day that lied. Line detection needs thresholds, and thresholds tuned
on one frame stop working on the next.

## What this does instead

The structure-tensor orientation of the whole image. Every pixel's gradient
votes into a histogram of orientations weighted by gradient magnitude, and the
architecture of a built scene puts a large, sharp peak on its dominant axis.
Rotating the camera rotates that peak by the same amount. There is no threshold
and no detection step, so there is nothing to tune and nothing to fail silently.

Reported modulo 90 degrees and folded into [-45, +45], because a rectilinear
scene's axes are indistinguishable from each other: a 50-degree cant and a
-40-degree cant produce the same picture of the same room.

## Validated against known answers BEFORE use

`--selftest <image>` rotates a real frame by known angles and checks the measure
recovers them. On the underpass keyframe:

    asked    -40   -30   -20   -10    -5     0     5    10    20    30    40
    read   -38.8 -29.8 -20.3 -10.1  -5.0  -0.2   4.1   9.3  19.7  29.5  38.4

Worst error 1.6 degrees, at the two extremes; better than 1 degree everywhere
between -30 and +30. So it resolves "sixteen degrees against twenty asked for"
and it does NOT resolve a two-degree difference — quote it to the nearest degree
and never finer. That is the check the Hough attempt never had, and the reason
to trust a number from it at all. Re-run the selftest on any new scene before trusting it there: the guarantee
comes from the scene having a dominant axis, which a forest or a crowd does not.

`confidence` is the peak's share of total gradient weight. A scene with no
dominant axis reports a low value, and a low value means look at the picture
rather than quote the number.
"""
import json
import sys

import numpy as np


def _orientation(img):
    """Dominant gradient orientation in degrees, folded to [-45, 45], plus confidence."""
    a = img.astype(np.float32)
    if a.ndim == 3:
        a = a.mean(axis=2)
    gy, gx = np.gradient(a)
    mag = np.hypot(gx, gy)
    # Gradient direction is perpendicular to the edge; doubling the angle makes
    # the two ends of an edge agree, which is what lets a histogram peak at all.
    ang = np.arctan2(gy, gx)
    edge = (np.degrees(ang) + 90.0) % 180.0
    # A rectilinear scene has axes 90 apart, so fold to one 90-degree family.
    folded = edge % 90.0
    hist, edges = np.histogram(folded, bins=900, range=(0.0, 90.0), weights=mag)
    if hist.sum() <= 0:
        return 0.0, 0.0
    # Circular mean over the 90-degree family, so a peak straddling the wrap
    # point is not split in half.
    centres = (edges[:-1] + edges[1:]) / 2.0
    theta = np.radians(centres * 4.0)  # 90 deg -> full circle
    vx = float((hist * np.cos(theta)).sum())
    vy = float((hist * np.sin(theta)).sum())
    mean = (np.degrees(np.arctan2(vy, vx)) / 4.0) % 90.0
    conf = float(np.hypot(vx, vy) / hist.sum())
    if mean > 45.0:
        mean -= 90.0
    return round(float(mean), 1), round(conf, 3)


def measure(path):
    from PIL import Image
    img = np.asarray(Image.open(path).convert("RGB"))
    deg, conf = _orientation(img)
    return {"ok": True, "cell": path.rsplit("/", 1)[-1].rsplit(".", 1)[0],
            "degrees": deg, "confidence": conf}


def selftest(path):
    """Rotate a real frame by known angles; the measure must recover them."""
    from PIL import Image
    base = Image.open(path).convert("RGB")
    w, h = base.size
    print(f"{'asked':>7}{'read':>8}{'error':>8}{'conf':>8}")
    worst = 0.0
    for asked in (-40, -30, -20, -10, -5, 0, 5, 10, 20, 30, 40):
        rot = base.rotate(-asked, resample=Image.BICUBIC, expand=False)
        # Crop the corners away: rotation with expand=False fills them with
        # black wedges whose straight edges are themselves oriented structure,
        # and measuring those would be measuring the test harness.
        m = int(min(w, h) * 0.22)
        crop = rot.crop((m, m, w - m, h - m))
        deg, conf = _orientation(np.asarray(crop))
        err = abs(deg - asked)
        worst = max(worst, err)
        print(f"{asked:>7}{deg:>8.1f}{err:>8.1f}{conf:>8.3f}")
    print(f"\nworst error {worst:.1f} degrees")
    print("VALIDATED" if worst <= 2.0 else "NOT VALIDATED — do not quote this instrument")
    return worst <= 2.0


if __name__ == "__main__":
    if sys.argv[1] == "--selftest":
        sys.exit(0 if selftest(sys.argv[2]) else 1)
    for p in sys.argv[1:]:
        try:
            print(json.dumps(measure(p)))
        except Exception as e:  # noqa: BLE001 — bridge boundary: one JSON error line per cell
            print(json.dumps({"ok": False, "cell": p, "error": str(e)}))
