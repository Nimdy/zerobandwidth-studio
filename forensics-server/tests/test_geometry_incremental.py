"""scene-geometry-incremental/v1 science on textured-object-ring/v1 (pinned pycolmap 3.13.0; science share).

The fixture is synthetic: ground truth is used only here, never as a solver input. The measured F4 comparison on
the same renders is measure_incremental_fixture.py (a measurement, not a test).
"""
import copy
import hashlib
import pathlib
import sys
import tempfile
import unittest

import numpy as np
import pycolmap as pc

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent));sys.path.insert(0, str(HERE))
import geometry_incremental as inc  # noqa: E402
from generate_incremental_fixture import generate, write, incremental_request  # noqa: E402
from generate_geometry_fixture import look_at  # noqa: E402
from geometry_math import align_similarity  # noqa: E402
from geometry_qualification_metrics import compare_solution  # noqa: E402

WIDTH, HEIGHT = 640, 480


def solved(case, count=24, **policy):
    directory = tempfile.TemporaryDirectory()
    images, truth = generate(case, count, WIDTH, HEIGHT)
    rows = write(directory.name, images)
    request, paths = incremental_request(rows, WIDTH, HEIGHT, **policy)
    result, details, arrays = inc.solve(copy.deepcopy(request), paths)
    return directory, rows, truth, request, paths, result, details


def colmap_run(request, paths):
    """COLMAP's own IncrementalPipeline::Run (pycolmap.incremental_mapping, relaxation included) on the same database."""
    with tempfile.TemporaryDirectory() as scratch:
        root = pathlib.Path(scratch);policy = dict(request['policy'], threads=1)
        usable = {i + 1: f for i, f in enumerate(request['frames'])};names = {i: f['id'] for i, f in usable.items()}
        features, descriptors, _ = inc.extraction(usable, paths, policy, {})
        db, cameras, claims, initial = inc.build_database(usable, features, policy, None, str(root / 'db.sqlite'))
        inc.match_all(sorted(usable), features, descriptors, cameras, policy, db, {}, names);db.close()
        theirs = pc.incremental_mapping(str(root / 'db.sqlite'), str(root), str(root / 'out'), inc.pipeline_options(policy))
        return sorted((frozenset(rec.images[i].name for i in rec.reg_image_ids()) for rec in theirs.values()), key=lambda s: (-len(s), sorted(s)))


def metrics(result, truth):
    view = result['primaryView']
    return compare_solution(view, truth, {frame['id']: n for n, frame in enumerate(view['frames'])})


