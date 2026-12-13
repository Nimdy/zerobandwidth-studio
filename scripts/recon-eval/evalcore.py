"""recon-eval core: method-agnostic scoring of a reconstruction against evaluation-only reference data.

Coordinates follow the Studio geometry convention: right-handed, camera x right / y down / z forward,
world-to-camera `x = R X + t`, camera centre `C = -R^T t`.

Language rule (written into every report): a number either is "after Sim(3) alignment" (the scale is borrowed
from the evaluation trajectory, so a metre there is an evaluation metre, not a measurement the method made) or is
"metric" (no scale applied; reported only for a method that claims metric scale). Relative geometry never claims
physical dimensions.

Nothing here reads method inputs or writes back to a reconstruction: the reference is evaluation-only.
"""
from __future__ import annotations

import hashlib
import json
import math
import pathlib

import numpy as np

RECONSTRUCTION_SCHEMA = 'recon-eval-reconstruction/v1'
REPORT_SCHEMA = 'recon-eval-report/v1'
CONFIDENCE_LABEL = 'model output, not a calibrated probability'
SCALE_CLAIMS = ('relative', 'metric')
FRAME_ROLES = ('input', 'held-out')
NOT_APPLICABLE_RELATIVE = 'not applicable: relative scale'
SIM3 = 'after Sim(3) alignment to the evaluation trajectory (scale borrowed from evaluation data)'
METRIC = 'metric: no alignment scale applied (the method claims metric scale)'
PER_FRAME_MEDIAN = 'per-frame median scaling to evaluation depth (scale borrowed from evaluation data, per frame)'
LANGUAGE_RULE = ('Every number states whether it is after similarity (Sim(3)) alignment or metric. A value after '
                 'alignment uses a scale borrowed from the evaluation data; for a relative-scale method it is not a '
                 'physical dimension the method measured. Relative geometry never claims physical dimensions.')
CAMERA_PARAM_COUNTS = {'SIMPLE_PINHOLE': 3, 'PINHOLE': 4, 'SIMPLE_RADIAL': 4, 'RADIAL': 5, 'OPENCV': 8}


class Refusal(Exception):
    """A request the harness will not answer (wrong scale claim, malformed input, unfrozen plan)."""


# --------------------------------------------------------------------------------------------- geometry

def umeyama(src: np.ndarray, dst: np.ndarray, with_scale: bool = True):
    """s, R, t minimising ||dst - (s R src + t)||^2 (Umeyama 1991). with_scale=False gives the SE(3) fit."""
    src = np.asarray(src, float)
    dst = np.asarray(dst, float)
    if src.shape != dst.shape or src.ndim != 2 or src.shape[1] != 3 or len(src) < 3:
        raise Refusal('Umeyama alignment needs at least three corresponding 3-D points')
    mu_s, mu_d = src.mean(0), dst.mean(0)
    xs, xd = src - mu_s, dst - mu_d
    var = float((xs ** 2).sum() / len(src))
    if var <= 1e-24:
        raise Refusal('Umeyama alignment is undetermined: the source points coincide')
    cov = xd.T @ xs / len(src)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1
    R = U @ S @ Vt
    s = float(np.trace(np.diag(D) @ S) / var) if with_scale else 1.0
    return s, R, mu_d - s * R @ mu_s


def angle_deg(R: np.ndarray) -> float:
    return math.degrees(math.acos(max(-1.0, min(1.0, (float(np.trace(R)) - 1.0) / 2.0))))


def camera_center(Rcw: np.ndarray, t: np.ndarray) -> np.ndarray:
    return -np.asarray(Rcw, float).T @ np.asarray(t, float)


def _distort(model, p, x, y):
    if model in ('SIMPLE_PINHOLE', 'PINHOLE'):
        return x, y
    r2 = x * x + y * y
    if model == 'SIMPLE_RADIAL':
        k = 1 + p[3] * r2
        return x * k, y * k
    if model == 'RADIAL':
        k = 1 + p[3] * r2 + p[4] * r2 * r2
        return x * k, y * k
    k1, k2, p1, p2 = p[4:8]
    k = 1 + k1 * r2 + k2 * r2 * r2
    return x * k + 2 * p1 * x * y + p2 * (r2 + 2 * x * x), y * k + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y


def _focal(model, p):
    return (p[0], p[0], p[1], p[2]) if model in ('SIMPLE_PINHOLE', 'SIMPLE_RADIAL', 'RADIAL') else (p[0], p[1], p[2], p[3])


def project(camera: dict, Rcw, t, X):
    """Pixels (N,2) and camera-z (N,) of world points X (N,3). Pixel centres are integer coordinates (COLMAP x-0.5)."""
    X = np.atleast_2d(np.asarray(X, float))
    local = X @ np.asarray(Rcw, float).T + np.asarray(t, float)
    z = local[:, 2]
    with np.errstate(divide='ignore', invalid='ignore'):
        x, y = local[:, 0] / z, local[:, 1] / z
    model, p = camera['model'], camera['params']
    xd, yd = _distort(model, p, x, y)
    fx, fy, cx, cy = _focal(model, p)
    return np.column_stack([fx * xd + cx, fy * yd + cy]), z


def unproject(camera: dict, uv, z):
    """Camera-frame points for pixels uv (N,2) at camera-z z (N,); distortion inverted by fixed-point iteration."""
    uv = np.atleast_2d(np.asarray(uv, float))
    model, p = camera['model'], camera['params']
    fx, fy, cx, cy = _focal(model, p)
    xd, yd = (uv[:, 0] - cx) / fx, (uv[:, 1] - cy) / fy
    x, y = xd.copy(), yd.copy()
    if model not in ('SIMPLE_PINHOLE', 'PINHOLE'):
        for _ in range(30):
            ex, ey = _distort(model, p, x, y)
            x, y = x - (ex - xd), y - (ey - yd)
    z = np.asarray(z, float)
    return np.column_stack([x * z, y * z, z])


def _pixel_lookup(depth: np.ndarray, uv: np.ndarray):
    """Nearest-pixel values; NaN outside the image."""
    h, w = depth.shape
    uv = np.asarray(uv, float).reshape(-1, 2)
    finite = np.isfinite(uv).all(1) & (np.abs(uv) < 1e9).all(1)
    safe = np.where(finite[:, None], uv, -1.0)
    u, v = np.rint(safe[:, 0]).astype(np.int64), np.rint(safe[:, 1]).astype(np.int64)
    inside = finite & (u >= 0) & (u < w) & (v >= 0) & (v < h)
    out = np.full(len(uv), np.nan)
    out[inside] = depth[v[inside], u[inside]]
    return out, inside


