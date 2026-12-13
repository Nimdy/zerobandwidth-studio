"""scene-geometry-localize/v1: register held-back photographs against one FROZEN scene-geometry-incremental model.

Executes only within the forensic sandbox under the pinned CPU pycolmap 3.13.0. The model is read as JSON and never
written; its bytes are hashed before and after. Nothing here can add a camera, a point or an observation to the model,
so no query photograph can influence it.

Method, in order:
1. Re-extract SIFT on every registered model photograph with the mapper's own recorded policy, through the mapper's own
   extraction code (geometry_incremental.extraction, loaded by its pinned path), and require that every keypoint the
   record lists in its primary view (keypoint index k -> xy, scale, orientation) is reproduced exactly, and that the
   retained feature count equals the record's. Any difference refuses the whole run: correspondences would be wrong.
2. Each query photograph: the same extraction; the mapper's owned exact matcher (geometry_child.descriptor_matches,
   L2 ratio at the mapper's matchRatio + mutual) against each registered model photograph's full retained descriptor
   set, kept only where the model keypoint observes a 3D point of the primary model; 2D-3D correspondences made
   one-to-one deterministically; absolute pose estimated, checked against abs_pose_min_num_inliers, then refined, exactly
   as COLMAP 3.13 IncrementalMapper::RegisterNextImage does for a camera no registered photograph has refined yet, under
   the mapper options the frozen model was mapped with (geometry_incremental.pipeline_options).
3. The query camera, by the model's intrinsics mode. 'estimated': the query gets its own camera initialized exactly as
   the mapper initialized every frame (geometry_incremental.build_database: SIMPLE_PINHOLE, focalLengthFactor x the
   larger side, centred principal point, no prior focal length), so COLMAP estimates and refines its focal length.
   Every other mode froze intrinsics: the query takes the primary model's one shared PINHOLE calibration, and COLMAP's
   rule (prior focal length, refinement off) holds it fixed; if the cameras do not share one, the query fails.

scene-geometry-localize-da3/v1 (localize_learned) registers against a frozen DA3-BASE learned-geometry run instead:
steps 2 and 3 are the same code under the incremental mapper's frozen default policy; the 3D points are the run's own
per-pixel geometry at SIFT keypoints of its input photographs (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md).
"""
import collections
import hashlib
import importlib.util
import json
import pathlib
import sys

import numpy as np
import pycolmap as pc
from PIL import Image

METHOD = 'scene-geometry-localize/v1'
SCHEMA = 'forensic-localization/v1'
REFUSAL_SCHEMA = 'forensic-localization-refusal/v1'
GEOMETRY_SCHEMA = 'forensic-geometry-incremental/v1'
THRESHOLDS = 'colmap-3.13-default/v1'
MAX_MODEL_BYTES = 32 * 1024 ** 2
MAX_REPORT = 8 * 1024 ** 2
LIMITATIONS = [
    'Registration means COLMAP 3.13 accepted an absolute pose under the recorded default thresholds against the frozen model; it is not proof that the pose is physically correct and does not establish camera accuracy.',
    'Poses are in the frozen model\'s own gauge: relative scale, arbitrary similarity frame. No metric claim.',
    'Query intrinsics follow the model\'s mode and are recorded per photograph: either the primary model\'s shared camera parameters held fixed (carrying the model\'s own claim: assumed, prior or calibration), or, in the estimated mode, a focal length estimated and refined by COLMAP from the mapper\'s assumed start with the principal point held at the centre. Neither is a calibration of the query camera.',
    'Correspondences come only from keypoints the frozen record lists as observing a 3D point in its primary view; points the view omits (its point limit) cannot be matched.',
    'The frozen record does not keep analyst masks; a model built with masks re-extracts differently and is refused, not localized.',
    'The model is read as JSON and never written; its SHA-256 is recorded before and after. A query never changes a camera, point or observation of the model.',
]


