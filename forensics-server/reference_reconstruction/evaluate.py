"""Evaluation metrics. D2 numbers reuse the F5 rgb-unit-range formulas so they are comparable."""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image

from .cameras import Camera
from .datasets import load_image
from .loss import ssim_map


def numpy_metrics(pred: np.ndarray, target: np.ndarray) -> dict:
    """pred/target: HxWx3 float in [0,1]."""
    delta = pred - target
    residual = np.abs(delta).mean(axis=2)
    mse = float(np.mean(delta ** 2))
    psnr = None if mse == 0 else -10.0 * math.log10(mse)
    mae = float(residual.mean())
    p95 = float(np.quantile(residual, 0.95))
    luma_w = np.array([0.2126, 0.7152, 0.0722])
    lum_a = pred @ luma_w
    lum_b = target @ luma_w
    lum_delta = lum_a - lum_b
    x_edge = np.abs(np.diff(lum_delta, axis=1))
    y_edge = np.abs(np.diff(lum_delta, axis=0))
    edge_mae = float(np.concatenate([x_edge.reshape(-1), y_edge.reshape(-1)]).mean())
    return {
        "psnrDb": psnr,
        "mae": mae,
        "nMAE": mae,
        "p95Residual": p95,
        "maxResidual": float(residual.max()),
        "edgeMae": edge_mae,
        "mse": mse,
        "pixelCount": int(pred.shape[0] * pred.shape[1]),
    }


def ssim_numpy(pred_t, target_t) -> float:
    return float(ssim_map(pred_t, target_t).mean().detach().cpu())


def save_rgb(path: Path, image: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rgb = np.rint(np.clip(image, 0, 1) * 255).astype(np.uint8)
    Image.fromarray(rgb).save(path)


def residual_image(pred: np.ndarray, target: np.ndarray) -> np.ndarray:
    r = np.abs(pred - target)
    scale = max(float(r.max()), 1e-6)
    return np.clip(r / scale, 0, 1)


def depth_image(depth: np.ndarray) -> np.ndarray:
    finite = np.isfinite(depth) & (depth > 0)
    if not finite.any():
        return np.zeros((*depth.shape, 3), np.float32)
    lo, hi = np.percentile(depth[finite], [5, 95])
    if hi <= lo:
        hi = lo + 1e-6
    n = np.clip((depth - lo) / (hi - lo), 0, 1)
    n = np.where(finite, n, 0)
    return np.stack([n, n, n], axis=-1)


def alpha_image(alpha: np.ndarray) -> np.ndarray:
    a = np.clip(alpha, 0, 1)
    return np.stack([a, a, a], axis=-1)


def contact_sheet(images: list[np.ndarray]) -> np.ndarray:
    return np.concatenate(images, axis=1)
