"""Private CPU-only trusted proc setup helper; not a production launcher.

run_helper is called only in a dedicated process. A forked mount child returns
its exact process exit code through the same outer main entrypoint. No import
performs kernel setup or process creation. The api mapping supplies owner proof
functions and may supply platform facades for strict-fake local rehearsals.
"""
import array
import ctypes
import errno
import fcntl
import json
import os
import pathlib
import re
import resource
import signal
import socket
import stat
import struct

ORDER = ('user', 'mnt', 'net', 'ipc', 'pid')
NS_FLAGS = {'user': 0x10000000, 'mnt': 0x00020000, 'net': 0x40000000, 'pid': 0x20000000, 'ipc': 0x08000000}
NS_GET_USERNS = 0xb701
NS_GET_NSTYPE = 0xb703
# v2 (2026-12-11): hostSentinelPids became hostSentinels, the owner's pinned identities
# (f5-host-sentinel-identity/v1). v1 bundles are never produced by this bundle's owner.
BUNDLE_SCHEMA = 'f5-trusted-proc-helper-bundle/v2'
MAX_BUNDLE_BYTES = 65536


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


# --- Host-sentinel identities (f5-host-sentinel-identity/v1, 2026-12-11) ---------------------------
#
# A host sentinel is a live host process (the service owner, the bootstrap, this helper) whose host
# PID must not name it inside the candidate's fresh proc. Until f5-proccpu-config/v2 the analyzer
# accepted only sentinels numbered 65536 or more, so that a host PID could not coincide with a PID
# of the candidate's young private namespace; that floor refused every spatial workload once the
# host's PID counter wrapped, and on every fresh boot.
#
# A number proves nothing about a process. A sentinel is identified by its host PID, its start time
# (/proc/<pid>/stat field 22, clock ticks since boot), the boot it belongs to (boot_id) and its PID
# namespace. The owner pins those facts while the sentinel is alive (pin_sentinels) and confirms
# them unchanged after each proof (confirm_sentinels_live), so a sentinel that exited, or whose
# number was reused, cannot make "absent" trivially true; this helper confirms them independently
# before it joins any namespace. Inside the candidate (observe_sentinels) a sentinel's number must
# name nothing in the fresh proc. If it names a process, that process is accepted as a different
# one only when every identity fact is read and differs: it is local to the candidate's PID
# namespace at exactly one level (NSpid), its /proc/<pid>/ns/pid is the candidate's namespace
# (never the host's), and its start time is not the sentinel's. Anything that cannot be read or
# does not hold refuses. Every reading is made only after the observer proves its proc is rooted at
# its own PID namespace (NSpid is relative to the proc read) and that it reads in the owner's time
# namespace (start times are shifted by a time namespace; the sandbox creates none, and a candidate
# that made one is refused). The analyzer loads this module only after verifying its bytes.

SENTINEL_SCHEMA = 'f5-host-sentinel-identity/v1'
SENTINEL_ROW_SCHEMA = 'f5-host-sentinel-observation/v1'
SENTINEL_ROLES = ('owner', 'bootstrap', 'helper')
PID_MAX_LIMIT = 4194304  # The kernel's PID_MAX_LIMIT on 64-bit hosts; no PID can exceed it.
BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id'
DEAD_STATES = ('Z', 'X', 'x')
MAX_PROC_TEXT = 65536
SENTINEL_DISPOSITIONS = ('absent', 'namespace-local-distinct')
SENTINEL_ROW_FIELDS = ('schema', 'role', 'pid', 'disposition', 'statErrno', 'statusReadErrno', 'exeReadlinkErrno', 'local')
SENTINEL_LOCAL_FIELDS = ('startTicks', 'NSpid', 'pidNamespace')


class SentinelRefusal(RuntimeError):
    pass


def sentinel_require(condition, message):
    if not condition:
        raise SentinelRefusal(message)


def _sentinel_read_text(path):
    fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        sentinel_require(stat.S_ISREG(os.fstat(fd).st_mode), 'proc identity source is not a regular file: ' + path)
        parts, total = [], 0
        while True:
            part = os.read(fd, MAX_PROC_TEXT + 1 - total)
            if not part:
                return b''.join(parts).decode('ascii')
            total += len(part)
            sentinel_require(total <= MAX_PROC_TEXT, 'proc identity source exceeds its bound: ' + path)
            parts.append(part)
    finally:
        os.close(fd)


