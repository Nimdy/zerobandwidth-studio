"""Q2 closed generator: f5-q2-box-renderer/v1.

Numpy/PIL ray-AABB box. No Blender. No Lane B package import.
Rendered PNG corpus lives in a qualification archive, never in git.
"""
import hashlib
import json
import math
import pathlib
import numpy as np
from PIL import Image
from spatial_math import camera_matrices, compute_coverage, unproject

GENERATOR_ID = 'f5-q2-box-renderer/v1'
FIXTURE_ID = 'f5-q2-elevated-correlated-albedo/v1'
ADMISSION_SCHEMA = 'forensic-q2-generator-camera-admission/v1'
DATASET_SCHEMA = 'forensic-spatial-q2-generator-dataset/v1'
CAMERA_CASE = 'elevated-two-band'
WIDTH, HEIGHT = 512, 384
FX = FY = 430.0
CX, CY = 256.0, 192.0
LOOK_AT = np.array([0.0, 0.0, 2.5], np.float64)
DISTANCE = 5.0
BACKGROUND_U8 = np.array([18, 18, 18], np.uint8)
BACKGROUND = (18.0 / 255.0, 18.0 / 255.0, 18.0 / 255.0)
AABB_MIN = np.array([-2.0, -1.25, 0.5], np.float64)
AABB_MAX = np.array([2.0, 1.25, 4.5], np.float64)
WOOD = np.array([0.55, 0.35, 0.18], np.float64)
GROUT = np.array([0.62, 0.62, 0.58], np.float64)
PAINT = np.array([0.22, 0.38, 0.55], np.float64)
LIGHT = np.array([0.0, 1.0, 0.2], np.float64)
LIGHT = LIGHT / np.linalg.norm(LIGHT)
SEED = 7
TRAIN = (0, 1, 3, 4, 8, 9, 10, 11)
VALIDATION = (6,)
HELD_OUT = (2, 5, 7)
SPLIT_NAME = {i: 'train' for i in TRAIN}
SPLIT_NAME.update({i: 'validation' for i in VALIDATION})
SPLIT_NAME.update({i: 'held-out' for i in HELD_OUT})
CAMERAS = (
    (0, 'train', -45.0, 0.0, 'in-hull'),
    (1, 'train', -15.0, 0.0, 'in-hull'),
    (2, 'held-out', 0.0, 0.0, 'near-hull'),
    (3, 'train', 15.0, 0.0, 'in-hull'),
    (4, 'train', 30.0, 0.0, 'in-hull'),
    (5, 'held-out', 0.0, 25.0, 'in-hull'),
    (6, 'validation', 60.0, 0.0, 'extra-arc'),
    (7, 'held-out', 75.0, 0.0, 'extra-arc'),
    (8, 'train', -45.0, 25.0, 'in-hull'),
    (9, 'train', -15.0, 25.0, 'in-hull'),
    (10, 'train', 15.0, 25.0, 'in-hull'),
    (11, 'train', 30.0, 25.0, 'in-hull'),
)
PINNED_CENTERS = {
    0: (-3.535533905933, 0.000000000000, -1.035533905933),
    1: (-1.294095225513, 0.000000000000, -2.329629131445),
    2: (0.000000000000, 0.000000000000, -2.500000000000),
    3: (1.294095225513, 0.000000000000, -2.329629131445),
    4: (2.500000000000, 0.000000000000, -1.830127018922),
    5: (0.000000000000, -2.113091308703, -2.031538935183),
    6: (4.330127018922, 0.000000000000, 0.000000000000),
    7: (4.829629131445, 0.000000000000, 1.205904774487),
    8: (-3.204281910279, -2.113091308703, -0.704281910279),
    9: (-1.172848580049, -2.113091308703, -1.877130490328),
    10: (1.172848580049, -2.113091308703, -1.877130490328),
    11: (2.265769467592, -2.113091308703, -1.424427836107),
}
FACE_NAMES = {0: ('x-', 'x+'), 1: ('y-', 'y+'), 2: ('z-', 'z+')}


def _as_list(value):
    return [float(x) for x in np.asarray(value, np.float64).reshape(-1)]


def _matrix(value):
    array = np.asarray(value, np.float64)
    return [[float(array[i, j]) for j in range(array.shape[1])] for i in range(array.shape[0])]


