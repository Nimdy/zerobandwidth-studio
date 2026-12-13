"""Bounded GPU output-leaf reread grant. Landlock only. No science/recipe change.

Proves the exact authorized write→reread contract that Q1 train hit as EACCES
on outputs/initial.npz. Does not raise the resource envelope. Does not edit
sandbox.py, seccomp, AppArmor, namespaces, or CPU FROZEN_SOURCES.
"""
import ctypes
import errno
import hashlib
import inspect
import io
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve()
ROOT = HERE.parents[1]
REPO = ROOT.parents[0]
KERNEL = len(sys.argv) > 1 and sys.argv[1] == '--kernel-probe'
sys.path.insert(0, str(ROOT))
import protocol
import sandbox
import spatial_gpu_runtime as gpu
from protocol import Refusal
if not KERNEL:
    import runtime
    import spatial_adapter as adapter
    import spatial_d1_probe as d1
    import spatial_d1b_probe as d1b
    import spatial_d1c_probe as d1c
    import spatial_gpu_probe as probe

V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
SANDBOX_PR5 = 'ba7c0f4c26fecef39185eef98fdbe927bd31adfc0dd5984cffef4ebf75c34d65'
IO_FROZEN = '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2'
HEAD_SANDBOX = '99f13c19f99541fdb27e5dee3a660aacdb6883bedb02f021f0efc56ef33f56e9'
LANE_A = {
    REPO / 'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
    REPO / 'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
    ROOT / 'protocol.py': '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31',
}
FROZEN_CPU = {
    'spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
    'spatial_io.py': IO_FROZEN,
    'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
    'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
}
WRITE_ONLY = frozenset({'training-history.json', 'render.json'})
PAYLOAD = b'f5-authorized-output-reread/v1'
Q1_REQUEST_BYTES = 710
Q1_DERIVED_CAP = 9111739
ENVELOPE = 32 * 1024 ** 2
SCRATCH = 268435456
RESERVE = 4 * 1024 ** 2


