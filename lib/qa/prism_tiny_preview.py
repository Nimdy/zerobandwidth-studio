#!/usr/bin/env python3
"""Pinned CPU-only approximate Prism callback decoder; no network or GPU fallback.

Setup is explicit: --install-local /already-downloaded/taeltx2_3.safetensors
--instrument-dir /outside/git. --check reads immutable facts without importing
Torch or writing. Decode reads one bounded JSON line followed by exact original
hash-bound safetensors bytes on stdin. Only the existing verified live-tap owner
may supply Run/prompt authority; this child never invents or discovers it.
"""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import stat
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent
MAX_INPUT = 16 * 1024 * 1024
MAX_HEADER = 65536
SHAPE = [1, 128, 16, 17, 30]
OUTPUT_SHAPE = [1, 121, 3, 544, 960]
FRAMES = [0, 60, 120]
SHA = re.compile(r"[a-f0-9]{64}\Z")
UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z")


def cpu_priority(requested):
    # The launcher may lack nice(1), and inherited niceness may already differ.
    # Record the observation; this advisory instrument never admits by priority.
    try:
        observed = os.getpriority(os.PRIO_PROCESS, 0)
    except (AttributeError, OSError):
        observed = None
    return {"requestedNiceness": requested, "observedNiceness": observed}


