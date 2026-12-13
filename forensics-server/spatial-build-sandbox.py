"""Provisioning-only CPU compiler boundary; never an analyzer or GPU launcher.

Pinned source may fork compilers inside a dedicated cgroup. It cannot open GPU
devices, network sockets, evidence, credentials, or the owner's home. Landlock
and seccomp are mandatory. The writable tree is disposable and contains no
runtime evidence. Aggregate disk limits are monitored, not filesystem quotas.
"""
import argparse
import ctypes
import errno
import json
import os
import pathlib
import resource
import signal
import subprocess
import sys

import sandbox

LIMITS = {'memoryBytes': 16 * 1024**3, 'maxTasks': 32, 'cpus': 2,
          'wallSeconds': 1800, 'fileBytes': 4 * 1024**3,
          'treeBytes': 16 * 1024**3, 'treeFiles': 50000}
READ = sandbox.READ_FILE | sandbox.READ_DIR
WRITE = READ | sandbox.WRITE_FILE | sandbox.TRUNCATE | (1 << 4) | (1 << 5) | (1 << 7) | (1 << 8) | (1 << 12) | (1 << 13)


def cgroup():
    line = pathlib.Path('/proc/self/cgroup').read_text().strip()
    if not line.startswith('0::/') or '\n' in line:
        raise RuntimeError('Dedicated unified build cgroup required')
    root = pathlib.Path('/sys/fs/cgroup') / line[3:].lstrip('/')
    observed = {key: (root / file).read_text().strip() for key, file in
                [('memoryBytes', 'memory.max'), ('maxTasks', 'pids.max'), ('swapBytes', 'memory.swap.max')]}
    for key in ('memoryBytes', 'maxTasks'):
        if not observed[key].isdecimal() or not 1 <= int(observed[key]) <= LIMITS[key]:
            raise RuntimeError('Unbounded build cgroup: ' + key)
    if observed['swapBytes'] != '0':
        raise RuntimeError('Build cgroup must disable swap')
    return {'path': str(root), **{k: int(v) for k, v in observed.items()}}


