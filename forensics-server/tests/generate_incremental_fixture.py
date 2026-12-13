"""textured-object-ring/v1: deterministic qualification renders for scene-geometry-incremental. Never imported by an analyzer.

Opaque textured boxes on a tiled ground, seen by a ring of pinhole cameras (360 degrees), or by two arcs around
two object groups that share no surface (two components). Rendering reuses the F4 fixture renderer's exact
ray/plane visibility. The render focal length is 1.2 x the larger image side, so F4's assumed intrinsics are
exact and the comparison is not biased against F4. Ground truth never enters a solver input.
"""
import hashlib
import math
import pathlib
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from generate_geometry_fixture import look_at, render  # noqa: E402

IDENTITY = 'textured-object-ring/v1'


def blocks(seed, cells):
    """512x512 texture of `cells` x `cells` random colour blocks with dark edges, nearest-upscaled (renderer samples 512)."""
    rng = np.random.default_rng(seed)
    base = rng.integers(20, 236, (cells, cells, 3), dtype=np.uint8)
    values = np.asarray(Image.fromarray(base).resize((512, 512), Image.Resampling.NEAREST)).copy()
    step = 512 // cells
    values[::step, :, :] = 8
    values[:, ::step, :] = 8
    return values


def box(x, z, w, h, d, seed, offset=(0., 0.)):
    """Five visible faces of a box standing on the ground (world y points down, ground at y = 0)."""
    x += offset[0];z += offset[1]
    faces = [([x, -h, z], [w, 0, 0], [0, 0, d]), ([x, -h, z], [w, 0, 0], [0, h, 0]), ([x, -h, z + d], [w, 0, 0], [0, h, 0]),
             ([x, -h, z], [0, 0, d], [0, h, 0]), ([x + w, -h, z], [0, 0, d], [0, h, 0])]
    return [(np.array(o, float), np.array(u, float), np.array(v, float), blocks(seed * 7 + k, 12)) for k, (o, u, v) in enumerate(faces)]


def group(seed, offset=(0., 0.)):
    quads = []
    for k in range(8):
        for m in range(8):
            quads.append((np.array([-4. + k + offset[0], 0., -4. + m + offset[1]]), np.array([1., 0., 0.]), np.array([0., 0., 1.]), blocks(seed * 1000 + k * 8 + m, 6)))
    for n, (x, z, w, h, d) in enumerate([(-1.6, -1.2, 1.4, 1.6, 1.1), (.4, -.3, 1.1, 2.4, 1.0), (-.6, 1.1, 1.8, .9, 1.2), (1.5, 1.4, .8, 1.3, .8), (-2.6, .6, .7, 1.1, .9)]):
        quads += box(x, z, w, h, d, seed * 100 + n, offset)
    return quads


def ring_cameras(count, radius=7., height=2.6, start=0., sweep=360., target=(0., -.7, 0.), offset=(0., 0.)):
    rows = []
    for i in range(count):
        angle = math.radians(start + sweep * i / (count if sweep >= 360 else max(1, count - 1)))
        center = np.array([offset[0] + radius * math.sin(angle), -height, offset[1] - radius * math.cos(angle)])
        r = look_at(center, np.array(target) + [offset[0], 0., offset[1]])
        rows.append({'worldToCameraR': r.tolist(), 'worldToCameraT': (-r @ center).tolist(), 'center': center.tolist()})
    return rows


def generate(case='ring', count=24, width=640, height=480):
    """Returns (images, truth). truth rows carry ordinal, pose and the exact intrinsics used to render."""
    focal = 1.2 * max(width, height)
    if case == 'ring':
        quads = group(1);cams = ring_cameras(count)
    elif case == 'two-clusters':
        half = count // 2
        quads = group(1, (-40., 0.)) + group(2, (40., 0.))
        cams = ring_cameras(half, start=-60, sweep=120, offset=(-40., 0.)) + ring_cameras(count - half, start=-60, sweep=120, offset=(40., 0.))
    else: raise ValueError('unknown case')
    images = [];truth = []
    for i, cam in enumerate(cams):
        rgb = render(quads, np.array(cam['center']), np.array(cam['worldToCameraR']), focal, width, height)
        images.append(rgb)
        truth.append({'ordinal': i, **cam, 'intrinsics': {'model': 'PINHOLE', 'width': width, 'height': height, 'params': [focal, focal, width / 2, height / 2]}})
    return images, truth


def frame_uuid(kind, index):
    digest = hashlib.sha256(('%s:%s:%d' % (IDENTITY, kind, index)).encode()).hexdigest()
    return '%s-%s-4%s-8%s-%s' % (digest[:8], digest[8:12], digest[13:16], digest[17:20], digest[20:32])


def source_identity(index, sha, width, height):
    """The exact F4 frame identity shape, with fixture-local identities. The PNG stands in for both native and display."""
    receipt = frame_uuid('receipt', index)
    return {'id': '%s:0' % receipt, 'sourceEvidenceId': frame_uuid('evidence', index), 'receiptId': receipt, 'streamIndex': 0, 'decodedOrdinal': 0,
            'pts': '0', 'timeBaseNumerator': '1', 'timeBaseDenominator': '1', 'nativeSha256': sha, 'displaySha256': sha,
            'nativeArtifactId': frame_uuid('native', index), 'displayArtifactId': frame_uuid('display', index), 'width': width, 'height': height,
            'bitDepth': 8, 'nativePixelFormat': 'rgb24', 'decoderBuild': '0' * 64, 'conversionPath': ['fixture: %s render, not a camera' % IDENTITY],
            'displayConversion': [], 'statistics': {}, 'inputOrder': index}


def incremental_request(rows, width, height, **policy):
    from incremental_policy import DEFAULT_POLICY
    frames = []
    for index, (path, sha) in enumerate(rows):
        s = source_identity(index, sha, width, height)
        frames.append({'id': s['id'], 'sourceKind': 'photo-normalization', 'sourceIdentity': s, 'masks': [], 'prior': None, 'rejectionReasons': []})
    return {'action': 'incremental', 'policy': {**DEFAULT_POLICY, **policy}, 'frames': frames, 'calibration': None}, {sha: str(path) for path, sha in rows}


def f4_frames(rows, width, height):
    """F4 selection frames (selected, unmasked) for the same PNGs."""
    return [{**source_identity(index, sha, width, height), 'selected': True, 'masks': [], 'rejectionReasons': []} for index, (path, sha) in enumerate(rows)]


def write(directory, images):
    """PNG files by index; returns [(path, sha256)]."""
    directory = pathlib.Path(directory);rows = []
    for i, rgb in enumerate(images):
        path = directory / ('view-%02d.png' % i)
        Image.fromarray(rgb).save(path, format='PNG', optimize=False, compress_level=6)
        rows.append((path, hashlib.sha256(path.read_bytes()).hexdigest()))
    return rows
