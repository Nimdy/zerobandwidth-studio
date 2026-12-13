#!/usr/bin/env python3
"""Trainer-view still audit (#185), JSON request file -> one JSON response.

CPU only. No downloads, captions, angle classification or training threshold.
Source bytes are hashed before decoding; the published PNG is exactly what the trainer sees.

Until 2026-12-06 each trainer view was also measured for faces (InsightFace buffalo_l detection and head pose,
through lib/server/face_instrument.py). InsightFace was removed from the Studio that day (MEASURED_REFERENCE §8dz),
so every report is now transform-only: the instrument record says "not-requested" with the reason, and reports made
before then are still read. --transform-only is kept for callers that pass it and changes nothing.
"""
import argparse
import contextlib
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys

# Set before any optional scientific import, also when invoked outside the TS wrapper.
os.environ["CUDA_VISIBLE_DEVICES"] = ""
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

TRANSFORM = {
    "id": "aitk-ecee894-bucket-v1",
    "trainerCommit": "ecee894ed2b1f3716d9d7326693061ec1a3105bb",
    "bucketScriptSha256": "0c690491050606fd0c3692f8b1bdb3cf20aba2f53de747358afdb656c185372f",
    "resolution": 723,
    "divisibility": 32,
}
# The instrument record keeps its historical name so every report, old and new, parses the same way; since
# 2026-12-06 it is always "not-requested" and names why.
FACES_NOT_MEASURED = ("Faces are not measured: the face instrument (InsightFace) was removed from the Studio on "
                      "2026-12-06.")

KINDS = ("take-frame", "take-still", "take-clip", "character-view")
ROLES = ("train", "held-out", "dropped")
UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
SHA = re.compile(r"^[a-f0-9]{64}$")