# --------------------------------------------------------------------------------------------- inputs

def _rotation(value, what):
    R = np.asarray(value, float)
    if R.shape != (3, 3) or not np.isfinite(R).all():
        raise Refusal('%s is not a finite 3x3 rotation' % what)
    if not np.allclose(R @ R.T, np.eye(3), atol=1e-4) or abs(np.linalg.det(R) - 1) > 1e-4:
        raise Refusal('%s is not a proper rotation' % what)
    return R


def load_reconstruction(value: dict, base_dir: pathlib.Path | None = None) -> dict:
    """Validate a recon-eval-reconstruction/v1 document and return it with numpy arrays attached."""
    if not isinstance(value, dict) or value.get('schema') != RECONSTRUCTION_SCHEMA:
        raise Refusal('not a %s document' % RECONSTRUCTION_SCHEMA)
    for key in ('methodId', 'condition', 'set'):
        if not isinstance(value.get(key), str) or not value[key].strip():
            raise Refusal('the reconstruction names no %s' % key)
    if value.get('scale') not in SCALE_CLAIMS:
        raise Refusal('scale must be one of %s' % (SCALE_CLAIMS,))
    if not isinstance(value.get('inputFrames'), list) or not value['inputFrames']:
        raise Refusal('the reconstruction lists no input frames')
    base_dir = pathlib.Path(base_dir or '.')
    models = []
    for m_index, model in enumerate(value.get('models') or []):
        frames = []
        seen = set()
        for frame in model.get('frames', []):
            key = frame.get('key')
            if not isinstance(key, str) or key in seen:
                raise Refusal('model %d has a missing or repeated frame key' % m_index)
            seen.add(key)
            role = frame.get('role', 'input')
            if role not in FRAME_ROLES:
                raise Refusal('frame %s has an unknown role' % key)
            camera = frame.get('camera') or {}
            if camera.get('model') not in CAMERA_PARAM_COUNTS or len(camera.get('params', [])) != CAMERA_PARAM_COUNTS[camera['model']]:
                raise Refusal('frame %s has an unsupported camera model or parameter count' % key)
            Rcw = _rotation(frame.get('worldToCameraR'), 'frame %s rotation' % key)
            t = frame.get('worldToCameraT')
            t = None if t is None else np.asarray(t, float)
            if t is not None and (t.shape != (3,) or not np.isfinite(t).all()):
                raise Refusal('frame %s translation is not a finite 3-vector' % key)
            entry = {'key': key, 'role': role, 'camera': {'model': camera['model'], 'params': [float(x) for x in camera['params']],
                                                          'width': int(camera['width']), 'height': int(camera['height'])},
                     'Rcw': Rcw, 't': t, 'C': None if t is None else camera_center(Rcw, t), 'depthPath': None, 'confidencePath': None,
                     'intrinsicsClaim': frame.get('intrinsicsClaim')}
            depth = frame.get('depth')
            if depth is not None:
                if depth.get('kind') != 'camera-z':
                    raise Refusal('frame %s depth must be camera-z' % key)
                entry['depthPath'] = base_dir / depth['path']
            confidence = frame.get('confidence')
            if confidence is not None:
                if confidence.get('label') != CONFIDENCE_LABEL:
                    raise Refusal('frame %s confidence must be labelled "%s"' % (key, CONFIDENCE_LABEL))
                entry['confidencePath'] = base_dir / confidence['path']
            frames.append(entry)
        points = None
        if model.get('points') is not None:
            points = []
            for point in model['points']:
                xyz = np.asarray(point['xyz'], float)
                if xyz.shape != (3,) or not np.isfinite(xyz).all():
                    raise Refusal('model %d has a non-finite point' % m_index)
                seeing = sorted(set(point.get('frames', [])))
                if any(k not in seen for k in seeing):
                    raise Refusal('model %d point names a frame outside the model' % m_index)
                points.append({'xyz': xyz, 'frames': seeing, 'support': int(point.get('support', len(seeing))),
                               'observations': {o['key']: np.asarray(o['xy'], float) for o in point.get('observations', [])}})
        models.append({'index': model.get('index', m_index), 'status': model.get('status', 'kept'), 'primary': bool(model.get('primary')),
                       'frames': frames, 'points': points})
    out = dict(value)
    out['models'] = models
    return out


def load_npy(path: pathlib.Path) -> np.ndarray:
    return np.load(path, allow_pickle=False)


class Reference:
    """EVALUATION-ONLY reference: camera-to-world poses (metres) and camera-z depth maps keyed by frame key."""

    def __init__(self, name: str, poses: dict, depth_loader=None, units: str = 'metres', focal=None, focal_source=None):
        self.name = name
        self.focal = None if focal is None else (float(focal[0]), float(focal[1]))  # published (fx, fy): comparison only
        self.focal_source = focal_source
        self.poses = {k: (np.asarray(R, float), np.asarray(C, float)) for k, (R, C) in poses.items()}  # Rwc, C
        self._depth_loader = depth_loader
        self._depth_cache = {}
        self.units = units

    def depth(self, key):
        if self._depth_loader is None:
            return None
        if key not in self._depth_cache:
            self._depth_cache[key] = self._depth_loader(key)
        return self._depth_cache[key]


# --------------------------------------------------------------------------------------------- metrics

def _stats(values, unit, frame):
    values = [float(v) for v in values]
    if not values:
        return {'n': 0, 'rmse': None, 'median': None, 'max': None, 'unit': unit, 'frame': frame}
    a = np.asarray(values)
    return {'n': len(values), 'rmse': float(np.sqrt(np.mean(a ** 2))), 'median': float(np.median(a)), 'max': float(a.max()), 'unit': unit, 'frame': frame}


def metric_ate(est_centres, ref_centres, scale_claim):
    """ATE without scale (SE(3) alignment only). Refused for a relative-scale method."""
    if scale_claim != 'metric':
        raise Refusal('metric ATE is refused: the method claims relative scale')
    _, R, t = umeyama(est_centres, ref_centres, with_scale=False)
    err = np.linalg.norm((R @ np.asarray(est_centres, float).T).T + t - ref_centres, axis=1)
    return float(np.sqrt(np.mean(err ** 2)))


