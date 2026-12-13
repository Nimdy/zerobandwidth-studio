"""Real CPU kernel entropy boundary; no Torch, CUDA, network I/O or live data.

ABI >= 6 uses the unchanged production filesystem/seccomp owners. On this
development host's ABI 3, ONLY the test ruleset structure/mask is reduced to
the filesystem rights that kernel supports; the actual production permission
builder and seccomp filter still execute. This is a narrow entropy-permission
proof, not qualification of the full Spark ABI 8 isolation profile. Production
abi() still refuses ABI < 6. Unsupported test kernels fail, never skip.
"""
import copy
import ctypes
import errno
import json
import os
import pathlib
import resource
import socket
import stat
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[1]))
import sandbox
import spatial_gpu_runtime as gpu
from protocol import Refusal

EXPECTED = {
    'schema': 'forensic-runtime-entropy/v1',
    'policySource': 'spatial_gpu_runtime.entropy_dependency/v1',
    'getrandom': 'existing-allowed',
    'device': {
        'path': '/dev/urandom', 'type': 'character', 'major': 1, 'minor': 9,
        'access': 'read-only', 'landlockAccess': 'READ_FILE',
    },
}


def specification():
    return {
        'runtimeEntropy': copy.deepcopy(EXPECTED), 'readFiles': [],
        'readDirs': [], 'writeFiles': [], 'devices': [],
        'executable': str(pathlib.Path(sys.executable).resolve()), 'loaders': [],
    }


def opened(path, flags, read=False):
    fd = os.open(path, flags | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        return len(os.read(fd, 32)) if read else True
    finally:
        os.close(fd)


def denied(operation):
    try:
        operation()
    except OSError as error:
        return error.errno if error.errno in (errno.EACCES, errno.EPERM) else None
    return None


def socket_created(family):
    value = socket.socket(family, socket.SOCK_STREAM)
    value.close()
    return True


def kernel_probe(mode, fixture):
    """All tested descriptors are opened after restriction, not inherited."""
    observed_abi = sandbox._libc().syscall(444, 0, 0, 1)
    if observed_abi < 3:
        raise RuntimeError('Real entropy boundary test requires Landlock ABI >= 3')
    lib = sandbox.load_seccomp()
    # Causal controls: these operations work before restriction. No bytes are
    # written to any device, including in the deliberate writable mutant.
    assert opened('/dev/urandom', os.O_RDONLY, True) == 32
    assert opened('/dev/urandom', os.O_WRONLY)
    assert opened('/dev/urandom', os.O_RDWR)
    assert opened('/dev/random', os.O_WRONLY)
    assert opened('/dev/zero', os.O_RDONLY, True) == 32
    assert opened(fixture, os.O_RDONLY, True) == 32
    assert os.listdir('/dev')
    assert socket_created(socket.AF_INET) and socket_created(socket.AF_UNIX)
    mem_present = os.path.exists('/dev/mem')
    mem_before = None
    if mem_present:
        try:
            mem_before = 'openable' if opened('/dev/mem', os.O_RDONLY) else None
        except OSError as error:
            mem_before = error.errno
    spec = specification()
    if mode != 'old':
        gpu.apply_runtime_entropy(spec)
    if mode == 'remove-read':
        spec['readFiles'].remove('/dev/urandom')
    if mode == 'broad-write':
        # A real permission-builder mutation: every READ_FILE grant accidentally
        # includes WRITE_FILE. The post-enforcement write-open assertion must fail.
        sandbox.READ_FILE |= sandbox.WRITE_FILE
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024**2, 256 * 1024**2))
    resource.setrlimit(resource.RLIMIT_FSIZE, (65536, 65536))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    args = (spec['readFiles'], spec['readDirs'], spec['executable'], spec['writeFiles'])
    if observed_abi >= 6:
        sandbox.restrict_filesystem(*args)
        profile = 'production-ABI>=6'
    else:
        class FilesystemOnlyRuleset(ctypes.Structure):
            _fields_ = [('handled_access_fs', ctypes.c_uint64)]

            def __init__(self, handled_access_fs, _network, _scoped):
                super().__init__(handled_access_fs)

        # Keep production restrict_filesystem itself, including rule construction,
        # NOFOLLOW and restrict_self. ABI 3 has filesystem rights through TRUNCATE;
        # it lacks the later IOCTL, network and scope structure members.
        with patch.object(sandbox, 'Ruleset', FilesystemOnlyRuleset), \
             patch.object(sandbox, 'ALL_FS', (1 << 15) - 1), \
             patch.object(sandbox, 'abi', lambda: observed_abi):
            sandbox.restrict_filesystem(*args)
        profile = 'test-only-ABI3-filesystem-with-production-seccomp'
    sandbox.restrict_syscalls(lib)
    if mode == 'old':
        old_denial = denied(lambda: opened('/dev/urandom', os.O_RDONLY, True))
        assert old_denial in (errno.EACCES, errno.EPERM), 'old allowlist must deny entropy read'
        entropy_bytes = None
    else:
        entropy_bytes = opened('/dev/urandom', os.O_RDONLY, True)
        assert entropy_bytes == 32, 'exact entropy read grant did not reach the kernel'
        old_denial = None
    random_bytes = len(os.getrandom(32, 0))
    assert random_bytes == 32, 'existing getrandom syscall must remain usable'
    checks = {
        'urandomWrite': denied(lambda: opened('/dev/urandom', os.O_WRONLY)),
        'urandomReadWrite': denied(lambda: opened('/dev/urandom', os.O_RDWR)),
        'randomWrite': denied(lambda: opened('/dev/random', os.O_WRONLY)),
        'zeroRead': denied(lambda: opened('/dev/zero', os.O_RDONLY, True)),
        'foreignFileRead': denied(lambda: opened(fixture, os.O_RDONLY, True)),
        'deviceEnumeration': denied(lambda: os.listdir('/dev')),
        'ipv4Socket': denied(lambda: socket_created(socket.AF_INET)),
        'unixSocket': denied(lambda: socket_created(socket.AF_UNIX)),
    }
    if mem_present:
        checks['memRead'] = denied(lambda: opened('/dev/mem', os.O_RDONLY))
    for name, result in checks.items():
        assert result in (errno.EACCES, errno.EPERM), name + ' unexpectedly permitted'
    print(json.dumps({
        'mode': mode, 'landlockAbi': observed_abi, 'profile': profile,
        'entropyBytes': entropy_bytes, 'getrandomBytes': random_bytes,
        'oldEntropyReadErrno': old_denial, 'denials': checks,
        'devMem': {'present': mem_present, 'preRestrictionOpen': mem_before},
        'scope': 'CPU entropy rights only; no full GPU/cgroup qualification',
    }), flush=True)


