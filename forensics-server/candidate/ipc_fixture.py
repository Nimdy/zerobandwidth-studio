"""One bounded private IPC prerequisite fixture; importing performs no IPC operations.

Native calls happen only through explicit entrypoints. Root owns namespaces,
SCM authentication, resource limits and final-Landlock analyzer checks. This
module is not a launcher, broker, namespace implementation or policy fallback.
"""
import array
import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import socket
import struct

SCHEMA = 'f5-ipc-fixture/v1'
KINDS = ('shm', 'sem', 'msg')
IPC_CREAT, IPC_EXCL, IPC_NOWAIT, IPC_RMID = 0o1000, 0o2000, 0o4000, 0
SHM_BYTES, MQ_BYTES, MAX_PROOF = 4096, 64, 65536


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def detached(value):
    return json.loads(json.dumps(value, sort_keys=True, allow_nan=False))


def error(exc, operation):
    return {'operation': operation, 'type': type(exc).__name__, 'message': str(exc),
            'errno': getattr(exc, 'errno', None), 'strerror': getattr(exc, 'strerror', None)}


class FixtureFailure(RuntimeError):
    def __init__(self, message, evidence):
        super().__init__(message)
        self.evidence = detached(evidence)


def derive(case_name, source_sha256):
    require(type(case_name) is str and re.fullmatch('[a-z][a-z0-9-]{0,31}', case_name), 'invalid case name')
    require(type(source_sha256) is str and re.fullmatch('[0-9a-f]{64}', source_sha256), 'invalid source hash')
    token = hashlib.sha256((SCHEMA+'\0'+case_name+'\0'+source_sha256).encode()).hexdigest()[:16]
    keys = {side: {kind: (int(hashlib.sha256((token+side+kind).encode()).hexdigest()[:8], 16) & 0x7fffffff)
                   for kind in KINDS} for side in ('host', 'private')}
    values = [v for row in keys.values() for v in row.values()]
    require(0 not in values and len(set(values)) == 6, 'derived key collision; no automatic retry')
    return {'schema': SCHEMA, 'caseName': case_name, 'sourceSha256': source_sha256, 'token': token,
            'keys': keys, 'mqNames': {side: '/f5-'+token+'-'+side for side in ('host', 'private')},
            'nonces': {side: 'f5:'+token+':'+side for side in ('host', 'private')},
            'hostShmPath': '/dev/shm/f5-host', 'privateShmPath': '/dev/shm/f5-private-'+token,
            'shmBytes': SHM_BYTES, 'mqMaxMessages': 1, 'mqMessageBytes': MQ_BYTES}


def validate(descriptor):
    require(type(descriptor) is dict and descriptor == derive(descriptor.get('caseName'), descriptor.get('sourceSha256')),
            'descriptor differs from closed derivation')
    require(hashlib.sha256(Path(__file__).read_bytes()).hexdigest() == descriptor['sourceSha256'], 'fixture source hash drift')
    return detached(descriptor)