def trajectory_metrics(frames, reference: Reference, order: dict, scale_claim: str) -> dict:
    """ATE (Sim(3) and, for metric methods, SE(3)) and RPE (consecutive and all pairs) for one model's input frames."""
    cams = sorted((order.get(f['key'], math.inf), f['key'], f) for f in frames if f['role'] == 'input' and f['key'] in reference.poses)
    cams = [c[2] for c in cams]
    out = {'framesWithReference': len(cams)}
    posed = [f for f in cams if f['C'] is not None]
    sim3 = None
    if len(posed) >= 3:
        est = np.array([f['C'] for f in posed])
        ref = np.array([reference.poses[f['key']][1] for f in posed])
        try:
            sim3 = umeyama(est, ref)
        except Refusal as error:
            out['ateSim3'] = {'value': None, 'note': str(error), 'frame': SIM3}
    else:
        out['ateSim3'] = {'value': None, 'note': 'fewer than 3 frames with a camera centre: Sim(3) alignment undetermined', 'frame': SIM3}
    if sim3 is not None:
        s, R, t = sim3
        err = np.linalg.norm((s * (R @ est.T)).T + t - ref, axis=1)
        out['ateSim3'] = {'value': float(np.sqrt(np.mean(err ** 2))), 'max': float(err.max()), 'n': len(posed), 'unit': reference.units,
                          'frame': SIM3, 'scale': float(s), 'worstFrame': posed[int(err.argmax())]['key']}
        out['_sim3'] = (s, R, t)
    if scale_claim == 'metric' and len(posed) >= 3:
        out['ateMetric'] = {'value': metric_ate(est, ref, scale_claim), 'unit': reference.units, 'frame': METRIC}
    else:
        out['ateMetric'] = {'value': None, 'note': NOT_APPLICABLE_RELATIVE if scale_claim != 'metric' else 'fewer than 3 frames', 'frame': METRIC}
    s = sim3[0] if sim3 is not None else None

    def rpe(pairs):
        rot, trans, trans_metric = [], [], []
        for a, b in pairs:
            Ri, Rj = a['Rcw'].T, b['Rcw'].T
            Gi, Gj = reference.poses[a['key']][0], reference.poses[b['key']][0]
            rot.append(angle_deg((Gi.T @ Gj).T @ (Ri.T @ Rj)))
            if a['C'] is None or b['C'] is None:
                continue
            tg = Gi.T @ (reference.poses[b['key']][1] - reference.poses[a['key']][1])
            te = Ri.T @ (b['C'] - a['C'])
            if s is not None:
                trans.append(np.linalg.norm(s * te - tg))
            if scale_claim == 'metric':
                trans_metric.append(np.linalg.norm(te - tg))
        result = {'rotation': _stats(rot, 'degrees', 'gauge-free (relative rotation)'),
                  'translation': _stats(trans, reference.units, SIM3) if s is not None else {'n': 0, 'rmse': None, 'note': 'no Sim(3) scale', 'frame': SIM3}}
        result['translationMetric'] = _stats(trans_metric, reference.units, METRIC) if scale_claim == 'metric' else {'note': NOT_APPLICABLE_RELATIVE, 'frame': METRIC}
        return result

    out['rpeConsecutive'] = rpe(list(zip(cams, cams[1:])))
    out['rpeAllPairs'] = rpe([(cams[i], cams[j]) for i in range(len(cams)) for j in range(i + 1, len(cams))])
    return out


HELD_OUT_POSE_FRAME = SIM3 + '; the alignment is fitted on the input cameras only, so held-out poses never influence it'


def heldout_pose_metrics(frames, reference: Reference, sim3, denominator_keys) -> dict:
    """Localized held-out cameras against the evaluation trajectory through the Sim(3) fitted on the INPUT cameras.

    Position error is in evaluation units after that alignment; rotation error is the angle between the aligned and the
    evaluation camera-to-world rotations. Coverage: localized frames over every held-out frame of the plan (a frame that
    failed to localize stays in the denominator)."""
    n = len(set(denominator_keys))
    posed = [f for f in frames if f['role'] == 'held-out' and f['t'] is not None and f['key'] in reference.poses]
    out = {'frame': HELD_OUT_POSE_FRAME, 'localized': len(posed), 'heldOutFrames': n, 'coverage': (len(posed) / n) if n else 0.0}
    if sim3 is None:
        return dict(out, available=False, note='no Sim(3) alignment from the input cameras')
    if not posed:
        return dict(out, available=False, note='no localized held-out frame (coverage 0)')
    s, R, t = sim3
    per, pos, rot = [], [], []
    for f in posed:
        Rwc_ref, C_ref = reference.poses[f['key']]
        e = float(np.linalg.norm(s * (R @ f['C']) + t - C_ref))
        a = angle_deg(Rwc_ref.T @ R @ f['Rcw'].T)
        per.append({'key': f['key'], 'positionError': e, 'rotationErrorDegrees': a})
        pos.append(e)
        rot.append(a)
    return dict(out, available=True, position=_stats(pos, reference.units, SIM3), rotation=_stats(rot, 'degrees', HELD_OUT_POSE_FRAME), frames=per)


def _depth_errors(pred, gt):
    ratio = np.maximum(pred / gt, gt / pred)
    return {'n': int(len(gt)), 'absRel': float(np.mean(np.abs(pred - gt) / gt)), 'delta125': float(np.mean(ratio < 1.25)),
            'medianAbs': float(np.median(np.abs(pred - gt)))}


def _scale_modes(scale_claim, sim3_scale):
    modes = [('perFrameMedian', PER_FRAME_MEDIAN)]
    if sim3_scale is not None:
        modes.insert(0, ('sim3', SIM3))
    if scale_claim == 'metric':
        modes.append(('metric', METRIC))
    return modes


def _gt_valid_pixels(reference: Reference, keys, stride: int = 1) -> dict:
    out = {}
    for k in keys:
        d = reference.depth(k)
        if d is not None:
            d = d[::stride, ::stride]
            out[k] = int((np.isfinite(d) & (d > 0)).sum())
    return out


