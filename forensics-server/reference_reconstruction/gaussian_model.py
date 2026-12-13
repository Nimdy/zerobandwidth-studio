"""Gaussian ParameterDict matching gsplat 1.6 DefaultStrategy."""
from __future__ import annotations

import math
from typing import Optional

import numpy as np
import torch
import torch.nn.functional as F

from .cameras import Camera, project_points, unproject_pixels
from .config import ReferenceConfig
from .datasets import Scene, aabb_from_train_frusta, load_image

SH_C0 = 0.28209479177387814


def rgb_to_sh(rgb: torch.Tensor) -> torch.Tensor:
    return (rgb - 0.5) / SH_C0


def knn_mean_dist(points: torch.Tensor, k: int = 4, chunk: int = 2048) -> torch.Tensor:
    n = points.shape[0]
    out = torch.empty(n, device=points.device, dtype=points.dtype)
    k_use = min(k + 1, n)
    for start in range(0, n, chunk):
        sl = slice(start, min(start + chunk, n))
        dist = torch.cdist(points[sl], points)
        vals, _ = dist.topk(k_use, largest=False)
        out[sl] = vals[:, 1:].mean(dim=1).clamp_min(1e-8)
    return out


def random_unit_quats(n: int, device, generator: Optional[torch.Generator] = None) -> torch.Tensor:
    q = torch.randn(n, 4, device=device, generator=generator)
    return F.normalize(q, dim=-1)


def create_random_splats(scene: Scene, cfg: ReferenceConfig, device: torch.device) -> torch.nn.ParameterDict:
    g = torch.Generator(device="cpu")
    g.manual_seed(cfg.seed)
    lo, hi = aabb_from_train_frusta(scene)
    center = 0.5 * (lo + hi)
    half = 0.5 * (hi - lo) * cfg.init_extent
    half = np.maximum(half, scene.scene_scale * 0.25)
    rand = torch.rand(cfg.init_num_pts, 3, generator=g)
    points = torch.tensor(center, dtype=torch.float32) + (rand * 2 - 1) * torch.tensor(half, dtype=torch.float32)
    points = points.to(device)
    dist = knn_mean_dist(points)
    scales = torch.log(dist * cfg.init_scale).unsqueeze(-1).repeat(1, 3)
    quats = random_unit_quats(cfg.init_num_pts, device)
    opacities = torch.logit(torch.full((cfg.init_num_pts,), cfg.init_opacity, device=device))
    colors = torch.full((cfg.init_num_pts, 3), 0.5, device=device)
    sh0 = rgb_to_sh(colors).unsqueeze(1)
    k_rest = (cfg.sh_degree + 1) ** 2 - 1
    shN = torch.zeros(cfg.init_num_pts, k_rest, 3, device=device)
    return torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(points),
            "scales": torch.nn.Parameter(scales),
            "quats": torch.nn.Parameter(quats),
            "opacities": torch.nn.Parameter(opacities),
            "sh0": torch.nn.Parameter(sh0),
            "shN": torch.nn.Parameter(shN),
        }
    )


def create_ray_splats(scene: Scene, cfg: ReferenceConfig, device: torch.device) -> torch.nn.ParameterDict:
    """TRAIN-pixel unprojection at random depths. Standard, not privileged geometry."""
    rng = np.random.default_rng(cfg.seed)
    n = cfg.init_num_pts
    train = scene.train
    assignments = rng.integers(0, len(train), n)
    points = np.empty((n, 3), np.float32)
    colors = np.empty((n, 3), np.float32)
    for index, cam in enumerate(train):
        chosen = np.flatnonzero(assignments == index)
        if not len(chosen):
            continue
        image = load_image(cam)
        h, w = image.shape[:2]
        xs = rng.integers(0, w, len(chosen))
        ys = rng.integers(0, h, len(chosen))
        pixels = np.column_stack([xs + 0.5, ys + 0.5])
        near = 0.2 * scene.scene_scale
        far = 2.5 * scene.scene_scale
        depths = rng.uniform(near, far, len(chosen))
        points[chosen] = unproject_pixels(cam, pixels, depths).astype(np.float32)
        colors[chosen] = image[ys, xs]
    pts = torch.tensor(points, device=device)
    dist = knn_mean_dist(pts)
    scales = torch.log(dist * cfg.init_scale).unsqueeze(-1).repeat(1, 3)
    quats = random_unit_quats(n, device)
    opacities = torch.logit(torch.full((n,), cfg.init_opacity, device=device))
    sh0 = rgb_to_sh(torch.tensor(colors, device=device)).unsqueeze(1)
    k_rest = (cfg.sh_degree + 1) ** 2 - 1
    shN = torch.zeros(n, k_rest, 3, device=device)
    return torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(pts),
            "scales": torch.nn.Parameter(scales),
            "quats": torch.nn.Parameter(quats),
            "opacities": torch.nn.Parameter(opacities),
            "sh0": torch.nn.Parameter(sh0),
            "shN": torch.nn.Parameter(shN),
        }
    )