def filesystem(read_trees, read_files, executables, writable):
    sandbox.abi()
    libc = sandbox._libc()
    ruleset = sandbox.Ruleset(sandbox.ALL_FS, 3, 3)
    fd = libc.syscall(444, ctypes.byref(ruleset), ctypes.sizeof(ruleset), 0)
    if fd < 0:
        raise OSError(ctypes.get_errno(), 'build landlock_create_ruleset')
    permissions = {}
    for paths, rights in [(read_trees, READ), (read_files, sandbox.READ_FILE),
                          (executables, sandbox.READ_FILE | sandbox.EXECUTE),
                          ([writable], WRITE | sandbox.EXECUTE)]:
        for path in paths:
            resolved = str(pathlib.Path(path).resolve(strict=True))
            permissions[resolved] = permissions.get(resolved, 0) | rights
    permissions['/dev/null'] = sandbox.READ_FILE | sandbox.WRITE_FILE
    try:
        for path, rights in permissions.items():
            pfd = os.open(path, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
            try:
                rule = sandbox.PathRule(rights, pfd)
                if libc.syscall(445, fd, 1, ctypes.byref(rule), 0):
                    raise OSError(ctypes.get_errno(), 'build landlock_add_rule: ' + path)
            finally:
                os.close(pfd)
        if libc.prctl(38, 1, 0, 0, 0) or libc.syscall(446, fd, 0):
            raise OSError(ctypes.get_errno(), 'build filesystem restriction')
    finally:
        os.close(fd)


def syscalls(lib):
    ctx = lib.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError('build seccomp_init failed')
    def deny(name, error=errno.EPERM, conditions=()):
        number = lib.seccomp_syscall_resolve_name(name.encode())
        if number == -1:
            return
        array = (sandbox.ArgCmp * len(conditions))(*conditions)
        if lib.seccomp_rule_add_array(ctx, 0x00050000 | error, number, len(conditions), array):
            raise RuntimeError('build seccomp rule failed: ' + name)
    try:
        for name in ('socket', 'socketpair', 'connect', 'accept', 'accept4', 'bind', 'listen',
                     'sendto', 'sendmsg', 'sendmmsg', 'recvfrom', 'recvmsg', 'recvmmsg',
                     'unshare', 'setns', 'ptrace', 'process_vm_readv', 'process_vm_writev',
                     'pidfd_getfd', 'open_by_handle_at', 'name_to_handle_at', 'mount', 'umount2',
                     'pivot_root', 'chroot', 'fsopen', 'fsconfig', 'fsmount', 'move_mount',
                     'open_tree', 'mount_setattr', 'bpf', 'perf_event_open', 'io_uring_setup',
                     'io_uring_enter', 'io_uring_register', 'keyctl', 'add_key', 'request_key',
                     'kexec_load', 'kexec_file_load', 'reboot', 'swapon', 'swapoff', 'init_module',
                     'finit_module', 'delete_module', 'userfaultfd', 'kill', 'tkill', 'tgkill',
                     'pidfd_send_signal', 'process_madvise', 'process_mrelease', 'mknod', 'mknodat',
                     'setrlimit', 'sched_setaffinity', 'sched_setscheduler', 'sched_setparam',
                     'setpriority', 'ioprio_set', 'kcmp', 'prctl'):
            deny(name)
        deny('clone3', errno.ENOSYS)
        for flag in (0x00800000, 0x02000000, 0x04000000, 0x08000000, 0x10000000,
                     0x20000000, 0x40000000, 0x80000000, 0x00002000):
            deny('clone', conditions=(sandbox.ArgCmp(0, 7, flag, flag),))
        deny('prlimit64', conditions=(sandbox.ArgCmp(2, 1, 0, 0),))
        if lib.seccomp_load(ctx):
            raise RuntimeError('build seccomp_load failed')
    finally:
        lib.seccomp_release(ctx)


def apply(spec):
    proof = cgroup()
    seccomp = sandbox.load_seccomp()
    libc = sandbox._libc()
    if libc.prctl(4, 0, 0, 0, 0):
        raise RuntimeError('Cannot disable build process dumps')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    for key, value in [(resource.RLIMIT_CPU, LIMITS['wallSeconds']),
                       (resource.RLIMIT_FSIZE, LIMITS['fileBytes']), (resource.RLIMIT_NOFILE, 256)]:
        resource.setrlimit(key, (value, value))
    cpus = sorted(os.sched_getaffinity(0))[:LIMITS['cpus']]
    if len(cpus) != LIMITS['cpus']:
        raise RuntimeError('Two build CPUs required')
    os.sched_setaffinity(0, cpus)
    proof.update({'allowedCpus': cpus, 'landlockAbi': sandbox.abi(), 'limits': LIMITS,
                  'network': 'denied', 'gpuDevices': 'denied', 'aggregateDiskEnforcement': 'monitored'})
    metrics = [str(pathlib.Path(proof['path']) / name) for name in ('memory.peak', 'cpu.stat', 'pids.peak')]
    filesystem(spec['readTrees'], spec['readFiles'] + [p for p in metrics if pathlib.Path(p).exists()], spec['executables'], spec['writable'])
    syscalls(seccomp)
    return proof


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('spec')
    args = parser.parse_args()
    spec = json.loads(pathlib.Path(args.spec).read_text())
    os.chdir(spec['cwd'])
    os.umask(0o077)
    proof = apply(spec)
    print(json.dumps({'buildBoundary': proof}), file=sys.stderr, flush=True)
    # No inherited descriptors can bypass Landlock after exec.
    os.closerange(3, 65536)
    result = subprocess.run(spec['argv'], env=spec['environment'], check=False)
    metrics = {}
    for name in ('memory.peak', 'cpu.stat', 'pids.peak'):
        try:
            metrics[name] = (pathlib.Path(proof['path']) / name).read_text().strip()
        except OSError:
            metrics[name] = None
    print(json.dumps({'buildMeasuredResources': metrics, 'exitCode': result.returncode}), file=sys.stderr, flush=True)
    raise SystemExit(result.returncode)


if __name__ == '__main__':
    main()