def file_sha(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def bucket_for_image(width, height, resolution=723, divisibility=32):
    """Exact get_bucket_for_image_size arithmetic from the pinned toolkit/buckets.py.

    The four-candidate order and min's first-wins tie behavior are significant.
    """
    total_pixels = width * height
    max_pixels = resolution * resolution
    target_pixels = min(total_pixels, max_pixels)
    scaler = (target_pixels / total_pixels) ** 0.5
    w_raw = (width * scaler) / divisibility
    h_raw = (height * scaler) / divisibility
    candidates = [
        (math.floor(w_raw) * divisibility, math.floor(h_raw) * divisibility),
        (math.floor(w_raw) * divisibility, math.ceil(h_raw) * divisibility),
        (math.ceil(w_raw) * divisibility, math.floor(h_raw) * divisibility),
        (math.ceil(w_raw) * divisibility, math.ceil(h_raw) * divisibility),
    ]
    capped = [(w, h) for w, h in candidates if w > 0 and h > 0 and w * h <= max_pixels]
    if not capped:
        capped = [(max(divisibility, math.floor(w_raw) * divisibility),
                   max(divisibility, math.floor(h_raw) * divisibility))]
    return min(capped, key=lambda wh: abs(wh[0] * wh[1] - target_pixels))


def trainer_geometry(width, height):
    """BucketsMixin.setup_buckets, scale=1, square/random crop off, divisor 32."""
    bw, bh = bucket_for_image(width, height)
    scale = max(bw / width, bh / height)
    resized = (math.ceil(width * scale), math.ceil(height * scale))
    crop = (int((resized[0] - bw) / 2), int((resized[1] - bh) / 2))
    return (bw, bh), resized, crop


def validate_request(value):
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Request version must be 1.")
    if value.get("resolution") != 723 or value.get("divisibility") != 32:
        raise ValueError("Only the pinned 723/32 trainer transform is supported.")
    output = value.get("outputDir")
    if not isinstance(output, str) or not os.path.isabs(output):
        raise ValueError("outputDir must be absolute.")
    model_dir = value.get("modelDir")
    if model_dir is not None and (not isinstance(model_dir, str) or not os.path.isabs(model_dir)):
        raise ValueError("modelDir must be absolute.")
    items = value.get("items")
    if not isinstance(items, list):
        raise ValueError("items must be a list.")
    ids, positions = set(), set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Each item must be an object.")
        if not isinstance(item.get("itemId"), str) or not UUID.fullmatch(item["itemId"]):
            raise ValueError("Each item needs its ID.")
        if type(item.get("position")) is not int or item["position"] < 1:
            raise ValueError("Each item needs its positive position.")
        if item["itemId"] in ids or item["position"] in positions:
            raise ValueError("Duplicate item ID or position.")
        ids.add(item["itemId"])
        positions.add(item["position"])
        if item.get("kind") not in KINDS or item.get("role") not in ROLES:
            raise ValueError("Unknown item kind or role.")
        if not isinstance(item.get("bytesSha256"), str) or not SHA.fullmatch(item["bytesSha256"]):
            raise ValueError("Each item needs its source SHA-256.")
        if not isinstance(item.get("path"), str) or not os.path.isabs(item["path"]):
            raise ValueError("Each source path must be absolute.")
    return value


def run_batch(request, transform_only=True):
    """Every still becomes its exact trainer view; nothing measures faces (`transform_only` is kept and ignored)."""
    request = validate_request(request)
    from PIL import Image, ImageOps, __version__ as pillow_version
    output_dir = Path(request["outputDir"])
    output_dir.mkdir(parents=True, exist_ok=True)
    instrument = {"status": "not-requested", "name": "buffalo_l", "models": {}, "reason": FACES_NOT_MEASURED}
    results = []
    for item in request["items"]:
        result = {key: item[key] for key in ("itemId", "position", "kind", "role", "bytesSha256")}
        result.update(status="unreadable", sourceSize=None, bucket=None, resize=None,
                      crop=None, artifact=None, faces=[], reason=None)
        results.append(result)
        try:
            if item["kind"] == "take-clip":
                actual = file_sha(item["path"])
                source_bytes = None
            else:
                source_bytes = Path(item["path"]).read_bytes()
                actual = hashlib.sha256(source_bytes).hexdigest()
        except OSError:
            result.update(status="source-conflict", reason="The bound source bytes are unavailable.")
            continue
        if actual != item["bytesSha256"]:
            result.update(status="source-conflict", reason="The source no longer has the bound SHA-256.")
            continue
        if item["kind"] == "take-clip":
            result.update(status="unsupported-kind", reason="Clip sampling is not measured by this still-image audit.")
            continue
        try:
            with Image.open(io.BytesIO(source_bytes)) as original:
                image = ImageOps.exif_transpose(original).convert("RGB")
            source_size = image.size
            bucket, resize, crop = trainer_geometry(*source_size)
            transformed = image.resize(resize, Image.Resampling.BICUBIC).crop(
                (crop[0], crop[1], crop[0] + bucket[0], crop[1] + bucket[1]))
            file_name = str(item["position"]).zfill(4) + "-" + actual[:12] + ".png"
            target = output_dir / file_name
            temporary = output_dir / (file_name + ".partial")
            if target.exists():
                raise FileExistsError("Audit staging directory is not fresh")
            try:
                with temporary.open("xb") as handle:
                    transformed.save(handle, format="PNG")
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
            artifact = {"file": file_name, "sha256": file_sha(target),
                        "rgbSha256": hashlib.sha256(transformed.tobytes()).hexdigest(),
                        "bytes": target.stat().st_size, "width": bucket[0], "height": bucket[1]}
        except Exception as error:
            result.update(status="unreadable", reason="Trainer view could not be made (" + type(error).__name__ + ").")
            continue
        result.update(sourceSize=list(source_size), bucket=list(bucket),
                      resize=list(resize), crop=list(crop), artifact=artifact,
                      status="transformed", reason="Faces were not measured.")
    return {
        "version": 1,
        "status": "partial" if any(item["status"] not in ("measured", "no-face", "transformed") for item in results) else "complete",
        "transform": dict(TRANSFORM, pillowVersion=pillow_version),
        "instrument": instrument,
        "items": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", help="Server-created JSON request file")
    parser.add_argument("--transform-only", action="store_true")
    args = parser.parse_args()
    try:
        with open(args.request, encoding="utf-8") as handle:
            request = json.load(handle)
        # Some installed model libraries print setup chatter; JSON remains the sole stdout payload.
        with contextlib.redirect_stdout(sys.stderr):
            report = run_batch(request, args.transform_only)
        print(json.dumps(report, allow_nan=False, separators=(",", ":")))
        return 0
    except Exception as error:
        print("Training set audit failed (" + type(error).__name__ + ").", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
