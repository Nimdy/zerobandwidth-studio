"""Linux Landlock + seccomp sandbox. No privileged or unsandboxed fallback."""
import ctypes
import ctypes.util
import errno
import os
import resource
import signal
import sys
import pathlib

READ_FILE = 1 << 2
READ_DIR = 1 << 3
EXECUTE = 1
WRITE_FILE = 1 << 1
TRUNCATE = 1 << 14
ALL_FS = (1 << 16) - 1

class Ruleset(ctypes.Structure):
    _fields_ = [('handled_access_fs', ctypes.c_uint64), ('handled_access_net', ctypes.c_uint64), ('scoped', ctypes.c_uint64)]
class PathRule(ctypes.Structure):
    _pack_ = 1
    _fields_ = [('allowed_access', ctypes.c_uint64), ('parent_fd', ctypes.c_int)]
class ArgCmp(ctypes.Structure):
    _fields_ = [('arg', ctypes.c_uint), ('op', ctypes.c_uint), ('datum_a', ctypes.c_uint64), ('datum_b', ctypes.c_uint64)]

def _libc():
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    return libc

def abi():
    value = _libc().syscall(444, 0, 0, 1)
    if value < 6:
        raise RuntimeError('Landlock ABI >= 6 required; available=' + str(value))
    return value

def cgroup_limits():
    """A dedicated kernel cgroup, never a same-UID RLIMIT_NPROC approximation."""
    line = pathlib.Path('/proc/self/cgroup').read_text().strip()
    if not line.startswith('0::/') or '\n' in line:
        raise RuntimeError('Unified dedicated cgroup required')
    root = pathlib.Path('/sys/fs/cgroup') / line[3:].lstrip('/')
    tasks = (root / 'pids.max').read_text().strip()
    memory = (root / 'memory.max').read_text().strip()
    if not tasks.isdecimal() or not memory.isdecimal() or not 1 <= int(tasks) <= 32 or not 1 <= int(memory) <= 2147483648:
        raise RuntimeError('Dedicated TasksMax<=32 and MemoryMax<=2GiB required')
    return {'path':str(root),'maxTasks':int(tasks),'memoryMaxBytes':int(memory)}

def restrict_filesystem(read_files, read_dirs, executable, write_files, loaders=(), devices=()):
    abi()
    libc = _libc()
    ruleset = Ruleset(ALL_FS, 3, 3)
    fd = libc.syscall(444, ctypes.byref(ruleset), ctypes.sizeof(ruleset), 0)
    if fd < 0:
        raise OSError(ctypes.get_errno(), 'landlock_create_ruleset')
    try:
        permissions = {}
        for path in read_files:
            permissions[path] = permissions.get(path, 0) | READ_FILE
        for path in read_dirs:
            permissions[path] = permissions.get(path, 0) | READ_DIR
        permissions[executable] = permissions.get(executable, 0) | READ_FILE | EXECUTE
        for path in loaders:
            permissions[path] = permissions.get(path, 0) | READ_FILE | EXECUTE
        for path in write_files:
            permissions[path] = permissions.get(path, 0) | WRITE_FILE | TRUNCATE
        for path in devices:
            permissions[path] = permissions.get(path, 0) | READ_FILE | WRITE_FILE | (1 << 15)
        for path, access in permissions.items():
            pfd = os.open(path, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
            try:
                if os.path.islink(path):
                    raise RuntimeError('Sandbox allowlist cannot contain symlinks: ' + path)
                rule = PathRule(access, pfd)
                if libc.syscall(445, fd, 1, ctypes.byref(rule), 0) != 0:
                    raise OSError(ctypes.get_errno(), 'landlock_add_rule')
            finally:
                os.close(pfd)
        if libc.prctl(38, 1, 0, 0, 0) != 0:
            raise OSError(ctypes.get_errno(), 'PR_SET_NO_NEW_PRIVS')
        if libc.syscall(446, fd, 0) != 0:
            raise OSError(ctypes.get_errno(), 'landlock_restrict_self')
    finally:
        os.close(fd)

def load_seccomp():
    library = ctypes.util.find_library('seccomp')
    if not library:
        raise RuntimeError('libseccomp unavailable')
    lib = ctypes.CDLL(library, use_errno=True)
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_init.restype = ctypes.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    lib.seccomp_syscall_resolve_name.restype = ctypes.c_int
    lib.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.POINTER(ArgCmp)]
    lib.seccomp_load.argtypes = [ctypes.c_void_p]
    lib.seccomp_release.argtypes = [ctypes.c_void_p]
    return lib

