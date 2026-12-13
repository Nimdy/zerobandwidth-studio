#!/usr/bin/env python3
"""Per-take motion telemetry: the measurement toolkit that caught every
lip-sync failure (frozen faces, phantom singing, seam pops, color breathing),
productized. One JSON object on stdout.

Usage: inspect_clip.py <clip.mp4> [chunkSeconds]

STREAMS THE FRAMES (2026-09-26). It used to decode every frame to float32 and
keep them all, plus a float grey copy of each: a 1920x1088 take cost ~33 MB per
frame, measured at 6.24 GB peak RSS for 185 frames and 12.52 GB for 377, and a
20 s take would reach ~16 GB. On the DGX Spark that memory is the render's own
pool, and the batch path runs this script unfenced beside the next load. Every
number below needs only the previous grey frame, the per-frame motion values and
the per-frame channel means, so that is all it keeps now. The arithmetic is the
same operation on the same arrays in the same order, so the JSON is byte-for-byte
what the whole-clip version printed (tests/inspect-clip-streaming.test.mjs holds
that against the old algorithm, and the memory bound beside it).
"""
import json
import sys

try:
    import cv2
    import numpy as np

    src = sys.argv[1]
    chunk_sec = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
    cap = cv2.VideoCapture(src)
    fps = cap.get(cv2.CAP_PROP_FPS) or 16
    n = 0
    h = w = None
    prev_gray = prev_face = None
    motion = []
    face_motion = []
    mean_rows = []
    while True:
        ok, raw = cap.read()
        if not ok:
            break
        f = raw.astype(np.float32)
        if h is None:
            h, w = f.shape[:2]
        gray = cv2.cvtColor(f.astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32)
        face = gray[int(h * 0.30) : int(h * 0.70), int(w * 0.30) : int(w * 0.70)]
        if prev_gray is not None:
            motion.append(float(np.abs(gray - prev_gray).mean()))
            face_motion.append(float(np.abs(face - prev_face).mean()))
        # Color stability input: this frame's mean BGR.
        mean_rows.append([float(f[:, :, c].mean()) for c in range(3)])
        prev_gray, prev_face = gray, face
        n += 1
    if n < 2:
        raise ValueError(f"clip decodes {n} frames")

    step = max(1, int(round(fps * chunk_sec)))
    per_second = [round(float(np.mean(motion[i : i + step])), 2) for i in range(0, len(motion), step)]

    # Color stability: per-second mean BGR, spread across seconds.
    means = np.array(mean_rows)
    buckets = np.array([means[i : i + step].mean(axis=0) for i in range(0, n, step)])
    color_spread = round(float(buckets.std(axis=0).mean()), 2)
    color_jump = round(float(np.abs(np.diff(means, axis=0)).mean(axis=1).max()), 2)

    # Only FULL-length buckets count as a dead second. A short trailing partial
    # bucket (fewer than `step` frame-diffs) is not a real second and was
    # overstating dead-motion duration.
    dead = sum(
        1
        for i in range(0, len(motion), step)
        if len(motion[i : i + step]) == step and float(np.mean(motion[i : i + step])) < 0.5
    )
    top = sorted(range(len(motion)), key=lambda i: -motion[i])[:3]

    print(
        json.dumps(
            {
                "ok": True,
                "frames": n,
                "fps": round(fps, 2),
                "seconds": round(n / fps, 2),
                "width": w,
                "height": h,
                "motionMean": round(float(np.mean(motion)), 2),
                "faceMotionMean": round(float(np.mean(face_motion)), 2),
                "perSecondMotion": per_second,
                "deadSeconds": dead,
                "maxJumps": [{"frame": i + 1, "sec": round((i + 1) / fps, 2), "diff": round(motion[i], 2)} for i in top],
                "colorSpread": color_spread,
                "colorJumpMax": color_jump,
            }
        )
    )
except Exception as e:  # noqa: BLE001 — bridge boundary
    print(json.dumps({"ok": False, "error": str(e)}))
    sys.exit(1)
