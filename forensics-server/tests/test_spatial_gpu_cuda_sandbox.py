"""PR5 CUDA sandbox regression. Real seccomp/Landlock; no Torch, no live GPU."""
import copy
import ctypes
import errno
import hashlib
import inspect
import json
import os
import pathlib
import resource
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve()
ROOT = HERE.parents[1]
REPO = ROOT.parents[0]
sys.path.insert(0, str(ROOT))
import protocol
import sandbox
import spatial_gpu_runtime as gpu
from protocol import Refusal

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
HEAD_SANDBOX = '99f13c19f99541fdb27e5dee3a660aacdb6883bedb02f021f0efc56ef33f56e9'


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
        return error.errno if error.errno in (errno.EACCES, errno.EPERM) else None
    return None


def seqpacket():
    value = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
    value.close()
    return True


def stream_unix():
    value = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    value.close()
    return True


def inet_stream():
    value = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    value.close()
    return True


def uvm_bind_listen(backlog=128, suffix='ok'):
    value = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
    try:
        value.bind('\0cuda-uvmfd-pr5-' + suffix + '-' + str(os.getpid()))
        value.listen(backlog)
        return True
    finally:
        value.close()


def connect_unix_path():
    value = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
    try:
        value.connect('/tmp/forensics-pr5-unrelated.sock')
    finally:
        value.close()


def write_self_comm():
    path = '/proc/self/task/' + str(os.getpid()) + '/comm'
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_CLOEXEC)
    try:
        os.write(fd, b'pr5cuda\n')
    finally:
        os.close(fd)
    return True


def read_self_maps():
    fd = os.open('/proc/self/maps', os.O_RDONLY | os.O_CLOEXEC)
    try:
        return len(os.read(fd, 64))
    finally:
        os.close(fd)


def read_host_proc():
    fd = os.open('/proc/1/cmdline', os.O_RDONLY | os.O_CLOEXEC)
    try:
        os.read(fd, 8)
    finally:
        os.close(fd)


def apply_filesystem(spec):
    observed_abi = sandbox._libc().syscall(444, 0, 0, 1)
    if observed_abi < 3:
        raise RuntimeError('CUDA sandbox test requires Landlock ABI >= 3')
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
    resource.setrlimit(resource.RLIMIT_FSIZE, (65536, 65536))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    profile = 'seccomp-only'
    abi = sandbox._libc().syscall(444, 0, 0, 1)
    if mode in ('cpu-seccomp',):
        sandbox.restrict_syscalls(lib)
    elif mode in ('gpu-seccomp',):
        sandbox.restrict_gpu_syscalls(lib)
    elif mode in ('gpu-landlock-denied', 'gpu-landlock-self-proc'):
        spec = specification()
        gpu.apply_runtime_entropy(spec)
        if mode == 'gpu-landlock-self-proc':
            gpu.apply_gpu_self_proc(spec)
        abi, profile = apply_filesystem(spec)
        sandbox.restrict_gpu_syscalls(lib)
    else:
        raise RuntimeError('unknown mode ' + mode)
    proof = {
        'mode': mode, 'landlockAbi': abi, 'profile': profile,
        'seqpacket': denied(seqpacket),
        'unixStream': denied(stream_unix),
        'inetStream': denied(inet_stream),
        'socketpair': denied(lambda: socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)),
        'connectUnix': denied(connect_unix_path),
        'listen128': None, 'listen1': None, 'mapsBytes': None, 'mapsErrno': None,
        'commWrite': None, 'hostProc1': denied(read_host_proc),
    }
    if mode != 'cpu-seccomp':
        proof['listen128'] = denied(lambda: uvm_bind_listen(128, 'ok'))
        proof['listen1'] = denied(lambda: uvm_bind_listen(1, 'bad'))
    maps_err = denied(read_self_maps)
    if maps_err is None:
        proof['mapsBytes'] = read_self_maps()
    else:
        proof['mapsErrno'] = maps_err
    proof['commWrite'] = denied(write_self_comm)
    print(json.dumps(proof), flush=True)


