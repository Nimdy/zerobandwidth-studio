"""scene-geometry-incremental/v1: COLMAP 3.13 full incremental mapping, run as a separately versioned method.

Executes only within the forensic sandbox under the pinned CPU pycolmap. F4 (geometry_child.py,
reference-geometry-policy/v1) is not changed; this child loads F4's owned exact matcher and point-error
rule from that file by its pinned path, so both methods match descriptors and export points the same way.

What differs from F4: every image can start or join any number of models (COLMAP's own multiple-model
loop), local bundle adjustment after each registration, retriangulation and track completion/merging
inside the iterative refinements, COLMAP's default thresholds, up to 64 frames, a per-image registration
log, and a wide-baseline link guard. Models are never merged: each keeps its own gauge.
"""
import copy
import hashlib
import importlib.util
import json
import math
import pathlib
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pycolmap as pc
from PIL import Image

METHOD = 'scene-geometry-incremental/v1'
SCHEMA = 'forensic-geometry-incremental/v1'
POLICY_VERSION = 'incremental-geometry-policy/v1'
THRESHOLDS = 'colmap-3.13-default/v1'
GUARD_VERSION = 'wide-baseline-link-guard/v1'
# COLMAP 3.13 IncrementalPipeline::ReconstructSubModel: after this many failed trials on a small model, give up the
# current initial pair and try another.
MIN_INITIAL_REG_TRIALS = 30
MAX_RAW_FEATURES = 8192
# The mapper (registration, triangulation, Ceres bundle adjustment) runs on one thread. Measured 2026-12-10 on
# textured-object-ring/v1 two-clusters: at 4 mapper threads, one of three repeat runs in one process kept one model
# instead of two; at 1 thread every repeat was byte-identical. Extraction and matching use the declared threads
# (their outputs were identical at 1 and 4 threads).
MAPPER_THREADS = 1
VIEW_POINT_LIMIT = 50000
VIEW_FEATURE_LIMIT = 150000
COORDINATES = {'handedness': 'right', 'cameraAxes': 'x-right-y-down-z-forward', 'poseConvention': 'world-to-camera', 'scale': 'relative'}
LIMITATIONS = [
    'Relative scale and an arbitrary gauge per model; models are separate components and their coordinates are not comparable with each other.',
    'Registration means COLMAP accepted a pose under the recorded thresholds; it is not proof that the pose is physically correct. The wide-baseline guard flags registrations without a close, well-supported neighbour; an unflagged registration is not thereby verified.',
    'Intrinsics are claims labelled by their mode (assumed, declared metadata prior, estimated, analyst calibration); none is an independent calibration.',
    'SIFT runs on the exact display PNGs converted to grayscale by Pillow; source bytes are unchanged and nothing is resized by this method.',
    'No camera from this method is accepted as F5 camera authority; F5 consumes only F4 solutions or generator ground truth.',
    'Static-scene support means consistency of matched observations, not proof the scene is static. No authenticity inference.',
]


