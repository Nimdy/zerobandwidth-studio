"""The Counterfactual Prism's derivation, written independently in numpy.

lib/lab/viz/prism-derive.ts is what the cockpit serves. This is a second,
separate implementation of the same quantities (float64 throughout), used to
check it: tests/lab-prism-derive.test.mjs holds the TypeScript equal to this on
a committed fixture this script writes, and on a real Prism take it prints the
table the TypeScript's own reproduction (scripts/lab-prism-derive-known-answer.mjs)
must match.

Per step k of a stage and one arm, from `arm-real/eval-k` and `arm-<arm>/eval-k`
(`pred/video` [1, 128, T, H, W], `pred/audio`):

  relL2           ||arm - real|| / ||real||
  perLatentFrame  the same per latent frame
  audioRel        ||arm - real|| / ||real|| over pred/audio
  map             per token ||arm - real|| over channels / median_tokens ||real|| over channels
                  (scale, max, median, p995 by numpy's linear quantile, top10EnergyShare)
  channelConstant ||per-channel mean delta, broadcast|| / ||delta|| (normShare) and its square
  direction       cos(arm - real, real_k - real_{k-1}) and cos(arm - real, real_{k+1} - real_k)
  ruler           ||real_k - real_{k-1}|| / ||real_{k-1}|| and ||real_{k+1} - real_k|| / ||real_k||
  depiction       ComfyUI's OWN Latent2RGBPreviewer with ComfyUI's LTXAV latent format,
                  per latent frame (the previewer draws one frame; it is called once per frame)

Usage (ComfyUI's venv; CUDA hidden, CPU only):

  $COMFY_DIR/venv/bin/python scripts/lab-prism-derive-reference.py --selftest
  $COMFY_DIR/venv/bin/python scripts/lab-prism-derive-reference.py --fixture OUT_DIR
  $COMFY_DIR/venv/bin/python scripts/lab-prism-derive-reference.py --run TAP_SESSION_DIR [--arm deaf]
  $COMFY_DIR/venv/bin/python scripts/lab-prism-derive-reference.py --factors

`--run` reads a session folder as cockpit-taps writes it
(<session>/<stage>/arm-<arm>/eval-NNN.safetensors) and prints one JSON object.
It never writes into it.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

os.environ.setdefault("CUDA_VISIBLE_DEVICES", "")
sys.dont_write_bytecode = True

import numpy as np  # noqa: E402

FIXTURE_SCHEMA = "lab-prism-derive-fixture/v1"


def _comfy():
    """ComfyUI's own LTXAV latent format and previewer, from COMFY_DIR (default ~/ComfyUI)."""
    comfy_dir = os.environ.get("COMFY_DIR") or os.path.join(os.path.expanduser("~"), "ComfyUI")
    if not os.path.isfile(os.path.join(comfy_dir, "comfy", "latent_formats.py")):
        raise SystemExit(f"needs a ComfyUI checkout at {comfy_dir} (set COMFY_DIR)")
    if comfy_dir not in sys.path:
        sys.path.insert(0, comfy_dir)
    import torch

    torch.set_num_threads(2)
    import comfy.cli_args

    comfy.cli_args.args.cpu = True
    import comfy.latent_formats
    import latent_preview

    version = "unknown"
    try:
        from comfyui_version import __version__ as version  # type: ignore
    except Exception:  # pragma: no cover
        pass
    with open(os.path.join(comfy_dir, "comfy", "latent_formats.py"), "rb") as handle:
        formats_sha = hashlib.sha256(handle.read()).hexdigest()
    fmt = comfy.latent_formats.LTXAV()
    previewer = latent_preview.Latent2RGBPreviewer(fmt.latent_rgb_factors, fmt.latent_rgb_factors_bias)
    return torch, fmt, previewer, {"version": version, "latentFormatsSha256": formats_sha, "format": "comfy.latent_formats.LTXAV"}


def depict(torch, previewer, video: np.ndarray) -> list[int]:
    """video [C, T, H, W] float32 -> T*H*W*3 bytes, frame by frame through ComfyUI's previewer."""
    frames = []
    for t in range(video.shape[1]):
        x0 = torch.from_numpy(np.ascontiguousarray(video[None, :, t : t + 1]))
        image = previewer.decode_latent_to_preview(x0)
        frames.append(np.asarray(image, dtype=np.uint8))
    return np.stack(frames).reshape(-1).tolist()


def _norm(x: np.ndarray) -> float:
    return float(np.sqrt(np.sum(np.square(x, dtype=np.float64))))


def rel(base: np.ndarray, other: np.ndarray):
    b = _norm(base)
    return None if b == 0 else _norm(other.astype(np.float64) - base.astype(np.float64)) / b


