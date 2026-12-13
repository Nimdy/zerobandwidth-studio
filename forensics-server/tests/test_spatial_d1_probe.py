"""CPU-only D1 adapter/authority rehearsal. No CUDA, service or runtime data."""
import copy
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import numpy as np

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import spatial_d1_probe as d1
import spatial_candidate_evidence as evidence


class D1ProbeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='d1-adapter-test-')
        self.root = pathlib.Path(self.tmp.name)
        def source(name, raw):
            path = self.root/name; path.write_bytes(raw)
            return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}
        self.sources = [source(f'input-{i}', str(i).encode()) for i in range(10)]
        self.descriptor = {'schema': d1.DESCRIPTOR_SCHEMA,
            'oracle': source('spatial_d1_oracle.py', b'# modeled oracle\n'),
            'bootstrap': source('spatial_gsplat_probe.py', b'# modeled bootstrap\n'),
            'request': source('request.json', b'{"fixture":"CPU adapter rehearsal"}'),
            'inputs': sorted(self.sources, key=lambda x: x['sha256'])}
        self.capsule = {'probePurpose': d1.PURPOSE, 'd1': self.descriptor,
            'readFiles': [self.descriptor[k] for k in ('oracle', 'bootstrap', 'request')]+self.sources}
        self.paths = [self.root/name for name in d1.OUTPUTS]
        for p in self.paths:
            fd = os.open(p, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600); os.close(fd)
        self.calls = []
        self.runtime = {'maxMemoryAllocatedBytes': 128, 'maxMemoryReservedBytes': 256}

    def tearDown(self):
        self.tmp.cleanup()

    def modules(self, *, fail=False, nonfinite=False):
        def bootstrap(capsule, controls, checkpoint):
            self.calls.append('bootstrap')
            self.assertEqual(capsule['probePurpose'], 'gsplat-bootstrap/v1')
            return {'runtime': dict(self.runtime), 'fixture': 'unchanged modeled bootstrap'}
        def oracle(request, paths, destination):
            self.calls.append('oracle')
            self.assertEqual(set(paths), {r['sha256'] for r in self.sources})
            if fail:
                raise RuntimeError('modeled scientific failure')
            (destination/d1.OUTPUTS[0]).write_text(json.dumps({'fixture': 'CPU adapter rehearsal', 'request': request}))
            np.savez_compressed(destination/d1.OUTPUTS[1], data=np.array([float('nan') if nonfinite else 1.0]))
        def validate(request, report, arrays):
            self.calls.append('validated')
            self.assertEqual(report['request'], request)
            self.assertEqual(arrays.files, ['data'])
            # Undefined raw storage is allowed: the real oracle independently
            # verifies defined tensors and their applicability masks.
            self.assertEqual(bool(np.isfinite(arrays['data']).all()), not nonfinite)
        def load(name, record):
            self.assertIn(record, [self.descriptor['oracle'], self.descriptor['bootstrap']])
            return (types.SimpleNamespace(run=bootstrap) if name=='spatial_gsplat_probe'
                    else types.SimpleNamespace(run=oracle, validate_outputs=validate))
        return {'spatial_gpu_probe': types.SimpleNamespace(load_pinned=load),
                'torch': types.SimpleNamespace(cuda=types.SimpleNamespace(synchronize=lambda: self.calls.append('synchronized'),
                    max_memory_allocated=lambda _: 256, max_memory_reserved=lambda _: 512))}

    def test_entire_adapter_runs_and_binds_the_two_retained_outputs(self):
        with patch.dict(sys.modules, self.modules()):
            proof = d1.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, ['bootstrap', 'oracle', 'synchronized', 'validated'])
        self.assertEqual(proof['d1']['descriptor'], self.descriptor)
        self.assertEqual(proof['d1']['outputs'], [d1.output_record(p) for p in self.paths])
        self.assertTrue(proof['success']); self.assertFalse(proof['qualification']['scientificQualification'])
        self.assertEqual(proof['bootstrap'], {'runtime': self.runtime, 'fixture': 'unchanged modeled bootstrap'})

    def test_raw_undefined_storage_is_preserved_and_scientifically_validated(self):
        with patch.dict(sys.modules, self.modules(nonfinite=True)):
            proof = d1.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertTrue(proof['d1']['finiteOutputs'])
        self.assertIn('validated', self.calls)
        with np.load(self.paths[1]) as arrays:
            self.assertTrue(np.isnan(arrays['data'][0]))

    def test_input_drift_refuses_before_bootstrap_or_oracle(self):
        pathlib.Path(self.sources[0]['path']).write_bytes(b'x')
        with patch.dict(sys.modules, self.modules()), self.assertRaisesRegex(ValueError, 'bytes changed'):
            d1.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, [])
        self.assertTrue(all(p.stat().st_size==0 for p in self.paths))

    def test_oracle_failure_never_reports_success_or_retries(self):
        with patch.dict(sys.modules, self.modules(fail=True)), self.assertRaisesRegex(RuntimeError, 'scientific failure'):
            d1.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, ['bootstrap', 'oracle'])

    def test_missing_capsule_read_grant_is_the_guard_that_refuses(self):
        bad = copy.deepcopy(self.capsule); bad['readFiles'].pop()
        with self.assertRaisesRegex(ValueError, 'outside exact capsule grants'):
            d1.descriptor(bad)
        # Prove the malformed fixture reaches this guard: disabling only it
        # admits the same otherwise valid fixture. No production mutation.
        source = pathlib.Path(d1.__file__).read_text()
        before = "require(all(available.get(row['path']) == row for row in rows), 'D1 source is outside exact capsule grants')"
        self.assertEqual(source.count(before), 1)
        mutant = types.ModuleType('mutated_d1_probe')
        exec(compile(source.replace(before, 'pass'), d1.__file__, 'exec'), mutant.__dict__)
        self.assertEqual(mutant.descriptor(bad), bad['d1'])

    def test_d1_file_limit_reaches_actual_kernel_and_final_image_expectation(self):
        program = '''
import os, pathlib, resource, sys
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import proc_cpu, cuda_workload
spec={'cpuSeconds':120,'fileBytes':32*1024**2}
delivered=proc_cpu.command_rlimits({'action':'spatial-d1-oracle',**spec})
for key,value in delivered:resource.setrlimit(key,(value,value))
with patch.object(cuda_workload,'runtime_data',return_value={'purpose':'spatial-d1-oracle/v1','spec':spec}):
 expected=cuda_workload.inherited_rlimits({})
assert delivered==expected
for key,value in expected:assert resource.getrlimit(key)==(value,value)
assert resource.getrlimit(resource.RLIMIT_FSIZE)==(32*1024**2,)*2
pathlib.Path(sys.argv[2]).write_bytes(bytes(5*1024**2))
with patch.object(cuda_workload,'runtime_data',return_value={'purpose':'gsplat-bootstrap/v1'}):
 assert dict(cuda_workload.inherited_rlimits({}))[resource.RLIMIT_FSIZE]==4*1024**2
print('actual D1 kernel cap32MiB; final-image expectations match; historical probe4MiB')
'''
        result = subprocess.run([sys.executable, '-B', '-c', program, str(HERE/'candidate'), str(self.root/'large-evidence')],
                                text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stdout+result.stderr)
        self.assertEqual((self.root/'large-evidence').stat().st_size, 5*1024**2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
