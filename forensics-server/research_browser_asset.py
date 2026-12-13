"""Deterministic CPU-only, lossless float32 PLY export of the retained LEGO model.

This is a research display derivative, never a new checkpoint or execution
receipt. Use only in a disposable CPU/device-fenced workspace. No CUDA API,
optimizer, fitting, scene transform, coefficient truncation or compression.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

import research_scene as policy

CONVERTER_ID = "forensics-browser-ply/v1"
ASSET_NAME = "lego-30k-f32.ply"
FIELDS = ("x", "y", "z", "nx", "ny", "nz",
          *(f"f_dc_{i}" for i in range(3)),
          *(f"f_rest_{i}" for i in range(45)), "opacity",
          *(f"scale_{i}" for i in range(3)), *(f"rot_{i}" for i in range(4)))


def sha(path):
    result = hashlib.sha256()
    with Path(path).open("rb") as stream:
        while block := stream.read(1024 * 1024):
            result.update(block)
    return result.hexdigest()


def header(count):
    return ("ply\nformat binary_little_endian 1.0\n"
            f"comment {CONVERTER_ID}\n"
            f"comment checkpoint_sha256 {policy.CHECKPOINT_SHA}\n"
            f"element vertex {count}\n" +
            "".join(f"property float {field}\n" for field in FIELDS) +
            "end_header\n").encode("ascii")


def gaussian_rows(splats, np):
    """Graphdeco PLY order; logs/logits and wxyz quaternions stay unchanged."""
    count = int(splats["means"].shape[0])
    rows = np.zeros((count, len(FIELDS)), dtype="<f4")
    arrays = {key: value.detach().numpy() for key, value in splats.items()}
    rows[:, :3] = arrays["means"]
    rows[:, 6:9] = arrays["sh0"][:, 0, :]
    # PLY f_rest is channel-major; gsplat shN is coefficient-major RGB.
    rows[:, 9:54] = arrays["shN"].transpose(0, 2, 1).reshape(count, 45)
    rows[:, 54] = arrays["opacities"]
    rows[:, 55:58] = arrays["scales"]
    rows[:, 58:62] = arrays["quats"]
    return rows


def verify_roundtrip(rows, splats, np):
    reconstructed = {
        "means": rows[:, :3], "sh0": rows[:, 6:9, None].transpose(0, 2, 1),
        "shN": rows[:, 9:54].reshape(len(rows), 3, 15).transpose(0, 2, 1),
        "opacities": rows[:, 54], "scales": rows[:, 55:58], "quats": rows[:, 58:62],
    }
    result = {}
    for key, value in reconstructed.items():
        original = splats[key].detach().numpy()
        # Compare IEEE754 payload bits, including signed zero. No tolerance.
        exact = np.array_equal(np.ascontiguousarray(value).view("<u4"),
                               np.ascontiguousarray(original).view("<u4"))
        if not exact:
            raise ValueError("PLY tensor round-trip is not bit-exact: " + key)
        result[key] = {"shape": list(original.shape), "float32BitExact": True,
                       "sha256": hashlib.sha256(original.tobytes(order="C")).hexdigest()}
    return result


def new_file(path, raw):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        view = memoryview(raw)
        while view:
            view = view[os.write(descriptor, view):]
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def convert(checkpoint, configuration, output):
    import numpy as np
    import torch

    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    output = Path(output).absolute()
    if output.resolve() != output or output.is_relative_to(policy.ARCHIVE):
        raise ValueError("Output must be a real disposable directory outside the immutable archive")
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    if output.stat().st_uid != os.getuid() or output.stat().st_mode & 0o077:
        raise ValueError("Output directory must be privately owned")
    target = output / ASSET_NAME
    if target.exists() or (output / "manifest.json").exists():
        raise ValueError("Derivative exists; do not overwrite or silently regenerate it")
    config_record = policy.file_record(configuration, 65536, policy.CONFIG_SHA)
    config = policy.archive_configuration(config_record)
    checkpoint_record = policy.file_record(checkpoint, 80 * 1024 ** 2,
                                           policy.CHECKPOINT_SHA, policy.CHECKPOINT_BYTES)
    # Existing bounded ZIP inspection and weights_only=True / map_location=cpu.
    splats = policy.load_checkpoint(checkpoint_record, config, torch)
    rows = gaussian_rows(splats, np)
    tensors = verify_roundtrip(rows, splats, np)
    prefix = header(policy.GAUSSIANS)
    new_file(target, prefix + rows.tobytes(order="C"))
    disk = np.memmap(target, dtype="<f4", mode="r", offset=len(prefix),
                     shape=(policy.GAUSSIANS, len(FIELDS)))
    if verify_roundtrip(disk, splats, np) != tensors:
        raise ValueError("Written PLY differs from the validated tensor families")
    del disk
    policy.require(policy.file_record(checkpoint, 80 * 1024 ** 2,
                   policy.CHECKPOINT_SHA, policy.CHECKPOINT_BYTES) == checkpoint_record,
                   "Original checkpoint changed during conversion")
    manifest = {
        "schema": "forensic-browser-research-asset/v1", "sceneId": "lego-30k",
        "format": "graphdeco-ply-f32/v1", "basename": ASSET_NAME,
        "sha256": sha(target), "byteLength": target.stat().st_size,
        "gaussians": policy.GAUSSIANS, "shDegree": 3, "step": 30000,
        "checkpointSha256": policy.CHECKPOINT_SHA, "checkpointByteLength": policy.CHECKPOINT_BYTES,
        "configurationSha256": policy.CONFIG_SHA,
        "converter": {"id": CONVERTER_ID, "sha256": sha(__file__),
                      "checkpointReaderSha256": sha(policy.__file__),
                      "torchVersion": torch.__version__, "numpyVersion": np.__version__},
        "fields": list(FIELDS), "tensorRoundtrip": tensors,
        "coordinateTransform": "identity; source world and supplied cameras unchanged",
        "precision": "All six tensor families retained bit-exact float32; no quantization, compression, filtering or SH truncation in this asset.",
        "browserDisplay": "Spark 2.3.1 ExtSplats uses GPU packing (float16/log-scale, quantized quaternion and shared-exponent SH). Full SH3 is retained, but browser frames are approximate display outputs, not canonical gsplat evidence.",
        "scientificQualification": False, "qualification": "UNQUALIFIED", "uncertainty": "UNKNOWN",
    }
    raw = (json.dumps(manifest, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()
    new_file(output / "manifest.json", raw)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, default=policy.ARCHIVE / "runs/lego-30k/ckpt-030000.pt")
    parser.add_argument("--configuration", type=Path, default=policy.ARCHIVE / "runs/lego-30k/config.json")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    manifest = convert(args.checkpoint, args.configuration, args.output)
    print(json.dumps({"path": str(args.output / ASSET_NAME), "sha256": manifest["sha256"],
                      "byteLength": manifest["byteLength"], "allTensorFamiliesBitExact": True,
                      "manifestSha256": sha(args.output / "manifest.json"), "GPUCalls": 0}))


if __name__ == "__main__":
    main()