def load(name, filename):
    """A sibling owned source by its pinned path (the tool recipe grants exactly these files); its main never runs."""
    spec = importlib.util.spec_from_file_location(name, pathlib.Path(__file__).resolve().with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


INC = load('_forensic_geometry_incremental', 'geometry_incremental.py')
REF = INC.REF
clean, encoded = REF.clean, REF.encoded


class Refused(Exception):
    def __init__(self, code, reason):
        super().__init__(reason)
        self.code = code


def sha(raw): return hashlib.sha256(raw).hexdigest()


def read_model(path):
    raw = pathlib.Path(path).read_bytes()
    if len(raw) > MAX_MODEL_BYTES: raise Refused('model-unusable', 'The frozen model record exceeds 32 MiB')
    return raw


def primary_of(geometry):
    if not isinstance(geometry, dict) or geometry.get('schema') != GEOMETRY_SCHEMA: raise Refused('model-unusable', 'The model is not a scene-geometry-incremental record')
    index = geometry.get('primaryModelIndex')
    model = next((m for m in geometry.get('models', []) if m.get('index') == index), None) if type(index) is int else None
    if model is None or model.get('primary') is not True: raise Refused('model-unusable', 'The record has no primary model')
    return model


def shared_intrinsics(rows):
    """(params, (width, height), None, the model's intrinsics claim) when every registered camera of the primary model
    shares one PINHOLE parameter set at one image size, else (None, None, reason, None)."""
    params = {tuple(camera['params']) for _, camera in rows}
    sizes = {(frame['width'], frame['height']) for frame, _ in rows}
    if any(camera.get('model') != 'PINHOLE' for _, camera in rows): return None, None, 'the primary model has a non-PINHOLE camera', None
    if len(sizes) != 1: return None, None, 'the primary model\'s registered photographs have %d different image sizes' % len(sizes), None
    if len(params) != 1:
        return None, None, ('the primary model\'s %d registered cameras carry %d different PINHOLE parameter sets in a mode that froze intrinsics, '
                            'so there is no single fixed calibration to give a query and none is invented' % (len(rows), len(params))), None
    return [float(x) for x in next(iter(params))], next(iter(sizes)), None, (rows[0][1].get('intrinsicsClaim') or {}).get('claim')


def frame_input(display_sha, width, height):
    """The shape geometry_incremental.extraction reads. Masks are empty: the frozen record keeps none (see LIMITATIONS)."""
    return {'sourceIdentity': {'displaySha256': display_sha, 'width': width, 'height': height}, 'masks': []}


def verify_features(fid, keypoints, frame, view_frame):
    """Reasons the re-extraction differs from the record; empty means every recorded keypoint is reproduced exactly.

    Zero tolerance: the record writes each float32 keypoint value through float64 JSON, which round-trips exactly, so an
    unchanged extraction reproduces every value bit for bit (measured on the fixture: maximum difference 0). Any shift is
    a different extraction, and a different extraction can renumber keypoints, which would bind the wrong 3D points."""
    problems = []
    if frame.get('featureCount') != len(keypoints):
        problems.append('%s: %d features re-extracted, the record has %s' % (fid, len(keypoints), frame.get('featureCount')))
        return problems
    if view_frame is None or view_frame.get('state') != 'registered': return ['%s: the record\'s primary view does not list this registered frame' % fid]
    for feature in view_frame['features']:
        k = int(feature['id'])
        if not 0 <= k < len(keypoints): problems.append('%s: recorded keypoint %d is outside the re-extracted %d' % (fid, k, len(keypoints)));break
        recorded = np.array([feature['xy'][0], feature['xy'][1], feature['scale'], feature['orientation']], np.float32)
        if not np.array_equal(recorded, keypoints[k, :4].astype(np.float32)):
            problems.append('%s: keypoint %d re-extracted at %s, recorded at %s' % (fid, k, keypoints[k, :4].tolist(), recorded.tolist()));break
    return problems


MAPPER_KEYS = ('abs_pose_', 'min_focal_length_ratio', 'max_focal_length_ratio', 'max_extra_param', 'random_seed', 'constant_cameras')


def mapper_of(policy):
    """The mapper options the frozen model was mapped with: geometry_incremental.pipeline_options(policy).get_mapper()
    (COLMAP defaults; abs_pose_refine_focal_length follows ba_refine_focal_length, so it is true only in the estimated mode)."""
    return INC.pipeline_options(policy).get_mapper()


def estimation_options(mapper):
    estimation = pc.AbsolutePoseEstimationOptions()
    ransac = estimation.ransac;ransac.max_error = mapper.abs_pose_max_error;ransac.min_inlier_ratio = mapper.abs_pose_min_inlier_ratio
    ransac.random_seed = mapper.random_seed;estimation.ransac = ransac
    return estimation


def registration_options(mapper, camera):
    """COLMAP 3.13 IncrementalMapper::RegisterNextImage for a camera that no registered image has refined (each query is
    its own camera, never constant): RANSAC max_error = abs_pose_max_error, min_inlier_ratio = abs_pose_min_inlier_ratio,
    random_seed = the mapper's seed; estimate_focal_length = !has_prior_focal_length; refine focal length and extra
    parameters; then both focal flags off unless abs_pose_refine_focal_length, extra parameters off unless
    abs_pose_refine_extra_params."""
    estimation = estimation_options(mapper)
    refinement = pc.AbsolutePoseRefinementOptions()
    estimation.estimate_focal_length = not camera.has_prior_focal_length
    refinement.refine_focal_length = True;refinement.refine_extra_params = True
    if not mapper.abs_pose_refine_focal_length:
        estimation.estimate_focal_length = False;refinement.refine_focal_length = False
    if not mapper.abs_pose_refine_extra_params: refinement.refine_extra_params = False
    return estimation, refinement


def bogus(camera, mapper):
    """COLMAP's frame filter (min/max_focal_length_ratio, max_extra_param): a registration whose refined camera it would
    discard is reported failed, not registered."""
    if camera.has_bogus_params(mapper.min_focal_length_ratio, mapper.max_focal_length_ratio, mapper.max_extra_param):
        return 'refined camera %s is outside COLMAP\'s frame filter (focal length ratio %g..%g of the image size, extra parameters <= %g); COLMAP would discard this registration' % (
            [float(x) for x in camera.params], mapper.min_focal_length_ratio, mapper.max_focal_length_ratio, mapper.max_extra_param)
    return None


def per_query_intrinsics(policy):
    """True in the estimated mode, where the mapper gave every frame its own camera and refined its focal length; every
    other mode froze intrinsics, so a query takes the model's shared calibration."""
    return policy['intrinsicsMode'] == 'estimated'


def query_camera(policy, intrinsics, display_sha, width, height, keypoints):
    """(camera, record, reason). 'estimated': the mapper's own initialization of a new frame (geometry_incremental.build_database,
    reused, never copied). Other modes: the model's one shared PINHOLE calibration with a prior focal length."""
    if per_query_intrinsics(policy):
        frame = {'id': 'query', 'sourceIdentity': {'displaySha256': display_sha, 'width': width, 'height': height}}
        db, cameras, claims, initial = INC.build_database({1: frame}, {1: keypoints}, policy, None)
        db.close()
        return cameras[1], {'source': 'mapper-initialization-refined', 'initialParams': initial[1], 'claim': claims[1]['claim']}, None
    params, size, why, claim = intrinsics
    if params is None: return None, None, 'intrinsics unavailable: ' + why
    if (width, height) != size: return None, None, 'intrinsics unavailable: the query is %dx%d, the model\'s cameras are %dx%d; intrinsics are held fixed and never rescaled' % (width, height, *size)
    camera = pc.Camera(model='PINHOLE', width=width, height=height, params=params);camera.has_prior_focal_length = True
    return camera, {'source': 'model-shared', 'initialParams': list(params), 'claim': claim}, None


def correspondences(votes):
    """One-to-one 2D-3D pairs: most model photographs agreeing first, then the smaller 3D point id, then the smaller query
    keypoint index; a query keypoint and a 3D point are each used once."""
    used_q, used_p, pairs = set(), set(), []
    for (q, pid), count in sorted(votes.items(), key=lambda item: (-item[1], int(item[0][1]), item[0][0])):
        if q in used_q or pid in used_p: continue
        used_q.add(q);used_p.add(pid);pairs.append((q, pid, count))
    return pairs


def failed(base, reason, **extra):
    return {**base, 'status': 'failed', 'reason': reason, 'params': None, 'worldToCameraR': None, 'worldToCameraT': None, 'center': None,
            'inliers': None, 'inlierRatio': None, 'reprojectionRmsPx': None, **extra}


def localize_query(display_sha, path, policy, model_frames, intrinsics, mapper):
    base = {'displaySha256': display_sha, 'frameId': None, 'width': None, 'height': None, 'featureCount': None, 'matchedObservations': None, 'correspondences': None, 'intrinsics': None}
    try:
        with Image.open(path) as im:
            fmt, (width, height) = im.format, im.size
    except (OSError, ValueError) as error:
        return failed(base, 'not a readable image: %s' % str(error)[:200])
    base.update(width=width, height=height)
    if fmt != 'PNG': return failed(base, 'not a PNG display photograph (%s)' % fmt)
    if not per_query_intrinsics(policy):
        _, _, why = query_camera(policy, intrinsics, display_sha, width, height, None)
        if why: return failed(base, why)
    try:
        keypoints, descriptors, _ = INC.extraction({1: frame_input(display_sha, width, height)}, {display_sha: path}, policy, {})
    except ValueError as error:
        return failed(base, 'feature extraction refused: %s' % error)
    keypoints, descriptors = keypoints[1], descriptors[1]
    base['featureCount'] = len(keypoints)
    votes = collections.Counter();matched = 0
    for row in model_frames:
        candidate, ratio_ok, mutual_ok, _ = REF.descriptor_matches(descriptors, row['descriptors'], policy['matchRatio'])
        for q, k in candidate[ratio_ok & mutual_ok].tolist():
            pid = row['observed'].get(k)
            if pid is not None: votes[(q, pid)] += 1;matched += 1
    pairs = correspondences(votes)
    base.update(matchedObservations=matched, correspondences=len(pairs))
    min_inliers = int(mapper.abs_pose_min_num_inliers)
    if len(pairs) < min_inliers:
        return failed(base, 'too few 2D-3D correspondences: %d, fewer than abs_pose_min_num_inliers=%d' % (len(pairs), min_inliers))
    points2d = np.array([keypoints[q, :2] for q, _, _ in pairs], np.float64)
    points3d = np.array([model_frames[0]['xyz'][pid] for _, pid, _ in pairs], np.float64)
    camera, record, _ = query_camera(policy, intrinsics, display_sha, width, height, keypoints)
    estimation, refinement = registration_options(mapper, camera)
    record.update(estimateFocalLength=estimation.estimate_focal_length, refineFocalLength=refinement.refine_focal_length, refineExtraParams=refinement.refine_extra_params, params=None)
    base['intrinsics'] = record
    estimate = pc.estimate_absolute_pose(points2d, points3d, camera, estimation)
    if estimate is None:
        return failed(base, 'absolute pose estimation (LO-RANSAC at max_error=%g px%s) returned no pose from %d correspondences' % (estimation.ransac.max_error, ', focal length estimated' if estimation.estimate_focal_length else '', len(pairs)))
    inliers = int(estimate['num_inliers'])
    if inliers < min_inliers:
        return failed(base, 'below COLMAP\'s minimum inliers: the estimated pose kept %d of %d correspondences within %g px; abs_pose_min_num_inliers=%d' % (inliers, len(pairs), estimation.ransac.max_error, min_inliers), inliers=inliers, inlierRatio=inliers / len(pairs))
    refined = pc.refine_absolute_pose(estimate['cam_from_world'], points2d, points3d, estimate['inlier_mask'], camera, refinement)
    if refined is None: return failed(base, 'absolute pose refinement failed after %d inliers' % inliers, inliers=inliers, inlierRatio=inliers / len(pairs))
    params = INC.pinhole_params(camera);record['params'] = params
    why = bogus(camera, mapper)
    if why: return failed(base, why, inliers=inliers, inlierRatio=inliers / len(pairs))
    pose = refined['cam_from_world'];r = np.asarray(pose.rotation.matrix(), np.float64);t = np.asarray(pose.translation, np.float64)
    mask = np.asarray(estimate['inlier_mask'], bool).reshape(-1)
    cam = points3d[mask] @ r.T + t
    projected = np.column_stack([params[0] * cam[:, 0] / cam[:, 2] + params[2], params[1] * cam[:, 1] / cam[:, 2] + params[3]])
    rms = float(np.sqrt(np.mean(np.sum((projected - points2d[mask]) ** 2, axis=1))))
    return {**base, 'status': 'registered', 'reason': None, 'params': params, 'worldToCameraR': r, 'worldToCameraT': t, 'center': -r.T @ t,
            'inliers': inliers, 'inlierRatio': inliers / len(pairs), 'reprojectionRmsPx': rms}


def thresholds(mapper, policy, extraction, against, options):
    """The recorded registration rule and every threshold it ran under (both methods; byte-identical for v1)."""
    return {'identity': THRESHOLDS, 'mapper': {k: v for k, v in clean(mapper.todict()).items() if k.startswith(MAPPER_KEYS)},
            'minNumInliers': int(mapper.abs_pose_min_num_inliers), 'ransac': clean(estimation_options(mapper).ransac.todict()),
            'absolutePoseRefinement': clean({k: v for k, v in pc.AbsolutePoseRefinementOptions().todict().items() if k not in ('refine_focal_length', 'refine_extra_params')}),
            'focalFlags': 'per frame in frames[].intrinsics (estimateFocalLength, refineFocalLength, refineExtraParams), set by the RegisterNextImage rule from the query camera and the mapper options',
            'matcher': {'implementation': 'owned-exact-l2-ratio-mutual/v1 (geometry_child.descriptor_matches)', 'ratio': policy['matchRatio'], 'mutual': True,
                        'against': against,
                        'correspondenceRule': 'one-to-one: most agreeing model photographs, then smaller 3D point id, then smaller query keypoint index'},
            'extraction': extraction,
            'rule': 'COLMAP 3.13 IncrementalMapper::RegisterNextImage for a camera not yet refined by any registered image, %s: estimate, require abs_pose_min_num_inliers, refine; then COLMAP\'s frame filter on the refined camera' % options}


# --- scene-geometry-localize-da3/v1: the same registration against a frozen DA3-BASE learned-geometry run -----------
METHOD_DA3 = 'scene-geometry-localize-da3/v1'
LEARNED_SCHEMA = 'recon-eval-reconstruction/v1'
LEARNED_MANIFEST_SCHEMA = 'da3-base-artifacts/v1'
MAX_ARRAYS_BYTES = 1024 ** 3
LIMITATIONS_DA3 = [
    'Registration means COLMAP 3.13 accepted an absolute pose under the recorded default thresholds against the frozen DA3-BASE geometry; it is not proof that the pose is physically correct and does not establish camera accuracy.',
    'Poses are in the DA3-BASE run\'s own frame and unit: relative scale, arbitrary similarity frame. No metric claim.',
    'The 3D side of every correspondence is DA3-BASE\'s own per-pixel world point (its predicted depth back-projected through its own predicted camera) at the nearest pixel to a SIFT keypoint of one of its input photographs. It is model output, not a triangulated or measured point.',
    'Each query gets its own camera initialized as the incremental mapper initializes a frame (SIMPLE_PINHOLE, 1.2 x the larger side, centred principal point); COLMAP estimates and refines its focal length. That is not a calibration of the query camera.',
    'No DA3-BASE confidence filter is applied: every lifted keypoint with a finite point is eligible.',
    'The DA3-BASE record, its manifest and its array archive are read and never written; each SHA-256 is recorded before and after.',
]


def file_sha(path, maximum):
    digest = hashlib.sha256();size = 0
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1 << 20), b''):
            size += len(block)
            if size > maximum: raise Refused('model-unusable', 'A frozen learned artifact exceeds its bound')
            digest.update(block)
    return digest.hexdigest()


