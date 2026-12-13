"""PR4 CPU evaluate_v2 / consistency_v2 / instrument-finding tests (A–AE)."""
import hashlib
import importlib.util
import inspect
import json
import math
import os
import pathlib
import sys
import tempfile
import unittest
import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from protocol import Refusal
from spatial_policy import parameters
from spatial_math import (
    depth_rel_grad_mean, depth_rel_grad_p80_ok, floater_fraction, multi_view_mean_fraction,
    needle_ray_fraction, supported_fraction, viewing_direction, SUPPORT_ALPHA,
)
import spatial_child
import spatial_io
from spatial_dataset import SCOPE, GENERATOR_SCOPE

SHA_A = 'a' * 64
POLICY_V1 = {'version': 'spatial-evaluation-policy/v1', 'metrics': 'rgb-unit-range-v1', 'regionGrid': 4}
POLICY_V2 = {'version': 'spatial-evaluation-policy/v2', 'metrics': 'rgb-unit-range-v1+geometry-coverage-v2', 'regionGrid': 4}
CONS_V1 = {'version': 'scene-consistency-policy/v1', 'thresholds': 'descriptive-v1'}
CONS_V2 = {'version': 'scene-consistency-policy/v2', 'thresholds': 'hierarchy-v2'}
COUNTS = {'registered': 6, 'train': 3, 'validation': 1, 'heldOut': 2, 'rejected': 0}


def look_at(center, target=(0.0, 0.0, 0.0), width=32, height=32):
    center = np.asarray(center, np.float64)
    z = np.asarray(target, np.float64) - center
    z = z / np.linalg.norm(z)
    x = np.cross(np.array([0.0, 1.0, 0.0]), z)
    if np.linalg.norm(x) < 1e-8:
        x = np.cross(np.array([1.0, 0.0, 0.0]), z)
    x = x / np.linalg.norm(x)
    y = np.cross(z, x)
    rotation = np.stack([x, y, z])
    return {
        'model': 'PINHOLE', 'params': [40.0, 45.0, width / 2.0, height / 2.0],
        'worldToCameraR': rotation.tolist(), 'worldToCameraT': (-rotation @ center).tolist(),
        'center': center.tolist(),
    }


def blob(path, media):
    return spatial_io.blob(path, media)


def write_png(path, array):
    Image.fromarray(array).save(path)
    return blob(path, 'image/png')


