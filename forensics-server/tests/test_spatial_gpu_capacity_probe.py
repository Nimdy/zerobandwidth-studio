"""PR5 characterization GPU identity tests. No live CUDA, no D2 train."""
import ast
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
REPO = ROOT.parents[0]
sys.path.insert(0, str(ROOT))
from protocol import Refusal
import spatial_capacity as capacity
import spatial_gpu_capacity_probe as cap_probe
import spatial_gpu_probe as probe
import spatial_gpu_runtime as gpu
from test_spatial_gpu_runtime import probe as v2_proof

V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
CAPACITY_CHILD = 'f928e04634c5d0d2cbfa0499631368d8b936df44087824026f8e57a323aa4951'
FROZEN_PROBE = '668f916eb3cef177174a5c77a2704cee7384fd8ca7e773f2fff4a53cd51c6f43'
SANDBOX = 'ba7c0f4c26fecef39185eef98fdbe927bd31adfc0dd5984cffef4ebf75c34d65'
PROTOCOL = '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31'


LOCAL_MODULES = {
    'protocol', 'spatial_capacity', 'spatial_evaluate_capacity', 'spatial_gpu_capacity_child',
    'spatial_gpu_probe', 'spatial_train_v3', 'spatial_policy', 'spatial_gpu_runtime',
    'spatial_gpu_child', 'spatial_train_v2', 'spatial_child',
}
CAPSULE_FILES = (
    'protocol.py', 'spatial_policy.py', 'spatial_gpu_runtime.py', 'spatial_gpu_child.py',
    'spatial_train_v2.py', 'spatial_train_v3.py', 'spatial_capacity.py',
    'spatial_gpu_capacity_child.py', 'spatial_evaluate_capacity.py', 'spatial_gpu_probe.py',
    'spatial_io.py', 'spatial_math.py', 'spatial_dataset.py',
)


def sha256(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def record(path):
    path = pathlib.Path(path)
    data = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}


def local_capsule():
    files = [record(ROOT / name) for name in CAPSULE_FILES]
    return {
        'script': record(ROOT / 'spatial_gpu_child.py'),
        'probeScript': record(ROOT / 'spatial_gpu_capacity_probe.py'),
        'denialProbeHelpers': record(ROOT / 'spatial_gpu_probe.py'),
        'readFiles': files,
    }


def isolated_env():
    env = {key: value for key, value in os.environ.items() if key not in ('PYTHONPATH', 'PYTHONHOME')}
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    return env


def run_isolated(args, cwd='/tmp'):
    return subprocess.run(
        [sys.executable, '-I', '-B', *args],
        cwd=str(cwd),
        env=isolated_env(),
        capture_output=True,
        text=True,
        check=False,
    )


# Reuse the interpreter running this CPU suite; -I below supplies isolation.
# A developer's disposable /tmp venv is not a repository test prerequisite.
ISO_PYTHON = pathlib.Path(sys.executable)
CHILD_PINNED_FILES = (
    'protocol.py', 'spatial_policy.py', 'spatial_io.py', 'spatial_math.py', 'spatial_dataset.py',
    'spatial_train_v2.py', 'spatial_train_v3.py', 'spatial_gpu_runtime.py', 'spatial_gpu_child.py',
    'spatial_capacity.py', 'spatial_gpu_capacity_child.py',
)


def copy_child_capsule(destination):
    destination = pathlib.Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    for name in CHILD_PINNED_FILES:
        (destination / name).write_bytes((ROOT / name).read_bytes())
    return destination / 'spatial_gpu_capacity_child.py'


