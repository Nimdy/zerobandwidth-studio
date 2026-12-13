"""CPU-only D1 evidence/contract tests; no GPU, runtime or archived evidence writes."""
import copy
import hashlib
import io
import pathlib
import sys
import types
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_d1_oracle as d


class ArrayTorch:
    is_tensor = staticmethod(lambda value: False)


class Tests(unittest.TestCase):
    def archive(self):
        return d.TensorArchive(ArrayTorch())

    def test_scalar_shape_exact_bytes_and_lossless_deduplication(self):
        archive = self.archive()
        x = np.asarray(-0., np.float32)
        first = archive.capture(x)
        repeated = archive.capture(x.copy())
        self.assertEqual(first, repeated)
        self.assertEqual(first['shape'], [])
        self.assertEqual(len(archive.arrays), 1)
        positive = archive.capture(np.asarray(0., np.float32))
        self.assertNotEqual(first['sha256'], positive['sha256'])
        with np.load(io.BytesIO(archive.bytes()), allow_pickle=False) as saved:
            self.assertEqual(saved[first['tensor']].shape, ())
            self.assertEqual(saved[first['tensor']].tobytes(), x.tobytes())

    def test_retains_undefined_storage_without_json_nonfinite_values(self):
        archive = self.archive()
        record = archive.capture(np.asarray([1., np.nan], np.float32))
        self.assertFalse(record['finite'])
        self.assertEqual(record['nonfiniteCount'], 1)
        self.assertFalse(archive.finite(record))
        d.encoded(record)
        self.assertTrue(np.isnan(archive.arrays[record['tensor']][1]))

    def test_archive_bound_refuses_before_retaining_extra_content(self):
        archive = self.archive()
        with patch.object(d, 'RAW_MAX', 4):
            archive.capture(np.ones(1, np.float32))
            with self.assertRaisesRegex(ValueError, 'no truncation'):
                archive.capture(np.zeros(2, np.float32))
        self.assertEqual(len(archive.arrays), 1)

    def test_normative_optimizer_gradients_are_binary_exact_and_shared(self):
        initial = {name: np.zeros((4096, 3 if name != 'opacityLogits' else 1), np.float32)
                   for name in d.GROUPS}
        a, b = d.normative_gradients(initial), d.normative_gradients(initial)
        for name in d.GROUPS:
            self.assertEqual(a[name].dtype, np.float32)
            self.assertEqual(a[name].tobytes(), b[name].tobytes())
            self.assertTrue(np.any(a[name] == 0))
            self.assertTrue(np.any(a[name] < 0))
            self.assertTrue(np.any(a[name] > 0))
            self.assertTrue(np.equal(a[name] * 1048576, np.rint(a[name] * 1048576)).all())

    def test_native_observer_restores_original_after_operation_exception(self):
        original = lambda name: lambda *a: (_ for _ in ()).throw(RuntimeError('native failure'))
        wrapper = types.SimpleNamespace(_make_lazy_cuda_func=original)
        torch = types.SimpleNamespace(is_tensor=lambda x: False, cuda=types.SimpleNamespace(synchronize=lambda: None))
        with self.assertRaisesRegex(RuntimeError, 'native failure'):
            with d.NativeObserver(torch, wrapper, d.TensorArchive(torch)):
                wrapper._make_lazy_cuda_func(d.NATIVE[0])(1, None)
        self.assertIs(wrapper._make_lazy_cuda_func, original)

    def test_native_mutation_guard_is_causal(self):
        torch = types.SimpleNamespace(is_tensor=lambda x: False, cuda=types.SimpleNamespace(synchronize=lambda: None))
        def operation(arg):
            arg[0] += 1
            return [0.]
        wrapper = types.SimpleNamespace(_make_lazy_cuda_func=lambda name: operation)
        with self.assertRaisesRegex(ValueError, 'mutated its inputs'):
            with d.NativeObserver(torch, wrapper, d.TensorArchive(torch)):
                wrapper._make_lazy_cuda_func(d.NATIVE[0])([0],)
        original_require = d.require
        def removed(value, message):
            if message != 'native backward mutated its inputs':
                original_require(value, message)
        with patch.object(d, 'require', removed):
            with d.NativeObserver(torch, wrapper, d.TensorArchive(torch)):
                wrapper._make_lazy_cuda_func(d.NATIVE[0])([0],)

    def test_warp_order_reconstruction_accepts_real_float32_order_effect(self):
        archive = self.archive()
        contributions = [1e8, 1., -1e8, 0., 0., 0., 0., 0.]
        isolated = []
        for value in contributions:
            output = [archive.capture(np.asarray([value], np.float32))]
            isolated.append({'repetitions': [{'outputs': output} for _ in range(10)],
                             'comparisonsToFirst': [[{'exact': True}] for _ in range(10)]})
        combined = {'repetitions': [{'outputs': [archive.capture(np.asarray([i % 2], np.float32))]}
                                    for i in range(10)]}
        result = d.permutation_evidence(archive, isolated, combined)
        self.assertEqual(result['ordersEnumerated'], 40320)
        self.assertTrue(result['allSelectedObservedValuesReproduced'])
        self.assertEqual(result['components'][0]['permutationMin'], 0.)
        self.assertEqual(result['components'][0]['permutationMax'], 1.)
        # A value outside every order's result must not acquire a mechanism claim.
        combined['repetitions'][1]['outputs'] = [archive.capture(np.asarray([2.], np.float32))]
        result = d.permutation_evidence(archive, isolated, combined)
        self.assertFalse(result['allSelectedObservedValuesReproduced'])

    def test_request_refuses_extra_axis_and_boolean_repetition(self):
        request = {'action': 'spatial-d1-oracle', 'gpuBudgetBytes': 8589934592,
                   'parameters': {'version': d.VERSION, 'initialSha256': 'a'*64,
                                  'trainingSha256': 'b'*64, 'historySha256': 'c'*64,
                                  'firstFrameId': 'f:1', 'repetitions': 10, 'seed': 7,
                                  'controls': d.CONTROLS}}
        d.validate_request(request)
        altered = copy.deepcopy(request)
        altered['parameters']['learningRate'] = .01
        with self.assertRaisesRegex(ValueError, 'fields differ'):
            d.validate_request(altered)
        altered = copy.deepcopy(request)
        altered['parameters']['repetitions'] = True
        with self.assertRaisesRegex(ValueError, 'design differs'):
            d.validate_request(altered)

    def output_fixture(self):
        archive = self.archive()
        value = archive.capture(np.asarray([.1], np.float32))
        radii = archive.capture(np.asarray([[[1, 1], [0, 0]]], np.int32))
        raw_means = archive.capture(np.asarray([[[1., 2.], [np.nan, np.nan]]], np.float32))
        valid = archive.capture(np.asarray([[True, False]]))
        selected = archive.capture(np.asarray([[1., 2.]], np.float32))
        raw = {'radii': radii, 'means2d': raw_means}
        defined = {'radii': radii, 'means2d': selected, 'projectionValid': valid}
        groups = {k: value for k in d.GROUPS}
        call = {'inputs': [raw_means], 'outputs': [value], 'inputsUnchanged': True}
        native = {'inputs': [raw_means], 'repetitions': [
            {'repetition': i, 'inputDigestBefore': d.digest([raw_means]),
             'inputDigestAfter': d.digest([raw_means]), 'outputs': [value]} for i in range(10)]}
        first = {'before': {'adam': {}, 'parameters': groups},
                 'forward': {'metadataDefined': defined}, 'rawProjectionMetadata': raw,
                 'gradients': groups, 'afterAdamBeforeConstraints': groups,
                 'afterConstraints': groups, 'rngBefore': value, 'rngAfter': value,
                 'nativeBackward': [dict(call, op=name) for name in d.NATIVE]}
        request = {'action': 'spatial-d1-oracle', 'gpuBudgetBytes': 8589934592,
                   'parameters': {'version': d.VERSION, 'initialSha256': 'a'*64,
                                  'trainingSha256': 'b'*64, 'historySha256': 'c'*64,
                                  'firstFrameId': 'f:1', 'repetitions': 10, 'seed': 7,
                                  'controls': d.CONTROLS}}
        report = {'schema': d.VERSION, 'request': request,
                  'requestCanonicalSha256': d.digest(request), 'success': True,
                  'scientificQualification': False, 'trainingPerformed': False, 'repetitions': 10,
                  'inputs': request['parameters'], 'firstFrame': {'frameId': 'f:1'},
                  'measurements': {'firstStep': [dict(copy.deepcopy(first), repetition=i) for i in range(10)],
                                   'fixedGradientAdam': [{'repetition': i, 'before': {'adam': {}}, 'after': groups} for i in range(10)],
                                   'fixedNativeBackward': {name: copy.deepcopy(native) for name in d.NATIVE},
                                   'normativeProjectionBackward': copy.deepcopy(native),
                                   'fixedGradientTensors': groups,
                                   'warpSupportControls': {'tileSize': 16,
                                                          'singleWarpRepetitions': [copy.deepcopy(native) for _ in range(8)],
                                                          'multipleWarpRepetitions': copy.deepcopy(native)}}}
        return request, report, archive.arrays

    def test_output_guard_keeps_raw_nan_but_requires_defined_projection_and_all_trials(self):
        request, report, arrays = self.output_fixture()
        self.assertTrue(d.validate_outputs(request, report, arrays)['definedScientificValuesFinite'])
        altered = copy.deepcopy(report)
        altered['measurements']['firstStep'].pop()
        with self.assertRaisesRegex(ValueError, 'ten reset repetitions'):
            d.validate_outputs(request, altered, arrays)
        altered = copy.deepcopy(report)
        altered['measurements']['firstStep'][0]['forward']['metadataDefined']['means2d'] = altered['measurements']['firstStep'][0]['rawProjectionMetadata']['means2d']
        with self.assertRaisesRegex(ValueError, 'nonfinite defined scientific'):
            d.validate_outputs(request, altered, arrays)

    def test_output_guard_rehashes_members_and_requires_every_gradient_family(self):
        request, report, arrays = self.output_fixture()
        altered = copy.deepcopy(report)
        del altered['measurements']['firstStep'][0]['gradients']['positions']
        with self.assertRaisesRegex(ValueError, 'gradient family missing'):
            d.validate_outputs(request, altered, arrays)
        arrays = {k: v.copy() for k, v in arrays.items()}
        arrays[report['measurements']['firstStep'][0]['gradients']['positions']['tensor']][0] += .1
        with self.assertRaisesRegex(ValueError, 'descriptor differs'):
            d.validate_outputs(request, report, arrays)


if __name__ == '__main__':
    unittest.main()
