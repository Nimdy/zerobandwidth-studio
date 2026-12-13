"""Tests for the DA3-BASE provider's import guard and its pre/post-processing. No torch, no network, no forward pass:
a stub stands in for the network. Run on the DGX Spark with an interpreter that has NumPy and Pillow:
    $FORENSICS_TEST_PYTHON -I -B forensics-server/providers/da3_base/test_da3_provider.py
Prints one JSON line {ran, skipped, results{name: ok | FAIL...}}; tests/da3-base-provider.test.mjs asserts each name.
Guard scenarios run in a fresh interpreter each, so one scenario's imports never leak into another's audit.
"""
import hashlib
import json
import math
import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import numpy as np  # noqa: E402

import da3_provider as dp  # noqa: E402
import import_guard as ig  # noqa: E402
import static_closure  # noqa: E402

REV = 'f4a6c9b3c95e41c82048423d3493a81ec3fa810e'
ALLOWLIST = HERE / 'allowlist.json'

DRIVER = textwrap.dedent('''
    import json, sys, importlib.util
    provider, plants, scenario = sys.argv[1], sys.argv[2], sys.argv[3]
    sys.path.insert(0, provider)
    sys.path.insert(0, plants)
    import import_guard
    out = {}
    if scenario == 'late':
        import plyfile  # loaded BEFORE the guard
        try:
            import_guard.install(import_guard.load_allowlist(provider + '/allowlist.json'))
            out['installed'] = True
        except import_guard.GuardRefusal as e:
            out['installed'] = False
            out['refusal'] = str(e)
        print(json.dumps(out)); sys.exit(0)
    guard = import_guard.install(import_guard.load_allowlist(provider + '/allowlist.json'))
    if scenario.startswith('import:'):
        name = scenario.split(':', 1)[1]
        try:
            try:
                __import__(name)
                out['escaped'] = None
            except ImportError as e:  # an upstream-style fallback: must NOT swallow a restricted import
                out['escaped'] = 'swallowed-by-except-ImportError'
        except Exception as e:
            out['escaped'] = type(e).__name__
    elif scenario == 'by-file':
        spec = importlib.util.spec_from_file_location('innocent_name', plants + '/depth_anything_3/utils/pose_align.py')
        module = importlib.util.module_from_spec(spec)
        sys.modules['innocent_name'] = module
        spec.loader.exec_module(module)
    host = None
    if scenario in ('host', 'host-clean', 'nohost'):
        # The governed job's own code: one file named exactly, one per-attempt directory whose direct children count.
        import pathlib
        root = pathlib.Path(plants) / 'candidate-attempt'
        named = pathlib.Path(plants) / 'verified' / 'job_by_file.py'
        loads = {'job_by_root': root / 'job_by_root.py', 'job_by_file': named}
        if scenario == 'host' or scenario == 'nohost':
            loads.update({'job_nested': root / 'nested' / 'job_nested.py',
                          'depth_anything_3.host_lookalike': root / 'host_lookalike.py', 'plyfile': root / 'plyfile.py'})
        for name, path in loads.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('VALUE = 1\\n')
            spec = importlib.util.spec_from_file_location(name, str(path))
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            spec.loader.exec_module(module)
        if scenario != 'nohost':
            host = {'roots': [str(root)], 'files': [str(named)]}
    a = import_guard.audit(guard, host=host) if host is not None else import_guard.audit(guard)
    out['verdict'] = a['verdict']
    out['violations'] = a['violations']
    out['loadedHostModules'] = a.get('loadedHostModules')
    print(json.dumps(out))
''')

PLANTED = ['evo', 'plyfile', 'depth_anything_3.api', 'depth_anything_3.utils.export', 'depth_anything_3.utils.pose_align',
           'depth_anything_3.utils.gsply_helpers']


