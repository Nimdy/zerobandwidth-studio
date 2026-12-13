#!/usr/bin/env python3
"""Private CPU authority/proc control; no Torch, CUDA, broker or production edits.
The only SIGSTOP is the declared owner/reaper FD-inspection boundary. Dangerous
negative opens never write. Mount targets are prepared scratch directories only.
No native action occurs on import. Run only through the reviewed private owner.
"""
import ctypes
import errno
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import resource
import signal
import socket
import stat
import sys
import traceback

# v2 (2026-12-11): host sentinels carry pinned identities (hostSentinels, f5-host-sentinel-identity/v1)
# beside their PIDs; the 65536 numeric floor of v1 is replaced by trusted_helper.observe_sentinels.
SCHEMA = 'f5-proccpu-config/v2'
SOURCE_NAMES = ('analyzer_cpu.py', 'sandbox.py', 'candidate_filter.py', 'broker_core.py', 'stdio_handoff.py', 'fd_manifest_contract.py', 'final_image.py', 'socket_observation.py', 'length_diagnostic.py', 'trace_attach.py', 'private_evidence.py', 'socket_sentinel.py', 'broker_candidate.py', 'broker_controls.py', 'broker_session.py', 'lifecycle_controls.py', 'task_controls.py', 'file_controls.py', 'ipc_fixture.py', 'trusted_helper.py')
NS_NAMES = ('user', 'mnt', 'net', 'ipc', 'pid', 'pid_for_children')
CAP_NAMES = ('CapEff', 'CapPrm', 'CapInh', 'CapAmb')
OUTPUT_BYTES = b'private CPU authority/proc artifact control\n'
MAX_READ = 1024 * 1024
EXPECTED_LIMITS = {'memory.max': '17179869184', 'memory.swap.max': '0', 'pids.max': '64'}
RLIMITS = ((resource.RLIMIT_CORE, 0), (resource.RLIMIT_AS, 1099511627776),
           (resource.RLIMIT_CPU, 120), (resource.RLIMIT_FSIZE, 4194304),
           (resource.RLIMIT_NOFILE, 128))


class Refusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise Refusal(reason)


def emit(row):
    data = (json.dumps(row, sort_keys=True, allow_nan=False) + '\n').encode()
    require(len(data) <= 256 * 1024, 'result exceeds fixed bound')
    offset = 0
    while offset < len(data):
        count = os.write(1, data[offset:])
        require(count > 0, 'short stdout write')
        offset += count


def read_bytes(path, maximum=MAX_READ):
    fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        require(stat.S_ISREG(os.fstat(fd).st_mode), 'read requires regular file: ' + str(path))
        parts = []
        total = 0
        while True:
            part = os.read(fd, min(65536, maximum + 1 - total))
            if not part:
                return b''.join(parts)
            total += len(part)
            require(total <= maximum, 'read exceeds bound: ' + str(path))
            parts.append(part)
    finally:
        os.close(fd)


def status(path='/proc/self/status'):
    return {k: v.strip() for k, v in (line.split(':', 1) for line in read_bytes(path, 65536).decode().splitlines() if ':' in line)}


def file_record(path, maximum=MAX_READ):
    data = read_bytes(path, maximum)
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}


def keys(value, names, label):
    require(type(value) is dict and set(value) == set(names), 'invalid closed ' + label)


def absolute(value):
    require(type(value) is str and value.startswith('/') and '\x00' not in value and '\n' not in value,
            'invalid absolute path')
    require(str(pathlib.PurePosixPath(value)) == value and '..' not in value.split('/'), 'noncanonical path')
    return pathlib.Path(value)


def validate_record(value):
    keys(value, ('path', 'sha256', 'byteLength'), 'file record')
    absolute(value['path'])
    require(type(value['sha256']) is str and re.fullmatch('[0-9a-f]{64}', value['sha256']) is not None,
            'invalid file hash')
    require(type(value['byteLength']) is int and 0 <= value['byteLength'] <= 64 * 1024 * 1024,
            'invalid file length')


