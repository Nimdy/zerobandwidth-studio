"""The actual limited probe with a faithful fake CUDA API; no Torch/native work."""
import copy
import pathlib
import sys
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_cuda_probe as probe
import spatial_gpu_probe as original
import spatial_gpu_runtime as gpu
from protocol import Refusal


class FakeTensor:
    def __init__(self, values, trace):
        self.values = values
        self.trace = trace
    def square(self):
        self.trace.append('square')
        return FakeTensor([x*x for x in self.values], self.trace)
    def __add__(self, value):
        self.trace.append('add')
        return FakeTensor([x+value for x in self.values], self.trace)
    def cpu(self):
        if 'synchronize' not in self.trace:
            raise AssertionError('Result read before synchronization')
        self.trace.append('cpu')
        return self
    def tolist(self):
        return list(self.values)


class Tests(unittest.TestCase):
    def setUp(self):
        self.trace = []
        self.tool = {'probePurpose': probe.PURPOSE, 'torchVersion': '2.11.0+cu130', 'cudaVersion': '13.0',
                     'runtimeEntropy': gpu.entropy_dependency(), 'runtimeCacheDirectory': {'path': '/fixture/cache'}}
        self.controls = {'publicReadable': {'path': '/fixture/public'}, 'input': {'path': '/fixture/input'},
                         'device': {'path': '/fixture/device'}}
        self.entropy = {'dependency': gpu.entropy_dependency(), 'observed': {'getrandomBytes': 16, 'urandomBytes': 8},
                        'checks': {key: True for key in ('urandomWriteDenied', 'urandomReadWriteDenied', 'randomWriteDenied',
                                                       'unrelatedDeviceDenied', 'deviceEnumerationDenied', 'devMemDenied')}}
        properties = types.SimpleNamespace(major=12, minor=1, total_memory=128*1024**3, name='NVIDIA GB10')
        cuda = types.SimpleNamespace(is_available=lambda: True, device_count=lambda: 1,
                                    get_device_properties=lambda _: properties,
                                    set_per_process_memory_fraction=lambda value, device: self.trace.append(('budget', value, device)),
                                    synchronize=lambda: self.trace.append('synchronize'),
                                    max_memory_allocated=lambda _: 1024, max_memory_reserved=lambda _: 2048)
        self.torch = types.SimpleNamespace(__version__='2.11.0+cu130', version=types.SimpleNamespace(cuda='13.0'),
                                          cuda=cuda, int64='int64', set_num_threads=lambda value: self.trace.append(('threads', value)),
                                          set_num_interop_threads=lambda value: self.trace.append(('interop', value)),
                                          tensor=lambda values, **kw: self.tensor(values, kw))
    def tensor(self, values, options):
        self.assertEqual(options, {'device': 'cuda', 'dtype': 'int64'})
        self.trace.append('tensor')
        return FakeTensor(list(values), self.trace)
    def run_probe(self):
        checkpoints = []
        with patch.dict(sys.modules, {'torch': self.torch}), patch.object(original, 'blocked', lambda fn: True), \
             patch.object(original, 'entropy_proof', lambda _: copy.deepcopy(self.entropy)), \
             patch.object(probe.os, 'sched_getaffinity', lambda _: {2, 3}):
            result = probe.run(self.tool, self.controls, checkpoints.append)
        return result, checkpoints
    def test_actual_probe_synchronizes_and_cannot_invoke_reference_or_gsplat(self):
        with patch.object(original, 'run', side_effect=AssertionError('full reference probe called')):
            result, checkpoints = self.run_probe()
        self.assertEqual([v['stage'] for v in checkpoints], ['entropy-checked', 'torch-imported'])
        self.assertEqual(result['cuda']['output'], [1, 2, 5, 10])
        self.assertLess(self.trace.index('synchronize'), self.trace.index('cpu'))
        self.assertEqual(result['runtime']['cpuAffinity'], [2, 3])
        self.assertFalse(any(name.startswith('gsplat') for name in sys.modules))
        probe.validate(result, self.tool, gpu.validate_entropy_proof)
        with self.assertRaises(Refusal):
            gpu.validate_probe(result, self.tool)
    def test_capsule_purpose_refuses_before_import(self):
        self.tool['probePurpose'] = 'spatial-full/v1'
        with self.assertRaisesRegex(ValueError, 'authorize'):
            self.run_probe()
        self.assertEqual(self.trace, [])
    def test_failure_does_not_fabricate_cuda_success(self):
        for key, function, message in [('is_available', lambda: False, 'Exactly one'),
                                       ('device_count', lambda: 2, 'Exactly one'),
                                       ('max_memory_reserved', lambda _: probe.DEVICE_BUDGET+1, 'allocator')]:
            with self.subTest(key=key), patch.object(self.torch.cuda, key, function):
                with self.assertRaisesRegex(RuntimeError, message):
                    self.run_probe()
    def test_runtime_and_scope_mutations_refuse(self):
        value, _ = self.run_probe()
        mutations = [lambda v: v.update(purpose='full'), lambda v: v.update(extra=True),
                     lambda v: v['qualification'].update(gsplat=True), lambda v: v['qualification'].update(gsplat=0),
                     lambda v: v['cuda'].update(deviceCount=True), lambda v: v['cuda'].update(synchronized=False),
                     lambda v: v['cuda'].update(output=[1, 2, 5, 11]), lambda v: v['runtime'].update(torch='other'),
                     lambda v: v['runtime'].update(cuda='other'), lambda v: v['runtime'].update(cpuAffinity=[2, 2]),
                     lambda v: v['runtime'].update(cpuAffinity=[True, 3]), lambda v: v['runtime'].update(computeCapability=[12, True]),
                     lambda v: v['runtime'].update(maxMemoryReservedBytes=0),
                     lambda v: v['runtime'].update(deviceMemoryBudgetBytes=float(probe.DEVICE_BUDGET)),
                     lambda v: v['entropy']['observed'].update(urandomBytes=0), lambda v: v['checks'].update(networkDenied=False)]
        for mutate in mutations:
            with self.subTest(mutation=mutations.index(mutate)):
                changed = copy.deepcopy(value)
                mutate(changed)
                with self.assertRaises(Refusal):
                    probe.validate(changed, self.tool, gpu.validate_entropy_proof)
    def test_limited_success_can_never_persist_full_qualification(self):
        import server
        from test_service import Inventory
        import tempfile
        import threading
        from protocol import digest
        attempt = '19000000-0000-4000-8000-000000000001'
        proof, _ = self.run_probe()
        with tempfile.TemporaryDirectory() as directory, patch.object(server, 'Inventory', Inventory), \
             patch.object(threading.Thread, 'start', lambda _: None):
            service = server.Service(directory, 'unused')
            manifest = {'completion': 'complete'}
            row = {'attemptId': attempt, 'leaseToken': 'test_token_1234567890', 'status': 'succeeded',
                   'manifest': manifest, 'request': {'analyzer': {'id': 'spatial-runtime-probe'}}, 'gpuProbe': proof}
            service.records[attempt] = row
            request = {'version': 1, 'action': 'qualify', 'attemptId': attempt, 'leaseToken': row['leaseToken'],
                       'receiptSha256': 'a'*64, 'resultManifestSha256': digest(manifest)}
            with self.assertRaisesRegex(Refusal, 'does not qualify'):
                service.dispatch(request)
            self.assertFalse((pathlib.Path(directory)/'gpu-qualification.json').exists())


if __name__ == '__main__':
    unittest.main()