def rotation_from_normal(normals: torch.Tensor) -> torch.Tensor:
    """Build wxyz quaternions whose local +Z aligns with the given world normal."""
    z = F.normalize(normals, dim=-1)
    helper = torch.tensor([0.0, 1.0, 0.0], device=normals.device).expand_as(z).clone()
    parallel = z.abs() @ torch.tensor([0.0, 1.0, 0.0], device=normals.device) > 0.9
    helper[parallel] = torch.tensor([1.0, 0.0, 0.0], device=normals.device)
    x = F.normalize(torch.cross(helper, z, dim=-1), dim=-1)
    y = torch.cross(z, x, dim=-1)
    rot = torch.stack([x, y, z], dim=-1)
    return matrix_to_quat(rot)


def matrix_to_quat(m: torch.Tensor) -> torch.Tensor:
    m00, m01, m02 = m[:, 0, 0], m[:, 0, 1], m[:, 0, 2]
    m10, m11, m12 = m[:, 1, 0], m[:, 1, 1], m[:, 1, 2]
    m20, m21, m22 = m[:, 2, 0], m[:, 2, 1], m[:, 2, 2]
    t = m00 + m11 + m22
    q = torch.empty(m.shape[0], 4, device=m.device, dtype=m.dtype)
    pos = t > 0
    s = torch.sqrt(t[pos] + 1.0) * 2
    q[pos, 0] = 0.25 * s
    q[pos, 1] = (m21[pos] - m12[pos]) / s
    q[pos, 2] = (m02[pos] - m20[pos]) / s
    q[pos, 3] = (m10[pos] - m01[pos]) / s
    rest = ~pos
    if rest.any():
        mr = m[rest]
        # fallback via explicit cases
        q[rest] = _matrix_to_quat_rest(mr)
    return F.normalize(q, dim=-1)


def _matrix_to_quat_rest(m: torch.Tensor) -> torch.Tensor:
    q = torch.empty(m.shape[0], 4, device=m.device, dtype=m.dtype)
    for i in range(m.shape[0]):
        r = m[i]
        if r[0, 0] > r[1, 1] and r[0, 0] > r[2, 2]:
            s = math.sqrt(1.0 + float(r[0, 0]) - float(r[1, 1]) - float(r[2, 2])) * 2
            q[i, 0] = (r[2, 1] - r[1, 2]) / s
            q[i, 1] = 0.25 * s
            q[i, 2] = (r[0, 1] + r[1, 0]) / s
            q[i, 3] = (r[0, 2] + r[2, 0]) / s
        elif r[1, 1] > r[2, 2]:
            s = math.sqrt(1.0 + float(r[1, 1]) - float(r[0, 0]) - float(r[2, 2])) * 2
            q[i, 0] = (r[0, 2] - r[2, 0]) / s
            q[i, 1] = (r[0, 1] + r[1, 0]) / s
            q[i, 2] = 0.25 * s
            q[i, 3] = (r[1, 2] + r[2, 1]) / s
        else:
            s = math.sqrt(1.0 + float(r[2, 2]) - float(r[0, 0]) - float(r[1, 1])) * 2
            q[i, 0] = (r[1, 0] - r[0, 1]) / s
            q[i, 1] = (r[0, 2] + r[2, 0]) / s
            q[i, 2] = (r[1, 2] + r[2, 1]) / s
            q[i, 3] = 0.25 * s
    return q


