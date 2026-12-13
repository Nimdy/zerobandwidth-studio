"""DA3-BASE provider: our own pre- and post-processing around the network, output in recon-eval-reconstruction/v1.

NumPy only (Pillow, imported lazily, reads and resizes the input photographs). Torch and the DA3 network live in
`da3_network.py`, which this module never imports, so everything here is testable without a forward pass.

What the output claims, and what it does not:
- method id `learned-estimate/da3-base@<weights revision>`: a learned estimate, not a measurement and not a solved
  geometry;
- relative scale: depth and camera translation share one arbitrary unit per run; no physical dimension is claimed;
- confidence: "model output, not a calibrated probability".

Conventions: world-to-camera `x = R X + t` (OpenCV: x right, y down, z forward), as DA3's camera decoder returns after
`affine_inverse`. DA3 places the principal point at W/2, H/2 of the processed image (corner-origin pixel convention);
the recon-eval harness uses integer pixel centres (COLMAP), so intrinsics are scaled back to source pixels and shifted
by -0.5. Depth is camera-z, resampled to the source size with half-pixel-centred bilinear interpolation.
"""
from __future__ import annotations

import hashlib
import json
import pathlib

import numpy as np

PROCESS_RES = 504  # DA3's documented default process_res ("upper_bound_resize": the longest side becomes 504)
PATCH = 14         # DinoV2 patch size; both processed sides are multiples of it
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], np.float32)
REF_VIEW_STRATEGY = 'first'  # DA3's own benchmark setting (utils/constants.py EVAL_REF_VIEW_STRATEGY), fixed
RECON_SCHEMA = 'recon-eval-reconstruction/v1'
SOURCE_SCHEMA = 'da3-base-provider/v1'
RECEIPT_SCHEMA = 'da3-base-provider-receipt/v1'
APPROVAL_SCHEMA = 'da3-gpu-approval/v1'
METHOD_FAMILY = 'learned-estimate/da3-base'
CONFIDENCE_LABEL = 'model output, not a calibrated probability'
SCALE = 'relative'
SCALE_SOURCE = ('DA3-BASE predicts depth and camera translation in one shared, arbitrary unit per run: relative scale. '
                'No physical dimension is claimed.')
MAX_ROTATION_DEVIATION = 1e-3
IMAGES_ONLY = 'images-only'
ARTIFACTS_SCHEMA = 'da3-base-artifacts/v1'

# The one way the network is called, and the only outputs a run keeps (network key -> provider key). Everything else
# the network returns is never read. `use_ray_pose=False` sends the cameras through the camera decoder, and DA3 then
# deletes the auxiliary ray outputs (model/da3.py:141-144, 215-221).
FORWARD_OPTIONS = {'export_feat_layers': [], 'infer_gs': False, 'use_ray_pose': False}
RETAINED_OUTPUTS = (('depth', 'depth'), ('depth_conf', 'conf'), ('extrinsics', 'extrinsics'), ('intrinsics', 'intrinsics'))

# Six parameter names the published DA3-BASE checkpoint (f4a6c9b3) does not carry. They are not missing values: DualDPT
# builds ONE LayerNorm and puts it into all four auxiliary projections (model/dualdpt.py:132-150), so
# output_conv2_aux.{0,1,2,3}.2 are a single module; the checkpoint stores that shared tensor once, under level 0, and
# loading it fills all four names. `load_weights` refuses unless each absent name is the very tensor of its level-0
# twin. That LayerNorm feeds only the auxiliary ray outputs, which DA3 deletes on this path
# (docs/FORENSICS_RECONSTRUCTION_DA3.md, "The six absent checkpoint names").
AUX_PROJECTION_PREFIX = 'head.scratch.output_conv2_aux.'
KNOWN_ABSENT = tuple('%s%d.2.%s' % (AUX_PROJECTION_PREFIX, level, p) for level in (1, 2, 3) for p in ('weight', 'bias'))
ABSENT_ALIAS_OF = {name: '%s0.2.%s' % (AUX_PROJECTION_PREFIX, name.rsplit('.', 1)[1]) for name in KNOWN_ABSENT}
KNOWN_ABSENT_NOTE = ('names absent from the published checkpoint because their tensors are shared: DualDPT uses one LayerNorm '
                     'in all four auxiliary projections, stored once under level 0; each absent name was verified to be the '
                     'same tensor as its level-0 twin, which the checkpoint loads. That LayerNorm feeds only the auxiliary '
                     'ray outputs, which this path discards')