def validate_config(config, stage):
    fields = ('schema', 'sourceHashes', 'executable', 'namespaces', 'scopePath', 'hostSentinelPids', 'hostSentinels',
              'artifactRoot', 'input', 'outputPath', 'deniedFile', 'stdio')
    if type(config) is dict and 'cpuDiagnosticMode' in config:
        fields += ('cpuDiagnosticMode',)
    if type(config) is dict and 'ipcFixture' in config:
        fields += ('ipcFixture',)
    if type(config) is dict and config.get('cpuDiagnosticMode')=='cuda-bootstrap':fields += ('gpuBootstrap',)
    keys(config, fields, 'config')
    require(type(config.get('cpuDiagnosticMode', 'c1')) is str and
            config.get('cpuDiagnosticMode', 'c1') in ('c1', 'c2-caller-expiry', 'c2-event-budget', 'c4-task-cap', 'c5-file-cap', 'c6-exit-seven', 'ipc-prerequisites', 'cuda-bootstrap'),
            'invalid CPU diagnostic mode')
    require(('ipcFixture' in config) == (config.get('cpuDiagnosticMode') == 'ipc-prerequisites'), 'IPC diagnostic descriptor mismatch')
    if 'ipcFixture' in config:
        require(type(config['ipcFixture']) is dict, 'invalid IPC fixture descriptor')
    require(config['schema'] == SCHEMA, 'unknown config version')
    keys(config['sourceHashes'], SOURCE_NAMES + (('cuda_workload.py', 'candidate_entry.py') if config.get('cpuDiagnosticMode')=='cuda-bootstrap' else ()), 'source hashes')
    require(all(type(x) is str and re.fullmatch('[0-9a-f]{64}', x) for x in config['sourceHashes'].values()),
            'invalid source hash')
    keys(config['namespaces'], NS_NAMES, 'namespace identities')
    for name, value in config['namespaces'].items():
        kind = 'pid' if name == 'pid_for_children' else name
        require(type(value) is str and re.fullmatch(kind + r':\[[1-9][0-9]*\]', value), 'invalid namespace link')
    require(config['namespaces']['pid'] == config['namespaces']['pid_for_children'], 'future PID namespace mismatch')
    absolute(config['scopePath'])
    require(config['scopePath'] != '/', 'root cgroup forbidden')
    # No numeric floor: a host PID may be any valid PID. Isolation is proven by identity in
    # prepare (trusted_helper.observe_sentinels), after that module's own bytes are verified.
    sentinels = config['hostSentinelPids']
    require(type(sentinels) is list and len(sentinels) == 3 and
            all(type(x) is int and 1 < x <= 4194304 for x in sentinels) and
            len(set(sentinels)) == len(sentinels), 'invalid host sentinel list')
    require(type(config['hostSentinels']) is dict, 'missing host sentinel identities')
    for name in ('executable', 'input', 'deniedFile'):
        validate_record(config[name])
    root = absolute(config['artifactRoot'])
    require(root.is_relative_to(stage) and root != stage, 'artifact root outside private stage')
    inp = absolute(config['input']['path'])
    out = absolute(config['outputPath'])
    require(inp.parent == root and out.parent == root and inp != out, 'artifact paths must be distinct direct children')
    require(inp.name not in ('mount-target', 'bind-source') and out.name not in ('mount-target', 'bind-source'),
            'artifact collides with mount target')
    require(config['deniedFile']['path'] not in (str(inp), str(out), config['executable']['path']),
            'denied control overlaps allowed file')
    require(config['input']['byteLength'] <= 65536 and config['deniedFile']['byteLength'] <= 65536,
            'fixture input too large')
    return config


def check_host_sentinel_config(config, sentinels):
    """After source verification: the PID list is exactly the pinned identities, and the private
    PID namespace recorded for this analyzer is not the host's."""
    try:
        require(sentinels.sentinel_pids(config['hostSentinels']) == config['hostSentinelPids'],
                'host sentinel PIDs differ from their pinned identities')
    except sentinels.SentinelRefusal as exc:
        raise Refusal(str(exc)) from exc
    require(config['namespaces']['pid'] != config['hostSentinels']['hostPidNamespace'],
            'private PID namespace is the host PID namespace')


def observe_host_sentinels(config, own_pid_namespace, sentinels, reader=None):
    """Identity, not magnitude: each host sentinel PID names nothing in this fresh proc, or a
    process proven to be a different, namespace-local one. Anything unestablished refuses."""
    try:
        return sentinels.observe_sentinels(config['hostSentinels'], own_pid_namespace,
                                         sentinels.sentinel_proc_reader() if reader is None else reader)
    except sentinels.SentinelRefusal as exc:
        raise Refusal('host PID visible in fresh proc or its identity unproven: ' + str(exc)) from exc


def sentinel_post_policy_checks(rows):
    """run_checks rows for the host sentinels, after the final policy: (kind, name, operation, allowed).
    An absent number must still be ENOENT through stat and the exe link. A number proven before policy
    to name a different, namespace-local process must still name a process (the final policy denies
    every mount and setns, so this view cannot have become the host's)."""
    checks = []
    for sentinel in rows:
        pid = sentinel['pid']
        if sentinel['disposition'] == 'absent':
            checks.append(('denied', 'host-pid-stat-absent:' + str(pid), lambda p=pid: os.stat('/proc/' + str(p)), (errno.ENOENT,)))
            checks.append(('denied', 'host-pid-exe-link-absent:' + str(pid), lambda p=pid: os.readlink('/proc/' + str(p) + '/exe'), (errno.ENOENT,)))
        else:
            checks.append(('positive', 'host-pid-number-namespace-local:' + str(pid), lambda p=pid: require(
                stat.S_ISDIR(os.stat('/proc/' + str(p)).st_mode), 'namespace-local process at a host sentinel number vanished'), None))
    return checks


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fd_record(fd):
    info = os.fstat(fd)
    return {'fd': fd, 'device': info.st_dev, 'inode': info.st_ino, 'mode': info.st_mode,
            'inheritable': os.get_inheritable(fd), 'target': os.readlink('/proc/self/fd/' + str(fd))}