def create_privileged_surface_splats(scene: Scene, surfaces: list[dict], cfg: ReferenceConfig, device: torch.device) -> torch.nn.ParameterDict:
    """PRIVILEGED UPPER-BOUND DIAGNOSTIC: sample generator quads. Not a production initializer."""
    rng = np.random.default_rng(cfg.seed)
    areas = []
    origins, us, vs, normals = [], [], [], []
    for surf in surfaces:
        o = np.asarray(surf["origin"], np.float64)
        u = np.asarray(surf["u"], np.float64)
        v = np.asarray(surf["v"], np.float64)
        n = np.cross(u, v)
        area = float(np.linalg.norm(n))
        if area < 1e-12:
            continue
        areas.append(area)
        origins.append(o)
        us.append(u)
        vs.append(v)
        normals.append(n / area)
    areas = np.asarray(areas)
    probs = areas / areas.sum()
    n = cfg.init_num_pts
    pick = rng.choice(len(origins), size=n, p=probs)
    a = rng.random(n)
    b = rng.random(n)
    points = np.stack([origins[i] + a[k] * us[i] + b[k] * vs[i] for k, i in enumerate(pick)])
    norms = np.stack([normals[i] for i in pick])
    colors = np.full((n, 3), 0.5, np.float32)
    for cam in scene.train:
        image = load_image(cam)
        pix, vis = project_points(cam, points)
        h, w = image.shape[:2]
        inside = vis & (pix[:, 0] >= 0) & (pix[:, 0] < w) & (pix[:, 1] >= 0) & (pix[:, 1] < h)
        xs = np.clip(pix[inside, 0].astype(int), 0, w - 1)
        ys = np.clip(pix[inside, 1].astype(int), 0, h - 1)
        colors[inside] = image[ys, xs]
    pts = torch.tensor(points.astype(np.float32), device=device)
    dist = knn_mean_dist(pts)
    tangent = dist * cfg.init_scale
    normal_scale = tangent * 0.15
    scales = torch.log(torch.stack([tangent, tangent, normal_scale], dim=-1))
    quats = rotation_from_normal(torch.tensor(norms.astype(np.float32), device=device))
    opacities = torch.logit(torch.full((n,), min(0.5, cfg.init_opacity * 3), device=device))
    sh0 = rgb_to_sh(torch.tensor(colors, device=device)).unsqueeze(1)
    k_rest = (cfg.sh_degree + 1) ** 2 - 1
    shN = torch.zeros(n, k_rest, 3, device=device)
    return torch.nn.ParameterDict(
        {
            "means": torch.nn.Parameter(pts),
            "scales": torch.nn.Parameter(scales),
            "quats": torch.nn.Parameter(quats),
            "opacities": torch.nn.Parameter(opacities),
            "sh0": torch.nn.Parameter(sh0),
            "shN": torch.nn.Parameter(shN),
        }
    )


def make_optimizers(splats: torch.nn.ParameterDict, cfg: ReferenceConfig, scene_scale: float) -> dict:
    lrs = {
        "means": cfg.means_lr * scene_scale,
        "scales": cfg.scales_lr,
        "quats": cfg.quats_lr,
        "opacities": cfg.opacities_lr,
        "sh0": cfg.sh0_lr,
        "shN": cfg.shN_lr,
    }
    return {
        name: torch.optim.Adam([splats[name]], lr=lrs[name], eps=1e-15, betas=(0.9, 0.999))
        for name in splats
    }


def set_means_lr(optimizers: dict, value: float) -> None:
    for group in optimizers["means"].param_groups:
        group["lr"] = value


def rasterize(gsplat, splats, cam: Camera, sh_degree: int, cfg: ReferenceConfig, device: torch.device, render_mode="RGB"):
    means = splats["means"]
    quats = splats["quats"]
    scales = torch.exp(splats["scales"])
    opacities = torch.sigmoid(splats["opacities"])
    colors = torch.cat([splats["sh0"], splats["shN"]], dim=1)
    view = torch.tensor(cam.w2c, dtype=torch.float32, device=device)[None]
    K = torch.tensor(cam.K, dtype=torch.float32, device=device)[None]
    bg = torch.tensor([list(cam.background)], dtype=torch.float32, device=device)
    renders, alphas, info = gsplat.rasterization(
        means,
        quats,
        scales,
        opacities,
        colors,
        view,
        K,
        cam.width,
        cam.height,
        near_plane=cfg.near_plane,
        far_plane=cfg.far_plane,
        eps2d=cfg.eps2d,
        packed=cfg.packed,
        sh_degree=sh_degree,
        backgrounds=bg,
        render_mode=render_mode,
        rasterize_mode=cfg.rasterize_mode,
        absgrad=False,
        camera_model="pinhole",
        global_z_order=True,
    )
    return renders, alphas, info