class Ring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory, cls.rows, cls.truth, cls.request, cls.paths, cls.result, cls.details = solved('ring')

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_every_view_of_the_ring_registers_in_one_model_aligned_to_ground_truth(self):
        r = self.result
        self.assertEqual(r['schema'], 'forensic-geometry-incremental/v1');self.assertEqual(r['method'], 'scene-geometry-incremental/v1')
        self.assertEqual(r['summary']['registeredInPrimary'], 24, 'F4 registers 7 of its 16-frame cap on these renders (measure_incremental_fixture.py)')
        self.assertEqual([m['status'] for m in r['models']], ['kept'])
        m = metrics(r, self.truth)
        self.assertEqual(m['registeredFrames'], 24)
        self.assertLess(m['trajectoryError']['normalizedRms'], .01, 'Sim(3)-aligned centre RMS / ground-truth radius')
        self.assertLess(m['relativeRotationRmsDegrees'], .5)
        self.assertLess(max(m['absoluteRotationErrorsDegrees']), 1.)
        self.assertEqual(r['guard']['flaggedFrameIds'], [])

    def test_world_to_camera_poses_and_centres_agree_and_the_view_parses_as_f4_geometry_shape(self):
        view = self.result['primaryView']
        self.assertEqual(view['schema'], 'forensic-geometry/v1');self.assertEqual(view['coordinateSystem']['poseConvention'], 'world-to-camera')
        for model in self.result['models']:
            for camera in model['cameras']:
                r, t, c = (np.array(camera[k]) for k in ('worldToCameraR', 'worldToCameraT', 'center'))
                np.testing.assert_allclose(-r.T @ t, c, atol=1e-9)
                self.assertEqual(camera['intrinsicsClaim']['claim'], 'estimated by bundle adjustment from an assumed start, not a calibration')
                self.assertEqual((camera['intrinsicsClaim']['status'], camera['intrinsicsClaim']['refined']), ('estimated', True))
        self.assertTrue(all(f['state'] == 'registered' and f['camera'] is not None for f in view['frames']))
        self.assertTrue(view['diagnostics'][0].startswith('Method scene-geometry-incremental/v1'))

    def test_the_default_intrinsics_are_colmaps_refined_single_focal_estimate(self):
        """COLMAP's default: 1.2 x the larger side with no prior flag, one focal length refined in bundle adjustment."""
        self.assertEqual(self.result['policy']['intrinsicsMode'], 'estimated')
        options = inc.pipeline_options(self.result['policy'])
        self.assertTrue(options.ba_refine_focal_length);self.assertTrue(options.get_mapper().abs_pose_refine_focal_length);self.assertFalse(options.ba_refine_principal_point)
        focals = [c['params'][0] for c in self.result['models'][0]['cameras']]
        for camera in self.result['models'][0]['cameras']:
            self.assertEqual(camera['params'][0], camera['params'][1], 'one shared focal length');self.assertEqual(camera['params'][2:], [320, 240])
        self.assertNotEqual(set(focals), {768.}, 'the focal length was refined, not held')
        self.assertLess(max(abs(f / 768 - 1) for f in focals), .05, 'true focal 768 px')

    def test_every_verified_pair_records_a_finite_triangulation_angle(self):
        pairs = [p for p in self.details['pairs'] if p['inliers'] >= 15]
        self.assertGreater(len(pairs), 24)
        for p in pairs:
            self.assertIsNotNone(p['triangulationAngleDegrees'], p);self.assertTrue(0 < p['triangulationAngleDegrees'] < 180, p)

    def test_no_relaxation_pass_runs_once_every_frame_is_registered(self):
        relaxation = self.result['thresholds']['initRelaxation']
        self.assertEqual([(p['relaxationStep'], p['initMinNumInliers'], p['initMinTriAngleDegrees']) for p in relaxation['passes']], [(0, 100, 16.)])
        self.assertEqual(self.result['models'][0]['initialization'], {'relaxationStep': 0, 'relaxed': False, 'initMinNumInliers': 100, 'initMinTriAngleDegrees': 16.})

    def test_every_registration_attempt_is_logged_with_model_inliers_outcome_and_reason(self):
        attempts = self.result['attempts']
        self.assertEqual(attempts[0]['phase'], 'initial-pair');self.assertEqual(attempts[0]['outcome'], 'registered')
        registered = {fid for a in attempts if a['outcome'] == 'registered' for fid in a['frameIds']}
        self.assertEqual(registered, {f['id'] for f in self.request['frames']})
        for a in attempts:
            self.assertEqual(set(a), {'model', 'phase', 'frameIds', 'outcome', 'inliers', 'visiblePoints', 'reason'})
            if a['phase'] == 'next-image' and a['outcome'] == 'registered':
                self.assertGreaterEqual(a['inliers'], 30, 'abs_pose_min_num_inliers');self.assertIsNone(a['reason'])
            if a['outcome'] == 'failed': self.assertTrue(a['reason'])
        thresholds = self.result['thresholds']['mapper']
        self.assertEqual((thresholds['init_min_num_inliers'], thresholds['init_min_tri_angle'], thresholds['abs_pose_min_num_inliers'], thresholds['abs_pose_max_error']), (100, 16., 30, 12.))

    def test_a_repeat_run_is_byte_identical_at_the_declared_thread_count(self):
        again, _, _ = inc.solve(copy.deepcopy(self.request), self.paths)
        self.assertEqual(self.result['execution']['threads'], 4)
        self.assertEqual(hashlib.sha256(inc.encoded(again)).hexdigest(), hashlib.sha256(inc.encoded(self.result)).hexdigest())

    def test_the_replicated_loop_registers_what_colmaps_own_pipeline_registers(self):
        """Same database, same options: pycolmap.incremental_mapping (COLMAP's C++ Run) against the logged replication."""
        with tempfile.TemporaryDirectory() as scratch:
            root = pathlib.Path(scratch);policy = dict(self.request['policy'], threads=1)
            usable = {i + 1: f for i, f in enumerate(self.request['frames'])};names = {i: f['id'] for i, f in usable.items()}
            features, descriptors, _ = inc.extraction(usable, self.paths, policy, {})
            db, cameras, claims, initial = inc.build_database(usable, features, policy, None, str(root / 'db.sqlite'))
            inc.match_all(sorted(usable), features, descriptors, cameras, policy, db, {}, names);db.close()
            theirs = pc.incremental_mapping(str(root / 'db.sqlite'), str(root), str(root / 'out'), inc.pipeline_options(policy))
            db = pc.Database.open(str(root / 'db.sqlite'))
            mapping = inc.Mapping(pc.DatabaseCache.create(db, 15, False, set()), inc.pipeline_options(policy), names, claims, initial, policy)
            ours = [m for m in mapping.run() if m['status'] == 'kept'];db.close()
        self.assertEqual(len(ours), len(theirs))
        reference = max(theirs.values(), key=lambda rec: rec.num_reg_images())
        their_centres = {reference.images[i].name: reference.images[i].projection_center() for i in reference.reg_image_ids()}
        primary = max(ours, key=lambda m: m['registeredCount'])
        self.assertEqual(set(primary['registeredFrameIds']), set(their_centres))
        ids = sorted(their_centres);mine = {c['frameId']: c['center'] for c in primary['cameras']}
        fit = align_similarity([mine[i] for i in ids], [their_centres[i] for i in ids])
        target = np.array([their_centres[i] for i in ids]);radius = np.sqrt(np.mean(np.sum((target - target.mean(0)) ** 2, 1)))
        self.assertLess(np.max(np.linalg.norm(np.array(fit['aligned']) - target, axis=1)) / radius, 1e-3)


