"""PR2 coverage hull, geometry metrics, generator freeze, and CPU coverage writer."""
import copy
import hashlib
import json
import math
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from spatial_dataset import COORDINATES, GENERATOR_SCOPE, freeze_dataset, freeze_generator_dataset, digest
from spatial_math import (
    camera_matrices, compute_coverage, coverage_class, depth_rel_grad_mean, depth_rel_grad_p80_ok,
    floater_fraction, hull_distance, monotone_chain, multi_view_mean_fraction, needle_ray_fraction,
    pairwise_baseline, supported_fraction, viewing_direction,
)
from test_spatial_science import fixture as geometry_fixture
import spatial_child
import spatial_io


def look_at(center, target=(0.0, 0.0, 0.0)):
    center = np.asarray(center, np.float64); z = np.asarray(target, np.float64) - center
    z = z / np.linalg.norm(z)
    x = np.cross(np.array([0.0, 1.0, 0.0]), z)
    if np.linalg.norm(x) < 1e-8: x = np.cross(np.array([1.0, 0.0, 0.0]), z)
    x = x / np.linalg.norm(x); y = np.cross(z, x)
    rotation = np.stack([x, y, z]); translation = -rotation @ center
    return {'model': 'PINHOLE', 'params': [430.0, 430.0, 256.0, 192.0], 'worldToCameraR': rotation.tolist(),
            'worldToCameraT': translation.tolist(), 'center': center.tolist()}