def sentinel_proc_reader():
    """The live kernel view: lstat, bounded text read, readlink and getpid. Tests pass a faithful fake."""
    return {'stat': lambda path: os.stat(path, follow_symlinks=False), 'read': _sentinel_read_text, 'readlink': os.readlink,
            'getpid': os.getpid}


def time_namespace_link(value):
    sentinel_require(type(value) is str and re.fullmatch(r'time:\[[1-9][0-9]*\]', value) is not None, 'invalid time namespace identity')
    return value


def observer_view(reader):
    """The observer's own position: its proc is rooted at its own PID namespace, and its time
    namespace. NSpid is relative to the proc being read and start times to the reader's time
    namespace, so neither identity fact means anything until both are pinned here."""
    me = reader['getpid']()
    sentinel_require(type(me) is int and me >= 1, 'invalid observer PID')
    sentinel_require(reader['readlink']('/proc/self') == str(me), 'proc is not rooted at the observer PID namespace')
    own = parse_proc_status(reader['read']('/proc/self/status'))
    sentinel_require(own['Pid'] == me and own['NSpid'] == [me], 'proc is not rooted at the observer PID namespace')
    return {'pid': me, 'pidNamespace': pid_namespace_link(reader['readlink']('/proc/self/ns/pid')),
            'timeNamespace': time_namespace_link(reader['readlink']('/proc/self/ns/time'))}


def valid_sentinel_pid(value):
    return type(value) is int and 1 < value <= PID_MAX_LIMIT


def pid_namespace_link(value):
    sentinel_require(type(value) is str and re.fullmatch(r'pid:\[[1-9][0-9]*\]', value) is not None, 'invalid PID namespace identity')
    return value


def parse_proc_stat(text, pid):
    """State and start time of /proc/<pid>/stat; the command name may hold spaces and parentheses."""
    sentinel_require(type(text) is str and text.startswith(str(pid) + ' (') and ')' in text, 'proc stat names another PID')
    fields = text[text.rindex(')') + 2:].split()
    sentinel_require(len(fields) >= 20 and len(fields[0]) == 1 and fields[19].isdecimal(), 'malformed proc stat')
    return {'state': fields[0], 'startTicks': int(fields[19])}


def parse_proc_status(text):
    rows = dict(line.split(':', 1) for line in text.splitlines() if ':' in line)
    try:
        return {'Pid': int(rows['Pid'].strip()), 'NSpid': [int(x) for x in rows['NSpid'].split()]}
    except (KeyError, ValueError) as exc:
        raise SentinelRefusal('malformed proc status') from exc


def boot_id(reader):
    value = reader['read'](BOOT_ID_PATH).strip()
    sentinel_require(re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', value) is not None,
            'invalid boot identity')
    return value


def errno_of(operation):
    try:
        operation()
    except OSError as exc:
        return exc.errno
    return None


def validate_sentinels(descriptor):
    """Closed f5-host-sentinel-identity/v1: one row per role, in role order."""
    sentinel_require(type(descriptor) is dict and set(descriptor) == {'schema', 'bootId', 'hostPidNamespace', 'hostTimeNamespace', 'sentinels'},
            'invalid host sentinel identity shape')
    sentinel_require(descriptor['schema'] == SENTINEL_SCHEMA, 'unknown host sentinel identity version')
    sentinel_require(type(descriptor['bootId']) is str and
            re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', descriptor['bootId']) is not None,
            'invalid host sentinel boot identity')
    pid_namespace_link(descriptor['hostPidNamespace'])
    time_namespace_link(descriptor['hostTimeNamespace'])
    rows = descriptor['sentinels']
    sentinel_require(type(rows) is list and [type(row) is dict and row.get('role') for row in rows] == list(SENTINEL_ROLES),
            'host sentinels must be exactly owner, bootstrap and helper')
    for row in rows:
        sentinel_require(set(row) == {'role', 'pid', 'startTicks'} and valid_sentinel_pid(row['pid']) and
                type(row['startTicks']) is int and row['startTicks'] >= 0, 'invalid host sentinel identity')
    sentinel_require(len({row['pid'] for row in rows}) == len(rows), 'duplicate host sentinel PID')
    return descriptor


def sentinel_pids(descriptor):
    return [row['pid'] for row in validate_sentinels(descriptor)['sentinels']]