def restrict_syscalls(lib):
    ctx = lib.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError('seccomp_init failed')
    def deny(name, error=errno.EPERM, conditions=()):
        number = lib.seccomp_syscall_resolve_name(name.encode('ascii'))
        if number == -1:
            return
        array = (ArgCmp * len(conditions))(*conditions)
        result = lib.seccomp_rule_add_array(ctx, 0x00050000 | error, number, len(conditions), array)
        if result != 0:
            raise RuntimeError('seccomp rule failed ' + name + ': ' + str(result))
    try:
        for name in ('socket','socketpair','connect','accept','accept4','bind','listen','sendto','sendmsg','sendmmsg','recvfrom','recvmsg','recvmmsg','fork','vfork','unshare','setns','ptrace','process_vm_readv','process_vm_writev','pidfd_getfd','open_by_handle_at','name_to_handle_at','mount','umount2','pivot_root','chroot','fsopen','fsconfig','fsmount','move_mount','open_tree','mount_setattr','bpf','perf_event_open','io_uring_setup','io_uring_enter','io_uring_register','keyctl','add_key','request_key','kexec_load','kexec_file_load','reboot','swapon','swapoff','init_module','finit_module','delete_module','userfaultfd','chmod','fchmod','fchmodat','fchmodat2','chown','fchown','lchown','fchownat','utime','utimes','futimesat','utimensat','prctl','kill','tkill','tgkill'):
            deny(name)
        deny('clone3', errno.ENOSYS)
        for name in ('pidfd_send_signal','process_madvise','process_mrelease','setrlimit','sched_setaffinity','sched_setscheduler','sched_setparam','setpriority','ioprio_set','kcmp'):
            deny(name)
        # Allow querying limits, never modifying this or another process.
        deny('prlimit64',conditions=(ArgCmp(2,1,0,0),))
        # Linux aarch64/x86_64 clone flags are arg0. Require shared thread group;
        # all tasks are independently capped by the verified cgroup pids.max.
        deny('clone', conditions=(ArgCmp(0,7,0x00010000,0),))
        # Namespaces and ptrace cannot be requested even together with CLONE_THREAD.
        for flag in (0x00800000,0x02000000,0x04000000,0x08000000,0x10000000,0x20000000,0x40000000,0x80000000,0x00002000):
            deny('clone', conditions=(ArgCmp(0,7,flag,flag),))
        # CPU has no device grants. The additive GPU profile grants ioctl only
        # on its exact observed CUDA character nodes through Landlock.
        if lib.seccomp_load(ctx) != 0:
            raise RuntimeError('seccomp_load failed')
    finally:
        lib.seccomp_release(ctx)

# CUDA UVM listener: socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0), bind abstract
# cuda-uvmfd-*, listen backlog 128. Proven by candidate_filter.restrict_gpu_syscalls
# and the PR5 A/B witness. CPU restrict_syscalls stays deny-all.
AF_UNIX = 1
SOCK_SEQPACKET_CLOEXEC = 524293
UVM_LISTEN_BACKLOG = 128

def restrict_gpu_syscalls(lib):
    ctx = lib.seccomp_init(0x7fff0000)
    if not ctx:
        raise RuntimeError('seccomp_init failed')
    def deny(name, error=errno.EPERM, conditions=()):
        number = lib.seccomp_syscall_resolve_name(name.encode('ascii'))
        if number == -1:
            return
        array = (ArgCmp * len(conditions))(*conditions)
        result = lib.seccomp_rule_add_array(ctx, 0x00050000 | error, number, len(conditions), array)
        if result != 0:
            raise RuntimeError('seccomp rule failed ' + name + ': ' + str(result))
    try:
        for name in ('socketpair','connect','accept','accept4','sendto','sendmsg','sendmmsg','recvfrom','recvmsg','recvmmsg','fork','vfork','unshare','setns','ptrace','process_vm_readv','process_vm_writev','pidfd_getfd','open_by_handle_at','name_to_handle_at','mount','umount2','pivot_root','chroot','fsopen','fsconfig','fsmount','move_mount','open_tree','mount_setattr','bpf','perf_event_open','io_uring_setup','io_uring_enter','io_uring_register','keyctl','add_key','request_key','kexec_load','kexec_file_load','reboot','swapon','swapoff','init_module','finit_module','delete_module','userfaultfd','chmod','fchmod','fchmodat','fchmodat2','chown','fchown','lchown','fchownat','utime','utimes','futimesat','utimensat','prctl','kill','tkill','tgkill'):
            deny(name)
        # NE rules form OR: every other domain/type/protocol remains denied.
        deny('socket', conditions=(ArgCmp(0,1,AF_UNIX,0),))
        deny('socket', conditions=(ArgCmp(1,1,SOCK_SEQPACKET_CLOEXEC,0),))
        deny('socket', conditions=(ArgCmp(2,1,0,0),))
        deny('listen', conditions=(ArgCmp(1,1,UVM_LISTEN_BACKLOG,0),))
        deny('clone3', errno.ENOSYS)
        for name in ('pidfd_send_signal','process_madvise','process_mrelease','setrlimit','sched_setaffinity','sched_setscheduler','sched_setparam','setpriority','ioprio_set','kcmp'):
            deny(name)
        deny('prlimit64',conditions=(ArgCmp(2,1,0,0),))
        deny('clone', conditions=(ArgCmp(0,7,0x00010000,0),))
        for flag in (0x00800000,0x02000000,0x04000000,0x08000000,0x10000000,0x20000000,0x40000000,0x80000000,0x00002000):
            deny('clone', conditions=(ArgCmp(0,7,flag,flag),))
        if lib.seccomp_load(ctx) != 0:
            raise RuntimeError('seccomp_load failed')
    finally:
        lib.seccomp_release(ctx)