class AssumedStaysFrozen(unittest.TestCase):
    def test_the_explicit_assumed_mode_holds_the_start_focal_length(self):
        directory, rows, truth, request, paths, r, details = solved('ring', intrinsicsMode='assumed')
        try:
            self.assertFalse(inc.pipeline_options(r['policy']).ba_refine_focal_length)
            cameras = [c for m in r['models'] for c in m['cameras']]
            self.assertTrue(cameras)
            for camera in cameras:
                self.assertEqual(camera['params'], [768, 768, 320, 240])
                self.assertEqual((camera['intrinsicsClaim']['claim'], camera['intrinsicsClaim']['refined']), ('assumed focal length, not a calibration', False))
        finally:
            directory.cleanup()


class InitRelaxation(unittest.TestCase):
    """With 192 features per view no ring pair reaches init_min_num_inliers=100, so COLMAP's Run() relaxes."""
    @classmethod
    def setUpClass(cls):
        cls.directory, cls.rows, cls.truth, cls.request, cls.paths, cls.result, cls.details = solved('ring', maxFeatures=192)

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_colmaps_two_relaxation_rounds_run_in_order_and_every_model_records_its_thresholds(self):
        passes = self.result['thresholds']['initRelaxation']['passes']
        self.assertEqual([(p['relaxationStep'], p['initMinNumInliers'], p['initMinTriAngleDegrees']) for p in passes], [(0, 100, 16.), (1, 50, 16.), (2, 50, 8.), (3, 25, 8.), (4, 25, 4.)])
        self.assertEqual(passes[0]['modelsRecorded'], 0, 'no model forms at the declared thresholds')
        kept = [m for m in self.result['models'] if m['status'] == 'kept']
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]['initialization'], {'relaxationStep': 1, 'relaxed': True, 'initMinNumInliers': 50, 'initMinTriAngleDegrees': 16.})
        for m in self.result['models']:
            step = m['initialization']['relaxationStep']
            self.assertEqual((m['initialization']['initMinNumInliers'], m['initialization']['initMinTriAngleDegrees']), (passes[step]['initMinNumInliers'], passes[step]['initMinTriAngleDegrees']))
        self.assertTrue(any('relaxed initialization thresholds: model %d at init_min_num_inliers=50' % kept[0]['index'] in d for d in self.result['diagnostics']))
        self.assertEqual(self.result['thresholds']['mapper']['init_min_num_inliers'], 100, 'the declared thresholds are recorded unchanged')

    def test_the_relaxed_replication_registers_what_colmaps_own_run_registers(self):
        ours = sorted((frozenset(m['registeredFrameIds']) for m in self.result['models'] if m['status'] == 'kept'), key=lambda s: (-len(s), sorted(s)))
        self.assertEqual(ours, colmap_run(self.request, self.paths))