ARTIFACT_MEANINGS = {
    'raw/': 'the network outputs this run keeps, exactly as returned (processed size, float32, batch dimension removed); '
            'sha256 over them (raw_digest) is the document\'s sourceSha256',
    'depth/': 'camera-z depth in the run\'s own relative unit, resampled to the source size',
    'confidence/': 'model output, not a calibrated probability, resampled to the source size',
    'cameras/': 'per view, in frameOrder: world-to-camera R (nearest proper rotation), t, and PINHOLE K in source pixels',
    'geometry/': 'derived, not a network output: every source pixel\'s depth back-projected through its camera into this '
                 'run\'s DA3 world frame (relative scale)',
}


def retained(out, to_array) -> dict:
    """The four outputs a run keeps, converted by `to_array` (which removes the batch dimension)."""
    return {mine: to_array(out[theirs]) for theirs, mine in RETAINED_OUTPUTS}


def run_network(model, x, to_array) -> dict:
    """The single network call of a run: images only (no poses, no intrinsics), FORWARD_OPTIONS, retained outputs only."""
    out = model(x, None, None, ref_view_strategy=REF_VIEW_STRATEGY, **FORWARD_OPTIONS)
    return retained(out, to_array)


class ProviderRefusal(Exception):
    """A request the provider will not run (unapproved, wrong hash, leaked evaluation data, unsupported condition)."""


def method_id(revision: str) -> str:
    if not revision or not all(c in '0123456789abcdef' for c in revision):
        raise ProviderRefusal('the weights revision must be a hex commit id')
    return '%s@%s' % (METHOD_FAMILY, revision)


def sha256_file(path) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def verify_file(path, expected_sha256: str, expected_bytes: int | None = None, what: str = 'file') -> str:
    path = pathlib.Path(path)
    if not path.is_file():
        raise ProviderRefusal('%s is missing: %s' % (what, path))
    if expected_bytes is not None and path.stat().st_size != expected_bytes:
        raise ProviderRefusal('%s is %d bytes, locked %d' % (what, path.stat().st_size, expected_bytes))
    actual = sha256_file(path)
    if actual != expected_sha256:
        raise ProviderRefusal('%s sha256 %s, locked %s' % (what, actual, expected_sha256))
    return actual


# ------------------------------------------------------------------------------------------------ approval

def check_approval(path, plan_sha: str, set_name: str, condition: str) -> dict:
    """A forward pass needs the owner's recorded approval for this plan, set and condition. An agent never writes it."""
    if not path:
        raise ProviderRefusal('no approval record: a DA3 forward pass needs the owner\'s separate approval')
    p = pathlib.Path(path)
    if not p.is_file():
        raise ProviderRefusal('approval record %s does not exist' % p)
    value = json.loads(p.read_text())
    if value.get('schema') != APPROVAL_SCHEMA:
        raise ProviderRefusal('not a %s record' % APPROVAL_SCHEMA)
    if not str(value.get('approvedBy') or '').strip() or not str(value.get('date') or '').strip():
        raise ProviderRefusal('the approval record names no approver or date')
    if value.get('planSha256') != plan_sha:
        raise ProviderRefusal('the approval is for another plan')
    if set_name not in (value.get('sets') or []) or condition not in (value.get('conditions') or []):
        raise ProviderRefusal('the approval does not cover set %s, condition %s' % (set_name, condition))
    return value


# ------------------------------------------------------------------------------------------------ plan and inputs

def plan_condition_kind(plan: dict, condition: str) -> str:
    raw = plan.get('conditions') or plan.get('arms') or {}
    if condition not in raw:
        raise ProviderRefusal('condition %s is not declared in the plan' % condition)
    c = raw[condition]
    return c.get('kind') or ('published-calibration' if c.get('calibration') else IMAGES_ONLY)


