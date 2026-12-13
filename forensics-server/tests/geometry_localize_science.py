"""scene-geometry-localize/v1 on textured-object-ring/v1 (pinned pycolmap 3.13.0, the frozen geometry interpreter).

A frozen incremental model is mapped from 24 ring views plus one featureless photograph that the mapper saw but could
not register. Held-back photographs are rendered from the same synthetic scene at poses no mapper input had; ground
truth is used only here, never as an input. The service side (localize_adapter) runs end to end; only the sandbox is
replaced by a direct child process, so the child's own main() writes the record the adapter checks.

Run by tests/forensics-geometry-localize.test.mjs under FORENSICS_TEST_PYTHON; prints one JSON summary line.
"""
import copy
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent));sys.path.insert(0, str(HERE))
import geometry_incremental as inc  # noqa: E402
import localize_adapter as adapter  # noqa: E402
import reconstruction_policy as rp  # noqa: E402
from protocol import Refusal  # noqa: E402
from generate_incremental_fixture import generate, write, incremental_request, group, ring_cameras  # noqa: E402
from generate_geometry_fixture import render  # noqa: E402
from geometry_math import align_similarity  # noqa: E402

WIDTH, HEIGHT, FOCAL = 640, 480, 768.
UUIDS = ['%08x-0000-4000-8000-%012x' % (n, n) for n in range(1, 400)]
FIXTURE = {}


def sha_of(path): return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def save(directory, name, rgb):
    path = pathlib.Path(directory) / name
    Image.fromarray(rgb).save(path, format='PNG', optimize=False, compress_level=6)
    return path, sha_of(path)


QUERY_FOCAL = 700.  # the estimated-mode queries' true focal length; the mapper's start is 1.2 x 640 = 768


