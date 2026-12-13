"""scene-geometry-incremental/v1 cameras and sparse points as a training scene; the lossless Gaussian PLY.

NumPy and Pillow only, so the loader, the initialization and the export are tested without a GPU.
Conventions: the incremental record's cameras are OpenCV world-to-camera (x right, y down, z forward) with
PINHOLE [fx, fy, cx, cy]; that is exactly what gsplat's rasterization takes (see cameras.py).
The learned (DA3-BASE) initialization reads the run's own per-pixel world points from its stored array archive
(learned_points); its cameras arrive already converted by reconstruction_policy.learned_training_frames.
"""
from __future__ import annotations

import hashlib
import io
import math
import os
import zipfile

import numpy as np
from PIL import Image

from .cameras import Camera, assert_camera_consistent, f5_world_to_camera, intrinsic_matrix, project_points

PLY_PROPERTIES = (['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2'] + ['f_rest_%d' % i for i in range(45)]
                  + ['opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'])
PLY_LAYOUT = 'inria-3dgs/v1: float32 little-endian; f_rest channel-major (R0..R14,G0..G14,B0..B14); opacity logit; log scales; rot wxyz'
SH_C0 = 0.28209479177387814


def camera(name, split, params, R, t, width, height, image_path, background):
    fx, fy, cx, cy = (float(v) for v in params)
    w2c, c2w = f5_world_to_camera(np.asarray(R, dtype=np.float64), np.asarray(t, dtype=np.float64))
    cam = Camera(name=name, width=int(width), height=int(height), K=intrinsic_matrix(fx, fy, cx, cy), w2c=w2c, c2w=c2w,
                 split=split, image_path=str(image_path), background=tuple(background))
    assert_camera_consistent(cam)
    return cam


def training_cameras(train, paths, background):
    """train: [(frame record, model camera record)] in record order; paths: displaySha256 -> path."""
    return [camera(f['id'], 'train', c['params'], c['worldToCameraR'], c['worldToCameraT'], f['width'], f['height'],
                   paths[f['displaySha256']], background) for f, c in train]


def heldout_cameras(frames, paths, background):
    """Registered localization frames; their images are opened only by the caller, after training."""
    return [camera(f['displaySha256'], 'test', f['params'], f['worldToCameraR'], f['worldToCameraT'], f['width'], f['height'],
                   paths[f['displaySha256']], background) for f in frames]


def load_rgb(path):
    """8-bit sRGB display bytes to float32 [0, 1], RGB, no alpha compositing (display proxies are opaque)."""
    with Image.open(path) as im:
        im.load()
        if im.mode != 'RGB':
            raise ValueError('Display photograph must be 8-bit RGB, found ' + im.mode)
        return np.asarray(im, dtype=np.float32) / 255.0


def load_mask(path, width, height):
    """A synthetic view's validity mask: 8-bit L, 255 = valid, exactly width x height; float32 [H, W, 1] in [0, 1]."""
    with Image.open(path) as im:
        im.load()
        if im.mode != 'L' or im.size != (width, height):
            raise ValueError('A synthetic-view mask must be 8-bit L at its frame\'s size, found %s %s' % (im.mode, im.size))
        return (np.asarray(im, dtype=np.float32) / 255.0)[..., None]


def scene_scale(cameras):
    """3DGS's camera-extent radius: 1.1 x the largest camera-centre distance from their mean."""
    centers = np.stack([c.center for c in cameras])
    radius = float(np.max(np.linalg.norm(centers - centers.mean(0), axis=1)))
    if not math.isfinite(radius) or radius <= 0:
        raise ValueError('Training cameras have no spatial extent')
    return 1.1 * radius


def sparse_points(geometry, train, images):
    """Every primary-model point, coloured from its projection into its first observing training frame."""
    index = geometry['primaryModelIndex']
    model = next(m for m in geometry['models'] if m['index'] == index)
    order = {f['id']: n for n, (f, _) in enumerate(train)}
    cams = {f['id']: cam for (f, _), cam in zip(train, images['cameras'])}
    points, colours, uncoloured = [], [], 0
    for p in model['points']:
        xyz = np.asarray(p['xyz'], dtype=np.float64)
        if xyz.shape != (3,) or not np.isfinite(xyz).all():
            raise ValueError('Model point is not a finite 3-vector')
        seen = sorted((fid for fid in p.get('frameIds', []) if fid in order), key=order.get)
        colour = None
        if seen:
            cam = cams[seen[0]]
            pix, ok = project_points(cam, xyz[None])
            if ok[0]:
                x, y = int(np.floor(pix[0, 0])), int(np.floor(pix[0, 1]))
                if 0 <= x < cam.width and 0 <= y < cam.height:
                    colour = images['rgb'][seen[0]][y, x]
        if colour is None:
            uncoloured += 1
            colour = np.full(3, 0.5, dtype=np.float32)
        points.append(xyz)
        colours.append(colour)
    if len(points) < 4:
        raise ValueError('The primary model has fewer than four points to initialize from')
    return np.asarray(points, dtype=np.float32), np.asarray(colours, dtype=np.float32), uncoloured