def apply(spec):
    # Resolve/load trusted code before filesystem restrictions, never evidence parsers.
    seccomp = load_seccomp()
    cgroup_limits()
    libc = _libc()
    expected_parent = spec['parentPid']
    if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != expected_parent:
        raise RuntimeError('Parent process changed before sandbox launch')
    if libc.prctl(4, 0, 0, 0, 0) != 0:
        raise RuntimeError('Cannot disable process dumps')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    for key, limit in ((resource.RLIMIT_AS, spec['ramBytes']), (resource.RLIMIT_CPU, spec['cpuSeconds']), (resource.RLIMIT_FSIZE, spec['fileBytes']), (resource.RLIMIT_NOFILE, 64)):
        resource.setrlimit(key, (limit, limit))
    cpus = sorted(os.sched_getaffinity(0))[:spec['threads']]
    if not cpus:
        raise RuntimeError('No permitted CPU')
    os.sched_setaffinity(0, cpus)
    os.umask(0o077)
    restrict_filesystem(spec['readFiles'], spec['readDirs'], spec['executable'], spec['writeFiles'], spec.get('loaders', []))
    restrict_syscalls(seccomp)

def main():
    import json
    # This file is a trusted launcher, never an analyzer chosen by the caller.
    config_fd, release_fd = int(sys.argv[1]), int(sys.argv[2])
    with os.fdopen(config_fd) as f:
        spec = json.load(f)
    libc = _libc()
    if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != spec['parentPid']:
        raise RuntimeError('Launch owner disappeared')
    # No parser begins until its exact PID/start-time has been durably recorded.
    if os.read(release_fd, 1) != b'G':
        raise RuntimeError('Launch was not committed')
    os.close(release_fd)
    if spec.get('gpuProfile'):
        # -I removes the script directory. Only this inventory-pinned trusted
        # launcher directory is restored, before loading its sibling owners.
        sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
        from spatial_gpu_runtime import apply_gpu_sandbox
        apply_gpu_sandbox(spec)
    else:apply(spec)
    environment={'PATH':'/usr/bin:/bin','LC_ALL':'C','LANG':'C','OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','MKL_NUM_THREADS':'1','RAYON_NUM_THREADS':'1','CUDA_VISIBLE_DEVICES':'','PYTHONNOUSERSITE':'1','PYTHONDONTWRITEBYTECODE':'1'}
    if spec.get('gpuProfile'):
        environment.update({'CUDA_VISIBLE_DEVICES':'0','CUDA_HOME':'/nonexistent/forensics-no-compiler','CUDA_MODULE_LOADING':'EAGER','CUDA_CACHE_DISABLE':'1','TORCH_EXTENSIONS_DIR':'/nonexistent/forensics-no-build-cache','TORCHINDUCTOR_CACHE_DIR':'/nonexistent/forensics-no-build-cache','TRITON_CACHE_DIR':'/nonexistent/forensics-no-build-cache','HOME':'/nonexistent/forensics-no-home'})
        environment['LD_LIBRARY_PATH']=':'.join(spec['runtimeLibraryPath'])
        environment['TORCHINDUCTOR_CACHE_DIR']=spec['runtimeCacheDirectory']['path']
        environment['TORCHINDUCTOR_FORCE_DISABLE_CACHES']='1'
    os.execve(spec['executable'], spec['argv'], environment)

if __name__ == '__main__':
    main()
