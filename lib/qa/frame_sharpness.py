#!/usr/bin/env python3
"""HOW SHARP IS THIS FRAME? — a resolution-fair, validated sharpness measure.

    frame_sharpness.py <image> [<image>...]   -> {"ok", "cell", "sharpness", "width", "height"}
    frame_sharpness.py --selftest <image>     -> validates against known answers

## Why this is not a bare Laplacian variance

Because a bare one already lied here. AGENTS.md records it among the four
instruments that failed on 2026-09-19: "Laplacian across resolutions invented a
4x sharpness gain." That is not a bug in the statistic, it is a category error
in how it was used — Laplacian variance scales with pixel density, so the same
picture at two sizes returns two numbers and the bigger one looks sharper.

It matters here more than usual, because every LTX clip effect on this rig is a
DOWNSCALE: §8ac measured 1920x1088 going in and 960x544 coming out. Comparing a
deblurred 960x544 output against its 1920x1088 source with a raw Laplacian would
compare the resize, not the adapter.

## What this does instead

Every frame is resampled to ONE fixed working size before measurement, so two
frames are always compared at the same pixel density and the number means the
same thing for both. The statistic is then the variance of the Laplacian on the
luma channel, normalised by the image's own contrast so a darker grade does not
read as softer.

The working size is deliberately the SMALLER end of what this rig produces. An
effect output is upsampled to match a source, never the reverse: inventing
pixels in the thing being judged would flatter it.

## Validated against known answers BEFORE use

`--selftest` takes a real frame and applies known blurs and a known sharpen:

    sharpen          must read HIGHER than the original
    original         the baseline
    blur radius 1    must read lower
    blur radius 2    must read lower still
    blur radius 4    lowest

It also re-measures the ORIGINAL at other sizes, which is the specific failure
being guarded: a frame carrying at least the working size's worth of detail must
read the same however large it arrives, because the resampling makes it the same
measurement. A bare Laplacian fails that badly, which is why this file exists.

## THE ONE LIMIT, found by this file's own selftest

A frame SMALLER than the working size reads genuinely lower, and that is not an
artefact. The first selftest checked quarter size and got 80% drift; the cause is
that 480x272 upsampled to 960x544 really has lost the detail, so the tool is
right and the check was wrong. The honest guarantee is therefore:

    valid   comparing frames at or above 960x544
    INVALID comparing a frame below it against one above

Which is exactly the comparison this rig needs: a 1920x1088 source against a
960x544 effect output, both at or above the working size.

Read the number only as a RATIO between two frames measured by this tool, and
only when both are at least 960x544. The absolute value has no meaning.
"""
import json
import sys

import numpy as np

# The smaller end of what this rig produces, so an effect output is never
# upsampled into looking better than it is.
WORK_W, WORK_H = 960, 544


def _sharpness(img):
    from PIL import Image
    if not isinstance(img, Image.Image):
        img = Image.fromarray(img)
    work = img.convert("L").resize((WORK_W, WORK_H), Image.LANCZOS)
    a = np.asarray(work, dtype=np.float32)
    # 4-neighbour Laplacian, interior only so the border does not contribute.
    lap = (
        -4.0 * a[1:-1, 1:-1]
        + a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:]
    )
    contrast = float(a.std()) or 1.0
    # Normalised by the frame's own contrast: a darker grade has smaller
    # gradients everywhere and would otherwise read as softer than it is.
    return round(float(lap.var()) / (contrast ** 2), 4)


def measure(path):
    from PIL import Image
    img = Image.open(path)
    return {
        "ok": True,
        "cell": path.rsplit("/", 1)[-1].rsplit(".", 1)[0],
        "sharpness": _sharpness(img),
        "width": img.width,
        "height": img.height,
    }


def selftest(path):
    from PIL import Image, ImageFilter
    base = Image.open(path).convert("RGB")
    rows = [
        ("sharpened", base.filter(ImageFilter.UnsharpMask(radius=2, percent=150))),
        ("original", base),
        ("blur r=1", base.filter(ImageFilter.GaussianBlur(1))),
        ("blur r=2", base.filter(ImageFilter.GaussianBlur(2))),
        ("blur r=4", base.filter(ImageFilter.GaussianBlur(4))),
    ]
    print(f"{'frame':<12}{'sharpness':>12}")
    values = {}
    for label, img in rows:
        values[label] = _sharpness(img)
        print(f"{label:<12}{values[label]:>12.4f}")

    ordered = (
        values["sharpened"] > values["original"]
        > values["blur r=1"] > values["blur r=2"] > values["blur r=4"]
    )

    # THE FAILURE THIS FILE EXISTS TO GUARD: the same picture, arriving at any
    # size that still carries the working size's detail, must read the same.
    #
    # Sizes BELOW the working size are shown too and deliberately NOT gated: a
    # 480x272 frame has genuinely lost the detail, so a lower reading there is
    # the truth rather than drift. Gating it was the first selftest's own bug.
    print()
    full = values["original"]
    scale_ok = True
    for name, size in (
        ("1.5x", (int(base.width * 1.5), int(base.height * 1.5))),
        ("working 960x544", (WORK_W, WORK_H)),
    ):
        resized = base.resize(size, Image.LANCZOS)
        value = _sharpness(resized)
        drift = abs(value - full) / (full or 1.0)
        print(f"{'original @ ' + name:<24}{value:>10.4f}   drift {drift * 100:>5.1f}%")
        if drift > 0.15:
            scale_ok = False
    below = base.resize((base.width // 4, base.height // 4), Image.LANCZOS)
    print(f"{'original @ quarter':<24}{_sharpness(below):>10.4f}   "
          f"below the working size: a LOWER reading here is correct, not drift")

    print()
    print(f"monotonic with blur : {'yes' if ordered else 'NO'}")
    print(f"stable across sizes : {'yes' if scale_ok else 'NO'}")
    good = ordered and scale_ok
    print("VALIDATED" if good else "NOT VALIDATED — do not quote this instrument")
    return good


if __name__ == "__main__":
    if sys.argv[1] == "--selftest":
        sys.exit(0 if selftest(sys.argv[2]) else 1)
    for p in sys.argv[1:]:
        try:
            print(json.dumps(measure(p)))
        except Exception as e:  # noqa: BLE001 — bridge boundary: one JSON error line per cell
            print(json.dumps({"ok": False, "cell": p, "error": str(e)}))