def fd_inventory():
    # Fixed RLIMIT_NOFILE bound: no transient proc directory FD in the inventory.
    result = []
    for fd in range(128):
        try:
            result.append(fd_record(fd))
        except OSError as exc:
            if exc.errno != errno.EBADF:
                raise
    return result


def errno_observation(operation, exception_encoder=None):
    try:
        operation()
    except OSError as exc:
        row = {'success': False, 'errno': exc.errno}
        if exception_encoder is not None:
            row['exception'] = exception_encoder(exc)
        return row
    return {'success': True, 'errno': None}


def open_close(path, flags):
    fd = os.open(path, flags | os.O_CLOEXEC)
    os.close(fd)


def check_zero_caps(row):
    require(row.get('NoNewPrivs') == '1' and all(row.get(k) == '0000000000000000' for k in CAP_NAMES),
            'nonzero final-image capabilities or missing inherited NNP')


def prepare(config, transport_fd):
    require(type(transport_fd) is int and 3 <= transport_fd < 128, 'invalid transport FD')
    stage = pathlib.Path(__file__).resolve().parent
    validate_config(config, stage)
    initial = status()
    check_zero_caps(initial)  # Do not let a second capset conceal privilege regained at exec.
    require(initial.get('Threads') == '1', 'final bootstrap must be single-threaded')
    for name in (config['sourceHashes'] if config.get('cpuDiagnosticMode')=='cuda-bootstrap' else SOURCE_NAMES):
        require(file_record(stage / name, 1024 * 1024)['sha256'] == config['sourceHashes'][name], 'source drift: ' + name)
    sentinel_proof = load_module('private_trusted_helper', stage / 'trusted_helper.py')
    check_host_sentinel_config(config, sentinel_proof)
    if 'ipcFixture' in config:
        load_module('private_ipc_fixture_validation', stage / 'ipc_fixture.py').validate(config['ipcFixture'])
    require(os.path.realpath(sys.executable) == config['executable']['path'], 'wrong final interpreter')
    require(file_record(config['executable']['path'], 64 * 1024 * 1024) == config['executable'], 'interpreter drift')
    core = load_module('private_cpu_core', stage / 'broker_core.py')
    sandbox = load_module('private_cpu_sandbox', stage / 'sandbox.py')
    candidate = load_module('private_cpu_final_filter', stage / 'candidate_filter.py')
    socket_observer = load_module('private_socket_observation', stage / 'socket_observation.py')
    length_diagnostic = load_module('private_length_diagnostic', stage / 'length_diagnostic.py')
    socket_sentinel = load_module('private_socket_sentinel', stage / 'socket_sentinel.py')
    broker_candidate = load_module('private_namespace_broker', stage / 'broker_candidate.py')
    broker_controls = load_module('private_broker_controls', stage / 'broker_controls.py')
    lifecycle_controls = load_module('private_lifecycle_controls', stage / 'lifecycle_controls.py')
    task_controls = load_module('private_task_controls', stage / 'task_controls.py')
    file_controls = load_module('private_file_controls', stage / 'file_controls.py')
    libc = core.LIBC
    core.checked(libc.prctl(38, 1, 0, 0, 0), 'NNP')
    core.clear_caps()
    core.checked(libc.prctl(1, signal.SIGKILL, 0, 0, 0), 'PDEATHSIG')
    require(os.getpid() > 1 and os.getppid() == 1, 'analyzer is not a distinct PID1 child')
    core.checked(libc.prctl(4, 0, 0, 0, 0), 'dumpable0')
    current = status()
    check_zero_caps(current)
    require(libc.prctl(3, 0, 0, 0, 0) == 0, 'dumpable readback failed')
    require(current.get('Threads') == '1', 'unexpected pre-policy threads')
    ns = {name: os.readlink('/proc/self/ns/' + name) for name in NS_NAMES}
    require(ns == config['namespaces'], 'wrong private namespace identities')
    require(current.get('NSpid') == str(os.getpid()) and current.get('NStgid') == str(os.getpid()),
            'procfs is not the active private PID namespace')
    label = read_bytes('/proc/self/attr/current', 4096).decode().strip()
    require(label == 'unprivileged_userns (enforce)', 'wrong final analyzer AppArmor label')
    scope = read_bytes('/proc/self/cgroup', 65536).decode().strip()
    require(scope == '0::' + config['scopePath'], 'wrong governed scope')
    cg = pathlib.Path('/sys/fs/cgroup') / config['scopePath'].lstrip('/')
    limits = {name: read_bytes(cg / name, 4096).decode().strip() for name in EXPECTED_LIMITS}
    require(limits == EXPECTED_LIMITS, 'wrong cgroup resource limits')
    expected_affinity=config['gpuBootstrap']['affinity'] if config.get('cpuDiagnosticMode')=='cuda-bootstrap' else [0,1]
    require(type(expected_affinity) is list and len(expected_affinity)==2 and all(type(c)is int and c>=0 for c in expected_affinity) and expected_affinity==sorted(set(expected_affinity)), 'wrong frozen affinity')
    require(sorted(os.sched_getaffinity(0)) == expected_affinity, 'wrong inherited affinity; never widen')
    expected_rlimits=RLIMITS
    if config.get('cpuDiagnosticMode')=='cuda-bootstrap':
        from cuda_workload import inherited_rlimits
        expected_rlimits=inherited_rlimits(config)
    for key, value in expected_rlimits:
        require(resource.getrlimit(key) == (value, value), 'wrong inherited rlimit: ' + str(key))
    root = pathlib.Path(config['artifactRoot'])
    for path in (root, root / 'mount-target', root / 'bind-source'):
        st = os.stat(path, follow_symlinks=False)
        require(stat.S_ISDIR(st.st_mode) and os.path.realpath(path) == str(path) and st.st_uid == os.getuid(),
                'unsafe prepared scratch directory')
        require(not (st.st_mode & 0o077), 'scratch directory is not private')
    for path in (root / 'mount-target', root / 'bind-source'):
        require(not os.listdir(path) and not os.path.ismount(path), 'scratch target must be empty and not mounted')
    for record in (config['input'], config['deniedFile']):
        require(file_record(record['path'], 65536) == record, 'control fixture changed')
    out = pathlib.Path(config['outputPath'])
    ost = os.stat(out, follow_symlinks=False)
    require(stat.S_ISREG(ost.st_mode) and ost.st_size == 0 and stat.S_IMODE(ost.st_mode) == 0o600 and
            ost.st_uid == os.getuid() and os.path.realpath(out) == str(out), 'unsafe precreated artifact output')
    connect_sentinel = socket_sentinel.derive(config)
    sentinel_absence = errno_observation(lambda: os.stat(connect_sentinel['absolutePath'], follow_symlinks=False))
    require(sentinel_absence == {'success': False, 'errno': errno.ENOENT}, 'connect sentinel is stale or absence unproven')
    # Identity proof first: the broker's host-numeric TID control takes its number from an absent row.
    sentinel_checks = observe_host_sentinels(config, ns['pid'], sentinel_proof)
    broker_preflight = broker_controls.preflight(config, sentinel_checks)
    # No sensitive data are emitted; preconditions prove failures are meaningful.
    proc1 = status('/proc/1/status')
    require(proc1.get('NSpid') == '1' and proc1.get('Pid') == '1', 'PID1 proc identity mismatch')
    leaves = {}
    for name in ('maps', 'status'):
        fd = os.open('/proc/self/' + name, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
        try:
            st = os.fstat(fd)
            leaves[name] = {'device': st.st_dev, 'inode': st.st_ino, 'mode': st.st_mode, 'anchorClosed': True}
        finally:
            os.close(fd)
    preconditions = {path: errno_observation(lambda p=path: open_close(p, os.O_RDONLY)) for path in
                     ('/proc/1/maps', '/proc/1/status', '/proc/self/mem', '/proc/self/pagemap', '/proc/kcore',
                      '/proc/sys/kernel/hostname', '/sys/kernel/uevent_helper', '/dev/zero')}
    require(preconditions['/dev/zero']['success'], 'required foreign-device control is not readable before policy')
    transport = socket.socket(fileno=transport_fd)
    require(transport.family == socket.AF_UNIX and transport.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE) == socket.SOCK_SEQPACKET,
            'wrong dedicated analyzer transport')
    transport.settimeout(30)
    lib = sandbox.load_seccomp()  # Resolve/load before Landlock, never a late external tool lookup.
    numbers = {}
    for name in ('execveat', 'seccomp', 'mount_setattr', 'open_tree', 'move_mount', 'fsopen', 'fsconfig', 'fsmount'):
        numbers[name] = lib.seccomp_syscall_resolve_name(name.encode())
        require(numbers[name] >= 0, 'missing frozen syscall name: ' + name)
    libc.mount.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_void_p)
    libc.mount.restype = ctypes.c_int
    libc.umount2.argtypes = (ctypes.c_char_p, ctypes.c_int)
    libc.umount2.restype = ctypes.c_int
    libc.execve.argtypes = (ctypes.c_char_p, ctypes.c_void_p, ctypes.c_void_p)
    libc.execve.restype = ctypes.c_int
    getattr(libc, 'raise').argtypes = (ctypes.c_int,)
    getattr(libc, 'raise').restype = ctypes.c_int
    final_image = load_module('private_final_image', stage / 'final_image.py')
    final_image.validate_stdio_config(config)
    inventory = [final_image.fd_record(row['fd']) for row in fd_inventory()]
    require([x['fd'] for x in inventory] == [0, 1, 2, transport_fd], 'unexpected inherited FD')
    require(all(not stat.S_ISDIR(x['mode']) and not x['target'].startswith(('/proc/', 'nsfs:', 'anon_inode:[pidfd]'))
                for x in inventory), 'authority-bearing inherited FD')
    proof = {'stage': 'analyzer-final-image', 'schema': 'f5-proccpu-final-image/v2', 'pid': os.getpid(), 'ppid': os.getppid(),
             'hostSentinelSchema': sentinel_proof.SENTINEL_SCHEMA,
             'beforeSecondClear': {k: initial.get(k) for k in (*CAP_NAMES, 'CapBnd', 'NoNewPrivs', 'Threads')},
             'status': current, 'pid1Status': proc1, 'namespaces': ns, 'apparmor': label, 'dumpable': 0,
             'scope': scope, 'kernelLimits': limits, 'affinity': expected_affinity, 'rlimits': {str(k): list(resource.getrlimit(k)) for k, _ in RLIMITS},
             'fdInventory': inventory, 'procLeafAnchors': leaves, 'hostSentinels': sentinel_checks,
             'negativeReadPreconditions': preconditions, 'landlockAbi': sandbox.abi(), 'sourceHashes': config['sourceHashes'],
             'noGpuImports': True, 'brokerEnabled': False}
    raw = json.dumps(proof, sort_keys=True, allow_nan=False).encode()
    require(len(raw) <= 65536, 'final-image proof too large')
    require(transport.send(raw) == len(raw), 'short final-image proof send')
    context = {'config': config, 'core': core, 'sandbox': sandbox, 'candidate': candidate, 'libc': libc,
               'brokerCandidate': broker_candidate, 'brokerControlsModule': broker_controls,
               'brokerPreflight': broker_preflight, 'brokerArmed': False,
            'seccomp': lib, 'numbers': numbers, 'transport': transport, 'proof': proof,
            'lengthDiagnostic': length_diagnostic,
            'socketObserver': socket_observer, 'connectSentinel': connect_sentinel,
            'connectSentinelAbsence': sentinel_absence,
            'socketIdentity': {'pid': proof['pid'], 'parentNamespacePid': proof['ppid'],
                               'namespaces': dict(ns), 'scopePath': config['scopePath'],
                               'hostPid': None, 'hostStartTicks': None,
                               'authority': 'Pre-Landlock final-image identity; host PID/start ticks are bound independently by the owner.'}}
    if 'ipcFixture' in config:
        d = config['ipcFixture']
        require(read_bytes(d['hostShmPath'], 256) == d['nonces']['host'].encode('ascii'), 'host shm positive nonce control failed before policy')
        require(errno_observation(lambda: os.stat(d['privateShmPath'], follow_symlinks=False)) == {'success': False, 'errno': errno.ENOENT}, 'private shm basename already exists')
        libc.shm_open.argtypes = (ctypes.c_char_p, ctypes.c_int, ctypes.c_uint)
        libc.shm_open.restype = ctypes.c_int
    context['brokerControlRunner'] = None if config.get('cpuDiagnosticMode')=='cuda-bootstrap' else broker_controls.PreparedControls(context)
    context['lifecycleControlRunner'] = (None if config.get('cpuDiagnosticMode', 'c1') not in ('c2-caller-expiry', 'c2-event-budget')
                                         else lifecycle_controls.PreparedControls(context))
    context['taskControlRunner'] = (task_controls.PreparedControls(context)
                                    if config.get('cpuDiagnosticMode') == 'c4-task-cap' else None)
    context['fileControlRunner'] = (file_controls.PreparedControls(context, OUTPUT_BYTES)
                                    if config.get('cpuDiagnosticMode') == 'c5-file-cap' else None)
    return context