def require_images_only(plan: dict, condition: str) -> None:
    kind = plan_condition_kind(plan, condition)
    if kind != IMAGES_ONLY:
        raise ProviderRefusal('DA3-BASE runs the images-only condition only. It accepts intrinsics solely together with '
                              'extrinsics (camera encoder), and supplying poses would leak evaluation data; condition %s '
                              'is %s' % (condition, kind))


def plan_inputs(plan: dict, set_name: str):
    entries = plan['sets'].get(set_name)
    if not entries:
        raise ProviderRefusal('the plan has no set %s' % set_name)
    out = []
    for e in sorted(entries, key=lambda e: e['index']):
        file = e['file']
        parts = pathlib.PurePosixPath(file).parts
        if 'evaluation' in parts or not parts or parts[0] != 'inputs' or '..' in parts:
            raise ProviderRefusal('%s is not a method input (only inputs/ may reach the network)' % file)
        out.append({'key': e.get('key', e.get('timestamp')), 'file': file, 'sha256': e['sha256']})
    held = {h.get('key', h.get('timestamp')) for h in plan.get('heldOut', [])}
    leaked = held & {v['key'] for v in out}
    if leaked:
        raise ProviderRefusal('held-out frames are in the input set: %s' % sorted(leaked)[:4])
    return out


def read_rgb(path) -> np.ndarray:
    from PIL import Image  # lazily: tests of the post-processing need no image library
    with Image.open(path) as im:
        return np.asarray(im.convert('RGB'), dtype=np.uint8).copy()


def load_inputs(dataset, inputs):
    """[(entry, HxWx3 uint8)] with each file's sha256 checked against the frozen plan."""
    dataset = pathlib.Path(dataset)
    views = []
    for e in inputs:
        path = dataset / e['file']
        verify_file(path, e['sha256'], what='input %s' % e['key'])
        views.append((e, read_rgb(path)))
    return views


# ------------------------------------------------------------------------------------------------ pre-processing