def cos(a: np.ndarray, b: np.ndarray):
    na, nb = _norm(a), _norm(b)
    return None if na == 0 or nb == 0 else float(np.sum(a * b) / (na * nb))


def derive(real, arm, real_audio=None, arm_audio=None, previous=None, following=None) -> dict:
    r = real.astype(np.float64)
    a = arm.astype(np.float64)
    d = a - r
    tokens = np.sqrt(np.sum(d * d, axis=0))
    reference = np.sqrt(np.sum(r * r, axis=0))
    scale = float(np.median(reference))
    values = tokens / scale if scale > 0 else np.zeros_like(tokens)
    energy = np.sort((tokens * tokens).ravel())[::-1]
    top = max(1, energy.size // 10)
    means = d.reshape(d.shape[0], -1).mean(axis=1)
    total = float(np.sum(d * d))
    constant = float(np.sum(means * means) * d[0].size)
    energy_share = min(1.0, constant / total) if total > 0 else None
    frames = [(_norm(d[:, t]) / _norm(r[:, t])) if _norm(r[:, t]) > 0 else None for t in range(r.shape[1])]
    return {
        "relL2": rel(real, arm),
        "perLatentFrame": frames,
        "audioRel": rel(real_audio, arm_audio) if real_audio is not None and arm_audio is not None else None,
        "channelConstant": None if energy_share is None else {"normShare": float(np.sqrt(energy_share)), "energyShare": energy_share},
        "map": {
            "scale": scale,
            "max": float(values.max()),
            "median": float(np.median(tokens)) / scale if scale > 0 else 0.0,
            "p995": float(np.quantile(tokens, 0.995)) / scale if scale > 0 else 0.0,
            "top10EnergyShare": float(energy[:top].sum() / energy.sum()) if energy.sum() > 0 else 0.0,
            "values": values.ravel().tolist(),
        },
        "direction": {
            "intoStep": cos(d, r - previous.astype(np.float64)) if previous is not None else None,
            "outOfStep": cos(d, following.astype(np.float64) - r) if following is not None else None,
        },
    }


def ruler(previous, current, following) -> dict:
    return {
        "intoStep": rel(previous, current) if previous is not None else None,
        "outOfStep": rel(current, following) if following is not None else None,
    }


def selftest() -> int:
    rng = np.random.default_rng(1)
    real = rng.uniform(-1, 1, (128, 3, 4, 5)).astype(np.float32)
    checks = []
    same = derive(real, real)
    checks.append(("identity", same["relL2"] == 0 and max(same["map"]["values"]) == 0))
    gain = derive(real, (real * np.float32(1.1)).astype(np.float32))
    checks.append(("gain", abs(gain["relL2"] - 0.1) < 1e-6 and abs(gain["map"]["median"] - 0.1) < 1e-6))
    bumped = real.copy()
    bumped[:, 1, 2, 3] += 1.0
    one = derive(real, bumped)
    lit = [i for i, v in enumerate(one["map"]["values"]) if v != 0]
    checks.append(("one token", lit == [1 * 20 + 2 * 5 + 3] and abs(one["map"]["top10EnergyShare"] - 1) < 1e-12))
    graded = (real + (np.arange(128) % 5 - 2)[:, None, None, None].astype(np.float32) * np.float32(0.01)).astype(np.float32)
    share = derive(real, graded)["channelConstant"]
    checks.append(("grade", abs(share["normShare"] - 1) < 1e-6))
    half = (real / 2).astype(np.float32)
    three = (real * np.float32(1.5)).astype(np.float32)
    rul = ruler(half, real, three)
    checks.append(("ruler", abs(rul["intoStep"] - 1) < 1e-6 and abs(rul["outOfStep"] - 0.5) < 1e-6))
    back = (real - np.float32(0.5) * (real - half)).astype(np.float32)
    checks.append(("direction", abs(derive(real, back, previous=half)["direction"]["intoStep"] + 1) < 1e-5))
    for name, ok in checks:
        print(f"{'ok  ' if ok else 'FAIL'} {name}")
    return 0 if all(ok for _, ok in checks) else 1


def write_fixture(out: str) -> int:
    """A tiny synthetic session: three steps of a real and an arm stream, and every answer."""
    from safetensors.numpy import save_file

    torch, fmt, previewer, comfy = _comfy()
    os.makedirs(out, exist_ok=True)
    rng = np.random.default_rng(20260927)
    shape = (1, 128, 3, 2, 3)
    audio_shape = (1, 8, 6, 4)
    reals, arms, real_audio, arm_audio = [], [], [], []
    base = rng.standard_normal(shape).astype(np.float32)
    for k in range(3):
        real = (base * np.float32(1 + 0.4 * k) + rng.standard_normal(shape).astype(np.float32) * np.float32(0.3)).astype(np.float32)
        grade = rng.standard_normal((1, 128, 1, 1, 1)).astype(np.float32) * np.float32(0.05)
        structure = rng.standard_normal(shape).astype(np.float32) * np.float32(0.2 / (k + 1))
        structure[:, :, -1] *= np.float32(3)  # the delta grows along the clip, as in the real run
        arm = (real + grade + structure).astype(np.float32)
        ra = rng.standard_normal(audio_shape).astype(np.float32)
        aa = (ra + rng.standard_normal(audio_shape).astype(np.float32) * np.float32(0.1)).astype(np.float32)
        reals.append(real)
        arms.append(arm)
        real_audio.append(ra)
        arm_audio.append(aa)
        save_file({"pred/video": real, "pred/audio": ra}, os.path.join(out, f"real-eval-{k:03d}.safetensors"))
        save_file({"pred/video": arm, "pred/audio": aa}, os.path.join(out, f"arm-eval-{k:03d}.safetensors"))
    steps = []
    for k in range(3):
        previous = reals[k - 1][0] if k > 0 else None
        following = reals[k + 1][0] if k < 2 else None
        entry = {"step": k}
        entry.update(derive(reals[k][0], arms[k][0], real_audio[k], arm_audio[k], previous, following))
        entry["ruler"] = ruler(previous, reals[k][0], following)
        entry["depiction"] = {"real": depict(torch, previewer, reals[k][0]), "arm": depict(torch, previewer, arms[k][0])}
        steps.append(entry)
    with open(os.path.join(out, "expected.json"), "w", encoding="utf-8") as handle:
        json.dump({
            "schema": FIXTURE_SCHEMA,
            "generator": "scripts/lab-prism-derive-reference.py --fixture",
            "comfyui": comfy,
            "ltxavFactors": fmt.latent_rgb_factors,
            "ltxavBias": fmt.latent_rgb_factors_bias,
            "shape": list(shape),
            "steps": steps,
        }, handle, indent=1)
        handle.write("\n")
    print(f"wrote {out}")
    return 0


def run(session: str, arm: str) -> int:
    from safetensors.numpy import load_file

    out = {"session": session, "arm": arm, "stages": []}
    for stage in sorted(name for name in os.listdir(session) if os.path.isdir(os.path.join(session, name))):
        real_dir = os.path.join(session, stage, "arm-real")
        arm_dir = os.path.join(session, stage, f"arm-{arm}")
        if not (os.path.isdir(real_dir) and os.path.isdir(arm_dir)):
            continue
        names = sorted(name for name in os.listdir(real_dir) if name.endswith(".safetensors"))
        load = lambda folder, name: load_file(os.path.join(folder, name))  # noqa: E731
        reals = [load(real_dir, name) for name in names]
        steps = []
        for k, name in enumerate(names):
            armed = load(arm_dir, name)
            previous = reals[k - 1]["pred/video"][0] if k > 0 else None
            following = reals[k + 1]["pred/video"][0] if k + 1 < len(reals) else None
            entry = derive(reals[k]["pred/video"][0], armed["pred/video"][0], reals[k].get("pred/audio"), armed.get("pred/audio"), previous, following)
            entry["map"].pop("values")
            entry["ruler"] = ruler(previous, reals[k]["pred/video"][0], following)
            entry["step"] = k
            steps.append(entry)
        first = reals[0]["pred/video"][0]
        spans = {f"{a}->{b}": rel(reals[a]["pred/video"][0], reals[b]["pred/video"][0]) for a, b in ((0, 4), (4, 7)) if b < len(reals)}
        out["stages"].append({"stage": stage, "shape": list(first.shape), "steps": steps, "realSpans": spans})
    print(json.dumps(out, indent=1))
    return 0


def factors() -> int:
    _, fmt, _, comfy = _comfy()
    print(json.dumps({"comfyui": comfy, "factors": fmt.latent_rgb_factors, "bias": fmt.latent_rgb_factors_bias}))
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--selftest", action="store_true")
    group.add_argument("--fixture", metavar="OUT_DIR")
    group.add_argument("--run", metavar="TAP_SESSION_DIR")
    group.add_argument("--factors", action="store_true", help="print ComfyUI's LTXAV preview table as JSON")
    parser.add_argument("--arm", default="deaf")
    args = parser.parse_args(argv)
    if args.selftest:
        return selftest()
    if args.fixture:
        return write_fixture(args.fixture)
    if args.factors:
        return factors()
    return run(args.run, args.arm)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
