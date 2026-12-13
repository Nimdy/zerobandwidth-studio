"""CPU-only research admission, input boundaries and existing Runner dispatch."""
import copy
import json
import math
import os
import pathlib
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol
import research_scene as scene
import runtime
import spatial_candidate_driver as driver
import spatial_candidate_scene as legacy


def params(split='train'):
    return {'version': scene.VERSION, 'sceneId': scene.SCENE_ID, 'checkpointSha256': scene.CHECKPOINT_SHA,
            'configSha256': scene.CONFIG_SHA, 'sourceCameraId': split + ':r_0', 'cameraMetadataSha256': scene.CAMERA_SHAS[split],
            'camera': {'width': 512, 'height': 512, 'K': [700, 0, 256, 0, 700, 256, 0, 0, 1],
                       'w2c': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 4, 0, 0, 0, 1]}}


class Parameters(unittest.TestCase):
    def test_one_fixed_scene_and_finite_bounded_rigid_view(self):
        for split in scene.CAMERA_SHAS:
            self.assertEqual(scene.parameters(params(split))['sourceCameraId'], split + ':r_0')
        for mutate in (lambda p: p.update(checkpointSha256='a' * 64), lambda p: p.update(configSha256='b' * 64),
                       lambda p: p.update(sceneId='/tmp/anything'), lambda p: p.update(script='/bin/sh'),
                       lambda p: p.update(sourceCameraId='train:r_100'), lambda p: p.update(sourceCameraId='test:r_200'),
                       lambda p: p['camera'].update(width=801), lambda p: p['camera'].update(height=63),
                       lambda p: p['camera']['w2c'].__setitem__(0, 2), lambda p: p['camera']['w2c'].__setitem__(0, -1),
                       lambda p: p['camera']['w2c'].__setitem__(11, 100), lambda p: p['camera']['K'].__setitem__(0, math.nan)):
            value = params(); mutate(value)
            with self.subTest(value=value), self.assertRaises(protocol.Refusal): scene.parameters(value)

    def test_protocol_disabled_by_default_and_no_caller_inputs(self):
        request = {'version': 1, 'action': 'execute', 'attemptId': '00000000-0000-4000-8000-000000000001',
            'leaseToken': '0123456789abcdef', 'specSha256': 'a' * 64,
            'analyzer': {'id': scene.ACTION, 'version': '1', 'implementationSha256': 'b' * 64, 'environmentSha256': 'c' * 64},
            'inputs': [], 'parameters': params(), 'resources': protocol.resources(scene.ACTION)}
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(protocol.Refusal, 'disabled'): protocol.request(request)
            self.assertEqual(protocol.request(request, allow_disabled_research=True), request)
        with patch.dict(os.environ, {'FORENSICS_RESEARCH_SCENES': scene.ENABLE_VALUE}):
            self.assertEqual(protocol.request(request), request)
            request['inputs'] = [{'path': '/tmp/not-registered'}]
            with self.assertRaises(protocol.Refusal): protocol.request(request)
        self.assertEqual(protocol.resources(scene.ACTION), protocol.resources('spatial-render'))
        self.assertNotIn(scene.ACTION, protocol.ANALYZERS)
        self.assertEqual(legacy.ACTIONS, ('gaussian-train', 'spatial-render'))

    def test_source_calibration_is_from_selected_hashed_camera_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / 'cameras.json'
            data = {'camera_angle_x': .7, 'frames': [{'file_path': './train/r_' + str(i)} for i in range(100)]}
            path.write_text(json.dumps(data)); record = scene.file_record(path, 1024 * 1024)
            value = params(); f = 512 / (2 * math.tan(.7 / 2)); value['camera']['K'][0] = value['camera']['K'][4] = f
            value['cameraMetadataSha256'] = record['sha256']
            with patch.dict(scene.CAMERA_SHAS, {'train': record['sha256']}):
                self.assertEqual(scene.verify_source_camera(value, record)['file_path'], './train/r_0')
                value['camera']['K'][0] += 1
                with self.assertRaisesRegex(protocol.Refusal, 'calibration'): scene.verify_source_camera(value, record)


