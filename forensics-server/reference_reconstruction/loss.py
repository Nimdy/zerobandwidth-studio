"""Photometric loss: (1-λ) L1 + λ (1-SSIM), λ=0.2 as in Kerbl et al. 2023."""
from __future__ import annotations

import math

import torch
import torch.nn.functional as F

_SSIM_C1 = 0.01 ** 2
_SSIM_C2 = 0.03 ** 2


def _gaussian_kernel(window_size: int = 11, sigma: float = 1.5, device=None, dtype=None) -> torch.Tensor:
    coords = torch.arange(window_size, device=device, dtype=dtype) - window_size // 2
    g = torch.exp(-(coords ** 2) / (2 * sigma ** 2))
    g = g / g.sum()
    kernel = g[:, None] * g[None, :]
    return kernel


def ssim_map(pred: torch.Tensor, target: torch.Tensor, window_size: int = 11) -> torch.Tensor:
    """pred/target: [H,W,3] or [1,3,H,W] in unit range. Returns per-pixel SSIM mean over channels."""
    if pred.ndim == 3:
        pred_n = pred.permute(2, 0, 1).unsqueeze(0)
        target_n = target.permute(2, 0, 1).unsqueeze(0)
    else:
        pred_n, target_n = pred, target
    channel = pred_n.shape[1]
    kernel = _gaussian_kernel(window_size, 1.5, pred.device, pred.dtype)
    kernel = kernel.expand(channel, 1, window_size, window_size).contiguous()
    padding = window_size // 2
    mu1 = F.conv2d(pred_n, kernel, padding=padding, groups=channel)
    mu2 = F.conv2d(target_n, kernel, padding=padding, groups=channel)
    mu1_sq, mu2_sq, mu12 = mu1 * mu1, mu2 * mu2, mu1 * mu2
    sigma1_sq = F.conv2d(pred_n * pred_n, kernel, padding=padding, groups=channel) - mu1_sq
    sigma2_sq = F.conv2d(target_n * target_n, kernel, padding=padding, groups=channel) - mu2_sq
    sigma12 = F.conv2d(pred_n * target_n, kernel, padding=padding, groups=channel) - mu12
    ssim = ((2 * mu12 + _SSIM_C1) * (2 * sigma12 + _SSIM_C2)) / (
        (mu1_sq + mu2_sq + _SSIM_C1) * (sigma1_sq + sigma2_sq + _SSIM_C2)
    )
    return ssim.mean(1)


def photometric_loss(pred: torch.Tensor, target: torch.Tensor, ssim_lambda: float = 0.2) -> torch.Tensor:
    l1 = (pred - target).abs().mean()
    ssim = ssim_map(pred, target).mean()
    return (1.0 - ssim_lambda) * l1 + ssim_lambda * (1.0 - ssim), l1, ssim


def psnr_torch(pred: torch.Tensor, target: torch.Tensor) -> float:
    mse = (pred - target).square().mean().clamp_min(1e-12)
    return float(10.0 * torch.log10(1.0 / mse))