def setUpModule():
    """Two frozen models of the same 25 photographs (the 'assumed' mode and the default 'estimated' mode) and the
    held-back photographs, shared by every test (the models never change)."""
    scratch = tempfile.TemporaryDirectory();root = pathlib.Path(scratch.name)
    images, truth = generate('ring', 24, WIDTH, HEIGHT)
    rows = write(root, images + [np.full((HEIGHT, WIDTH, 3), 18, np.uint8)])  # view-24: a mapper input that cannot register
    models = {}
    for mode in ('assumed', 'estimated'):
        request, paths = incremental_request(rows, WIDTH, HEIGHT, intrinsicsMode=mode)
        result, _, _ = inc.solve(copy.deepcopy(request), paths)
        model = root / ('incremental-geometry-%s.json' % mode);model.write_bytes(inc.encoded(result))
        models[mode] = {'result': result, 'model': model}
    scene, other = group(1), group(2)
    held = [c for k, c in enumerate(ring_cameras(24, start=7.5)) if k % 6 == 0] + ring_cameras(1, radius=6., height=3.4, start=100.)
    queries = [save(root, 'held-%02d.png' % i, render(scene, np.array(c['center']), np.array(c['worldToCameraR']), FOCAL, WIDTH, HEIGHT)) for i, c in enumerate(held)]
    zoomed = [save(root, 'zoomed-%02d.png' % i, render(scene, np.array(c['center']), np.array(c['worldToCameraR']), QUERY_FOCAL, WIDTH, HEIGHT)) for i, c in enumerate(held)]
    # The same box layout under other textures (group seed 2): a textured photograph of nothing in the model.
    first = held[1]
    unrelated = save(root, 'unrelated.png', render(other, np.array(first['center']), np.array(first['worldToCameraR']), FOCAL, WIDTH, HEIGHT))
    blank = save(root, 'blank.png', np.full((HEIGHT, WIDTH, 3), 200, np.uint8))
    small = save(root, 'small.png', render(scene, np.array(held[0]['center']), np.array(held[0]['worldToCameraR']), FOCAL / 2, WIDTH // 2, HEIGHT // 2))
    FIXTURE.update(scratch=scratch, root=root, truth=truth, models=models, result=models['assumed']['result'], model=models['assumed']['model'], rows=rows, held=held,
                   queries=queries, zoomed=zoomed, unrelated=unrelated, blank=blank, small=small)


def tearDownModule():
    FIXTURE['scratch'].cleanup()


def inputs(model_path, query_rows):
    """The frozen request shape protocol admits: model, its registered display PNGs in record order, then queries."""
    geometry = json.loads(pathlib.Path(model_path).read_bytes())
    train = [(None, f['displaySha256']) for f, _ in rp.training_frames(geometry)]
    files = {sha: str(path) for path, sha in FIXTURE['rows']}
    ordered = [('localize-model', sha_of(model_path), str(model_path))] + [('localize-model-frame', sha, files[sha]) for _, sha in train] + [('localize-query-frame', sha, str(path)) for path, sha in query_rows]
    rows = [{'evidenceId': UUIDS[n], 'sha256': sha, 'byteLength': pathlib.Path(path).stat().st_size, 'role': role, 'ordinal': n, 'storage': 'derived', 'artifactId': UUIDS[200 + n]}
            for n, (role, sha, path) in enumerate(ordered)]
    return rows, {sha: pathlib.Path(path) for _, sha, path in ordered}


class Runner:
    """The bounded Runner's interface, running the owned child directly (no sandbox) so its main() writes the record."""
    def __init__(self, rows):
        self.scratch = tempfile.TemporaryDirectory();self.directory = pathlib.Path(self.scratch.name)
        self.request = {'parameters': {'version': rp.LOCALIZE_METHOD}, 'inputs': rows};self.output_roles = {};self.runs = 0

    def json_report(self, name, value):
        path = self.directory / name;path.write_text(json.dumps(value));self.output_roles[name] = 'analysis-report';return path

    def run(self, name, args, input_path, outputs=(), max_file_bytes=0, additional_inputs=()):
        assert name == 'geometry_localize' and list(outputs) == ['localization.json']
        self.runs += 1
        done = subprocess.run([sys.executable, '-I', '-B', str(HERE.parent / 'geometry_localize.py'), *args], capture_output=True, text=True,
                              env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'OPENBLAS_NUM_THREADS': '1'}, timeout=600)
        if done.returncode: raise AssertionError('child exited %d: %s' % (done.returncode, done.stderr[-2000:]))

    def record(self): return json.loads((self.directory / 'localization.json').read_bytes())


def localize(model_path, query_rows, **kw):
    rows, paths = inputs(model_path, query_rows, **kw)
    runner = Runner(rows)
    findings, limitations = adapter.analyze_localize(runner, paths)
    return runner, findings, limitations


def edited_model(edit):
    """A copy of the frozen record with one edit: a different model (different SHA-256), as a tampered or rebuilt record would be."""
    geometry = json.loads(FIXTURE['model'].read_bytes());edit(geometry)
    path = FIXTURE['root'] / ('edited-%s.json' % hashlib.sha256(inc.encoded(geometry)).hexdigest()[:12]);path.write_bytes(inc.encoded(geometry))
    return path


def pose_errors(record, result=None, frames=None, truths=None):
    """Held-back poses against generator truth after the Sim(3) that aligns the 24 mapper centres to theirs."""
    result = result or FIXTURE['result']
    cameras = {c['frameId']: c for m in result['models'] if m['primary'] for c in m['cameras']}
    ids = [f['id'] for f in result['frames'][:24]]
    fit = align_similarity([cameras[i]['center'] for i in ids], [FIXTURE['truth'][n]['center'] for n in range(24)])
    rotation, scale, shift = np.array(fit['rotationForRowVectors']), fit['scale'], np.array(fit['translation'])
    rows = []
    for frame, truth in zip(frames if frames is not None else record['frames'], truths or FIXTURE['held']):
        centre = scale * np.array(frame['center']) @ rotation + shift
        relative = np.array(frame['worldToCameraR']) @ rotation @ np.array(truth['worldToCameraR']).T
        rows.append({'centreError': float(np.linalg.norm(centre - truth['center']) / 7.), 'rotationDegrees': float(np.degrees(np.arccos(np.clip((np.trace(relative) - 1) / 2, -1, 1))))})
    return rows


class Localize(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        f = FIXTURE;cls.before = sha_of(f['model'])
        cls.query_rows = f['queries'] + [f['unrelated'], f['blank'], f['small']]
        cls.runner, cls.findings, cls.limitations = localize(f['model'], cls.query_rows)
        cls.record = cls.runner.record();cls.after = sha_of(f['model'])

    def test_the_frozen_model_registers_every_ring_view_and_keeps_the_unregistrable_mapper_input(self):
        result = FIXTURE['result']
        self.assertEqual(result['summary']['registeredInPrimary'], 24)
        self.assertEqual(result['frames'][24]['outcome'], 'not-registered', 'the featureless mapper input shaped nothing but was seen')

    def test_held_back_views_register_close_to_ground_truth(self):
        held = self.record['frames'][:5]
        self.assertEqual([f['status'] for f in held], ['registered'] * 5, [f['reason'] for f in held])
        errors = pose_errors(self.record)
        self.assertLess(max(e['centreError'] for e in errors), .01, errors)
        self.assertLess(max(e['rotationDegrees'] for e in errors), .5, errors)
        for f in held:
            self.assertEqual(f['params'], [768, 768, 320, 240])
            self.assertGreaterEqual(f['inliers'], 30);self.assertLessEqual(f['inliers'], f['correspondences'])
            self.assertAlmostEqual(f['inlierRatio'], f['inliers'] / f['correspondences'])
            self.assertLess(f['reprojectionRmsPx'], 12.)
            r, t = np.array(f['worldToCameraR']), np.array(f['worldToCameraT'])
            np.testing.assert_allclose(-r.T @ t, f['center'], atol=1e-9)
            np.testing.assert_allclose(r @ r.T, np.eye(3), atol=1e-9)

    def test_the_record_validates_reports_every_query_in_order_and_is_labelled_registration_not_accuracy(self):
        rp.validate_localization(self.record, self.before)
        self.assertEqual([f['displaySha256'] for f in self.record['frames']], [sha for _, sha in self.query_rows])
        self.assertEqual(self.record['summary'], {'queried': 8, 'registered': 5, 'failed': 3})
        self.assertEqual(self.record['labels'], {'registration': rp.LABELS['registration']})
        self.assertEqual(self.record['intrinsics']['source'], 'model-shared')
        self.assertEqual(self.record['intrinsics']['shared']['params'], [768, 768, 320, 240])
        for f in self.record['frames'][:5]:
            self.assertEqual(f['intrinsics'], {'source': 'model-shared', 'initialParams': [768, 768, 320, 240], 'claim': 'assumed focal length, not a calibration',
                                               'estimateFocalLength': False, 'refineFocalLength': False, 'refineExtraParams': False, 'params': [768, 768, 320, 240]})
        self.assertEqual(self.runner.output_roles['localization.json'], 'analysis-report')
        values = {f['id']: f['value'] for f in self.findings}
        self.assertEqual((values['localize-queried'], values['localize-registered'], values['localize-failed']), (8, 5, 3))
        self.assertNotIn('localize-none-registered', values)
        self.assertTrue(all('accuracy' not in f['name'] or 'not established' in f['name'] for f in self.findings))

    def test_the_recorded_thresholds_are_colmaps_mapper_defaults(self):
        t = self.record['thresholds']
        self.assertEqual(t['mapper']['abs_pose_max_error'], 12.);self.assertEqual(t['minNumInliers'], 30)
        self.assertEqual((t['mapper']['abs_pose_refine_focal_length'], t['mapper']['abs_pose_refine_extra_params']), (False, False), 'the assumed mode froze intrinsics')
        self.assertEqual(t['ransac']['max_error'], 12.);self.assertEqual(t['ransac']['min_inlier_ratio'], .25)
        self.assertEqual(t['ransac']['random_seed'], 7);self.assertEqual((t['ransac']['min_num_trials'], t['ransac']['max_num_trials'], t['ransac']['confidence']), (100, 10000, .99999))

    def test_the_model_file_is_byte_identical_and_the_record_says_so(self):
        self.assertEqual(self.before, self.after)
        self.assertEqual(self.record['model']['sha256'], self.before);self.assertEqual(self.record['model']['sha256After'], self.before)
        self.assertIs(self.record['modelMutated'], False)
        self.assertEqual(self.record['model']['featureCheck']['framesVerified'], 24)

    def test_unrelated_blank_and_resized_queries_fail_with_reasons_while_the_run_succeeds(self):
        unrelated, blank, small = self.record['frames'][5:]
        for f in (unrelated, blank, small):
            self.assertEqual(f['status'], 'failed');self.assertTrue(f['reason']);self.assertIsNone(f['worldToCameraR'])
        self.assertRegex(unrelated['reason'], r'^(too few 2D-3D correspondences|below COLMAP\'s minimum inliers|absolute pose estimation)')
        self.assertEqual(blank['reason'], 'too few 2D-3D correspondences: 0, fewer than abs_pose_min_num_inliers=30')
        self.assertEqual(small['reason'], 'intrinsics unavailable: the query is 320x240, the model\'s cameras are 640x480; intrinsics are held fixed and never rescaled')

    def test_a_repeat_run_is_byte_identical(self):
        again, _, _ = localize(FIXTURE['model'], self.query_rows)
        self.assertEqual((again.directory / 'localization.json').read_bytes(), (self.runner.directory / 'localization.json').read_bytes())


def focal_error(frame, truth): return abs(frame['params'][0] / truth - 1)


class LocalizeEstimated(unittest.TestCase):
    """The default 'estimated' mode: every mapper camera refined its own focal length, so a query gets its own camera
    initialized as the mapper initialized every frame and COLMAP estimates and refines its focal length."""
    @classmethod
    def setUpClass(cls):
        f = FIXTURE;cls.model = f['models']['estimated']['model'];cls.result = f['models']['estimated']['result'];cls.before = sha_of(cls.model)
        cls.query_rows = f['zoomed'] + [f['small'], f['blank']]
        cls.runner, cls.findings, _ = localize(cls.model, cls.query_rows)
        cls.record = cls.runner.record()

    def test_the_estimated_model_refined_a_different_focal_length_per_camera(self):
        cameras = [c for m in self.result['models'] if m['primary'] for c in m['cameras']]
        self.assertEqual(len(cameras), 24);self.assertGreater(len({c['params'][0] for c in cameras}), 1)

    def test_zoomed_held_back_views_register_with_their_own_focal_refined_from_the_mappers_start(self):
        zoomed = self.record['frames'][:5]
        self.assertEqual([f['status'] for f in zoomed], ['registered'] * 5, [f['reason'] for f in zoomed])
        # Measured first, so a broken rule shows as a wrong focal length, not only as a recorded flag.
        self.assertLess(max(focal_error(f, QUERY_FOCAL) for f in zoomed), .03, [f['params'][0] for f in zoomed])
        for f in zoomed:
            i = f['intrinsics']
            self.assertEqual((i['source'], i['initialParams'], i['estimateFocalLength'], i['refineFocalLength'], i['refineExtraParams']),
                             ('mapper-initialization-refined', [768, 768, 320, 240], True, True, False))
            self.assertEqual(i['claim'], 'estimated by bundle adjustment from an assumed start, not a calibration')
            self.assertEqual(f['params'], i['params']);self.assertEqual(f['params'][0], f['params'][1], 'one focal length, as the mapper');self.assertEqual(f['params'][2:], [320, 240], 'principal point not refined')
        errors = pose_errors(self.record, self.result)
        self.assertLess(max(e['centreError'] for e in errors), .03, errors)  # measured <= 0.0123: focal and depth trade along the optical axis
        self.assertLess(max(e['rotationDegrees'] for e in errors), .5, errors)

    def test_a_query_of_another_size_gets_its_own_mapper_initialization(self):
        small = self.record['frames'][5]
        self.assertEqual(small['status'], 'registered', small['reason'])
        self.assertEqual(small['intrinsics']['initialParams'], [384, 384, 160, 120])
        self.assertLess(focal_error(small, FOCAL / 2), .05, small['params'])
        errors = pose_errors(self.record, self.result, [small], [FIXTURE['held'][0]])
        self.assertLess(errors[0]['centreError'], .06, errors);self.assertLess(errors[0]['rotationDegrees'], 1., errors)  # measured 0.030, 0.43 degrees at 320x240

    def test_the_record_states_the_estimated_rule_validates_and_keeps_the_model_unchanged(self):
        rp.validate_localization(self.record, self.before)
        self.assertEqual(sha_of(self.model), self.before);self.assertIs(self.record['modelMutated'], False)
        self.assertEqual((self.record['intrinsics']['mode'], self.record['intrinsics']['source']), ('estimated', 'mapper-initialization-refined'))
        self.assertEqual(self.record['thresholds']['mapper']['abs_pose_refine_focal_length'], True)
        self.assertEqual(self.record['summary'], {'queried': 7, 'registered': 6, 'failed': 1})
        self.assertEqual(self.record['frames'][6]['reason'], 'too few 2D-3D correspondences: 0, fewer than abs_pose_min_num_inliers=30')

    def test_a_repeat_estimated_run_is_byte_identical(self):
        again, _, _ = localize(self.model, self.query_rows)
        self.assertEqual((again.directory / 'localization.json').read_bytes(), (self.runner.directory / 'localization.json').read_bytes())

    def test_colmaps_frame_filter_rejects_a_bogus_refined_camera(self):
        import pycolmap as pc
        import geometry_localize as child
        mapper = child.mapper_of(self.result['policy'])
        self.assertRegex(child.bogus(pc.Camera(model='SIMPLE_PINHOLE', width=640, height=480, params=[10000., 320., 240.]), mapper), r'outside COLMAP\'s frame filter \(focal length ratio 0.1\.\.10')
        self.assertIsNone(child.bogus(pc.Camera(model='SIMPLE_PINHOLE', width=640, height=480, params=[700., 320., 240.]), mapper))


class Refusals(unittest.TestCase):
    def test_a_query_the_mapper_saw_is_refused_heldout_in_training_before_the_child_runs(self):
        seen = FIXTURE['rows'][24]  # a mapper input that did not register: not a model photograph, still a training input
        rows, paths = inputs(FIXTURE['model'], [FIXTURE['queries'][0], seen])
        runner = Runner(rows)
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(runner, paths)
        self.assertEqual(caught.exception.code, 'heldout-in-training');self.assertEqual(runner.runs, 0)

    def test_a_registered_model_photograph_offered_as_a_query_is_refused(self):
        rows, paths = inputs(FIXTURE['model'], [FIXTURE['rows'][3]])
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(Runner(rows), paths)
        self.assertEqual(caught.exception.code, 'invalid-request')

    def test_changed_model_keypoints_are_refused_as_model_features_differ(self):
        def shift(geometry):
            frame = next(f for f in geometry['primaryView']['frames'] if f['state'] == 'registered')
            frame['features'][0]['xy'][0] += .25
        with self.assertRaises(Refusal) as caught: localize(edited_model(shift), FIXTURE['queries'][:1])
        self.assertEqual(caught.exception.code, 'model-features-differ');self.assertIn('keypoint', str(caught.exception))

    def test_a_changed_feature_count_is_refused_as_model_features_differ(self):
        def count(geometry): geometry['frames'][0]['featureCount'] += 1
        with self.assertRaises(Refusal) as caught: localize(edited_model(count), FIXTURE['queries'][:1])
        self.assertEqual(caught.exception.code, 'model-features-differ');self.assertIn('features re-extracted', str(caught.exception))

    def test_cameras_without_one_shared_calibration_fail_every_query_with_its_reason(self):
        def refine(geometry):
            primary = next(m for m in geometry['models'] if m['primary'])
            primary['cameras'][0]['params'][0] += 1.
        runner, findings, _ = localize(edited_model(refine), FIXTURE['queries'][:2])
        record = runner.record()
        self.assertEqual(record['summary'], {'queried': 2, 'registered': 0, 'failed': 2})
        self.assertIsNone(record['intrinsics']['shared']['params']);self.assertEqual(record['intrinsics']['source'], 'unavailable')
        self.assertTrue(all(f['reason'].startswith('intrinsics unavailable: the primary model\'s 24 registered cameras carry 2 different PINHOLE parameter sets') for f in record['frames']))
        self.assertIn('localize-none-registered', {f['id'] for f in findings})

    def test_a_changed_model_file_after_the_child_is_refused(self):
        f = FIXTURE;runner, _, _ = localize(f['model'], f['queries'][:1])
        child, _ = adapter.prepare(runner.request, inputs(f['model'], f['queries'][:1])[1])
        changed = f['root'] / 'changed-model.json';changed.write_bytes(f['model'].read_bytes() + b' ')
        with self.assertRaises(Refusal) as caught: adapter.check_result(runner.record(), child, changed)
        self.assertEqual(caught.exception.code, 'localize-model-mutated')
        claimed = dict(runner.record(), modelMutated=True)
        with self.assertRaises(Refusal): adapter.check_result(claimed, child, f['model'])

    def test_the_adapter_refuses_records_that_do_not_match_the_request(self):
        f = FIXTURE;runner, _, _ = localize(f['model'], f['queries'][:2])
        child, _ = adapter.prepare(runner.request, inputs(f['model'], f['queries'][:2])[1])
        good = runner.record();adapter.check_result(copy.deepcopy(good), child, f['model'])
        swapped = copy.deepcopy(good);swapped['frames'].reverse()
        relabelled = copy.deepcopy(good);relabelled['labels'] = {'registration': 'camera accuracy'}
        miscounted = copy.deepcopy(good);miscounted['summary']['failed'] += 1
        unknown = {'schema': adapter.REFUSAL_SCHEMA, 'code': 'heldout-in-training', 'reason': 'forged'}
        for bad in (swapped, relabelled, miscounted, unknown):
            with self.assertRaises(Refusal) as caught: adapter.check_result(bad, child, f['model'])
            self.assertIn(caught.exception.code, ('localize-output', 'reconstruction-refused'))

    def test_model_bytes_that_differ_from_their_sealed_identity_or_an_extra_grant_are_refused_before_the_child_runs(self):
        f = FIXTURE;rows, paths = inputs(f['model'], f['queries'][:1])
        swapped = dict(paths);swapped[rows[0]['sha256']] = f['root'] / 'other-model.json';swapped[rows[0]['sha256']].write_bytes(f['model'].read_bytes() + b'\n')
        runner = Runner(rows)
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(runner, swapped)
        self.assertEqual(caught.exception.code, 'localize-model')
        extra = dict(paths);extra['e' * 64] = f['blank'][0]
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(runner, extra)
        self.assertEqual(caught.exception.code, 'localize-input-grant');self.assertEqual(runner.runs, 0)

    def test_the_child_itself_refuses_model_bytes_that_differ_from_the_request(self):
        import geometry_localize as child
        f = FIXTURE;rows, paths = inputs(f['model'], f['queries'][:1])
        request, _ = adapter.prepare(Runner(rows).request, paths)
        other = f['root'] / 'other-bytes.json';other.write_bytes(f['model'].read_bytes() + b'\n')
        with self.assertRaises(child.Refused) as caught: child.localize(request, {**{k: str(v) for k, v in paths.items()}, request['modelSha256']: str(other)})
        self.assertEqual(caught.exception.code, 'model-unusable')

    def test_the_tool_recipe_is_the_pinned_geometry_interpreter_running_the_owned_script_and_its_two_helpers(self):
        template = {'executable': {'path': '/env/bin/python', 'sha256': 'a' * 64, 'byteLength': 1}, 'readDirs': ['/env/lib'], 'directoryFiles': [{'path': '/env/lib/x', 'sha256': 'b' * 64, 'byteLength': 1}],
                    'readFiles': [{'path': '/lib/libc.so', 'sha256': 'c' * 64, 'byteLength': 1}, {'path': str(adapter.HERE / 'geometry_child.py'), 'sha256': 'd' * 64, 'byteLength': 1}],
                    'script': {'path': '/old/geometry_child.py', 'sha256': 'd' * 64, 'byteLength': 1}, 'versionOutput': 'pycolmap3.13.0 CPU'}
        tool = adapter.derive_tool(template, adapter.source_record())
        self.assertEqual(tool['executable'], template['executable']);self.assertEqual(tool['readDirs'], template['readDirs'])
        self.assertTrue(tool['script']['path'].endswith('/geometry_localize.py'))
        self.assertEqual([row['path'] for row in tool['readFiles']], ['/lib/libc.so', str(adapter.HERE / 'geometry_child.py'), str(adapter.HERE / 'geometry_incremental.py')])
        self.assertEqual(tool['readFiles'][1], adapter.file_record(adapter.HERE / 'geometry_child.py'), 'the helper is granted at its current bytes')
        self.assertIn('scene-geometry-localize/v1', tool['versionOutput'])
        with self.assertRaises(ValueError): adapter.derive_tool(template, {**adapter.source_record(), 'sha256': '0' * 64})


DA3_VIEWS = tuple(range(0, 24, 3))  # eight ring views stand in for a DA3-BASE run's input photographs


def learned_run(directory, tamper=False):
    """A DA3-BASE run's three sealed outputs, written exactly in the provider's layout from generator truth: per-pixel
    world points at integer pixel centres (render's own rays), PINHOLE params in that convention, a stored .npy archive
    and its manifest. Background pixels have no surface, so their points are non-finite and never lift."""
    import io
    import zipfile
    from generate_incremental_fixture import group as scene_group
    directory = pathlib.Path(directory);directory.mkdir(exist_ok=True)
    scene = scene_group(1);keys = [FIXTURE['rows'][n][1] for n in DA3_VIEWS];files = {};members = {}
    frames = []
    for n, key in zip(DA3_VIEWS, keys):
        truth = FIXTURE['truth'][n];R = np.array(truth['worldToCameraR']);centre = np.array(truth['center'])
        rgb, depth = render(scene, centre, R, FOCAL, WIDTH, HEIGHT, return_depth=True)
        assert sha_of(FIXTURE['rows'][n][0]) == key and np.array_equal(np.asarray(Image.open(FIXTURE['rows'][n][0])), rgb)
        yy, xx = np.mgrid[0:HEIGHT, 0:WIDTH]
        rays = np.stack([(xx - WIDTH / 2) / FOCAL, (yy - HEIGHT / 2) / FOCAL, np.ones_like(xx, dtype=float)], -1) @ R
        world = (centre + rays * depth[..., None]).astype('<f4')
        buffer = io.BytesIO();np.save(buffer, world);raw = buffer.getvalue()
        members['geometry/%s.npy' % key] = raw
        files['geometry/%s.npy' % key] = {'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw), 'shape': [HEIGHT, WIDTH, 3], 'dtype': '<f4', 'meaning': 'fixture'}
        frames.append({'key': key, 'role': 'input', 'camera': {'model': 'PINHOLE', 'params': [FOCAL, FOCAL, WIDTH / 2, HEIGHT / 2], 'width': WIDTH, 'height': HEIGHT},
                       'worldToCameraR': truth['worldToCameraR'], 'worldToCameraT': truth['worldToCameraT']})
    if tamper:
        files['geometry/%s.npy' % keys[0]]['sha256'] = '0' * 64
    arrays = directory / 'learned-geometry-arrays.npz'
    with zipfile.ZipFile(arrays, 'w', compression=zipfile.ZIP_STORED) as archive:
        for name in sorted(members): archive.writestr(name, members[name])
    manifest = {'schema': 'da3-base-artifacts/v1', 'methodId': 'fixture', 'condition': 'images-only', 'set': 'fixture', 'frameOrder': keys, 'rawOutputSha256': 'f' * 64, 'files': files}
    (directory / 'artifacts.json').write_bytes(json.dumps(manifest).encode())
    document = {'schema': 'recon-eval-reconstruction/v1', 'methodId': 'fixture', 'methodKind': 'learned-estimate', 'sourceSchema': 'da3-base-provider/v1', 'inputFrames': keys,
                'processing': {'intrinsicsMapping': 'scaled to source pixels, principal point shifted by -0.5 (W/2 corner-origin -> integer pixel centres)'},
                'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': None}],
                'sourceSha256': 'f' * 64, 'artifacts': {'manifest': 'artifacts.json', 'sha256': sha_of(directory / 'artifacts.json')}}
    (directory / 'reconstruction.json').write_bytes(json.dumps(document).encode())
    return [directory / 'reconstruction.json', directory / 'artifacts.json', arrays], keys


def learned_inputs(artifacts, keys, query_rows):
    files = {sha: str(path) for path, sha in FIXTURE['rows']}
    ordered = [(role, sha_of(p), str(p)) for role, p in zip((rp.LOCALIZE_ROLE_LEARNED, rp.LOCALIZE_ROLE_LEARNED_MANIFEST, rp.LOCALIZE_ROLE_LEARNED_ARRAYS), artifacts)]
    ordered += [(rp.LOCALIZE_ROLE_MODEL_FRAME, key, files[key]) for key in keys] + [(rp.LOCALIZE_ROLE_QUERY, sha, str(path)) for path, sha in query_rows]
    rows = [{'evidenceId': UUIDS[n], 'sha256': sha, 'byteLength': pathlib.Path(path).stat().st_size, 'role': role, 'ordinal': n, 'storage': 'derived', 'artifactId': UUIDS[200 + n]}
            for n, (role, sha, path) in enumerate(ordered)]
    return rows, {sha: pathlib.Path(path) for _, sha, path in ordered}


def learned_runner(rows):
    runner = Runner(rows);runner.request['parameters'] = {'version': rp.LOCALIZE_METHOD_DA3};return runner


class LocalizeLearned(unittest.TestCase):
    """scene-geometry-localize-da3/v1 against a DA3-BASE-shaped run whose geometry is generator truth, so its frame is the
    truth frame and held-back poses compare directly (no alignment)."""
    @classmethod
    def setUpClass(cls):
        cls.artifacts, cls.keys = learned_run(FIXTURE['root'] / 'da3')
        cls.before = [sha_of(p) for p in cls.artifacts]
        cls.query_rows = FIXTURE['zoomed'] + [FIXTURE['blank']]
        rows, paths = learned_inputs(cls.artifacts, cls.keys, cls.query_rows)
        cls.runner = learned_runner(rows)
        cls.findings, cls.limitations = adapter.analyze_localize(cls.runner, paths)
        cls.record = cls.runner.record()

    def test_da3_held_back_views_register_close_to_ground_truth_in_the_run_frame(self):
        zoomed = self.record['frames'][:5]
        self.assertEqual([f['status'] for f in zoomed], ['registered'] * 5, [f['reason'] for f in zoomed])
        self.assertLess(max(focal_error(f, QUERY_FOCAL) for f in zoomed), .03, [f['params'][0] for f in zoomed])
        for f, truth in zip(zoomed, FIXTURE['held']):
            centre = np.array(f['center']);relative = np.array(f['worldToCameraR']) @ np.array(truth['worldToCameraR']).T
            self.assertLess(np.linalg.norm(centre - truth['center']) / 7., .03, f['center'])
            self.assertLess(np.degrees(np.arccos(np.clip((np.trace(relative) - 1) / 2, -1, 1))), .5)
            self.assertEqual(f['intrinsics']['source'], 'mapper-initialization-refined')
        self.assertEqual(self.record['frames'][5]['reason'], 'too few 2D-3D correspondences: 0, fewer than abs_pose_min_num_inliers=30')

    def test_da3_record_binds_all_three_artifacts_unchanged_and_says_registration_not_accuracy(self):
        rp.validate_localization(self.record, self.before[0], rp.LOCALIZE_METHOD_DA3)
        with self.assertRaises(Refusal): rp.validate_localization(self.record, self.before[0])
        m = self.record['model']
        self.assertEqual((m['sha256'], m['manifestSha256'], m['arraysSha256']), tuple(self.before))
        self.assertEqual((m['sha256After'], m['manifestSha256After'], m['arraysSha256After']), tuple(self.before))
        self.assertEqual([sha_of(p) for p in self.artifacts], self.before);self.assertIs(self.record['modelMutated'], False)
        self.assertEqual([f['frameId'] for f in m['lift']['frames']], self.keys)
        self.assertTrue(all(0 < f['lifted'] < f['keypoints'] for f in m['lift']['frames']), 'background keypoints have no finite point and never lift')
        self.assertEqual(self.record['labels'], {'registration': rp.LABELS_DA3['registration']})
        self.assertEqual(self.record['summary'], {'queried': 6, 'registered': 5, 'failed': 1})
        self.assertEqual(self.record['policy'], rp.DA3_LOCALIZE_POLICY)
        self.assertEqual({f['method'] for f in self.findings}, {rp.LOCALIZE_METHOD_DA3})

    def test_da3_thresholds_are_the_incremental_localizations_estimated_mode_thresholds(self):
        model = FIXTURE['models']['estimated']['model']
        runner, _, _ = localize(model, FIXTURE['zoomed'][:1])
        reference, mine = runner.record()['thresholds'], self.record['thresholds']
        for key in ('identity', 'mapper', 'minNumInliers', 'ransac', 'absolutePoseRefinement', 'extraction'):
            self.assertEqual(mine[key], reference[key], key)
        self.assertEqual({k: v for k, v in mine['matcher'].items() if k != 'against'}, {k: v for k, v in reference['matcher'].items() if k != 'against'})

    def test_da3_a_run_input_offered_as_a_query_is_refused_before_the_child_runs(self):
        leaked = FIXTURE['rows'][DA3_VIEWS[2]]
        rows, paths = learned_inputs(self.artifacts, self.keys, [FIXTURE['queries'][0], leaked])
        runner = learned_runner(rows)
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(runner, paths)
        self.assertEqual(caught.exception.code, 'invalid-request');self.assertEqual(runner.runs, 0)
        document = json.loads(self.artifacts[0].read_bytes());manifest = json.loads(self.artifacts[1].read_bytes())
        bare = [r for r in rows if r['role'] != rp.LOCALIZE_ROLE_MODEL_FRAME or r['sha256'] != leaked[1]]
        with self.assertRaises(Refusal) as caught: rp.learned_localize_closure(document, rows[0]['sha256'], manifest, rows[1]['sha256'], bare)
        self.assertEqual(caught.exception.code, 'heldout-in-training', 'disjointness is checked before anything else of the closure')

    def test_da3_method_and_model_kind_must_agree(self):
        rows, paths = learned_inputs(self.artifacts, self.keys, FIXTURE['queries'][:1])
        with self.assertRaises(Refusal) as caught: adapter.analyze_localize(Runner(rows), paths)  # v1 method, learned model
        self.assertEqual(caught.exception.code, 'invalid-request')

    def test_da3_a_member_that_differs_from_its_manifest_is_refused_by_the_child(self):
        import geometry_localize as child
        artifacts, keys = learned_run(FIXTURE['root'] / 'da3-tampered', tamper=True)
        rows, paths = learned_inputs(artifacts, keys, FIXTURE['queries'][:1])
        request, _ = adapter.prepare(learned_runner(rows).request, paths)
        with self.assertRaises(child.Refused) as caught: child.localize(request, {k: str(v) for k, v in paths.items()})
        self.assertEqual(caught.exception.code, 'model-unusable');self.assertIn('differs from its manifest', str(caught.exception))


class Recording(unittest.TestResult):
    """Only a test that reported success reads 'ok'; one that never ran (a failed module fixture) reads 'NOT RUN'."""
    def __init__(self):
        super().__init__();self.passed = set()

    def addSuccess(self, test):
        super().addSuccess(test);self.passed.add(test.id().rsplit('.', 1)[-1])


if __name__ == '__main__':
    loader = unittest.defaultTestLoader
    suite = unittest.TestSuite([loader.loadTestsFromTestCase(Localize), loader.loadTestsFromTestCase(LocalizeEstimated), loader.loadTestsFromTestCase(Refusals),
                                loader.loadTestsFromTestCase(LocalizeLearned)])
    names = [t.id().rsplit('.', 1)[-1] for case in suite for t in case]
    result = Recording();suite.run(result)  # the suite runs setUpModule/tearDownModule itself
    failed = {t.id().rsplit('.', 1)[-1]: tb for t, tb in result.failures + result.errors}
    print(json.dumps({'ran': result.testsRun, 'skipped': len(result.skipped),
                      'results': {n: 'ok' if n in result.passed else 'FAIL: ' + failed[n][-1200:] if n in failed else 'NOT RUN: ' + ' | '.join(tb[-600:] for _, tb in result.errors)[:1200] for n in names}}))
    sys.exit(0 if result.wasSuccessful() and len(result.passed) == len(names) else 1)
