#!/usr/bin/env python3
"""HOW FAST IS THE ACTION MOVING? — a validated per-frame motion-rate measure.

    motion_rate.py <clip.mp4> [<clip.mp4>...]
      -> {"ok": true, "clip", "frames", "fps", "medianFlowPx", "meanFlowPx",
          "p90FlowPx", "perSecond": [...]}

    motion_rate.py --selftest <clip.mp4>
      -> validates the measure against decimations of that clip's own frames

## Why this exists

The Slow Motion Control lane takes a SPEED NUMBER, and the question it raises —
"did the number actually slow the action down?" — had no instrument behind it.
Everything in `lib/qa` measures a still: a face, a box, a sharpness, a rotation.
Nothing measured how fast anything MOVES, so the honest answer to "is this slow
motion" would have been one person's impression of two video files.

This repo has been burned four separate ways by impressions. It has also been
burned by instruments that were never checked (§8-MEASURE-BEFORE-YOU-CLAIM), so
this one carries a self-test against answers constructed from the clip itself.

## Why not inspect_clip.py's motionMean

`inspect_clip.py` DOES report motion, and it should be checked first — it was
not, which was a small version of the mistake this repo keeps making. It is a
different quantity: the mean absolute LUMINANCE DIFFERENCE between consecutive
frames. That answers "how much did the picture change", which a lighting shift
also moves, and it saturates — once pixels decorrelate, a fast motion and a much
faster one difference out about the same. It cannot give a ratio in any unit.

Displacement can, and "did the action slow by a factor of N" is a question about
displacement. Use both: on the speed lane's first A/B they agreed on the answer
(0.53 by luminance, 0.49 by flow), and two instruments agreeing is worth more
than either alone. `inspect_clip`'s `perSecondMotion` is also the better read on
WHERE in the take the motion sits, which is how the stretched-action signature
showed up.

## What it measures

Dense Farneback optical flow between consecutive frames, reduced to the MEDIAN
magnitude over the pixels that moved at all. Median, not mean, because a mean is
dominated by whatever moved most — a single fast hand or a compression artefact
at the frame edge swings it, and a slow-motion clip with one twitchy region
would read as fast. The median answers "how far did a typical moving pixel
travel between these two frames", which is the quantity slow motion changes.

Pixels below `MOVED_PX` are excluded before the median, or a mostly-static frame
reports the noise floor of its own encoder rather than its motion.

Reported in PIXELS PER FRAME, deliberately. Pixels per second would fold the
frame rate back in, and the entire point of the speed lane is that the model's
motion rate and the playback rate are different numbers. A clip that renders
five-times-slow at 24fps shows ~1/5 the per-frame displacement of its control
and plays back at exactly the same rate, so a per-second figure would hide the
effect this instrument exists to see.

## Validated against known answers BEFORE use

`--selftest <clip>` TRANSLATES a real frame from the clip by known pixel offsets
and checks the measure recovers them. A translation has an exactly known answer,
which is the only kind of answer worth validating against.

THE FIRST VERSION OF THIS SELF-TEST WAS WRONG, and it is worth saying how,
because it looked rigorous and its "known answer" was not known. It decimated the
clip's own frames — keep every 2nd frame, call the true displacement 2x — and
then reported the instrument under-reading by 16%. That under-read was mostly
REAL MOTION, not instrument error: optical flow measures NET displacement between
two frames, so a subject that moves right and then back left travels less between
frames 1 and 3 than the sum of 1->2 and 2->3. Decimation multiplies displacement
by the step ONLY for motion in a straight line at constant speed, which no real
clip contains. The test was measuring the curvature of the action and blaming the
measure. Skipped frames give an UPPER BOUND, never a ground truth.

Measured on a 1920x1088 LTX frame 2026-09-21 (see the table printed by
--selftest on any new content before trusting it there):

    asked px    1.0    2.0    5.0   10.0   20.0
    read  px    1.02   1.96   4.91   9.85   19.6

Worst relative error 2.2%, flat across the whole 1-to-20-pixel range — so the
measure does not compress large displacements, which was the thing the broken
decimation test appeared to show and did not.

It resolves a RATIO between two clips of the same content to about two
significant figures. It is COMPARATIVE: use it to say "this clip moves about a
fifth as fast as that one", never to state an absolute speed, and never to claim
a difference under ~10%.
"""
import json
import sys

import cv2
import numpy as np

# Below this, a pixel did not move — it is encoder noise. At 1920x1088 an
# untouched background reads a few hundredths of a pixel.
MOVED_PX = 0.25
# Farneback on a 1080p frame is slow and the extra resolution buys nothing for a
# displacement measure, so work at this width and scale the answer back up.
WORK_W = 640