def sentinel_by_role(descriptor, role):
    return next(row for row in validate_sentinels(descriptor)['sentinels'] if row['role'] == role)


def _sentinel_alive(reader, row):
    try:
        observed = parse_proc_stat(reader['read']('/proc/' + str(row['pid']) + '/stat'), row['pid'])
    except FileNotFoundError as exc:
        raise SentinelRefusal('host sentinel exited during the proof: ' + row['role']) from exc
    sentinel_require(observed['startTicks'] == row['startTicks'], 'host sentinel PID now names another process: ' + row['role'])
    sentinel_require(observed['state'] not in DEAD_STATES, 'host sentinel exited during the proof: ' + row['role'])
    return observed


def pin_sentinels(sentinels, reader):
    """Owner side, in the host PID namespace: [(role, pid)] of live host processes -> identity."""
    sentinel_require(type(sentinels) is list and [role for role, _ in sentinels] == list(SENTINEL_ROLES) and
            all(valid_sentinel_pid(pid) for _, pid in sentinels) and len({pid for _, pid in sentinels}) == len(SENTINEL_ROLES),
            'host sentinels must be distinct live owner, bootstrap and helper PIDs')
    boot = boot_id(reader)
    view = observer_view(reader)
    host = view['pidNamespace']
    rows = []
    for role, pid in sentinels:
        path = '/proc/' + str(pid)
        before = parse_proc_stat(reader['read'](path + '/stat'), pid)
        namespace = pid_namespace_link(reader['readlink'](path + '/ns/pid'))
        after = parse_proc_stat(reader['read'](path + '/stat'), pid)
        sentinel_require(before['startTicks'] == after['startTicks'] and before['state'] not in DEAD_STATES and
                after['state'] not in DEAD_STATES, 'host sentinel changed while it was pinned: ' + role)
        sentinel_require(namespace == host, 'host sentinel is outside the owner PID namespace: ' + role)
        rows.append({'role': role, 'pid': pid, 'startTicks': before['startTicks']})
    sentinel_require(boot_id(reader) == boot, 'host boot identity changed while pinning')
    sentinel_require(observer_view(reader) == view, 'owner namespaces changed while pinning')
    return validate_sentinels({'schema': SENTINEL_SCHEMA, 'bootId': boot, 'hostPidNamespace': host,
                               'hostTimeNamespace': view['timeNamespace'], 'sentinels': rows})


def confirm_sentinels_live(descriptor, reader, roles=SENTINEL_ROLES):
    """Same boot, same PID namespace, and each named sentinel alive with its pinned start time.

    Called by the owner after every proof and, independently, by the trusted helper before it
    joins the private namespaces. A sentinel that exited or was reaped refuses here.
    """
    validate_sentinels(descriptor)
    sentinel_require(type(roles) in (list, tuple) and len(roles) >= 1 and set(roles) <= set(SENTINEL_ROLES) and
            len(set(roles)) == len(roles), 'invalid live sentinel roles')
    sentinel_require(boot_id(reader) == descriptor['bootId'], 'host boot identity differs from the pinned sentinels')
    view = observer_view(reader)
    sentinel_require(view['pidNamespace'] == descriptor['hostPidNamespace'], 'liveness observer is outside the host PID namespace')
    sentinel_require(view['timeNamespace'] == descriptor['hostTimeNamespace'], 'liveness observer time namespace differs from the pin')
    rows = []
    for row in descriptor['sentinels']:
        if row['role'] in roles:
            observed = _sentinel_alive(reader, row)
            rows.append({'role': row['role'], 'pid': row['pid'], 'startTicks': observed['startTicks'], 'state': observed['state']})
    return rows


