"""Camera conventions for the reference lane.

gsplat rasterization expects OpenCV pinhole:
  viewmats: world-to-camera 4x4 [R|t]
  K: [[fx, 0, cx], [0, fy, cy], [0, 0, 1]]
  camera axes: x-right, y-down, z-forward
  quats: wxyz

Blender/NeRF synthetic stores camera-to-world in OpenGL (x-right, y-up, -z-forward).
Conversion used here matches Instant-NGP / common 3DGS blender loaders:
  c2w_cv = c2w_gl.copy(); c2w_cv[:3, 1:3] *= -1; w2c = inv(c2w_cv)

F5 / D2 cameras are already OpenCV world-to-camera.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

import numpy as np


@dataclass
class Camera:
    name: str
    width: int
    height: int
    K: np.ndarray
    w2c: np.ndarray
    c2w: np.ndarray
    split: str
    image_path: str
    background: Sequence[float]

    @property
    def fx(self) -> float:
        return float(self.K[0, 0])

    @property
    def fy(self) -> float:
        return float(self.K[1, 1])

    @property
    def cx(self) -> float:
        return float(self.K[0, 2])

    @property
    def cy(self) -> float:
        return float(self.K[1, 2])

    @property
    def center(self) -> np.ndarray:
        return self.c2w[:3, 3].copy()

    @property
    def R_w2c(self) -> np.ndarray:
        return self.w2c[:3, :3].copy()

    @property
    def t_w2c(self) -> np.ndarray:
        return self.w2c[:3, 3].copy()


def intrinsic_matrix(fx: float, fy: float, cx: float, cy: float) -> np.ndarray:
    return np.array([[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]], dtype=np.float64)


def se3(R: np.ndarray, t: np.ndarray) -> np.ndarray:
    M = np.eye(4, dtype=np.float64)
    M[:3, :3] = R
    M[:3, 3] = t
    return M


def invert_se3(M: np.ndarray) -> np.ndarray:
    R = M[:3, :3]
    t = M[:3, 3]
    return se3(R.T, -R.T @ t)


def blender_c2w_opengl_to_opencv_w2c(c2w_gl: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    c2w = np.asarray(c2w_gl, dtype=np.float64).copy()
    c2w[:3, 1] *= -1.0
    c2w[:3, 2] *= -1.0
    w2c = invert_se3(c2w)
    return w2c, c2w


def f5_world_to_camera(R: np.ndarray, t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    R = np.asarray(R, dtype=np.float64)
    t = np.asarray(t, dtype=np.float64)
    w2c = se3(R, t)
    c2w = invert_se3(w2c)
    return w2c, c2w


def assert_camera_consistent(cam: Camera, atol: float = 1e-5) -> None:
    R = cam.R_w2c
    t = cam.t_w2c
    if abs(np.linalg.det(R) - 1.0) > 1e-4:
        raise ValueError(f"{cam.name}: rotation det={np.linalg.det(R)} is not +1")
    if not np.allclose(R @ R.T, np.eye(3), atol=1e-4):
        raise ValueError(f"{cam.name}: rotation is not orthonormal")
    expected = -R.T @ t
    if not np.allclose(cam.center, expected, atol=atol, rtol=1e-5):
        raise ValueError(f"{cam.name}: center disagrees with -R^T t")
    if not np.allclose(cam.w2c @ cam.c2w, np.eye(4), atol=1e-5):
        raise ValueError(f"{cam.name}: w2c @ c2w is not identity")


def project_points(cam: Camera, points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    pts = np.asarray(points, dtype=np.float64)
    local = pts @ cam.R_w2c.T + cam.t_w2c
    z = local[:, 2]
    positive = z > 1e-8
    pix = np.full((len(pts), 2), np.nan, dtype=np.float64)
    uvw = local[positive] @ cam.K.T
    pix[positive] = uvw[:, :2] / uvw[:, 2, None]
    return pix, positive


def unproject_pixels(cam: Camera, pixels: np.ndarray, depths: np.ndarray) -> np.ndarray:
    pixels = np.asarray(pixels, dtype=np.float64)
    depths = np.asarray(depths, dtype=np.float64)
    local = np.column_stack([pixels, np.ones(len(pixels))]) @ np.linalg.inv(cam.K).T
    local = local * depths[:, None]
    return (local - cam.t_w2c) @ cam.R_w2c


def blender_focal(camera_angle_x: float, width: int) -> float:
    return 0.5 * width / math.tan(0.5 * float(camera_angle_x))


def optical_axis_focus(cameras: Sequence[Camera]) -> np.ndarray:
    centers = np.stack([c.center for c in cameras])
    directions = np.stack([c.R_w2c[2] for c in cameras])
    projectors = np.eye(3)[None] - directions[:, :, None] * directions[:, None, :]
    lhs = projectors.sum(0)
    rhs = np.einsum("nij,nj->i", projectors, centers)
    return np.linalg.lstsq(lhs, rhs, rcond=1e-8)[0]


def scene_scale_from_cameras(cameras: Sequence[Camera]) -> float:
    centers = np.stack([c.center for c in cameras])
    focus = optical_axis_focus(cameras)
    radii = np.linalg.norm(centers - focus[None], axis=1)
    scale = float(np.median(radii)) if len(radii) else 1.0
    if not math.isfinite(scale) or scale < 1e-6:
        scale = float(np.max(np.linalg.norm(centers - centers.mean(0), axis=1)) or 1.0)
    return max(scale, 1e-3)