class TwoClusters(unittest.TestCase):
    def test_components_stay_separate_models_and_nothing_is_merged(self):
        directory, rows, truth, request, paths, r, details = solved('two-clusters')
        try:
            kept = [m for m in r['models'] if m['status'] == 'kept']
            self.assertEqual(len(kept), 2)
            first, second = (set(m['registeredFrameIds']) for m in kept)
            ids = [f['id'] for f in request['frames']]
            self.assertEqual({frozenset(first), frozenset(second)}, {frozenset(ids[:12]), frozenset(ids[12:])}, 'one model per object group')
            self.assertEqual(r['merge']['attempted'], False)
            self.assertEqual(r['summary']['registeredInAnyModel'], 24);self.assertEqual(r['summary']['registeredInPrimary'], 12)
            other = [f for f in r['frames'] if f['outcome'] == 'registered-other-model']
            self.assertEqual(len(other), 12);self.assertTrue(all('separate component with its own gauge' in f['reason'] for f in other))
            view = [f for f in r['primaryView']['frames'] if f['state'] == 'unregistered']
            self.assertEqual(len(view), 12, 'the viewer shows the other component as unregistered in the primary gauge, with its reason')
            # The model count was the quantity a multi-threaded mapper changed between repeats; two more runs in this process.
            digests = {hashlib.sha256(inc.encoded(inc.solve(copy.deepcopy(request), paths)[0])).hexdigest() for _ in range(2)}
            self.assertEqual(digests, {hashlib.sha256(inc.encoded(r)).hexdigest()})
            self.assertEqual(r['execution']['mapperThreads'], 1)
        finally:
            directory.cleanup()


def guard_reconstruction():
    """Six cameras 15 degrees apart on a ring look at 60 points; camera 7 sits 167 degrees round from camera 1 and
    camera 8 sits 10 degrees from camera 1 but shares only 10 points."""
    rec = pc.Reconstruction();rng = np.random.default_rng(3)
    points = rng.uniform(-1, 1, (60, 3))
    angles = {1: 0, 2: 15, 3: 30, 4: 45, 5: 60, 6: 75, 7: 167, 8: 10}
    observed = {i: list(range(60)) for i in range(1, 7)};observed[7] = list(range(40));observed[8] = list(range(10))
    for i, degrees in angles.items():
        a = np.radians(degrees);centre = np.array([5 * np.sin(a), -1., -5 * np.cos(a)]);r = look_at(centre, np.zeros(3))
        camera = pc.Camera(model='PINHOLE', width=640, height=480, params=[700., 700., 320., 240.]);camera.camera_id = i;rec.add_camera(camera)
        sensor = pc.sensor_t(type=pc.SensorType.CAMERA, id=i);rig = pc.Rig(rig_id=i);rig.add_ref_sensor(sensor);rec.add_rig(rig)
        frame = pc.Frame(frame_id=i, rig_id=i);frame.add_data_id(pc.data_t(sensor_id=sensor, id=i));frame.rig_from_world = pc.Rigid3d(np.hstack([r, (-r @ centre)[:, None]]));rec.add_frame(frame)
        image = pc.Image(name=str(i), camera_id=i, image_id=i);image.frame_id = i
        image.points2D = pc.Point2DList([pc.Point2D(np.array([320., 240.])) for _ in observed[i]]);rec.add_image(image);rec.register_frame(i)
    for k, xyz in enumerate(points):
        track = pc.Track()
        for i in angles:
            if k in observed[i]: track.add_element(i, observed[i].index(k))
        rec.add_point3D(xyz, track, np.zeros(3, np.uint8))
    return rec


class WideBaselineGuard(unittest.TestCase):
    def test_a_planted_wide_link_and_a_thin_link_are_flagged_and_nothing_else(self):
        result = inc.wide_baseline_guard(guard_reconstruction(), 30, 60)
        self.assertEqual(sorted(i for i, row in result.items() if row['flagged']), [7, 8])
        # 167 degrees round the ring; both cameras look down at the points, so their optical axes are about 154 degrees apart.
        self.assertGreater(result[7]['strongestLink']['viewAngleDegrees'], 150)
        self.assertIn('within 60 degrees', result[7]['reason'])
        self.assertEqual(result[8]['strongestLink']['sharedPoints'], 10)
        self.assertGreater(result[1]['adequateLinks'], 0)

    def test_the_guard_reports_and_never_removes_a_camera(self):
        rec = guard_reconstruction();before = sorted(rec.reg_image_ids())
        inc.wide_baseline_guard(rec, 30, 60)
        self.assertEqual(sorted(rec.reg_image_ids()), before)


if __name__ == '__main__':
    unittest.main()
