"""Real startup/registry behavior with offline CPU and GPU file inventories.

No Inventory, SpatialEnvironment, qualification reader or registry method is
substituted. Only the CPU isolation measurement and GPU host observation are
modeled, plus the admitted stdlib interpreter identity: production's capsule
pins the real python3 whose hash audio_encoding_endpoints.PYTHON_SHA256 names,
and this fixture's pinned interpreter record stands in for it. Every execution
entry point is forbidden throughout these tests.
"""
import copy
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import audio_encoding_endpoints
import protocol
import runtime
import server
import spatial_gpu_runtime as gpu
from test_spatial_gpu_runtime import probe

CPU_ANALYZERS = ('container', 'metadata', 'c2pa', 'native-frames',
                 'image-measurements', 'frame-selection', 'scene-geometry', 'arc-analysis',
                 'jpeg-structure', 'pixel-domain', 'video-timing', 'video-inspection',
                 'visual-continuity', 'capture-residual', 'audio-inspection', 'video-navigation',
                 'audio-navigation', 'audio-window-inspection', 'video-window-inspection',
                 'photo-normalization', 'scene-geometry-incremental',
                 'spatial-dataset', 'spatial-evaluate', 'scene-consistency')
FULL_GPU_ANALYZERS = ('gaussian-train', 'spatial-render')
HOST = {'fixture': 'offline-unit-host-identity'}


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='forensic-actual-registry-')
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.store = self.root / 'store'
        self.store.mkdir(mode=0o700)
        self.cpu_record = self.file('cpu-tool.fixture', b'Pinned CPU inventory fixture; never executed.\n')
        self.cpu_capsule = self.root / 'cpu-tool-capsule.json'
        self.cpu_tools = {name: {'executable': copy.deepcopy(self.cpu_record), 'readFiles': [], 'readDirs': []}
                          for name in ('ffprobe', 'exiftool', 'c2pa', 'ffmpeg', 'geometry', 'spatial_cpu')}
        self.write_cpu_capsule()
        self.gpu_record = self.file('gpu-tool.fixture', b'Pinned GPU inventory fixture; never imported or executed.\n')
        cache = self.root / 'empty-cache'
        cache.mkdir(mode=0o700)
        identity = cache.stat()
        self.gpu_data = {'schema': 'forensics-spatial-environment/v1',
            'readFiles': [], 'directoryFiles': [], 'readDirs': [str(cache)],
            'runtimeLibraryPath': [str(cache)], 'runtimeEntropy': gpu.entropy_dependency(),
            'runtimeCacheDirectory': {'path': str(cache), 'device': identity.st_dev, 'inode': identity.st_ino,
                                     'uid': identity.st_uid, 'mode': 0o700, 'empty': True}}
        for key in ('executable', 'prebuiltExtension', 'script', 'probeScript', 'referenceProbe'):
            self.gpu_data[key] = copy.deepcopy(self.gpu_record)
        self.gpu_capsule = self.root / 'spatial-environment.json'
        self.write(self.gpu_capsule, self.gpu_data)
        self.qualification_path = self.store / 'gpu-qualification.json'
        self.modules_before = set(sys.modules)
        self.forbidden = []
        replacements = (
            patch.object(runtime.sandbox, 'abi', return_value=8),
            patch.object(runtime.sandbox, 'load_seccomp', return_value=None),
            patch.object(runtime.sandbox, 'cgroup_limits', return_value={
                'maxTasks': 32, 'memoryMaxBytes': 2147483648, 'path': '/fixture/cpu-unit'}),
            patch('qualification.qualify', return_value={'fixture': 'CPU-isolation-measurement-only'}),
            # The owned endpoint tool admits only the pinned stdlib interpreter (since 1bc4c3e); the
            # fixture's interpreter record models it, so its recipe check still runs against the capsule.
            patch.object(audio_encoding_endpoints, 'PYTHON_SHA256', self.cpu_record['sha256']),
            patch.object(gpu, 'host_fingerprint', return_value=copy.deepcopy(HOST)),
            patch.object(server, 'atomic', side_effect=AssertionError('Registry must not publish or rewrite state')),
            patch.object(server.Service, 'execute', side_effect=AssertionError('Registry must not execute')),
            patch.object(server.threading.Thread, 'start', side_effect=AssertionError('Registry must not start a thread')),
            patch.object(runtime.Runner, 'run', side_effect=AssertionError('Registry must not run an analyzer/probe')),
            patch.object(runtime.subprocess, 'Popen', side_effect=AssertionError('Registry must not spawn a process')),
            patch.object(runtime.subprocess, 'run', side_effect=AssertionError('Registry must not run a controller command')),
            patch.object(gpu, 'create_scope', side_effect=AssertionError('Registry must not create a GPU scope')),
            patch.object(gpu, 'device_records', side_effect=AssertionError('Unit registry must not inspect GPU devices')),
        )
        for replacement in replacements:
            mocked = replacement.start()
            self.addCleanup(replacement.stop)
            if getattr(mocked, 'side_effect', None) is not None:
                self.forbidden.append(mocked)
        environment = patch.dict(os.environ, {}, clear=False)
        environment.start()
        self.addCleanup(environment.stop)

    def tearDown(self):
        for forbidden in self.forbidden:
            forbidden.assert_not_called()
        imported = set(sys.modules) - self.modules_before
        self.assertFalse(any(name == 'torch' or name.startswith('torch.') for name in imported),
                         'Registry discovery imported a GPU model/runtime')

    def file(self, name, data):
        path = self.root / name
        path.write_bytes(data)
        path.chmod(0o600)
        return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}

    def write(self, path, value):
        path.write_text(protocol.canonical(value))
        path.chmod(0o600)

    def write_cpu_capsule(self):
        self.write(self.cpu_capsule, {'schema': 'forensics-tool-capsule/v1', 'tools': self.cpu_tools})

    def configure(self, mode):
        if mode == 'unprovisioned':
            os.environ.pop('FORENSICS_SPATIAL_CAPSULE', None)
        elif mode == 'missing':
            os.environ['FORENSICS_SPATIAL_CAPSULE'] = str(self.root / 'absent-spatial-environment.json')
        else:
            os.environ['FORENSICS_SPATIAL_CAPSULE'] = str(self.gpu_capsule)
            if mode == 'invalid':
                invalid = copy.deepcopy(self.gpu_data)
                invalid['prebuiltExtension']['sha256'] = 'f' * 64
                self.write(self.gpu_capsule, invalid)
            elif mode != 'valid':
                raise AssertionError('Unknown fixture mode')

    def qualification(self, implementation='b' * 64, environment='c' * 64):
        proof = probe()  # Existing full-profile probe unit fixture, not a new measurement.
        proof['runtime']['prebuiltExtensionSha256'] = self.gpu_record['sha256']
        return {'schema': 'forensic-gpu-qualification/v1',
                'attemptId': '19000000-0000-4000-8000-000000000001',
                'receiptSha256': 'd' * 64, 'resultManifestSha256': 'e' * 64,
                'implementationSha256': implementation, 'environmentSha256': environment,
                'profile': copy.deepcopy(protocol.GPU_PROFILE), 'host': copy.deepcopy(HOST), 'probe': proof}

    def start(self, mode, qualification=None):
        self.configure(mode)
        if qualification is not None:
            self.write(self.qualification_path, qualification)
        return server.Service(self.store, self.cpu_capsule)

    def start_matching(self, mutate=None):
        self.configure('valid')
        inventory = runtime.Inventory(self.cpu_capsule)
        self.assertIsNone(inventory.reason)
        self.assertIsInstance(inventory.gpu, gpu.SpatialEnvironment)
        self.assertIsNone(inventory.gpu.reason)
        self.assertEqual(inventory.gpu.tool, self.gpu_data)
        qualification = self.qualification(inventory.implementation, inventory.gpu.environment)
        if mutate is not None:
            mutate(qualification)
        self.write(self.qualification_path, qualification)
        return server.Service(self.store, self.cpu_capsule)

    def snapshot(self):
        return {str(path.relative_to(self.store)): (path.read_bytes(), path.stat().st_ino,
                                                   path.stat().st_mtime_ns, path.stat().st_ctime_ns)
                for path in self.store.rglob('*') if path.is_file()}

    def registry(self, service):
        before = self.snapshot()
        result = service.dispatch({'version': 1, 'action': 'registry'})
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(result['protocol'], 'forensics-service/v1')
        self.assertTrue(result['isolation']['available'])
        self.assertIsNone(result['isolation']['reason'])
        entries = {entry['id']: entry for entry in result['analyzers']}
        self.assertEqual(len(result['analyzers']), 30)  # +scene-geometry-localize, +gaussian-reconstruction, +learned-geometry (#18)
        self.assertEqual(set(entries), set(protocol.ANALYZERS))
        for name in CPU_ANALYZERS:
            entry = entries[name]
            self.assertTrue(entry['available'], name + ': ' + str(entry['reason']))
            self.assertIsNone(entry['reason'])
            self.assertEqual(entry['implementationSha256'], service.inventory.implementation)
            self.assertEqual(entry['environmentSha256'], service.inventory.environment)
            self.assertFalse(entry['resources']['gpu'])
            self.assertEqual(entry['capabilities']['maxTasks'], 32)
        return entries

    def gpu_unavailable(self, entries, *, probe_available=False):
        for name in FULL_GPU_ANALYZERS + (() if probe_available else ('spatial-runtime-probe',)):
            entry = entries[name]
            self.assertFalse(entry['available'], name)
            self.assertIsInstance(entry['reason'], str)
            self.assertTrue(entry['reason'].strip(), name)
            self.assertIsNone(entry['implementationSha256'])
            self.assertIsNone(entry['environmentSha256'])
        self.assertEqual(entries['spatial-runtime-probe']['available'], probe_available)

    def test_00_real_service_registry_with_missing_tool_and_historical_qualification_keeps_cpu_available(self):
        qualification = self.qualification()
        service = self.start('missing', qualification)
        self.assertIsInstance(service.inventory, runtime.Inventory)
        self.assertIsInstance(service.inventory.gpu, gpu.SpatialEnvironment)
        self.assertIsNone(service.inventory.gpu.tool)
        self.assertTrue(service.inventory.gpu.reason)
        self.assertEqual(service.inventory.gpu.qualification, qualification)
        # Before the fix, real dispatch -> Inventory.registry -> qualified ->
        # validate_entropy_proof reaches tool.get on None at this exact seam.
        entries = self.registry(service)
        self.gpu_unavailable(entries)
        self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))
        self.assertEqual(runtime.read_json(self.qualification_path), qualification)

    def test_unprovisioned_gpu_without_historical_qualification_preserves_all_cpu_entries(self):
        service = self.start('unprovisioned')
        self.assertIsNone(service.inventory.gpu.tool)
        self.assertIsNone(service.inventory.gpu.qualification)
        self.gpu_unavailable(self.registry(service))
        self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))
        self.assertFalse(self.qualification_path.exists())

    def test_unprovisioned_gpu_with_historical_qualification_is_not_inherited(self):
        service = self.start('unprovisioned', self.qualification())
        self.assertIsNone(service.inventory.gpu.tool)
        self.gpu_unavailable(self.registry(service))
        self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))

    def test_invalid_gpu_file_inventory_with_historical_qualification_keeps_cpu_available(self):
        qualification = self.qualification()
        service = self.start('invalid', qualification)
        self.assertIsNone(service.inventory.gpu.tool)
        self.assertIsNone(service.inventory.gpu.environment)
        self.assertIn('missing/changed', service.inventory.gpu.reason)
        self.gpu_unavailable(self.registry(service))
        self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))
        self.assertEqual(runtime.read_json(self.qualification_path), qualification)

    def test_present_valid_gpu_tool_rejects_source_or_environment_mismatch(self):
        for key in ('implementationSha256', 'environmentSha256'):
            with self.subTest(key=key):
                service = self.start_matching(lambda value: value.update({key: 'f' * 64}))
                self.assertIsNotNone(service.inventory.gpu.tool)
                self.assertIsNone(service.inventory.gpu.reason)
                self.gpu_unavailable(self.registry(service), probe_available=True)
                self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))

    def test_matching_valid_existing_probe_fixture_preserves_full_qualification_checks(self):
        service = self.start_matching()
        entries = self.registry(service)
        self.assertTrue(service.inventory.gpu.qualified(service.inventory.implementation))
        # The full-profile qualification governs these three, protocol.GPU_ANALYZERS when this test was
        # written (80b1b27). research-scene-render, added to it by 3f65d70, is served only when research
        # rendering is explicitly enabled and has its own admission (test_research_scene.py).
        for name in FULL_GPU_ANALYZERS + ('spatial-runtime-probe',):
            entry = entries[name]
            self.assertTrue(entry['available'], name)
            self.assertIsNone(entry['reason'])
            self.assertEqual(entry['implementationSha256'], service.inventory.implementation)
            self.assertEqual(entry['environmentSha256'], service.inventory.gpu.environment)
            self.assertTrue(entry['resources']['gpu'])
            self.assertEqual(entry['resources']['gpuProfile'], protocol.GPU_PROFILE)

    def test_tampered_qualification_cannot_enable_gpu_or_block_cpu_discovery(self):
        mutations = (
            ('missing proof', lambda value: value.pop('probe')),
            ('failed proof', lambda value: value['probe'].update(success=False)),
            ('hostile check', lambda value: value['probe']['checks'].update(networkDenied=False)),
            ('entropy check', lambda value: value['probe']['entropy']['checks'].update(devMemDenied=False)),
            ('extension identity', lambda value: value['probe']['runtime'].update(prebuiltExtensionSha256='f' * 64)),
            ('CPU affinity', lambda value: value['probe']['runtime'].update(cpuAffinity=[0])),
            ('reference proof', lambda value: value['probe']['reference'].update(success=False)),
            ('v2 implementation', lambda value: value['probe']['v2Implementation'].update(spatialGpuChildSha256='f' * 64)),
            ('v2 operation', lambda value: value['probe']['v2Probe']['operations'].update(gb10Visible=False)),
            ('GPU profile', lambda value: value['profile'].update(maxTasks=999)),
            ('host identity', lambda value: value.update(host={'fixture': 'different-host'})),
        )
        for name, mutate in mutations:
            with self.subTest(name=name):
                service = self.start_matching(mutate)
                self.gpu_unavailable(self.registry(service), probe_available=True)
                self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))

    def test_unusable_tool_reason_cannot_keep_a_previous_matching_qualification_available(self):
        service = self.start_matching()
        service.inventory.gpu.reason = 'Current GPU inventory is unusable'
        self.gpu_unavailable(self.registry(service))
        self.assertFalse(service.inventory.gpu.qualified(service.inventory.implementation))

    def test_cpu_tool_requirements_remain_individual_instead_of_blanket_readiness(self):
        self.cpu_tools.pop('exiftool')
        self.write_cpu_capsule()
        service = self.start('missing', self.qualification())
        result = service.dispatch({'version': 1, 'action': 'registry'})
        entries = {entry['id']: entry for entry in result['analyzers']}
        self.assertFalse(entries['metadata']['available'])
        self.assertEqual(entries['metadata']['reason'], 'Pinned tool unavailable')
        # Photo normalization reads orientation and focal length with the same pinned exiftool.
        self.assertFalse(entries['photo-normalization']['available'])
        self.assertEqual(entries['photo-normalization']['reason'], 'Pinned tool unavailable')
        for name in CPU_ANALYZERS:
            if name not in ('metadata', 'photo-normalization'):
                self.assertTrue(entries[name]['available'], name)
        self.gpu_unavailable(entries)


if __name__ == '__main__':
    unittest.main()
