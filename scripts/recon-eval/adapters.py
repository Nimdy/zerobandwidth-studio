"""Adapters from a method's own output to recon-eval-reconstruction/v1.

Each adapter keeps the method id it read, so F4 and new-method results never meet in one table without it.
Frame keys are the dataset's frame identities (for TUM RGB-D, the rgb.txt timestamp), supplied by a frame map that
the run wrote when it copied the inputs (method frame id -> dataset key).
"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import pathlib
import zipfile

import numpy as np

from evalcore import RECONSTRUCTION_SCHEMA, Refusal

INCREMENTAL_SCHEMA = 'forensic-geometry-incremental/v1'
INCREMENTAL_METHOD = 'scene-geometry-incremental/v1'
F4_SCHEMA = 'forensic-geometry/v1'
F4_METHOD = 'scene-geometry (F4)'
LOCALIZATION_SCHEMA = 'forensic-localization/v1'
LOCALIZATION_METHOD = 'scene-geometry-localize/v1'
LOCALIZATION_METHOD_DA3 = 'scene-geometry-localize-da3/v1'
LEARNED_SOURCE_SCHEMA = 'da3-base-provider/v1'
LEARNED_MANIFEST_SCHEMA = 'da3-base-artifacts/v1'
LEARNED_ARRAYS = 'learned-geometry-arrays.npz'
# The step-0 initialization of gaussian-reconstruction-da3-init/v1, scored as its own method (never in DA3's table).
INIT_METHOD = 'gaussian-reconstruction-da3-init/v1 step 0 (DA3 init points)'


def frame_map_from(value: dict) -> dict:
    """Accept a plain {methodFrameId: key} object or a run record carrying `frameIdToTimestamp`."""
    mapping = value.get('frameIdToTimestamp', value) if isinstance(value, dict) else None
    if not isinstance(mapping, dict) or not mapping or not all(isinstance(v, str) for v in mapping.values()):
        raise Refusal('the frame map is not an object of method frame id -> dataset key')
    return mapping


def run_record_from(value: dict | None) -> dict | None:
    if not value:
        return None
    rss = value.get('peakRssKiB')
    return {'wallSeconds': value.get('wallSeconds'), 'peakRssBytes': None if rss is None else int(rss) * 1024,
            'peakDeviceBytes': value.get('peakDeviceBytes'), 'exitCode': value.get('exitCode'),
            'source': 'the run record written beside the method output (wall clock and /usr/bin/time -v peak RSS of the method child)'}


def _key(mapping, frame_id):
    if frame_id not in mapping:
        raise Refusal('frame %s is missing from the frame map' % frame_id)
    return mapping[frame_id]


def _camera(cam, width, height):
    return {'model': cam.get('model', 'PINHOLE'), 'params': list(cam['params']), 'width': width, 'height': height}


def from_incremental(result: dict, mapping: dict, condition: str, set_name: str, repeat: int = 1, run_record=None, source_sha=None) -> dict:
    if result.get('schema') != INCREMENTAL_SCHEMA or result.get('method') != INCREMENTAL_METHOD:
        raise Refusal('not a %s record' % INCREMENTAL_SCHEMA)
    sizes = {f['id']: (int(f['width']), int(f['height'])) for f in result['frames']}
    observations = {}
    for frame in (result.get('primaryView') or {}).get('frames', []):
        for feature in frame.get('features', []):
            if feature.get('pointId') is not None:
                observations.setdefault(str(feature['pointId']), []).append({'key': _key(mapping, frame['id']), 'xy': list(feature['xy'])})
    models = []
    for m in result['models']:
        frames = []
        for c in m['cameras']:
            w, h = sizes[c['frameId']]
            frames.append({'key': _key(mapping, c['frameId']), 'role': 'input', 'camera': _camera(c, w, h),
                           'worldToCameraR': c['worldToCameraR'], 'worldToCameraT': c['worldToCameraT'],
                           'intrinsicsClaim': (c.get('intrinsicsClaim') or {}).get('claim')})
        points = []
        for p in m.get('points', []):
            seeing = sorted({_key(mapping, i) for i in p.get('frameIds', [])})
            points.append({'xyz': p['xyz'], 'frames': seeing, 'support': len(seeing), 'trackLength': p.get('trackLength'),
                           'observations': observations.get(str(p['id']), []) if m.get('primary') else []})
        models.append({'index': m['index'], 'status': 'kept' if m['status'] == 'kept' else 'discarded', 'primary': bool(m.get('primary')),
                       'frames': frames, 'points': points})
    return {'schema': RECONSTRUCTION_SCHEMA, 'methodId': INCREMENTAL_METHOD, 'sourceSchema': INCREMENTAL_SCHEMA, 'condition': condition,
            'set': set_name, 'repeat': repeat, 'scale': 'relative', 'scaleSource': 'the record\'s coordinate system and limitations: relative scale, arbitrary gauge per model',
            'inputFrames': [_key(mapping, f['id']) for f in result['frames']], 'models': models, 'runRecord': run_record_from(run_record),
            'sourceSha256': source_sha}


def from_f4(result: dict, mapping: dict, condition: str, set_name: str, repeat: int = 1, run_record=None, source_sha=None) -> dict:
    if result.get('schema') != F4_SCHEMA:
        raise Refusal('not a %s artifact' % F4_SCHEMA)
    if (result.get('coordinateSystem') or {}).get('scale') != 'relative':
        raise Refusal('F4 geometry declares relative scale; this artifact does not')
    frames, seeing, obs = [], {}, {}
    for f in result['frames']:
        if f['state'] != 'registered' or f.get('camera') is None:
            continue
        key = _key(mapping, f['id'])
        c = f['camera']
        frames.append({'key': key, 'role': 'input', 'camera': _camera(c, int(f['width']), int(f['height'])),
                       'worldToCameraR': c['worldToCameraR'], 'worldToCameraT': c['worldToCameraT'],
                       'intrinsicsClaim': (c.get('intrinsicsSource') or {}).get('status')})
        for feature in f.get('features', []):
            if feature.get('pointId') is not None:
                pid = str(feature['pointId'])
                seeing.setdefault(pid, set()).add(key)
                obs.setdefault(pid, []).append({'key': key, 'xy': list(feature['xy'])})
    points = [{'xyz': p['xyz'], 'frames': sorted(seeing.get(str(p['id']), ())), 'support': len(seeing.get(str(p['id']), ())),
               'trackLength': p.get('trackLength'), 'observations': obs.get(str(p['id']), [])} for p in result.get('points', [])]
    models = [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': points}] if frames else []
    return {'schema': RECONSTRUCTION_SCHEMA, 'methodId': F4_METHOD, 'sourceSchema': F4_SCHEMA, 'condition': condition, 'set': set_name,
            'repeat': repeat, 'scale': 'relative', 'scaleSource': 'forensic-geometry/v1 coordinateSystem.scale = relative',
            'inputFrames': [_key(mapping, f['id']) for f in result['frames']], 'models': models, 'runRecord': run_record_from(run_record),
            'sourceSha256': source_sha}


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def from_learned(result: dict, mapping: dict, condition: str, set_name: str, repeat: int = 1, run_record=None, source_sha=None,
                 source_dir=None, out_dir=None, init_grid=None) -> dict:
    """Re-key one governed DA3-BASE run (reconstruction.json with its artifacts.json and learned-geometry-arrays.npz in
    `source_dir`) from display SHA-256 to the dataset keys of the frame map.

    Only keys, the set/condition labels and file locations change: every camera is the provider's, and every array is
    the provider's bytes, each checked against artifacts.json (SHA-256 and length) before it is written under `out_dir`.
    sourceSha256 becomes reconstruction.json's own SHA-256 (the model a scene-geometry-localize-da3/v1 record names);
    the provider's raw-output SHA-256 is kept as providerSourceSha256; learnedArtifacts binds the manifest and arrays.

    init_grid=(stride, offset): the step-0 initialization of gaussian-reconstruction-da3-init/v1 instead of DA3's own
    row: every view's DA3 world point at pixels x = offset, offset + stride, ... (the same for y), each a point seen by
    its own view at that pixel (the provider's integer pixel centres), with no confidence filter. A non-finite sampled
    point refuses, as the training child does. The per-view depth maps stay attached, so every point is also checked
    against the other views' DA3 depth (cross-view consistency)."""
    if result.get('schema') != RECONSTRUCTION_SCHEMA or result.get('sourceSchema') != LEARNED_SOURCE_SCHEMA:
        raise Refusal('not a DA3-BASE %s document' % RECONSTRUCTION_SCHEMA)
    if source_dir is None or out_dir is None or not source_sha:
        raise Refusal('the learned adapter needs the run directory, an output directory and the document\'s SHA-256')
    source_dir, out_dir = pathlib.Path(source_dir), pathlib.Path(out_dir)
    manifest_raw = (source_dir / 'artifacts.json').read_bytes()
    manifest = json.loads(manifest_raw)
    if (result.get('artifacts') or {}).get('sha256') != _sha(manifest_raw) or manifest.get('schema') != LEARNED_MANIFEST_SCHEMA:
        raise Refusal('artifacts.json is not the manifest the learned document names')
    if manifest.get('rawOutputSha256') != result.get('sourceSha256') or manifest.get('frameOrder') != result.get('inputFrames'):
        raise Refusal('artifacts.json differs from its learned document')
    files = manifest.get('files') or {}
    keys = {sha: _key(mapping, sha) for sha in result['inputFrames']}

    def rekey(name):
        folder, _, base = name.rpartition('/')
        stem = base[:-4] if base.endswith('.npy') else None
        return '%s/%s.npy' % (folder, keys[stem]) if stem in keys and folder else name

    arrays_raw = (source_dir / LEARNED_ARRAYS).read_bytes()
    with zipfile.ZipFile(io.BytesIO(arrays_raw)) as archive:
        if sorted(archive.namelist()) != sorted(files):
            raise Refusal('the archive members differ from artifacts.json')
        for name, row in files.items():
            data = archive.read(name)
            if _sha(data) != row.get('sha256') or len(data) != row.get('bytes'):
                raise Refusal('array %s differs from artifacts.json' % name)
            target = out_dir / rekey(name)
            if target.exists() and target.read_bytes() != data:
                raise Refusal('%s exists with other bytes; nothing is overwritten' % target)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
    out = copy.deepcopy(result)
    out.update(inputFrames=[keys[s] for s in result['inputFrames']], set=set_name, condition=condition, repeat=repeat,
               sourceSha256=source_sha, providerSourceSha256=result.get('sourceSha256'),
               learnedArtifacts={'manifestSha256': _sha(manifest_raw), 'arraysSha256': _sha(arrays_raw)},
               rekeyedFrom={'reconstructionSha256': source_sha, 'governedSet': result.get('set'), 'governedCondition': result.get('condition'),
                            'note': 'keys, set/condition labels and file locations changed only; cameras and arrays byte-identical'})
    if run_record:
        out['runRecord'] = run_record_from(run_record)
    primary = [m for m in out['models'] if m.get('primary')]
    if len(primary) != 1:
        raise Refusal('the learned document has no single primary model')
    for model in out['models']:
        for frame in model['frames']:
            sha = frame['key']
            frame['key'] = _key(mapping, sha)
            for field in ('depth', 'confidence'):
                if frame.get(field):
                    if frame[field].get('path') not in files:
                        raise Refusal('frame %s names a %s array outside artifacts.json' % (sha, field))
                    frame[field] = dict(frame[field], path=rekey(frame[field]['path']))
    if init_grid is not None:
        stride, offset = (int(v) for v in init_grid)
        if not 0 <= offset < stride <= 64:
            raise Refusal('the init grid needs 0 <= offset < stride <= 64')
        points, per_view, display = [], {}, {key: sha for sha, key in keys.items()}
        for frame in primary[0]['frames']:
            name = 'geometry/%s.npy' % display[frame['key']]
            if name not in files:
                raise Refusal('view %s has no dense geometry' % frame['key'])
            geometry = np.load(out_dir / rekey(name), allow_pickle=False)
            h, w = int(frame['camera']['height']), int(frame['camera']['width'])
            if geometry.shape != (h, w, 3):
                raise Refusal('view %s geometry is not %dx%dx3' % (frame['key'], h, w))
            ys, xs = range(offset, h, stride), range(offset, w, stride)
            sampled = geometry[offset::stride, offset::stride].astype(float)
            if not np.isfinite(sampled).all():
                raise Refusal('view %s has a non-finite sampled point; the frozen rule never filters' % frame['key'])
            for j, y in enumerate(ys):
                for i, x in enumerate(xs):
                    points.append({'xyz': sampled[j, i].tolist(), 'frames': [frame['key']], 'support': 1, 'trackLength': 1,
                                   'observations': [{'key': frame['key'], 'xy': [float(x), float(y)]}]})
            per_view[frame['key']] = len(ys) * len(xs)
        primary[0]['points'] = points
        out['methodId'] = INIT_METHOD
        out['initGrid'] = {'stride': stride, 'offset': offset, 'pointsPerView': per_view, 'points': len(points),
                           'rule': 'every view\'s DA3 world point at x = offset + k*stride, y = offset + l*stride; no confidence filter'}
    return out


def add_localization(recon: dict, localization: dict, mapping: dict, depth_paths: dict | None = None) -> dict:
    """Attach a scene-geometry-localize/v1 (or -da3/v1) record's held-back photographs to the primary model as role `held-out`.

    The localization must have been made against the very record this reconstruction was adapted from (its model
    SHA-256 equals the reconstruction's sourceSha256) and must not have changed it; a DA3 localization must also name
    the run's own manifest and arrays, unchanged, and an incremental one may not be attached to a DA3 run. Each held-back
    photograph is looked up in the frame map by its display SHA-256. A registered one joins the primary model with its
    localized pose (the model's gauge); a failed one is listed with its recorded reason and never given a pose. Held-out
    frames never enter `inputFrames`. depth_paths: optional key -> .npy path (camera-z, method units) of a rendering at
    the localized pose."""
    method = localization.get('method')
    if localization.get('schema') != LOCALIZATION_SCHEMA or method not in (LOCALIZATION_METHOD, LOCALIZATION_METHOD_DA3):
        raise Refusal('not a %s record' % LOCALIZATION_SCHEMA)
    model = localization.get('model') or {}
    source = recon.get('sourceSha256')
    if not source or model.get('sha256') != source or model.get('sha256After') != source or localization.get('modelMutated') is not False:
        raise Refusal('the localization was not made against this reconstruction\'s unchanged model')
    learned = recon.get('learnedArtifacts')
    if (method == LOCALIZATION_METHOD_DA3) != bool(learned):
        raise Refusal('the localization method does not match the kind of reconstruction')
    if learned and any(model.get(k) != learned[v] for k, v in (('manifestSha256', 'manifestSha256'), ('manifestSha256After', 'manifestSha256'),
                                                               ('arraysSha256', 'arraysSha256'), ('arraysSha256After', 'arraysSha256'))):
        raise Refusal('the localization was not made against this run\'s unchanged learned artifacts')
    out = copy.deepcopy(recon)
    primary = [m for m in out['models'] if m.get('primary')]
    if len(primary) != 1:
        raise Refusal('the reconstruction has no single primary model to localize against')
    inputs = set(out['inputFrames'])
    registered, failed = [], []
    for f in localization.get('frames') or []:
        key = _key(mapping, f['displaySha256'])
        if key in inputs:
            raise Refusal('held-back frame %s was an input to the method' % key)
        if f['status'] != 'registered':
            failed.append({'key': key, 'reason': f.get('reason')})
            continue
        frame = {'key': key, 'role': 'held-out', 'camera': {'model': 'PINHOLE', 'params': list(f['params']), 'width': int(f['width']), 'height': int(f['height'])},
                 'worldToCameraR': f['worldToCameraR'], 'worldToCameraT': f['worldToCameraT'],
                 'intrinsicsClaim': 'localized against the frozen DA3 geometry' if learned else 'localized against the frozen model'}
        if depth_paths and key in depth_paths:
            frame['depth'] = {'kind': 'camera-z', 'path': depth_paths[key]}
        primary[0]['frames'].append(frame)
        registered.append(key)
    out['heldOutLocalization'] = {'method': method, 'registered': registered, 'failed': failed,
                                  'label': 'registration against the frozen model; accuracy is measured here, evaluation-only'}
    return out


def heldout_depth_files(renders, evaluation: dict, mapping: dict, out_dir: pathlib.Path) -> dict:
    """Writes each held-back rendered depth of a gaussian-reconstruction/v1 job (`heldout-renders.npz` member depth_XX,
    expected camera-z in the model's units, XX = the evaluation's held-back view index) as <out_dir>/heldout-depth/<key>.npy.
    Returns key -> path relative to out_dir. Rendered expected depth, not first-hit or measured depth."""
    target = pathlib.Path(out_dir) / 'heldout-depth'
    target.mkdir(parents=True, exist_ok=True)
    paths = {}
    for view in evaluation['appearance']['heldOut']['views']:
        key = _key(mapping, view['displaySha256'])
        member = 'depth_%02d' % int(view['index'])
        if member not in renders:
            raise Refusal('the renders carry no %s for held-back view %s' % (member, key))
        np.save(target / ('%s.npy' % key), np.asarray(renders[member], np.float32), allow_pickle=False)
        paths[key] = 'heldout-depth/%s.npy' % key
    return paths


ADAPTERS = {'incremental': from_incremental, 'f4': from_f4, 'learned': from_learned}