def processing_size(width: int, height: int, res: int = PROCESS_RES, patch: int = PATCH):
    """(w, h) after DA3's upper-bound resize and nearest-multiple-of-patch rounding."""
    longest = max(width, height)
    if longest == res:
        w, h = width, height
    else:
        s = res / float(longest)
        w, h = max(1, int(round(width * s))), max(1, int(round(height * s)))

    def nearest(x):
        down = (x // patch) * patch
        up = down + patch
        return max(patch, up if abs(up - x) <= abs(x - down) else down)

    return nearest(w), nearest(h)


def resize_rgb(rgb: np.ndarray, size) -> np.ndarray:
    """Our own resize: Pillow BOX (area average) when shrinking, BICUBIC when growing; one step to the final size."""
    from PIL import Image
    h, w = rgb.shape[:2]
    if (w, h) == tuple(size):
        return rgb
    shrinking = size[0] <= w and size[1] <= h
    method = Image.Resampling.BOX if shrinking else Image.Resampling.BICUBIC
    return np.asarray(Image.fromarray(rgb).resize(tuple(size), method), dtype=np.uint8)


def normalize(rgb: np.ndarray) -> np.ndarray:
    """HxWx3 uint8 -> 3xHxW float32, ImageNet mean/std (DA3's InputProcessor normalisation)."""
    x = rgb.astype(np.float32) / 255.0
    return np.ascontiguousarray(((x - IMAGENET_MEAN) / IMAGENET_STD).transpose(2, 0, 1))


def prepare(views, process_res: int = PROCESS_RES):
    """(N,3,H,W) float32 batch and per-view geometry. Every view must share one source size (one batch)."""
    sizes = {(rgb.shape[1], rgb.shape[0]) for _, rgb in views}
    if len(sizes) != 1:
        raise ProviderRefusal('the input photographs differ in size %s; one batch needs one size' % sorted(sizes))
    (w, h), = sizes
    pw, ph = processing_size(w, h, process_res)
    batch = np.stack([normalize(resize_rgb(rgb, (pw, ph))) for _, rgb in views])
    geometry = {'sourceSize': [w, h], 'processedSize': [pw, ph], 'scale': [pw / w, ph / h]}
    return batch, geometry


# ------------------------------------------------------------------------------------------------ post-processing

def resample_bilinear(a: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    """Half-pixel-centred bilinear resampling of a 2-D map (edge values clamp)."""
    in_h, in_w = a.shape
    ys = np.clip((np.arange(out_h) + 0.5) * (in_h / out_h) - 0.5, 0, in_h - 1)
    xs = np.clip((np.arange(out_w) + 0.5) * (in_w / out_w) - 0.5, 0, in_w - 1)
    y0, x0 = np.floor(ys).astype(int), np.floor(xs).astype(int)
    y1, x1 = np.minimum(y0 + 1, in_h - 1), np.minimum(x0 + 1, in_w - 1)
    wy, wx = (ys - y0)[:, None], (xs - x0)[None, :]
    a = a.astype(np.float64)
    top = a[y0][:, x0] * (1 - wx) + a[y0][:, x1] * wx
    bottom = a[y1][:, x0] * (1 - wx) + a[y1][:, x1] * wx
    return top * (1 - wy) + bottom * wy


def proper_rotation(R: np.ndarray):
    """Nearest proper rotation (SVD) and how far the input was from it."""
    U, _, Vt = np.linalg.svd(R)
    S = np.eye(3)
    if np.linalg.det(U @ Vt) < 0:
        S[2, 2] = -1
    Q = U @ S @ Vt
    return Q, float(np.abs(Q - R).max())


def intrinsics_to_source(K: np.ndarray, scale_xy) -> list:
    """PINHOLE [fx, fy, cx, cy] in source pixels (integer pixel centres) from DA3's processed-image K."""
    sx, sy = scale_xy
    return [float(K[0, 0] / sx), float(K[1, 1] / sy), float(K[0, 2] / sx - 0.5), float(K[1, 2] / sy - 0.5)]


def _views_first(a, n, what):
    """(N, ...) with the batch dimension already removed; a trailing singleton channel is dropped."""
    a = np.asarray(a)
    if a.ndim == 4 and a.shape[-1] == 1 and what in ('depth', 'confidence'):
        a = a[..., 0]
    if a.shape[0] != n:
        raise ProviderRefusal('%s has %d views, expected %d' % (what, a.shape[0], n))
    return a


def postprocess(raw: dict, geometry: dict, n: int):
    """Network output at processed resolution -> per-view source-resolution depth, confidence and camera."""
    pw, ph = geometry['processedSize']
    w, h = geometry['sourceSize']
    depth = _views_first(raw['depth'], n, 'depth').astype(np.float64)
    conf = _views_first(raw['conf'], n, 'confidence').astype(np.float64)
    ext = _views_first(raw['extrinsics'], n, 'extrinsics').astype(np.float64)
    K = _views_first(raw['intrinsics'], n, 'intrinsics').astype(np.float64)
    if depth.shape[1:] != (ph, pw) or conf.shape[1:] != (ph, pw):
        raise ProviderRefusal('depth/confidence are %s, the processed size is %dx%d' % (depth.shape[1:], pw, ph))
    if ext.shape[1:] not in ((3, 4), (4, 4)) or K.shape[1:] != (3, 3):
        raise ProviderRefusal('camera outputs have unexpected shapes %s, %s' % (ext.shape, K.shape))
    for name, a in (('depth', depth), ('confidence', conf), ('extrinsics', ext), ('intrinsics', K)):
        if not np.isfinite(a).all():
            raise ProviderRefusal('the network returned non-finite %s' % name)
    views = []
    for i in range(n):
        R, deviation = proper_rotation(ext[i, :3, :3])
        if deviation > MAX_ROTATION_DEVIATION:
            raise ProviderRefusal('view %d rotation is %.3g from a proper rotation' % (i, deviation))
        views.append({'worldToCameraR': R.tolist(), 'worldToCameraT': ext[i, :3, 3].tolist(), 'rotationDeviation': deviation,
                      'params': intrinsics_to_source(K[i], geometry['scale']),
                      'depth': resample_bilinear(depth[i], h, w).astype(np.float32),
                      'confidence': resample_bilinear(conf[i], h, w).astype(np.float32)})
    return views


def raw_digest(raw: dict) -> str:
    """sha256 over the raw network outputs (names, shapes, dtypes and bytes), the run's determinism key."""
    h = hashlib.sha256()
    for name in sorted(raw):
        a = np.ascontiguousarray(raw[name])
        h.update(('%s|%s|%s|' % (name, a.shape, a.dtype.str)).encode())
        h.update(a.tobytes())
    return h.hexdigest()


def backproject(depth: np.ndarray, params, R, t) -> np.ndarray:
    """(H, W, 3) float32 world points: camera-z depth at integer pixel centres through PINHOLE [fx, fy, cx, cy], then
    X = R^T (x - t) for the world-to-camera pose x = R X + t."""
    fx, fy, cx, cy = params
    h, w = depth.shape
    v, u = np.mgrid[0:h, 0:w].astype(np.float64)
    z = depth.astype(np.float64)
    cam = np.stack([(u - cx) / fx * z, (v - cy) / fy * z, z], -1)
    return ((cam - np.asarray(t, float)) @ np.asarray(R, float)).astype(np.float32)


def reconstruct(views, infer, *, revision: str, condition: str, set_name: str, repeat: int = 1, process_res: int = PROCESS_RES):
    """The whole provider path around one network call: prepare -> infer(batch) -> postprocess -> document.

    `infer` takes the (N,3,H,W) float32 batch and returns {depth, conf, extrinsics, intrinsics} at processed size.
    Returns (document, arrays, raw digest, geometry); `write_outputs` puts them on disk. The arrays are the complete
    result: the raw retained outputs, source-size depth and confidence, the cameras, and the back-projected geometry.
    `process_res` other than 504 is for the synthetic verification check only; `da3_cli.py run` never sets it."""
    batch, geometry = prepare(views, process_res)
    raw = infer(batch)
    digest = raw_digest(raw)
    per_view = postprocess(raw, geometry, len(views))
    w, h = geometry['sourceSize']
    frames, arrays = [], {}
    for name in sorted(raw):
        arrays['raw/%s.npy' % name] = np.ascontiguousarray(raw[name])
    arrays['cameras/worldToCameraR.npy'] = np.array([v['worldToCameraR'] for v in per_view], np.float64)
    arrays['cameras/worldToCameraT.npy'] = np.array([v['worldToCameraT'] for v in per_view], np.float64)
    arrays['cameras/intrinsics.npy'] = np.array([[[p[0], 0, p[2]], [0, p[1], p[3]], [0, 0, 1]] for p in (v['params'] for v in per_view)],
                                                np.float64)
    for (entry, _), v in zip(views, per_view):
        key = entry['key']
        arrays['depth/%s.npy' % key] = v['depth']
        arrays['confidence/%s.npy' % key] = v['confidence']
        arrays['geometry/%s.npy' % key] = backproject(v['depth'], v['params'], v['worldToCameraR'], v['worldToCameraT'])
        frames.append({'key': key, 'role': 'input',
                       'camera': {'model': 'PINHOLE', 'params': v['params'], 'width': w, 'height': h},
                       'worldToCameraR': v['worldToCameraR'], 'worldToCameraT': v['worldToCameraT'],
                       'depth': {'kind': 'camera-z', 'path': 'depth/%s.npy' % key, 'unit': 'relative (the run\'s own unit)'},
                       'confidence': {'label': CONFIDENCE_LABEL, 'path': 'confidence/%s.npy' % key},
                       'rotationDeviation': v['rotationDeviation']})
    document = {
        'schema': RECON_SCHEMA, 'methodId': method_id(revision), 'methodKind': 'learned-estimate', 'sourceSchema': SOURCE_SCHEMA,
        'condition': condition, 'set': set_name, 'repeat': repeat, 'scale': SCALE, 'scaleSource': SCALE_SOURCE,
        'confidenceLabel': CONFIDENCE_LABEL, 'inputFrames': [e['key'] for e, _ in views],
        'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': None,
                    'gauge': 'DA3\'s own world frame for this run (the reference view\'s camera); aligned to evaluation data only by the scorer'}],
        'processing': {'processRes': process_res, 'patch': PATCH, 'sourceSize': geometry['sourceSize'],
                       'processedSize': geometry['processedSize'], 'resize': 'Pillow BOX when shrinking, BICUBIC when growing, one step',
                       'normalisation': 'ImageNet mean/std', 'refViewStrategy': REF_VIEW_STRATEGY,
                       'depthResample': 'half-pixel-centred bilinear to source size',
                       'intrinsicsMapping': 'scaled to source pixels, principal point shifted by -0.5 (W/2 corner-origin -> integer pixel centres)'},
        'sourceSha256': digest, 'runRecord': None,
    }
    return document, arrays, digest, geometry