def observe_sentinels(descriptor, own_pid_namespace, reader):
    """Candidate side, in the fresh proc of its private PID namespace. One row per sentinel.

    A sentinel number must name nothing (stat, status read and exe readlink all ENOENT), or a
    process proven to be another: namespace-local at one level, in this private namespace, with a
    different start time. Every other outcome refuses.
    """
    validate_sentinels(descriptor)
    pid_namespace_link(own_pid_namespace)
    sentinel_require(own_pid_namespace != descriptor['hostPidNamespace'], 'candidate shares the host PID namespace')
    # The proc must be rooted at the observer's own PID namespace (NSpid is relative to the proc
    # read), and start times must be read in the owner's time namespace (they are shifted by it).
    view = observer_view(reader)
    sentinel_require(view['pidNamespace'] == own_pid_namespace, 'candidate PID namespace differs from its pin')
    sentinel_require(view['timeNamespace'] == descriptor['hostTimeNamespace'], 'candidate time namespace differs from the host sentinel pin')
    sentinel_require(boot_id(reader) == descriptor['bootId'], 'candidate boot identity differs from the host sentinel pin')
    rows = []
    for sentinel in descriptor['sentinels']:
        pid = sentinel['pid']
        path = '/proc/' + str(pid)
        row = {'schema': SENTINEL_ROW_SCHEMA, 'role': sentinel['role'], 'pid': pid, 'disposition': None,
               'statErrno': errno_of(lambda: reader['stat'](path)), 'statusReadErrno': None,
               'exeReadlinkErrno': None, 'local': None}
        if row['statErrno'] == errno.ENOENT:
            row['statusReadErrno'] = errno_of(lambda: reader['read'](path + '/status'))
            row['exeReadlinkErrno'] = errno_of(lambda: reader['readlink'](path + '/exe'))
            sentinel_require(row['statusReadErrno'] == errno.ENOENT and row['exeReadlinkErrno'] == errno.ENOENT,
                    'host sentinel absence is inconsistent: ' + sentinel['role'])
            row['disposition'] = 'absent'
            rows.append(row)
            continue
        sentinel_require(row['statErrno'] is None, 'host sentinel visibility is unproven: ' + sentinel['role'])
        try:
            first = parse_proc_stat(reader['read'](path + '/stat'), pid)
            status = parse_proc_status(reader['read'](path + '/status'))
            namespace = reader['readlink'](path + '/ns/pid')
            last = parse_proc_stat(reader['read'](path + '/stat'), pid)
        except OSError as exc:
            raise SentinelRefusal('identity of the process at a host sentinel PID cannot be established: ' + sentinel['role']) from exc
        sentinel_require(first['startTicks'] == last['startTicks'], 'process at a host sentinel PID changed during the proof')
        sentinel_require(status['Pid'] == pid and status['NSpid'] == [pid],
                'process at a host sentinel PID is not local to this namespace: ' + sentinel['role'])
        sentinel_require(namespace == own_pid_namespace, 'process at a host sentinel PID is in another PID namespace: ' + sentinel['role'])
        sentinel_require(first['startTicks'] != sentinel['startTicks'],
                'process at a host sentinel PID carries the sentinel identity: ' + sentinel['role'])
        row['disposition'] = 'namespace-local-distinct'
        row['local'] = {'startTicks': first['startTicks'], 'NSpid': status['NSpid'], 'pidNamespace': namespace}
        rows.append(row)
    return rows


def check_sentinel_rows(descriptor, rows, candidate_pid_namespace):
    """Owner side: the candidate's reported rows agree with the pin and with the rules of observe_sentinels."""
    validate_sentinels(descriptor)
    pid_namespace_link(candidate_pid_namespace)
    sentinel_require(candidate_pid_namespace != descriptor['hostPidNamespace'], 'candidate shares the host PID namespace')
    sentinel_require(type(rows) is list and len(rows) == len(descriptor['sentinels']), 'wrong host sentinel set')
    for sentinel, row in zip(descriptor['sentinels'], rows):
        sentinel_require(type(row) is dict and set(row) == set(SENTINEL_ROW_FIELDS) and row['schema'] == SENTINEL_ROW_SCHEMA and
                row['role'] == sentinel['role'] and row['pid'] == sentinel['pid'] and
                row['disposition'] in SENTINEL_DISPOSITIONS, 'wrong host sentinel observation')
        if row['disposition'] == 'absent':
            sentinel_require(row['statErrno'] == row['statusReadErrno'] == row['exeReadlinkErrno'] == errno.ENOENT and
                    row['local'] is None, 'host PID exposed or absence unproven')
        else:
            local = row['local']
            sentinel_require(row['statErrno'] is None and row['statusReadErrno'] is None and row['exeReadlinkErrno'] is None and
                    type(local) is dict and set(local) == set(SENTINEL_LOCAL_FIELDS) and local['NSpid'] == [row['pid']] and
                    local['pidNamespace'] == candidate_pid_namespace and type(local['startTicks']) is int and
                    local['startTicks'] != sentinel['startTicks'], 'namespace-local collision is not a proven distinct identity')
    return rows


