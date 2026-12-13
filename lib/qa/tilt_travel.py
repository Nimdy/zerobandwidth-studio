#!/usr/bin/env python3
"""HOW FAR DID THE FRAME TRAVEL? — cumulative vertical/horizontal camera travel.

    tilt_travel.py <clip.mp4> [...]
      -> {"ok": true, "clip", "frames", "verticalPx", "horizontalPx", "perSecondVertical"}

    tilt_travel.py --selftest <clip.mp4>
      -> known-answer check by shifting one real frame a known number of pixels

## Why this exists

§8bp measured two camera sentences that BOTH ended with no face in frame, so
`move_grade.py`'s face-width discriminator (removed with InsightFace, 2026-12-06) — which separated a push-in
from a pull-back — cannot tell them apart at all. Both read "face gone". Yet the
clips are obviously different when opened: one travels all the way to bare
ceiling, the other makes a small tilt that keeps the tunnel in shot.

"How far did the camera travel" is a different quantity from "what happened to
the face", and the open question it serves is whether a destination clause
drives the DISTANCE or merely the direction. That question matters because
magnitude is the one camera property this rig has never controlled by language
(§8r, §8v, §8af, §8an all say so), so a candidate lever must be measured before
it is believed.

## What it measures

The MEDIAN vertical component of dense optical flow between consecutive frames,
summed over the clip. Median rather than mean for the reason `motion_rate.py`
gives: a mean follows whatever moved most, and a subject moving inside a static
frame would masquerade as camera travel. The median tracks what MOST of the
picture did, which for a camera move is the camera.

Sign convention: a camera tilting UP pushes picture content DOWN the frame, so
an upward tilt reports POSITIVE vertical travel. The reported number is the
frame's own travel in pixels at full resolution.

## What it is NOT

It is not an angle. Converting pixels to degrees needs a focal length nobody
here has. It is a COMPARATIVE measure between clips of the same content at the
same resolution, exactly like `motion_rate.py`, and a ratio between two clips is
the only thing worth quoting from it.

It also cannot separate a tilt from a vertical dolly — both move content down
the frame. Where that distinction matters, open the clip.
"""
import json
import sys

import cv2
import numpy as np

MOVED_PX = 0.25
WORK_W = 640


def _flow(prev, cur):
    return cv2.calcOpticalFlowFarneback(
        prev, cur, None,
        pyr_scale=0.5, levels=6, winsize=39,
        iterations=5, poly_n=7, poly_sigma=1.5, flags=0,
    )


def _read(path):
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    frames = []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        frames.append(f)
    cap.release()
    return frames, fps


def measure(path):
    frames, fps = _read(path)
    if len(frames) < 2:
        return {"ok": False, "clip": path.split("/")[-1], "error": "fewer than two frames"}
    scale = WORK_W / frames[0].shape[1]
    grey = [
        cv2.cvtColor(cv2.resize(f, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA),
                     cv2.COLOR_BGR2GRAY)
        for f in frames
    ]
    dy = []
    dx = []
    for a, b in zip(grey, grey[1:]):
        flow = _flow(a, b)
        mag = np.linalg.norm(flow, axis=2)
        moved = mag > MOVED_PX
        if not moved.any():
            dy.append(0.0)
            dx.append(0.0)
            continue
        dy.append(float(np.median(flow[..., 1][moved])))
        dx.append(float(np.median(flow[..., 0][moved])))

    per_second = []
    if fps > 0:
        step = max(int(round(fps)), 1)
        for i in range(0, len(dy), step):
            per_second.append(round(float(np.sum(dy[i:i + step]) / scale), 1))

    return {
        "ok": True,
        "clip": path.split("/")[-1],
        "frames": len(frames),
        "verticalPx": round(float(np.sum(dy) / scale), 1),
        "horizontalPx": round(float(np.sum(dx) / scale), 1),
        "perSecondVertical": per_second,
    }


def selftest(path):
    """Shift one real frame by known offsets and recover them."""
    frames, _ = _read(path)
    if len(frames) < 3:
        print(json.dumps({"ok": False, "error": "need >=3 frames"}))
        return 1
    src = frames[len(frames) // 2]
    scale = WORK_W / src.shape[1]
    base = cv2.cvtColor(cv2.resize(src, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA),
                        cv2.COLOR_BGR2GRAY)
    h, w = base.shape
    rows = []
    worst = 0.0
    for asked_full in (2.0, 5.0, 10.0, -8.0):
        d = asked_full * scale
        M = np.float32([[1, 0, 0], [0, 1, d]])
        shifted = cv2.warpAffine(base, M, (w, h), borderMode=cv2.BORDER_REFLECT)
        flow = _flow(base, shifted)
        mag = np.linalg.norm(flow, axis=2)
        m = max(int(0.12 * h), int(abs(d)) + 4)
        inner = flow[m:h - m, :, 1]
        innermag = mag[m:h - m, :]
        moved = innermag > MOVED_PX
        read_full = float(np.median(inner[moved]) / scale) if moved.any() else 0.0
        err = abs(read_full - asked_full) / abs(asked_full)
        worst = max(worst, err)
        rows.append({"askedPx": asked_full, "readPx": round(read_full, 2), "relErr": round(err, 3)})
    ok = worst <= 0.10
    print(json.dumps({
        "ok": ok, "clip": path.split("/")[-1], "rows": rows,
        "worstRelErr": round(worst, 3),
        "note": ("Known-answer vertical shifts of one real frame. A POSITIVE reading means picture "
                 "content moved DOWN, which is what a camera tilting UP does. Comparative only: "
                 "quote a ratio between two clips of the same content, never an angle."),
    }, indent=1))
    return 0 if ok else 1


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(2)
    if args[0] == "--selftest":
        sys.exit(selftest(args[1]))
    for clip in args:
        print(json.dumps(measure(clip)))