def learned_member(archive, name, record):
    """One .npy member of the stored array archive, verified against its manifest row (bytes, SHA-256, shape, dtype)."""
    import io
    try:
        info = archive.getinfo(name)
    except KeyError:
        raise Refused('model-unusable', 'The learned array archive has no %s' % name)
    if info.compress_type != 0 or info.file_size != record.get('bytes') or info.file_size > 64 * 1024 ** 2:
        raise Refused('model-unusable', 'Learned array member %s is not the stored bytes its manifest names' % name)
    raw = archive.read(name)
    if sha(raw) != record.get('sha256'): raise Refused('model-unusable', 'Learned array member %s differs from its manifest' % name)
    array = np.load(io.BytesIO(raw), allow_pickle=False)
    if list(array.shape) != record.get('shape') or array.dtype.str != record.get('dtype'):
        raise Refused('model-unusable', 'Learned array member %s has another shape or dtype' % name)
    return array


def lift(keypoints, geometry):
    """keypoint index -> DA3 world point at the nearest pixel. SIFT keypoints put the top-left pixel centre at (0.5, 0.5);
    the provider's geometry is sampled at integer pixel centres, so the nearest pixel to (x, y) is (floor x, floor y)."""
    height, width = geometry.shape[:2]
    cols = np.clip(np.floor(keypoints[:, 0]).astype(np.int64), 0, width - 1)
    rows = np.clip(np.floor(keypoints[:, 1]).astype(np.int64), 0, height - 1)
    points = geometry[rows, cols].astype(np.float64)
    return {int(k): points[k] for k in np.flatnonzero(np.isfinite(points).all(axis=1))}


