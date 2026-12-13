"""CPU-only D1b adapter/authority rehearsal. No CUDA, service or runtime data."""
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
import spatial_d1b_probe as d1b
import spatial_candidate_evidence as evidence


class D1bProbeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='d1b-adapter-test-')
        self.root = pathlib.Path(self.tmp.name)
        def source(name, raw):
            path = self.root/name; path.write_bytes(raw)
            return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}
        self.sources = [source(f'input-{i}', str(i).encode()) for i in range(10)]
        self.descriptor = {'schema': d1b.DESCRIPTOR_SCHEMA,
            'oracle': source('spatial_d1b_oracle.py', b'# modeled oracle\n'),
            'bootstrap': source('spatial_gsplat_probe.py', b'# modeled bootstrap\n'),
            'request': source('request.json', b'{"fixture":"CPU adapter rehearsal"}'),
            'criteria': source('criteria.json', b'{"fixture":"frozen criteria"}'),
            'buildManifest': source('build.json', b'{"fixture":"native build manifest"}'),
            'diagnosticExtension': source('spatial_d1b_native.so', b'fake separately built native extension'),
            'inputs': sorted(self.sources, key=lambda x: x['sha256'])}
        self.capsule = {'probePurpose': d1b.PURPOSE, 'd1b': self.descriptor,
            'readFiles': [self.descriptor[k] for k in ('oracle', 'bootstrap', 'request', 'criteria', 'buildManifest', 'diagnosticExtension')]+self.sources,
            'prebuiltExtension': {'path': '/private/frozen-production.so', 'sha256': 'f'*64, 'byteLength': 123}}
        self.paths = [self.root/name for name in d1b.OUTPUTS]
        for p in self.paths:
            fd = os.open(p, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600); os.close(fd)
        self.calls = []
        self.native = types.SimpleNamespace(__file__=self.descriptor['diagnosticExtension']['path'])
        self.loader = patch.object(d1b, 'load_diagnostic', return_value=self.native); self.loader.start()
        self.addCleanup(self.loader.stop)
        self.runtime = {'maxMemoryAllocatedBytes': 128, 'maxMemoryReservedBytes': 256}

    def tearDown(self):
        self.tmp.cleanup()

    def modules(self, *, fail=False, nonfinite=False):
        def bootstrap(capsule, controls, checkpoint):
            self.calls.append('bootstrap')
            self.assertEqual(capsule['probePurpose'], 'gsplat-bootstrap/v1')
            return {'runtime': dict(self.runtime), 'fixture': 'unchanged modeled bootstrap'}
        def oracle(request, paths, destination, **kwargs):
            self.assertIs(kwargs['diagnostic'], self.native)
            self.assertEqual(kwargs['criteria'], {'fixture': 'frozen criteria'})
            self.assertEqual(kwargs['build_manifest'], {'fixture': 'native build manifest'})
            self.calls.append('oracle')
            self.assertEqual(set(paths), {r['sha256'] for r in self.sources})
            if fail:
                raise RuntimeError('modeled scientific failure')
            (destination/d1b.OUTPUTS[0]).write_text(json.dumps({'fixture': 'CPU adapter rehearsal', 'request': request}))
            np.savez_compressed(destination/d1b.OUTPUTS[1], data=np.array([float('nan') if nonfinite else 1.0]))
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
            proof = d1b.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, ['bootstrap', 'oracle', 'synchronized', 'validated'])
        self.assertEqual(proof['d1b']['descriptor'], self.descriptor)
        self.assertEqual(proof['d1b']['outputs'], [d1b.output_record(p) for p in self.paths])
        self.assertTrue(proof['success']); self.assertFalse(proof['qualification']['scientificQualification'])
        self.assertEqual(proof['bootstrap'], {'runtime': self.runtime, 'fixture': 'unchanged modeled bootstrap'})
        self.assertEqual(proof['d1b']['nativeDiagnostic'], {'module': 'spatial_d1b_native', **self.descriptor['diagnosticExtension']})
        self.assertEqual(proof['d1b']['criteriaCanonicalSha256'], d1b.canonical_sha({'fixture': 'frozen criteria'}))

    def test_production_extension_cannot_be_used_as_diagnostic(self):
        bad = copy.deepcopy(self.capsule)
        bad['prebuiltExtension'] = dict(self.descriptor['diagnosticExtension'])
        with self.assertRaisesRegex(ValueError, 'separate from the production'):
            d1b.descriptor(bad)
        source = pathlib.Path(d1b.__file__).read_text()
        before = "d['diagnosticExtension']['path'] != production['path'] and d['diagnosticExtension']['sha256'] != production['sha256']"
        self.assertEqual(source.count(before), 1)
        mutant = types.ModuleType('mutated_d1b_probe')
        exec(compile(source.replace(before, 'True'), d1b.__file__, 'exec'), mutant.__dict__)
        self.assertEqual(mutant.descriptor(bad), bad['d1b'])

    def test_exact_native_loader_rejects_drift_and_never_resolves_a_package(self):
        self.loader.stop()
        source = self.descriptor['diagnosticExtension']
        native_loader = types.SimpleNamespace(exec_module=lambda module: self.calls.append('native-loaded'))
        spec = types.SimpleNamespace(loader=native_loader)
        with patch.object(d1b.importlib.util, 'spec_from_file_location', return_value=spec) as locate, \
             patch.object(d1b.importlib.util, 'module_from_spec', return_value=self.native):
            self.assertIs(d1b.load_diagnostic(source), self.native)
            locate.assert_called_once_with('spatial_d1b_native', source['path'])
            pathlib.Path(source['path']).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'bounded regular leaf'):
                d1b.load_diagnostic(source)
            self.assertEqual(locate.call_count, 1)
        self.assertEqual(self.calls, ['native-loaded'])

    def test_raw_undefined_storage_is_preserved_and_scientifically_validated(self):
        with patch.dict(sys.modules, self.modules(nonfinite=True)):
            proof = d1b.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertTrue(proof['d1b']['finiteOutputs'])
        self.assertIn('validated', self.calls)
        with np.load(self.paths[1]) as arrays:
            self.assertTrue(np.isnan(arrays['data'][0]))

    def test_input_drift_refuses_before_bootstrap_or_oracle(self):
        pathlib.Path(self.sources[0]['path']).write_bytes(b'x')
        with patch.dict(sys.modules, self.modules()), self.assertRaisesRegex(ValueError, 'bytes changed'):
            d1b.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, [])
        self.assertTrue(all(p.stat().st_size==0 for p in self.paths))

    def test_oracle_failure_never_reports_success_or_retries(self):
        with patch.dict(sys.modules, self.modules(fail=True)), self.assertRaisesRegex(RuntimeError, 'scientific failure'):
            d1b.run(self.capsule, {}, output_paths=list(map(str, self.paths)))
        self.assertEqual(self.calls, ['bootstrap', 'oracle'])

    def test_missing_capsule_read_grant_is_the_guard_that_refuses(self):
        bad = copy.deepcopy(self.capsule); bad['readFiles'].pop()
        with self.assertRaisesRegex(ValueError, 'outside exact capsule grants'):
            d1b.descriptor(bad)
        # Prove the malformed fixture reaches this guard: disabling only it
        # admits the same otherwise valid fixture. No production mutation.
        source = pathlib.Path(d1b.__file__).read_text()
        before = "require(all(available.get(row['path']) == row for row in rows), 'D1b source is outside exact capsule grants')"
        self.assertEqual(source.count(before), 1)
        mutant = types.ModuleType('mutated_d1b_probe')
        exec(compile(source.replace(before, 'pass'), d1b.__file__, 'exec'), mutant.__dict__)
        self.assertEqual(mutant.descriptor(bad), bad['d1b'])

    def test_d1b_file_limit_reaches_actual_kernel_and_final_image_expectation(self):
        program = '''
import os, pathlib, resource, sys
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import proc_cpu, cuda_workload
spec={'cpuSeconds':120,'fileBytes':32*1024**2}
delivered=proc_cpu.command_rlimits({'action':'spatial-d1b-oracle',**spec})
for key,value in delivered:resource.setrlimit(key,(value,value))
with patch.object(cuda_workload,'runtime_data',return_value={'purpose':'spatial-d1b-oracle/v1','spec':spec}):
 expected=cuda_workload.inherited_rlimits({})
assert delivered==expected
for key,value in expected:assert resource.getrlimit(key)==(value,value)
assert resource.getrlimit(resource.RLIMIT_FSIZE)==(32*1024**2,)*2
pathlib.Path(sys.argv[2]).write_bytes(bytes(5*1024**2))
with patch.object(cuda_workload,'runtime_data',return_value={'purpose':'gsplat-bootstrap/v1'}):
 assert dict(cuda_workload.inherited_rlimits({}))[resource.RLIMIT_FSIZE]==4*1024**2
print('actual D1b kernel cap32MiB; final-image expectations match; historical probe4MiB')
'''
        result = subprocess.run([sys.executable, '-B', '-c', program, str(HERE/'candidate'), str(self.root/'large-evidence')],
                                text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stdout+result.stderr)
        self.assertEqual((self.root/'large-evidence').stat().st_size, 5*1024**2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