def hash_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def bounded_file(filename, maximum, exact=None):
    before = os.lstat(filename)
    if not stat.S_ISREG(before.st_mode) or before.st_size > maximum or (exact is not None and before.st_size != exact):
        raise ValueError("Instrument file must be a bounded regular file of the pinned size")
    fd = os.open(filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        opened = os.fstat(fd)
        if (before.st_dev, before.st_ino) != (opened.st_dev, opened.st_ino) or not stat.S_ISREG(opened.st_mode):
            raise ValueError("Instrument file identity changed")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(maximum + 1)
        after = os.fstat(fd)
        if len(raw) != before.st_size or (opened.st_size, opened.st_mtime_ns, opened.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
            raise ValueError("Instrument file changed while reading")
        return raw
    finally:
        os.close(fd)


def manifest():
    raw = bounded_file(ROOT / "prism-tiny-decoder.json", 65536)
    value = json.loads(raw)
    for name, pin in value["code"].items():
        code = bounded_file(ROOT / name, pin["bytes"], pin["bytes"])
        if hash_bytes(code) != pin["sha256"]:
            raise ValueError("Pinned decoder code changed: " + name)
    return value, hash_bytes(raw)


def model_path(directory, pin):
    return Path(directory) / "taeltx2_3" / pin["sha256"] / "model.safetensors"


def validate_weights(raw, pin):
    if len(raw) != pin["bytes"] or hash_bytes(raw) != pin["sha256"]:
        raise ValueError("Tiny decoder weights differ from the pinned taeltx2_3 bytes")
    length = int.from_bytes(raw[:8], "little")
    if length != pin["headerBytes"] or hash_bytes(raw[8:8 + length]) != pin["headerSha256"]:
        raise ValueError("Tiny decoder tensor names/shapes differ from the pinned header")
    return tensor_header(raw)


def tensor_header(raw):
    if len(raw) < 10:
        raise ValueError("Truncated safetensors")
    length = int.from_bytes(raw[:8], "little")
    if not 2 <= length <= MAX_HEADER or 8 + length > len(raw):
        raise ValueError("Safetensors header exceeds its bound")
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate safetensors key")
            result[key] = value
        return result
    header = json.loads(raw[8:8 + length], object_pairs_hook=unique)
    if not isinstance(header, dict):
        raise ValueError("Safetensors header is not an object")
    spans = []
    for name, entry in header.items():
        if name == "__metadata__":
            continue
        if not isinstance(entry, dict) or entry.get("dtype") not in ("F32", "F16", "BF16"):
            raise ValueError("Unsupported tensor dtype")
        shape, offsets = entry.get("shape"), entry.get("data_offsets")
        if not isinstance(shape, list) or not 1 <= len(shape) <= 5 or any(type(n) is not int or n <= 0 for n in shape):
            raise ValueError("Invalid tensor shape")
        count = 1
        for n in shape:
            count *= n
        if count > 16777216 or not isinstance(offsets, list) or len(offsets) != 2 or any(type(n) is not int for n in offsets):
            raise ValueError("Tensor allocation exceeds bounds")
        start, end = offsets
        if not 0 <= start < end <= len(raw) - 8 - length or end - start != count * (4 if entry["dtype"] == "F32" else 2):
            raise ValueError("Tensor byte span disagrees with shape")
        spans.append((start, end))
    spans.sort()
    if not spans or spans[0][0] != 0 or spans[-1][1] != len(raw) - 8 - length or any(a[1] != b[0] for a, b in zip(spans, spans[1:])):
        raise ValueError("Tensor byte spans overlap or leave unexplained bytes")
    return header, 8 + length


def request(stream):
    line = stream.readline(4097)
    if len(line) > 4096 or not line.endswith(b"\n"):
        raise ValueError("Request header exceeds bounds")
    item = json.loads(line)
    if not isinstance(item, dict) or type(item.get("version")) is not int or item.get("version") != 1 or item.get("kind") != "verified-prism-stage1-x0":
        raise ValueError("Unknown decoder request")
    if not UUID.fullmatch(str(item.get("runId", ""))) or item.get("promptId") != item["runId"]:
        raise ValueError("Request does not name the same accepted Run and prompt")
    if type(item.get("callbackIndex")) is not int or item["callbackIndex"] not in (1, 2):
        raise ValueError("Only stage1 callbacks 1 and 2 are supported")
    if type(item.get("requestedNiceness")) is not int or item["requestedNiceness"] != 10:
        raise ValueError("Request is missing the adapter's requested CPU priority")
    for key in ("sha256", "packSha256", "indexSha256"):
        if not SHA.fullmatch(str(item.get(key, ""))):
            raise ValueError("Missing verified source hash: " + key)
    raw = stream.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT or hash_bytes(raw) != item["sha256"]:
        raise ValueError("Callback input hash or byte bound failed")
    header, offset = tensor_header(raw)
    meta = header.get("__metadata__", {})
    if not isinstance(meta, dict) or meta.get("schema") != "cockpit-taps/v1" or meta.get("label") != "stage1" or meta.get("stream") != "tap" or meta.get("step") != str(item["callbackIndex"]) or meta.get("pack") != item["packSha256"]:
        raise ValueError("Callback metadata does not match the verified source")
    if len(header) > 9 or header.get("x0/video", {}).get("shape") != SHAPE:
        raise ValueError("Only measured [1,128,16,17,30] callback x0/video is supported")
    return item, raw, header, offset


def decode(directory, source):
    # Verify code, weights and input structure before importing a model runtime.
    pins, manifest_sha = manifest()
    weight_bytes = bounded_file(model_path(directory, pins["weights"]), pins["weights"]["bytes"], pins["weights"]["bytes"])
    weights, weights_offset = validate_weights(weight_bytes, pins["weights"])
    item, raw, header, offset = source
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    os.environ["OMP_NUM_THREADS"] = "2"
    os.environ["MKL_NUM_THREADS"] = "2"
    def deny_network(event, args):
        if event.startswith("socket."):
            raise RuntimeError("Network is unavailable in the CPU decoder")
    sys.addaudithook(deny_network)
    import torch
    from PIL import Image
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    from vendor.taeltx2_3 import TinyLtx23Decoder
    types = {"F32": torch.float32, "F16": torch.float16, "BF16": torch.bfloat16}
    def tensor(data, desc, origin):
        start, end = desc["data_offsets"]
        return torch.frombuffer(bytearray(data[origin + start:origin + end]), dtype=types[desc["dtype"]]).reshape(desc["shape"])
    x = tensor(raw, header["x0/video"], offset).permute(0, 2, 1, 3, 4).to(device="cpu", dtype=torch.float32).contiguous()
    if not torch.isfinite(x).all():
        raise ValueError("Callback contains nonfinite values")
    model = TinyLtx23Decoder().to(device="cpu", dtype=torch.float32).eval()
    state = {name: tensor(weight_bytes, desc, weights_offset) for name, desc in weights.items() if name.startswith("decoder.")}
    model.load_decoder(state)
    frames, count = [], 0
    started = time.monotonic()
    with torch.inference_mode():
        for count, frame in enumerate(model.frames(x), start=1):
            if list(frame.shape) != [1, 3, 544, 960] or count > 121:
                raise ValueError("Decoded geometry exceeded its measured bound")
            if count - 1 not in FRAMES:
                continue
            if not torch.isfinite(frame).all():
                raise ValueError("Decoder produced nonfinite pixels")
            picture = (frame[0].permute(1, 2, 0).numpy() * 255).astype("uint8")
            out = io.BytesIO()
            Image.fromarray(picture).save(out, format="PNG")
            png = out.getvalue()
            if len(png) > 2 * 1024 * 1024:
                raise ValueError("Preview PNG exceeds byte bound")
            frames.append({"frame": count - 1, "sha256": hash_bytes(png), "png": base64.b64encode(png).decode("ascii")})
    if count != 121 or len(frames) != 3:
        raise ValueError("Decoder returned an incomplete causal sequence")
    return {"version": 1, "kind": "tiny-cpu-approximate", "source": item,
            "manifestSha256": manifest_sha, "architecture": "taeltx2_3", "weightsSha256": pins["weights"]["sha256"],
            "runtime": {**cpu_priority(item["requestedNiceness"]), "device": "cpu", "dtype": "float32", "python": platform.python_version(), "torch": str(torch.__version__), "machine": platform.machine(), "intraOpThreads": torch.get_num_threads(), "interOpThreads": torch.get_num_interop_threads(), "cudaVisibleDevices": os.environ["CUDA_VISIBLE_DEVICES"]},
            "latentShape": SHAPE, "decodedShape": OUTPUT_SHAPE, "temporal": "full-causal-sequence-trim-first-7", "seconds": time.monotonic() - started, "frames": frames}


def main():
    parser = argparse.ArgumentParser()
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true")
    action.add_argument("--install-local")
    action.add_argument("--decode", action="store_true")
    parser.add_argument("--instrument-dir", required=True)
    args = parser.parse_args()
    pins, manifest_sha = manifest()
    target = model_path(args.instrument_dir, pins["weights"])
    if args.install_local:
        raw = bounded_file(args.install_local, pins["weights"]["bytes"], pins["weights"]["bytes"])
        validate_weights(raw, pins["weights"])
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=".model-", dir=target.parent)
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(raw)
                out.flush()
                os.fsync(out.fileno())
            try:
                os.link(temporary, target)  # publish atomically, never replace existing bytes
            except FileExistsError:
                validate_weights(bounded_file(target, pins["weights"]["bytes"], pins["weights"]["bytes"]), pins["weights"])
        finally:
            os.unlink(temporary)
    if args.decode:
        result = decode(args.instrument_dir, request(sys.stdin.buffer))
    else:
        validate_weights(bounded_file(target, pins["weights"]["bytes"], pins["weights"]["bytes"]), pins["weights"])
        result = {"version": 1, "status": "available", "manifestSha256": manifest_sha, "weightsSha256": pins["weights"]["sha256"], "architecture": "taeltx2_3"}
    print(json.dumps(result, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"version": 1, "status": "unavailable", "reason": str(error)}), file=sys.stderr)
        raise SystemExit(1)