def sha256(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def train_output_names(iterations=7000, checkpoint_every=2000):
    names = ['initial.npz', 'training-history.json', 'state.json']
    for step in adapter.checkpoints({'iterations': iterations, 'checkpointEvery': checkpoint_every}):
        names.extend([
            f'state-{step:06d}.json', f'gaussians-{step:06d}.npz', f'preview-{step:06d}.json',
            f'optimizer-{step:06d}.npz', f'rng-{step:06d}.npz', f'checkpoint-{step:06d}.json',
        ])
    return names


def render_output_names(view_count=12):
    names = ['render.json']
    for i in range(view_count):
        names.extend([f'view-{i:03d}.png', f'view-{i:03d}-layers.npz'])
    return names


def specification():
    return {
        'runtimeEntropy': gpu.entropy_dependency(),
        'readFiles': [], 'readDirs': [], 'writeFiles': [], 'devices': [],
        'executable': str(pathlib.Path(sys.executable).resolve()), 'loaders': [],
    }


def denied(operation):
    try:
        operation()
    except OSError as error:
        return error.errno if error.errno in (errno.EACCES, errno.EPERM) else None
    return None


def apply_filesystem(spec):
    observed_abi = sandbox._libc().syscall(444, 0, 0, 1)
    if observed_abi < 3:
        raise RuntimeError('output-reread test requires Landlock ABI >= 3')
    args = (spec['readFiles'], spec['readDirs'], spec['executable'], spec['writeFiles'], spec.get('loaders', []), [d['path'] for d in spec.get('devices', [])])
    if observed_abi >= 6:
        sandbox.restrict_filesystem(*args)
        return observed_abi, 'production-ABI>=6'
    class FilesystemOnlyRuleset(ctypes.Structure):
        _fields_ = [('handled_access_fs', ctypes.c_uint64)]
        def __init__(self, handled_access_fs, _network, _scoped):
            super().__init__(handled_access_fs)
    with patch.object(sandbox, 'Ruleset', FilesystemOnlyRuleset), \
         patch.object(sandbox, 'ALL_FS', (1 << 15) - 1), \
         patch.object(sandbox, 'abi', lambda: observed_abi):
        sandbox.restrict_filesystem(*args)
    return observed_abi, 'test-only-ABI3-filesystem-with-production-seccomp'


def kernel_probe():
    lib = sandbox.load_seccomp()
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 ** 2, 256 * 1024 ** 2))
    resource.setrlimit(resource.RLIMIT_FSIZE, (65536, 65536))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    parent = pathlib.Path(tempfile.mkdtemp(prefix='f5-reread-grant-'))
    historical = pathlib.Path(tempfile.mkdtemp(prefix='f5-reread-historical-')) / 'campaign-bff5dba3-initial.npz'
    historical.write_bytes(b'historical-campaign-output')
    authorized = parent / 'initial.npz'
    write_only = parent / 'training-history.json'
    sibling = parent / 'unrelated-sibling.npz'
    for path in (authorized, write_only, sibling):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        os.close(fd)
    spec = specification()
    gpu.apply_runtime_entropy(spec)
    gpu.apply_gpu_self_proc(spec)
    spec['writeFiles'] = [str(authorized), str(write_only), str(sibling), *spec['writeFiles']]
    spec['readFiles'] = [*spec['readFiles'], str(authorized)]
    abi, profile = apply_filesystem(spec)
    sandbox.restrict_gpu_syscalls(lib)

    def write_leaf(path, data):
        path.write_bytes(data)
        return path.stat().st_size

    def read_leaf(path):
        return path.read_bytes()

    authorized_write = denied(lambda: write_leaf(authorized, PAYLOAD))
    authorized_bytes = None if authorized_write is not None else authorized.read_bytes()
    authorized_reread = denied(lambda: read_leaf(authorized))
    write_only_write = denied(lambda: write_leaf(write_only, b'write-only-report'))
    write_only_reread = denied(lambda: read_leaf(write_only))
    sibling_write = denied(lambda: write_leaf(sibling, b'sibling'))
    sibling_reread = denied(lambda: read_leaf(sibling))
    parent_list = denied(lambda: os.listdir(parent))
    historical_read = denied(lambda: historical.read_bytes())
    inet = denied(lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM).close())
    unix_stream = denied(lambda: socket.socket(socket.AF_UNIX, socket.SOCK_STREAM).close())
    seqpacket = denied(lambda: socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET).close())
    listen128 = None
    try:
        value = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        try:
            value.bind('\0cuda-uvmfd-reread-' + str(os.getpid()))
            value.listen(128)
        finally:
            value.close()
    except OSError as error:
        listen128 = error.errno if error.errno in (errno.EACCES, errno.EPERM) else None
    host_proc = denied(lambda: pathlib.Path('/proc/1/cmdline').read_bytes())
    maps_err = denied(lambda: pathlib.Path('/proc/self/maps').read_bytes())
    proof = {
        'landlockAbi': abi, 'profile': profile,
        'parentInReadDirs': str(parent) in spec['readDirs'],
        'readDirs': list(spec['readDirs']),
        'authorizedInReadFiles': str(authorized) in spec['readFiles'],
        'writeOnlyInReadFiles': str(write_only) in spec['readFiles'],
        'siblingInReadFiles': str(sibling) in spec['readFiles'],
        'historicalInReadFiles': str(historical) in spec['readFiles'],
        'authorizedWriteErrno': authorized_write,
        'authorizedRereadErrno': authorized_reread,
        'authorizedHash': None if authorized_bytes is None else hashlib.sha256(authorized_bytes).hexdigest(),
        'expectedHash': hashlib.sha256(PAYLOAD).hexdigest(),
        'writeOnlyWriteErrno': write_only_write,
        'writeOnlyRereadErrno': write_only_reread,
        'siblingWriteErrno': sibling_write,
        'siblingRereadErrno': sibling_reread,
        'parentListdirErrno': parent_list,
        'historicalReadErrno': historical_read,
        'inetErrno': inet,
        'unixStreamErrno': unix_stream,
        'seqpacketErrno': seqpacket,
        'listen128Errno': listen128,
        'hostProc1Errno': host_proc,
        'selfMapsErrno': maps_err,
    }
    print(json.dumps(proof), flush=True)


