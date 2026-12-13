"""Actual wrapper/validator with CPU-only tensor facades; no Torch or native API.

The frozen reference callable is a counted facade here. Its numerical science
is qualified separately; these tests exercise observation, identity and cleanup.
"""
import copy
import importlib.metadata
import math
import pathlib
import sys
import types
import unittest
from contextlib import ExitStack
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_gsplat_probe as probe
import spatial_gpu_runtime as gpu
from protocol import Refusal


ENTROPY = {'schema': 'forensic-runtime-entropy/v1',
           'policySource': 'spatial_gpu_runtime.entropy_dependency/v1',
           'getrandom': 'existing-allowed',
           'device': {'path': '/dev/urandom', 'type': 'character', 'major': 1,
                      'minor': 9, 'access': 'read-only', 'landlockAccess': 'READ_FILE'}}


class Tensor:
    def __init__(self, values, shape, device='cuda:0', trace=None):
        self.values, self.shape, self.device = list(values), tuple(shape), device
        self.trace = [] if trace is None else trace
        if math.prod(self.shape) != len(self.values):
            raise AssertionError('Invalid modeled tensor dimensions')

    def detach(self):
        return self

    def cpu(self):
        if not self.trace or self.trace[-1] != 'synchronize':
            raise AssertionError('Observation copied before synchronization')
        return Tensor(self.values, self.shape, 'cpu', self.trace)

    def clone(self):
        return Tensor(self.values, self.shape, self.device, self.trace)

    def min(self):
        return min(self.values)

    def max(self):
        return max(self.values)

    def sum(self):
        return sum(self.values)

    def all(self):
        return all(self.values)

    def __gt__(self, value):
        return Tensor([x > value for x in self.values], self.shape, self.device, self.trace)

    def __sub__(self, other):
        if self.shape != other.shape:
            raise AssertionError('Unmodeled tensor broadcasting')
        return Tensor([a-b for a, b in zip(self.values, other.values)], self.shape, self.device, self.trace)

    def abs(self):
        return Tensor([abs(x) for x in self.values], self.shape, self.device, self.trace)

    def reshape(self, first, second):
        if first != -1 or len(self.values) % second:
            raise AssertionError('Unexpected reshape')
        return Tensor(self.values, (len(self.values)//second, second), self.device, self.trace)

    def __getitem__(self, index):
        if len(self.shape) != 2:
            raise AssertionError('Unexpected tensor indexing')
        width = self.shape[1]
        return Tensor(self.values[index*width:(index+1)*width], (width,), self.device, self.trace)

    def tolist(self):
        return list(self.values)


class RestoreFailureModule(types.ModuleType):
    def __setattr__(self, name, value):
        fault = self.__dict__.get('_restore_failure')
        if fault and name == fault[0] and value is fault[1]:
            raise RuntimeError('modeled hook restoration failure')
        super().__setattr__(name, value)


class Harness:
    def __init__(self):
        self.trace, self.calls, self.returned, self.references = [], [], [], []
        self.helper_calls = 0
        self.mode = None
        self.fail_reference = None
        self.raise_reference = None
        self.camera_count = 2
        self.capsule = {
            'probePurpose': probe.PURPOSE, 'torchVersion': '2.11.0+cu130', 'cudaVersion': '13.0',
            'prebuiltExtension': {'sha256': 'a'*64},
            'referenceProbe': {'path': '/pinned/reference.py', 'sha256': 'b'*64, 'byteLength': 4096},
            'runtimeEntropy': copy.deepcopy(ENTROPY),
            'gsplatIdentity': {'schema': 'forensic-gsplat-identity/v1', 'version': '1.6.0',
                'sourceCommit': '512d366b67073d77ca099ede742683c165dfc23b', 'wheelSha256': 'c'*64,
                'installedManifestSha256': 'd'*64, 'prebuiltExtensionSha256': 'a'*64}}
        self.controls = {'opaque': object()}
        self.reference = types.ModuleType('fixture_reference')
        self.reference.run_probe = self.frozen_reference
        self.original_reference = self.reference.run_probe
        self.helper = types.ModuleType('spatial_gpu_probe')
        self.helper.load_pinned = self.load_reference
        self.helper.run = self.run_helper
        self.gsplat = types.ModuleType('gsplat')
        self.gsplat.rasterization = self.rasterization
        self.original_rasterization = self.gsplat.rasterization
        self.original_loader = self.helper.load_pinned
        self.torch = types.ModuleType('torch')
        self.torch.__version__ = '2.11.0+cu130'
        self.torch.version = types.SimpleNamespace(cuda='13.0')
        self.torch.cuda = types.SimpleNamespace(synchronize=lambda: self.trace.append('synchronize'), device_count=lambda: 1)
        self.torch.isfinite = lambda tensor: Tensor([math.isfinite(x) for x in tensor.values], tensor.shape, tensor.device)
        self.torch.equal = lambda a, b: a.shape == b.shape and a.values == b.values

    def load_reference(self, name, record):
        if name != 'forensic_gpu_reference_probe' or record != self.capsule['referenceProbe']:
            raise AssertionError('Wrong reference loader authority')
        return self.reference

    def rasterization(self, *args, **kwargs):
        ordinal = len(self.calls)
        self.calls.append((args, kwargs))
        rendered = Tensor([.2]*4096, (1, 32, 32, 4), trace=self.trace)
        alpha = Tensor([0.0]*1023+[.8], (1, 32, 32, 1), trace=self.trace)
        means = Tensor([17.6, 15.2], (1, 1, 2), trace=self.trace)
        if ordinal == 0:
            if self.mode == 'shape': rendered = Tensor([.2]*3072, (1, 32, 32, 3), trace=self.trace)
            if self.mode == 'device': alpha.device = 'cpu'
            if self.mode == 'nan': rendered.values[0] = float('nan')
            if self.mode == 'hidden': alpha.values = [0.0]*1024
            if self.mode == 'alpha-range': alpha.values[-1] = 1.1
        if ordinal == 2 and self.mode in ('repeat-rendered', 'repeat-alpha', 'repeat-means'):
            {'repeat-rendered': rendered, 'repeat-alpha': alpha, 'repeat-means': means}[self.mode].values[-1] += 1e-6
        result = (rendered, alpha, {'means2d': means})
        if self.mode == 'missing-means': result = (rendered, alpha, {})
        if self.mode == 'return-shape': result = [rendered, alpha, {'means2d': means}]
        self.returned.append(result)
        return result

    def frozen_reference(self):
        index = len(self.references)
        result = {'schema': 'forensic-spatial-reference-probe/v1', 'success': self.fail_reference != index,
                  'errors': [] if self.fail_reference != index else ['modeled failure'],
                  'projectionTolerancePx': 1e-4, 'pixelCenterCentroidTolerancePx': .03,
                  'expectedDepthTolerance': 1e-4, 'cases': []}
        self.references.append(result)
        for camera in range(self.camera_count):
            args = (object(), object())
            kw = {'packed': False, 'render_mode': 'RGB+ED'}
            returned = self.gsplat.rasterization(*args, **kw)
            if returned is not self.returned[-1] or self.calls[-1] != (args, kw):
                raise AssertionError('Observer changed reference arguments or return object')
            result['cases'].append({'angleRadians': (0., .37)[camera % 2],
                'center': ([0., 0., 0.], [1.2, -.4, .7])[camera % 2],
                'finite': True, 'adamFirstStepFinite': True, 'projectionErrorPx': 0.,
                'centroidErrorPx': 0., 'expectedDepthError': 0., 'expectedPixel': [17.6, 15.2],
                'referenceMeanPixel': [17.6, 15.2], 'alphaCentroidPixel': [17.6, 15.2], 'coveredPixels': 1,
                'gradients': {k: {'finite': True, 'norm': 0. if k == 'rotations' else 1.}
                              for k in ('positions', 'rotations', 'scales', 'opacities', 'colors')}})
        if self.raise_reference == index:
            raise RuntimeError('Modeled frozen reference exception')
        return result

    def run_helper(self, capsule, controls, progress):
        self.helper_calls += 1
        if capsule is not self.capsule or controls is not self.controls:
            raise AssertionError('Changed helper request objects')
        progress({'schema': 'forensic-gpu-probe/v1', 'stage': 'torch-imported', 'success': False})
        reference = self.helper.load_pinned('forensic_gpu_reference_probe', capsule['referenceProbe']).run_probe()
        return {'schema': 'forensic-gpu-probe/v1', 'success': True,
            'checks': {k: True for k in ('networkDenied', 'unixNetworkDenied', 'foreignReadDenied', 'ungrantedInputDenied', 'compilerExecDenied', 'cacheWriteDenied', 'foreignDeviceDenied')},
            'entropy': {'dependency': copy.deepcopy(ENTROPY), 'observed': {'getrandomBytes': 16, 'urandomBytes': 8},
                        'checks': {k: True for k in ('urandomWriteDenied', 'urandomReadWriteDenied', 'randomWriteDenied', 'unrelatedDeviceDenied', 'deviceEnumerationDenied', 'devMemDenied')}},
            'reference': reference, 'denialControls': {}, 'limitations': ['fixture'],
            'runtime': {'torch': '2.11.0+cu130', 'cuda': '13.0', 'deviceName': 'NVIDIA GB10', 'computeCapability': [12, 1],
                        'prebuiltExtensionSha256': 'a'*64, 'deviceMemoryBudgetBytes': 8589934592,
                        'maxMemoryAllocatedBytes': 1024, 'maxMemoryReservedBytes': 2048, 'cpuAffinity': [2, 3]}}

    def context(self):
        stack = ExitStack()
        stack.enter_context(patch.dict(sys.modules, {'torch': self.torch, 'gsplat': self.gsplat, 'spatial_gpu_probe': self.helper}))
        stack.enter_context(patch.object(importlib.metadata, 'version', lambda name: '1.6.0' if name == 'gsplat' else None))
        return stack

    def run(self, checkpoint=None):
        with self.context():
            return probe.run(self.capsule, self.controls, checkpoint)


class Tests(unittest.TestCase):
    def validate(self, result, capsule):
        # Do not open /dev/urandom during this wrapper test. Retain the real
        # entropy schema/observations validator around its fixed descriptor.
        with patch.object(gpu, 'entropy_dependency', lambda: copy.deepcopy(ENTROPY)):
            probe.validate(result, capsule)

    def test_real_wrapper_repeats_reference_with_unmodified_arguments_and_objects(self):
        h = Harness(); checkpoints = []
        result = h.run(checkpoints.append)
        self.assertEqual(h.helper_calls, 1)
        self.assertEqual(len(h.references), 2)
        self.assertEqual(len(h.calls), 4)
        self.assertIs(result['reference'], h.references[0])
        self.assertIs(result['oracle']['repeatedReference'], h.references[1])
        self.assertNotIn('oracle', h.references[0])
        self.assertNotIn('qualification', h.references[1])
        self.assertIs(h.helper.load_pinned, h.original_loader)
        self.assertIs(h.gsplat.rasterization, h.original_rasterization)
        self.assertIs(h.reference.run_probe, h.original_reference)
        self.assertEqual(result['cuda'], {'deviceCount': 1, 'synchronized': True})
        self.assertEqual(result['oracle']['repeatability']['absoluteTolerance'], 0)
        self.assertEqual([x['maxRenderedDifference'] for x in result['oracle']['repeatability']['cases']], [0, 0])
        self.assertFalse(checkpoints[0]['qualification']['gsplatExecution'])
        self.assertFalse(result['qualification']['spatialTraining'])
        self.validate(result, h.capsule)

    def test_identity_refuses_before_importing_helper(self):
        mutations = [lambda c: c.update(probePurpose='other'),
                     lambda c: c.pop('gsplatIdentity'),
                     lambda c: c['gsplatIdentity'].update(extra=True),
                     lambda c: c['gsplatIdentity'].update(version='other'),
                     lambda c: c['gsplatIdentity'].update(sourceCommit='bad'),
                     lambda c: c['gsplatIdentity'].update(wheelSha256='bad'),
                     lambda c: c['gsplatIdentity'].update(prebuiltExtensionSha256='e'*64)]
        for mutate in mutations:
            h = Harness(); mutate(h.capsule)
            with self.subTest(mutation=mutations.index(mutate)), patch.dict(sys.modules, {'spatial_gpu_probe': None}):
                with self.assertRaises(ValueError): probe.run(h.capsule, h.controls)
                self.assertEqual(h.helper_calls, 0)

    def test_observer_failures_restore_both_global_hooks(self):
        for mode, message in [('shape', 'dimensions'), ('device', 'device'), ('nan', 'nonfinite'),
                              ('hidden', 'coverage'), ('alpha-range', 'coverage'),
                              ('missing-means', 'coordinates'), ('return-shape', 'raster return'),
                              ('repeat-rendered', 'repeatable'), ('repeat-alpha', 'repeatable'), ('repeat-means', 'repeatable')]:
            h = Harness(); h.mode = mode
            with self.subTest(mode=mode), self.assertRaisesRegex(ValueError, message): h.run()
            self.assertIs(h.helper.load_pinned, h.original_loader)
            self.assertIs(h.gsplat.rasterization, h.original_rasterization)
            self.assertIs(h.reference.run_probe, h.original_reference)

    def test_reference_failure_and_exception_keep_original_cause_and_restore(self):
        for kind in ('failure', 'exception'):
            for index in (0, 1):
                h = Harness()
                if kind == 'failure': h.fail_reference = index
                else: h.raise_reference = index
                with self.subTest(kind=kind, index=index), self.assertRaisesRegex((ValueError, RuntimeError), 'reference|Reference'):
                    h.run()
                self.assertIs(h.helper.load_pinned, h.original_loader)
                self.assertIs(h.gsplat.rasterization, h.original_rasterization)

    def test_missing_extra_cases_and_unexecuted_reference_cannot_succeed(self):
        for count in (1, 3):
            h = Harness(); h.camera_count = count
            with self.subTest(count=count), self.assertRaisesRegex(ValueError, 'repeat|camera'): h.run()
        h = Harness(); h.helper.run = lambda *_: {'success': True}
        with self.assertRaisesRegex(ValueError, 'not executed'): h.run()
        self.assertIs(h.helper.load_pinned, h.original_loader)

    def test_runtime_version_count_loader_and_checkpoint_failures_restore(self):
        h = Harness()
        with h.context(), patch.object(importlib.metadata, 'version', lambda _: 'wrong'):
            with self.assertRaisesRegex(ValueError, 'version'): probe.run(h.capsule, h.controls)
        self.assertIs(h.helper.load_pinned, h.original_loader)
        h = Harness(); h.torch.version.cuda = 'other'
        with self.assertRaisesRegex(ValueError, 'Torch/CUDA'): h.run()
        h = Harness(); h.torch.cuda.device_count = lambda: 2
        with self.assertRaisesRegex(ValueError, 'device count'): h.run()
        self.assertIs(h.gsplat.rasterization, h.original_rasterization)
        h = Harness()
        def wrong_loader(*_):
            return h.helper.load_pinned('foreign', h.capsule['referenceProbe'])
        h.helper.run = wrong_loader
        with self.assertRaisesRegex(ValueError, 'identity'): h.run()
        self.assertIs(h.helper.load_pinned, h.original_loader)
        h = Harness()
        def checkpoint(_): raise RuntimeError('checkpoint failed')
        with self.assertRaisesRegex(RuntimeError, 'checkpoint failed'): h.run(checkpoint)
        self.assertIs(h.helper.load_pinned, h.original_loader)

    def test_loader_sync_and_hook_restoration_faults_cannot_report_success(self):
        h = Harness()
        def loader(*_): raise RuntimeError('loader failed')
        h.helper.load_pinned = loader
        with self.assertRaisesRegex(RuntimeError, 'loader failed'): h.run()
        self.assertIs(h.helper.load_pinned, loader)
        h = Harness()
        def sync(): raise RuntimeError('synchronize failed')
        h.torch.cuda.synchronize = sync
        with self.assertRaisesRegex(RuntimeError, 'synchronize failed'): h.run()
        self.assertIs(h.helper.load_pinned, h.original_loader)
        self.assertIs(h.gsplat.rasterization, h.original_rasterization)
        for key in ('rasterization', 'load_pinned'):
            h = Harness(); h.raise_reference = 0
            module, original = ((h.gsplat, h.original_rasterization) if key == 'rasterization'
                                else (h.helper, h.original_loader))
            module.__class__ = RestoreFailureModule
            module._restore_failure = (key, original)
            with self.subTest(hook=key), self.assertRaisesRegex(RuntimeError, 'restoration failure') as raised:
                h.run()
            self.assertIsInstance(raised.exception.__context__, RuntimeError)
            self.assertIn('Modeled frozen reference exception', str(raised.exception.__context__))
            if key == 'rasterization':
                self.assertIs(h.helper.load_pinned, h.original_loader)

    def test_removing_device_or_exact_repeat_guard_reaches_the_bad_outcome(self):
        original = probe.require
        # In-memory mutants prove the existing failure tests reach their guards;
        # no runtime source or policy is rewritten.
        for mode, guard in (('device', 'Gsplat oracle used another device'),
                            ('repeat-rendered', 'Tiny gsplat forward oracle is not exactly repeatable')):
            h = Harness(); h.mode = mode
            with self.subTest(mode=mode), patch.object(probe, 'require',
                    lambda value, message: None if message == guard else original(value, message)):
                result = h.run()
            if mode == 'device':
                self.assertEqual(h.returned[0][1].device, 'cpu')
                self.assertTrue(result['success'])
            else:
                self.assertFalse(result['oracle']['repeatability']['pass'])
                self.assertGreater(result['oracle']['repeatability']['cases'][0]['maxRenderedDifference'], 0)

    def test_validator_rejects_mutated_identity_scope_numerics_and_repeat_join(self):
        h = Harness(); good = h.run()
        mutations = [lambda v: v.update(extra=True), lambda v: v.update(success=False),
                     lambda v: v.update(stage='early'), lambda v: v['qualification'].update(spatialTraining=True),
                     lambda v: v['gsplatIdentity'].update(wheelSha256='e'*64),
                     lambda v: v['runtime'].update(gsplat='other'), lambda v: v['runtime'].update(torch='other'),
                     lambda v: v['runtime'].update(deviceName='other'), lambda v: v['runtime'].update(cpuAffinity=[2, 2]),
                     lambda v: v['cuda'].update(deviceCount=2), lambda v: v['cuda'].update(deviceCount=True),
                     lambda v: v['cuda'].update(synchronized=False), lambda v: v['cuda'].update(extra=1),
                     lambda v: v['oracle'].update(referenceProbeSha256='f'*64),
                     lambda v: v['oracle']['repeatedReference'].update(success=False),
                     lambda v: v['reference'].update(projectionTolerancePx=.1),
                     lambda v: v['reference']['cases'][0].update(angleRadians=.1),
                     lambda v: v['reference']['cases'][0].update(adamFirstStepFinite=False),
                     lambda v: v['reference']['cases'][0].update(projectionErrorPx=.001),
                     lambda v: v['reference']['cases'][0].update(expectedPixel=[0, 0]),
                     lambda v: v['reference']['cases'][0].update(alphaCentroidPixel=[10, 10]),
                     lambda v: v['reference']['cases'][0]['gradients']['positions'].update(norm=0),
                     lambda v: v['reference']['cases'][0]['gradients']['scales'].update(norm=float('nan')),
                     lambda v: v['oracle']['renderObservations'].pop(),
                     lambda v: v['oracle']['renderObservations'][0].update(runIndex=1),
                     lambda v: v['oracle']['renderObservations'][0].update(renderShape=[1, 32, 32, 3]),
                     lambda v: v['oracle']['renderObservations'][0].update(alphaMax=1.1),
                     lambda v: v['oracle']['renderObservations'][0].update(coveredPixels=2),
                     lambda v: v['oracle']['renderObservations'][0].update(projectedPixel=[17.7, 15.2]),
                     lambda v: v['oracle']['repeatability'].update(absoluteTolerance=.001),
                     lambda v: v['oracle']['repeatability']['cases'][0].update(exact=False),
                     lambda v: v['oracle']['repeatability']['cases'][0].update(maxAlphaDifference=1e-9)]
        for index, mutate in enumerate(mutations):
            bad = copy.deepcopy(good); mutate(bad)
            with self.subTest(mutation=index), self.assertRaises((ValueError, Refusal)):
                self.validate(bad, h.capsule)
        self.validate(good, h.capsule)


if __name__ == '__main__': unittest.main()
