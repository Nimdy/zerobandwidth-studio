"""Cheap foundational controls. Fail these before long training."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch

from .cameras import Camera, project_points, unproject_pixels
from .config import ReferenceConfig
from .datasets import Scene, load_image
from .gaussian_model import rasterize, rgb_to_sh


def _gsplat():
    import gsplat

    return gsplat


def project_roundtrip(scene: Scene) -> dict:
    cam = scene.train[0]
    pts = np.stack([scene.focus, cam.center + cam.R_w2c[2] * scene.scene_scale])
    pix, vis = project_points(cam, pts)
    depths = (pts @ cam.R_w2c.T + cam.t_w2c)[:, 2]
    recovered = unproject_pixels(cam, pix[vis], depths[vis]) if vis.any() else np.zeros((0, 3))
    roundtrip = bool(vis.any() and np.allclose(pts[vis], recovered, atol=1e-5))
    return {
        "camera": cam.name,
        "focusPixel": pix[0].tolist() if vis[0] else None,
        "visible": vis.tolist(),
        "roundtripOk": roundtrip,
        "imageSize": [cam.width, cam.height],
        "principalPoint": [cam.cx, cam.cy],
    }


def blender_origin_to_center(scene: Scene, max_offset_px: float = 80.0) -> dict:
    origin = np.zeros((1, 3))
    offsets = []
    for cam in scene.train[:20]:
        pix, vis = project_points(cam, origin)
        if not vis[0]:
            continue
        cx, cy = cam.width / 2.0, cam.height / 2.0
        offsets.append(float(np.hypot(pix[0, 0] - cx, pix[0, 1] - cy)))
    mean = float(np.mean(offsets)) if offsets else None
    return {
        "n": len(offsets),
        "meanOffsetPx": mean,
        "maxOffsetPx": float(np.max(offsets)) if offsets else None,
        "pass": mean is not None and mean < max_offset_px,
        "note": "NeRF synthetic cameras look at the origin; projection should land near the image center.",
    }


def one_gaussian_footprint(scene: Scene, cfg: ReferenceConfig, device: torch.device) -> dict:
    gsplat = _gsplat()
    cam = scene.train[0]
    mean = torch.tensor(scene.focus, dtype=torch.float32, device=device)[None]
    # Put a Gaussian at the optical-axis focus, anisotropic: thin in Y.
    scales = torch.tensor([[0.05, 0.2, 0.05]], dtype=torch.float32, device=device) * scene.scene_scale
    quats = torch.tensor([[1.0, 0.0, 0.0, 0.0]], dtype=torch.float32, device=device)
    opacities = torch.tensor([0.95], dtype=torch.float32, device=device)
    colors = rgb_to_sh(torch.tensor([[1.0, 0.1, 0.1]], device=device)).unsqueeze(1)
    shN = torch.zeros(1, 15, 3, device=device)
    splats = torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(mean),
            "scales": torch.nn.Parameter(torch.log(scales)),
            "quats": torch.nn.Parameter(quats),
            "opacities": torch.nn.Parameter(torch.logit(opacities)),
            "sh0": torch.nn.Parameter(colors),
            "shN": torch.nn.Parameter(shN),
        }
    )
    with torch.no_grad():
        rgb, alpha, info = rasterize(gsplat, splats, cam, 0, cfg, device, render_mode="RGB+ED")
    img = rgb[0, ..., :3].clamp(0, 1).cpu().numpy()
    a = alpha[0, ..., 0].cpu().numpy()
    peak = np.unravel_index(int(a.argmax()), a.shape)
    pix, vis = project_points(cam, scene.focus[None])
    return {
        "camera": cam.name,
        "alphaSum": float(a.sum()),
        "alphaMax": float(a.max()),
        "peakRowCol": [int(peak[0]), int(peak[1])],
        "projectedFocus": pix[0].tolist() if vis[0] else None,
        "peakToProjectedPx": float(np.hypot(peak[1] - pix[0, 0], peak[0] - pix[0, 1])) if vis[0] else None,
        "meanRgb": img.mean(axis=(0, 1)).tolist(),
        "finite": bool(np.isfinite(img).all() and np.isfinite(a).all()),
        "pass": bool(a.max() > 0.2 and vis[0] and np.hypot(peak[1] - pix[0, 0], peak[0] - pix[0, 1]) < 8),
    }


def gradient_families(scene: Scene, cfg: ReferenceConfig, device: torch.device) -> dict:
    gsplat = _gsplat()
    cam = scene.train[0]
    n = 64
    g = torch.Generator(device="cpu")
    g.manual_seed(cfg.seed)
    means = torch.tensor(scene.focus, dtype=torch.float32, device=device) + (torch.rand(n, 3, generator=g, device="cpu").to(device) - 0.5) * 0.2 * scene.scene_scale
    # Anisotropic so rotation receives a gradient (isotropic ellipsoids make quats a no-op).
    scales = torch.log(
        torch.tensor([0.02, 0.08, 0.03], device=device, dtype=torch.float32) * scene.scene_scale
    ).unsqueeze(0).repeat(n, 1)
    quats = torch.nn.functional.normalize(torch.randn(n, 4, device=device), dim=-1)
    opacities = torch.logit(torch.full((n,), 0.2, device=device))
    sh0 = rgb_to_sh(torch.full((n, 3), 0.5, device=device)).unsqueeze(1)
    shN = torch.zeros(n, 15, 3, device=device)
    splats = torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(means),
            "scales": torch.nn.Parameter(scales),
            "quats": torch.nn.Parameter(quats),
            "opacities": torch.nn.Parameter(opacities),
            "sh0": torch.nn.Parameter(sh0),
            "shN": torch.nn.Parameter(shN),
        }
    )
    target = torch.tensor(load_image(cam), device=device)
    renders, _, _ = rasterize(gsplat, splats, cam, 0, cfg, device)
    loss = (renders[0] - target).abs().mean()
    loss.backward()
    out = {}
    ok = True
    for name, p in splats.items():
        if p.grad is None:
            out[name] = {"grad": None, "finite": False}
            ok = False
            continue
        gn = float(p.grad.norm().cpu())
        finite = bool(torch.isfinite(p.grad).all())
        out[name] = {"gradNorm": gn, "finite": finite}
        required = name != "shN"  # SH>0 is unused at sh_degree=0
        ok = ok and finite and (gn > 0 if required else True)
    out["loss"] = float(loss.detach())
    out["pass"] = ok
    return out


def alpha_over_background(scene: Scene, cfg: ReferenceConfig, device: torch.device) -> dict:
    gsplat = _gsplat()
    cam = scene.train[0]
    # Empty-ish: tiny opacity far away should yield background.
    far = torch.tensor(cam.center + cam.R_w2c[2] * (cfg.far_plane * 0 + 50 * scene.scene_scale), dtype=torch.float32, device=device)[None]
    splats = torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(far),
            "scales": torch.nn.Parameter(torch.log(torch.full((1, 3), 1e-4, device=device))),
            "quats": torch.nn.Parameter(torch.tensor([[1.0, 0.0, 0.0, 0.0]], device=device)),
            "opacities": torch.nn.Parameter(torch.logit(torch.tensor([1e-6], device=device))),
            "sh0": torch.nn.Parameter(rgb_to_sh(torch.zeros(1, 3, device=device)).unsqueeze(1)),
            "shN": torch.nn.Parameter(torch.zeros(1, 15, 3, device=device)),
        }
    )
    with torch.no_grad():
        rgb, alpha, _ = rasterize(gsplat, splats, cam, 0, cfg, device)
    mean = rgb[0].mean(dim=(0, 1)).cpu().numpy()
    bg = np.asarray(cam.background, dtype=np.float64)
    err = float(np.abs(mean - bg).max())
    return {"meanRgb": mean.tolist(), "background": bg.tolist(), "maxAbsErr": err, "alphaMean": float(alpha.mean().cpu()), "pass": err < 0.02}


def run_sanity(scene: Scene, cfg: ReferenceConfig, out_path: Path) -> dict:
    device = torch.device("cuda")
    report = {
        "scene": scene.name,
        "family": scene.family,
        "nTrain": len(scene.train),
        "nVal": len(scene.val),
        "nTest": len(scene.test),
        "sceneScale": scene.scene_scale,
        "focus": scene.focus.tolist(),
        "projectRoundtrip": project_roundtrip(scene),
        "oneGaussian": one_gaussian_footprint(scene, cfg, device),
        "gradients": gradient_families(scene, cfg, device),
        "background": alpha_over_background(scene, cfg, device),
    }
    if scene.family == "nerf-synthetic-blender":
        report["blenderOrigin"] = blender_origin_to_center(scene)
    report["pass"] = all(report[k].get("pass", True) for k in ("oneGaussian", "gradients", "background") if isinstance(report.get(k), dict))
    if "blenderOrigin" in report:
        report["pass"] = report["pass"] and report["blenderOrigin"]["pass"]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2, default=str))
    print(json.dumps({k: report[k] if k != "gradients" else report[k] for k in report}, indent=2, default=str)[:4000])
    print("SANITY", "PASS" if report["pass"] else "FAIL", scene.name, flush=True)
    return report