def plant(root: pathlib.Path, marker_dir: pathlib.Path):
    """Restricted look-alikes that leave a marker file if their code ever executes."""
    files = {
        'evo/__init__.py': 'evo', 'plyfile.py': 'plyfile', 'depth_anything_3/api.py': 'api',
        'depth_anything_3/utils/export/__init__.py': 'export', 'depth_anything_3/utils/pose_align.py': 'pose_align',
        'depth_anything_3/utils/gsply_helpers.py': 'gsply_helpers', 'depth_anything_3/model/gs_adapter.py': 'gs_adapter',
        'unreviewed_helper/__init__.py': 'unreviewed_helper',
    }
    for rel, tag in files.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text('open(%r, "w").write("executed")\n' % str(marker_dir / tag))


def run_driver(scenario: str):
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        plants, markers = tmp / 'plants', tmp / 'markers'
        markers.mkdir()
        plant(plants, markers)
        script = tmp / 'driver.py'
        script.write_text(DRIVER)
        r = subprocess.run([sys.executable, '-I', '-B', str(script), str(HERE), str(plants), scenario],
                           capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise AssertionError('driver failed: %s %s' % (r.stdout, r.stderr))
        out = json.loads(r.stdout.strip().splitlines()[-1])
        out['executed'] = sorted(p.name for p in markers.iterdir())
        return out


# --------------------------------------------------------------------------------------------- synthetic network

W, H = 640, 480
PW, PH = 504, 378
FX_P, FY_P = 400.0, 401.0
PLANE_N, PLANE_D = np.array([0.1, -0.2, 1.0]), 3.0


def k_proc():
    return np.array([[FX_P, 0, PW / 2], [0, FY_P, PH / 2], [0, 0, 1.0]])


def plane_depth(K, width, height, centre_offset):
    """camera-z of the plane n.X = d seen through K; pixel centres at index + centre_offset."""
    vs, us = np.mgrid[0:height, 0:width].astype(float)
    rays = np.stack([(us + centre_offset - K[0, 2]) / K[0, 0], (vs + centre_offset - K[1, 2]) / K[1, 1], np.ones_like(us)], -1)
    return PLANE_D / (rays @ PLANE_N)


def rot(axis, angle):
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + math.sin(angle) * K + (1 - math.cos(angle)) * K @ K


class StubNetwork:
    """Stands in for DA3: records its calls and returns plane depth at processed size (DA3's corner-origin K)."""

    def __init__(self, n):
        self.n, self.calls = n, []

    def __call__(self, batch):
        self.calls.append(batch.shape)
        depth = np.stack([plane_depth(k_proc(), PW, PH, 0.5)] * self.n).astype(np.float32)
        ext = np.stack([np.hstack([rot([0, 1, 0], 0.1 * i), np.array([[0.1 * i], [0.0], [0.02 * i]])]) for i in range(self.n)])
        return {'depth': depth[..., None], 'conf': np.full((self.n, PH, PW), 2.5, np.float32),
                'extrinsics': ext.astype(np.float32), 'intrinsics': np.stack([k_proc()] * self.n).astype(np.float32)}


class StubDA3:
    """A NumPy stand-in with DepthAnything3Net's routing, called the way `da3_provider.run_network` calls the real one.

    Parameters carry checkpoint names. The auxiliary projection (`head.scratch.output_conv2_aux.*`, which holds the
    six absent tensors) feeds only `ray` and `ray_conf` (model/dualdpt.py:250-263). Every other parameter feeds depth,
    confidence and the camera decoder. With `use_ray_pose=False` the camera decoder makes the cameras and the ray
    outputs are deleted (model/da3.py:141-144, 215-221). With `use_ray_pose=True` the cameras come from the ray
    (model/da3.py:181-203). `infer_gs` and exported feature layers add outputs (model/da3.py:145-151)."""

    def __init__(self, absent_value):
        self.params = {'backbone.norm.weight': 1.1, 'head.scratch.output_conv2.0.weight': 0.7,
                       'head.scratch.output_conv2.2.bias': 0.1, 'cam_dec.fc.weight': 0.3}
        for name in dp.KNOWN_ABSENT:
            self.params[name] = absent_value
        self.last_ray = None

    def __call__(self, x, extrinsics, intrinsics, *, export_feat_layers, infer_gs, use_ray_pose, ref_view_strategy):
        x = np.asarray(x, np.float64)
        n, h, w = x.shape[1], x.shape[-2], x.shape[-1]
        aux = sum(v for k, v in self.params.items() if k.startswith(dp.AUX_PROJECTION_PREFIX))
        main = sum(v for k, v in self.params.items() if not k.startswith(dp.AUX_PROJECTION_PREFIX))
        feats = np.tanh(x.mean(axis=2) * self.params['backbone.norm.weight'])           # (1, n, h, w)
        if extrinsics is not None:
            feats = feats + 0.01 * np.asarray(extrinsics).sum()
        out = {'depth': 2.0 + 0.5 * np.tanh(main * feats), 'depth_conf': 1.0 + np.exp(np.tanh(main * feats)),
               'ray': aux * np.stack([feats] * 6, axis=2), 'ray_conf': 1.0 + np.abs(aux) * np.abs(feats)}
        self.last_ray = hashlib.sha256(out['ray'].tobytes()).hexdigest()
        K = np.array([[0.9 * w, 0, w / 2], [0, 0.9 * w, h / 2], [0, 0, 1.0]])
        if use_ray_pose:
            angle = 0.05 * np.tanh(out['ray'].mean())
            cam = [np.hstack([rot([0, 1, 0], angle * i), [[0.1 * i], [0.0], [0.0]]]) for i in range(n)]
            K = K * np.array([[1 + 0.1 * np.tanh(out['ray_conf'].mean()), 1, 1], [1, 1, 1], [1, 1, 1]])
            del out['ray'], out['ray_conf']
        else:
            tx = 0.1 * np.tanh(self.params['cam_dec.fc.weight'] * main * feats.mean())
            cam = [np.hstack([rot([0, 1, 0], 0.02 * i), [[tx * i], [0.0], [0.0]]]) for i in range(n)]
            del out['ray'], out['ray_conf']
        out['extrinsics'] = np.array(cam)[None]
        out['intrinsics'] = np.array([K] * n)[None]
        if infer_gs:
            out['gaussians'] = out['depth'] * (1 + aux)
        out['aux'] = {'feat_layer_%d' % i: feats for i in export_feat_layers}
        return out


def stub_infer(stub):
    return lambda batch: dp.run_network(stub, batch[None], lambda a: np.asarray(a[0], np.float32))


def views(n=3):
    rng = np.random.default_rng(1)
    return [({'key': '%d.000000' % (100 + i), 'file': 'inputs/rgb/%d.png' % i, 'sha256': '0' * 64},
             rng.integers(0, 256, (H, W, 3), dtype=np.uint8)) for i in range(n)]


def plan_doc(files=None, held=()):
    files = files or {'%d.000000' % (100 + i): 'inputs/rgb/%d.png' % i for i in range(2)}
    entries = [{'index': i, 'key': k, 'timestamp': k, 'file': f, 'sha256': 'x'} for i, (k, f) in enumerate(files.items())]
    return {'sets': {'sparse2': entries}, 'heldOut': [{'index': 99, 'key': k, 'file': 'inputs/rgb/h.png', 'sha256': 'x'} for k in held],
            'arms': {'A': {'name': 'images only'},
                     'B': {'name': 'calibrated', 'calibration': {'params': [517.3, 516.5, 318.6, 255.3]}}}}


class Guard(unittest.TestCase):
    def test_guard_refuses_planted_deny_listed_imports(self):
        for name in PLANTED:
            out = run_driver('import:' + name)
            self.assertEqual(out['escaped'], 'RestrictedImport', name)  # not swallowed by `except ImportError`
            self.assertEqual(out['executed'], [], name)                  # the planted code never ran
            self.assertEqual(out['verdict'], 'refused', name)
            self.assertTrue(any('attempted and refused' in v['reason'] for v in out['violations']), name)

    def test_unexpected_module_refuses_the_run(self):
        control = run_driver('none')
        self.assertEqual(control['verdict'], 'allowed', control['violations'])
        out = run_driver('import:unreviewed_helper')
        self.assertIsNone(out['escaped'])
        self.assertEqual(out['executed'], ['unreviewed_helper'])
        self.assertEqual(out['verdict'], 'refused')
        self.assertIn({'module': 'unreviewed_helper', 'reason': 'outside the reviewed allow-list'}, out['violations'])

    def test_da3_module_outside_the_reviewed_closure_is_refused(self):
        out = run_driver('import:depth_anything_3.model.gs_adapter')
        self.assertEqual(out['escaped'], 'RestrictedImport')
        self.assertEqual(out['executed'], [])
        self.assertEqual(out['verdict'], 'refused')

    def test_denied_file_loaded_under_another_name_refuses(self):
        out = run_driver('by-file')
        self.assertEqual(out['verdict'], 'refused')
        self.assertTrue(any(v['module'] == 'innocent_name' and 'deny-listed source depth_anything_3.utils.pose_align' in v['reason']
                            for v in out['violations']), out['violations'])

    def test_guard_installed_after_a_restricted_import_refuses(self):
        out = run_driver('late')
        self.assertFalse(out['installed'])
        self.assertIn('plyfile', out['refusal'])

    def test_host_scope_is_by_file_and_never_covers_da3_or_denied(self):
        clean = run_driver('host-clean')
        self.assertEqual(clean['verdict'], 'allowed', clean['violations'])
        self.assertEqual(clean['loadedHostModules'], ['job_by_file', 'job_by_root'])
        without = run_driver('nohost')  # the same code without a host scope is refused
        flagged = {v['module'] for v in without['violations']}
        self.assertTrue({'job_by_root', 'job_by_file'} <= flagged, without['violations'])
        out = run_driver('host')
        self.assertEqual(out['verdict'], 'refused')
        self.assertEqual(out['loadedHostModules'], ['job_by_file', 'job_by_root'])
        flagged = {v['module'] for v in out['violations']}
        self.assertNotIn('job_by_root', flagged)
        self.assertNotIn('job_by_file', flagged)
        self.assertIn('job_nested', flagged)                          # only direct children of a host root
        self.assertIn('depth_anything_3.host_lookalike', flagged)     # a DA3 name is never host, wherever it lives
        self.assertIn({'module': 'plyfile', 'reason': 'deny-listed module is loaded'}, out['violations'])
        with self.assertRaises(ig.GuardRefusal):
            ig._host_classifier({'roots': []})

    def test_allowlist_naming_a_denied_module_is_refused(self):
        value = json.loads(ALLOWLIST.read_text())
        value['thirdParty']['evo'] = {'distribution': 'evo', 'licence': 'GPL-3.0'}
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
            json.dump(value, f)
        with self.assertRaises(ig.GuardRefusal):
            ig.load_allowlist(f.name)
        pathlib.Path(f.name).unlink()
        shipped = ig.load_allowlist(ALLOWLIST)
        self.assertFalse(any(ig.denied(n) for n in shipped['da3Modules']))
        self.assertNotIn('depth_anything_3.api', shipped['da3Modules'])

    def test_static_closure_follows_function_and_try_imports(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp)
            pkg = src / 'depth_anything_3'
            (pkg / 'model').mkdir(parents=True)
            (pkg / 'utils').mkdir()
            (pkg / 'model' / '__init__.py').write_text('# Licensed under the Apache License, Version 2.0\n')
            (pkg / 'model' / 'da3.py').write_text('import torch\nfrom depth_anything_3.utils.a import f\n')
            (pkg / 'utils' / 'a.py').write_text('try:\n    import fancy\nexcept ImportError:\n    pass\n'
                                                'def f():\n    from . import b\n    import gpl_thing\n')
            (pkg / 'utils' / 'b.py').write_text('import numpy\n')
            result = static_closure.trace(src, start=('depth_anything_3.model.da3',))
        self.assertIn('depth_anything_3.utils.b', result['modules'])
        self.assertEqual(sorted(result['externalTopLevel']), ['fancy', 'gpl_thing', 'numpy', 'torch'])
        self.assertEqual(result['externalTopLevel']['gpl_thing'][0]['context'], 'function')
        self.assertEqual(result['externalTopLevel']['fancy'][0]['context'], 'module-try')
        self.assertEqual(result['modules']['depth_anything_3.model']['header']['licences'], ['Apache-2.0'])


class Provider(unittest.TestCase):
    def test_processing_size_follows_the_documented_rule(self):
        self.assertEqual(dp.processing_size(640, 480), (504, 378))
        self.assertEqual(dp.processing_size(1920, 1080), (504, 280))
        self.assertEqual(dp.processing_size(480, 640), (378, 504))
        self.assertEqual(dp.processing_size(504, 504), (504, 504))

    def test_stub_network_output_is_recon_eval_v1_with_labels(self):
        vs = views(3)
        stub = StubNetwork(3)
        doc, arrays, digest, geometry = dp.reconstruct(vs, stub, revision=REV, condition='A', set_name='sparse4')
        self.assertNotIn('torch', sys.modules)
        self.assertEqual(stub.calls, [(3, 3, PH, PW)])
        self.assertEqual(geometry['processedSize'], [PW, PH])
        with tempfile.TemporaryDirectory() as tmp:
            written = dp.write_outputs(tmp, doc, arrays, {'wallSeconds': 1.0, 'peakRssBytes': 1, 'peakDeviceBytes': None, 'exitCode': 0, 'source': 'test'})
            raw = (pathlib.Path(tmp) / 'reconstruction.json').read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), written['reconstructionSha256'])
            back = json.loads(raw)
            self.assertEqual(back['schema'], 'recon-eval-reconstruction/v1')
            self.assertEqual(back['methodId'], 'learned-estimate/da3-base@' + REV)
            self.assertEqual(back['scale'], 'relative')
            self.assertIn('relative scale', back['scaleSource'])
            self.assertEqual(back['inputFrames'], [e['key'] for e, _ in vs])
            self.assertEqual(back['sourceSha256'], digest)
            self.assertEqual(back['runRecord']['exitCode'], 0)
            (model,) = back['models']
            self.assertTrue(model['primary'])
            self.assertIsNone(model['points'])
            for frame in model['frames']:
                self.assertEqual(frame['role'], 'input')
                self.assertEqual(frame['camera']['model'], 'PINHOLE')
                self.assertEqual((frame['camera']['width'], frame['camera']['height']), (W, H))
                self.assertEqual(len(frame['camera']['params']), 4)
                self.assertEqual(frame['confidence']['label'], 'model output, not a calibrated probability')
                self.assertEqual(frame['depth']['kind'], 'camera-z')
                R = np.asarray(frame['worldToCameraR'])
                self.assertTrue(np.allclose(R @ R.T, np.eye(3), atol=1e-6) and abs(np.linalg.det(R) - 1) < 1e-6)
                depth = np.load(pathlib.Path(tmp) / frame['depth']['path'], allow_pickle=False)
                conf = np.load(pathlib.Path(tmp) / frame['confidence']['path'], allow_pickle=False)
                self.assertEqual(depth.shape, (H, W))
                self.assertEqual(conf.shape, (H, W))
            with self.assertRaises(dp.ProviderRefusal):
                dp.write_outputs(tmp, doc, arrays)

    def test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors(self):
        vs = views(2)
        seen = {}
        for label, value in (('init', 1.0), ('zeros', 0.0), ('large', 1e3)):
            stub = StubDA3(value)
            doc, arrays, digest, _ = dp.reconstruct(vs, stub_infer(stub), revision=REV, condition='A', set_name='sparse2')
            seen[label] = {'digest': digest, 'doc': json.dumps(doc, sort_keys=True), 'ray': stub.last_ray,
                           'arrays': {k: hashlib.sha256(np.ascontiguousarray(a).tobytes()).hexdigest() for k, a in arrays.items()}}
        self.assertEqual(len({s['ray'] for s in seen.values()}), 3)  # positive control: the absent tensors are live
        for label in ('zeros', 'large'):
            self.assertEqual(seen[label]['arrays'], seen['init']['arrays'], label)
            self.assertEqual(seen[label]['digest'], seen['init']['digest'], label)
            self.assertEqual(seen[label]['doc'], seen['init']['doc'], label)
        self.assertEqual({k.split('/')[0] for k in seen['init']['arrays']}, {'raw', 'depth', 'confidence', 'cameras', 'geometry'})

    def test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes(self):
        vs = views(2)
        doc, arrays, _, _ = dp.reconstruct(vs, StubNetwork(2), revision=REV, condition='A', set_name='sparse2')
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            written = dp.write_outputs(tmp, doc, arrays)
            manifest_raw = (tmp / 'artifacts.json').read_bytes()
            self.assertEqual(hashlib.sha256(manifest_raw).hexdigest(), written['artifactsSha256'])
            manifest = json.loads(manifest_raw)
            back = json.loads((tmp / 'reconstruction.json').read_bytes())
            self.assertEqual(back['artifacts'], {'manifest': 'artifacts.json', 'sha256': written['artifactsSha256']})
            self.assertEqual(manifest['frameOrder'], back['inputFrames'])
            self.assertEqual(sorted(str(p.relative_to(tmp)) for p in tmp.rglob('*.npy')), sorted(manifest['files']))
            for rel, f in manifest['files'].items():
                self.assertEqual(dp.sha256_file(tmp / rel), f['sha256'], rel)
                self.assertTrue(f['meaning'], rel)
            raw = {p.stem: np.load(p, allow_pickle=False) for p in (tmp / 'raw').glob('*.npy')}
            self.assertEqual(sorted(raw), ['conf', 'depth', 'extrinsics', 'intrinsics'])
            self.assertEqual(dp.raw_digest(raw), back['sourceSha256'])  # the raw outputs reproduce the run's digest
            R = np.load(tmp / 'cameras' / 'worldToCameraR.npy')
            T = np.load(tmp / 'cameras' / 'worldToCameraT.npy')
            K = np.load(tmp / 'cameras' / 'intrinsics.npy')
            for i, frame in enumerate(back['models'][0]['frames']):
                fx, fy, cx, cy = frame['camera']['params']
                self.assertTrue(np.allclose(R[i], frame['worldToCameraR']) and np.allclose(T[i], frame['worldToCameraT']))
                self.assertTrue(np.allclose(K[i], [[fx, 0, cx], [0, fy, cy], [0, 0, 1]]))
                depth = np.load(tmp / frame['depth']['path'])
                cam = np.load(tmp / 'geometry' / ('%s.npy' % frame['key'])).astype(np.float64) @ R[i].T + T[i]
                v, u = np.mgrid[0:H, 0:W]
                self.assertLess(float(np.abs(cam[..., 2] - depth).max()), 1e-4)  # each point lies at its pixel's depth
                self.assertLess(float(np.abs(fx * cam[..., 0] / cam[..., 2] + cx - u).max()), 1e-2)
                self.assertLess(float(np.abs(fy * cam[..., 1] / cam[..., 2] + cy - v).max()), 1e-2)

    def test_rendered_bytes_are_what_write_outputs_writes(self):
        """The governed GPU job keeps render_outputs' bytes; they must be the provider's own files, array for array."""
        import io
        doc, arrays, _, _ = dp.reconstruct(views(2), StubNetwork(2), revision=REV, condition='A', set_name='sparse2')
        record = {'schema': 'forensic-learned-geometry-run/v1', 'configId': 'x'}
        blobs, manifest_raw, document_raw, result = dp.render_outputs(doc, arrays, record)
        self.assertEqual(sorted(blobs), sorted(arrays))
        manifest = json.loads(manifest_raw)
        for rel, a in arrays.items():
            back = np.load(io.BytesIO(blobs[rel]), allow_pickle=False)
            self.assertEqual((back.dtype.str, back.shape), (a.dtype.str, a.shape), rel)
            self.assertTrue(np.array_equal(back, a), rel)
            self.assertEqual(manifest['files'][rel]['sha256'], hashlib.sha256(blobs[rel]).hexdigest(), rel)
        self.assertEqual(result, {'reconstructionSha256': hashlib.sha256(document_raw).hexdigest(),
                                  'artifactsSha256': hashlib.sha256(manifest_raw).hexdigest()})
        self.assertEqual(json.loads(document_raw)['runRecord'], record)
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            self.assertEqual(dp.write_outputs(tmp, doc, arrays, record), result)
            self.assertEqual((tmp / 'artifacts.json').read_bytes(), manifest_raw)
            self.assertEqual((tmp / 'reconstruction.json').read_bytes(), document_raw)
            self.assertEqual(sorted(str(p.relative_to(tmp)) for p in tmp.rglob('*.npy')), sorted(blobs))
            for rel, raw in blobs.items():
                self.assertEqual((tmp / rel).read_bytes(), raw, rel)

    def test_intrinsics_and_depth_map_back_to_source_pixels(self):
        vs = views(1)
        doc, arrays, _, _ = dp.reconstruct(vs, StubNetwork(1), revision=REV, condition='A', set_name='sparse2')
        fx, fy, cx, cy = doc['models'][0]['frames'][0]['camera']['params']
        sx, sy = PW / W, PH / H
        self.assertAlmostEqual(fx, FX_P / sx, places=3)
        self.assertAlmostEqual(fy, FY_P / sy, places=3)
        self.assertAlmostEqual(cx, (W - 1) / 2, places=4)  # W/2 corner-origin -> integer pixel centres
        self.assertAlmostEqual(cy, (H - 1) / 2, places=4)
        K_src = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1.0]])
        truth = plane_depth(K_src, W, H, 0.0)  # the same plane through the mapped camera, integer pixel centres
        got = arrays['depth/%s.npy' % vs[0][0]['key']].astype(float)
        rel = np.abs(got - truth) / truth
        self.assertLess(float(np.median(rel)), 1e-3)
        self.assertLess(float(rel[2:-2, 2:-2].max()), 5e-3)

    def test_non_finite_or_improper_output_is_refused(self):
        def broken(kind):
            def infer(batch):
                out = StubNetwork(2)(batch)
                if kind == 'nan':
                    out['depth'][0, 5, 5] = np.nan
                else:
                    out['extrinsics'][1, :3, :3] *= 1.05
                return out
            return infer
        for kind in ('nan', 'scaled'):
            with self.assertRaises(dp.ProviderRefusal):
                dp.reconstruct(views(2), broken(kind), revision=REV, condition='A', set_name='sparse2')

    def test_only_plan_inputs_reach_the_network(self):
        self.assertEqual(len(dp.plan_inputs(plan_doc(), 'sparse2')), 2)
        with self.assertRaises(dp.ProviderRefusal):
            dp.plan_inputs(plan_doc({'1.0': 'evaluation/depth/1.png', '2.0': 'inputs/rgb/2.png'}), 'sparse2')
        with self.assertRaises(dp.ProviderRefusal):
            dp.plan_inputs(plan_doc({'1.0': 'inputs/../evaluation/x.png', '2.0': 'inputs/rgb/2.png'}), 'sparse2')
        with self.assertRaises(dp.ProviderRefusal):
            dp.plan_inputs(plan_doc(held=('100.000000',)), 'sparse2')
        with tempfile.TemporaryDirectory() as tmp:
            (pathlib.Path(tmp) / 'inputs').mkdir()
            (pathlib.Path(tmp) / 'inputs' / 'a.png').write_bytes(b'not the frozen bytes')
            with self.assertRaises(dp.ProviderRefusal):
                dp.load_inputs(tmp, [{'key': 'a', 'file': 'inputs/a.png', 'sha256': '0' * 64}])

    def test_published_calibration_condition_is_refused(self):
        dp.require_images_only(plan_doc(), 'A')
        with self.assertRaises(dp.ProviderRefusal):
            dp.require_images_only(plan_doc(), 'B')
        with self.assertRaises(dp.ProviderRefusal):
            dp.require_images_only(plan_doc(), 'C')

    def test_forward_pass_needs_the_owner_approval_record(self):
        with tempfile.TemporaryDirectory() as tmp:
            good = {'schema': 'da3-gpu-approval/v1', 'approvedBy': 'owner', 'date': '2026-12-11', 'planSha256': 'p' * 64,
                    'sets': ['sparse16'], 'conditions': ['A']}
            path = pathlib.Path(tmp) / 'approval.json'
            path.write_text(json.dumps(good))
            self.assertEqual(dp.check_approval(path, 'p' * 64, 'sparse16', 'A')['approvedBy'], 'owner')
            for args in ((None, 'p' * 64, 'sparse16', 'A'), (path, 'q' * 64, 'sparse16', 'A'), (path, 'p' * 64, 'sparse8', 'A'),
                         (path, 'p' * 64, 'sparse16', 'B'), (pathlib.Path(tmp) / 'missing.json', 'p' * 64, 'sparse16', 'A')):
                with self.assertRaises(dp.ProviderRefusal):
                    dp.check_approval(*args)
            path.write_text(json.dumps(dict(good, approvedBy='')))
            with self.assertRaises(dp.ProviderRefusal):
                dp.check_approval(path, 'p' * 64, 'sparse16', 'A')

    def test_cli_run_refuses_without_approval_before_loading_the_network(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            plan = tmp / 'plan.json'
            plan.write_text(json.dumps(plan_doc()))
            sha = hashlib.sha256(plan.read_bytes()).hexdigest()
            r = subprocess.run([sys.executable, '-I', '-B', str(HERE / 'da3_cli.py'), 'run', '--root', str(tmp), '--plan', str(plan),
                                '--plan-sha', sha, '--dataset', str(tmp), '--set', 'sparse2', '--condition', 'A', '--out', str(tmp / 'out')],
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 2, r.stderr)
            self.assertIn('approval', r.stderr)
            self.assertFalse((tmp / 'out').exists())

    def test_weights_hash_and_size_are_enforced(self):
        with tempfile.NamedTemporaryFile(delete=False) as f:
            f.write(b'weights')
        good = hashlib.sha256(b'weights').hexdigest()
        self.assertEqual(dp.verify_file(f.name, good, 7), good)
        with self.assertRaises(dp.ProviderRefusal):
            dp.verify_file(f.name, '0' * 64, 7)
        with self.assertRaises(dp.ProviderRefusal):
            dp.verify_file(f.name, good, 8)
        pathlib.Path(f.name).unlink()


def main():
    suite = unittest.TestSuite()
    loader = unittest.TestLoader()
    for case in (Guard, Provider):
        suite.addTests(loader.loadTestsFromTestCase(case))
    results = {}

    class Recorder(unittest.TextTestResult):
        def addSuccess(self, test):
            super().addSuccess(test)
            results[test._testMethodName] = 'ok'

        def addFailure(self, test, err):
            super().addFailure(test, err)
            results[test._testMethodName] = 'FAIL: %s' % self._exc_info_to_string(err, test)[-600:]

        def addError(self, test, err):
            super().addError(test, err)
            results[test._testMethodName] = 'ERROR: %s' % self._exc_info_to_string(err, test)[-600:]

    runner = unittest.TextTestRunner(stream=sys.stderr, resultclass=Recorder, verbosity=0)
    outcome = runner.run(suite)
    print(json.dumps({'ran': outcome.testsRun, 'skipped': len(outcome.skipped), 'results': results}))
    return 0 if outcome.wasSuccessful() else 1


if __name__ == '__main__':
    sys.exit(main())