def localize_learned(request, paths):
    """scene-geometry-localize-da3/v1. Steps 2 and 3 of scene-geometry-localize/v1 unchanged (extraction, owned matcher,
    one-to-one correspondences, COLMAP 3.13 absolute pose, inlier minimum, refinement, frame filter, estimated-mode query
    camera) under the frozen incremental default policy. Step 1 differs: there is no SIFT record to reproduce, so each
    DA3 input photograph's keypoints are extracted with that policy and lifted through DA3-BASE's own dense geometry; each
    lifted keypoint is its own 3D point."""
    import zipfile
    policy = request['policy']
    if policy.get('version') != INC.POLICY_VERSION or policy.get('thresholds') != INC.THRESHOLDS or policy.get('intrinsicsMode') != 'estimated':
        raise ValueError('Learned localization runs only under the frozen incremental default policy')
    raw = read_model(paths[request['modelSha256']]);before = sha(raw)
    manifest_raw = read_model(paths[request['manifestSha256']]);manifest_before = sha(manifest_raw)
    arrays_path = paths[request['arraysSha256']];arrays_before = file_sha(arrays_path, MAX_ARRAYS_BYTES)
    if (before, manifest_before, arrays_before) != (request['modelSha256'], request['manifestSha256'], request['arraysSha256']):
        raise Refused('model-unusable', 'The learned artifacts differ from their sealed identities')
    document, manifest = json.loads(raw), json.loads(manifest_raw)
    if document.get('schema') != LEARNED_SCHEMA or manifest.get('schema') != LEARNED_MANIFEST_SCHEMA or (document.get('artifacts') or {}).get('sha256') != manifest_before:
        raise Refused('model-unusable', 'The model is not a DA3-BASE learned-geometry record with this manifest')
    frames = document['models'][0]['frames']
    if [f['key'] for f in frames] != [m['displaySha256'] for m in request['modelFrames']] or manifest.get('frameOrder') != [f['key'] for f in frames]:
        raise ValueError('Model photographs differ from the learned run\'s input photographs')
    inputs = {n: frame_input(f['key'], f['camera']['width'], f['camera']['height']) for n, f in enumerate(frames, 1)}
    keypoints, descriptors, extraction = INC.extraction(inputs, paths, policy, {})
    xyz, model_frames, lifted = {}, [], []
    with zipfile.ZipFile(arrays_path) as archive:
        for n, f in enumerate(frames, 1):
            name = 'geometry/%s.npy' % f['key']
            geometry = learned_member(archive, name, manifest['files'].get(name) or {})
            if geometry.shape != (f['camera']['height'], f['camera']['width'], 3): raise Refused('model-unusable', 'Learned geometry and its photograph differ in size')
            points = lift(keypoints[n], geometry);observed = {}
            for k in sorted(points):
                observed[k] = len(xyz);xyz[len(xyz)] = points[k]
            lifted.append({'frameId': f['key'], 'keypoints': int(len(keypoints[n])), 'lifted': len(observed)})
            model_frames.append({'frameId': f['key'], 'descriptors': descriptors[n], 'observed': observed, 'xyz': xyz})
    mapper = mapper_of(policy)
    unused = (None, None, 'not used in the estimated mode', None)
    results = [localize_query(q, paths[q], policy, model_frames, unused, mapper) for q in request['queries']]
    after = sha(read_model(paths[request['modelSha256']]))
    manifest_after = sha(read_model(paths[request['manifestSha256']]));arrays_after = file_sha(arrays_path, MAX_ARRAYS_BYTES)
    registered = sum(r['status'] == 'registered' for r in results)
    return clean({
        'schema': SCHEMA, 'method': METHOD_DA3,
        'model': {'sha256': before, 'sha256After': after, 'manifestSha256': manifest_before, 'manifestSha256After': manifest_after,
                  'arraysSha256': arrays_before, 'arraysSha256After': arrays_after, 'methodId': document.get('methodId'), 'registeredFrames': len(frames),
                  'lift': {'frames': lifted, 'points': len(xyz),
                           'rule': 'every retained SIFT keypoint of every DA3 input photograph, lifted to DA3-BASE\'s geometry/<display sha>.npy at pixel (floor x, floor y); one 3D point per lifted keypoint; no confidence filter'}},
        'modelMutated': (after, manifest_after, arrays_after) != (before, manifest_before, arrays_before),
        'thresholds': thresholds(mapper, policy, extraction,
                                 'each DA3 input photograph\'s full retained descriptor set; a match counts only where the model keypoint lifted to a finite DA3-BASE point',
                                 'under the incremental mapper\'s frozen default options (no DA3 run carries mapper options)'),
        'intrinsics': {'mode': 'estimated', 'source': 'mapper-initialization-refined',
                       'rule': 'each query gets its own camera initialized as the mapper initializes every frame (SIMPLE_PINHOLE, focalLengthFactor %s x the larger side, centred principal point, no prior focal length); '
                               'COLMAP estimates and refines its focal length; the principal point is not refined' % policy['focalLengthFactor'],
                       'shared': None},
        'policy': dict(policy),
        'frames': results,
        'summary': {'queried': len(results), 'registered': registered, 'failed': len(results) - registered},
        'labels': {'registration': request['labels']['registration']},
        'engine': {'name': 'pycolmap', 'version': pc.__version__, 'hasCuda': pc.has_cuda},
        'execution': {'extractionThreads': policy['threads'], 'matching': 'sequential, query against each DA3 input photograph in run order', 'randomSeed': policy['randomSeed'],
                      'determinism': 'Seeded LO-RANSAC, fixed frame and query order, deterministic correspondence rule.'},
        'limitations': list(LIMITATIONS_DA3),
    })


