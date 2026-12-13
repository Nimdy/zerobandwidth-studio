"""Procedurally generated reconstruction scene (NumPy + Pillow). Engineering fixture only, never a result.

A coloured box of points seen by a ring of pinhole cameras. It writes the three things the governed
reconstruction consumes, in their sealed shapes: display PNGs, an incremental-geometry record (cameras,
sparse points with their observing frames) and a localization record for held-back views (two registered at
their generator poses, one failed with a reason). The held-back views are never mapper frames.

    python -B reconstruction_fixture.py OUT_DIR     (writes the files and prints their SHA-256 manifest)
"""
import hashlib
import json
import math
import pathlib
import sys

import numpy as np
from PIL import Image

W, H, F = 160, 120, 140.0


def look_at(center, target=(0.0, 0.0, 0.0)):
    center = np.asarray(center, float); forward = np.asarray(target, float) - center; forward /= np.linalg.norm(forward)
    down = np.array([0.0, 0.0, -1.0]); right = np.cross(down, forward); right /= np.linalg.norm(right); down = np.cross(forward, right)
    R = np.stack([right, down, forward]); t = -R @ center
    return R, t


def scene_points(seed=3, count=3000):
    rng = np.random.default_rng(seed)
    faces = [(0, -1.0), (0, 1.0), (1, -1.0), (1, 1.0), (2, -1.0)]
    pts, cols = [], []
    for n, (axis, value) in enumerate(faces):
        p = rng.uniform(-1, 1, (count // len(faces), 3)); p[:, axis] = value
        base = np.array([[0.9, 0.2, 0.2], [0.2, 0.8, 0.3], [0.2, 0.3, 0.9], [0.9, 0.8, 0.2], [0.7, 0.7, 0.7]][n])
        checker = ((np.floor(p[:, (axis + 1) % 3] * 4) + np.floor(p[:, (axis + 2) % 3] * 4)) % 2)[:, None]
        pts.append(p); cols.append(np.clip(base * (0.6 + 0.4 * checker), 0, 1))
    return np.concatenate(pts), np.concatenate(cols)


def render(points, colours, R, t):
    local = points @ R.T + t; z = local[:, 2]; keep = z > 0.05
    u = F * local[keep, 0] / z[keep] + W / 2; v = F * local[keep, 1] / z[keep] + H / 2
    image = np.zeros((H, W, 3), np.float32); depth = np.full((H, W), np.inf)
    for x, y, d, c in sorted(zip(u, v, z[keep], colours[keep]), key=lambda r: -r[2]):
        xi, yi = int(x), int(y)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                a, b = xi + dx, yi + dy
                if 0 <= a < W and 0 <= b < H and d <= depth[b, a]:
                    depth[b, a] = d; image[b, a] = c
    return (image * 255).round().astype(np.uint8)


def write_png(path, rgb):
    Image.fromarray(rgb, 'RGB').save(path, format='PNG')
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def build(out, train_views=12, mapper_unregistered=1):
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
    points, colours = scene_points()
    params = [F, F, W / 2, H / 2]
    frames, cameras = [], []
    angles = [2 * math.pi * k / train_views for k in range(train_views)]
    for k, a in enumerate(angles):
        R, t = look_at((3.2 * math.cos(a), 3.2 * math.sin(a), 1.2))
        sha = write_png(out / ('train-%02d.png' % k), render(points, colours, R, t))
        frames.append({'id': 'f%02d' % k, 'displaySha256': sha, 'width': W, 'height': H})
        cameras.append({'frameId': 'f%02d' % k, 'model': 'PINHOLE', 'params': params, 'worldToCameraR': R.tolist(), 'worldToCameraT': t.tolist(),
                        'center': (-R.T @ t).tolist()})
    for k in range(mapper_unregistered):
        flat = np.full((H, W, 3), 40 + k, np.uint8)
        frames.append({'id': 'u%02d' % k, 'displaySha256': write_png(out / ('unregistered-%02d.png' % k), flat), 'width': W, 'height': H})
    ids = [c['frameId'] for c in cameras]
    model_points = [{'id': str(i), 'xyz': p.tolist(), 'rgb': None, 'trackLength': len(ids), 'frameIds': ids}
                    for i, p in enumerate(points[::6])]
    geometry = {'schema': 'forensic-geometry-incremental/v1', 'method': 'scene-geometry-incremental/v1', 'primaryModelIndex': 0,
                'frames': frames, 'models': [{'index': 0, 'primary': True, 'registeredCount': len(cameras), 'registeredFrameIds': ids,
                                              'cameras': cameras, 'points': model_points, 'pointCount': len(model_points)}],
                'fixture': 'procedurally generated; engineering smoke only'}
    geometry_raw = json.dumps(geometry, sort_keys=True, separators=(',', ':')).encode()
    (out / 'incremental-geometry.json').write_bytes(geometry_raw)
    geometry_sha = hashlib.sha256(geometry_raw).hexdigest()
    held = []
    for k, a in enumerate([angles[0] + math.pi / train_views, angles[train_views // 2] + math.pi / train_views]):
        R, t = look_at((3.2 * math.cos(a), 3.2 * math.sin(a), 1.2))
        sha = write_png(out / ('heldout-%02d.png' % k), render(points, colours, R, t))
        held.append({'displaySha256': sha, 'frameId': None, 'width': W, 'height': H, 'status': 'registered', 'reason': None, 'params': params,
                     'worldToCameraR': R.tolist(), 'worldToCameraT': t.tolist(), 'center': (-R.T @ t).tolist(), 'inliers': 100})
    blank = write_png(out / 'heldout-failed.png', np.full((H, W, 3), 200, np.uint8))
    held.append({'displaySha256': blank, 'frameId': None, 'width': W, 'height': H, 'status': 'failed', 'reason': 'fixture: no correspondences'})
    localization = {'schema': 'forensic-localization/v1', 'method': 'scene-geometry-localize/v1',
                    'model': {'sha256': geometry_sha, 'sha256After': geometry_sha, 'primaryModelIndex': 0, 'registeredFrames': len(cameras)},
                    'modelMutated': False, 'frames': held, 'summary': {'queried': 3, 'registered': 2, 'failed': 1},
                    'fixture': 'poses are the generator poses; engineering smoke only'}
    (out / 'localization.json').write_bytes(json.dumps(localization, sort_keys=True, separators=(',', ':')).encode())
    manifest = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(out.iterdir()) if p.is_file()}
    return geometry, localization, manifest


if __name__ == '__main__':
    print(json.dumps(build(sys.argv[1])[2], indent=1))