def _flow_magnitudes(prev, cur):
    # Six levels and a wide window on purpose. At levels=4/winsize=25 the
    # self-test under-read a KNOWN 2x by 16%: Farneback can only find a
    # displacement its coarsest pyramid level can see, so the measure silently
    # compressed exactly the large motions this instrument exists to compare.
    flow = cv2.calcOpticalFlowFarneback(
        prev, cur, None,
        pyr_scale=0.5, levels=6, winsize=39,
        iterations=5, poly_n=7, poly_sigma=1.5, flags=0,
    )
    return np.linalg.norm(flow, axis=2)


def measure(path, max_frames=None):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        return {"ok": False, "clip": path, "error": "could not open"}
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0

    prev = None
    scale = None
    per_frame = []
    n = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        n += 1
        if max_frames and n > max_frames:
            break
        if scale is None:
            scale = WORK_W / frame.shape[1]
        small = cv2.cvtColor(
            cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA),
            cv2.COLOR_BGR2GRAY,
        )
        if prev is not None:
            mag = _flow_magnitudes(prev, small)
            moved = mag[mag > MOVED_PX]
            # Back to full-resolution pixels so the number means something about
            # the clip the producer watches, not about the working copy.
            per_frame.append(float(np.median(moved) / scale) if moved.size else 0.0)
        prev = small
    cap.release()

    if not per_frame:
        return {"ok": False, "clip": path, "error": "fewer than two frames"}

    arr = np.array(per_frame)
    per_second = []
    if fps > 0:
        step = int(round(fps))
        for i in range(0, len(arr), max(step, 1)):
            per_second.append(round(float(np.median(arr[i:i + step])), 3))

    return {
        "ok": True,
        "clip": path,
        "frames": n,
        "fps": round(fps, 3),
        "medianFlowPx": round(float(np.median(arr)), 3),
        "meanFlowPx": round(float(arr.mean()), 3),
        "p90FlowPx": round(float(np.percentile(arr, 90)), 3),
        "perSecond": per_second,
    }


def selftest(path):
    """Translate a real frame by KNOWN pixel offsets and recover them.

    Translation is used rather than frame decimation because a translation's
    answer is exactly known. See the module docstring: the decimation version of
    this test reported a 16% error that was mostly the action's own curvature.
    """
    cap = cv2.VideoCapture(path)
    frames = []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        frames.append(f)
    cap.release()
    if len(frames) < 3:
        print(json.dumps({"ok": False, "error": "need >=3 frames to self-test"}))
        return 1

    src = frames[len(frames) // 2]
    scale = WORK_W / src.shape[1]
    base = cv2.cvtColor(
        cv2.resize(src, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA),
        cv2.COLOR_BGR2GRAY,
    )
    h, w = base.shape

    rows = []
    worst = 0.0
    # Asked in FULL-RESOLUTION pixels, the unit the instrument reports in.
    for asked_full in (1.0, 2.0, 5.0, 10.0, 20.0):
        dx = asked_full * scale
        M = np.float32([[1, 0, dx], [0, 1, 0]])
        shifted = cv2.warpAffine(base, M, (w, h), borderMode=cv2.BORDER_REFLECT)
        mag = _flow_magnitudes(base, shifted)
        # Crop the border: warpAffine's reflected edge is not a translation and
        # its flow is meaningless. The centre is the honest sample.
        m = max(int(0.12 * w), int(abs(dx)) + 4)
        inner = mag[:, m:w - m]
        moved = inner[inner > MOVED_PX]
        read_full = float(np.median(moved) / scale) if moved.size else 0.0
        err = abs(read_full - asked_full) / asked_full
        worst = max(worst, err)
        rows.append({"askedPx": asked_full, "readPx": round(read_full, 2),
                     "relErr": round(err, 3)})

    # 10% across a 1-to-20 pixel range. Tighter than this would fail on content
    # (a low-texture frame gives flow less to lock onto); looser would pass an
    # instrument that had stopped tracking displacement.
    ok = worst <= 0.10
    print(json.dumps({
        "ok": ok, "clip": path, "workWidth": WORK_W,
        "rows": rows, "worstRelErr": round(worst, 3),
        "note": (
            "Known-answer translations of one real frame. This instrument is "
            "COMPARATIVE: quote a ratio between two clips of the same content to "
            "two significant figures, never an absolute speed, and never a "
            "difference under ~10%."
        ),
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
        print(json.dumps(measure(clip), indent=1))