def gaussians(count=16, needle=False):
    positions = np.zeros((count, 3), np.float32)
    positions[:, 2] = 0.0
    for i in range(count):
        positions[i, 0] = (i % 4) * 0.2 - 0.3
        positions[i, 1] = (i // 4) * 0.2 - 0.3
    scales = np.full((count, 3), 0.05, np.float32)
    rotations = np.zeros((count, 4), np.float32)
    rotations[:, 0] = 1.0
    if needle:
        half = count // 2
        scales[:half, 2] = 6.0
        scales[:half, 0] = 0.05
        scales[:half, 1] = 0.05
        scales[half:, 0] = 6.0
        scales[half:, 1] = 0.05
        scales[half:, 2] = 0.05
    opacities = np.full(count, 0.8, np.float32)
    colors = np.full((count, 3), 0.4, np.float32)
    return {'positions': positions, 'scales': scales, 'rotations': rotations, 'opacities': opacities, 'colors': colors}


def train_frames():
    frames = []
    for i in range(3):
        camera = look_at((float(i) - 1.0, 0.0, 4.0))
        frames.append({
            'frameId': f'train-{i}', 'sourceEvidenceId': '00000000-0000-4000-8000-000000000001',
            'nativeSha256': SHA_A, 'displaySha256': SHA_A, 'width': 32, 'height': 32,
            'pts': None, 'timeBaseNumerator': None, 'timeBaseDenominator': None,
            'camera': camera, 'masks': [],
        })
    return frames


class SpatialEvaluateV2(unittest.TestCase):
    def _workspace(self):
        root = pathlib.Path(self._temp.name)
        inputs = root / 'inputs'
        out = root / 'out'
        inputs.mkdir(exist_ok=True)
        out.mkdir(exist_ok=True)
        return root, inputs, out

    def setUp(self):
        self._temp = tempfile.TemporaryDirectory()
        self.root, self.inputs, self.out = self._workspace()

    def tearDown(self):
        self._temp.cleanup()

    def _arrays(self, needle=False):
        arrays = gaussians(16, needle=needle)
        path = self.inputs / 'gaussians.npz'
        np.savez_compressed(path, **arrays)
        return arrays, blob(path, 'application/x-npz')

    def _training(self, scope=SCOPE):
        frames = train_frames()
        training = {
            'schema': 'forensic-spatial-training/v1', 'datasetSha256': SHA_A,
            'sourceGeometrySha256': SHA_A, 'scope': scope, 'coordinateSystem': {'handedness': 'right'},
            'seed': 7, 'initialization': 'train-camera-frustum-v1', 'frames': frames, 'limitations': ['fixture'],
        }
        path = self.inputs / 'training.json'
        spatial_io.write_json(path, training)
        return training, blob(path, 'application/json')

    def _coverage(self, classes):
        per = []
        for frame_id, split, klass in classes:
            per.append({'frameId': frame_id, 'split': split, 'coverageClass': klass, 'dHullOverB': 0.0 if klass == 'in-hull' else 0.2, 'minAngleDegToTrain': 0.0})
        coverage = {
            'schema': 'forensic-spatial-coverage/v2', 'sceneScale': 4.0, 'baseline': 2.0,
            'focus': [0.0, 0.0, 0.0], 'pcaSingularValues': [1.0, 0.5, 0.1],
            'trainHull': [[-1, -1], [1, -1], [0, 1]], 'elevationDiversity': 20.0,
            'perFrame': per, 'limitations': ['fixture'],
        }
        path = self.inputs / f'coverage-{len(list(self.inputs.glob("coverage-*.json")))}.json'
        spatial_io.write_json(path, coverage)
        return coverage, blob(path, 'application/json'), path

    def _state(self, tensors, count=16):
        state = {
            'schema': 'forensic-gaussian-state/v2', 'count': count,
            'tensors': tensors, 'datasetSha256': SHA_A, 'trainingSha256': SHA_A,
        }
        path = self.inputs / 'state.json'
        spatial_io.write_json(path, state)
        return blob(path, 'application/json')

    def _view_files(self, name, source_rgb, pred_rgb, camera, split, frame_id):
        src = write_png(self.inputs / f'{name}-src.png', source_rgb)
        pred = write_png(self.inputs / f'{name}-pred.png', pred_rgb)
        layers = self.inputs / f'{name}-layers.npz'
        np.savez_compressed(layers, alpha=np.ones((32, 32), np.float32), depth=np.full((32, 32), 4.0, np.float32))
        layer = blob(layers, 'application/x-npz')
        view = {'frameId': frame_id, 'split': split, 'width': 32, 'height': 32, 'camera': camera, 'rgb': pred, 'layers': layer}
        target = {'frameId': frame_id, 'targetSha256': src['sha256'], 'masks': []}
        files = {src['sha256']: self.inputs / f'{name}-src.png', pred['sha256']: self.inputs / f'{name}-pred.png', layer['sha256']: layers}
        return view, target, files

    def _render(self, views, state_sha, schema='forensic-spatial-render/v2', count=16):
        render = {
            'schema': schema, 'datasetSha256': SHA_A, 'stateSha256': state_sha,
            'label': 'reconstructed-synthesized-view', 'gaussianCount': count, 'localizationCellSize': 0.5,
            'views': views,
        }
        path = self.inputs / f'render-{schema[-2:]}-{len(views)}.json'
        spatial_io.write_json(path, render)
        return blob(path, 'application/json'), path

    def _paths(self, mapping):
        return {k: str(v) if not isinstance(v, str) else v for k, v in mapping.items()}

    def _evaluate_v2(self, *, source, pred, split='held-out', frame_id='held-0', klass='near-hull', scope=SCOPE, needle=False, extra_classes=None):
        arrays, tensors = self._arrays(needle=needle)
        training, train_blob = self._training(scope)
        classes = list(extra_classes or [('train-0', 'train', 'in-hull'), ('train-1', 'train', 'in-hull'), ('train-2', 'train', 'in-hull')])
        if not any(row[0] == frame_id for row in classes):
            classes.append((frame_id, split, klass))
        coverage, cov_blob, cov_path = self._coverage(classes)
        state_blob = self._state(tensors)
        camera = look_at((0.0, 0.0, 4.0))
        view, target, files = self._view_files('v', source, pred, camera, split, frame_id)
        render_blob, render_path = self._render([view], state_blob['sha256'])
        files[render_blob['sha256']] = render_path
        files[tensors['sha256']] = self.inputs / 'gaussians.npz'
        files[train_blob['sha256']] = self.inputs / 'training.json'
        files[cov_blob['sha256']] = cov_path
        files[state_blob['sha256']] = self.inputs / 'state.json'
        params = {
            'renderSha256': render_blob['sha256'], 'datasetSha256': SHA_A, 'policy': POLICY_V2,
            'datasetCounts': COUNTS, 'targets': [target],
            'coverageSha256': cov_blob['sha256'], 'trainingSha256': train_blob['sha256'],
        }
        spatial_child.evaluate_v2({'parameters': params}, self._paths(files), self.out)
        evaluation = spatial_io.read_json(self.out / 'evaluation.json')
        return evaluation, arrays, training, coverage, params, files, render_blob, state_blob, tensors, train_blob, cov_blob, view, target

    def test_a_v1_evaluate_unchanged_schema_no_tensors(self):
        source = np.zeros((32, 32, 3), np.uint8)
        pred = np.zeros_like(source)
        camera = look_at((0.0, 0.0, 4.0))
        view, target, files = self._view_files('v1', source, pred, camera, 'held-out', 'held-0')
        render = {
            'schema': 'forensic-spatial-render/v1', 'datasetSha256': SHA_A, 'stateSha256': 'b' * 64,
            'label': 'reconstructed-synthesized-view', 'gaussianCount': 16, 'localizationCellSize': 0.5, 'views': [view],
        }
        render_path = self.inputs / 'render-v1.json'
        spatial_io.write_json(render_path, render)
        render_blob = blob(render_path, 'application/json')
        files[render_blob['sha256']] = render_path
        params = {'renderSha256': render_blob['sha256'], 'datasetSha256': SHA_A, 'policy': POLICY_V1, 'datasetCounts': COUNTS, 'targets': [target]}
        spatial_child.evaluate({'parameters': params}, self._paths(files), self.out)
        evaluation = spatial_io.read_json(self.out / 'evaluation.json')
        self.assertEqual(evaluation['schema'], 'forensic-spatial-evaluation/v1')
        self.assertNotIn('geometryMetrics', evaluation)
        self.assertNotIn('coverageClass', evaluation['views'][0])
        self.assertFalse(any(str(path).endswith('gaussians.npz') for path in files.values()))
        with self.assertRaisesRegex(ValueError, 'Prediction identity differs from frozen evaluation'):
            v2_render, v2_path = self._render([view], 'b' * 64)
            files[v2_render['sha256']] = v2_path
            spatial_child.evaluate({'parameters': {**params, 'renderSha256': v2_render['sha256']}}, self._paths(files), self.out)

    def test_b_v2_evaluate_refuses_v1_render(self):
        source = np.zeros((32, 32, 3), np.uint8)
        camera = look_at((0.0, 0.0, 4.0))
        view, target, files = self._view_files('mix', source, source, camera, 'held-out', 'held-0')
        render_blob, render_path = self._render([view], 'b' * 64, schema='forensic-spatial-render/v1')
        files[render_blob['sha256']] = render_path
        params = {'renderSha256': render_blob['sha256'], 'datasetSha256': SHA_A, 'policy': POLICY_V2, 'datasetCounts': COUNTS, 'targets': [target], 'coverageSha256': SHA_A, 'trainingSha256': SHA_A}
        with self.assertRaisesRegex(ValueError, 'forensic-spatial-render/v2'):
            spatial_child.evaluate_v2({'parameters': params}, self._paths(files), self.out)

    def test_c_d_e_v2_opens_tensors_geometry_and_coverage_class(self):
        source = np.full((32, 32, 3), 80, np.uint8)
        evaluation, arrays, training, coverage, *_ = self._evaluate_v2(source=source, pred=source, klass='near-hull')
        self.assertEqual(evaluation['schema'], 'forensic-spatial-evaluation/v2')
        gm = evaluation['geometryMetrics']
        self.assertIn('floaterFraction', gm)
        self.assertIn('needleRayFraction', gm)
        self.assertIn('supportedFraction', gm)
        self.assertIn('depthRelGradMean', gm)
        self.assertIn('depthRelGradP80Ok', gm)
        self.assertIn('multiViewMeanFraction', gm)
        self.assertEqual(evaluation['views'][0]['coverageClass'], 'near-hull')
        means = arrays['positions']
        train_centers = np.array([f['camera']['center'] for f in training['frames']], np.float64)
        self.assertAlmostEqual(gm['floaterFraction'], floater_fraction(means, train_centers, coverage['focus'], coverage['sceneScale']))
        self.assertAlmostEqual(gm['needleRayFraction'], needle_ray_fraction(arrays['scales'], arrays['rotations'], np.array([viewing_direction(f['camera']) for f in training['frames']])))
        self.assertAlmostEqual(gm['multiViewMeanFraction'], multi_view_mean_fraction(means, [f['camera'] for f in training['frames']], [(32, 32)] * 3))

    def test_f_coverage_class_not_recomputed_from_partial_batch(self):
        source = inspect.getsource(spatial_child.evaluate_v2)
        self.assertNotIn('compute_coverage', source)
        self.assertNotIn('monotone_chain', source)
        self.assertNotIn('science.coverage_class', source)
        image = np.full((32, 32, 3), 40, np.uint8)
        evaluation, *_ = self._evaluate_v2(source=image, pred=image, klass='extra-arc')
        self.assertEqual(evaluation['views'][0]['coverageClass'], 'extra-arc')
        self.assertEqual(evaluation['geometryMetrics']['perView'][0]['photometricStatus'], 'abstain')

    def test_g_missing_coverage_grant_rejects(self):
        arrays, tensors = self._arrays()
        training, train_blob = self._training()
        state_blob = self._state(tensors)
        image = np.zeros((32, 32, 3), np.uint8)
        view, target, files = self._view_files('miss', image, image, look_at((0, 0, 4)), 'held-out', 'held-0')
        render_blob, render_path = self._render([view], state_blob['sha256'])
        files.update({render_blob['sha256']: render_path, tensors['sha256']: self.inputs / 'gaussians.npz', train_blob['sha256']: self.inputs / 'training.json', state_blob['sha256']: self.inputs / 'state.json'})
        params = {'renderSha256': render_blob['sha256'], 'datasetSha256': SHA_A, 'policy': POLICY_V2, 'datasetCounts': COUNTS, 'targets': [target], 'trainingSha256': train_blob['sha256']}
        with self.assertRaisesRegex(ValueError, 'coverage.json'):
            spatial_child.evaluate_v2({'parameters': params}, self._paths(files), self.out)

    def test_h_v1_parameters_reject_coverage_only_grant(self):
        body = {'policy': POLICY_V1, 'renderSha256': SHA_A, 'datasetSha256': SHA_A, 'targets': [{'frameId': '00000000-0000-4000-8000-00000000000a:0', 'targetSha256': SHA_A, 'masks': []}], 'datasetCounts': COUNTS}
        parameters('spatial-evaluate', body)
        with self.assertRaises(Refusal):
            parameters('spatial-evaluate', {**body, 'coverageSha256': SHA_A})
        v2 = {**body, 'policy': POLICY_V2, 'coverageSha256': SHA_A, 'trainingSha256': SHA_A}
        parameters('spatial-evaluate', v2)

    def test_i_j_geometry_matches_pr2_and_needle_uses_ray_alignment(self):
        image = np.full((32, 32, 3), 90, np.uint8)
        evaluation, arrays, training, coverage, *_ = self._evaluate_v2(source=image, pred=image, klass='in-hull', needle=True)
        dirs = np.array([viewing_direction(f['camera']) for f in training['frames']])
        expected = needle_ray_fraction(arrays['scales'], arrays['rotations'], dirs)
        self.assertGreater(expected, 0.0)
        self.assertAlmostEqual(evaluation['geometryMetrics']['needleRayFraction'], expected)
        aniso_only = float((arrays['scales'].max(1) / np.maximum(arrays['scales'].min(1), 1e-12) > 100).mean())
        self.assertGreater(aniso_only, expected)

    def test_k_extra_arc_abstain_preserves_metrics(self):
        source = np.full((32, 32, 3), 10, np.uint8)
        pred = np.full((32, 32, 3), 200, np.uint8)
        evaluation, *_ = self._evaluate_v2(source=source, pred=pred, klass='extra-arc')
        view = evaluation['views'][0]
        self.assertEqual(view['coverageClass'], 'extra-arc')
        self.assertEqual(view['metrics']['included']['status'], 'measured')
        self.assertIsNotNone(view['metrics']['included']['ssim'])
        self.assertEqual(evaluation['geometryMetrics']['perView'][0]['photometricStatus'], 'abstain')

    def test_l_near_hull_good_metrics_valid(self):
        image = np.full((32, 32, 3), 70, np.uint8)
        evaluation, *_ = self._evaluate_v2(source=image, pred=image, klass='near-hull')
        included = evaluation['views'][0]['metrics']['included']
        self.assertGreaterEqual(included['ssim'], 0.70)
        self.assertLessEqual(included['mae'], 0.08)
        self.assertEqual(evaluation['geometryMetrics']['perView'][0]['photometricStatus'], 'valid')

    def test_m_near_hull_moderate_metrics_conditional(self):
        source = np.full((32, 32, 3), 80, np.uint8)
        pred = source.copy()
        pred[8:24, 8:24] = 110
        evaluation, *_ = self._evaluate_v2(source=source, pred=pred, klass='near-hull')
        included = evaluation['views'][0]['metrics']['included']
        self.assertGreaterEqual(included['ssim'], 0.40)
        self.assertLess(included['ssim'], 0.70)
        self.assertEqual(evaluation['geometryMetrics']['perView'][0]['photometricStatus'], 'conditional')

    def test_n_near_hull_low_ssim_invalid(self):
        source = np.zeros((32, 32, 3), np.uint8)
        pred = np.full((32, 32, 3), 255, np.uint8)
        evaluation, *_ = self._evaluate_v2(source=source, pred=pred, klass='near-hull')
        self.assertLess(evaluation['views'][0]['metrics']['included']['ssim'], 0.40)
        self.assertEqual(evaluation['geometryMetrics']['perView'][0]['photometricStatus'], 'invalid')

    def _run_consistency(self, evaluations, policy=CONS_V2):
        scene_paths = {}
        hashes = []
        for i, evaluation in enumerate(evaluations):
            path = self.out / f'evaluation-{i}.json'
            spatial_io.write_json(path, evaluation)
            ref = blob(path, 'application/json')
            hashes.append(ref['sha256'])
            scene_paths[ref['sha256']] = path
            for view in evaluation['views']:
                loc = self.out / view['localization']['basename']
                scene_paths[view['localization']['sha256']] = loc
        params = {'evaluationSha256s': hashes, 'datasetSha256': SHA_A, 'policy': policy}
        dest = self.root / ('cons-v2' if policy is CONS_V2 else 'cons-v1')
        dest.mkdir(exist_ok=True)
        fn = spatial_child.consistency_v2 if policy is CONS_V2 else spatial_child.consistency
        fn({'parameters': params}, self._paths(scene_paths), dest)
        return dest, hashes

    def test_o_q_r_s_authenticity_ineligible_and_output_counts(self):
        image = np.full((32, 32, 3), 55, np.uint8)
        evaluation, *_ = self._evaluate_v2(source=image, pred=image, split='train', frame_id='train-0', klass='in-hull')
        dest, hashes = self._run_consistency([evaluation], CONS_V2)
        finding = spatial_io.read_json(dest / 'instrument-finding.json')
        self.assertEqual(finding['authenticity']['status'], 'ineligible')
        self.assertEqual(finding['forensicClaimEligibility']['status'], 'ineligible')
        self.assertEqual(finding['recipeId'], 'f5-bounded-3dgs/v2')
        self.assertTrue((dest / 'consistency.json').exists())
        self.assertTrue((dest / 'persistent-residuals.json').exists())
        self.assertEqual(len(hashes), 1)
        v1_eval = dict(evaluation)
        v1_eval['schema'] = 'forensic-spatial-evaluation/v1'
        v1_eval['scope'] = SCOPE
        v1_eval.pop('geometryMetrics', None)
        for view in v1_eval['views']:
            view.pop('coverageClass', None)
        dest_v1, _ = self._run_consistency([v1_eval], CONS_V1)
        self.assertTrue((dest_v1 / 'consistency.json').exists())
        self.assertTrue((dest_v1 / 'persistent-residuals.json').exists())
        self.assertFalse((dest_v1 / 'instrument-finding.json').exists())
        spec = importlib.util.spec_from_file_location('cpu_out_pr4', ROOT / 'adapters/spatial_cpu_output.py')
        adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(adapter)
        v1_names = adapter.output_types({'action': 'scene-consistency', 'parameters': {'policy': CONS_V1}}, {}, None)
        v2_names = adapter.output_types({'action': 'scene-consistency', 'parameters': {'policy': CONS_V2}}, {}, None)
        self.assertEqual(set(v1_names), {'consistency.json', 'persistent-residuals.json'})
        self.assertEqual(set(v2_names), {'consistency.json', 'persistent-residuals.json', 'instrument-finding.json'})
        import spatial_adapter
        adapter_source = inspect.getsource(spatial_adapter.analyze_spatial)
        self.assertIn("runner.directory/'instrument-finding.json'", adapter_source.replace(' ', ''))
        self.assertIn("'kind':'inference'", adapter_source.replace(' ', ''))
        self.assertIn("instrument['geometryValidity']['field']", adapter_source)
        self.assertNotIn('authenticity.status', adapter_source)
        self.assertNotRegex(adapter_source, r'\bREAL\b|\bFAKE\b|DEEPFAKE|percent authentic|probability of manipulation')

    def test_k_l_m_n_finding_photometry_and_authority(self):
        good = np.full((32, 32, 3), 60, np.uint8)
        extra, *_ = self._evaluate_v2(source=good, pred=good, klass='extra-arc', frame_id='held-extra')
        dest, _ = self._run_consistency([extra], CONS_V2)
        finding = spatial_io.read_json(dest / 'instrument-finding.json')
        self.assertEqual(finding['photometricValidity']['status'], 'abstain')
        self.assertEqual(finding['cameras']['authorityType'], 'F4_SOLVED')
        self.assertEqual(finding['authenticity']['status'], 'ineligible')
        self.tearDown(); self.setUp()
        gen, *_ = self._evaluate_v2(source=good, pred=good, klass='near-hull', scope=GENERATOR_SCOPE)
        dest, _ = self._run_consistency([gen], CONS_V2)
        finding = spatial_io.read_json(dest / 'instrument-finding.json')
        self.assertEqual(finding['cameras']['authorityType'], 'GENERATOR_GROUND_TRUTH')
        self.assertEqual(finding['photometricValidity']['status'], 'valid')

    def test_w_two_batch_train_aggregation(self):
        image = np.full((32, 32, 3), 64, np.uint8)
        first, *_ = self._evaluate_v2(source=image, pred=image, split='train', frame_id='train-0', klass='in-hull')
        self.out = self.root / 'out2'
        self.out.mkdir()
        self.inputs = self.root / 'inputs2'
        self.inputs.mkdir()
        second, *_ = self._evaluate_v2(source=image, pred=image, split='train', frame_id='train-1', klass='in-hull', extra_classes=[('train-0', 'train', 'in-hull'), ('train-1', 'train', 'in-hull'), ('train-2', 'train', 'in-hull')])
        dest, hashes = self._run_consistency([first, second], CONS_V2)
        self.assertEqual(len(set(hashes)), 2)
        finding = spatial_io.read_json(dest / 'instrument-finding.json')
        self.assertEqual(len(finding['evaluationSha256s']), 2)
        self.assertEqual(len(set(finding['evaluationSha256s'])), 2)

    def test_v_evaluate_output_names_unchanged(self):
        spec = importlib.util.spec_from_file_location('cpu_out_pr4b', ROOT / 'adapters/spatial_cpu_output.py')
        adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(adapter)
        image = np.zeros((32, 32, 3), np.uint8)
        view, target, files = self._view_files('names', image, image, look_at((0, 0, 4)), 'held-out', 'held-0')
        render_blob, render_path = self._render([view], 'b' * 64)
        files[render_blob['sha256']] = render_path
        names = adapter.output_types({'action': 'spatial-evaluate', 'parameters': {'renderSha256': render_blob['sha256'], 'policy': POLICY_V2}}, self._paths(files), spatial_io)
        self.assertEqual(set(names), {'evaluation.json', 'view-000-residual.png', 'view-000-mask.png', 'view-000-residual.npz', 'view-000-localization.json'})
        self.assertNotIn('instrument-finding.json', names)
        self.assertNotIn('coverage.json', names)

    def test_aa_ab_tensor_guards(self):
        training, train_blob = self._training()
        coverage, cov_blob, cov_path = self._coverage([('train-0', 'train', 'in-hull'), ('held-0', 'held-out', 'near-hull'), ('train-1', 'train', 'in-hull'), ('train-2', 'train', 'in-hull')])
        image = np.zeros((32, 32, 3), np.uint8)
        view, target, files = self._view_files('t', image, image, look_at((0, 0, 4)), 'held-out', 'held-0')
        bad = gaussians()
        bad['positions'][0, 0] = np.inf
        path = self.inputs / 'bad.npz'
        np.savez_compressed(path, **bad)
        tensors = blob(path, 'application/x-npz')
        state_blob = self._state(tensors)
        render_blob, render_path = self._render([view], state_blob['sha256'])
        files.update({render_blob['sha256']: render_path, tensors['sha256']: path, train_blob['sha256']: self.inputs / 'training.json', cov_blob['sha256']: cov_path, state_blob['sha256']: self.inputs / 'state.json'})
        params = {'renderSha256': render_blob['sha256'], 'datasetSha256': SHA_A, 'policy': POLICY_V2, 'datasetCounts': COUNTS, 'targets': [target], 'coverageSha256': cov_blob['sha256'], 'trainingSha256': train_blob['sha256']}
        with self.assertRaisesRegex(ValueError, 'non-finite|Unsupported non-finite'):
            spatial_child.evaluate_v2({'parameters': params}, self._paths(files), self.out)
        missing = gaussians()
        miss_path = self.inputs / 'miss.npz'
        np.savez_compressed(miss_path, positions=missing['positions'], scales=missing['scales'], rotations=missing['rotations'], opacities=missing['opacities'])
        miss_blob = blob(miss_path, 'application/x-npz')
        state = {'schema': 'forensic-gaussian-state/v2', 'count': 16, 'tensors': miss_blob}
        state_path = self.inputs / 'state-miss.json'
        spatial_io.write_json(state_path, state)
        state_ref = blob(state_path, 'application/json')
        render_blob, render_path = self._render([view], state_ref['sha256'])
        files.update({render_blob['sha256']: render_path, miss_blob['sha256']: miss_path, state_ref['sha256']: state_path})
        params['renderSha256'] = render_blob['sha256']
        with self.assertRaisesRegex(ValueError, 'missing'):
            spatial_child.evaluate_v2({'parameters': params}, self._paths(files), self.out)

    def test_ac_ad_frozen_sources_and_v1_bodies(self):
        spec = importlib.util.spec_from_file_location('cpu_out_pr4c', ROOT / 'adapters/spatial_cpu_output.py')
        adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(adapter)
        child_hash = hashlib.sha256((ROOT / 'spatial_child.py').read_bytes()).hexdigest()
        self.assertEqual(adapter.FROZEN_SOURCES['spatial_io.py'], '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2')
        self.assertEqual(adapter.FROZEN_SOURCES['spatial_dataset.py'], '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a')
        self.assertEqual(adapter.FROZEN_SOURCES['spatial_math.py'], '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c')
        self.assertEqual(inspect.getsource(spatial_child.evaluate).count('forensic-spatial-evaluation/v1'), 1)
        self.assertIn('_write_instrument_finding_v2', inspect.getsource(spatial_child.consistency_v2))
        self.assertIn('instrument-finding.json', inspect.getsource(spatial_child._write_instrument_finding_v2))
        self.assertNotIn('instrument-finding.json', inspect.getsource(spatial_child.consistency))
        self.assertNotEqual(adapter.FROZEN_SOURCES['spatial_child.py'], 'be9f7df40333ae286d232509fbfd7192ec541236ea578fa165eb5b97d190aca3')
        self.assertEqual(adapter.FROZEN_SOURCES['spatial_child.py'], child_hash)

    def test_u_gpu_train_output_count_stays_27(self):
        sys.path.insert(0, str(ROOT))
        import spatial_train_v2 as v2
        self.assertEqual(len(v2.train_output_names(7000, 2000)), 27)
        self.assertNotIn('coverage.json', v2.train_output_names(7000, 2000))
        self.assertNotIn('instrument-finding.json', v2.train_output_names(7000, 2000))


if __name__ == '__main__':
    unittest.main()