class RuntimeEntropyTests(unittest.TestCase):
    def run_kernel(self, mode):
        with tempfile.TemporaryDirectory(prefix='forensics-entropy-test-') as directory:
            source = pathlib.Path(directory) / 'foreign-input'
            source.write_bytes(b'isolated test data, never granted to the child sandbox')
            return subprocess.run(
                [sys.executable, '-I', '-B', str(HERE), '--kernel-probe', mode, str(source)],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=8,
                env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'},
            )

    def test_exact_descriptor_and_only_read_file_append(self):
        descriptor = gpu.entropy_dependency()
        self.assertEqual(descriptor, EXPECTED)
        info = os.stat('/dev/urandom', follow_symlinks=False)
        self.assertTrue(stat.S_ISCHR(info.st_mode))
        self.assertEqual((os.major(info.st_rdev), os.minor(info.st_rdev)), (1, 9))
        spec = specification()
        spec['readFiles'] = ['/existing/pinned-module.py']
        before = copy.deepcopy(spec)
        result = gpu.apply_runtime_entropy(spec)
        self.assertEqual(result, EXPECTED)
        self.assertEqual(spec, {**before, 'readFiles': ['/existing/pinned-module.py', '/dev/urandom']})
        with self.assertRaises(Refusal):
            gpu.apply_runtime_entropy(spec)

    def test_descriptor_drift_refuses_before_granting_any_path(self):
        changes = [
            lambda d: d.update(schema='forensic-runtime-entropy/v2'),
            lambda d: d.update(policySource='caller'),
            lambda d: d.update(getrandom='new-permission'),
            lambda d: d.update(extra=True),
            lambda d: d['device'].update(path='/dev/random'),
            lambda d: d['device'].update(type='regular'),
            lambda d: d['device'].update(major=2),
            lambda d: d['device'].update(minor=8),
            lambda d: d['device'].update(access='read-write'),
            lambda d: d['device'].update(landlockAccess='READ_FILE|WRITE_FILE'),
            lambda d: d['device'].update(extra=True),
        ]
        for change in changes:
            with self.subTest(change=changes.index(change)):
                spec = specification()
                change(spec['runtimeEntropy'])
                before = copy.deepcopy(spec)
                with self.assertRaises(Refusal):
                    gpu.apply_runtime_entropy(spec)
                self.assertEqual(spec, before)

    def test_actual_regular_symlink_and_foreign_character_nodes_refuse(self):
        # Substitute only the O_PATH descriptor returned for the fixed lookup;
        # validation still inspects real kernel metadata, including a symlink
        # opened with NOFOLLOW rather than the valid node it points to.
        original_open = os.open
        with tempfile.TemporaryDirectory(prefix='forensics-entropy-identity-') as directory:
            regular = pathlib.Path(directory) / 'regular'
            regular.write_bytes(b'not a device')
            link = pathlib.Path(directory) / 'symlink'
            link.symlink_to('/dev/urandom')
            for target in (str(regular), str(link), '/dev/zero'):
                with self.subTest(target=target):
                    observed = []

                    def substitute(path, flags):
                        self.assertEqual(path, '/dev/urandom')
                        self.assertEqual(flags, os.O_PATH | os.O_NOFOLLOW | os.O_CLOEXEC)
                        fd = original_open(target, flags)
                        observed.append(fd)
                        return fd

                    with patch.object(gpu.os, 'open', substitute):
                        with self.assertRaises(Refusal):
                            gpu.entropy_dependency()
                    self.assertEqual(len(observed), 1)
                    with self.assertRaises(OSError) as closed:
                        os.fstat(observed[0])
                    self.assertEqual(closed.exception.errno, errno.EBADF)

    def test_same_minor_foreign_major_refuses(self):
        # No privileged device creation: exercise the independent major-number
        # guard with explicitly modeled fstat metadata over a real O_PATH fd.
        info = types.SimpleNamespace(st_mode=stat.S_IFCHR | 0o666, st_rdev=os.makedev(2, 9))
        with patch.object(gpu.os, 'fstat', return_value=info):
            with self.assertRaises(Refusal):
                gpu.entropy_dependency()

    def test_existing_duplicate_writable_device_and_tree_grants_refuse(self):
        changes = [
            ('readFiles', ['/dev/urandom']),
            ('readFiles', ['/dev']),
            ('readFiles', ['/']),
            ('readDirs', ['/dev']),
            ('readDirs', ['/']),
            ('writeFiles', ['/dev/urandom']),
            ('writeFiles', ['/dev']),
            ('writeFiles', ['/']),
            ('devices', [{'path': '/dev/urandom'}]),
        ]
        for key, value in changes:
            with self.subTest(key=key, value=value):
                spec = specification()
                spec[key] = value
                before = copy.deepcopy(spec)
                with self.assertRaises(Refusal):
                    gpu.apply_runtime_entropy(spec)
                self.assertEqual(spec, before)

    def test_original_allowlist_reproduces_real_kernel_entropy_read_denial(self):
        result = self.run_kernel('old')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        proof = json.loads(result.stdout)
        self.assertIn(proof['oldEntropyReadErrno'], (errno.EACCES, errno.EPERM))
        self.assertIsNone(proof['entropyBytes'])
        self.assertEqual(proof['getrandomBytes'], 32)

    def test_production_abi_minimum_remains_enforced(self):
        observed_abi = sandbox._libc().syscall(444, 0, 0, 1)
        self.assertGreaterEqual(observed_abi, 3, 'Test kernel must enforce the required filesystem rights')
        if observed_abi < 6:
            with self.assertRaisesRegex(RuntimeError, 'Landlock ABI >= 6 required'):
                sandbox.abi()
        else:
            self.assertEqual(sandbox.abi(), observed_abi)

    def test_exact_read_grant_preserves_all_real_kernel_negative_controls(self):
        result = self.run_kernel('fixed')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        proof = json.loads(result.stdout)
        self.assertEqual(proof['entropyBytes'], 32)
        self.assertEqual(proof['getrandomBytes'], 32)
        self.assertGreaterEqual(proof['landlockAbi'], 3)
        self.assertTrue(all(value in (errno.EACCES, errno.EPERM) for value in proof['denials'].values()))

    def test_removing_exact_read_grant_is_caught_by_real_kernel_control(self):
        result = self.run_kernel('remove-read')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('PermissionError', result.stderr)
        self.assertIn('/dev/urandom', result.stderr)

    def test_accidental_write_grant_is_caught_before_any_device_write(self):
        result = self.run_kernel('broad-write')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('AssertionError: urandomWrite unexpectedly permitted', result.stderr)


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--kernel-probe':
        kernel_probe(sys.argv[2], sys.argv[3])
    else:
        unittest.main()
