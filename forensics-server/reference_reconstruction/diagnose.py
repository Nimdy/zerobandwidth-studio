"""Post-hoc splat statistics from a reference checkpoint. No training, no held-out tuning."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch


def diagnose_ckpt(path: Path) -> dict:
    blob = torch.load(path, map_location="cpu", weights_only=False)
    splats = blob["splats"]
    means = splats["means"].numpy()
    scales = np.exp(splats["scales"].numpy())
    opa = 1.0 / (1.0 + np.exp(-splats["opacities"].numpy()))
    aniso = scales.max(axis=-1) / np.clip(scales.min(axis=-1), 1e-8, None)
    xyz = {
        "min": means.min(0).tolist(),
        "max": means.max(0).tolist(),
        "mean": means.mean(0).tolist(),
        "std": means.std(0).tolist(),
    }
    def hist(x, edges):
        counts, _ = np.histogram(x, bins=edges)
        return {"edges": edges.tolist(), "counts": counts.tolist()}

    return {
        "step": int(blob.get("step", -1)),
        "count": int(means.shape[0]),
        "xyz": xyz,
        "scale": {
            "mean": float(scales.mean()),
            "median": float(np.median(scales)),
            "min": float(scales.min()),
            "max": float(scales.max()),
            "histLog10": hist(np.log10(np.clip(scales.reshape(-1), 1e-12, None)), np.linspace(-8, 1, 19)),
        },
        "aniso": {
            "p50": float(np.median(aniso)),
            "p95": float(np.quantile(aniso, 0.95)),
            "p99": float(np.quantile(aniso, 0.99)),
            "gt100": float((aniso > 100).mean()),
            "gt1000": float((aniso > 1000).mean()),
        },
        "opacity": {
            "mean": float(opa.mean()),
            "median": float(np.median(opa)),
            "lt005": float((opa < 0.005).mean()),
            "gt09": float((opa > 0.9).mean()),
            "hist": hist(opa, np.linspace(0, 1, 21)),
        },
    }


def write_diagnose(ckpt: Path, out: Path) -> dict:
    d = diagnose_ckpt(ckpt)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(d, indent=2))
    return d