class Admission(unittest.TestCase):
    def fixture(self):
        gpu = types.SimpleNamespace(reason=None, environment='b' * 64, tool={'probePurpose': 'gsplat-bootstrap/v1', 'candidateRuntime': {'pinned': True}}, unchanged=lambda: None)
        host = {'frozen-host': True}; implementation = 'a' * 64
        return gpu, host, implementation

    def test_fresh_source_host_model_admission_never_borrows_ordinary_qualification(self):
        gpu, host, implementation = self.fixture()
        with patch.object(scene, 'verify_admission_archive'):
            gpu.research_admission = scene.admission_document(gpu, implementation, host)
        self.assertFalse(scene.admission_valid(gpu, implementation, host, opt_in=False))
        self.assertTrue(scene.admission_valid(gpu, implementation, host, opt_in=True))
        for field, bad in (('checkpointSha256', 'a' * 64), ('implementationSha256', 'b' * 64),
                           ('environmentSha256', 'c' * 64), ('host', {}), ('scientificQualification', True)):
            old = gpu.research_admission[field]; gpu.research_admission[field] = bad
            with self.subTest(field=field): self.assertFalse(scene.admission_valid(gpu, implementation, host, opt_in=True))
            gpu.research_admission[field] = old
        gpu.research_admission['sources']['reference_reconstruction/gaussian_model.py']['sha256'] = 'f' * 64
        self.assertFalse(scene.admission_valid(gpu, implementation, host, opt_in=True))

    def test_runtime_refuses_before_child_and_uses_existing_owner_when_admitted(self):
        gpu = types.SimpleNamespace(research_admitted=lambda _: False)
        runner = types.SimpleNamespace(request={'analyzer': {'id': scene.ACTION}}, inventory=types.SimpleNamespace(gpu=gpu, implementation='a' * 64))
        with patch.object(driver, 'run_candidate_command', side_effect=AssertionError('must remain gated')):
            with self.assertRaisesRegex(protocol.Refusal, 'fresh'): runtime.Runner.run_gpu_command(runner, {}, {}, [], None, [], None, None, [], 1, 'spatial_gpu')
        gpu.research_admitted = lambda _: True
        with patch.object(driver, 'run_candidate_command', return_value='same-owner') as called:
            self.assertEqual(runtime.Runner.run_gpu_command(runner, {}, {}, [], None, [], None, None, [], 1, 'spatial_gpu'), 'same-owner')
            self.assertEqual(called.call_count, 1)

    def test_registry_omits_research_by_default_without_changing_ordinary_analyzers(self):
        inventory = runtime.Inventory.__new__(runtime.Inventory)
        inventory.reason = None; inventory.implementation = 'a' * 64; inventory.environment = 'b' * 64; inventory.tools = {}
        inventory.gpu = types.SimpleNamespace(tool={}, reason='not installed', environment=None,
            qualified=lambda _: False, research_admitted=lambda _: False, research_admission=None)
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(tuple(x['id'] for x in inventory.registry()['analyzers']), protocol.ANALYZERS)
        with patch.dict(os.environ, {'FORENSICS_RESEARCH_SCENES': scene.ENABLE_VALUE}):
            offered = inventory.registry()['analyzers']
            self.assertEqual(tuple(x['id'] for x in offered[:-1]), protocol.ANALYZERS)
            self.assertEqual(offered[-1]['id'], scene.ACTION); self.assertFalse(offered[-1]['available'])

    def test_canonical_admission_persists_exact_generated_declaration_and_refuses_replacement(self):
        import server
        gpu, host, implementation = self.fixture()
        with tempfile.TemporaryDirectory() as tmp:
            service = server.Service.__new__(server.Service)
            service.root = pathlib.Path(tmp); service.lock = threading.RLock(); service.active = None
            service.inventory = types.SimpleNamespace(gpu=gpu, implementation=implementation, reason=None, unchanged=lambda: None)
            service.admission_store = types.SimpleNamespace(select=lambda *args: None)
            request = {'version': 1, 'action': 'admit-research-scene', 'sceneId': scene.SCENE_ID,
                       'checkpointSha256': scene.CHECKPOINT_SHA, 'configSha256': scene.CONFIG_SHA}
            with patch.dict(os.environ, {'FORENSICS_RESEARCH_SCENES': scene.ENABLE_VALUE}), \
                    patch('spatial_gpu_runtime.host_fingerprint', return_value=host), patch.object(scene, 'verify_admission_archive'):
                reply = service.dispatch(request)
                path = service.root / 'research-scene-admission.json'
                self.assertEqual(json.loads(path.read_bytes()), reply['admission'])
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertFalse(reply['scientificQualification'])
                self.assertEqual(service.dispatch(request), reply)
                service.active = 'another-existing-attempt'
                with self.assertRaisesRegex(protocol.Refusal, 'idle'): service.dispatch(request)
                service.active = None
                changed = json.loads(path.read_bytes()); changed['checkpointSha256'] = 'f' * 64
                path.write_text(json.dumps(changed))
                with self.assertRaisesRegex(protocol.Refusal, 'differs'): service.dispatch(request)
                self.assertEqual(json.loads(path.read_bytes()), changed)
            with patch.dict(os.environ, {}, clear=True):
                with self.assertRaisesRegex(protocol.Refusal, 'disabled'): service.dispatch(request)