def api_proc_reader(api):
    """The api's os/pathlib facades as a sentinel reader (strict fakes in rehearsals)."""
    if 'proc_reader' in api:
        return api['proc_reader']
    if 'os' not in api and 'pathlib' not in api:
        return sentinel_proc_reader()
    ops = api.get('os', os)
    paths = api.get('pathlib', pathlib)
    return {'stat': lambda path: ops.stat(path, follow_symlinks=False),
            'read': lambda path: paths.Path(path).read_text(), 'readlink': ops.readlink, 'getpid': ops.getpid}


def verify_bundle_sentinels(bundle, owner_pid, helper_pid, api):
    """Before any setns, in the host namespaces: the pinned sentinels are exactly the owner, this
    helper and the bootstrap, and this helper independently finds each alive with its pinned
    start time, on the pinned boot, in its own (the host's) PID namespace."""
    descriptor = validate_sentinels(bundle['hostSentinels'])
    roles = {row['role']: row['pid'] for row in descriptor['sentinels']}
    require(roles == {'owner': owner_pid, 'helper': helper_pid, 'bootstrap': bundle['target']['bootstrapHostPid']},
            'Owner, helper and bootstrap must be host sentinels')
    require(bundle['target']['initHostPid'] not in roles.values(), 'Namespace init cannot be a host sentinel')
    return confirm_sentinels_live(descriptor, api_proc_reader(api))


def error_record(exc):
    return {'errorType': type(exc).__name__, 'error': str(exc), 'errno': getattr(exc, 'errno', None)}


def receive_bundle(transport, owner_pid, api):
    """Own every received descriptor immediately; close all on any rejection."""
    ops = api.get('os', os)
    sockets = api.get('socket', socket)
    control = api.get('fcntl', fcntl)
    received = []
    try:
        raw, ancillary, flags, _ = transport.recvmsg(
            MAX_BUNDLE_BYTES, sockets.CMSG_SPACE(5 * array.array('i').itemsize) + sockets.CMSG_SPACE(12),
            getattr(sockets, 'MSG_CMSG_CLOEXEC', 0))
        credentials = []
        rights_count = 0
        unknown = []
        malformed_rights = False
        malformed_credentials = False
        for level, kind, value in ancillary:
            if (level, kind) == (sockets.SOL_SOCKET, sockets.SCM_RIGHTS):
                rights_count += 1
                usable = len(value) - len(value) % array.array('i').itemsize
                descriptors = array.array('i')
                descriptors.frombytes(value[:usable])
                received.extend(descriptors)
                malformed_rights = malformed_rights or usable != len(value)
            elif (level, kind) == (sockets.SOL_SOCKET, sockets.SCM_CREDENTIALS):
                if len(value) != 12:
                    malformed_credentials = True
                else:
                    credentials.append(struct.unpack('3i', value))
            else:
                unknown.append((level, kind))
        require(not (flags & ~getattr(sockets, 'MSG_CMSG_CLOEXEC', 0)), 'Truncated helper namespace bundle')
        require(not malformed_credentials, 'Malformed helper bundle credentials')
        require(raw and len(raw) < MAX_BUNDLE_BYTES, 'Missing or oversized helper namespace bundle')
        require(credentials == [(owner_pid, 1000, 1000)], 'Wrong helper bundle owner credentials')
        require(not unknown and not malformed_rights and rights_count == 1 and len(received) == 5,
                'Expected exactly five namespace descriptors in one rights message')
        require(len(set(received)) == 5 and all(type(fd) is int and fd >= 0 for fd in received),
                'Duplicate or invalid namespace descriptor')
        bundle = json.loads(raw)
        require(type(bundle) is dict and set(bundle) == {'schema', 'namespaces', 'target', 'hostSentinels'},
                'Unexpected helper bundle shape')
        require(bundle['schema'] == BUNDLE_SCHEMA, 'Wrong helper bundle version')
        require(type(bundle['namespaces']) is list and len(bundle['namespaces']) == 5,
                'Missing namespace pins')
        target = bundle['target']
        require(type(target) is dict and set(target) == {'bootstrapHostPid', 'initHostPid'}, 'Wrong target identity fields')
        require(all(type(value) is int and value > 1 for value in target.values()) and
                target['bootstrapHostPid'] != target['initHostPid'], 'Invalid target host identities')
        verify_bundle_sentinels(bundle, owner_pid, ops.getpid(), api)
        observations = []
        for name, fd, pin in zip(ORDER, received, bundle['namespaces']):
            require(type(pin) is dict and set(pin) == {'name', 'device', 'inode', 'link'}, 'Malformed namespace pin')
            require(pin['name'] == name and type(pin['device']) is int and pin['device'] > 0 and
                    type(pin['inode']) is int and pin['inode'] > 0 and
                    pin['link'] == name + ':[' + str(pin['inode']) + ']', 'Wrong namespace pin order or identity')
            ops.set_inheritable(fd, False)
            observed = ops.fstat(fd)
            require((observed.st_dev, observed.st_ino) == (pin['device'], pin['inode']), 'Namespace descriptor identity mismatch')
            require(control.ioctl(fd, NS_GET_NSTYPE) == NS_FLAGS[name], 'Wrong namespace descriptor type')
            require(ops.readlink('/proc/self/fd/' + str(fd)) == pin['link'], 'Namespace descriptor link mismatch')
            observations.append(dict(pin))
        user_stat = ops.fstat(received[0])
        for name, fd in zip(ORDER[1:], received[1:]):
            owner_fd = control.ioctl(fd, NS_GET_USERNS)
            require(type(owner_fd) is int and owner_fd >= 0 and owner_fd not in received,
                    'Invalid namespace owner descriptor')
            try:
                ops.set_inheritable(owner_fd, False)
                owner_stat = ops.fstat(owner_fd)
                require((owner_stat.st_dev, owner_stat.st_ino) == (user_stat.st_dev, user_stat.st_ino),
                        'Namespace owner differs from pinned target user namespace')
                require(control.ioctl(owner_fd, NS_GET_NSTYPE) == NS_FLAGS['user'], 'Wrong owner namespace type')
            finally:
                ops.close(owner_fd)
        return bundle, received, observations
    except BaseException:
        for fd in set(received):
            ops.close(fd)
        raise


