"""Scene loaders for the public Blender lego scene and the corrected D2 fixture."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Sequence

import numpy as np
from PIL import Image

from .cameras import (
    Camera,
    assert_camera_consistent,
    blender_c2w_opengl_to_opencv_w2c,
    blender_focal,
    f5_world_to_camera,
    intrinsic_matrix,
    optical_axis_focus,
    scene_scale_from_cameras,
)


@dataclass
class Scene:
    name: str
    family: str
    cameras: list[Camera]
    background: tuple[float, float, float]
    scene_scale: float
    focus: np.ndarray
    notes: dict = field(default_factory=dict)

    def split(self, name: str) -> list[Camera]:
        return [c for c in self.cameras if c.split == name]

    @property
    def train(self) -> list[Camera]:
        return self.split("train")

    @property
    def val(self) -> list[Camera]:
        return self.split("val")

    @property
    def test(self) -> list[Camera]:
        return self.split("test")


def _composite_rgba(path: Path, background: Sequence[float]) -> np.ndarray:
    img = Image.open(path)
    arr = np.asarray(img)
    if arr.ndim == 2:
        arr = np.stack([arr, arr, arr], axis=-1)
    if arr.shape[-1] == 4:
        rgb = arr[..., :3].astype(np.float32) / 255.0
        a = arr[..., 3:4].astype(np.float32) / 255.0
        bg = np.asarray(background, dtype=np.float32).reshape(1, 1, 3)
        rgb = rgb * a + (1.0 - a) * bg
        return np.clip(rgb, 0.0, 1.0)
    return np.clip(arr[..., :3].astype(np.float32) / 255.0, 0.0, 1.0)


def load_image(cam: Camera) -> np.ndarray:
    return _composite_rgba(Path(cam.image_path), cam.background)


def load_blender_scene(root: Path, background=(1.0, 1.0, 1.0), name="lego") -> Scene:
    root = Path(root)
    cameras: list[Camera] = []
    meta_info = {}
    for split, json_name in (("train", "transforms_train.json"), ("val", "transforms_val.json"), ("test", "transforms_test.json")):
        meta_path = root / json_name
        if not meta_path.exists():
            continue
        meta = json.loads(meta_path.read_text())
        meta_info[split] = {"camera_angle_x": meta["camera_angle_x"], "n": len(meta["frames"])}
        for index, frame in enumerate(meta["frames"]):
            rel = frame["file_path"]
            if not rel.endswith(".png"):
                rel = rel + ".png"
            image_path = (root / rel).resolve()
            if not image_path.exists():
                raise FileNotFoundError(image_path)
            with Image.open(image_path) as im:
                width, height = im.size
            focal = blender_focal(meta["camera_angle_x"], width)
            K = intrinsic_matrix(focal, focal, width / 2.0, height / 2.0)
            w2c, c2w = blender_c2w_opengl_to_opencv_w2c(frame["transform_matrix"])
            cam = Camera(
                name=f"{split}:{index}:{image_path.name}",
                width=width,
                height=height,
                K=K,
                w2c=w2c,
                c2w=c2w,
                split=split if split != "val" else "val",
                image_path=str(image_path),
                background=background,
            )
            assert_camera_consistent(cam)
            cameras.append(cam)
    if not cameras:
        raise FileNotFoundError(f"No Blender transforms under {root}")
    train = [c for c in cameras if c.split == "train"]
    scale = scene_scale_from_cameras(train)
    focus = optical_axis_focus(train)
    return Scene(
        name=name,
        family="nerf-synthetic-blender",
        cameras=cameras,
        background=tuple(background),
        scene_scale=scale,
        focus=focus,
        notes={
            "license": "lego model CC-BY-NC (Heinzelnisse / blendswap 11490); NeRF synthetic renders from Mildenhall et al.",
            "source": str(root),
            "splits": meta_info,
            "camera_conversion": "blender OpenGL c2w -> flip Y,Z axes -> invert to OpenCV w2c",
            "alpha": "RGBA composited onto white",
        },
    )


def load_d2_scene(cameras_json: Path, background=(18 / 255, 18 / 255, 18 / 255)) -> Scene:
    cameras_json = Path(cameras_json)
    spec = json.loads(cameras_json.read_text())
    root = cameras_json.parent
    cameras: list[Camera] = []
    split_map = {"train": "train", "validation": "val", "held_out": "test", "held-out": "test", "val": "val", "test": "test"}
    for frame in spec["frames"]:
        image_path = (root / frame["image"]).resolve()
        if not image_path.exists():
            raise FileNotFoundError(image_path)
        fx, fy, cx, cy = frame["params"]
        K = intrinsic_matrix(fx, fy, cx, cy)
        w2c, c2w = f5_world_to_camera(frame["worldToCameraR"], frame["worldToCameraT"])
        split = split_map[frame["split"]]
        cam = Camera(
            name=f"d2:{frame['ordinal']:02d}",
            width=int(frame["width"]),
            height=int(frame["height"]),
            K=K,
            w2c=w2c,
            c2w=c2w,
            split=split,
            image_path=str(image_path),
            background=background,
        )
        assert_camera_consistent(cam)
        packed_center = np.asarray(frame["center"], dtype=np.float64)
        if not np.allclose(cam.center, packed_center, atol=1e-6):
            raise ValueError(f"{cam.name}: packed center mismatch")
        cameras.append(cam)
    train = [c for c in cameras if c.split == "train"]
    return Scene(
        name="d2-corrected",
        family="f5-controlled-fixture",
        cameras=cameras,
        background=tuple(background),
        scene_scale=scene_scale_from_cameras(train),
        focus=optical_axis_focus(train),
        notes={
            "authority": spec.get("authority", "GENERATOR_GROUND_TRUTH"),
            "source": str(cameras_json),
            "split": spec.get("split"),
            "camera_conversion": "F5 PINHOLE worldToCameraR/T already OpenCV w2c",
            "near_plane_generator": 0.05,
            "pixel_sampling_generator": "integer column,row; principal point width/2,height/2",
        },
    )


def aabb_from_train_frusta(scene: Scene, near=0.2, far_scale=2.5) -> tuple[np.ndarray, np.ndarray]:
    pts = []
    far = scene.scene_scale * far_scale
    for cam in scene.train:
        corners = np.array(
            [[0.0, 0.0], [cam.width, 0.0], [cam.width, cam.height], [0.0, cam.height]],
            dtype=np.float64,
        )
        for depth in (near * scene.scene_scale, far):
            pts.append(unproject_safe(cam, corners, np.full(4, depth)))
        pts.append(cam.center[None])
    cloud = np.concatenate(pts, axis=0)
    return cloud.min(0), cloud.max(0)


def unproject_safe(cam: Camera, pixels: np.ndarray, depths: np.ndarray) -> np.ndarray:
    from .cameras import unproject_pixels

    return unproject_pixels(cam, pixels, depths)