def load_reference():
    """F4's child by its pinned path (the capsule grants this exact file). Only helpers are used; F4's main never runs."""
    spec = importlib.util.spec_from_file_location('_forensic_geometry_reference', pathlib.Path(__file__).resolve().with_name('geometry_child.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


REF = load_reference()
clean, encoded, stored_point_error = REF.clean, REF.encoded, REF.stored_point_error


def digest(value): return hashlib.sha256(encoded(value)).hexdigest()


def write_json(path, value, maximum=32 * 1024 ** 2):
    data = encoded(value)
    if len(data) > maximum: raise ValueError('Incremental geometry report exceeds 32 MiB; reduce frames or features')
    with open(path, 'wb') as stream: stream.write(data)


def intrinsics_for(frame, policy, calibration):
    """Initial PINHOLE parameters and the claim that labels them. Never silently substitutes another mode."""
    s = frame['sourceIdentity'];w, h = s['width'], s['height'];mode = policy['intrinsicsMode']
    if mode == 'analyst-calibration':
        return [float(x) for x in calibration['params']], {'mode': mode, 'claim': 'analyst calibration claim, not independently verified', 'status': 'known',
            'source': 'Analyst-provided calibration claim: ' + calibration['source'], 'uncertainty': '%s pixels as supplied; not independently calibrated' % calibration['uncertaintyPixels'], 'refined': False}
    if mode == 'metadata-prior':
        prior = frame['prior']
        return [float(x) for x in prior['params']], {'mode': mode, 'claim': prior['label'], 'status': 'assumed',
            'source': 'Declared metadata prior, not a calibration: ' + prior['formula'], 'uncertainty': prior['uncertainty'], 'refined': False}
    focal = policy['focalLengthFactor'] * max(w, h)
    source = 'focalLengthFactor %s times the larger image dimension; centred principal point' % policy['focalLengthFactor']
    if mode == 'estimated': source += '; one focal length shared by both axes (fx = fy) refined by bundle adjustment, as COLMAP refines its default single-focal camera; principal point held at the centre'
    return [focal, focal, w / 2, h / 2], {'mode': mode, 'claim': 'assumed focal length, not a calibration' if mode == 'assumed' else 'estimated by bundle adjustment from an assumed start, not a calibration',
        'status': 'assumed' if mode == 'assumed' else 'estimated', 'source': source,
        'uncertainty': 'Unknown calibration uncertainty; lens distortion is not estimated in the PINHOLE model', 'refined': mode == 'estimated'}


def pinhole_params(camera):
    """The recorded PINHOLE parameters. The estimated mode solves with COLMAP's SIMPLE_PINHOLE (one focal length), which
    is exactly PINHOLE with fx = fy."""
    p = [float(x) for x in camera.params]
    return [p[0], p[0], p[1], p[2]] if camera.model == pc.CameraModelId.SIMPLE_PINHOLE else p


def extraction(frames, paths, policy, arrays):
    """COLMAP CPU SIFT on each usable display PNG at its own size. Same post-selection rule as F4."""
    options = pc.FeatureExtractionOptions();options.use_gpu = False;options.num_threads = policy['threads'];options.max_image_size = policy['maxImageSize']
    options.sift.first_octave = 0;options.sift.max_num_features = policy['maxFeatures'];options.sift.max_num_orientations = 1
    sift = pc.Sift(options, pc.Device.cpu);features = {};descriptors = {}
    for image_id, frame in frames.items():
        s = frame['sourceIdentity']
        with Image.open(paths[s['displaySha256']]) as im:
            if im.format != 'PNG' or im.size != (s['width'], s['height']) or max(im.size) > policy['maxImageSize']:
                raise ValueError('Display PNG dimensions exceed or disagree with the declared frame')
            pixels = np.asarray(im.convert('L')).copy()
        keypoints, desc = sift.extract(pixels)
        if len(keypoints) > MAX_RAW_FEATURES: raise ValueError('Raw extractor exceeds the 8192-feature hard bound')
        allowed = np.ones(len(keypoints), bool)
        for mask in frame['masks']:
            x, y, w, h = (mask[k] for k in ('x', 'y', 'width', 'height'));px = keypoints[:, 0] / s['width'];py = keypoints[:, 1] / s['height']
            allowed &= ~((px >= x) & (px <= x + w) & (py >= y) & (py <= y + h))
        raw = np.flatnonzero(allowed);ranked = raw[np.argsort(-keypoints[raw, 2], kind='stable')];retained = np.sort(ranked[:policy['maxFeatures']])
        features[image_id] = keypoints[retained];descriptors[image_id] = desc[retained]
        arrays['frame_%d_keypoints' % image_id] = features[image_id];arrays['frame_%d_retained_indices' % image_id] = retained.astype(np.uint32)
    recorded = clean(options.todict())
    recorded['ownedPostSelection'] = {'rule': 'mask first; largest scale, original-index tie break; output original-index order (as F4)', 'maxAcceptedFeatures': policy['maxFeatures'], 'maxRawFeatures': MAX_RAW_FEATURES}
    return features, descriptors, recorded


def matching_workers(policy):
    """Exact dense distances hold about 16 bytes per descriptor pair per worker; stay inside the declared 2 GiB."""
    return policy['threads'] if policy['maxFeatures'] <= 2048 else min(policy['threads'], 2)


def match_all(ids, features, descriptors, cameras, policy, db, arrays, names):
    """Exhaustive pairs (at most 64 frames, 2016 pairs) with F4's owned exact L2 ratio + mutual matcher, then
    COLMAP's two-view geometry verification with its default options (seeded)."""
    pairs = [(i, j) for a, i in enumerate(ids) for j in ids[a + 1:]]

    def accepted(pair):
        candidate, ratio_ok, mutual_ok, _ = REF.descriptor_matches(descriptors[pair[0]], descriptors[pair[1]], policy['matchRatio'])
        return candidate[ratio_ok & mutual_ok], len(candidate)
    with ThreadPoolExecutor(max_workers=matching_workers(policy)) as pool:
        matched = list(pool.map(accepted, pairs))
    # compute_relative_pose (as F4, geometry_child.py) makes COLMAP estimate each pair's relative pose and median
    # triangulation angle (tri_angle); without it tri_angle stays -1 and the recorded angle would be null. The mapper
    # re-estimates its initial pair from the inlier correspondences, so the stored pose does not steer registration.
    options = pc.TwoViewGeometryOptions();options.compute_relative_pose = True
    ransac = options.ransac;ransac.random_seed = policy['randomSeed'];ransac.max_error = policy['ransacMaxError'];options.ransac = ransac
    records = [];edges = [];candidates = 0
    for (i, j), (accepted_pairs, count) in zip(pairs, matched):
        candidates += count
        db.write_matches(i, j, accepted_pairs)
        g = pc.estimate_two_view_geometry(cameras[i], features[i][:, :2], cameras[j], features[j][:, :2], accepted_pairs, options)
        db.write_two_view_geometry(i, j, g)
        inliers = np.asarray(g.inlier_matches).reshape(-1, 2)
        arrays['pair_%d_%d_accepted' % (i, j)] = accepted_pairs.astype(np.uint16);arrays['pair_%d_%d_inliers' % (i, j)] = inliers.astype(np.uint16)
        angle = math.degrees(g.tri_angle) if math.isfinite(g.tri_angle) and g.tri_angle >= 0 else None
        records.append({'frameA': names[i], 'frameB': names[j], 'candidates': count, 'accepted': len(accepted_pairs), 'inliers': len(inliers),
                        'configuration': str(pc.TwoViewGeometryConfiguration(g.config)), 'triangulationAngleDegrees': angle})
        if len(inliers) >= 15: edges.append((i, j))
    return records, edges, clean(options.todict()), candidates


def components(ids, edges, names):
    parent = {i: i for i in ids}

    def find(i):
        while parent[i] != i: parent[i] = parent[parent[i]];i = parent[i]
        return i
    for i, j in edges: parent[find(i)] = find(j)
    groups = {}
    for i in ids: groups.setdefault(find(i), []).append(names[i])
    return sorted(groups.values(), key=lambda g: (-len(g), g[0]))


def wide_baseline_guard(rec, min_shared, max_angle):
    """Flag a registered image with no link to another registered image that shares at least `min_shared`
    3D points AND views within `max_angle` degrees of it. A wrong pose that COLMAP accepted from a few
    distant observations (the r_131 failure: one frame placed across the object) has no such link."""
    registered = set(rec.reg_image_ids());shared = {i: {} for i in registered}
    for point in rec.points3D.values():
        ids = sorted({e.image_id for e in point.track.elements if e.image_id in registered})
        for a in ids:
            for b in ids:
                if a != b: shared[a][b] = shared[a].get(b, 0) + 1
    axis = {i: np.asarray(rec.images[i].cam_from_world().rotation.matrix())[2] for i in registered}
    result = {}
    for i in sorted(registered):
        links = [{'imageId': b, 'sharedPoints': n, 'viewAngleDegrees': float(np.degrees(np.arccos(np.clip(axis[i] @ axis[b], -1, 1))))} for b, n in sorted(shared[i].items())]
        adequate = [link for link in links if link['sharedPoints'] >= min_shared and link['viewAngleDegrees'] <= max_angle]
        strongest = max(links, key=lambda link: (link['sharedPoints'], -link['imageId'])) if links else None
        if adequate: reason = None
        elif not links: reason = 'no other registered frame shares a 3D point with this frame'
        else: reason = 'no link with at least %d shared 3D points within %g degrees of viewing direction; strongest link: %d points at %.1f degrees' % (min_shared, max_angle, strongest['sharedPoints'], strongest['viewAngleDegrees'])
        result[i] = {'flagged': not adequate, 'adequateLinks': len(adequate), 'strongestLink': strongest, 'reason': reason}
    return result


def snapshot(rec, index, status, initial_pair, names, claims, initial_params, policy, registration):
    """Every model as reconstructed, before COLMAP's end-of-model bookkeeping can discard it."""
    rec.update_point_3d_errors()
    registered = sorted(rec.reg_image_ids())
    observations, angles, points, excluded = REF.sparse_points(rec, set(registered))
    guard = wide_baseline_guard(rec, policy['guardMinSharedPoints'], policy['guardMaxViewAngleDegrees'])
    cameras = [];errors_all = [];drifts = []
    for image_id in registered:
        im = rec.images[image_id];pose = im.cam_from_world();params = pinhole_params(rec.cameras[im.camera_id])
        errors = [error for (iid, _), (_, error) in observations.items() if iid == image_id];errors_all.extend(errors)
        drifts.append(float(max(abs(params[0] / initial_params[image_id][0] - 1), abs(params[1] / initial_params[image_id][1] - 1))))
        link = guard[image_id]
        cameras.append({'frameId': names[image_id], 'model': 'PINHOLE', 'params': params, 'intrinsicsClaim': claims[image_id],
                        'worldToCameraR': pose.rotation.matrix(), 'worldToCameraT': pose.translation, 'center': im.projection_center(),
                        'observations': len(errors), 'reprojectionRmsPx': float(np.sqrt(np.mean(np.square(errors)))) if errors else None,
                        'registrationInliers': registration.get(image_id),
                        'guard': {'flagged': link['flagged'], 'adequateLinks': link['adequateLinks'], 'reason': link['reason'],
                                  'strongestLink': None if link['strongestLink'] is None else {'frameId': names[link['strongestLink']['imageId']], 'sharedPoints': link['strongestLink']['sharedPoints'], 'viewAngleDegrees': link['strongestLink']['viewAngleDegrees']}}})
    for row in points: row['frameIds'] = []
    by_id = {row['id']: row for row in points}
    for pid, point in rec.points3D.items():
        if str(pid) in by_id: by_id[str(pid)]['frameIds'] = sorted({names[e.image_id] for e in point.track.elements if e.image_id in registered})
    return {'index': index, 'status': status, 'initialPair': [names[i] for i in initial_pair] if initial_pair else None,
            'registeredCount': len(registered), 'registeredFrameIds': [names[i] for i in registered], 'pointCount': len(points),
            'reprojectionRmsPx': float(np.sqrt(np.mean(np.square(errors_all)))) if errors_all else None,
            'medianTriangulationAngleDegrees': float(np.median(angles)) if angles else None,
            'maximumRelativeFocalChange': max(drifts) if drifts else None,
            'guardFlaggedFrameIds': [names[i] for i in registered if guard[i]['flagged']],
            'cameras': cameras, 'points': points,
            'pointExclusions': {'rule': REF.POINT_EXCLUSION_RULE, 'count': len(excluded), 'points': excluded},
            'gauge': 'model-local similarity gauge; not comparable with any other model'}, observations


INIT_RELAXATION_RULE = ('COLMAP 3.13.0 IncrementalPipeline::Run (src/colmap/controllers/incremental_pipeline.cc, kNumInitRelaxations = 2): '
                        'one pass at the declared initialization thresholds; then, while not every image is registered, up to two '
                        'rounds, each halving init_min_num_inliers (integer division) and reconstructing again, then halving '
                        'init_min_tri_angle and reconstructing again. Only the two initialization thresholds change; every model '
                        'records the thresholds that initialized it.')


class Mapping:
    """COLMAP 3.13 IncrementalPipeline::Run, Reconstruct and ReconstructSubModel, replicated step for step with the
    pycolmap mapper primitives so each registration attempt can be logged; initialization and the global-refinement
    schedule are COLMAP's own (IncrementalPipeline.initialize_reconstruction / check_run_global_refinement). Run's
    built-in initialization relaxation is replicated as COLMAP does it (INIT_RELAXATION_RULE), and no further."""

    def __init__(self, cache, pipeline, names, claims, initial_params, policy):
        self.pipeline = pipeline;self.names = names;self.claims = claims;self.initial_params = initial_params;self.policy = policy
        self.mapper = pc.IncrementalMapper(cache);self.num_images = cache.num_images()
        # The pipeline object supplies COLMAP's own initialization and global-refinement schedule; its database and
        # image paths are never read (no Run/LoadDatabase call).
        self.pipe = pc.IncrementalPipeline(pipeline, '', '', pc.ReconstructionManager())
        self.mapper_options = pipeline.get_mapper();self.triangulation = pipeline.get_triangulation()
        self.local_ba = pipeline.get_local_bundle_adjustment();self.global_ba = pipeline.get_global_bundle_adjustment()
        self.attempts = [];self.models = [];self.observations = {};self.kept = 0;self.passes = []

    def global_refinement(self, options):
        p = self.pipeline
        self.mapper.iterative_global_refinement(p.ba_global_max_refinements, p.ba_global_max_refinement_change, options, self.global_ba, self.triangulation, True)
        self.mapper.filter_frames(options)

    def needs_global(self, rec, frames, points):
        return self.pipe.check_run_global_refinement(rec, frames, points)

    def initialize(self, rec, model, options):
        """COLMAP's own InitializeReconstruction (C++): find a pair, register it, triangulate its two-view inliers,
        global BA, normalize, filter. The binding does not return which pair a failed attempt used."""
        status = self.pipe.initialize_reconstruction(self.mapper, options, rec)
        thresholds = 'init_min_num_inliers=%d, init_max_error=%g px, init_min_tri_angle=%g degrees' % (options.init_min_num_inliers, options.init_max_error, options.init_min_tri_angle)
        if status == pc.IncrementalMapperStatus.NO_INITIAL_PAIR:
            self.attempts.append({'model': model, 'phase': 'initial-pair', 'frameIds': [], 'outcome': 'none-left', 'inliers': None, 'visiblePoints': None,
                                  'reason': 'no untried pair meets ' + thresholds})
            return 'no-initial-pair', None
        pair = tuple(sorted(rec.reg_image_ids()))
        ok = status == pc.IncrementalMapperStatus.SUCCESS
        self.attempts.append({'model': model, 'phase': 'initial-pair', 'frameIds': [self.names[i] for i in pair], 'outcome': 'registered' if ok else 'failed',
                              'inliers': rec.num_points3D() if ok else None, 'visiblePoints': None,
                              'reason': None if ok else 'bad initial pair (%s): after the initial bundle adjustment and filtering no frame or no 3D point remained under %s' % (str(status).split('.')[-1], thresholds)})
        return ('success' if ok else 'bad-initial-pair'), (pair if len(pair) == 2 else None)

    def sub_model(self, rec, model, options):
        self.mapper.begin_reconstruction(rec);registration = {}
        status, pair = self.initialize(rec, model, options)
        if status != 'success': return status, pair, registration
        for image_id in rec.reg_image_ids(): registration[image_id] = rec.images[image_id].num_points3D
        frames, points = rec.num_reg_frames(), rec.num_points3D()
        success = previous = True
        while success or previous:
            previous, success = success, False
            candidates = self.mapper.find_next_images(options)
            if not candidates: break
            for trial, image_id in enumerate(candidates):
                visible = self.mapper.observation_manager.num_visible_points3D(image_id)
                success = self.mapper.register_next_image(options, image_id)
                inliers = rec.images[image_id].num_points3D if success else None
                if success: registration[image_id] = inliers
                self.attempts.append({'model': model, 'phase': 'next-image', 'frameIds': [self.names[image_id]], 'outcome': 'registered' if success else 'failed',
                                      'inliers': inliers, 'visiblePoints': visible,
                                      'reason': None if success else ('fewer visible 2D-3D correspondences (%d) than abs_pose_min_num_inliers=%d' % (visible, options.abs_pose_min_num_inliers)
                                          if visible < options.abs_pose_min_num_inliers else
                                          'absolute pose (P3P RANSAC at abs_pose_max_error=%g px, then refinement) did not keep abs_pose_min_num_inliers=%d inliers at inlier ratio %g; the binding does not expose the failed inlier count' % (options.abs_pose_max_error, options.abs_pose_min_num_inliers, options.abs_pose_min_inlier_ratio))})
                if success:
                    self.mapper.triangulate_image(self.triangulation, image_id)
                    self.mapper.iterative_local_refinement(self.pipeline.ba_local_max_refinements, self.pipeline.ba_local_max_refinement_change, options, self.local_ba, self.triangulation, image_id)
                    if self.needs_global(rec, frames, points):
                        self.global_refinement(options);frames, points = rec.num_reg_frames(), rec.num_points3D()
                    break
                if trial >= MIN_INITIAL_REG_TRIALS and rec.num_reg_frames() < self.pipeline.min_model_size: break
            if self.mapper.num_shared_reg_images() >= self.pipeline.max_model_overlap: break
            if not success and previous: self.global_refinement(options)
        if rec.num_reg_frames() >= 2 and rec.num_reg_frames() != frames and rec.num_points3D() != points: self.global_refinement(options)
        return 'success', pair, registration

    def reconstruct(self, options, step):
        """IncrementalPipeline::Reconstruct at one set of initialization thresholds. `self.kept` spans every pass, as
        COLMAP's reconstruction manager does."""
        p = self.pipeline;first = len(self.models)
        initialization = {'relaxationStep': step, 'relaxed': step > 0, 'initMinNumInliers': options.init_min_num_inliers, 'initMinTriAngleDegrees': options.init_min_tri_angle}
        for _ in range(p.init_num_trials):
            rec = pc.Reconstruction();model = len(self.models)
            status, pair, registration = self.sub_model(rec, model, options)
            if status == 'no-initial-pair': self.mapper.end_reconstruction(True);break
            if status == 'bad-initial-pair': self.mapper.end_reconstruction(True);continue
            total = self.mapper.num_total_reg_images();minimum = min(.8 * self.num_images, p.min_model_size)
            discard = (p.multiple_models and self.kept >= 1 and rec.num_reg_frames() < minimum) or rec.num_reg_frames() == 0
            record, observations = snapshot(rec, model, 'discarded-by-colmap-min-model-size' if discard else 'kept', pair, self.names, self.claims, self.initial_params, self.policy, registration)
            record['initialization'] = dict(initialization)
            if discard: record['statusReason'] = 'COLMAP discards a later model with fewer than min(0.8 x images, min_model_size=%d) registered frames; recorded here, not used as the primary model' % p.min_model_size
            self.models.append(record);self.observations[model] = observations
            self.mapper.end_reconstruction(discard)
            self.kept += not discard
            if not p.multiple_models or self.kept >= p.max_num_models or total >= self.num_images - 1: break
        self.passes.append({**initialization, 'modelsRecorded': len(self.models) - first, 'registeredImagesAfter': self.mapper.num_total_reg_images()})

    def should_stop(self):
        return self.mapper.num_total_reg_images() == self.num_images

    def run(self):
        options = copy.deepcopy(self.mapper_options)
        self.reconstruct(options, 0);step = 0
        for _ in range(2):  # kNumInitRelaxations
            for halve in ('inliers', 'angle'):
                if self.should_stop(): return self.models
                if halve == 'inliers': options.init_min_num_inliers //= 2
                else: options.init_min_tri_angle /= 2
                self.mapper.reset_initialization_stats();step += 1
                self.reconstruct(options, step)
        return self.models


def pipeline_options(policy):
    p = pc.IncrementalPipelineOptions()
    p.num_threads = MAPPER_THREADS;p.random_seed = policy['randomSeed'];p.extract_colors = False
    refine = policy['intrinsicsMode'] == 'estimated'
    p.ba_refine_focal_length = refine;p.ba_refine_principal_point = False;p.ba_refine_extra_params = False
    return p


def build_database(usable, features, policy, calibration, path=':memory:'):
    db = pc.Database.open(path);cameras = {};claims = {};initial = {}
    for image_id, frame in usable.items():
        params, claim = intrinsics_for(frame, policy, calibration)
        s = frame['sourceIdentity']
        # The estimated mode is COLMAP's default: a single-focal camera started at focalLengthFactor x the larger side with
        # no prior flag (ImageReader), refined in bundle adjustment. PINHOLE's separate fx and fy are not used for it:
        # measured 2026-12-10 on textured-object-ring/v1 (24 views), refining both let fx and fy part (about 480 against
        # 1625 px) and only 3 frames registered; one shared focal registered 24 at 761-780 px (true 768). SIMPLE_PINHOLE
        # is PINHOLE with fx = fy, and the record writes it in PINHOLE form.
        if policy['intrinsicsMode'] == 'estimated':
            camera = pc.Camera(model='SIMPLE_PINHOLE', width=s['width'], height=s['height'], params=[params[0], params[2], params[3]])
        else:
            camera = pc.Camera(model='PINHOLE', width=s['width'], height=s['height'], params=params)
        camera.camera_id = image_id
        # COLMAP treats a prior focal length as a calibrated start; the estimated mode starts uncalibrated as COLMAP does.
        camera.has_prior_focal_length = policy['intrinsicsMode'] != 'estimated'
        db.write_camera(camera, True);cameras[image_id] = camera;claims[image_id] = claim;initial[image_id] = list(params)
        sensor = pc.sensor_t(type=pc.SensorType.CAMERA, id=image_id);rig = pc.Rig(rig_id=image_id);rig.add_ref_sensor(sensor);db.write_rig(rig, True)
        row = pc.Frame(frame_id=image_id, rig_id=image_id);row.add_data_id(pc.data_t(sensor_id=sensor, id=image_id));db.write_frame(row, True)
        image = pc.Image(name=frame['id'], camera_id=image_id, image_id=image_id);image.frame_id = image_id;db.write_image(image, True);db.write_keypoints(image_id, features[image_id])
    return db, cameras, claims, initial


def view_frame(frame, ordering, state, reasons, camera, features):
    s = frame['sourceIdentity']
    return {'id': frame['id'], 'sourceEvidenceId': s['sourceEvidenceId'], 'streamIndex': s['streamIndex'], 'decodedOrdinal': s['decodedOrdinal'],
            'pts': None, 'timeBaseNumerator': None, 'timeBaseDenominator': None, 'nativeSha256': s['nativeSha256'], 'displayProxySha256': s['displaySha256'],
            'width': s['width'], 'height': s['height'], 'ordering': ordering, 'state': state, 'reasons': reasons, 'camera': camera, 'features': features, 'sourceIdentity': s}


def primary_view(frames, image_of, primary, observations, features, outcomes, components_count, diagnostics):
    """The primary model as a forensic-geometry/v1 view so the existing viewer draws it, labelled by method."""
    cameras = {row['frameId']: row for row in primary['cameras']} if primary else {}
    points = primary['points'] if primary else []
    if len(points) > VIEW_POINT_LIMIT:
        points = sorted(points, key=lambda p: (-p['trackLength'], int(p['id'])))[:VIEW_POINT_LIMIT]
        diagnostics.append('The view draws the %d longest-track points of %d; the model record keeps every point.' % (VIEW_POINT_LIMIT, primary['pointCount']))
    kept = {p['id'] for p in points};per_frame = VIEW_FEATURE_LIMIT // max(1, len(frames));rows = []
    for ordering, frame in enumerate(frames):
        camera = cameras.get(frame['id'])
        if camera is not None:
            image_id = image_of[frame['id']]
            observed = sorted((k, pid, err) for (iid, k), (pid, err) in observations.items() if iid == image_id and pid in kept)[:per_frame]
            feats = [{'id': str(k), 'xy': features[image_id][k][:2], 'scale': float(features[image_id][k][2]), 'orientation': float(features[image_id][k][3]), 'pointId': pid, 'reprojectionErrorPx': err} for k, pid, err in observed]
            claim = camera['intrinsicsClaim']
            view_camera = {'model': 'PINHOLE', 'params': camera['params'], 'intrinsicsSource': {'status': claim['status'], 'source': claim['source'], 'uncertainty': claim['uncertainty']},
                           'worldToCameraR': camera['worldToCameraR'], 'worldToCameraT': camera['worldToCameraT'], 'center': camera['center'], 'trackCount': camera['observations'], 'reprojectionRmsPx': camera['reprojectionRmsPx']}
            rows.append(view_frame(frame, ordering, 'registered', [], view_camera, feats))
        else:
            outcome = outcomes[frame['id']]
            rows.append(view_frame(frame, ordering, 'rejected' if outcome['outcome'] == 'rejected' else 'unregistered', [outcome['reason']], None, []))
    registered = len(cameras);rms = primary['reprojectionRmsPx'] if primary else None
    degeneracies = []
    if components_count != 1: degeneracies.append('disconnected-match-graph')
    if primary is None: degeneracies.append('no-registered-reconstruction')
    elif primary['medianTriangulationAngleDegrees'] is None or primary['medianTriangulationAngleDegrees'] < 1: degeneracies.append('insufficient-triangulation-parallax')
    if primary and primary['guardFlaggedFrameIds']: degeneracies.append('wide-baseline-guard-flags')
    drift = primary['maximumRelativeFocalChange'] if primary else None
    support = {'connectedComponents': min(components_count, 64), 'medianTriangulationAngleDegrees': primary['medianTriangulationAngleDegrees'] if primary else None, 'rotationOnly': False,
               'staticSceneSupport': 'supported' if registered >= 3 and rms is not None and rms <= 3 and components_count == 1 else 'insufficient',
               'intrinsicsStable': None if drift is None else drift <= .05, 'degeneracies': degeneracies}
    return {'schema': 'forensic-geometry/v1', 'coordinateSystem': COORDINATES, 'chronology': 'unordered', 'frames': rows, 'points': [{k: p[k] for k in ('id', 'xyz', 'rgb', 'trackLength', 'reprojectionErrorPx', 'flags')} for p in points],
            'pairs': [], 'support': support,
            'diagnostics': ['Method %s: the primary (largest) model only; %d frame(s) registered in it.' % (METHOD, registered)] + diagnostics + ['Pair evidence is in solver-details.json and matches.npz; the view lists no pairs.'],
            'limitations': list(LIMITATIONS)}


def solve(request, paths):
    """Pure solve over the request and scoped PNG paths. Returns (result, details, arrays)."""
    policy = request['policy'];calibration = request.get('calibration');frames = request['frames'];started = time.monotonic();timing = {}
    if policy['version'] != POLICY_VERSION or policy['thresholds'] != THRESHOLDS: raise ValueError('Unsupported incremental policy')
    if len(frames) > 64: raise ValueError('At most 64 frames')
    usable = {};names = {};image_of = {}
    for frame in frames:
        if not frame['rejectionReasons']:
            image_id = len(usable) + 1;usable[image_id] = frame;names[image_id] = frame['id'];image_of[frame['id']] = image_id
    if len(usable) < 2: raise ValueError('Fewer than two usable frames')
    arrays = {}
    features, descriptors, extraction_options = extraction(usable, paths, policy, arrays);timing['extractionSeconds'] = time.monotonic() - started
    db, cameras, claims, initial = build_database(usable, features, policy, calibration)
    ids = sorted(usable)
    pair_records, edges, two_view_options, candidates = match_all(ids, features, descriptors, cameras, policy, db, arrays, names);timing['matchingSeconds'] = time.monotonic() - started - timing['extractionSeconds']
    groups = components(ids, edges, names)
    pipeline = pipeline_options(policy)
    cache = pc.DatabaseCache.create(db, pipeline.min_num_matches, False, set())
    mapping = Mapping(cache, pipeline, names, claims, initial, policy)
    models = mapping.run();db.close();timing['mappingSeconds'] = time.monotonic() - started - timing['extractionSeconds'] - timing['matchingSeconds']
    kept = [m for m in models if m['status'] == 'kept']
    primary = max(kept, key=lambda m: (m['registeredCount'], m['pointCount'], -m['index'])) if kept else None
    for m in models: m['primary'] = primary is not None and m['index'] == primary['index']
    outcomes = {}
    for frame in frames:
        fid = frame['id']
        if frame['rejectionReasons']:
            outcomes[fid] = {'outcome': 'rejected', 'models': [], 'reason': '; '.join(frame['rejectionReasons'])};continue
        member = [m['index'] for m in models if fid in m['registeredFrameIds']]
        tries = [a for a in mapping.attempts if fid in a['frameIds']]
        if primary and primary['index'] in member: outcome, reason = 'registered-primary', None
        elif member: outcome, reason = 'registered-other-model', 'Registered in model(s) %s, a separate component with its own gauge, not in the primary model %d' % (', '.join(map(str, member)), primary['index'] if primary else -1)
        elif tries: outcome, reason = 'not-registered', 'Not registered: last attempt (model %d) %s' % (tries[-1]['model'], tries[-1]['reason'] or 'failed')
        else: outcome, reason = 'not-registered', 'Not registered: never offered for registration (no model held enough of its 3D points visible); two-view links: %d' % sum(fid in (r['frameA'], r['frameB']) and r['inliers'] >= 15 for r in pair_records)
        outcomes[fid] = {'outcome': outcome, 'models': member, 'reason': reason}
    diagnostics = ['%d model(s) recorded (%d kept, %d discarded by COLMAP\'s min_model_size rule); %d of %d usable frames registered in some model.' % (len(models), len(kept), len(models) - len(kept), sum(o['outcome'].startswith('registered') for o in outcomes.values()), len(usable)),
                   'Match-graph components (two-view inliers >= 15): %d.' % len(groups)]
    relaxed = [m for m in kept if m['initialization']['relaxed']]
    if relaxed:
        diagnostics.append('%d kept model(s) were initialized under COLMAP\'s built-in relaxed initialization thresholds: %s.' % (len(relaxed), '; '.join(
            'model %d at init_min_num_inliers=%d, init_min_tri_angle=%g degrees' % (m['index'], m['initialization']['initMinNumInliers'], m['initialization']['initMinTriAngleDegrees']) for m in relaxed)))
    view = primary_view(frames, image_of, primary, mapping.observations.get(primary['index'], {}) if primary else {}, features, outcomes, len(groups), list(diagnostics))
    flagged = sorted({fid for m in kept for fid in m['guardFlaggedFrameIds']})
    rule = 'A registered frame is flagged when no other registered frame in its model shares at least guardMinSharedPoints 3D points with it while viewing within guardMaxViewAngleDegrees of it. Flags are reported, never used to delete or move a camera.'
    result = {'schema': SCHEMA, 'method': METHOD, 'policy': policy, 'coordinateSystem': COORDINATES,
              'thresholds': {'identity': THRESHOLDS, 'mapper': {k: v for k, v in clean(mapping.mapper_options.todict()).items() if k.startswith(('init_', 'abs_pose_', 'filter_', 'max_reg'))},
                             'twoViewMinInliers': 15, 'minNumMatches': pipeline.min_num_matches,
                             'initRelaxation': {'rule': INIT_RELAXATION_RULE, 'passes': mapping.passes}},
              'intrinsics': {'mode': policy['intrinsicsMode'], 'claims': {names[i]: claims[i] for i in ids}},
              'frames': [{'id': f['id'], 'sourceKind': f['sourceKind'], 'inputOrder': n, 'width': f['sourceIdentity']['width'], 'height': f['sourceIdentity']['height'],
                          'displaySha256': f['sourceIdentity']['displaySha256'], 'nativeSha256': f['sourceIdentity']['nativeSha256'], 'usable': not f['rejectionReasons'],
                          'rejectionReasons': f['rejectionReasons'], 'featureCount': len(features[image_of[f['id']]]) if f['id'] in image_of else None, **outcomes[f['id']]} for n, f in enumerate(frames)],
              'matchGraph': {'minInliers': 15, 'pairCount': len(pair_records), 'edgeCount': len(edges), 'components': groups},
              'models': models, 'primaryModelIndex': primary['index'] if primary else None,
              'merge': {'attempted': False, 'reason': 'Models are separate components; nothing is merged and no model is aligned to another.'},
              'attempts': mapping.attempts,
              'guard': {'version': GUARD_VERSION, 'minSharedPoints': policy['guardMinSharedPoints'], 'maxViewAngleDegrees': policy['guardMaxViewAngleDegrees'], 'rule': rule, 'flaggedFrameIds': flagged},
              'summary': {'inputFrames': len(frames), 'usableFrames': len(usable), 'modelCount': len(models), 'keptModelCount': len(kept),
                          'registeredInPrimary': primary['registeredCount'] if primary else 0, 'registeredInAnyModel': sum(o['outcome'].startswith('registered') for o in outcomes.values()),
                          'guardFlaggedCount': len(flagged)},
              'execution': {'threads': policy['threads'], 'extractionThreads': policy['threads'], 'matchingWorkers': matching_workers(policy), 'mapperThreads': MAPPER_THREADS,
                            'determinism': 'Seeded RANSAC, a fixed pair order and a single-threaded mapper. Measured on the synthetic fixture: repeat runs byte-identical. Multi-threaded mapping was measured to change the model count between repeat runs and is not used. Repeatability on other inputs is not assumed.'},
              'primaryView': view, 'diagnostics': diagnostics, 'limitations': list(LIMITATIONS)}
    details = {'engine': 'pycolmap', 'version': pc.__version__, 'hasCuda': pc.has_cuda, 'extractionOptions': extraction_options,
               'matcher': {'implementation': 'owned-exact-l2-ratio-mutual/v1 (F4 geometry_child.descriptor_matches)', 'ratio': policy['matchRatio'], 'mutual': True, 'pairs': 'exhaustive',
                           'reason': 'At most 64 frames give at most 2016 pairs; exhaustive exact matching is affordable, needs no vocabulary tree download, and keeps every pair decision reproducible and auditable. Sequential or spatial matchers assume an order or position prior a photo set does not have.'},
               'twoViewOptions': two_view_options, 'pipelineOptions': clean(pipeline.todict()), 'mapperOptions': clean(mapping.mapper_options.todict()),
               'triangulationOptions': clean(mapping.triangulation.todict()), 'localBundleAdjustment': clean(mapping.local_ba.todict()), 'globalBundleAdjustment': clean(mapping.global_ba.todict()),
               'pairs': pair_records, 'candidateCount': candidates, 'timing': {**timing, 'totalSeconds': time.monotonic() - started},
               'resultSha256': digest(result), 'arrays': 'matches.npz holds retained keypoints and per-pair accepted and inlier index pairs; descriptors are recomputable from the PNG with the recorded extraction options.'}
    return clean(result), clean(details), arrays


def main():
    if pc.__version__ != '3.13.0' or pc.has_cuda: raise RuntimeError('Pinned CPU reference identity mismatch')
    pc.logging.logtostderr = True;pc.logging.minloglevel = pc.logging.WARNING
    request_path = pathlib.Path(sys.argv[1]);destination = pathlib.Path(sys.argv[2]);raw = request_path.read_bytes()
    if len(raw) > 4 * 1024 ** 2: raise ValueError('Request exceeds bound')
    if len(sys.argv[3:]) % 2: raise ValueError('Malformed fixed artifact arguments')
    request = json.loads(raw);paths = dict(zip(sys.argv[3::2], sys.argv[4::2]))
    if request.get('action') != 'incremental': raise ValueError('Unsupported action')
    result, details, arrays = solve(request, paths)
    write_json(destination / 'incremental-geometry.json', result);write_json(destination / 'solver-details.json', details)
    with open(destination / 'matches.npz', 'wb') as stream: np.savez_compressed(stream, **arrays)
    print(json.dumps({'models': len(result['models']), 'registeredInPrimary': result['summary']['registeredInPrimary'], 'relativeScale': True}))


if __name__ == '__main__': main()