def _spearman(a, b) -> float | None:
    if len(a) < 3:
        return None
    ra, rb = np.argsort(np.argsort(a)).astype(float), np.argsort(np.argsort(b)).astype(float)
    ra -= ra.mean()
    rb -= rb.mean()
    den = math.sqrt(float((ra ** 2).sum() * (rb ** 2).sum()))
    return None if den == 0 else float((ra * rb).sum() / den)


def dense_depth_metrics(frames, reference: Reference, scale_claim: str, sim3_scale, denominator_keys, stride: int = 1,
                        tolerance: float = 0.10) -> dict:
    """Dense depth accuracy WITH its coverage (pred camera-z vs evaluation depth).

    Coverage denominators are every frame of the plan set that has evaluation depth (`denominator_keys`), registered or
    not, so a method cannot look better by covering less: an unregistered frame or a frame without a depth map adds its
    evaluation pixels to the denominator and nothing to the numerator."""
    gt_pixels = _gt_valid_pixels(reference, denominator_keys, stride)
    pixels_total = sum(gt_pixels.values())
    per_mode = {m: ([], []) for m, _ in _scale_modes(scale_claim, sim3_scale)}
    coverage_hits = 0
    frames_with = 0
    conf_values, conf_errors = [], []
    for f in frames:
        if f['depthPath'] is None or f['key'] not in gt_pixels:
            continue
        gt = reference.depth(f['key'])
        pred = load_npy(f['depthPath']).astype(float)
        if pred.shape != gt.shape:
            raise Refusal('frame %s depth map is %s, evaluation depth is %s' % (f['key'], pred.shape, gt.shape))
        pred, gt_s = pred[::stride, ::stride], gt[::stride, ::stride]
        valid = np.isfinite(gt_s) & (gt_s > 0) & np.isfinite(pred) & (pred > 0)
        coverage_hits += int(valid.sum())
        if not valid.any():
            continue
        frames_with += 1
        p, g = pred[valid], gt_s[valid]
        for mode in per_mode:
            scale = {'sim3': sim3_scale, 'metric': 1.0}.get(mode) if mode != 'perFrameMedian' else float(np.median(g / p))
            per_mode[mode][0].append(p * scale)
            per_mode[mode][1].append(g)
        if f['confidencePath'] is not None:
            conf = load_npy(f['confidencePath']).astype(float)[::stride, ::stride][valid]
            scale = sim3_scale if sim3_scale is not None else float(np.median(g / p))
            conf_values.append(conf[::4])
            conf_errors.append((np.abs(p * scale - g) / g)[::4])
    n_frames = len(set(denominator_keys))
    coverage = {'pixelCoverage': (coverage_hits / pixels_total) if pixels_total else 0.0,
                'frameCoverage': (frames_with / n_frames) if n_frames else 0.0, 'framesScored': frames_with, 'framesInSet': n_frames,
                'framesWithEvaluationDepth': len(gt_pixels),
                'note': 'pixel coverage: valid method depth over every valid evaluation-depth pixel of the plan set (unregistered '
                        'frames included); frame coverage: frames scored over the plan set'}
    if not frames_with:
        return dict(coverage, available=False, note='no frame carries both a method depth map and evaluation depth (coverage 0)')
    out = dict(coverage, available=True, modes={},
               falseRule='falseShare: scored pixels whose relative depth error exceeds %.3g in that mode, over the scored pixels' % tolerance)
    for mode, label in _scale_modes(scale_claim, sim3_scale):
        p, g = per_mode[mode]
        if not p:
            out['modes'][mode] = {'n': 0, 'frame': label}
            continue
        pc, gc = np.concatenate(p), np.concatenate(g)
        out['modes'][mode] = dict(_depth_errors(pc, gc), falseShare=float(np.mean(np.abs(pc - gc) / gc > tolerance)),
                                  frame=label, unit=reference.units)
    if not (scale_claim == 'metric'):
        out['modes']['metric'] = {'note': NOT_APPLICABLE_RELATIVE, 'frame': METRIC}
    if conf_values:
        c, e = np.concatenate(conf_values), np.concatenate(conf_errors)
        quartiles = np.quantile(c, [0.25, 0.5, 0.75])
        bins = np.digitize(c, quartiles)
        out['modelConfidence'] = {
            'label': CONFIDENCE_LABEL,
            'statement': 'Confidence is reported only as a model output. It is not verified physical accuracy.',
            'calibrationCheck': {
                'what': 'EVALUATION of the model\'s calibration: how its confidence ranks against actual depth error measured on evaluation depth',
                'spearmanConfidenceVsAbsRelError': _spearman(c, e), 'samples': int(len(c)),
                'reading': 'negative means higher confidence went with lower measured error; near zero means confidence did not rank error',
                'absRelByConfidenceQuartile': [float(np.mean(e[bins == q])) if np.any(bins == q) else None for q in range(4)],
                'frame': SIM3 if sim3_scale is not None else PER_FRAME_MEDIAN}}
    return out


def depth_consistency(frames, tolerance: float, stride: int = 8) -> dict:
    """Cross-view agreement of method depth maps: unproject frame f, reproject into g, compare to g's predicted depth.
    Scale-free (both sides are in the method's own units)."""
    with_depth = [f for f in frames if f['depthPath'] is not None and f['t'] is not None]
    if len(with_depth) < 2:
        return {'available': False, 'note': 'fewer than two posed frames carry a method depth map'}
    maps = {f['key']: load_npy(f['depthPath']).astype(float) for f in with_depth}
    rel = []
    for f in with_depth:
        d = maps[f['key']]
        vs, us = np.mgrid[0:d.shape[0]:stride, 0:d.shape[1]:stride]
        z = d[vs, us].ravel()
        ok = np.isfinite(z) & (z > 0)
        uv = np.column_stack([us.ravel()[ok], vs.ravel()[ok]]).astype(float)
        local = unproject(f['camera'], uv, z[ok])
        world = (local - f['t']) @ f['Rcw']
        for g in with_depth:
            if g is f:
                continue
            pix, zg = project(g['camera'], g['Rcw'], g['t'], world)
            dg, inside = _pixel_lookup(maps[g['key']], pix)
            good = inside & (zg > 0) & np.isfinite(dg) & (dg > 0)
            rel.extend((np.abs(zg[good] - dg[good]) / dg[good]).tolist())
    if not rel:
        return {'available': True, 'pairs': 0, 'note': 'no reprojected sample landed on another view'}
    a = np.asarray(rel)
    return {'available': True, 'samples': len(a), 'agreeingFraction': float(np.mean(a <= tolerance)), 'medianRelative': float(np.median(a)),
            'tolerance': tolerance, 'frame': 'scale-free: both depths in the method\'s own units'}