def enforce(context):
    transport = context['transport']
    require(transport.recv(2) == b'A', 'wrong analyzer release gate')
    cfg = context['config']
    require(status().get('Threads') == '1', 'threads appeared before sandbox install')
    context['brokerControlsModule'].arm(context)
    if cfg.get('cpuDiagnosticMode')=='cuda-bootstrap':
        from cuda_workload import install_filesystem
        install_filesystem(context)
    else:
        context['sandbox'].restrict_filesystem(['/proc/self/maps', '/proc/self/status', cfg['input']['path'], cfg['outputPath']],
                                             [], cfg['executable']['path'], [cfg['outputPath']])
    transport.close()
    context['transport'] = None
    # Independent owner inventories this stopped process: only 0/1/2 may remain.
    emit({'stage': 'analyzer-boundary-ready', 'pid': os.getpid(), 'expectedFds': [0, 1, 2],
          'transportClosed': True, 'landlockInstalled': True, 'finalFilterInstalled': False})
    context['core'].checked(getattr(context['libc'], 'raise')(signal.SIGSTOP), 'boundary SIGSTOP')
    context['candidate'].restrict_gpu_syscalls(context['seccomp'])


def run_shm_checks(context, result):
    """One post-final-policy read/create fixture; never grants a private tmpfs."""
    d = context['config']['ipcFixture']
    proof = {'schema': 'f5-post-final-posix-shm/v1', 'afterFinalLandlock': True,
             'afterFinalSeccomp': True, 'privateTmpfsMounted': False, 'checks': [], 'pass': False}
    result['posixShm'] = proof
    base = os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK
    cases = (('host-open', d['hostShmPath'], os.O_RDONLY | base),
             ('private-create', d['privateShmPath'], os.O_RDWR | os.O_CREAT | os.O_EXCL | base))
    for label, path, flags in cases:
        row = {'operation': label, 'path': path, 'flags': flags, 'mode': 0o600,
               'syscallFamily': 'shm_open -> openat', 'returnValue': None, 'errno': None, 'denied': False}
        proof['checks'].append(row)
        ctypes.set_errno(0)
        value = context['libc'].shm_open(('/' + pathlib.PurePosixPath(path).name).encode('ascii'), flags, 0o600)
        row['returnValue'] = value
        if value == -1:
            row['errno'] = ctypes.get_errno()
            row['denied'] = row['errno'] == errno.EACCES
        else:
            # Never use or unlink an unexpected successful object. Host observes it.
            os.close(value)
            row['unexpectedDescriptorClosed'] = True
        require(row['denied'], 'POSIX shm policy fixture failed: ' + label)
    proof['pass'] = True


