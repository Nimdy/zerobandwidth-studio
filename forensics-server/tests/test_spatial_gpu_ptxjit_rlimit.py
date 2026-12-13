"""PTX JIT compiler grant and per-file RLIMIT_FSIZE envelope.

Landlock/seccomp kernel probes. No Torch. No live GPU. No science change.
"""
import ctypes
import errno
import hashlib
import inspect
import json
import os
import pathlib
import resource
import signal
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
import spatial_gpu_probe as probe
from protocol import Refusal
if not KERNEL:
    import runtime

V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
LANE_A = {
    REPO / 'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
    REPO / 'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
    ROOT / 'protocol.py': '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31',
}
FROZEN_CPU = {
    'spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
    'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
}
ENVELOPE = 32 * 1024 ** 2
SCRATCH = 268435456
RESERVE = 4 * 1024 ** 2
Q1_REQUEST_BYTES = 710
Q1_ILLEGAL = 9111739
WITNESS_BYTES = 10 * 1024 ** 2 + 1


def sha256(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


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
        return error.errno if error.errno in (errno.EACCES, errno.EPERM, errno.EFBIG) else None
    return None


def apply_filesystem(spec):
    observed_abi = sandbox._libc().syscall(444, 0, 0, 1)
    if observed_abi < 3:
        raise RuntimeError('ptxjit/rlimit test requires Landlock ABI >= 3')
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


def kernel_probe(mode):
    lib = sandbox.load_seccomp()
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 ** 2, 256 * 1024 ** 2))
    resource.setrlimit(resource.RLIMIT_FSIZE, (ENVELOPE, ENVELOPE))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
    parent = pathlib.Path(tempfile.mkdtemp(prefix='f5-ptxjit-rlimit-'))
    compiler = parent / 'libnvidia-ptxjitcompiler.so.580.173.02'
    compiler.write_bytes(b'fake-ptxjit')
    sibling = parent / 'unrelated-sibling.bin'
    sibling.write_bytes(b'sibling')
    witness = parent / 'rlimit-witness.bin'
    over = parent / 'over-envelope.bin'
    for path in (witness, over):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        os.close(fd)
    spec = specification()
    spec['readDirs'] = [str(parent)]
    gpu.apply_runtime_entropy(spec)
    gpu.apply_gpu_self_proc(spec)
    spec['writeFiles'] = [str(witness), str(over), *spec['writeFiles']]
    granted = None
    if mode == 'ptxjit-granted':
        granted = gpu.apply_gpu_ptxjit_compiler(spec, candidates=[str(compiler)], allowed_parents={str(parent)})
    abi, profile = apply_filesystem(spec)
    sandbox.restrict_gpu_syscalls(lib)
    compiler_read = denied(lambda: compiler.read_bytes())
    sibling_read = denied(lambda: sibling.read_bytes())
    inet = denied(lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM).close())
    unix_stream = denied(lambda: socket.socket(socket.AF_UNIX, socket.SOCK_STREAM).close())
    host_proc = denied(lambda: pathlib.Path('/proc/1/cmdline').read_bytes())
    maps_err = denied(lambda: pathlib.Path('/proc/self/maps').read_bytes())
    seqpacket = denied(lambda: socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET).close())
    listen128 = None
    try:
        value = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        try:
            value.bind('\0cuda-uvmfd-ptxjit-' + str(os.getpid()))
            value.listen(128)
        finally:
            value.close()
    except OSError as error:
        listen128 = error.errno if error.errno in (errno.EACCES, errno.EPERM) else None
    legal = os.open(witness, os.O_WRONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        remain = WITNESS_BYTES
        chunk = b'\x5a' * min(1024 * 1024, remain)
        while remain:
            n = os.write(legal, chunk if len(chunk) <= remain else chunk[:remain])
            remain -= n
        os.fsync(legal)
        legal_errno = None
        legal_size = witness.stat().st_size
    except OSError as error:
        legal_errno = error.errno
        legal_size = witness.stat().st_size
    finally:
        os.close(legal)
    over_fd = os.open(over, os.O_WRONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    over_errno = None
    try:
        remain = ENVELOPE + 1
        chunk = b'\x5a' * min(1024 * 1024, remain)
        while remain:
            n = os.write(over_fd, chunk if len(chunk) <= remain else chunk[:remain])
            remain -= n
        os.fsync(over_fd)
    except OSError as error:
        over_errno = error.errno
    finally:
        os.close(over_fd)
    proof = {
        'mode': mode, 'landlockAbi': abi, 'profile': profile,
        'grantedPath': None if granted is None else granted['path'],
        'compilerInReadFiles': str(compiler) in spec['readFiles'],
        'compilerReadErrno': compiler_read,
        'siblingReadErrno': sibling_read,
        'inetErrno': inet,
        'unixStreamErrno': unix_stream,
        'hostProc1Errno': host_proc,
        'selfMapsErrno': maps_err,
        'seqpacketErrno': seqpacket,
        'listen128Errno': listen128,
        'legalWriteErrno': legal_errno,
        'legalWriteBytes': legal_size,
        'overWriteErrno': over_errno,
        'tmpInReadDirs': '/tmp' in spec['readDirs'],
        'procInReadDirs': '/proc' in spec['readDirs'],
    }
    print(json.dumps(proof), flush=True)


class UnitTests(unittest.TestCase):
    def test_a_ssim_source_and_loss_unchanged(self):
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        src = (ROOT / 'spatial_train_v2.py').read_text()
        self.assertIn('LOSS_LAMBDA = 0.2', src)
        self.assertIn('(1.0 - LOSS_LAMBDA) * l1 + LOSS_LAMBDA * (1.0 - ssim)', src)
        self.assertIn('def ssim_map_torch(torch, F, pred, target, window_size=11, sigma=1.5):', src)
        self.assertIn('F.conv2d', src)
        self.assertIn('groups=channel', src)
        self.assertNotIn('cudnn.enabled', src)
        photometric = src[src.index('def photometric_loss_torch'):src.index('def default_strategy_bounded_v2_step_post_backward')]
        self.assertNotIn('.cpu()', photometric)

    def test_b_denied_ptxjit_is_absent_without_grant(self):
        spec = specification()
        self.assertFalse(any('ptxjitcompiler' in path for path in spec['readFiles']))
        apply_src = inspect.getsource(gpu.apply_gpu_sandbox)
        self.assertIn('apply_gpu_ptxjit_compiler(spec)', apply_src)
        self.assertNotIn('CUDNN', apply_src)
        self.assertNotIn('torch.backends', apply_src)

    def test_c_ptxjit_grant_is_exact_file_and_refuses_symlink(self):
        parent = pathlib.Path(tempfile.mkdtemp(prefix='f5-ptxjit-unit-'))
        regular = parent / 'libnvidia-ptxjitcompiler.so.580.173.02'
        regular.write_bytes(b'fake-ptxjit')
        spec = specification()
        granted = gpu.apply_gpu_ptxjit_compiler(spec, candidates=[str(regular)], allowed_parents={str(parent)})
        self.assertEqual(granted['path'], str(regular))
        self.assertEqual(granted['landlockAccess'], 'READ_FILE')
        self.assertIn(str(regular), spec['readFiles'])
        gpu.apply_gpu_ptxjit_compiler(spec, candidates=[str(regular)], allowed_parents={str(parent)})
        self.assertEqual(spec['readFiles'].count(str(regular)), 1)
        link = parent / 'libnvidia-ptxjitcompiler.so.1'
        link.symlink_to(regular)
        via_soname = gpu.resolve_gpu_ptxjit_compiler(candidates=[str(link)], allowed_parents={str(parent)})
        self.assertEqual(via_soname, str(regular))
        self.assertFalse(pathlib.Path(via_soname).is_symlink())
        escaped = pathlib.Path(tempfile.mkdtemp(prefix='f5-ptxjit-escape-')) / 'libnvidia-ptxjitcompiler.so.580.173.02'
        escaped.write_bytes(b'no')
        with self.assertRaisesRegex(Refusal, 'escaped'):
            gpu.resolve_gpu_ptxjit_compiler(candidates=[str(escaped)], allowed_parents={str(parent)})
        writable = specification()
        writable['writeFiles'] = [str(parent)]
        with self.assertRaisesRegex(Refusal, 'writable'):
            gpu.apply_gpu_ptxjit_compiler(writable, candidates=[str(regular)], allowed_parents={str(parent)})

    def test_d_q1_remaining_now_yields_32mib(self):
        remaining = SCRATCH - Q1_REQUEST_BYTES - RESERVE
        self.assertEqual(runtime.per_file_byte_cap(ENVELOPE, remaining), ENVELOPE)
        self.assertEqual(min(ENVELOPE, remaining // (2 + 27)), Q1_ILLEGAL)
        self.assertGreater(WITNESS_BYTES, Q1_ILLEGAL)
        self.assertLessEqual(WITNESS_BYTES, ENVELOPE)
        self.assertLess(gpu.TRAIN_CHECKPOINT_SET_WORST_BYTES, SCRATCH - RESERVE)
        self.assertEqual(gpu.TRAIN_CHECKPOINT_SET_WORST_BYTES, 114307567)

    def test_e_over_envelope_refused_before_exec(self):
        with self.assertRaisesRegex(Refusal, 'per-file envelope'):
            runtime.per_file_byte_cap(ENVELOPE, ENVELOPE - 1)
        with self.assertRaisesRegex(Refusal, 'per-file envelope'):
            runtime.per_file_byte_cap(ENVELOPE, 0)

    def test_f_outputs_still_enforces_total_scratch(self):
        src = inspect.getsource(runtime.Runner.outputs)
        self.assertIn("sum(x['byteLength']forxinresult)>self.request['resources']['scratchBytes']", src.replace(' ', ''))
        self.assertIn("scratch-limit", src)

    def test_k_scientific_source_hashes_unchanged(self):
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(gpu.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(gpu.V2_TRAIN_HELPER_SHA256, V2_HELPER)
        self.assertEqual(gpu.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(gpu.V3_TRAIN_HELPER_SHA256, V3_HELPER)
        self.assertEqual(probe.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(probe.V2_TRAIN_HELPER_SHA256, V2_HELPER)
        self.assertEqual(probe.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(probe.V3_TRAIN_HELPER_SHA256, V3_HELPER)

    def test_l_lane_a_unchanged(self):
        for path, digest in LANE_A.items():
            self.assertEqual(sha256(path), digest, path.name)

    def test_m_cpu_frozen_sources_unchanged(self):
        for name, digest in FROZEN_CPU.items():
            self.assertEqual(sha256(ROOT / name), digest, name)
        self.assertEqual(sha256(ROOT / 'sandbox.py'), 'ba7c0f4c26fecef39185eef98fdbe927bd31adfc0dd5984cffef4ebf75c34d65')

    def test_probe_writes_witness_only_on_identity(self):
        src = inspect.getsource(probe.main)
        self.assertIn('write_rlimit_witness', src)
        self.assertIn('fileByteCap', src)
        self.assertIn("identity_reread", src)
        self.assertEqual(probe.RLIMIT_WITNESS_BYTES, WITNESS_BYTES)
        self.assertEqual(probe.FROZEN_MAX_FILE_BYTES, ENVELOPE)


class LandlockTests(unittest.TestCase):
    def proof(self, mode):
        result = subprocess.run(
            [sys.executable, '-I', '-B', str(HERE), '--kernel-probe', mode],
            stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=15,
            env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'},
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_b_denied_configuration_cannot_read_compiler(self):
        proof = self.proof('ptxjit-denied')
        self.assertFalse(proof['compilerInReadFiles'])
        self.assertIn(proof['compilerReadErrno'], (errno.EACCES, errno.EPERM))

    def test_c_granted_compiler_is_readable(self):
        proof = self.proof('ptxjit-granted')
        self.assertTrue(proof['compilerInReadFiles'])
        self.assertIsNone(proof['compilerReadErrno'])
        self.assertEqual(pathlib.Path(proof['grantedPath']).name, 'libnvidia-ptxjitcompiler.so.580.173.02')

    def test_d_legal_witness_write_succeeds(self):
        proof = self.proof('ptxjit-granted')
        self.assertIsNone(proof['legalWriteErrno'])
        self.assertEqual(proof['legalWriteBytes'], WITNESS_BYTES)
        self.assertGreater(proof['legalWriteBytes'], Q1_ILLEGAL)
        self.assertLessEqual(proof['legalWriteBytes'], ENVELOPE)

    def test_e_over_32mib_write_fails(self):
        proof = self.proof('ptxjit-granted')
        self.assertEqual(proof['overWriteErrno'], errno.EFBIG)

    def test_g_sibling_unauthorized_read_fails(self):
        proof = self.proof('ptxjit-granted')
        self.assertIn(proof['siblingReadErrno'], (errno.EACCES, errno.EPERM))

    def test_h_external_network_remains_denied(self):
        proof = self.proof('ptxjit-granted')
        self.assertIn(proof['inetErrno'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['unixStreamErrno'], (errno.EACCES, errno.EPERM))

    def test_i_host_proc_remains_denied(self):
        proof = self.proof('ptxjit-granted')
        self.assertIn(proof['hostProc1Errno'], (errno.EACCES, errno.EPERM))
        self.assertIsNone(proof['selfMapsErrno'])
        self.assertFalse(proof['procInReadDirs'])
        self.assertFalse(proof['tmpInReadDirs'])

    def test_j_cuda_uvm_stays_functional(self):
        proof = self.proof('ptxjit-granted')
        self.assertIsNone(proof['seqpacketErrno'])
        self.assertIsNone(proof['listen128Errno'])


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--kernel-probe':
        kernel_probe(sys.argv[2])
    else:
        unittest.main()