def along_x(i, z=0.0):
    return {'model': 'PINHOLE', 'params': [430.0, 430.0, 256.0, 192.0], 'worldToCameraR': [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            'worldToCameraT': [-float(i), 0.0, -float(z)], 'center': [float(i), 0.0, float(z)]}


def sha(value):
    return hashlib.sha256(str(value).encode()).hexdigest()


def identity(i, width=512, height=384):
    receipt = f'00000000-0000-4000-8000-{i + 400:012d}'
    return {
        'id': f'{receipt}:0', 'sourceEvidenceId': f'00000000-0000-4000-8000-{i + 100:012d}', 'receiptId': receipt,
        'streamIndex': 0, 'decodedOrdinal': 0, 'pts': str(i), 'timeBaseNumerator': '1', 'timeBaseDenominator': '25',
        'nativeSha256': sha(f'native-{i}'), 'displaySha256': sha(f'display-{i}'),
        'nativeArtifactId': f'00000000-0000-4000-8000-{i + 200:012d}', 'displayArtifactId': f'00000000-0000-4000-8000-{i + 300:012d}',
        'width': width, 'height': height, 'bitDepth': 8, 'nativePixelFormat': 'rgb24', 'decoderBuild': sha('decoder'),
        'conversionPath': [], 'displayConversion': [], 'statistics': {}, 'inputOrder': i,
    }


def split_for(ordinals):
    def ids(values):
        return [identity(i)['id'] for i in values]
    return {'trainFrameIds': ids(ordinals[0]), 'validationFrameIds': ids(ordinals[1]), 'heldOutFrameIds': ids(ordinals[2])}


def generator_dataset(cameras, ordinals, schema='forensic-spatial-generator-dataset/v1', admission_id='00000000-0000-4000-8000-000000000001'):
    groups = {'train': set(ordinals[0]), 'validation': set(ordinals[1]), 'held-out': set(ordinals[2])}
    policy = {'version': 'spatial-dataset-policy/v1', 'seed': 7, 'masks': [], **split_for(ordinals)}
    frames = []
    for i, camera in enumerate(cameras):
        group = next(name for name, ids in groups.items() if i in ids)
        source = identity(i)
        frames.append({'frameId': source['id'], 'sourceIdentity': source, 'camera': camera, 'split': group, 'masks': []})
    return {
        'schema': schema, 'id': '00000000-0000-4000-8000-000000000003', 'caseId': '00000000-0000-4000-8000-000000000002',
        'createdAt': '2026-10-02T20:00:00.000Z', 'cameraAuthority': {'type': 'GENERATOR_GROUND_TRUTH', 'admissionId': admission_id, 'admissionSha256': 'a' * 64},
        'coordinateSystem': COORDINATES, 'scope': GENERATOR_SCOPE, 'policy': policy, 'frames': frames, 'excluded': [],
        'status': 'F5_ADMITTED', 'trainingAuthorized': False, 'limitations': ['test'],
    }, policy, {'id': admission_id, 'schema': 'forensic-generator-camera-admission/v1' if 'q2' not in schema else 'forensic-q2-generator-camera-admission/v1'}


class SpatialCoverage(unittest.TestCase):
    def test_e_insufficient_parallax_synthetic_case(self):
        cameras = [along_x(i, 0.001 if i == 3 else 0.0) for i in range(12)]
        frames = [{'frameId': identity(i)['id'], 'split': 'train' if i < 7 else 'held-out' if i > 7 else 'validation', 'camera': cameras[i]} for i in range(12)]
        coverage = compute_coverage(frames)
        self.assertTrue(all(row['coverageClass'] == 'insufficient' for row in coverage['perFrame']))
        self.assertGreater(coverage['baseline'], 1e-8)
        self.assertGreaterEqual(len(coverage['trainHull']), 3)
        with self.assertRaisesRegex(ValueError, 'UNKNOWN'):
            compute_coverage([{'frameId': identity(i)['id'], 'split': 'train' if i < 7 else 'held-out' if i > 7 else 'validation',
                               'camera': along_x(0.0)} for i in range(12)])

    def test_f_angular_promotion_synthetic_case(self):
        train_centers = [(2.0 * math.cos(t), 0.0, 2.0 * math.sin(t)) for t in (0.0, 0.7, 1.4, 2.1, 2.8, 3.5, 4.2)]
        cameras = [look_at(c) for c in train_centers]
        cameras.append(look_at((2.0 * math.cos(4.9), 0.0, 2.0 * math.sin(4.9))))
        cameras.append(look_at((2.0 * math.cos(0.35), 0.0, 2.0 * math.sin(0.35))))
        mean = np.mean(train_centers, axis=0)
        cameras.append(look_at(mean, target=mean + np.array([0.0, 1.0, 0.0])))
        cameras.append(look_at((2.0 * math.cos(1.05), 0.0, 2.0 * math.sin(1.05))))
        cameras.append(look_at((2.0 * math.cos(2.45), 0.0, 2.0 * math.sin(2.45))))
        frames = [{'frameId': identity(i)['id'], 'split': 'train' if i < 7 else 'held-out' if i != 7 else 'validation', 'camera': cameras[i]} for i in range(12)]
        coverage = compute_coverage(frames)
        query = next(row for row in coverage['perFrame'] if row['frameId'] == identity(9)['id'])
        self.assertGreater(query['minAngleDegToTrain'], 25)
        self.assertEqual(query['coverageClass'], 'extra-arc')
        self.assertTrue(all(row['coverageClass'] == 'in-hull' for row in coverage['perFrame'] if row['split'] == 'train'))

    def test_h_q2_freeze_uses_eight_one_three_split(self):
        cameras = [look_at((2.0 * math.cos(i * 0.4), 0.3 if i % 2 else 0.0, 2.0 * math.sin(i * 0.4))) for i in range(12)]
        ordinals = ([0, 1, 3, 4, 8, 9, 10, 11], [6], [2, 5, 7])
        dataset_in, policy, admission = generator_dataset(cameras, ordinals, schema='forensic-spatial-q2-generator-dataset/v1')
        dataset, training, coverage = freeze_generator_dataset(admission, dataset_in, policy)
        self.assertEqual(len(policy['trainFrameIds']), 8); self.assertEqual(len(policy['validationFrameIds']), 1); self.assertEqual(len(policy['heldOutFrameIds']), 3)
        self.assertEqual([row['split'] for row in dataset['frames']], ['train', 'train', 'held-out', 'train', 'train', 'held-out', 'validation', 'held-out', 'train', 'train', 'train', 'train'])
        self.assertEqual(len(training['frames']), 8)
        self.assertEqual(training['initialization'], 'train-camera-frustum-v1')
        self.assertEqual(coverage['schema'], 'forensic-spatial-coverage/v2')
        self.assertNotIn('historicalComparison', dataset)

    def test_l_v1_freeze_dataset_remains_two_tuple(self):
        geometry, policy = geometry_fixture()
        result = freeze_dataset(geometry, 'a' * 64, '00000000-0000-4000-8000-000000000099', policy)
        self.assertEqual(len(result), 2)
        dataset, training = result
        self.assertEqual(dataset['scope'], 'fixed-F4-camera-conditional-appearance-holdout')
        self.assertEqual(training['initialization'], 'train-camera-frustum-v1')
        self.assertNotIn('coverage.json', dataset)

    def test_o_mixed_v1_v2_generator_freeze_rejects(self):
        cameras = [look_at((2.0 * math.cos(i * 0.5), 0.0, 2.0 * math.sin(i * 0.5))) for i in range(12)]
        dataset_in, policy, admission = generator_dataset(cameras, ([0, 1, 3, 4, 6, 7, 9], [10], [2, 5, 8, 11]))
        q2_admission = {'id': admission['id'], 'schema': 'forensic-q2-generator-camera-admission/v1'}
        with self.assertRaisesRegex(ValueError, 'schema'): freeze_generator_dataset(q2_admission, dataset_in, policy)
        with self.assertRaisesRegex(ValueError, 'schema|Unsupported'): freeze_generator_dataset(admission, {**dataset_in, 'schema': 'forensic-geometry/v1'}, policy)
        geometry, f4_policy = geometry_fixture()
        with self.assertRaises(ValueError): freeze_dataset(geometry, 'a' * 64, 'receipt', {**f4_policy, 'version': 'spatial-dataset-policy/v2'})

    def test_geometry_metric_functions_on_synthetic_arrays(self):
        centers = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
        focus = np.array([0.3, 0.0, 0.3]); scale = 1.0
        inside = np.array([[0.3, 0.0, 0.3], [0.5, 0.0, 0.2]])
        outside = np.array([[5.0, 0.0, 5.0], [0.3, 0.0, 0.3]])
        self.assertEqual(floater_fraction(inside, centers, focus, scale), 0.0)
        self.assertEqual(floater_fraction(outside, centers, focus, scale), 0.5)
        included = np.ones((4, 4), bool); alpha = np.ones((4, 4)); depth = np.full((4, 4), 2.0)
        alpha[0, 0] = 0.1; depth[1, 1] = 0.0
        self.assertAlmostEqual(supported_fraction(alpha, depth, included), 14 / 16)
        self.assertEqual(supported_fraction(alpha, depth, np.zeros((4, 4), bool)), 0.0)
        ramp = np.tile(np.arange(1, 6, dtype=np.float64), (5, 1))
        support = np.ones((5, 5), bool)
        self.assertGreater(depth_rel_grad_mean(ramp, support), 0.0)
        self.assertLess(depth_rel_grad_p80_ok(ramp, support), 0.8)
        flat = np.full((5, 5), 4.0)
        self.assertEqual(depth_rel_grad_mean(flat, support), 0.0)
        self.assertEqual(depth_rel_grad_p80_ok(flat, support), 1.0)
        cameras = [look_at(c, target=(0.0, 0.0, 0.0)) for c in ((2.0, 0.0, 0.0), (-2.0, 0.0, 0.0), (0.0, 0.0, 2.0))]
        means = np.array([[0.0, 0.0, 0.0], [8.0, 8.0, 8.0]])
        self.assertGreaterEqual(multi_view_mean_fraction(means, cameras, [(512, 384)] * 3), 0.5)
        identity_quat = np.tile(np.array([1.0, 0.0, 0.0, 0.0]), (4, 1))
        pancake = np.array([[1.0, 1.0, 0.001], [1.0, 1.0, 0.001], [1.0, 1.0, 0.001], [1.0, 1.0, 0.001]])
        needle = np.array([[0.001, 0.001, 1.2], [0.001, 0.001, 1.2], [0.001, 0.001, 1.2], [0.001, 0.001, 1.2]])
        train_dir = np.array([[0.0, 0.0, 1.0]])
        self.assertEqual(needle_ray_fraction(pancake, identity_quat, train_dir), 0.0)
        self.assertEqual(needle_ray_fraction(needle, identity_quat, train_dir), 1.0)
        sideways = np.array([[1.2, 0.001, 0.001], [1.2, 0.001, 0.001], [1.2, 0.001, 0.001], [1.2, 0.001, 0.001]])
        self.assertEqual(needle_ray_fraction(sideways, identity_quat, train_dir), 0.0)

    def test_child_writes_coverage_for_f4_and_generator(self):
        geometry, policy = geometry_fixture()
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            source = root / 'geometry.json'; spatial_io.write_json(source, geometry)
            sha256 = hashlib.sha256(source.read_bytes()).hexdigest()
            request = {'action': 'spatial-dataset', 'parameters': {'geometrySha256': sha256, 'geometryReceiptId': '00000000-0000-4000-8000-000000000099', 'policy': policy}}
            req = root / 'request.json'; spatial_io.write_json(req, request)
            out = root / 'out'; out.mkdir(); (out / 'dataset.json').write_bytes(b''); (out / 'training.json').write_bytes(b''); (out / 'coverage.json').write_bytes(b'')
            previous = sys.argv
            try:
                sys.argv = ['spatial_child.py', str(req), str(out), sha256, str(source)]
                spatial_child.main()
            finally:
                sys.argv = previous
            coverage = spatial_io.read_json(out / 'coverage.json')
            self.assertEqual(coverage['schema'], 'forensic-spatial-coverage/v2')
            self.assertEqual(len(coverage['perFrame']), 6)
            for key in ('sceneScale', 'baseline', 'focus', 'pcaSingularValues', 'trainHull', 'elevationDiversity', 'perFrame', 'limitations'):
                self.assertIn(key, coverage)
        cameras = [look_at((2.0 * math.cos(i * 0.5), 0.0, 2.0 * math.sin(i * 0.5))) for i in range(12)]
        dataset_in, gen_policy, admission = generator_dataset(cameras, ([0, 1, 3, 4, 6, 7, 9], [10], [2, 5, 8, 11]))
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            source = root / 'generator.json'; spatial_io.write_json(source, dataset_in)
            sha256 = hashlib.sha256(source.read_bytes()).hexdigest()
            request = {'action': 'spatial-dataset', 'parameters': {'datasetSha256': sha256, 'admissionId': admission['id'], 'policy': gen_policy}}
            req = root / 'request.json'; spatial_io.write_json(req, request)
            out = root / 'gout'; out.mkdir(); (out / 'dataset.json').write_bytes(b''); (out / 'training.json').write_bytes(b''); (out / 'coverage.json').write_bytes(b'')
            previous = sys.argv
            try:
                sys.argv = ['spatial_child.py', str(req), str(out), sha256, str(source)]
                spatial_child.main()
            finally:
                sys.argv = previous
            dataset = spatial_io.read_json(out / 'dataset.json')
            training = spatial_io.read_json(out / 'training.json')
            coverage = spatial_io.read_json(out / 'coverage.json')
            self.assertEqual(dataset['scope'], GENERATOR_SCOPE)
            self.assertEqual(training['initialization'], 'train-camera-frustum-v1')
            self.assertEqual(coverage['schema'], 'forensic-spatial-coverage/v2')
            self.assertEqual(dataset['sourceGeometrySha256'], sha256)
            self.assertEqual(dataset['sourceGeometryReceiptId'], admission['id'])
        mixed = {'action': 'spatial-dataset', 'parameters': {'geometrySha256': 'a' * 64, 'datasetSha256': 'b' * 64, 'admissionId': admission['id'], 'policy': gen_policy}}
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            req = root / 'request.json'; spatial_io.write_json(req, mixed)
            previous = sys.argv
            try:
                sys.argv = ['spatial_child.py', str(req), str(root), 'a' * 64, str(req)]
                with self.assertRaisesRegex(ValueError, 'mixed'):
                    spatial_child.main()
            finally:
                sys.argv = previous


class SpatialCoverageWriter(unittest.TestCase):
    def test_j_missing_coverage_json_fails_finish(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('cpu_output_adapter_pr2', ROOT / 'adapters/spatial_cpu_output.py')
        adapter = importlib.util.module_from_spec(spec); spec.loader.exec_module(adapter)
        names = adapter.output_types({'action': 'spatial-dataset'}, {}, None)
        self.assertEqual(set(names), {'dataset.json', 'training.json', 'coverage.json'})
        with tempfile.TemporaryDirectory() as temporary:
            out = pathlib.Path(temporary) / 'outputs'; out.mkdir(mode=0o700)
            for name in names:
                fd = os.open(out / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600); os.close(fd)
            writer = adapter.OutputWriter(out, names)
            writer.serialize(out / 'dataset.json', 'application/json', lambda buf: buf.write(b'{}'))
            writer.serialize(out / 'training.json', 'application/json', lambda buf: buf.write(b'{}'))
            with self.assertRaisesRegex(ValueError, 'every declared'): writer.finish()

    def test_k_frozen_sources_mismatch_rejects_and_pins_match_files(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('cpu_output_adapter_pr2b', ROOT / 'adapters/spatial_cpu_output.py')
        adapter = importlib.util.module_from_spec(spec); spec.loader.exec_module(adapter)
        for name, expected in adapter.FROZEN_SOURCES.items():
            actual = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
            self.assertEqual(actual, expected, name)
        from unittest.mock import patch
        with patch.dict(adapter.FROZEN_SOURCES, {'spatial_math.py': '0' * 64}):
            with self.assertRaisesRegex(ValueError, 'Frozen spatial CPU source changed'):
                adapter.load_child()


if __name__ == '__main__':
    unittest.main()