def file_sha256(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def construct_camera(azimuth_deg, elevation_deg, pin=None):
    theta = math.radians(float(azimuth_deg))
    phi = math.radians(float(elevation_deg))
    offset = DISTANCE * np.array([
        math.sin(theta) * math.cos(phi),
        -math.sin(phi),
        -math.cos(theta) * math.cos(phi),
    ], np.float64)
    center = LOOK_AT + offset
    if pin is not None:
        pinned = np.asarray(pin, np.float64)
        if np.linalg.norm(center - pinned) > 1e-6:
            raise ValueError('Q2 camera center disagrees with the frozen pin')
        center = pinned
    zaxis = LOOK_AT - center
    zaxis = zaxis / np.linalg.norm(zaxis)
    xaxis = np.cross(np.array([0.0, 1.0, 0.0], np.float64), zaxis)
    n = np.linalg.norm(xaxis)
    if n <= 1e-12:
        raise ValueError('Q2 camera x-axis is degenerate')
    xaxis = xaxis / n
    yaxis = np.cross(zaxis, xaxis)
    rotation = np.stack([xaxis, yaxis, zaxis])
    translation = -rotation @ center
    if abs(float(np.linalg.det(rotation)) - 1.0) > 1e-8:
        raise ValueError('Q2 rotation changes handedness')
    if not np.allclose(rotation @ rotation.T, np.eye(3), atol=1e-8, rtol=0):
        raise ValueError('Q2 rotation is not orthonormal')
    if not np.allclose(center, -rotation.T @ translation, atol=1e-8, rtol=0):
        raise ValueError('Q2 center disagrees with -R^T t')
    camera = {
        'model': 'PINHOLE',
        'params': [FX, FY, CX, CY],
        'worldToCameraR': _matrix(rotation),
        'worldToCameraT': _as_list(translation),
        'center': _as_list(center),
    }
    camera_matrices(camera)
    return camera


def construct_all_cameras():
    cameras = []
    for ordinal, split, azimuth, elevation, expected in CAMERAS:
        camera = construct_camera(azimuth, elevation, PINNED_CENTERS[ordinal])
        cameras.append({
            'ordinal': ordinal,
            'split': split,
            'azimuthDeg': float(azimuth),
            'elevationDeg': float(elevation),
            'designExpectedClass': expected,
            'width': WIDTH,
            'height': HEIGHT,
            'image': f'frames/frame-{ordinal:03d}.png',
            **camera,
        })
    return cameras


def albedo(point, face):
    colors = albedo_vec(np.asarray(point, np.float64).reshape(1, 3), np.array([face], object))
    return colors[0]


def albedo_vec(points, faces):
    points = np.asarray(points, np.float64)
    i = np.floor(points[:, 0] / 0.25 + 1e-12).astype(np.int64)
    j = np.floor(points[:, 1] / 0.25 + 1e-12).astype(np.int64)
    k = np.floor(points[:, 2] / 0.25 + 1e-12).astype(np.int64)
    wood = ((i + j + k) % 2) == 0
    colors = np.where(wood[:, None], WOOD, GROUT)
    zplus = np.fromiter((face == 'z+' for face in faces), dtype=bool, count=len(faces))
    paint = zplus & (np.abs(points[:, 2] - AABB_MAX[2]) <= 1e-9)
    paint &= ((np.floor(points[:, 0] / 0.5 + 1e-12).astype(np.int64) + np.floor(points[:, 1] / 0.5 + 1e-12).astype(np.int64)) % 2) == 0
    colors[paint] = PAINT
    return colors


def _ray_aabb(origins, directions):
    tmin = np.full(origins.shape[0], -np.inf, np.float64)
    tmax = np.full(origins.shape[0], np.inf, np.float64)
    miss = np.zeros(origins.shape[0], bool)
    for axis in range(3):
        d = directions[:, axis]
        o = origins[:, axis]
        parallel = np.abs(d) < 1e-15
        inside = (o >= AABB_MIN[axis]) & (o <= AABB_MAX[axis])
        miss |= parallel & ~inside
        safe = np.where(parallel, 1.0, d)
        t1 = (AABB_MIN[axis] - o) / safe
        t2 = (AABB_MAX[axis] - o) / safe
        ta = np.minimum(t1, t2)
        tb = np.maximum(t1, t2)
        tmin = np.where(parallel, tmin, np.maximum(tmin, ta))
        tmax = np.where(parallel, tmax, np.minimum(tmax, tb))
        miss |= (~parallel) & (tmax < tmin)
    inside_origin = (tmin < 0) & (tmax > 0)
    hit_t = np.where(inside_origin, tmax, tmin)
    hit = (~miss) & np.isfinite(hit_t) & (hit_t > 1e-8)
    points = origins + hit_t[:, None] * directions
    return hit, points, hit_t


def _face_and_normal(points, hit):
    names = np.empty(len(points), object)
    names[:] = ''
    normals = np.zeros_like(points)
    for axis in range(3):
        lo = np.abs(points[:, axis] - AABB_MIN[axis]) <= 1e-6
        hi = np.abs(points[:, axis] - AABB_MAX[axis]) <= 1e-6
        lo &= hit
        hi &= hit
        names[lo] = FACE_NAMES[axis][0]
        names[hi] = FACE_NAMES[axis][1]
        normals[lo, axis] = -1.0
        normals[hi, axis] = 1.0
    return names, normals


def render_frame(camera):
    camera_matrices(camera)
    uu, vv = np.meshgrid(np.arange(WIDTH, dtype=np.float64) + 0.5, np.arange(HEIGHT, dtype=np.float64) + 0.5)
    pixels = np.column_stack([uu.reshape(-1), vv.reshape(-1)])
    world = unproject(camera, pixels, np.ones(len(pixels), np.float64))
    origins = np.broadcast_to(np.asarray(camera['center'], np.float64), world.shape).copy()
    directions = world - origins
    norms = np.linalg.norm(directions, axis=1)
    if np.any(norms <= 0):
        raise ValueError('Q2 ray direction is degenerate')
    directions = directions / norms[:, None]
    hit, points, _ = _ray_aabb(origins, directions)
    faces, normals = _face_and_normal(points, hit)
    rgb = np.broadcast_to(np.asarray(BACKGROUND, np.float64), (len(pixels), 3)).copy()
    if hit.any() and any(not face for face in faces[hit]):
        raise ValueError('Q2 hit lacks an AABB face')
    if hit.any():
        shade = np.clip(normals[hit] @ LIGHT, 0.0, None)
        colors = albedo_vec(points[hit], faces[hit])
        rgb[hit] = np.clip(colors * (0.15 + 0.85 * shade[:, None]), 0.0, 1.0)
    quantized = np.rint(rgb * 255.0).astype(np.uint8).reshape(HEIGHT, WIDTH, 3)
    quantized[~hit.reshape(HEIGHT, WIDTH)] = BACKGROUND_U8
    return quantized


def coverage_frames(cameras):
    frames = []
    for row in cameras:
        frames.append({
            'frameId': str(row['ordinal']),
            'split': row['split'],
            'camera': {k: row[k] for k in ('model', 'params', 'worldToCameraR', 'worldToCameraT', 'center')},
        })
    return frames


def expected_coverage(cameras):
    coverage = compute_coverage(coverage_frames(cameras))
    by_ordinal = {}
    for row in coverage['perFrame']:
        ordinal = int(row['frameId'])
        by_ordinal[ordinal] = {
            'split': row['split'],
            'coverageClass': row['coverageClass'],
            'dHullOverB': row['dHullOverB'],
            'minAngleDegToTrain': row['minAngleDegToTrain'],
            'designExpectedClass': next(item[4] for item in CAMERAS if item[0] == ordinal),
        }
    return {
        'schema': 'forensic-spatial-coverage/v2',
        'baseline': coverage['baseline'],
        'elevationDiversity': coverage['elevationDiversity'],
        'sceneScale': coverage['sceneScale'],
        'perOrdinal': by_ordinal,
        'g4InterpolableOrdinals': [2, 5],
        'g4ScoresOrdinalsRegardlessOfClass': True,
        'extraArcHeldOutOrdinal': 7,
    }


def scene_document():
    return {
        'schema': 'f5-q2-scene/v1',
        'fixtureId': FIXTURE_ID,
        'generatorId': GENERATOR_ID,
        'aabb': {'x': [-2.0, 2.0], 'y': [-1.25, 1.25], 'z': [0.5, 4.5]},
        'lookAt': [0.0, 0.0, 2.5],
        'distance': DISTANCE,
        'background': list(BACKGROUND),
        'backgroundUint8': [18, 18, 18],
        'light': _as_list(LIGHT),
        'albedo': {'WOOD': _as_list(WOOD), 'GROUT': _as_list(GROUT), 'PAINT': _as_list(PAINT)},
        'intrinsics': {'fx': FX, 'fy': FY, 'cx': CX, 'cy': CY},
        'width': WIDTH,
        'height': HEIGHT,
        'seed': SEED,
        'authority': 'GENERATOR_GROUND_TRUTH',
        'trainingAuthorized': False,
        'masks': [],
        'coordinateSystem': 'opencv-optical-axis-z/v1',
    }


def split_document():
    return {
        'schema': 'f5-q2-split/v1',
        'fixtureId': FIXTURE_ID,
        'train': list(TRAIN),
        'validation': list(VALIDATION),
        'heldOut': list(HELD_OUT),
        'trainingAuthorized': False,
        'admissionSchema': ADMISSION_SCHEMA,
        'cameraCase': CAMERA_CASE,
    }


def _dump(path, value):
    path = pathlib.Path(path)
    data = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def write_fixture(destination, generator_source_sha256):
    """Materialize the Q2 PNG corpus and freeze identity. Not a train."""
    root = pathlib.Path(destination)
    root.mkdir(parents=True, exist_ok=True)
    frames_dir = root / 'frames'
    frames_dir.mkdir(exist_ok=True)
    cameras = construct_all_cameras()
    frame_hashes = {}
    for row in cameras:
        rgb = render_frame({k: row[k] for k in ('model', 'params', 'worldToCameraR', 'worldToCameraT', 'center')})
        path = root / row['image']
        Image.fromarray(rgb, 'RGB').save(path, format='PNG')
        frame_hashes[row['image']] = file_sha256(path)
        row['sha256'] = frame_hashes[row['image']]
        row['byteLength'] = path.stat().st_size
    coverage = expected_coverage(cameras)
    hashes = {
        'SCENE.json': _dump(root / 'SCENE.json', scene_document()),
        'cameras.json': _dump(root / 'cameras.json', {
            'schema': 'f5-q2-cameras/v1',
            'fixtureId': FIXTURE_ID,
            'generatorId': GENERATOR_ID,
            'authority': 'GENERATOR_GROUND_TRUTH',
            'trainingAuthorized': False,
            'frames': cameras,
        }),
        'split.json': _dump(root / 'split.json', split_document()),
        'coverage-expected.json': _dump(root / 'coverage-expected.json', coverage),
    }
    hashes.update(frame_hashes)
    sums = '\n'.join(f'{digest}  {name}' for name, digest in sorted(hashes.items())) + '\n'
    (root / 'SHA256SUMS').write_text(sums, encoding='utf-8')
    hashes['SHA256SUMS'] = hashlib.sha256(sums.encode()).hexdigest()
    freeze = {
        'schema': 'forensic-q2-fixture-freeze/v1',
        'fixtureId': FIXTURE_ID,
        'generatorId': GENERATOR_ID,
        'generatorSha256': generator_source_sha256,
        'rendererIdentity': GENERATOR_ID,
        'admissionSchema': ADMISSION_SCHEMA,
        'datasetSchema': DATASET_SCHEMA,
        'cameraCase': CAMERA_CASE,
        'authority': 'GENERATOR_GROUND_TRUTH',
        'trainingAuthorized': False,
        'split': {'train': list(TRAIN), 'validation': list(VALIDATION), 'heldOut': list(HELD_OUT)},
        'background': list(BACKGROUND),
        'seed': SEED,
        'width': WIDTH,
        'height': HEIGHT,
        'frameHashes': frame_hashes,
        'fileHashes': hashes,
        'expectedCoverageClasses': {str(k): v['coverageClass'] for k, v in coverage['perOrdinal'].items()},
        'designExpectedClasses': {str(item[0]): item[4] for item in CAMERAS},
        'g4InterpolableOrdinals': [2, 5],
        'g4MinimumMeanIncludedSsim': 0.80,
        'immutableAfterFirstTrain': True,
        'limitations': [
            'Q2 is a qualification fixture construction, not a 3DGS research campaign.',
            'Albedo may not be retouched after seeing results.',
            'Generator cameras are GENERATOR_GROUND_TRUTH; production cameras remain F4_SOLVED.',
        ],
    }
    freeze['freezeSha256'] = hashlib.sha256(json.dumps(
        {k: v for k, v in freeze.items() if k != 'freezeSha256'},
        sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False,
    ).encode()).hexdigest()
    _dump(root / 'FREEZE.json', freeze)
    return freeze