class HelperTests(unittest.TestCase):
    def test_j_d1_semantics_remain_write_slice_one(self):
        d1_write = [pathlib.Path('/tmp/gpu-probe.json'), pathlib.Path('/tmp/d1-oracle.json'), pathlib.Path('/tmp/d1-tensors.npz')]
        d1b_write = [pathlib.Path('/tmp/gpu-probe.json'), pathlib.Path('/tmp/d1b-oracle.json'), pathlib.Path('/tmp/d1b-tensors.npz')]
        d1c_write = [pathlib.Path('/tmp/gpu-probe.json'), pathlib.Path('/tmp/d1c-gate.json'), pathlib.Path('/tmp/d1c-gate-0.npz'), pathlib.Path('/tmp/d1c-gate-1.npz')]
        self.assertEqual(list(d1.OUTPUTS), ['d1-oracle.json', 'd1-tensors.npz'])
        self.assertEqual(list(d1b.OUTPUTS), ['d1b-oracle.json', 'd1b-tensors.npz'])
        self.assertEqual(list(d1c.OUTPUTS), ['d1c-gate.json', 'd1c-gate-0.npz', 'd1c-gate-1.npz'])
        self.assertEqual(runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', d1_write, 'spatial-d1-oracle/v1'), d1_write[1:])
        self.assertEqual(runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', d1b_write, 'spatial-d1b-oracle/v1'), d1b_write[1:])
        self.assertEqual(runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', d1c_write, 'spatial-d1c-gate/v1'), d1c_write[1:])
        self.assertNotIn(d1_write[0], runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', d1_write, 'spatial-d1-oracle/v1'))
        src = inspect.getsource(runtime.Runner.run).replace(' ', '')
        self.assertIn("gpu_self_hash_output_leaves(name,write,tool.get('probePurpose'))", src)
        helper = inspect.getsource(runtime.gpu_self_hash_output_leaves)
        self.assertIn('return leaves[1:]', helper)
        self.assertIn('probe_purposeinD1_PROBE_PURPOSES', helper.replace(' ', ''))

    def test_identity_probe_unions_precreated_gpu_probe_json(self):
        write = [pathlib.Path('/tmp/gpu-probe.json'), pathlib.Path('/tmp/rlimit-witness.bin')]
        leaves = runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', write, None)
        self.assertEqual(leaves, write)
        self.assertEqual(runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', write, 'cuda-bootstrap/v1'), write)

    def test_spatial_gpu_train_reread_excludes_write_json_only(self):
        names = train_output_names()
        self.assertEqual(len(names), 27)
        write = [pathlib.Path('/outputs') / name for name in names]
        leaves = runtime.gpu_self_hash_output_leaves('spatial_gpu', write, None)
        leaf_names = [pathlib.Path(p).name for p in leaves]
        self.assertIn('initial.npz', leaf_names)
        self.assertIn('state.json', leaf_names)
        self.assertIn('gaussians-002000.npz', leaf_names)
        self.assertIn('optimizer-007000.npz', leaf_names)
        self.assertIn('preview-004000.json', leaf_names)
        self.assertIn('rng-006000.npz', leaf_names)
        self.assertIn('checkpoint-002000.json', leaf_names)
        self.assertNotIn('training-history.json', leaf_names)
        self.assertEqual(set(leaf_names), set(names) - WRITE_ONLY)
        self.assertEqual(len(leaves), 26)

    def test_spatial_gpu_render_reread_excludes_render_json(self):
        names = render_output_names(3)
        write = [pathlib.Path('/outputs') / name for name in names]
        leaves = runtime.gpu_self_hash_output_leaves('spatial_gpu', write, None)
        leaf_names = [pathlib.Path(p).name for p in leaves]
        self.assertIn('view-000.png', leaf_names)
        self.assertIn('view-000-layers.npz', leaf_names)
        self.assertNotIn('render.json', leaf_names)

    def test_i_cpu_and_unknown_tools_remain_unbroadened(self):
        write = [pathlib.Path('/outputs/evaluation.json')]
        self.assertEqual(runtime.gpu_self_hash_output_leaves('spatial_cpu', write, None), [])
        self.assertEqual(runtime.gpu_self_hash_output_leaves('geometry', write, None), [])
        self.assertEqual(runtime.gpu_self_hash_output_leaves('c2pa', write, None), [])

    def test_d_helper_does_not_grant_parent_or_historical(self):
        write = [pathlib.Path('/outputs/initial.npz'), pathlib.Path('/outputs/state.json')]
        leaves = runtime.gpu_self_hash_output_leaves('spatial_gpu', write, None)
        self.assertEqual(set(map(str, leaves)), set(map(str, write)))
        self.assertNotIn('/outputs', list(map(str, leaves)))
        self.assertNotIn('/home/user/work/zb-studio/ai-cockpit/data/forensics/scratch', list(map(str, leaves)))
        src = inspect.getsource(runtime.gpu_self_hash_output_leaves)
        self.assertNotIn('readDirs', src)
        after = inspect.getsource(runtime.Runner.run).split('reread=gpu_self_hash_output_leaves', 1)[1]
        grant = after.split('if gpu:', 1)[0]
        self.assertNotIn('readDirs', grant)
        self.assertIn("spec['readFiles']", grant)

    def test_sandbox_write_files_remain_write_truncate_only(self):
        src = inspect.getsource(sandbox.restrict_filesystem)
        self.assertIn('WRITE_FILE | TRUNCATE', src)
        self.assertNotIn('WRITE_FILE|TRUNCATE|READ_FILE', src.replace(' ', ''))
        self.assertEqual(sha256(ROOT / 'sandbox.py'), SANDBOX_PR5)
        self.assertNotEqual(sha256(ROOT / 'sandbox.py'), HEAD_SANDBOX)

    def test_k_lane_a_hashes_unchanged(self):
        for path, digest in LANE_A.items():
            self.assertEqual(sha256(path), digest, path.name)

    def test_l_cpu_frozen_sources_unchanged(self):
        for name, digest in FROZEN_CPU.items():
            self.assertEqual(sha256(ROOT / name), digest, name)
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(gpu.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(gpu.V3_GPU_CHILD_SHA256, V3_CHILD)

    def test_envelope_and_recipe_frozen(self):
        train = protocol.resources('gaussian-train')
        self.assertEqual(train['ramBytes'], 17179869184)
        self.assertEqual(train['timeoutSeconds'], 1800)
        self.assertEqual(train['scratchBytes'], SCRATCH)
        self.assertEqual(train['gpuProfile']['deviceMemoryBudgetBytes'], 8589934592)
        self.assertEqual(protocol.resources('spatial-render')['timeoutSeconds'], 300)
        self.assertEqual(protocol.resources('spatial-evaluate')['timeoutSeconds'], 120)
        self.assertEqual(protocol.resources('spatial-runtime-probe')['timeoutSeconds'], 120)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['iterations'], 7000)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['initialGaussians'], 32768)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['maxGaussians'], 131072)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['recipeId'], 'f5-bounded-3dgs/v2')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['policy'], 'gaussian-train-policy/v2')
        self.assertEqual(adapter.checkpoints({'iterations': 7000, 'checkpointEvery': 2000}), [2000, 4000, 6000, 7000])
        src = inspect.getsource(runtime.Runner.run)
        self.assertIn('cap=per_file_byte_cap(max_file_bytes,left)', src.replace('\n', ''))
        self.assertNotIn('//(2+len(write))', src.replace(' ', ''))
        remaining_src = inspect.getsource(runtime.Runner.remaining)
        self.assertIn('scratchBytes', remaining_src)
        self.assertIn('4*1024**2', remaining_src)

    def test_filebytecap_derived_law_honors_32mib_envelope(self):
        write_n = len(train_output_names())
        self.assertEqual(write_n, 27)
        remaining = SCRATCH - Q1_REQUEST_BYTES - RESERVE
        illegal = min(ENVELOPE, remaining // (2 + write_n))
        cap = runtime.per_file_byte_cap(ENVELOPE, remaining)
        self.assertEqual(remaining, 264240442)
        self.assertEqual(illegal, Q1_DERIVED_CAP)
        self.assertEqual(cap, ENVELOPE)
        self.assertGreater(cap, Q1_DERIVED_CAP)
        self.assertGreater(remaining, gpu.TRAIN_CHECKPOINT_SET_WORST_BYTES)
        adapter_src = (ROOT / 'spatial_adapter.py').read_text()
        self.assertIn('max_file_bytes=32*1024**2', adapter_src)
        with self.assertRaisesRegex(protocol.Refusal, 'per-file envelope'):
            runtime.per_file_byte_cap(ENVELOPE, ENVELOPE - 1)

    def test_optimizer_npz_at_cap_exceeds_derived_rlimit(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('numpy is not installed in the isolated interpreter')
        rng = np.random.default_rng(7)
        sizes = {}
        for n in (32768, 65536, 98304, 131072):
            arrays = {
                'means': rng.standard_normal((n, 3), dtype=np.float32),
                'scales': rng.standard_normal((n, 3), dtype=np.float32),
                'quats': rng.standard_normal((n, 4), dtype=np.float32),
                'opacities': rng.standard_normal((n,), dtype=np.float32),
                'sh0': rng.standard_normal((n, 1, 3), dtype=np.float32),
                'shN': np.zeros((n, 0, 3), np.float32),
            }
            saved = {}
            for name, value in arrays.items():
                saved[name] = value
                saved[name + '_exp_avg'] = rng.standard_normal(value.shape, dtype=np.float32) if value.size else value
                saved[name + '_exp_avg_sq'] = np.abs(rng.standard_normal(value.shape, dtype=np.float32)) if value.size else value
                saved[name + '_step'] = np.asarray(2000, np.int64)
            buf = io.BytesIO()
            np.savez_compressed(buf, **saved)
            sizes[n] = len(buf.getvalue())
        self.assertLess(sizes[32768], Q1_DERIVED_CAP)
        self.assertGreater(sizes[65536], Q1_DERIVED_CAP)
        self.assertGreater(sizes[131072], Q1_DERIVED_CAP)
        self.assertLess(sizes[131072], ENVELOPE)
        self.assertLess(sizes[65536], ENVELOPE)
        uncompressed_131072 = 131072 * (3 + 3 + 4 + 1 + 3) * 3 * 4
        self.assertGreater(uncompressed_131072, Q1_DERIVED_CAP)
        self.assertLess(uncompressed_131072, ENVELOPE)
        self.assertGreater(sizes[131072], 16 * 1024 ** 2)

    def test_v2_probe_requires_authorized_output_reread(self):
        self.assertEqual(len(gpu.V2_PROBE_OPERATIONS), 17)
        self.assertIn('authorizedOutputReread', gpu.V2_PROBE_OPERATIONS)
        self.assertEqual(probe.V2_PROBE_OPERATIONS, gpu.V2_PROBE_OPERATIONS)
        self.assertIn('authorizedOutputReread', gpu.V3_PROBE_OPERATIONS)
        self.assertEqual(probe.V3_PROBE_OPERATIONS, gpu.V3_PROBE_OPERATIONS)
        identity = {'spatialGpuChildSha256': gpu.V2_GPU_CHILD_SHA256, 'spatialTrainV2Sha256': gpu.V2_TRAIN_HELPER_SHA256, 'analyzerVersion': '1', 'gpuProfileId': 'spatial-cuda/v1', **gpu.F5_BOUNDED_RECIPE}
        def proof():
            return {'schema': 'forensic-gpu-probe/v1', 'success': True, 'checks': {key: True for key in ('networkDenied', 'unixNetworkDenied', 'foreignReadDenied', 'ungrantedInputDenied', 'compilerExecDenied', 'cacheWriteDenied', 'foreignDeviceDenied')}, 'entropy': {'dependency': gpu.entropy_dependency(), 'observed': {'getrandomBytes': 16, 'urandomBytes': 8}, 'checks': {key: True for key in ('urandomWriteDenied', 'urandomReadWriteDenied', 'randomWriteDenied', 'unrelatedDeviceDenied', 'deviceEnumerationDenied', 'devMemDenied')}}, 'reference': {'success': True}, 'v2Implementation': identity, 'v2Probe': {'success': True, 'operations': {key: True for key in gpu.V2_PROBE_OPERATIONS}}, 'gsplatIdentity': {'version': gpu.GSPLAT_PIN_VERSION, 'sourceCommit': gpu.GSPLAT_PIN_COMMIT}, 'runtime': {'computeCapability': [12, 1], 'cpuAffinity': [0, 1], 'prebuiltExtensionSha256': 'a' * 64, 'deviceMemoryBudgetBytes': 8589934592, 'maxMemoryAllocatedBytes': 1024, 'maxMemoryReservedBytes': 2048}}
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        gpu.validate_probe(proof(), tool)
        missing = proof()
        missing['v2Probe']['operations'] = {k: True for k in gpu.V2_PROBE_OPERATIONS if k != 'authorizedOutputReread'}
        with self.assertRaisesRegex(Refusal, 'v2 runtime probe operations are incomplete'):
            gpu.validate_probe(missing, tool)
        historical = proof()
        for key in ('v2Implementation', 'v2Probe', 'gsplatIdentity'):
            historical.pop(key)
        gpu.validate_probe(historical, tool)
        src = inspect.getsource(probe.main)
        self.assertIn('identity_reread', src)
        self.assertIn('authorized output reread', src)
        self.assertIn("capsule.get('probePurpose')notinD1_PROBE_PURPOSES", src.replace(' ', ''))

    def test_remaining_no_write_count_divisor(self):
        src = inspect.getsource(runtime.Runner.remaining)
        self.assertEqual(src.replace(' ', '').count('//'), 0)
        run_src = inspect.getsource(runtime.Runner.run)
        self.assertNotIn('//(2+len(write))', run_src.replace(' ', ''))
        self.assertIn('per_file_byte_cap', run_src)
        self.assertIn('TRAIN_CHECKPOINT_SET_WORST_BYTES', run_src)

    def test_identity_probe_declares_rlimit_witness(self):
        server_src = (ROOT / 'server.py').read_text()
        self.assertIn("('gpu-probe.json','rlimit-witness.bin')", server_src.replace(' ', ''))
        self.assertIn("RLIMIT_WITNESS_NAME='rlimit-witness.bin'", (ROOT / 'spatial_gpu_probe.py').read_text().replace(' ', ''))
        write = [pathlib.Path('/tmp/gpu-probe.json'), pathlib.Path('/tmp/rlimit-witness.bin')]
        leaves = runtime.gpu_self_hash_output_leaves('spatial_gpu_probe', write, None)
        self.assertEqual(leaves, write)


class LandlockTests(unittest.TestCase):
    def proof(self):
        result = subprocess.run(
            [sys.executable, '-I', '-B', str(HERE), '--kernel-probe'],
            stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=8,
            env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'},
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_a_authorized_leaf_can_be_written(self):
        proof = self.proof()
        self.assertIsNone(proof['authorizedWriteErrno'])

    def test_b_authorized_leaf_can_be_reread(self):
        proof = self.proof()
        self.assertIsNone(proof['authorizedRereadErrno'])
        self.assertEqual(proof['authorizedHash'], proof['expectedHash'])
        self.assertTrue(proof['authorizedInReadFiles'])

    def test_c_sibling_unauthorized_output_unreadable(self):
        proof = self.proof()
        self.assertIsNone(proof['siblingWriteErrno'])
        self.assertIn(proof['siblingRereadErrno'], (errno.EACCES, errno.EPERM))
        self.assertFalse(proof['siblingInReadFiles'])

    def test_d_parent_directory_broad_read_not_introduced(self):
        proof = self.proof()
        self.assertFalse(proof['parentInReadDirs'])
        self.assertEqual(proof['readDirs'], [])
        self.assertIn(proof['parentListdirErrno'], (errno.EACCES, errno.EPERM))

    def test_e_historical_output_paths_inaccessible(self):
        proof = self.proof()
        self.assertFalse(proof['historicalInReadFiles'])
        self.assertIn(proof['historicalReadErrno'], (errno.EACCES, errno.EPERM))

    def test_f_host_proc_remains_denied(self):
        proof = self.proof()
        self.assertIn(proof['hostProc1Errno'], (errno.EACCES, errno.EPERM))
        self.assertIsNone(proof['selfMapsErrno'])

    def test_g_external_network_remains_denied(self):
        proof = self.proof()
        self.assertIn(proof['inetErrno'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['unixStreamErrno'], (errno.EACCES, errno.EPERM))

    def test_h_cuda_uvm_sandbox_still_works(self):
        proof = self.proof()
        self.assertIsNone(proof['seqpacketErrno'])
        self.assertIsNone(proof['listen128Errno'])
        self.assertIn(proof['unixStreamErrno'], (errno.EACCES, errno.EPERM))

    def test_i_write_only_report_is_not_readable(self):
        proof = self.proof()
        self.assertIsNone(proof['writeOnlyWriteErrno'])
        self.assertIn(proof['writeOnlyRereadErrno'], (errno.EACCES, errno.EPERM))
        self.assertFalse(proof['writeOnlyInReadFiles'])


if __name__ == '__main__':
    if KERNEL:
        kernel_probe()
    else:
        unittest.main()