def localize(request, paths):
    """Pure over the request and scoped paths. Returns the localization record, or raises Refused."""
    if request.get('action') == 'localize' and request.get('method') == METHOD_DA3: return localize_learned(request, paths)
    if request.get('action') != 'localize' or request.get('method') != METHOD: raise ValueError('Unsupported action')
    model_path = paths[request['modelSha256']]
    raw = read_model(model_path);before = sha(raw)
    if before != request['modelSha256']: raise Refused('model-unusable', 'The model bytes differ from their sealed identity')
    geometry = json.loads(raw)
    primary = primary_of(geometry);policy = geometry['policy']
    if policy.get('version') != INC.POLICY_VERSION or policy.get('thresholds') != INC.THRESHOLDS: raise Refused('model-unusable', 'The model was mapped under another policy')
    cameras = {c['frameId']: c for c in primary['cameras']}
    rows = [(f, cameras[f['id']]) for f in geometry['frames'] if f['id'] in cameras]
    if [{'frameId': f['id'], 'displaySha256': f['displaySha256']} for f, _ in rows] != [{'frameId': m['frameId'], 'displaySha256': m['displaySha256']} for m in request['modelFrames']]:
        raise ValueError('Model photographs differ from the primary model registered frames')
    xyz = {p['id']: p['xyz'] for p in primary['points']}
    view = {row['id']: row for row in geometry['primaryView']['frames']}
    frames = {n: frame_input(f['displaySha256'], f['width'], f['height']) for n, (f, _) in enumerate(rows, 1)}
    keypoints, descriptors, extraction = INC.extraction(frames, paths, policy, {})
    problems = [];model_frames = [];observed_total = 0
    for n, (f, _) in enumerate(rows, 1):
        problems += verify_features(f['id'], keypoints[n], f, view.get(f['id']))
        if problems: continue  # every frame is still verified, so the refusal lists each differing frame
        observed = {int(feature['id']): feature['pointId'] for feature in view[f['id']]['features'] if feature['pointId'] in xyz}
        observed_total += len(observed)
        model_frames.append({'frameId': f['id'], 'descriptors': descriptors[n], 'observed': observed, 'xyz': xyz})
    if problems:
        raise Refused('model-features-differ', 'Re-extracting the model photographs with the mapper policy does not reproduce the record\'s keypoints, so 2D-3D correspondences would bind the wrong points; nothing was localized. ' + ' | '.join(problems[:8])[:3000])
    intrinsics = shared_intrinsics(rows)
    mapper = mapper_of(policy)
    results = [localize_query(q, paths[q], policy, model_frames, intrinsics, mapper) for q in request['queries']]
    after = sha(read_model(model_path))
    registered = sum(r['status'] == 'registered' for r in results)
    params, size, why, claim = intrinsics
    estimated = per_query_intrinsics(policy)
    return clean({
        'schema': SCHEMA, 'method': METHOD,
        'model': {'sha256': before, 'sha256After': after, 'primaryModelIndex': primary['index'], 'registeredFrames': len(rows),
                  'featureCheck': {'framesVerified': len(rows), 'recordedObservationsVerified': sum(len(view[f['id']]['features']) for f, _ in rows),
                                   'observationsUsable': observed_total, 'rule': 'retained feature count equal and every recorded keypoint (xy, scale, orientation) reproduced exactly as float32'}},
        'modelMutated': after != before,
        'thresholds': thresholds(mapper, policy, extraction,
                                 'each registered model photograph\'s full retained descriptor set; a match counts only where the model keypoint observes a primary-model 3D point',
                                 'under the mapper options the model was mapped with'),
        'intrinsics': {'mode': policy['intrinsicsMode'],
                       'source': 'mapper-initialization-refined' if estimated else 'model-shared' if params is not None else 'unavailable',
                       'rule': ('each query gets its own camera initialized as the mapper initialized every frame (SIMPLE_PINHOLE, focalLengthFactor %s x the larger side, centred principal point, no prior focal length); '
                                'COLMAP estimates and refines its focal length; the principal point is not refined' % policy['focalLengthFactor']) if estimated else
                               'the primary model\'s one shared PINHOLE calibration with a prior focal length; refinement is off in this mode, so it is held fixed',
                       'shared': {'params': params, 'width': size[0] if size else None, 'height': size[1] if size else None, 'reason': why, 'modelClaim': claim}},
        'frames': results,
        'summary': {'queried': len(results), 'registered': registered, 'failed': len(results) - registered},
        'labels': {'registration': request['labels']['registration']},
        'engine': {'name': 'pycolmap', 'version': pc.__version__, 'hasCuda': pc.has_cuda},
        'execution': {'extractionThreads': policy['threads'], 'matching': 'sequential, query against each model photograph in record order', 'randomSeed': policy['randomSeed'],
                      'determinism': 'Seeded LO-RANSAC, fixed frame and query order, deterministic correspondence rule. Repeat runs on the synthetic fixture were byte-identical; other inputs are not assumed.'},
        'limitations': list(LIMITATIONS),
    })