def collect_proc_proof(host_sentinel_identity, api):
    """Raw fresh-proc proof shared by trusted PID1 and the transient mounter."""
    ops = api.get('os', os)
    paths = api.get('pathlib', pathlib)
    validate_sentinels(host_sentinel_identity)
    local_pid = ops.getpid()
    require(local_pid >= 1, 'Invalid namespace-local PID')
    self_status = api['read_status']('/proc/self/status')
    pid1_status = api['read_status']('/proc/1/status')
    self_link = ops.readlink('/proc/self')
    require(self_link == str(local_pid) and self_status['Pid'] == str(local_pid) and
            self_status['Tgid'] == str(local_pid), 'Fresh proc self identity mismatch')
    require(self_status['NSpid'].split() == [str(local_pid)] and
            self_status['NStgid'].split() == [str(local_pid)],
            'Fresh proc view is not rooted at the target PID namespace')
    require(pid1_status['Pid'] == '1' and pid1_status['Tgid'] == '1' and
            pid1_status['NSpid'].split() == ['1'], 'Fresh proc PID1 identity mismatch')
    namespace = api['namespaces']('/proc/self', 'child-exists')
    pids = sorted(int(name) for name in ops.listdir('/proc') if re.fullmatch(r'[1-9][0-9]*', name))
    require(len(pids) <= 64 and 1 in pids and local_pid in pids, 'Unexpected fresh proc PID inventory')
    # Identity, not magnitude: each host sentinel is absent, or its number names a process proven
    # to be a different, namespace-local one (observe_sentinels). Anything else refuses.
    hidden = observe_sentinels(host_sentinel_identity, namespace['namespaces']['pid'], api_proc_reader(api))
    return {'pid': local_pid, 'ppid': ops.getppid(), 'procSelf': self_link,
            'selfStatus': self_status, 'pid1Status': pid1_status,
            'namespaces': namespace['namespaces'],
            'apparmor': paths.Path('/proc/self/attr/current').read_text().strip(),
            'affinity': sorted(ops.sched_getaffinity(0)),
            'mountinfo': paths.Path('/proc/self/mountinfo').read_text(),
            'numericProcPids': pids, 'hostSentinels': hidden,
            'analyzerExecuted': False, 'setupOnly': True}