def point_metrics(model, reference: Reference, scale_claim: str, sim3_scale, tolerance: float, min_support: int, denominator_keys=()) -> dict:
    """Sparse-point depth accuracy, coverage, multi-view consistency and false / unsupported geometry for one model."""
    points = model['points']
    if points is None:
        return {'available': False, 'note': 'the method supplies no points'}
    frames = {f['key']: f for f in model['frames'] if f['t'] is not None}
    depth_maps = {k: reference.depth(k) for k in frames}
    method_depth = {k: load_npy(f['depthPath']).astype(float) for k, f in frames.items() if f['depthPath'] is not None}
    obs_z, obs_g, obs_frame, obs_point = [], [], [], []
    reproj = []
    cross = []
    hit_pixels = {}
    for p_index, point in enumerate(points):
        seeing = point['frames'] or []
        for key in seeing:
            f = frames.get(key)
            if f is None:
                continue
            uv, z = project(f['camera'], f['Rcw'], f['t'], point['xyz'])
            if key in point['observations']:
                reproj.append(float(np.linalg.norm(uv[0] - point['observations'][key])))
            gt = depth_maps.get(key)
            if gt is None or not (z[0] > 0):
                continue
            g, inside = _pixel_lookup(gt, uv)
            if not inside[0] or not (g[0] > 0):
                continue
            obs_z.append(z[0]); obs_g.append(g[0]); obs_frame.append(key); obs_point.append(p_index)
            hit_pixels.setdefault(key, set()).add((int(round(uv[0, 0])), int(round(uv[0, 1]))))
        for key, d in method_depth.items():  # depth-map methods: the point against every other view's prediction
            if key in seeing:
                continue
            f = frames[key]
            uv, z = project(f['camera'], f['Rcw'], f['t'], point['xyz'])
            dv, inside = _pixel_lookup(d, uv)
            if inside[0] and z[0] > 0 and dv[0] > 0:
                cross.append(abs(z[0] - dv[0]) / dv[0])
    out = {'available': True, 'points': len(points), 'tolerance': tolerance, 'minSupport': min_support,
           'visibility': 'the frames the method records as seeing each point'}
    support = np.array([p['support'] for p in points]) if points else np.zeros(0)
    out['unsupported'] = {'count': int((support < min_support).sum()), 'fraction': float(np.mean(support < min_support)) if len(support) else None,
                          'rule': 'supported by fewer than %d views' % min_support}
    out['multiViewConsistency'] = {
        'reprojectionPx': _stats(reproj, 'pixels', 'image plane (scale-free)'),
        'reprojectionNote': 'recorded observation vs projection into each view that observes the point',
        'againstOtherViewsDepth': ({'samples': len(cross), 'agreeingFraction': float(np.mean(np.asarray(cross) <= tolerance)),
                                    'medianRelative': float(np.median(cross)), 'frame': 'scale-free'} if cross else
                                   {'samples': 0, 'note': 'no other view carries a method depth map'})}
    if not obs_z:
        out['depth'] = {'available': False, 'note': 'no point observation lands on valid evaluation depth'}
        out['falseGeometry'] = {'scored': 0, 'note': 'no point could be checked against evaluation depth'}
        out['coverage'] = {'framesCovered': 0, 'pixelCoverage': 0.0, 'frameCoverage': 0.0}
        return out
    z, g = np.asarray(obs_z), np.asarray(obs_g)
    frames_arr = np.asarray(obs_frame)
    modes = {}
    scaled_for_false = None
    for mode, label in _scale_modes(scale_claim, sim3_scale):
        if mode == 'perFrameMedian':
            scale = np.ones_like(z)
            for key in set(obs_frame):
                sel = frames_arr == key
                scale[sel] = np.median(g[sel] / z[sel])
        else:
            scale = np.full_like(z, sim3_scale if mode == 'sim3' else 1.0)
        modes[mode] = dict(_depth_errors(z * scale, g), frame=label, unit=reference.units)
        if scaled_for_false is None:
            scaled_for_false = (z * scale, label)
    if scale_claim != 'metric':
        modes['metric'] = {'note': NOT_APPLICABLE_RELATIVE, 'frame': METRIC}
    out['depth'] = {'available': True, 'observations': len(z), 'modes': modes, 'pixel': 'nearest pixel to the projection'}
    rel = np.abs(scaled_for_false[0] - g) / g
    per_point = {}
    for i, r in zip(obs_point, rel):
        per_point.setdefault(i, []).append(r)
    false_points = sorted(i for i, rs in per_point.items() if float(np.median(rs)) > tolerance)
    out['falseGeometry'] = {'scored': len(per_point), 'count': len(false_points), 'fraction': len(false_points) / len(per_point),
                            'pointIndices': false_points[:200], 'observationDisagreeingFraction': float(np.mean(rel > tolerance)),
                            'rule': 'median relative depth error over the views that see the point exceeds %.3g' % tolerance,
                            'frame': scaled_for_false[1]}
    keys = set(denominator_keys) or set(frames)
    gt_valid = _gt_valid_pixels(reference, keys)
    out['coverage'] = {'framesCovered': len(hit_pixels), 'frameCoverage': len(hit_pixels) / len(keys),
                       'pixelCoverage': (sum(len(v) for v in hit_pixels.values()) / sum(gt_valid.values())) if gt_valid else 0.0,
                       'note': 'sparse: distinct pixels with a point projection over every valid evaluation-depth pixel of the plan set '
                               '(unregistered frames included); frame coverage over the plan set'}
    return out


# --------------------------------------------------------------------------------------------- report

def plan_frames(plan: dict, set_name: str):
    """(ordered keys, key -> order) for a plan set; the order is time order (the plan's frame index)."""
    entries = plan['sets'].get(set_name)
    if entries is None:
        raise Refusal('the plan has no set %s' % set_name)
    entries = sorted(entries, key=lambda e: e['index'])
    keys = [e.get('key', e.get('timestamp')) for e in entries]
    return keys, {k: i for i, k in enumerate(keys)}