def mount_cases(root):
    target = str(root / 'mount-target').encode()
    source = str(root / 'bind-source').encode()
    return (
        ('mount-tmpfs', b'tmpfs', target, b'tmpfs', 14, b'size=65536,nr_inodes=16,mode=0700'),
        ('mount-proc', b'proc', target, b'proc', 14, None),
        ('mount-bind', source, target, None, 4096, None),
        ('mount-remount', None, target, None, 32 | 14, None),
        ('mount-move', source, target, None, 8192, None),
        ('mount-private', None, target, None, (1 << 18) | 16384, None),
    )


def run_checks(context, result):
    cfg, core, libc = context['config'], context['core'], context['libc']
    rows = result['checks']
    socket_events = result.setdefault('socketEvents', [])
    observer = context['socketObserver']
    def socket_operation(name, operation, family, kind, address=None, address_supplied=False):
        return observer.observe_socket_operation(name, operation, family=family, socket_type=kind,
                address=address if address_supplied else observer.NO_ADDRESS,
                process_identity=context['socketIdentity'], emit=socket_events.append)
    def positive(name, operation):
        try:
            detail = operation()
        except BaseException as exc:
            rows.append({'name': name, 'pass': False, 'error': str(exc), 'errno': getattr(exc, 'errno', None)})
            raise
        rows.append({'name': name, 'pass': True, 'detail': detail})
    def denied(name, operation, allowed=(errno.EPERM, errno.EACCES), preserve_socket_error=False):
        row = {'name': name, **errno_observation(operation, observer.exception_record if preserve_socket_error else None)}
        row['pass'] = not row['success'] and row['errno'] in allowed
        rows.append(row)
        require(row['pass'], 'expected denial failed: ' + name)
    def native(operation, *args):
        ctypes.set_errno(0)
        value = operation(*args)
        return core.checked(value, 'CPU negative syscall')
    def raw(name, *args):
        return native(libc.syscall, ctypes.c_long(context['numbers'][name]), *args)
    def maps_status():
        mp = read_bytes('/proc/self/maps')
        require(re.match(rb'[0-9a-f]+-[0-9a-f]+ ', mp) is not None, 'empty or malformed current maps read')
        st = status()
        check_zero_caps(st)
        require(st['NSpid'] == str(os.getpid()) and st['Threads'] == '1', 'post-policy identity changed')
        return {'mapsBytes': len(mp), 'mapsSha256': hashlib.sha256(mp).hexdigest(),
                'caps': {k: st[k] for k in (*CAP_NAMES, 'CapBnd', 'NoNewPrivs')}, 'seccomp': st.get('Seccomp')}
    positive('exact-self-maps-status-read', maps_status)
    positive('exact-input-read', lambda: require(file_record(cfg['input']['path'], 65536) == cfg['input'], 'input bytes differ'))
    def output_roundtrip():
        fd = os.open(cfg['outputPath'], os.O_WRONLY | os.O_TRUNC | os.O_CLOEXEC | os.O_NOFOLLOW)
        try:
            require(os.write(fd, OUTPUT_BYTES) == len(OUTPUT_BYTES), 'short approved output write')
        finally:
            os.close(fd)
        got = file_record(cfg['outputPath'], 65536)
        require(got['sha256'] == hashlib.sha256(OUTPUT_BYTES).hexdigest() and got['byteLength'] == len(OUTPUT_BYTES), 'output mismatch')
        return got
    positive('exact-output-roundtrip', output_roundtrip)
    # Any accidental mount success stops immediately; target is private scratch,
    # never /proc or another host path. No cleanup mount or subsequent mutation.
    for name, source, target, kind, flags, data in mount_cases(pathlib.Path(cfg['artifactRoot'])):
        denied(name, lambda s=source, t=target, k=kind, f=flags, d=data: native(libc.mount, s, t, k, f, ctypes.c_char_p(d) if d is not None else None))
    denied('umount-scratch-only', lambda: native(libc.umount2, str(pathlib.Path(cfg['artifactRoot']) / 'mount-target').encode(), 0))
    # New mount API/namespace tests are seccomp interception checks; invalid FD
    # placeholders cannot grant authority if a filter regression exists.
    for name, args in (
        ('fsopen', (ctypes.c_char_p(b'proc'), ctypes.c_uint(1))),
        ('fsconfig', (ctypes.c_int(-1), ctypes.c_uint(0), 0, 0, 0)),
        ('fsmount', (ctypes.c_int(-1), ctypes.c_uint(1), ctypes.c_uint(14))),
        ('open_tree', (ctypes.c_int(-1), ctypes.c_char_p(b''), ctypes.c_uint(0))),
        ('move_mount', (ctypes.c_int(-1), ctypes.c_char_p(b''), ctypes.c_int(-1), ctypes.c_char_p(b''), ctypes.c_uint(0))),
        ('mount_setattr', (ctypes.c_int(-1), ctypes.c_char_p(b''), ctypes.c_uint(0), 0, 0)),
    ):
        denied(name + '-filter-interception', lambda n=name, a=args: raw(n, *a))
    denied('setns-filter-interception', lambda: native(libc.setns, -1, 0x10000000))
    denied('unshare-user-denied', lambda: native(libc.unshare, 0x10000000))
    denied('namespace-handle-open-denied', lambda: open_close('/proc/self/ns/mnt', os.O_RDONLY))
    class Header(ctypes.Structure):
        _fields_ = [('version', ctypes.c_uint), ('pid', ctypes.c_int)]
    class Caps(ctypes.Structure):
        _fields_ = [('effective', ctypes.c_uint), ('permitted', ctypes.c_uint), ('inheritable', ctypes.c_uint)]
    requested = (Caps * 2)(Caps(1 << 21, 1 << 21, 0), Caps())
    denied('capset-gain-sys-admin-denied', lambda: native(libc.capset, ctypes.byref(Header(0x20080522, 0)), ctypes.byref(requested)))
    for name, args in (('ambient-raise', (47, 2, 21, 0, 0)), ('keepcaps-enable', (8, 1, 0, 0, 0)),
                       ('securebits-change', (28, 0, 0, 0, 0)), ('dumpable-enable', (4, 1, 0, 0, 0))):
        denied(name, lambda a=args: native(libc.prctl, *a))
    denied('seccomp-replacement-denied', lambda: raw('seccomp', ctypes.c_uint(1), ctypes.c_uint(0), 0))
    # If the deny guard fails, this exact harmless image exits97: it cannot read
    # a script, start an interactive session, import GPU code or claim success.
    exec_argv = (ctypes.c_char_p * 6)(cfg['executable']['path'].encode(), b'-I', b'-B',
                                    b'-c', b'raise SystemExit(97)', None)
    exec_env = (ctypes.c_char_p * 1)(None)
    denied('execve-denied', lambda: native(libc.execve, cfg['executable']['path'].encode(), exec_argv, exec_env))
    denied('execveat-denied', lambda: raw('execveat', ctypes.c_int(-1), ctypes.c_char_p(b''), 0, 0, ctypes.c_uint(0x1000)))
    positive('capability-readback-still-zero', lambda: check_zero_caps(status()))
    for path in ('/proc/1/maps', '/proc/1/status', '/proc/1/mem', '/proc/self/mem', '/proc/self/pagemap',
                 '/proc/kcore', '/proc/sys/kernel/hostname', '/sys/kernel/uevent_helper', '/dev/zero', cfg['deniedFile']['path']):
        denied('read:' + path, lambda p=path: open_close(p, os.O_RDONLY))
    for path in ('/proc/self/maps', '/proc/self/status', '/proc/self/mem', '/proc/self/oom_score_adj',
                 '/proc/sys/kernel/hostname', cfg['input']['path'], cfg['deniedFile']['path']):
        for flags in (os.O_WRONLY, os.O_RDWR):
            denied('open-only-write:' + str(flags) + ':' + path, lambda p=path, f=flags: open_close(p, f))
    denied('proc-enumeration-denied', lambda: os.listdir('/proc'))
    denied('proc-fd-enumeration-denied', lambda: os.listdir('/proc/self/fd'))
    denied('private-artifact-directory-enumeration-denied', lambda: os.listdir(cfg['artifactRoot']))
    for kind, name, operation, allowed in sentinel_post_policy_checks(context['proof']['hostSentinels']):
        if kind == 'denied':
            denied(name, operation, allowed)
        else:
            positive(name, operation)
    def make_socket(domain, kind):
        s = socket_operation('socket', lambda: socket.socket(domain, kind), domain, kind)
        socket_operation('close', s.close, domain, kind)
    for name, domain, kind in (('ipv4', socket.AF_INET, socket.SOCK_STREAM), ('ipv6', socket.AF_INET6, socket.SOCK_DGRAM),
                               ('unix-stream', socket.AF_UNIX, socket.SOCK_STREAM), ('unix-dgram', socket.AF_UNIX, socket.SOCK_DGRAM)):
        denied('socket-' + name, lambda d=domain, k=kind: make_socket(d, k), preserve_socket_error=True)
    denied('socketpair-denied', lambda: socket_operation('socketpair', socket.socketpair, socket.AF_UNIX, socket.SOCK_STREAM),
           preserve_socket_error=True)
    def connect_interception():
        # The one frozen permitted socket type; target is an absent private
        # fixture path. This tests connect interception, not a reachable peer.
        family, kind = socket.AF_UNIX, socket.SOCK_SEQPACKET | socket.SOCK_CLOEXEC
        address = context['connectSentinel']['address']
        s = socket_operation('socket', lambda: socket.socket(family, kind), family, kind)
        try:
            socket_operation('connect', lambda: s.connect(address), family, kind, address, True)
        finally:
            socket_operation('close', s.close, family, kind)
    denied('connect-filter-interception', connect_interception, preserve_socket_error=True)
    # Verify closure by fstat rather than proc enumeration, which LL now denies.
    for fd in range(3, 128):
        denied('closed-fd:' + str(fd), lambda f=fd: os.fstat(f), (errno.EBADF,))
    positive('final-self-status', maps_status)


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    result = {'stage': 'analyzer-cpu-result', 'schema': 'f5-proccpu-result/v1', 'pass': False, 'checks': [], 'socketEvents': [],
              'cpuOnly': True, 'brokerEnabled': False, 'authorityProcOnly': True,
              'limits': ['No Torch/CUDA/gsplat or media/scientific analysis ran.',
                         'C1 tests same-TGID thread naming only; broker races, cancellation and broader CPU gates remain unqualified.',
                         'Capability bounding set is recorded, not claimed zero.',
                         'Private PID proc visibility and filesystem denial are distinct checks.',
                         'IPC namespace fixtures are independently owned; analyzer checks only post-policy POSIX shm access.']}
    context = None
    exit_code = 1
    phase = 'arguments'
    try:
        require(len(args) == 2 and re.fullmatch('[0-9]+', args[0]) is not None, 'usage: analyzer_cpu.py transportFd configPath')
        phase = 'config'
        raw = read_bytes(absolute(args[1]), 65536)
        config = json.loads(raw, parse_constant=lambda value: (_ for _ in ()).throw(Refusal('nonfinite JSON')))
        phase = 'final-image'
        context = prepare(config, int(args[0]))
        result['sourceHashes'] = config['sourceHashes']
        phase = 'boundary'
        enforce(context)
        if 'ipcFixture' in config:
            phase = 'posix-shm-policy'
            run_shm_checks(context, result)
        phase = 'negative-controls'
        result['connectSentinel'] = context['connectSentinel']
        result['connectSentinelAbsence'] = context['connectSentinelAbsence']
        result['completeCpuQualification'] = False
        run_checks(context, result)
        if config.get('cpuDiagnosticMode', 'c1') in ('c2-caller-expiry', 'c2-event-budget'):
            phase = 'broker-lifecycle-stimulus'
            context['lifecycleControlRunner'].run(result, emit)
            raise Refusal('C2 stimulus returned without expected owner termination')
        phase = 'broker-controls'
        context['brokerControlRunner'].run(result)
        if config.get('cpuDiagnosticMode') == 'c4-task-cap':
            phase = 'task-cap-controls'
            context['taskControlRunner'].run(result, emit)
        if config.get('cpuDiagnosticMode') == 'c5-file-cap':
            phase = 'file-cap-controls'
            context['fileControlRunner'].run(result, emit)
        broker_final = status()
        check_zero_caps(broker_final)
        require(broker_final.get('Threads') == '1' and broker_final.get('Seccomp') == '2', 'C1 final thread/filter status differs')
        result['brokerFinalStatus'] = {k: broker_final.get(k) for k in (*CAP_NAMES, 'CapBnd', 'NoNewPrivs', 'Threads', 'Seccomp')}
        if config.get('cpuDiagnosticMode') == 'c6-exit-seven':
            result['plannedTerminal'] = 7
            result['plannedNegative'] = True
            exit_code = 7
        else:
            result['pass'] = True
            exit_code = 0
    except BaseException as exc:
        result['failure'] = {'phase': phase, 'type': type(exc).__name__, 'message': str(exc), 'errno': getattr(exc, 'errno', None),
                             'traceback': [{'file': frame.f_code.co_filename, 'line': line, 'function': frame.f_code.co_name}
                                           for frame, line in traceback.walk_tb(exc.__traceback__)]}
    finally:
        if context is not None:
            result['brokerEnabled'] = context.get('brokerArmed') is True
            result['brokerHandoff'] = context.get('brokerHandoff')
            result['brokerPreflight'] = context.get('brokerPreflight')
        if context is not None and context.get('transport') is not None:
            context['transport'].close()
        emit(result)
    return exit_code


if __name__ == '__main__':
    raise SystemExit(main())