def mounted_proc_proof(bundle, api):
    proof = collect_proc_proof(bundle['hostSentinels'], api)
    require(proof['pid'] > 1 and proof['ppid'] == 0,
            'Mount child is not the expected external-helper descendant')
    expected = {pin['name']: pin['link'] for pin in bundle['namespaces']}
    for name in ORDER:
        require(proof['namespaces'][name] == expected[name], 'Post-mount namespace identity changed')
    require(proof['namespaces']['pid_for_children'] == expected['pid'],
            'Wrong post-mount future PID namespace')
    return proof


def run_helper(fd, owner_pid, api, *, ipc_enabled=False, ipc_prerequisites=False, probe_affinity=False, probe_mqueue=False):
    """Return process status: child0/74, helper0/73(wait failure)/75(setup error)."""
    ops = api.get('os', os)
    paths = api.get('pathlib', pathlib)
    sockets = api.get('socket', socket)
    limits = api.get('resource', resource)
    libc = api['libc'] if 'libc' in api else ctypes.CDLL(None, use_errno=True)
    checked, send, gate = api['checked'], api['send'], api['recv_gate']
    transport = sockets.socket(fileno=fd)
    transport.setsockopt(sockets.SOL_SOCKET, sockets.SO_PASSCRED, 1)
    transport.settimeout(20)
    descriptors = []
    role = 'trusted-helper'
    operation = 'helper-startup'
    forked_pid = None
    try:
        require(type(owner_pid) is int and owner_pid > 1, 'Invalid pinned host owner PID')
        checked(libc.prctl(1, signal.SIGKILL, 0, 0, 0), 'helper PDEATHSIG')
        require(ops.getppid() == owner_pid, 'Wrong helper parent')
        checked(libc.prctl(38, 1, 0, 0, 0), 'helper NNP')
        if not probe_affinity:ops.sched_setaffinity(0, {0, 1})
        for key, value in [(limits.RLIMIT_CORE, 0), (limits.RLIMIT_AS, 1099511627776),
                           (limits.RLIMIT_CPU, 120), (limits.RLIMIT_FSIZE, 4194304), (limits.RLIMIT_NOFILE, 128)]:
            limits.setrlimit(key, (value, value))
        helper_host_pid = ops.getpid()
        require(len(ops.listdir('/proc/self/task')) == 1, 'Trusted helper must be single threaded')
        send(transport, 'helper-ready', proof=api['own_proof']('original'), helperHostPid=helper_host_pid)
        operation = 'receive-namespace-bundle'
        bundle, descriptors, pins = receive_bundle(transport, owner_pid, api)
        send(transport, 'helper-bundle-verified', namespacePins=pins, target=bundle['target'], helperHostPid=helper_host_pid)
        for name, namespace_fd in zip(ORDER, descriptors):
            operation = 'join-' + name
            before = api['own_proof']('original')
            checked(libc.setns(namespace_fd, NS_FLAGS[name]), operation)
            after = api['own_proof']('child-exists' if name == 'pid' else 'original')
            expected = next(pin['link'] for pin in pins if pin['name'] == name)
            actual = after['namespaces']['pid_for_children' if name == 'pid' else name]
            require(actual == expected, 'Joined namespace differs from frozen pin')
            if name == 'pid':
                require(after['namespaces']['pid'] == before['namespaces']['pid'], 'setns unexpectedly changed active PID namespace')
            send(transport, 'helper-namespace-joined', name=name, before=before, after=after, helperHostPid=helper_host_pid)
        for namespace_fd in descriptors:
            ops.close(namespace_fd)
        descriptors = []
        operation = 'fork-proc-mounter'
        forked_pid = ops.fork()
        if forked_pid == 0:
            role = 'proc-mounter'
            operation = 'proc-mounter-ready'
            checked(libc.prctl(1, signal.SIGKILL, 0, 0, 0), 'proc-mounter PDEATHSIG')
            require(ops.getpid() > 1 and ops.getppid() == 0, 'Wrong proc mounter inner identity')
            proof = api['own_proof']('child-exists')
            for name in ORDER:
                expected = next(pin['link'] for pin in pins if pin['name'] == name)
                require(proof['namespaces'][name] == expected, 'Proc mounter active namespace differs from target')
            send(transport, 'proc-mounter-ready', proof=proof, helperHostPid=helper_host_pid, target=bundle['target'])
            gate(transport, b'P')
            operation = 'mount-fresh-proc'
            api['mount_call'](transport, operation, 'proc', '/proc', 'proc', 14, None)
            operation = 'verify-fresh-proc'
            proof = mounted_proc_proof(bundle, api)
            send(transport, 'proc-mounted', proof=proof, helperHostPid=helper_host_pid, target=bundle['target'])
            if probe_mqueue:
                gate(transport, b'Q')
                before = paths.Path('/proc/self/mountinfo').read_text()
                api['mount_call'](transport, 'mount-private-mqueue', 'mqueue', '/dev/mqueue', 'mqueue', 14, None)
                send(transport, 'private-mqueue-mounted', proof={'mountinfoBefore':before, 'mountinfoAfter':paths.Path('/proc/self/mountinfo').read_text(), 'namespaces':{name:ops.readlink('/proc/self/ns/'+name) for name in ORDER}, 'pid':ops.getpid()})
            if ipc_enabled:
                import abstract_ipc
                operation = 'c3-abstract-ipc'
                arm = abstract_ipc.receive_command(transport)
                require(type(arm) is dict and arm.get('stage') == 'c3-arm', 'Expected C3 arm before X')
                expected_net = next(pin['link'] for pin in pins if pin['name'] == 'net')
                abstract_ipc.run_private(transport, arm, expected_net,
                    identity=lambda: {'pid': ops.getpid(), 'net': ops.readlink('/proc/self/ns/net')}, send=send)
            if ipc_prerequisites:
                import ipc_fixture
                operation = 'combined-private-ipc'
                arm, owner_cred = ipc_fixture.receive_packet(transport, [(0, 0, 0)])
                require(set(arm) == {'schema', 'descriptor', 'hostMqIdentity'} and arm['schema'] == 'f5-ipc-arm/v1', 'Unexpected IPC arm packet')
                def identity_view():
                    return {'pid': ops.getpid(), 'ipc': ops.readlink('/proc/self/ns/ipc'), 'mnt': ops.readlink('/proc/self/ns/mnt')}
                def mount_mqueue(source, target, filesystem, flags, data):
                    require((source,target,filesystem,flags,data)==(b'mqueue',b'/dev/mqueue',b'mqueue',14,None), 'Unexpected mqueue mount tuple')
                    api['mount_call'](transport, 'mount-private-mqueue', 'mqueue', '/dev/mqueue', 'mqueue', 14, None)
                    return 0
                def ack():return ipc_fixture.receive_packet(transport, [(0, 0, 0)], allow_ack=True)[0]
                closed_proof=ipc_fixture.trusted_private_run(arm['descriptor'], {'identity':identity_view, 'host_mq_identity':arm['hostMqIdentity'], 'mountinfo':lambda: paths.Path('/proc/self/mountinfo').read_text(), 'mount_call':mount_mqueue, 'send':lambda stage,**data:send(transport,stage,**data), 'receive_ack':ack})
                send(transport, 'ipc-closed', proof=closed_proof)
            gate(transport, b'X')
            return 0
        require(type(forked_pid) is int and forked_pid > 1, 'Invalid proc mounter host PID')
        send(transport, 'helper-forked', helperHostPid=helper_host_pid, mounterHostPid=forked_pid, target=bundle['target'])
        operation = 'wait-proc-mounter'
        waited, status, usage = ops.wait4(forked_pid, 0)
        require(waited == forked_pid, 'Wrong proc mounter wait identity')
        send(transport, 'helper-wait', helperHostPid=helper_host_pid, mounterHostPid=waited,
             rawWaitStatus=status, returnCode=ops.waitstatus_to_exitcode(status),
             rusage={'userSeconds': usage.ru_utime, 'systemSeconds': usage.ru_stime, 'maxRssKiB': usage.ru_maxrss},
             analyzerOutcome=None)
        return 0 if ops.WIFEXITED(status) and ops.WEXITSTATUS(status) == 0 else 73
    except BaseException as exc:
        try:
            send(transport, 'setup-failed', role=role, operation=operation, **error_record(exc), **({'fixtureEvidence': exc.evidence} if hasattr(exc, 'evidence') else {}))
        except BaseException:
            pass  # A broken channel cannot justify a second setup or a mount.
        return 74 if role == 'proc-mounter' else 75
    finally:
        for namespace_fd in descriptors:
            ops.close(namespace_fd)
        transport.close()