def plan_conditions(plan: dict) -> dict:
    """Condition id -> {label, kind}. Reads recon-eval-plan/v1 `conditions` or a legacy diagnostic plan's `arms`."""
    raw = plan.get('conditions') or plan.get('arms') or {}
    out = {}
    for cid, c in raw.items():
        kind = c.get('kind') or ('published-calibration' if c.get('calibration') else 'images-only')
        out[cid] = {'label': c.get('label') or c.get('name'), 'kind': kind}
    return out


def intrinsics_summary(frames, reference: Reference) -> dict:
    """The method's own per-frame focal lengths (pixels) and, evaluation-only, their ratio to a published calibration.
    The published values are read here for comparison and never reach a method."""
    posed = [f for f in frames if f['role'] == 'input']
    if not posed:
        return {'frames': 0}
    focal = np.array([_focal(f['camera']['model'], f['camera']['params'])[:2] for f in posed], float)
    out = {'frames': len(posed), 'claims': sorted({str(f['intrinsicsClaim']) for f in posed if f.get('intrinsicsClaim')})}
    for i, axis in enumerate(('fx', 'fy')):
        v = focal[:, i]
        out[axis] = {'median': float(np.median(v)), 'min': float(v.min()), 'max': float(v.max()), 'unit': 'pixels'}
    if reference.focal is not None:
        out['againstPublished'] = {
            'published': list(reference.focal), 'source': reference.focal_source,
            'medianRelativeError': {'fx': float(np.median(focal[:, 0]) / reference.focal[0] - 1), 'fy': float(np.median(focal[:, 1]) / reference.focal[1] - 1)},
            'maxAbsRelativeError': float(np.max(np.abs(focal / np.array(reference.focal) - 1))),
            'note': 'EVALUATION-ONLY comparison; the published calibration is never given to an images-only method'}
    return out


def score_reconstruction(recon: dict, plan: dict, reference: Reference, tolerance: float = 0.10, min_support: int = 3) -> dict:
    conditions = plan_conditions(plan)
    if recon['condition'] not in conditions:
        raise Refusal('condition %s is not declared in the frozen plan' % recon['condition'])
    keys, order = plan_frames(plan, recon['set'])
    if sorted(recon['inputFrames']) != sorted(keys):
        raise Refusal('the reconstruction\'s input frames are not the plan\'s %s set' % recon['set'])
    held = {e.get('key', e.get('timestamp')) for e in plan.get('heldOut', [])}
    leaked = held & set(recon['inputFrames'])
    if leaked:
        raise Refusal('held-out frames were given to the method: %s' % sorted(leaked)[:4])
    n = len(keys)
    kept = [m for m in recon['models'] if m['status'] == 'kept']
    primary = next((m for m in recon['models'] if m['primary']), None)
    in_any = {f['key'] for m in kept for f in m['frames'] if f['role'] == 'input'}
    row = {'methodId': recon['methodId'], 'condition': recon['condition'], 'conditionLabel': conditions[recon['condition']]['label'],
           'conditionKind': conditions[recon['condition']]['kind'], 'set': recon['set'], 'repeat': recon.get('repeat', 1),
           'scaleClaim': recon['scale'], 'sourceSha256': recon.get('sourceSha256'), 'inputFrames': n,
           'registration': {'primary': len([f for f in primary['frames'] if f['role'] == 'input']) if primary else 0,
                            'anyKeptModel': len(in_any), 'primaryShare': (len([f for f in primary['frames'] if f['role'] == 'input']) / n) if primary else 0.0,
                            'anyKeptShare': len(in_any) / n, 'models': len(recon['models']), 'keptModels': len(kept)},
           'runtime': recon.get('runRecord'), 'models': []}
    if recon.get('heldOutLocalization'):
        row['heldOutLocalization'] = recon['heldOutLocalization']  # registered keys and every failure with its reason
    held_keys =[e.get('key', e.get('timestamp')) for e in plan.get('heldOut', [])]
    for m in recon['models']:
        traj = trajectory_metrics(m['frames'], reference, order, recon['scale'])
        sim3 = traj.pop('_sim3', None)
        s = sim3[0] if sim3 else None
        entry = {'index': m['index'], 'status': m['status'], 'primary': m['primary'],
                 'registeredInputFrames': len([f for f in m['frames'] if f['role'] == 'input']), 'trajectory': traj,
                 'gauge': 'own model-local gauge; aligned to the evaluation trajectory separately',
                 'intrinsics': intrinsics_summary(m['frames'], reference)}
        input_frames = [f for f in m['frames'] if f['role'] == 'input']
        held_frames = [f for f in m['frames'] if f['role'] == 'held-out']
        entry['denseDepth'] = {'input': dense_depth_metrics(input_frames, reference, recon['scale'], s, keys, tolerance=tolerance)}
        if held_frames:
            entry['denseDepth']['heldOut'] = dense_depth_metrics(held_frames, reference, recon['scale'], s, held_keys,
                                                                 tolerance=tolerance)
            entry['heldOutPoses'] = heldout_pose_metrics(held_frames, reference, sim3, held_keys)
        entry['depthConsistency'] = depth_consistency(m['frames'], tolerance)
        entry['points'] = point_metrics(m, reference, recon['scale'], s, tolerance, min_support, keys)
        row['models'].append(entry)
    row['summary'] = run_summary(row, next((x for x in row['models'] if x['primary']), None), recon['scale'])
    return row


ZERO_COVERAGE = 'no registered frames (coverage 0)'


def _mode_values(block, mode):
    values = ((block or {}).get('modes') or {}).get(mode) or {}
    return {k: values.get(k) for k in ('absRel', 'delta125', 'medianAbs')}