class Files(unittest.TestCase):
    def test_historical_archive_reader_refuses_alias_mutation_and_unbounded_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp); original = root / 'original'; original.write_bytes(b'retained')
            before = original.read_bytes(); record = scene.file_record(original, 32)
            self.assertEqual(original.read_bytes(), before)
            link = root / 'alias'; link.symlink_to(original)
            with self.assertRaises(protocol.Refusal): scene.file_record(link, 32)
            with self.assertRaises(protocol.Refusal): scene.file_record(original, 2)
            original.write_bytes(b'changed')
            with self.assertRaises(protocol.Refusal): scene.file_record(original, 32, record['sha256'])

    def test_offline_capsule_freeze_preserves_native_authority_and_never_overwrites(self):
        import research_scene_cli as cli
        from spatial_gpu_runtime import entropy_dependency
        root = pathlib.Path(scene.__file__).absolute().parent
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp); native = base / 'native.so'; native.write_bytes(b'pinned-native-runtime')
            record = scene.file_record(native, 4096)
            cache = base / 'disabled-cache'; cache.mkdir(mode=0o700); st = cache.stat()
            sources = [{'name': p.name, **{k: v for k, v in scene.file_record(p, 1024 * 1024).items() if k != 'path'}}
                       for p in sorted((root / 'candidate').glob('*.py'))]
            baseline = {'schema': 'forensics-spatial-environment/v1', 'qualifiedGpuAnalyzer': False,
                'probePurpose': 'gsplat-bootstrap/v1', 'candidateRuntime': {'schema': 'forensic-candidate-runtime/v1', 'root': str(root / 'candidate'), 'sources': sources},
                'executable': record, 'prebuiltExtension': record,
                'script': scene.file_record(root / 'spatial_gpu_child.py', 1024 * 1024),
                'probeScript': scene.file_record(root / 'spatial_gsplat_probe.py', 1024 * 1024),
                'referenceProbe': scene.file_record(root / 'spatial_gpu_reference_probe.py', 1024 * 1024),
                'denialProbeHelpers': scene.file_record(root / 'spatial_gpu_probe.py', 1024 * 1024),
                'readFiles': [record, scene.file_record(root / 'protocol.py', 1024 * 1024)], 'directoryFiles': [], 'readDirs': [str(cache)],
                'runtimeCacheDirectory': {'path': str(cache), 'device': st.st_dev, 'inode': st.st_ino, 'uid': st.st_uid, 'mode': 0o700, 'empty': True},
                'runtimeEntropy': entropy_dependency(),
                'gsplatIdentity': {'schema': 'forensic-gsplat-identity/v1', 'version': '1.6.0',
                    'sourceCommit': '512d366b67073d77ca099ede742683c165dfc23b', 'wheelSha256': 'a' * 64,
                    'installedManifestSha256': 'b' * 64, 'prebuiltExtensionSha256': record['sha256']},
                'unchanged-profile-and-devices': {'deviceMemoryBudgetBytes': 8 * 1024 ** 3, 'devices': ['/dev/nvidia0', '/dev/nvidiactl', '/dev/nvidia-uvm']}}
            original = base / 'original.json'; original.write_text(json.dumps(baseline)); before = original.read_bytes()
            target = base / 'prepared.json'; proof = cli.prepare_capsule(original, target)
            self.assertFalse(proof['activated']); self.assertFalse(proof['gpuExecution'])
            self.assertEqual(json.loads(target.read_bytes()), baseline)
            self.assertEqual(original.read_bytes(), before); self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError): cli.prepare_capsule(original, target)
            altered = copy.deepcopy(baseline)
            next(row for row in altered['candidateRuntime']['sources'] if row['name'] == 'candidate_filter.py')['sha256'] = 'f' * 64
            unrelated = base / 'unrelated-candidate.json'; unrelated.write_text(json.dumps(altered))
            with self.assertRaisesRegex(protocol.Refusal, 'Unrelated'): cli.prepare_capsule(unrelated, base / 'unrelated-refused.json')
            self.assertFalse((base / 'unrelated-refused.json').exists())
            native.write_bytes(b'changed-native-runtime')
            with self.assertRaisesRegex(protocol.Refusal, 'dependency'): cli.prepare_capsule(original, base / 'refused.json')
            self.assertFalse((base / 'refused.json').exists())


if __name__ == '__main__': unittest.main(verbosity=2)