def _meaning(rel: str) -> str:
    for prefix, meaning in ARTIFACT_MEANINGS.items():
        if rel.startswith(prefix):
            return meaning
    raise ProviderRefusal('artifact %s has no recorded meaning' % rel)


def render_outputs(document: dict, arrays: dict, run_record: dict | None = None):
    """The exact bytes `write_outputs` puts on disk, without touching a filesystem: every array as its .npy bytes, then
    `artifacts.json` (sha256, bytes, shape, dtype and meaning of each file), then the recon-eval document, which names
    the manifest and its sha256. The governed GPU job keeps these bytes as they are.
    Returns ({relative name: .npy bytes}, artifacts.json bytes, reconstruction.json bytes,
    {reconstructionSha256, artifactsSha256})."""
    import io
    blobs, files = {}, {}
    for rel in sorted(arrays):
        a = arrays[rel]
        buffer = io.BytesIO()
        np.save(buffer, a, allow_pickle=False)
        blobs[rel] = buffer.getvalue()
        files[rel] = {'sha256': hashlib.sha256(blobs[rel]).hexdigest(), 'bytes': len(blobs[rel]), 'shape': list(a.shape),
                      'dtype': a.dtype.str, 'meaning': _meaning(rel)}
    manifest = {'schema': ARTIFACTS_SCHEMA, 'methodId': document['methodId'], 'condition': document['condition'],
                'set': document['set'], 'frameOrder': document['inputFrames'], 'rawOutputSha256': document['sourceSha256'],
                'files': files}
    manifest_raw = (json.dumps(manifest, indent=1) + '\n').encode()
    manifest_sha = hashlib.sha256(manifest_raw).hexdigest()
    document = dict(document, artifacts={'manifest': 'artifacts.json', 'sha256': manifest_sha})
    if run_record is not None:
        document['runRecord'] = run_record
    raw = (json.dumps(document, indent=1) + '\n').encode()
    return blobs, manifest_raw, raw, {'reconstructionSha256': hashlib.sha256(raw).hexdigest(), 'artifactsSha256': manifest_sha}


def write_outputs(out_dir, document: dict, arrays: dict, run_record: dict | None = None) -> dict:
    """Write every array (.npy), then `artifacts.json` (sha256, bytes, shape, dtype and meaning of each file), then the
    recon-eval document last, which names the manifest and its sha256. Never overwrites a run.
    Returns {reconstructionSha256, artifactsSha256}."""
    out = pathlib.Path(out_dir)
    if (out / 'reconstruction.json').exists() or (out / 'artifacts.json').exists():
        raise ProviderRefusal('%s already holds a reconstruction; a run is never overwritten' % out)
    blobs, manifest_raw, raw, result = render_outputs(document, arrays, run_record)
    for rel in sorted(blobs):
        p = out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(blobs[rel])
    (out / 'artifacts.json').write_bytes(manifest_raw)
    (out / 'reconstruction.json').write_bytes(raw)
    return result