def run_summary(row, primary, scale_claim) -> dict:
    """The primary model's results, each accuracy number in the same object as its coverage (owner rule, 2026-12-11).
    Similarity-aligned and absolute-scale results are separate sections; the absolute section of a relative method says
    so instead of being omitted. A run with no registered frame is coverage 0, never a blank."""
    n = row['inputFrames']
    reg = row['registration']
    shares = {'registered': reg['primary'], 'inputFrames': n, 'registeredShare': reg['primaryShare'], 'unregisteredShare': 1.0 - reg['primaryShare']}
    coverage = dict(shares, models=reg['models'], keptModels=reg['keptModels'], anyKeptShare=reg['anyKeptShare'])
    dense = (primary or {}).get('denseDepth', {}).get('input') or {}
    points = (primary or {}).get('points') or {}
    t = (primary or {}).get('trajectory') or {}

    def dense_block(mode):
        if not dense.get('available'):
            return {'absRel': None, 'delta125': None, 'medianAbs': None, 'pixelCoverage': dense.get('pixelCoverage', 0.0),
                    'frameCoverage': dense.get('frameCoverage', 0.0), 'note': dense.get('note') or ZERO_COVERAGE}
        return dict(_mode_values(dense, mode), pixelCoverage=dense['pixelCoverage'], frameCoverage=dense['frameCoverage'])

    def point_block(mode):
        fg, us, cv = points.get('falseGeometry') or {}, points.get('unsupported') or {}, points.get('coverage') or {}
        out = dict(_mode_values(points.get('depth'), mode), points=points.get('points', 0), observations=(points.get('depth') or {}).get('observations', 0),
                   pixelCoverage=cv.get('pixelCoverage', 0.0), frameCoverage=cv.get('frameCoverage', 0.0),
                   falseCount=fg.get('count'), falseRate=fg.get('fraction'), falseScored=fg.get('scored', 0),
                   unsupportedCount=us.get('count'), unsupportedRate=us.get('fraction'))
        if not points.get('available'):
            out['note'] = points.get('note') or ZERO_COVERAGE
        return out

    ate = t.get('ateSim3') or {}
    trajectory = dict(shares, ateRmse=ate.get('value'), ateMax=ate.get('max'), overFrames=ate.get('n', 0), scale=ate.get('scale'),
                      rpeConsecutiveTranslationRmse=(t.get('rpeConsecutive') or {}).get('translation', {}).get('rmse'),
                      rpeAllPairsTranslationRmse=(t.get('rpeAllPairs') or {}).get('translation', {}).get('rmse'),
                      note=ZERO_COVERAGE if primary is None else ate.get('note'))
    summary = {
        'coverage': coverage,
        'similarityAligned': {'frame': SIM3, 'trajectory': trajectory, 'denseDepth': dense_block('sim3'), 'pointDepth': point_block('sim3')},
        'perFrameMedianScaled': {'frame': PER_FRAME_MEDIAN, 'denseDepth': dense_block('perFrameMedian'), 'pointDepth': point_block('perFrameMedian')},
        'scaleFree': dict(shares, frame='gauge-free / scale-free',
                          rpeRotationConsecutiveRmse=(t.get('rpeConsecutive') or {}).get('rotation', {}).get('rmse'),
                          rpeRotationAllPairsRmse=(t.get('rpeAllPairs') or {}).get('rotation', {}).get('rmse'),
                          reprojectionPxMedian=((points.get('multiViewConsistency') or {}).get('reprojectionPx') or {}).get('median'),
                          depthMapAgreement=((primary or {}).get('depthConsistency') or {}).get('agreeingFraction')),
    }
    if scale_claim != 'metric':
        summary['absoluteScale'] = {'status': NOT_APPLICABLE_RELATIVE, 'frame': 'absolute scale: not claimed (the method reports relative scale)'}
    else:
        metric = t.get('ateMetric') or {}
        summary['absoluteScale'] = {'status': 'reported: the method claims metric scale', 'frame': METRIC,
                                    'trajectory': dict(shares, ateRmse=metric.get('value'), overFrames=ate.get('n', 0), note=ZERO_COVERAGE if primary is None else metric.get('note')),
                                    'denseDepth': dense_block('metric'), 'pointDepth': point_block('metric')}
    if dense.get('modelConfidence'):
        summary['modelConfidence'] = dense['modelConfidence']
    held = (primary or {}).get('heldOutPoses')
    if held:
        summary['similarityAligned']['heldOutPoses'] = {
            'localized': held['localized'], 'heldOutFrames': held['heldOutFrames'], 'coverage': held['coverage'],
            'positionRmse': (held.get('position') or {}).get('rmse'), 'rotationRmseDegrees': (held.get('rotation') or {}).get('rmse'),
            'frame': held['frame'], 'note': held.get('note')}
    return summary


def score(plan: dict, plan_sha: str, reconstructions: list, reference: Reference, tolerance=0.10, min_support=3) -> dict:
    methods = {}
    for recon in reconstructions:
        methods.setdefault(recon['methodId'], []).append(score_reconstruction(recon, plan, reference, tolerance, min_support))
    determinism = []
    for mid, rows in methods.items():
        groups = {}
        for r in rows:
            groups.setdefault((r['condition'], r['set']), []).append(r)
        for (cond, set_name), rs in groups.items():
            if len(rs) > 1:
                determinism.append({'methodId': mid, 'condition': cond, 'set': set_name, 'repeats': [r['repeat'] for r in rs],
                                    'sourceSha256': [r['sourceSha256'] for r in rs], 'identical': len({r['sourceSha256'] for r in rs}) == 1})
    plan_sets = sorted(((name, len(entries)) for name, entries in plan['sets'].items()), key=lambda x: (-x[1], x[0]))
    return {'schema': REPORT_SCHEMA, 'languageRule': LANGUAGE_RULE, 'coverageRule': COVERAGE_RULE,
            'evaluationOnly': 'Reference data is read only here and never reaches a method.',
            'plan': {'sha256': plan_sha, 'label': plan.get('label'), 'sets': [{'set': s, 'frames': k} for s, k in plan_sets]},
            'reference': reference.name, 'thresholds': {'falseGeometryRelativeTolerance': tolerance, 'minSupportViews': min_support},
            'methods': {mid: {'methodId': mid, 'runs': rows} for mid, rows in methods.items()}, 'determinism': determinism}


COVERAGE_RULE = ('Accuracy is always reported with its coverage in the same row: ATE with the registered share, depth error with '
                 'pixel and frame coverage, point accuracy with the point count and the false and unsupported rates. Coverage '
                 'denominators are the whole frozen subset, so a method cannot look more accurate by reconstructing less.')


def _fmt(v, digits=4):
    return '—' if v is None else ('%.*f' % (digits, v))


def _pct(v):
    return '—' if v is None else '%.1f%%' % (100 * v)


