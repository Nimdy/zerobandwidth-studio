"""Actual candidate source/initialization path, before any participant launch."""
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from spatial_candidate_bundle import ROOT, SCHEMA
from spatial_candidate_driver import CandidateSession


class Tests(unittest.TestCase):
    def initialization(self, purpose):
        rows = [{'name': path.name, 'byteLength': path.stat().st_size,
                 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
                for path in sorted(ROOT.glob('*.py'))]
        paths_before = list(sys.path)
        sandbox_before = sys.modules.get('sandbox')
        with tempfile.TemporaryDirectory() as directory:
            state = pathlib.Path(directory) / 'state'
            state.mkdir(mode=0o700)
            output = pathlib.Path(directory) / 'outputs'
            output.mkdir(mode=0o700)
            request = {'attemptId': '12345678-1234-4123-8123-123456789abc',
                       'resources': {'timeoutSeconds': 120, 'scratchBytes': 256 * 1024 * 1024}}
            runner = types.SimpleNamespace(started=time.monotonic(), request=request,
                                           candidate_state_root=state, directory=output)
            tool = {'probePurpose': purpose, 'candidateRuntime': {
                    'schema': SCHEMA, 'root': str(ROOT), 'sources': rows}}
            spec = {'gpuScope': {'controlGroup': '/user.slice/zb-forensics-test.scope'}}
            with patch('subprocess.Popen', side_effect=AssertionError('initialization launched a process')), \
                 patch('os.fork', side_effect=AssertionError('initialization forked')):
                session = CandidateSession(runner, spec, tool, {}, output / 'proof.json')
            try:
                self.assertEqual(session.processes, {})
                self.assertEqual(session.report['scopeOwner'], 'Runner')
                self.assertFalse(session.report['analyzerExecuted'])
                self.assertEqual(session.root.parent, state)
                self.assertEqual(session.root.stat().st_mode & 0o777, 0o700)
                self.assertEqual(session.proc.ROOT, session.root)
                self.assertEqual(session.bundle.load('cuda_workload').HERE, session.root)
                self.assertIs(session.bundle.load('final_image').H, session.bundle.load('stdio_handoff'))
                self.assertIs(session.bundle.load('final_image').C, session.bundle.load('fd_manifest_contract'))
                self.assertEqual(set(session.all_source_hashes), {row['name'] for row in rows})
                self.assertIn('cuda_workload.py', session.source_hashes)
                self.assertIn('candidate_entry.py', session.source_hashes)
                self.assertLessEqual(len(session.source_hashes), 24)
                total = 0
                for row in rows:
                    path = session.root / row['name']
                    raw = path.read_bytes()
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                    self.assertEqual(path.stat().st_nlink, 1)
                    self.assertEqual(hashlib.sha256(raw).hexdigest(), row['sha256'])
                    total += len(raw)
                self.assertEqual(session.check_storage(), total)
                self.assertEqual(session.report['scratchObserved']['limitBytes'], request['resources']['scratchBytes'])
                self.assertEqual(sys.path, paths_before)
                self.assertIs(sys.modules.get('sandbox'), sandbox_before)
                self.assertNotIn('torch', sys.modules)
                self.assertFalse(any(key.startswith('gsplat') for key in sys.modules))
                self.assertEqual(session.report['purpose'], purpose)
                self.assertFalse(session.report['qualification'].get('gsplatExecution', False))
                session.affinity = [2, 3]
                session.tool.update(torchVersion='2.11.0+cu130', cudaVersion='13.0', runtimeCacheDirectory={'path':'/cache'}, runtimeEntropy={'fixture':True}, probeScript={'path':'/probe'}, denialProbeHelpers={'path':'/helpers'})
                if purpose == 'gsplat-bootstrap/v1':
                    session.tool.update(prebuiltExtension={'sha256':'a'*64}, referenceProbe={'sha256':'b'*64}, gsplatIdentity={'schema':'forensic-gsplat-identity/v1'})
                case = session.root_owner.create_directory('attempt');case.close()
                descriptor = session.payload_configuration()
                raw = pathlib.Path(descriptor['runtime']['path']).read_bytes()
                self.assertEqual(hashlib.sha256(raw).hexdigest(), descriptor['runtime']['sha256'])
                payload = json.loads(raw)
                self.assertEqual(payload['purpose'], purpose)
                self.assertEqual(descriptor['purpose'], purpose)
                self.assertEqual(payload['capsule']['probePurpose'], purpose)
                self.assertEqual('gsplatIdentity' in payload['capsule'], purpose == 'gsplat-bootstrap/v1')
                source_fd = session.bundle.fd
                runtime_fd = session.root_owner.fd
            finally:
                session.close_sources()
            for fd in (source_fd, runtime_fd):
                with self.assertRaises(OSError):
                    os.fstat(fd)

    def test_installed_bytes_are_pinned_and_copied_before_any_child_can_launch(self):
        self.initialization('cuda-bootstrap/v1')

    def test_gsplat_uses_same_pinned_graph_and_private_copy_with_actual_purpose(self):
        self.initialization('gsplat-bootstrap/v1')


if __name__ == '__main__':
    unittest.main()
