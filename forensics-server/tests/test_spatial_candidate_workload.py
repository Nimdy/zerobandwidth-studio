"""Exercise the real final-image body with boundary/CUDA calls replaced.

No native namespace, policy, GPU or Torch operation occurs in these tests.
The ordered calls and actual proof writes remain observable.
"""
import contextlib
import copy
import errno
import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


ROOT = pathlib.Path(__file__).resolve().parents[1] / 'candidate'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BASE = load('_workload_test_base', ROOT / 'analyzer_cpu.py')
with patch.dict(sys.modules, {'analyzer_cpu': BASE}):
    old_path = list(sys.path)
    try:
        BODY = load('_workload_test_body', ROOT / 'cuda_workload.py')
    finally:
        sys.path[:] = old_path


class Tests(unittest.TestCase):
    def fixture(self, directory, purpose=BODY.PURPOSE):
        directory = pathlib.Path(directory)
        work = directory / 'attempt'
        work.mkdir()
        output = work / 'proof.json'
        output.write_bytes(b'')
        runtime = {
            'purpose': purpose,
            'capsule': {'probePurpose': purpose},
            'controls': {'input': {'path': '/denied-input'}},
            'spec': {'threads': 2, 'gpuProfile': {'addressSpaceBytes': 1099511627776,
                     'maxTasks': 64, 'deviceMemoryBudgetBytes': 8589934592},
                     'executable': '/pinned/python', 'gpuScope': {'controlGroup': '/exact/scope'},
                     'writeFiles': [str(output)], 'runtimeCacheDirectory': {'path': '/disabled-cache'},
                     'runtimeLibraryPath': ['/pinned/lib']},
            'probeModule': {'path': '/probe'}, 'helperModule': {'path': '/helpers'},
        }
        raw = json.dumps(runtime).encode()
        descriptor = work / 'gpu-runtime.json'
        descriptor.write_bytes(raw)
        config = {'cpuDiagnosticMode': 'cuda-bootstrap', 'executable': {'path': '/pinned/python'},
                  'scopePath': '/exact/scope', 'gpuBootstrap': {
                      'schema': 'forensic-candidate-cuda/v1', 'purpose': purpose,
                      'affinity': [2, 3], 'runtime': {'path': str(descriptor),
                          'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}}}
        config_path = work / 'config.json'
        config_path.write_text(json.dumps(config))
        return config_path, descriptor, output, config, runtime

    def execute(self, directory, failure=None, purpose=BODY.PURPOSE, loaded_purpose=None):
        config_path, descriptor, output, config, runtime = self.fixture(directory, purpose)
        calls, emitted = [], []
        proof = {'success': True, 'stage': 'synchronized-kernel-complete',
                 'qualification': {'gsplat': False, 'spatialTraining': False}}
        def step(name):
            calls.append(name)
            if failure == name:
                raise PermissionError(errno.EPERM, name)
        def prepare(value, fd):
            self.assertEqual(value, config)
            self.assertEqual(fd, 9)
            step('prepare')
            return {'transport': types.SimpleNamespace(close=lambda: calls.append('close'))}
        def enforce(context):
            self.assertEqual(context['approvedGpuRuntime'], runtime)
            step('enforce')
        def barrier(context):
            step('barrier-' + str(1 + sum(x.startswith('barrier-') for x in calls)))
        def run(capsule, controls, checkpoint):
            self.assertEqual(capsule, runtime['capsule'])
            self.assertEqual(controls, runtime['controls'])
            step('probe')
            checkpoint({'success': False, 'stage': 'torch-imported'})
            self.assertEqual(json.loads(output.read_text())['stage'], 'torch-imported')
            return copy.deepcopy(proof)
        def verified(name, record):
            step('load-' + name)
            return types.SimpleNamespace(PURPOSE=loaded_purpose or purpose, run=run)
        with contextlib.ExitStack() as stack:
            for obj, key, value in ((BODY, 'HERE', pathlib.Path(directory)),
                                    (BASE, 'prepare', prepare), (BASE, 'enforce', enforce),
                                    (BASE, 'emit', emitted.append), (BODY, 'barrier', barrier),
                                    (BODY, 'load_verified', verified)):
                stack.enter_context(patch.object(obj, key, value))
            code = BODY.main(['9', str(config_path)])
        return code, calls, emitted, output.read_bytes(), proof

    def test_actual_main_installs_boundary_before_both_witnesses_and_body(self):
        with tempfile.TemporaryDirectory() as directory:
            code, calls, rows, raw, proof = self.execute(directory)
        self.assertEqual(code, 0)
        self.assertEqual(calls, ['load-spatial_gpu_probe', 'load-spatial_cuda_probe',
                                'prepare', 'enforce', 'barrier-1', 'probe', 'barrier-2', 'close'])
        self.assertEqual(json.loads(raw), proof)
        self.assertEqual(rows[0]['proofSha256'], hashlib.sha256(raw).hexdigest())
        self.assertTrue(rows[0]['pass'])
        self.assertFalse(rows[0]['broaderQualification'])

    def test_failure_at_each_boundary_stops_without_another_body_attempt(self):
        for failure, phase in [('prepare', 'final-image'), ('enforce', 'boundary'),
                               ('barrier-1', 'pre-torch-witness'), ('probe', 'cuda-bootstrap'),
                               ('barrier-2', 'post-cuda-witness')]:
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                code, calls, rows, raw, proof = self.execute(directory, failure)
            self.assertEqual(code, 1)
            self.assertFalse(rows[0]['pass'])
            self.assertEqual(rows[0]['failure']['phase'], phase)
            self.assertEqual(rows[0]['failure']['errno'], errno.EPERM)
            self.assertLessEqual(calls.count('probe'), 1)
            if failure in ('prepare', 'enforce', 'barrier-1'):
                self.assertNotIn('probe', calls)
            if failure != 'prepare':
                self.assertEqual(calls[-1], 'close')
            if failure == 'barrier-2':
                self.assertEqual(json.loads(raw), proof)
                self.assertNotIn('proofSha256', rows[0])

    def test_gsplat_actual_main_uses_same_boundary_and_closed_handler(self):
        purpose = 'gsplat-bootstrap/v1'
        for failure in (None, 'prepare', 'enforce', 'barrier-1', 'probe', 'barrier-2'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                code, calls, rows, raw, proof = self.execute(directory, failure, purpose)
            self.assertEqual(code, int(failure is not None))
            self.assertEqual(calls[:2], ['load-spatial_gpu_probe', 'load-spatial_gsplat_probe'])
            self.assertEqual(rows[0]['actualPurpose'], purpose)
            self.assertEqual(rows[0]['purpose'], purpose)
            self.assertNotIn('load-spatial_cuda_probe', calls)
            self.assertLessEqual(calls.count('probe'), 1)
            if failure is None:
                self.assertEqual(calls[2:], ['prepare', 'enforce', 'barrier-1', 'probe', 'barrier-2', 'close'])
                self.assertEqual(json.loads(raw), proof)
            if failure == 'probe':
                self.assertEqual(rows[0]['failure']['phase'], 'gsplat-bootstrap')

    def test_wrong_gsplat_handler_purpose_refuses_before_boundary(self):
        with tempfile.TemporaryDirectory() as directory:
            code, calls, rows, raw, proof = self.execute(directory, purpose='gsplat-bootstrap/v1', loaded_purpose=BODY.PURPOSE)
        self.assertEqual(code, 1)
        self.assertNotIn('prepare', calls)
        self.assertIn('loaded probe purpose', rows[0]['failure']['message'])

    def test_runtime_descriptor_hash_change_and_resource_drift_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            _, descriptor, _, config, runtime = self.fixture(directory)
            with patch.object(BODY, 'HERE', pathlib.Path(directory)):
                self.assertEqual(BODY.runtime_data(config), runtime)
                descriptor.write_bytes(descriptor.read_bytes() + b' ')
                with self.assertRaisesRegex(BASE.Refusal, 'identity changed'):
                    BODY.runtime_data(config)
                runtime['spec']['threads'] = 3
                raw = json.dumps(runtime).encode()
                descriptor.write_bytes(raw)
                config['gpuBootstrap']['runtime'].update(sha256=hashlib.sha256(raw).hexdigest(), byteLength=len(raw))
                with self.assertRaisesRegex(BASE.Refusal, 'profile changed'):
                    BODY.runtime_data(config)

    def test_barrier_requires_the_original_denial_and_closes_unexpected_fd(self):
        calls = []
        for result, error in [(-1, errno.EPERM), (-1, errno.EACCES), (42, 0)]:
            with self.subTest(result=result, error=error):
                def syscall(*args):
                    calls.append(args)
                    BODY.ctypes.set_errno(error)
                    return result
                with patch.object(BODY.os, 'close') as close:
                    context = {'libc': types.SimpleNamespace(syscall=syscall)}
                    if result == -1 and error == errno.EPERM:
                        BODY.barrier(context)
                    else:
                        with self.assertRaises(RuntimeError):
                            BODY.barrier(context)
                    if result >= 0:
                        close.assert_called_once_with(42)
                    else:
                        close.assert_not_called()
        self.assertTrue(all(args[0].value == 56 and args[2].value == b'/proc/self/task/2147483647/comm'
                            and args[3].value == 577 and args[4].value == 0o666 for args in calls))

    def test_disabled_cache_rechecks_actual_inode_contents_and_private_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory)
            st = path.stat()
            spec = {'readDirs': [str(path)], 'runtimeCacheDirectory': {
                'path': str(path), 'device': st.st_dev, 'inode': st.st_ino,
                'uid': 1000, 'mode': 0o700, 'empty': True}}
            original_fstat = BODY.os.fstat
            def namespace_stat(fd):
                actual = original_fstat(fd)
                return types.SimpleNamespace(st_dev=actual.st_dev, st_ino=actual.st_ino,
                                             st_uid=0, st_mode=actual.st_mode)
            with patch.object(BODY.os, 'getuid', return_value=0), \
                 patch.object(BODY.os, 'fstat', namespace_stat), \
                 patch.object(BODY.pathlib.Path, 'read_text', return_value='0 1000 1\n'):
                BODY.verify_disabled_cache(spec)
                stale = copy.deepcopy(spec)
                stale['runtimeCacheDirectory']['inode'] += 1
                with self.assertRaisesRegex(BASE.Refusal, 'cache changed'):
                    BODY.verify_disabled_cache(stale)
                (path / 'unexpected').write_bytes(b'cache drift')
                with self.assertRaisesRegex(BASE.Refusal, 'cache changed'):
                    BODY.verify_disabled_cache(spec)
                (path / 'unexpected').unlink()
                path.chmod(0o755)
                with self.assertRaisesRegex(BASE.Refusal, 'cache changed'):
                    BODY.verify_disabled_cache(spec)

    def test_filesystem_install_cannot_skip_cache_guard(self):
        restrict = unittest.mock.Mock(side_effect=AssertionError('grant before cache validation'))
        context = {'approvedGpuRuntime': {'spec': {}},
                   'sandbox': types.SimpleNamespace(restrict_filesystem=restrict)}
        with self.assertRaisesRegex(BASE.Refusal, 'disabled cache identity missing'):
            BODY.install_filesystem(context)
        restrict.assert_not_called()


if __name__ == '__main__':
    unittest.main()