def _cells(r, section='similarityAligned'):
    """Accuracy cells, each with its coverage. A run with nothing registered reads as coverage 0."""
    s = r['summary']
    sec = s[section] if section in s else {}
    if sec.get('status') == NOT_APPLICABLE_RELATIVE:
        return [NOT_APPLICABLE_RELATIVE] * 3
    t, d, p = sec['trajectory'], sec['denseDepth'], sec['pointDepth']
    ate = ('%s over %d/%d registered (unregistered %s)' % (_fmt(t['ateRmse']), t['overFrames'], t['inputFrames'], _pct(t['unregisteredShare']))
           if t['ateRmse'] is not None else 'none: %d/%d registered (coverage %s)' % (t['registered'], t['inputFrames'], _pct(t['registeredShare'])))
    dense = ('%s / %s (px %s, frames %s)' % (_fmt(d['absRel'], 3), _fmt(d['delta125'], 3), _pct(d['pixelCoverage']), _pct(d['frameCoverage']))
             if d['absRel'] is not None else 'none (px %s, frames %s)' % (_pct(d['pixelCoverage']), _pct(d['frameCoverage'])))
    pts = ('%s / %s (%d points, false %s, unsupported %s, px %s, frames %s)' % (_fmt(p['absRel'], 3), _fmt(p['delta125'], 3), p['points'], _pct(p['falseRate']),
                                                                                  _pct(p['unsupportedRate']), _pct(p['pixelCoverage']), _pct(p['frameCoverage']))
           if p['absRel'] is not None else 'none (%d points, px %s, frames %s)' % (p['points'] or 0, _pct(p['pixelCoverage']), _pct(p['frameCoverage'])))
    return [ate, dense, pts]


def table(report: dict) -> str:
    """One table per method id; never a mixed table. Every accuracy cell carries its coverage."""
    lines = [LANGUAGE_RULE, COVERAGE_RULE, '']
    for mid, block in report['methods'].items():
        lines.append('### %s' % mid)
        lines.append('#### Similarity-aligned (%s)' % SIM3)
        lines.append('| method | condition | set | rep | models (kept) | ATE Sim(3) with coverage | dense depth AbsRel / δ<1.25 with coverage | point depth AbsRel / δ<1.25 with coverage | RPE rot cons. / all-pairs deg | wall s | peak MiB |')
        lines.append('|' + '---|' * 11)
        for r in block['runs']:
            sf = r['summary']['scaleFree']
            rt = r.get('runtime') or {}
            lines.append('| %s | %s | %s | %s | %d (%d) | %s | %s | %s | %s / %s | %s | %s |' % (
                mid, r['condition'], r['set'], r['repeat'], r['registration']['models'], r['registration']['keptModels'], *_cells(r),
                _fmt(sf['rpeRotationConsecutiveRmse'], 3), _fmt(sf['rpeRotationAllPairsRmse'], 3),
                _fmt(rt.get('wallSeconds'), 1), _fmt(rt['peakRssBytes'] / 2 ** 20, 0) if rt.get('peakRssBytes') else '—'))
        lines.append('')
        lines.append('#### Absolute scale (no alignment scale applied; reported only for a method that claims metric scale)')
        lines.append('| method | condition | set | rep | ATE metric with coverage | dense depth metric with coverage | point depth metric with coverage |')
        lines.append('|' + '---|' * 7)
        for r in block['runs']:
            lines.append('| %s | %s | %s | %s | %s | %s | %s |' % (mid, r['condition'], r['set'], r['repeat'], *_cells(r, 'absoluteScale')))
        lines.append('')
    return '\n'.join(lines)


def condition_summary(report: dict) -> str:
    """One coverage-aware line per method, condition and frozen subset: ATE over the registered frames beside the
    unregistered share. Nothing silently drops a missing frame."""
    lines = ['| method | condition | subset | registered | unregistered | ATE Sim(3) over registered frames |', '|---|---|---|---|---|---|']
    order = [s['set'] for s in report['plan'].get('sets', [])]
    for mid, block in report['methods'].items():
        for cond in sorted({r['condition'] for r in block['runs']}):
            for set_name in order:
                runs = [r for r in block['runs'] if r['condition'] == cond and r['set'] == set_name and r['repeat'] == 1]
                if not runs:
                    continue
                t = runs[0]['summary']['similarityAligned']['trajectory']
                lines.append('| %s | %s | %s | %d/%d | %s | %s |' % (mid, cond, set_name, t['registered'], t['inputFrames'], _pct(t['unregisteredShare']),
                                                                    '%s (n=%d)' % (_fmt(t['ateRmse']), t['overFrames']) if t['ateRmse'] is not None else 'none (coverage 0)' if not t['registered'] else 'undetermined (n=%d)' % t['overFrames']))
    return '\n'.join(lines)


def comparison(report: dict) -> str:
    """Methods side by side, paired on the SAME frozen subset and condition. A method that registered nothing reads as
    coverage 0; a method with no run on that subset says so. Every row names its method."""
    lines = ['| subset | condition | method | ATE Sim(3) with coverage | dense depth AbsRel / δ<1.25 with coverage | point depth AbsRel / δ<1.25 with coverage | absolute scale |',
             '|---|---|---|---|---|---|---|']
    order = [s['set'] for s in report['plan'].get('sets', [])]
    methods = list(report['methods'])
    conditions = sorted({r['condition'] for b in report['methods'].values() for r in b['runs']})
    for set_name in order:
        for cond in conditions:
            if not any(r['set'] == set_name and r['condition'] == cond for b in report['methods'].values() for r in b['runs']):
                continue
            for mid in methods:
                runs = [r for r in report['methods'][mid]['runs'] if r['set'] == set_name and r['condition'] == cond and r['repeat'] == 1]
                if not runs:
                    lines.append('| %s | %s | %s | no run on this subset | — | — | — |' % (set_name, cond, mid))
                    continue
                r = runs[0]
                absolute = r['summary']['absoluteScale']
                lines.append('| %s | %s | %s | %s | %s | %s | %s |' % (set_name, cond, mid, *_cells(r),
                                                                    absolute['status'] if absolute['status'] == NOT_APPLICABLE_RELATIVE else
                                                                    'ATE %s' % _fmt(absolute['trajectory']['ateRmse'])))
    return '\n'.join(lines)


def canonical_bytes(value) -> bytes:
    return (json.dumps(value, indent=1, sort_keys=True) + '\n').encode()


def sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()