def learned_member(archive, name, record):
    """One .npy member of a DA3-BASE array archive, verified against its manifest row (bytes, SHA-256, shape, dtype)."""
    info = archive.getinfo(name)
    if info.compress_type != zipfile.ZIP_STORED or info.file_size != record['bytes'] or info.file_size > 64 * 1024 ** 2:
        raise ValueError('Learned array member %s is not the stored bytes its manifest names' % name)
    raw = archive.read(name)
    if hashlib.sha256(raw).hexdigest() != record['sha256']:
        raise ValueError('Learned array member %s differs from its manifest' % name)
    array = np.load(io.BytesIO(raw), allow_pickle=False)
    if list(array.shape) != record['shape'] or array.dtype.str != record['dtype']:
        raise ValueError('Learned array member %s has another shape or dtype' % name)
    return array


def learned_points(arrays_path, files, train, rgb, init):
    """DA3-BASE's own per-pixel world points (geometry/<display sha>.npy: its depth back-projected at integer pixel
    centres through its own camera), sampled at pixels (x, y) = (offset + i*stride, offset + j*stride) of every training
    view in the run's order, row-major; each coloured by the training photograph's own pixel (x, y). No confidence filter.
    Returns (points float32 (N, 3), colours float32 (N, 3), per-view counts)."""
    stride, offset = init['stride'], init['offset']
    points, colours, counts = [], [], []
    with zipfile.ZipFile(arrays_path) as archive:
        for f, _ in train:
            name = 'geometry/%s.npy' % f['displaySha256']
            xyz = learned_member(archive, name, files[name])
            if xyz.shape != (f['height'], f['width'], 3) or rgb[f['id']].shape != (f['height'], f['width'], 3):
                raise ValueError('Learned geometry and its photograph differ in size')
            sampled = xyz[offset::stride, offset::stride].reshape(-1, 3)
            points.append(sampled)
            colours.append(rgb[f['id']][offset::stride, offset::stride].reshape(-1, 3))
            counts.append(int(sampled.shape[0]))
    points = np.ascontiguousarray(np.concatenate(points), dtype=np.float32)
    if not np.isfinite(points).all():
        raise ValueError('Learned geometry has a non-finite sampled point')
    return points, np.ascontiguousarray(np.concatenate(colours), dtype=np.float32), counts


def ply_header(count):
    lines = ['ply', 'format binary_little_endian 1.0', 'element vertex %d' % count]
    lines += ['property float ' + name for name in PLY_PROPERTIES]
    lines += ['end_header']
    return ('\n'.join(lines) + '\n').encode('ascii')


def ply_rows(means, sh0, shN, opacities, scales, quats):
    """NumPy float32 arrays: means (N,3), sh0 (N,1,3), shN (N,K,3), opacities (N,), scales (N,3) log, quats (N,4) wxyz."""
    n = means.shape[0]
    f_dc = sh0.reshape(n, 3)
    f_rest = np.transpose(shN, (0, 2, 1)).reshape(n, -1)
    if f_rest.shape[1] != 45:
        raise ValueError('The export is defined for SH degree 3 (45 rest coefficients)')
    rows = np.concatenate([means, np.zeros((n, 3), np.float32), f_dc, f_rest, opacities.reshape(n, 1), scales, quats], axis=1)
    rows = np.ascontiguousarray(rows, dtype='<f4')
    if rows.shape[1] != len(PLY_PROPERTIES) or not np.isfinite(rows).all():
        raise ValueError('Gaussian export is not finite or not the declared layout')
    return rows


def write_ply(fd, rows):
    """Write header + rows to an already-open, precreated, empty file descriptor; fsync. Returns bytes written."""
    raw = ply_header(rows.shape[0])
    total = 0
    for block in (raw, memoryview(rows).cast('B')):
        offset = 0
        while offset < len(block):
            written = os.write(fd, block[offset:offset + (1 << 24)])
            if written <= 0:
                raise OSError('short PLY write')
            offset += written
        total += len(block)
    os.fsync(fd)
    return total


def read_ply(path, maximum):
    """Strict reader for exactly this layout: returns (count, rows as a read-only memory map)."""
    size = os.stat(path).st_size
    if size > maximum:
        raise ValueError('PLY exceeds its bound')
    with open(path, 'rb') as f:
        head = f.read(65536)
    end = head.find(b'end_header\n')
    if end < 0:
        raise ValueError('PLY header missing')
    header = head[:end + len(b'end_header\n')]
    lines = header.decode('ascii').split('\n')
    if lines[:2] != ['ply', 'format binary_little_endian 1.0'] or not lines[2].startswith('element vertex '):
        raise ValueError('PLY is not the declared binary layout')
    count = int(lines[2].split()[2])
    if header != ply_header(count):
        raise ValueError('PLY properties differ from the declared layout')
    if size != len(header) + count * 4 * len(PLY_PROPERTIES):
        raise ValueError('PLY byte length differs from its vertex count')
    rows = np.memmap(path, dtype='<f4', mode='r', offset=len(header), shape=(count, len(PLY_PROPERTIES)))
    return count, rows


def psnr(pred, target):
    mse = max(float(np.mean((pred.astype(np.float64) - target.astype(np.float64)) ** 2)), 1e-12)
    return 10.0 * math.log10(1.0 / mse)
