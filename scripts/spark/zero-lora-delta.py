#!/usr/bin/env python3
"""A ZERO-DELTA COPY OF A LORA, for T0c (#181 Phase 3): the INT8 requantization floor.

T0c asks whether an adapter that changes NOTHING still moves a take on the
distilled INT8 transformer. ComfyUI v0.34.0 patches an INT8 weight by
dequantizing it, adding strength * (up @ down) and requantizing with a
recalculated scale and stochastic rounding (comfy/ops.py:1433-1435), so a zero
delta at strength 1.0 may not reproduce strength 0 there, while on the BF16
twin (d0) it should, bit for bit. A step-0 checkpoint is exactly a zero delta
(PEFT and ai-toolkit start lora_B at zero), but the G0 smoke runs saved only
their step-30 checkpoints; so this writes a copy of one with every UP tensor
zeroed (lora_B / lora_up in each spelling ComfyUI's LoRAAdapter.load reads)
and every other byte of data identical. up @ down is then zero whatever down
holds: the same delta as step 0.

  python3 scripts/spark/zero-lora-delta.py SOURCE.safetensors DEST.safetensors

Standard library only (no torch, no GPU). Refuses to overwrite DEST, refuses a
file with no up tensor, and refuses a file whose header does not describe its
bytes. The header keeps every tensor, dtype, shape and offset; its metadata
gains cockpit_zero_delta (what was zeroed, and the source's SHA-256), so the
registry's import records where the copy came from. Put DEST under the
trainers directory and register it with POST /api/adapters/import like any
checkpoint.
"""

import hashlib
import json
import os
import struct
import sys

UP_SUFFIXES = (
    ".lora_up.weight",
    "_lora.up.weight",
    ".lora_B.weight",
    ".lora.up.weight",
    ".lora_B",
    ".lora_linear_layer.up.weight",
    ".lora_B.default.weight",
)
DTYPE_BYTES = {
    "BOOL": 1, "U8": 1, "I8": 1, "F8_E4M3": 1, "F8_E5M2": 1,
    "I16": 2, "U16": 2, "F16": 2, "BF16": 2,
    "I32": 4, "U32": 4, "F32": 4,
    "I64": 8, "U64": 8, "F64": 8,
}
MAX_HEADER = 100 * 1024 * 1024


def fail(message):
    sys.stderr.write(f"zero-lora-delta: {message}\n")
    sys.exit(1)


def read_header(handle, size):
    raw = handle.read(8)
    if len(raw) != 8:
        fail("the file is shorter than a safetensors length prefix")
    (length,) = struct.unpack("<Q", raw)
    if length > MAX_HEADER or 8 + length > size:
        fail(f"the header claims {length} bytes, which the file cannot hold")
    header = json.loads(handle.read(length).decode("utf-8"))
    if not isinstance(header, dict):
        fail("the header is not a JSON object")
    return length, header


def check_tiling(header, data_length):
    cursor = 0
    tensors = sorted(
        ((name, entry) for name, entry in header.items() if name != "__metadata__"),
        key=lambda item: tuple(item[1]["data_offsets"]),
    )
    for name, entry in tensors:
        begin, end = entry["data_offsets"]
        width = DTYPE_BYTES.get(entry["dtype"])
        if width is None:
            fail(f"{name} has dtype {entry['dtype']}, which safetensors does not name")
        elements = 1
        for dimension in entry["shape"]:
            elements *= dimension
        if end - begin != elements * width or begin != cursor:
            fail(f"{name}'s byte range does not match its shape or its neighbours")
        cursor = end
    if cursor != data_length:
        fail("the tensors do not cover the data block exactly")


def main(argv):
    if len(argv) != 3:
        sys.stderr.write("usage: zero-lora-delta.py SOURCE.safetensors DEST.safetensors\n")
        return 2
    source, dest = argv[1], argv[2]
    if os.path.exists(dest):
        fail(f"{dest} exists; nothing is overwritten")
    size = os.path.getsize(source)
    digest = hashlib.sha256()
    with open(source, "rb") as handle:
        length, header = read_header(handle, size)
        data_start = 8 + length
        check_tiling(header, size - data_start)
        ups = sorted(name for name in header if name != "__metadata__" and name.endswith(UP_SUFFIXES))
        if not ups:
            fail("no up tensor (lora_B / lora_up) to zero: this is not a LoRA ComfyUI's LoRAAdapter reads")
        handle.seek(0)
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
        handle.seek(data_start)
        data = bytearray(handle.read())
    for name in ups:
        begin, end = header[name]["data_offsets"]
        data[begin:end] = bytes(end - begin)
    metadata = dict(header.get("__metadata__") or {})
    metadata["cockpit_zero_delta"] = json.dumps({
        "zeroed": f"{len(ups)} up tensors (every lora_B / lora_up), so up @ down is zero: a step-0 delta",
        "source_sha256": digest.hexdigest(),
        "source_name": os.path.basename(source),
    }, sort_keys=True)
    header["__metadata__"] = metadata
    encoded = json.dumps(header, separators=(",", ":")).encode("utf-8")
    encoded += b" " * ((8 - len(encoded) % 8) % 8)
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    partial = f"{dest}.partial"
    with open(partial, "xb") as out:
        out.write(struct.pack("<Q", len(encoded)))
        out.write(encoded)
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.rename(partial, dest)
    written = hashlib.sha256()
    with open(dest, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            written.update(block)
    print(json.dumps({"dest": dest, "sha256": written.hexdigest(), "zeroed": len(ups), "source_sha256": digest.hexdigest()}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
