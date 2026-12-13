"""TUM RGB-D layout: plan freezing (reads only the input list and checksums) and the evaluation-only reference.

Expected layout under the dataset directory the user names:
  inputs/rgb.txt, inputs/rgb/*.png          the method inputs
  SHA256SUMS                                 checksums, paths relative to the dataset directory
  evaluation/groundtruth.txt, depth.txt, depth/*.png   EVALUATION-ONLY (never given to a method)
  evaluation/associations-rgb-groundtruth.txt, associations-rgb-depth.txt   optional pre-computed associations
Depth PNGs are 16-bit, metres x 5000 (TUM file formats page); 0 means no measurement.
"""
from __future__ import annotations

import pathlib

import numpy as np

from evalcore import Reference, Refusal

PLAN_SCHEMA = 'recon-eval-plan/v1'
DEPTH_FACTOR = 5000.0
MAX_ASSOCIATION_SECONDS = 0.02


def _rows(path: pathlib.Path):
    for line in path.read_text().splitlines():
        if line.startswith('#') or not line.strip():
            continue
        yield line.split()


def quat_to_R(qx, qy, qz, qw):
    q = np.array([qw, qx, qy, qz], float)
    q /= np.linalg.norm(q)
    w, x, y, z = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def select_frames(times, base: int = 16, dense: int = 60):
    """Evenly spaced time targets -> nearest frame. Held-out = nearest frame to the midpoint between base-set frames
    g and g+1 for g = 0, 2, ...; dense = `dense` targets, nearest frame not held out; sparse levels nest by halving."""
    t0, t1 = times[0], times[-1]

    def nearest(target, exclude=()):
        best = None
        for i, t in enumerate(times):
            if i in exclude:
                continue
            if best is None or abs(t - target) < abs(times[best] - target):
                best = i
        return best

    base_set = [nearest(t0 + k * (t1 - t0) / (base - 1)) for k in range(base)]
    if len(set(base_set)) != base:
        raise Refusal('the sequence is too short for %d distinct base frames' % base)
    held = [nearest((times[base_set[g]] + times[base_set[g + 1]]) / 2, set(base_set)) for g in range(0, base - 1, 2)]
    if len(set(held)) != len(held) or set(held) & set(base_set):
        raise Refusal('held-out frames are not distinct from the base set')
    dense_set = []
    for k in range(dense):
        dense_set.append(nearest(t0 + k * (t1 - t0) / (dense - 1), set(held) | set(dense_set)))
    if len(set(dense_set)) != dense:
        raise Refusal('the sequence is too short for %d distinct dense frames' % dense)
    levels = {'sparse%d' % base: base_set}
    current, size = base_set, base
    while size > 2:
        current, size = current[0::2], len(current[0::2])
        levels['sparse%d' % size] = current
    levels['dense%d' % dense] = dense_set
    return levels, held


def freeze_plan(dataset: pathlib.Path, name: str, base: int = 16, dense: int = 60, published_calibration=None, calibration_source=None) -> dict:
    """A plan chosen before any run, from the input list and checksums alone."""
    dataset = pathlib.Path(dataset)
    rows = sorted((float(r[0]), r[0], r[1]) for r in _rows(dataset / 'inputs/rgb.txt'))
    sums = {}
    for line in (dataset / 'SHA256SUMS').read_text().splitlines():
        if line.strip():
            sha, path = line.split(None, 1)
            sums[path.strip()] = sha
    times = [t for t, _, _ in rows]
    levels, held = select_frames(times, base, dense)

    def frames(indices):
        out = []
        for i in sorted(indices):
            file = 'inputs/' + rows[i][2]
            if file not in sums:
                raise Refusal('%s has no checksum in SHA256SUMS' % file)
            out.append({'index': i, 'key': rows[i][1], 'timestamp': rows[i][1], 'file': file, 'sha256': sums[file]})
        return out

    conditions = {'images-only': {'kind': 'images-only', 'label': 'images only; the method\'s own intrinsics assumption'}}
    if published_calibration is not None:
        if not calibration_source:
            raise Refusal('a published-calibration condition must cite its source')
        conditions['published-calibration'] = {
            'kind': 'published-calibration', 'label': 'published calibration supplied as an analyst calibration (a separate, labelled condition)',
            'calibration': {'params': [float(x) for x in published_calibration], 'source': calibration_source}}
    return {'schema': PLAN_SCHEMA, 'dataset': {'name': name, 'layout': 'tum-rgbd', 'frames': len(rows), 'durationSeconds': round(times[-1] - times[0], 3),
                                               'inputsRead': ['inputs/rgb.txt', 'SHA256SUMS'],
                                               'evaluationOnly': 'evaluation/* is read only by the scorer, never by a method'},
            'selection': {'rule': 'nearest rgb.txt timestamp to evenly spaced targets across [first, last]; held-out = nearest frame to the time '
                                  'midpoint between base-set frames g and g+1 for g = 0,2,...; dense targets skip held-out frames; sparse levels halve the base set',
                          'base': base, 'dense': dense},
            'sets': {k: frames(v) for k, v in levels.items()}, 'heldOut': frames(held), 'conditions': conditions,
            'stopRule': 'One run per condition and set, plus at most one repeat for determinism. No tuning; no rerun with changed settings.'}


def _associate(first: dict, second: dict, max_difference=MAX_ASSOCIATION_SECONDS):
    """TUM associate.py: greedy unique nearest-timestamp matching."""
    candidates = sorted((abs(float(a) - float(b)), a, b) for a in first for b in second if abs(float(a) - float(b)) < max_difference)
    used_a, used_b, out = set(), set(), {}
    for _, a, b in candidates:
        if a in used_a or b in used_b:
            continue
        used_a.add(a)
        used_b.add(b)
        out[a] = b
    return out


def load_reference(dataset: pathlib.Path, keys, focal=None, focal_source=None) -> Reference:
    """EVALUATION-ONLY reference for the given rgb timestamps."""
    dataset = pathlib.Path(dataset)
    ev = dataset / 'evaluation'
    keys = set(keys)
    poses, depth_files = {}, {}
    assoc_gt = ev / 'associations-rgb-groundtruth.txt'
    if assoc_gt.exists():
        for r in _rows(assoc_gt):
            if r[0] in keys:
                poses[r[0]] = (quat_to_R(*map(float, r[6:10])), np.array([float(v) for v in r[3:6]]))
    else:
        gt = {r[0]: r for r in _rows(ev / 'groundtruth.txt')}
        for k, g in _associate({k: None for k in keys}, gt).items():
            r = gt[g]
            poses[k] = (quat_to_R(*map(float, r[4:8])), np.array([float(v) for v in r[1:4]]))
    assoc_depth = ev / 'associations-rgb-depth.txt'
    if assoc_depth.exists():
        for r in _rows(assoc_depth):
            if r[0] in keys and len(r) > 3:
                depth_files[r[0]] = r[3]
    else:
        depth = {r[0]: r[1] for r in _rows(ev / 'depth.txt')}
        for k, d in _associate({k: None for k in keys}, depth).items():
            depth_files[k] = depth[d]

    def depth_loader(key):
        name = depth_files.get(key)
        if name is None:
            return None
        from PIL import Image  # evaluation depth only
        raw = np.asarray(Image.open(ev / name), dtype=np.float64)
        return raw / DEPTH_FACTOR

    return Reference('TUM RGB-D %s (evaluation-only ground truth and depth)' % dataset.name, poses, depth_loader, focal=focal, focal_source=focal_source)