def write_json(path, value):
    data = encoded(value)
    if len(data) > MAX_REPORT: raise ValueError('Localization record exceeds 8 MiB')
    with open(path, 'wb') as stream: stream.write(data)


def main():
    if pc.__version__ != '3.13.0' or pc.has_cuda: raise RuntimeError('Pinned CPU reference identity mismatch')
    pc.logging.logtostderr = True;pc.logging.minloglevel = pc.logging.WARNING
    request_path = pathlib.Path(sys.argv[1]);destination = pathlib.Path(sys.argv[2]);raw = request_path.read_bytes()
    if len(raw) > 4 * 1024 ** 2: raise ValueError('Request exceeds bound')
    if len(sys.argv[3:]) % 2: raise ValueError('Malformed fixed artifact arguments')
    request = json.loads(raw);paths = dict(zip(sys.argv[3::2], sys.argv[4::2]))
    try:
        result = localize(request, paths)
    except Refused as refusal:
        write_json(destination / 'localization.json', {'schema': REFUSAL_SCHEMA, 'method': METHOD_DA3 if request.get('method') == METHOD_DA3 else METHOD, 'code': refusal.code, 'reason': str(refusal)})
        print(json.dumps({'refused': refusal.code}))
        return
    write_json(destination / 'localization.json', result)
    print(json.dumps({'queried': result['summary']['queried'], 'registered': result['summary']['registered'], 'relativeScale': True}))


if __name__ == '__main__': main()