def run_isolated_child(script, extra_args=(), cwd='/tmp', extra_env=None):
    env = isolated_env()
    env['PYTHONPATH'] = '/definitely/not/a/real/path'
    if extra_env:
        env.update(extra_env)
    return subprocess.run(
        [str(ISO_PYTHON), '-I', '-B', str(script), *extra_args],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def capacity_proof():
    identity = {
        'spatialGpuCapacityChildSha256': gpu.CAPACITY_GPU_CHILD_SHA256,
        'spatialGpuChildSha256': gpu.V3_GPU_CHILD_SHA256,
        'spatialTrainV3Sha256': gpu.V3_TRAIN_HELPER_SHA256,
        'spatialTrainV2Sha256': gpu.V2_TRAIN_HELPER_SHA256,
        'analyzerVersion': '1',
        'gpuProfileId': __import__('protocol').GPU_PROFILE['id'],
        **gpu.F5_CAPACITY_RECIPE,
    }
    base = v2_proof()
    base.pop('v2Implementation', None)
    base.pop('v2Probe', None)
    base['capacityImplementation'] = identity
    base['capacityProbe'] = {'success': True, 'operations': {key: True for key in gpu.CAPACITY_PROBE_OPERATIONS}}
    return base


class Tests(unittest.TestCase):
    def test_frozen_production_sources_unchanged(self):
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_gpu_probe.py'), FROZEN_PROBE)
        self.assertEqual(sha256(ROOT / 'sandbox.py'), SANDBOX)
        self.assertEqual(sha256(ROOT / 'protocol.py'), PROTOCOL)
        self.assertEqual(sha256(ROOT / 'spatial_gpu_capacity_child.py'), CAPACITY_CHILD)
        self.assertNotIn('f5-capacity-d2/v1', (ROOT / 'spatial_gpu_child.py').read_text())
        self.assertNotIn('f5-capacity-d2/v1', (ROOT / 'spatial_gpu_probe.py').read_text())

    def test_discriminator_and_probe_module(self):
        self.assertEqual(capacity.gpu_script_name('f5-capacity-d2/v1'), 'spatial_gpu_capacity_child.py')
        self.assertEqual(capacity.gpu_script_name('f5-bounded-3dgs/v3'), 'spatial_gpu_child.py')
        self.assertEqual(cap_probe.CAPACITY_CHILD_SHA256, CAPACITY_CHILD)
        self.assertEqual(gpu.CAPACITY_GPU_CHILD_SHA256, CAPACITY_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_gpu_runtime.py'), cap_probe.GPU_RUNTIME_SHA256)
        self.assertEqual(len(gpu.CAPACITY_PROBE_OPERATIONS), 40)
        self.assertEqual(tuple(cap_probe.CAPACITY_PROBE_OPERATIONS), tuple(gpu.CAPACITY_PROBE_OPERATIONS))
        self.assertEqual(cap_probe.F5_CAPACITY_RECIPE, gpu.F5_CAPACITY_RECIPE)
        self.assertEqual(gpu.F5_CAPACITY_RECIPE['maxGaussians'], 196608)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['maxGaussians'], 131072)
        self.assertIn('characterizationChildImported', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('preflightRefuses262144FileByteCap', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('characterizationChildStandaloneUnderPythonI', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('characterizationChildCapsuleBootstrap', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('noSysPathBroadening', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('spatialCapacityPinnedLoad', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('spatialGpuProductionHelperPinnedLoad', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('spatialTrainV3PinnedLoad', gpu.CAPACITY_PROBE_OPERATIONS)
        self.assertIn('spatial_gpu_capacity_probe.py', (ROOT / 'provision_spatial.py').read_text())
        self.assertIn("'spatial_gpu_runtime.py'", (ROOT / 'provision_spatial.py').read_text())
        self.assertIn("script = HERE / 'spatial_gpu_child.py'", (ROOT / 'provision_spatial.py').read_text())
        self.assertNotIn('import spatial_gpu_runtime', (ROOT / 'spatial_gpu_capacity_probe.py').read_text())
        self.assertNotIn('from protocol import', (ROOT / 'spatial_gpu_capacity_probe.py').read_text())
        child_src = (ROOT / 'spatial_gpu_capacity_child.py').read_text()
        self.assertNotIn('sys.path.insert', child_src)
        self.assertNotIn('sys.path.append', child_src)
        self.assertIn('spec_from_file_location', child_src)
        self.assertIn('PINNED_HELPERS', child_src)
        runtime_src = (ROOT / 'runtime.py').read_text()
        self.assertIn("['-I','-B']", runtime_src.replace(' ', ''))
        self.assertEqual(
            cap_probe.UNAUTHORIZED_SIBLING,
            '/home/user/.local/share/zerobandwidth/forensics-f5-pr5-v3-probe-fix-20261006/spatial-environment.json',
        )

    def test_validate_probe_accepts_capacity_identity(self):
        from protocol import GPU_PROFILE
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        gpu.validate_probe(capacity_proof(), tool)
        gpu.validate_probe(v2_proof(), tool)

    def test_validate_probe_refuses_incomplete_capacity_ops(self):
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        bad = capacity_proof()
        bad['capacityProbe']['operations']['characterizationChildImported'] = False
        with self.assertRaisesRegex(Refusal, 'capacity runtime probe operations'):
            gpu.validate_probe(bad, tool)
        wrong = capacity_proof()
        wrong['capacityImplementation']['spatialGpuCapacityChildSha256'] = V3_CHILD
        with self.assertRaisesRegex(Refusal, 'capacity implementation identity|production or sealed'):
            gpu.validate_probe(wrong, tool)

    def test_production_v3_proof_still_validates_without_capacity_fields(self):
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        proof = v2_proof()
        identity = {
            'spatialGpuChildSha256': V3_CHILD,
            'spatialTrainV3Sha256': V3_HELPER,
            'spatialTrainV2Sha256': V2_HELPER,
            'analyzerVersion': '1',
            'gpuProfileId': __import__('protocol').GPU_PROFILE['id'],
            **gpu.F5_BOUNDED_RECIPE_V3,
        }
        proof.pop('v2Implementation')
        proof.pop('v2Probe')
        proof['v3Implementation'] = identity
        proof['v3Probe'] = {'success': True, 'operations': {key: True for key in gpu.V3_PROBE_OPERATIONS}}
        gpu.validate_probe(proof, tool)

    def test_probe_does_not_train_or_mint(self):
        src = (ROOT / 'spatial_gpu_capacity_probe.py').read_text()
        self.assertIn('CHARACTERIZATION TRAIN NOT RUN', src)
        self.assertIn('does not train D2', src)
        self.assertNotIn('mint_campaign_uuid', src)
        self.assertEqual(probe.V3_GPU_CHILD_SHA256, V3_CHILD)

    def test_no_top_level_sibling_imports_or_sys_path(self):
        src = (ROOT / 'spatial_gpu_capacity_probe.py').read_text()
        tree = ast.parse(src)
        top = [node for node in tree.body]
        imported = set()
        for node in top:
            if isinstance(node, ast.Import):
                imported.update(alias.name.split('.')[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                imported.add((node.module or '').split('.')[0])
        self.assertTrue(imported.isdisjoint(LOCAL_MODULES), imported)
        self.assertNotIn('sys.path.insert', src)
        self.assertNotIn('sys.path.append', src)
        self.assertNotIn('sys.path +=', src)
        self.assertIn('spec_from_file_location', src)
        self.assertIn('def load_pinned', src)
        self.assertIn('def bootstrap_capsule_modules', src)

    def test_python_isolated_probe_starts_without_sibling_path(self):
        proc = run_isolated([str(ROOT / 'spatial_gpu_capacity_probe.py')])
        combined = proc.stdout + proc.stderr
        self.assertNotIn('ModuleNotFoundError', combined)
        self.assertNotIn("No module named 'protocol'", combined)
        self.assertNotIn("No module named 'spatial_", combined)
        self.assertEqual(proc.returncode, 2)
        self.assertIn('the following arguments are required', proc.stderr)

    def test_python_isolated_bootstrap_from_capsule_paths(self):
        capsule = local_capsule()
        with tempfile.TemporaryDirectory() as tmp:
            capsule_path = pathlib.Path(tmp) / 'capsule.json'
            capsule_path.write_text(json.dumps(capsule))
            driver = r'''
import importlib.util, json, pathlib, sys
probe = pathlib.Path(sys.argv[1])
capsule = json.loads(pathlib.Path(sys.argv[2]).read_text())
spec = importlib.util.spec_from_file_location("cap_probe_iso", probe)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
before = list(sys.path)
def rec(name):
    return module.capsule_file(capsule, name)
protocol = module.load_and_register("protocol", rec("protocol.py"), module.PROTOCOL_SHA256)
module.load_and_register("spatial_policy", rec("spatial_policy.py"), module.POLICY_SHA256)
module.load_and_register("spatial_gpu_runtime", rec("spatial_gpu_runtime.py"), module.GPU_RUNTIME_SHA256)
if list(sys.path) != before:
    raise SystemExit("sys.path broadened")
wanted = pathlib.Path(rec("protocol.py")["path"]).resolve()
if pathlib.Path(protocol.__file__).resolve() != wanted:
    raise SystemExit("protocol not capsule protocol.py")
if not hasattr(protocol, "Refusal"):
    raise SystemExit("Refusal missing")
print("PROTOCOL_OK")
try:
    mods = module.bootstrap_capsule_modules(capsule)
except ModuleNotFoundError as exc:
    if exc.name in ("numpy", "PIL"):
        print("FULL_BOOTSTRAP_SKIPPED", exc.name)
        raise SystemExit(0)
    raise
if list(sys.path) != before:
    raise SystemExit("sys.path broadened after full bootstrap")
if pathlib.Path(mods["spatial_capacity"].__file__).name != "spatial_capacity.py":
    raise SystemExit("capacity path")
if pathlib.Path(mods["spatial_gpu_capacity_child"].__file__).name != "spatial_gpu_capacity_child.py":
    raise SystemExit("child path")
print("BOOTSTRAP_OK")
'''
            proc = run_isolated(['-c', driver, str(ROOT / 'spatial_gpu_capacity_probe.py'), str(capsule_path)])
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertIn('PROTOCOL_OK', proc.stdout)
            self.assertTrue('BOOTSTRAP_OK' in proc.stdout or 'FULL_BOOTSTRAP_SKIPPED' in proc.stdout)

    def test_missing_helper_path_fails_closed(self):
        capsule = local_capsule()
        capsule['readFiles'] = [row for row in capsule['readFiles'] if pathlib.Path(row['path']).name != 'protocol.py']
        with tempfile.TemporaryDirectory() as tmp:
            capsule_path = pathlib.Path(tmp) / 'capsule.json'
            capsule_path.write_text(json.dumps(capsule))
            driver = r'''
import importlib.util, json, pathlib, sys
probe = pathlib.Path(sys.argv[1])
capsule = json.loads(pathlib.Path(sys.argv[2]).read_text())
spec = importlib.util.spec_from_file_location("cap_probe_iso", probe)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
try:
    module.bootstrap_capsule_modules(capsule)
except RuntimeError as exc:
    if "protocol.py is missing" in str(exc):
        print("MISSING_OK")
        raise SystemExit(0)
    raise
raise SystemExit("missing helper did not fail closed")
'''
            proc = run_isolated(['-c', driver, str(ROOT / 'spatial_gpu_capacity_probe.py'), str(capsule_path)])
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertIn('MISSING_OK', proc.stdout)

    def test_wrong_helper_hash_fails_closed(self):
        capsule = local_capsule()
        for row in capsule['readFiles']:
            if pathlib.Path(row['path']).name == 'protocol.py':
                row['sha256'] = '0' * 64
        with tempfile.TemporaryDirectory() as tmp:
            capsule_path = pathlib.Path(tmp) / 'capsule.json'
            capsule_path.write_text(json.dumps(capsule))
            driver = r'''
import importlib.util, json, pathlib, sys
probe = pathlib.Path(sys.argv[1])
capsule = json.loads(pathlib.Path(sys.argv[2]).read_text())
spec = importlib.util.spec_from_file_location("cap_probe_iso", probe)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
try:
    module.bootstrap_capsule_modules(capsule)
except RuntimeError as exc:
    text = str(exc)
    if "Pinned probe module differs" in text or "hash differs" in text:
        print("HASH_OK")
        raise SystemExit(0)
    raise
raise SystemExit("wrong hash did not fail closed")
'''
            proc = run_isolated(['-c', driver, str(ROOT / 'spatial_gpu_capacity_probe.py'), str(capsule_path)])
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertIn('HASH_OK', proc.stdout)

    def test_isolated_child_reaches_argv_from_unrelated_cwd(self):
        self.assertTrue(ISO_PYTHON.is_file(), 'isolated numpy venv python is required')
        with tempfile.TemporaryDirectory() as tmp:
            child = copy_child_capsule(tmp)
            proc = run_isolated_child(child, cwd='/tmp')
            combined = proc.stdout + proc.stderr
            self.assertNotIn('ModuleNotFoundError', combined)
            self.assertNotIn("No module named 'spatial_capacity'", combined)
            self.assertNotIn("No module named 'spatial_gpu_child'", combined)
            self.assertNotIn("No module named 'spatial_train_v3'", combined)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('capacity GPU child requires request and destination', proc.stderr)

    def test_isolated_child_ignores_pythonpath_decoy(self):
        self.assertTrue(ISO_PYTHON.is_file(), 'isolated numpy venv python is required')
        with tempfile.TemporaryDirectory() as tmp:
            child = copy_child_capsule(tmp)
            decoy = pathlib.Path(tmp) / 'decoy'
            decoy.mkdir()
            (decoy / 'spatial_capacity.py').write_text('raise RuntimeError("decoy spatial_capacity imported")\n')
            (decoy / 'spatial_gpu_child.py').write_text('raise RuntimeError("decoy spatial_gpu_child imported")\n')
            (decoy / 'spatial_train_v3.py').write_text('raise RuntimeError("decoy spatial_train_v3 imported")\n')
            proc = run_isolated_child(child, cwd='/var/tmp', extra_env={'PYTHONPATH': str(decoy)})
            combined = proc.stdout + proc.stderr
            self.assertNotIn('decoy spatial_capacity imported', combined)
            self.assertNotIn('decoy spatial_gpu_child imported', combined)
            self.assertNotIn('decoy spatial_train_v3 imported', combined)
            self.assertNotIn('ModuleNotFoundError', combined)
            self.assertIn('capacity GPU child requires request and destination', proc.stderr)

    def test_isolated_child_pins_helpers_from_exact_capsule_paths(self):
        self.assertTrue(ISO_PYTHON.is_file(), 'isolated numpy venv python is required')
        with tempfile.TemporaryDirectory() as tmp:
            child = copy_child_capsule(tmp)
            driver = r'''
import importlib.util, pathlib, sys
child_path = pathlib.Path(sys.argv[1]).resolve()
capsule = child_path.parent
before = list(sys.path)
if str(capsule) in sys.path or str(capsule) + "/" in sys.path:
    raise SystemExit("script directory already on sys.path")
spec = importlib.util.spec_from_file_location("spatial_gpu_capacity_child", child_path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
if list(sys.path) != before:
    raise SystemExit("sys.path broadened")
for name, filename in (
    ("spatial_capacity", "spatial_capacity.py"),
    ("spatial_gpu_child", "spatial_gpu_child.py"),
    ("spatial_train_v3", "spatial_train_v3.py"),
):
    loaded = module._BOOTSTRAP[name]
    wanted = (capsule / filename).resolve()
    if pathlib.Path(loaded.__file__).resolve() != wanted:
        raise SystemExit("%s not capsule path" % name)
if pathlib.Path(module.v3.__file__).resolve() != (capsule / "spatial_train_v3.py").resolve():
    raise SystemExit("child.v3 is not capsule spatial_train_v3.py")
if module.v3 is not module.prod.v3:
    raise SystemExit("child.v3 is not prod.v3")
if sys.flags.isolated != 1:
    raise SystemExit("python -I is not enabled")
print("CHILD_PINNED_OK")
'''
            proc = subprocess.run(
                [str(ISO_PYTHON), '-I', '-B', '-c', driver, str(child)],
                cwd='/tmp',
                env={**isolated_env(), 'PYTHONPATH': '/definitely/not/a/real/path'},
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertIn('CHILD_PINNED_OK', proc.stdout)
            self.assertNotIn('ModuleNotFoundError', proc.stdout + proc.stderr)

    def test_isolated_child_wrong_helper_hash_fails_closed(self):
        self.assertTrue(ISO_PYTHON.is_file(), 'isolated numpy venv python is required')
        with tempfile.TemporaryDirectory() as tmp:
            child = copy_child_capsule(tmp)
            target = pathlib.Path(tmp) / 'spatial_capacity.py'
            target.write_bytes(target.read_bytes() + b'\n# hash-break\n')
            proc = run_isolated_child(child, cwd='/tmp')
            combined = proc.stdout + proc.stderr
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('Pinned spatial_capacity.py hash differs', combined)
            self.assertNotIn('capacity GPU child requires request and destination', combined)

    def test_isolated_child_missing_helper_path_fails_closed(self):
        self.assertTrue(ISO_PYTHON.is_file(), 'isolated numpy venv python is required')
        with tempfile.TemporaryDirectory() as tmp:
            child = copy_child_capsule(tmp)
            (pathlib.Path(tmp) / 'spatial_gpu_child.py').unlink()
            proc = run_isolated_child(child, cwd='/tmp')
            combined = proc.stdout + proc.stderr
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('Pinned spatial_gpu_child.py path missing', combined)
            self.assertNotIn('capacity GPU child requires request and destination', combined)

    def test_isolated_child_does_not_mutate_sys_path(self):
        src = (ROOT / 'spatial_gpu_capacity_child.py').read_text()
        tree = ast.parse(src)
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == 'sys' and node.attr == 'path':
                pass
        self.assertNotIn('sys.path.insert', src)
        self.assertNotIn('sys.path.append', src)
        self.assertNotIn('sys.path +=', src)
        self.assertIn('characterization child must not broaden sys.path', src)


if __name__ == '__main__':
    unittest.main()
