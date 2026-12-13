#!/usr/bin/env python3
"""Measure a rendered keyframe for the QA gate: sharpness, contrast, frontal
faces, rendered-text regions, perceptual hash. One JSON object on stdout;
{"ok": false, "error": ...} + exit 1 on failure. OCR runs on CPU on purpose —
the GPU belongs to the render pipeline."""
import json
import sys

try:
    import cv2
    import numpy as np

    src = sys.argv[1]
    img = cv2.imread(src)
    if img is None:
        raise ValueError(f"unreadable image: {src}")
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    contrast = float(gray.std())

    # Frontal faces (Haar) — back-of-head/profile intentionally do NOT count:
    # the lip-sync gate needs a syncable mouth, not just "a person".
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    detections = cascade.detectMultiScale(
        gray, scaleFactor=1.08, minNeighbors=6, minSize=(max(24, h // 16), max(24, h // 16))
    )
    faces = [
        {"x": int(x), "y": int(y), "w": int(fw), "h": int(fh), "heightRatio": round(fh / h, 4)}
        for (x, y, fw, fh) in detections
    ]
    face_ratio = max((f["heightRatio"] for f in faces), default=0.0)

    # Sharpness: Laplacian variance on the LARGEST FACE when one exists —
    # whole-frame variance punishes cinematic bokeh (receipts: a tack-sharp
    # close-up over a blurred balcony measured 15 and false-failed the gate).
    region = gray
    if faces:
        f = max(faces, key=lambda d: d["h"])
        region = gray[f["y"] : f["y"] + f["h"], f["x"] : f["x"] + f["w"]]
    sharpness = float(cv2.Laplacian(region, cv2.CV_64F).var())

    # Perceptual hash (DCT 8x8) for duplicate-composition checks.
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float64)
    dct = cv2.dct(small)[:8, :8].flatten()
    bits = dct > np.median(dct[1:])
    phash = "".join(
        format(int("".join("1" if b else "0" for b in bits[i : i + 4]), 2), "x") for i in range(0, 64, 4)
    )

    # Rendered-text detection (easyocr, CPU). Costs seconds — the gate runs
    # between GPU jobs, so wall-clock here is free.
    import easyocr

    reader = easyocr.Reader(["en"], gpu=False, verbose=False)
    results = reader.readtext(src)
    text_regions = []
    text_area = 0.0
    for box, text, conf in results:
        if conf < 0.5 or not text.strip():
            continue
        xs = [p[0] for p in box]
        ys = [p[1] for p in box]
        area = (max(xs) - min(xs)) * (max(ys) - min(ys)) / (w * h)
        text_regions.append({"text": text, "conf": round(float(conf), 3), "areaRatio": round(float(area), 5)})
        text_area += area

    print(
        json.dumps(
            {
                "ok": True,
                "width": w,
                "height": h,
                "sharpness": round(sharpness, 2),
                "contrast": round(contrast, 2),
                "faces": faces,
                "faceHeightRatio": round(face_ratio, 4),
                "textRegions": text_regions,
                "textAreaRatio": round(float(text_area), 5),
                "phash": phash,
            }
        )
    )
except Exception as e:  # noqa: BLE001 — bridge boundary
    print(json.dumps({"ok": False, "error": str(e)}))
    sys.exit(1)