class Tests(unittest.TestCase):
    def run_kernel(self, mode):
        return subprocess.run(
            [sys.executable, '-I', '-B', str(HERE), '--kernel-probe', mode],
            stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=8,
            env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'},
        )

    def proof(self, mode):
        result = self.run_kernel(mode)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_a_cpu_filter_reproduces_seqpacket_denial(self):
        proof = self.proof('cpu-seccomp')
        self.assertIn(proof['seqpacket'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['unixStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['inetStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['socketpair'], (errno.EACCES, errno.EPERM))
        self.assertIsNone(proof['mapsErrno'])
        self.assertGreater(proof['mapsBytes'], 0)

    def test_b_gpu_filter_allows_exact_uvm_socket_shape(self):
        proof = self.proof('gpu-seccomp')
        self.assertIsNone(proof['seqpacket'])
        self.assertIsNone(proof['listen128'])
        self.assertIn(proof['listen1'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['unixStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['inetStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['socketpair'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['connectUnix'], (errno.EACCES, errno.EPERM))

    def test_c_external_network_remains_denied_under_gpu_landlock(self):
        proof = self.proof('gpu-landlock-self-proc')
        self.assertIn(proof['inetStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['unixStream'], (errno.EACCES, errno.EPERM))

    def test_d_unrelated_unix_sockets_remain_denied(self):
        proof = self.proof('gpu-landlock-self-proc')
        self.assertIn(proof['unixStream'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['socketpair'], (errno.EACCES, errno.EPERM))
        self.assertIn(proof['connectUnix'], (errno.EACCES, errno.EPERM))
        self.assertIsNone(proof['seqpacket'])
        self.assertIsNone(proof['listen128'])

    def test_e_host_proc_stays_denied_and_self_maps_comm_pass(self):
        denied_maps = self.proof('gpu-landlock-denied')
        self.assertIn(denied_maps['mapsErrno'], (errno.EACCES, errno.EPERM))
        self.assertIn(denied_maps['commWrite'], (errno.EACCES, errno.EPERM))
        self.assertIn(denied_maps['hostProc1'], (errno.EACCES, errno.EPERM))
        allowed = self.proof('gpu-landlock-self-proc')
        self.assertIsNone(allowed['mapsErrno'])
        self.assertGreater(allowed['mapsBytes'], 0)
        self.assertIsNone(allowed['commWrite'])
        self.assertIn(allowed['hostProc1'], (errno.EACCES, errno.EPERM))

    def test_f_resource_envelope_unchanged(self):
        probe = protocol.resources('spatial-runtime-probe')
        self.assertEqual(probe['ramBytes'], 17179869184)
        self.assertEqual(probe['timeoutSeconds'], 120)
        self.assertEqual(probe['gpuProfile']['deviceMemoryBudgetBytes'], 8589934592)
        self.assertEqual(protocol.resources('gaussian-train')['timeoutSeconds'], 1800)
        self.assertEqual(protocol.resources('spatial-render')['timeoutSeconds'], 300)
        self.assertEqual(protocol.resources('spatial-evaluate')['timeoutSeconds'], 120)
        self.assertEqual(protocol.GPU_PROFILE['deviceMemoryBudgetBytes'], 8589934592)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['iterations'], 7000)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['initialGaussians'], 32768)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['maxGaussians'], 131072)

    def test_g_lane_a_hashes_unchanged(self):
        for path, digest in LANE_A.items():
            self.assertEqual(sha256(path), digest, path.name)

    def test_h_cpu_frozen_sources_unchanged(self):
        for name, digest in FROZEN_CPU.items():
            self.assertEqual(sha256(ROOT / name), digest, name)

    def test_i_scientific_v2_sha_unchanged(self):
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(gpu.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(gpu.V2_TRAIN_HELPER_SHA256, V2_HELPER)
        self.assertEqual(gpu.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(gpu.V3_TRAIN_HELPER_SHA256, V3_HELPER)
        self.assertEqual(gpu.GSPLAT_PIN_COMMIT, '512d366b67073d77ca099ede742683c165dfc23b')
        probe_src = (ROOT / 'spatial_gpu_probe.py').read_text()
        self.assertIn('count=64', probe_src)
        self.assertIn('require_optimizer_alignment(splats,optimizers,count)', probe_src)
        self.assertNotIn('require_optimizer_alignment(splats,optimizers,16)', probe_src)
        server_src = (ROOT / 'server.py').read_text()
        self.assertIn('max_file_bytes=32*1024**2)', server_src)
        self.assertNotIn('else 4*1024**2', server_src)

    def test_policy_constants_and_owners(self):
        self.assertEqual(sandbox.AF_UNIX, 1)
        self.assertEqual(sandbox.SOCK_SEQPACKET_CLOEXEC, 524293)
        self.assertEqual(sandbox.UVM_LISTEN_BACKLOG, 128)
        self.assertNotEqual(sha256(ROOT / 'sandbox.py'), HEAD_SANDBOX)
        cpu = inspect.getsource(sandbox.restrict_syscalls)
        gpu_src = inspect.getsource(sandbox.restrict_gpu_syscalls)
        apply_src = inspect.getsource(gpu.apply_gpu_sandbox)
        launch = inspect.getsource(sandbox.apply)
        self.assertIn("'socket','socketpair'", cpu.replace(' ', ''))
        self.assertIn("'bind','listen'", cpu.replace(' ', ''))
        self.assertNotIn('execve', gpu_src)
        self.assertIn('SOCK_SEQPACKET_CLOEXEC', gpu_src)
        self.assertIn('UVM_LISTEN_BACKLOG', gpu_src)
        self.assertIn('restrict_syscalls(seccomp)', launch)
        self.assertIn('apply_gpu_self_proc(spec)', apply_src)
        self.assertIn('apply_gpu_ptxjit_compiler(spec)', apply_src)
        self.assertIn('sandbox.restrict_gpu_syscalls(lib)', apply_src)
        self.assertNotIn('sandbox.restrict_syscalls(lib)', apply_src)
        self.assertNotIn('/tmp', apply_src)
        self.assertNotIn('/sys/devices', apply_src)

    def test_self_proc_grant_is_exact_and_refuses_host_walk(self):
        spec = specification()
        granted = gpu.apply_gpu_self_proc(spec)
        self.assertEqual(granted, {'maps': '/proc/self/maps', 'status': '/proc/self/status', 'task': '/proc/self/task'})
        self.assertEqual(spec['readFiles'][-2:], ['/proc/self/maps', '/proc/self/status'])
        self.assertEqual(spec['writeFiles'][-1], '/proc/self/task')
        again = specification()
        gpu.apply_gpu_self_proc(again)
        gpu.apply_gpu_self_proc(again)
        self.assertEqual(again['writeFiles'].count('/proc/self/task'), 1)
        broad = specification()
        broad['readDirs'] = ['/proc']
        with self.assertRaisesRegex(Refusal, 'broader /proc path'):
            gpu.apply_gpu_self_proc(broad)
        host = specification()
        host['readFiles'] = ['/proc/1/maps']
        with self.assertRaisesRegex(Refusal, 'broader /proc path'):
            gpu.apply_gpu_self_proc(host)

    def test_entropy_then_self_proc_keeps_urandom_sole_device_read(self):
        spec = specification()
        gpu.apply_runtime_entropy(spec)
        gpu.apply_gpu_self_proc(spec)
        self.assertIn('/dev/urandom', spec['readFiles'])
        self.assertEqual([p for p in spec['readFiles'] if p == '/dev' or p.startswith('/dev/')], ['/dev/urandom'])
        self.assertNotIn('/proc', spec['readDirs'])
        self.assertNotIn('/proc/1', spec['readFiles'])
        self.assertNotIn('/proc/1', spec['writeFiles'])


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--kernel-probe':
        kernel_probe(sys.argv[2])
    else:
        unittest.main()