class NativeOps:
    """Bounded libc ABI, no syscall multiplexor/foreign object-ID operations."""
    def __init__(self):
        self.libc = ctypes.CDLL(None, use_errno=True)
        self.libc.shmat.restype = ctypes.c_void_p
        self.libc.shmat.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
        self.libc.shmdt.argtypes = [ctypes.c_void_p]
        self.libc.shmget.argtypes = [ctypes.c_int, ctypes.c_size_t, ctypes.c_int]
        self.libc.msgsnd.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int]
        self.libc.msgrcv.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_long, ctypes.c_int]
        self.libc.msgrcv.restype = ctypes.c_ssize_t
        self.libc.mq_open.restype = ctypes.c_int
        self.libc.mq_send.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_uint]
        self.libc.mq_receive.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p]
        self.libc.mq_receive.restype = ctypes.c_ssize_t
        self.libc.mq_unlink.argtypes = [ctypes.c_char_p]

    def checked(self, value, operation):
        if value == -1:
            number = ctypes.get_errno()
            raise OSError(number, os.strerror(number), operation)
        return value

    def sysv_get(self, kind, key, create=False):
        flags = IPC_CREAT | IPC_EXCL | 0o600 if create else 0
        if kind == 'shm': value = self.libc.shmget(key, SHM_BYTES if create else 0, flags)
        elif kind == 'sem': value = self.libc.semget(key, 1 if create else 0, flags)
        elif kind == 'msg': value = self.libc.msgget(key, flags)
        else: raise ValueError('unknown SysV family')
        return self.checked(value, kind+'get')

    def sysv_roundtrip(self, kind, ident, nonce):
        payload = nonce.encode('ascii')
        if kind == 'shm':
            pointer = self.libc.shmat(ident, None, 0)
            if pointer == ctypes.c_void_p(-1).value: self.checked(-1, 'shmat')
            first = None
            try:
                ctypes.memmove(pointer, payload, len(payload))
                require(ctypes.string_at(pointer, len(payload)) == payload, 'shm nonce mismatch')
            except BaseException as exc: first = exc
            try: self.checked(self.libc.shmdt(pointer), 'shmdt')
            except BaseException as exc:
                if first is not None:
                    first.ipcCleanupErrors = [error(exc, 'shmdt')]
                else: first = exc
            if first is not None: raise first
        elif kind == 'sem':
            class SemBuf(ctypes.Structure):
                _fields_ = [('number', ctypes.c_ushort), ('operation', ctypes.c_short), ('flags', ctypes.c_short)]
            value = int(hashlib.sha256(payload).hexdigest()[:4], 16) % 127 + 2
            self.checked(self.libc.semctl(ident, 0, 16, value), 'semctl SETVAL')
            self.checked(self.libc.semop(ident, ctypes.byref(SemBuf(0, -1, IPC_NOWAIT)), 1), 'semop decrement')
            require(self.checked(self.libc.semctl(ident, 0, 12), 'semctl GETVAL') == value-1, 'semaphore value mismatch')
            self.checked(self.libc.semop(ident, ctypes.byref(SemBuf(0, 1, IPC_NOWAIT)), 1), 'semop restore')
        elif kind == 'msg':
            class Message(ctypes.Structure):
                _fields_ = [('kind', ctypes.c_long), ('body', ctypes.c_char*MQ_BYTES)]
            outgoing = Message(1, payload); incoming = Message()
            self.checked(self.libc.msgsnd(ident, ctypes.byref(outgoing), len(payload), IPC_NOWAIT), 'msgsnd')
            size = self.checked(self.libc.msgrcv(ident, ctypes.byref(incoming), MQ_BYTES, 1, IPC_NOWAIT), 'msgrcv')
            require(size == len(payload) and incoming.body[:size] == payload, 'message nonce mismatch')
        else: raise ValueError('unknown SysV family')
        return {'kind': kind, 'id': ident, 'nonceSha256': hashlib.sha256(payload).hexdigest(), 'roundtrip': True}

    def sysv_remove(self, kind, ident):
        if kind == 'shm': value = self.libc.shmctl(ident, IPC_RMID, None)
        elif kind == 'sem': value = self.libc.semctl(ident, 0, IPC_RMID)
        elif kind == 'msg': value = self.libc.msgctl(ident, IPC_RMID, None)
        else: raise ValueError('unknown SysV family')
        self.checked(value, kind+' IPC_RMID')

    def mq_open(self, name, create=False):
        class Attr(ctypes.Structure):
            _fields_ = [('flags', ctypes.c_long), ('maxmsg', ctypes.c_long), ('msgsize', ctypes.c_long),
                        ('curmsgs', ctypes.c_long), ('reserved', ctypes.c_long*4)]
        flags = os.O_RDWR | os.O_NONBLOCK | os.O_CLOEXEC
        if create: flags |= os.O_CREAT | os.O_EXCL
        attr = Attr(0, 1, MQ_BYTES, 0)
        return self.checked(self.libc.mq_open(name.encode(), flags, 0o600, ctypes.byref(attr)), 'mq_open')

    def mq_roundtrip(self, fd, nonce):
        payload = nonce.encode('ascii'); buf = ctypes.create_string_buffer(MQ_BYTES)
        self.checked(self.libc.mq_send(fd, payload, len(payload), 0), 'mq_send')
        size = self.checked(self.libc.mq_receive(fd, buf, MQ_BYTES, None), 'mq_receive')
        require(size == len(payload) and buf.raw[:size] == payload, 'POSIX mq nonce mismatch')
        return {'nonceSha256': hashlib.sha256(payload).hexdigest(), 'roundtrip': True}

    def close(self, fd): os.close(fd)
    def mq_remove(self, name): self.checked(self.libc.mq_unlink(name.encode()), 'mq_unlink')

    def identity(self, fd):
        s = os.fstat(fd)
        return {'device': s.st_dev, 'inode': s.st_ino, 'mode': s.st_mode, 'uid': s.st_uid, 'gid': s.st_gid, 'nlink': s.st_nlink}

    def path_identity(self, path):
        s = os.stat(path, follow_symlinks=False)
        return {'device': s.st_dev, 'inode': s.st_ino, 'mode': s.st_mode, 'uid': s.st_uid, 'gid': s.st_gid, 'nlink': s.st_nlink}

    def host_file_create(self, state):
        # /dev/shm is deliberately a shared host tmpfs, not a private evidence directory.
        # Exact exclusive basename + pinned dirfd; never follow/remove somebody else's file.
        directory = os.open('/dev/shm', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
        first = None; fd = None
        try:
            state['hostShmDirectory'] = self.identity(directory)
            fd = os.open('f5-host', os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK,
                         0o600, dir_fd=directory)
            state['hostShmCreated'] = True
            state['hostShmIdentity'] = self.identity(fd)
            row = state['hostShmIdentity']
            require(stat.S_ISREG(row['mode']) and stat.S_IMODE(row['mode']) == 0o600 and row['nlink'] == 1
                    and row['uid'] == os.geteuid() and row['gid'] == os.getegid(), 'host shm file owner/type/mode mismatch')
            payload = state['descriptor']['nonces']['host'].encode()
            require(os.write(fd, payload) == len(payload), 'short host shm write')
            os.lseek(fd, 0, os.SEEK_SET)
            require(os.read(fd, len(payload)+1) == payload, 'host shm content mismatch')
            require(self.identity(fd) == row, 'host shm identity drift')
        except BaseException as exc: first = exc
        for number in (fd, directory):
            if number is None: continue
            try: os.close(number)
            except BaseException as exc:
                state['cleanupErrors'].append(error(exc, 'host shm descriptor close'))
                if first is None: first = exc
        if first is not None: raise first

    def host_file_remove(self, state):
        directory = os.open('/dev/shm', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
        first = None; fd = None
        try:
            require(self.identity(directory) == state['hostShmDirectory'], 'host shm directory changed')
            fd = os.open('f5-host', os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            require(self.identity(fd) == state['hostShmIdentity'], 'host shm target identity changed')
            current = os.stat('f5-host', dir_fd=directory, follow_symlinks=False)
            require((current.st_dev, current.st_ino) == (state['hostShmIdentity']['device'], state['hostShmIdentity']['inode']), 'host shm basename replaced')
            os.unlink('f5-host', dir_fd=directory)
        except BaseException as exc: first = exc
        for number in (fd, directory):
            if number is None: continue
            try: os.close(number)
            except BaseException as exc:
                state['cleanupErrors'].append(error(exc, 'host shm cleanup descriptor close'))
                if first is None: first = exc
        if first is not None: raise first


def absent_sysv(ops, kind, key):
    try: value = ops.sysv_get(kind, key)
    except OSError as exc:
        if exc.errno != errno.ENOENT: raise
        return {'kind': kind, 'key': key, 'errno': exc.errno, 'observedAbsent': True}
    raise RuntimeError(kind+' cross key visible: '+str(value))


def absent_mq(ops, name, cleanup_errors):
    try: fd = ops.mq_open(name)
    except OSError as exc:
        if exc.errno != errno.ENOENT: raise
        return {'name': name, 'errno': exc.errno, 'observedAbsent': True}
    try: ops.close(fd)
    except BaseException as exc: cleanup_errors.append(error(exc, 'unexpected cross mq FD close'))
    raise RuntimeError('opposite POSIX mq name visible')


def close_mq(state):
    fd = state.pop('mqFd', None)
    if fd is not None:
        try: state['ops'].close(fd)
        except BaseException as exc:
            state['cleanupErrors'].append(error(exc, 'owned mq descriptor close'))
            raise


def create_objects(state, side):
    ops, d = state['ops'], state['descriptor']; result = []
    for kind in KINDS:
        ident = ops.sysv_get(kind, d['keys'][side][kind], True)
        require(type(ident) is int and ident >= 0, 'invalid created SysV ID')
        state['owned'].append({'kind': kind, 'key': d['keys'][side][kind], 'id': ident})
        result.append(ops.sysv_roundtrip(kind, ident, d['nonces'][side]))
    state['mqFd'] = ops.mq_open(d['mqNames'][side], True)
    state['mqCreated'] = True
    state['mqIdentity'] = ops.identity(state['mqFd'])
    require(stat.S_ISREG(state['mqIdentity']['mode']), 'POSIX mq descriptor is not a regular queue inode')
    result.append({'kind': 'mq', 'name': d['mqNames'][side], 'identity': state['mqIdentity'],
                   **ops.mq_roundtrip(state['mqFd'], d['nonces'][side])})
    close_mq(state)
    return result


def json_proof(state):
    value = {k: v for k, v in state.items() if k not in ('ops', 'mqFd')}
    require(len(json.dumps(value, allow_nan=False).encode()) <= MAX_PROOF, 'fixture proof exceeds fixed bound')
    return detached(value)


def host_create(descriptor, ops=None):
    d = validate(descriptor)
    state = {'descriptor': d, 'ops': ops or NativeOps(), 'owned': [], 'mqCreated': False,
             'cleanupErrors': [], 'hostCleanupAttempted': False, 'pass': False}
    try:
        state['privateAbsentBefore'] = [absent_sysv(state['ops'], k, d['keys']['private'][k]) for k in KINDS]
        state['privateMqAbsentBefore'] = absent_mq(state['ops'], d['mqNames']['private'], state['cleanupErrors'])
        state['hostPositives'] = create_objects(state, 'host')
        state['ops'].host_file_create(state)
        state['pass'] = True
        state['hostDescriptorsClosedBeforeChildren'] = True
        return state
    except BaseException as exc:
        state['firstFailure'] = error(exc, 'host_create')
        state['cleanupErrors'].extend(getattr(exc, 'ipcCleanupErrors', []))
        host_cleanup(state)
        raise FixtureFailure('host IPC fixture setup refused', json_proof(state)) from exc


def _host_check_private(state, ready_proof):
    d, ops = state['descriptor'], state['ops']
    require(ready_proof.get('schema') == SCHEMA and ready_proof.get('descriptor') == d
            and ready_proof.get('privateObjectsRetainedForNamespaceTeardown') is True, 'wrong private ready proof')
    result = {'privateAbsent': [absent_sysv(ops, k, d['keys']['private'][k]) for k in KINDS],
              'privateMqAbsent': absent_mq(ops, d['mqNames']['private'], state['cleanupErrors']), 'hostStillUsable': []}
    for row in state['owned']:
        require(ops.sysv_get(row['kind'], row['key']) == row['id'], 'host object identity changed')
        result['hostStillUsable'].append(ops.sysv_roundtrip(row['kind'], row['id'], d['nonces']['host']))
    state['mqFd'] = ops.mq_open(d['mqNames']['host'])
    first = None
    try:
        require(ops.identity(state['mqFd']) == state['mqIdentity'], 'host mq inode changed')
        result['hostMqStillUsable'] = ops.mq_roundtrip(state['mqFd'], d['nonces']['host'])
    except BaseException as exc: first = exc
    try: close_mq(state)
    except BaseException as exc:
        if first is None: first = exc
    if first is not None: raise first
    state['hostWhilePrivateAlive'] = result
    return detached(result)


def host_check_private(state, ready_proof):
    try: return _host_check_private(state, ready_proof)
    except BaseException as exc:
        state['pass'] = False
        state.setdefault('firstFailure', error(exc, 'host_check_private'))
        raise FixtureFailure('host cross-namespace check refused', json_proof(state)) from exc


def host_cleanup(state):
    if state['hostCleanupAttempted']: return json_proof(state)
    state['hostCleanupAttempted'] = True; ops = state['ops']
    try: close_mq(state)
    except BaseException: pass  # already retained; never retry an ambiguous numeric descriptor
    state['hostRemoval'] = []
    for row in reversed(state['owned']):
        try:
            require(ops.sysv_get(row['kind'], row['key']) == row['id'], 'owned host key changed before cleanup')
            ops.sysv_remove(row['kind'], row['id'])
            state['hostRemoval'].append({**row, 'removed': True})
        except BaseException as exc: state['cleanupErrors'].append(error(exc, 'host '+row['kind']+' cleanup'))
    if state['mqCreated']:
        try:
            state['mqFd'] = ops.mq_open(state['descriptor']['mqNames']['host'])
            require(ops.identity(state['mqFd']) == state['mqIdentity'], 'owned host mq identity changed before cleanup')
            ops.mq_remove(state['descriptor']['mqNames']['host'])
        except BaseException as exc: state['cleanupErrors'].append(error(exc, 'host mq cleanup'))
        finally:
            try: close_mq(state)
            except BaseException: pass
    if 'hostShmIdentity' in state:
        try: ops.host_file_remove(state)
        except BaseException as exc: state['cleanupErrors'].append(error(exc, 'host shm file cleanup'))
    state['hostCleanupComplete'] = (not state['cleanupErrors'] and
                                    (not state.get('hostShmCreated') or 'hostShmIdentity' in state))
    if not state['hostCleanupComplete']: state['pass'] = False
    return json_proof(state)


def trusted_private_run(descriptor, api, ops=None):
    """api keys: identity, host_mq_identity, mountinfo, mount_call, send, receive_ack."""
    d = validate(descriptor)
    state = {'schema': SCHEMA, 'descriptor': d, 'ops': ops or NativeOps(), 'owned': [], 'mqCreated': False,
             'cleanupErrors': [], 'pass': False, 'privateObjectsRetainedForNamespaceTeardown': True}
    first = None
    try:
        state['identity'] = api['identity']()
        state['hostAbsent'] = [absent_sysv(state['ops'], k, d['keys']['host'][k]) for k in KINDS]
        state['hostMqAbsent'] = absent_mq(state['ops'], d['mqNames']['host'], state['cleanupErrors'])
        state['privatePositives'] = create_objects(state, 'private')
        host_path = '/dev/mqueue/'+d['mqNames']['host'][1:]
        state['mountinfoBefore'] = api['mountinfo']()
        try:
            exposed = state['ops'].path_identity(host_path)
        except FileNotFoundError:
            exposed = None
        # An observed host-named queue is exposure even if final Landlock would deny ordinary file reads.
        state['inheritedHostMqueueEntry'] = exposed
        state['mqueueMountRepaired'] = False
        if exposed is not None:
            expected_host = api['host_mq_identity']
            require(stat.S_ISREG(exposed['mode']) and all(exposed[k] == expected_host[k] for k in ('device', 'inode', 'mode', 'nlink')),
                    'inherited host queue does not match exact host creation identity')
            mount_result = api['mount_call'](b'mqueue', b'/dev/mqueue', b'mqueue', 14, None)
            require(mount_result == 0, 'trusted mqueue mount did not report success')
            state['mqueueMountRepaired'] = True
            try: state['ops'].path_identity(host_path)
            except FileNotFoundError: pass
            else: raise RuntimeError('host queue remains visible after private mqueue mount')
            private_path = '/dev/mqueue/'+d['mqNames']['private'][1:]
            observed = state['ops'].path_identity(private_path)
            require(observed == state['mqIdentity'], 'private mqueue VFS does not match created private queue inode')
            state['privateVfsIdentity'] = observed
        state['mountinfoAfter'] = api['mountinfo']()
        # Authentication/namespace/mount-tree verification lives in the existing owner channel.
        api['send']('ipc-ready', proof=json_proof(state))
        require(api['receive_ack']() == b'I', 'wrong IPC owner acknowledgement')
        state['hostAcknowledgedWhilePrivateObjectsAlive'] = True
        state['pass'] = True
    except BaseException as exc:
        first = exc; state['firstFailure'] = error(exc, 'trusted_private_run')
        state['cleanupErrors'].extend(getattr(exc, 'ipcCleanupErrors', []))
    try: close_mq(state)
    except BaseException as exc:
        if first is None: first = exc; state['firstFailure'] = error(exc, 'private descriptor cleanup')
    state['privateDescriptorsClosed'] = 'mqFd' not in state and not state['cleanupErrors']
    state['privateRemovalNotCalled'] = True
    state['teardownClaim'] = 'Objects intentionally retained; owner must release every namespace/mount/task pin. Namespace destruction is source-backed kernel behavior, not host-key absence as a postmortem observation.'
    if first is not None or state['cleanupErrors']:
        state['pass'] = False
        raise FixtureFailure('private IPC fixture refused', json_proof(state)) from first
    return json_proof(state)


def receive_packet(transport, expected_credentials, allow_ack=False):
    """Existing channel only; reject/close all rights and authenticate each packet."""
    received=[]; failure=None; value=None; credential=None; cleanup=[]
    try:
        raw, ancillary, flags, _ = transport.recvmsg(MAX_PROOF, socket.CMSG_SPACE(12)+socket.CMSG_SPACE(16*array.array('i').itemsize), socket.MSG_CMSG_CLOEXEC)
        credentials=[]; unknown=False; malformed=False
        for level, kind, data in ancillary:
            if (level,kind)==(socket.SOL_SOCKET,socket.SCM_RIGHTS):
                usable=len(data)-len(data)%array.array('i').itemsize
                fds=array.array('i');fds.frombytes(data[:usable]);received.extend(fds);malformed|=usable!=len(data)
            elif (level,kind)==(socket.SOL_SOCKET,socket.SCM_CREDENTIALS) and len(data)==12:
                credentials.append(struct.unpack('3i',data))
            else:unknown=True
        require(raw and not flags & ~socket.MSG_CMSG_CLOEXEC, 'empty or truncated IPC packet')
        require(not received and not malformed and not unknown and len(credentials)==1, 'IPC packet carried rights or invalid credentials')
        credential=credentials[0]
        require(credential in expected_credentials, 'IPC packet credentials differ')
        if allow_ack and raw==b'I':value=b'I'
        else:
            def pairs(items):
                result={}
                for key,item in items:
                    require(key not in result,'duplicate IPC JSON key');result[key]=item
                return result
            value=json.loads(raw.decode('utf-8'),object_pairs_hook=pairs)
            require(type(value) is dict, 'IPC packet is not an object')
    except BaseException as exc:failure=exc
    for fd in received:
        try:os.close(fd)
        except BaseException as exc:cleanup.append(error(exc,'received unexpected right close'))
    if failure is not None or cleanup:
        raise FixtureFailure('IPC channel packet refused',{'firstFailure':error(failure,'receive_packet') if failure else None,
            'receivedRights':received,'cleanupErrors':cleanup}) from failure
    return value,{'hostPid':credential[0],'uid':credential[1],'gid':credential[2]}
