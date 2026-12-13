"""Private CPU C3 abstract-UNIX fixture; no native action on import.

Trusted setup peers only. No descriptors cross the control transport. The host
owner authenticates mounter SCM identity/pidfd before consuming each proof.
The private peer authenticates the inherited host endpoint's mapped credentials.
This tests abstract UNIX NET namespaces, not SysV or all host IPC.
"""
import array
import errno
import fcntl
import hashlib
import json
import os
import re
import socket
import stat
import struct
import time
import traceback

SCHEMA = 'f5-c3-abstract-ipc/v1'
COMMAND_SCHEMA = 'f5-c3-command/v1'
TIMEOUT_SECONDS = 2
BACKLOG = 128
MAX_PACKET = 4096
MAX_EVENT = 16384
TOKENS = {'host': b'f5-c3-host', 'private': b'f5-c3-private',
          'host-shared': b'f5-c3-host-shared', 'private-shared': b'f5-c3-private-shared'}


class Refusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise Refusal(reason)


def error(exc):
    return {'type': type(exc).__name__, 'message': str(exc), 'errno': getattr(exc, 'errno', None),
            'strerror': getattr(exc, 'strerror', None), 'operation': getattr(exc, 'ipcOperation', None),
            'at': time.time(), 'traceback': [{'file': f.f_code.co_filename, 'line': line, 'function': f.f_code.co_name}
                                           for f, line in traceback.walk_tb(exc.__traceback__)]}


def detached(value):
    return json.loads(json.dumps(value, sort_keys=True, allow_nan=False))


def derive(label, host_net, private_net, source_sha256):
    require(type(label) is str and re.fullmatch(r'[a-z][a-z0-9-]{0,31}', label), 'invalid C3 label')
    require(all(type(x) is str and re.fullmatch(r'net:\[[1-9][0-9]*\]', x) for x in (host_net, private_net))
            and host_net != private_net, 'C3 NET identities must be distinct')
    require(type(source_sha256) is str and re.fullmatch('[0-9a-f]{64}', source_sha256), 'invalid C3 source pin')
    token = hashlib.sha256(json.dumps([SCHEMA, label, source_sha256], separators=(',', ':')).encode()).hexdigest()[:24]
    names = {key: '\0zb-f5-c3-' + token + '-' + suffix for key, suffix in
             [('host', 'h'), ('private', 'i'), ('shared', 's')]}
    require(all(1 < len(name.encode('ascii')) <= 60 for name in names.values()), 'C3 address bound exceeded')
    return {'schema': SCHEMA, 'label': label, 'hostNet': host_net, 'privateNet': private_net,
            'sourceSha256': source_sha256, 'names': names, 'timeoutSeconds': TIMEOUT_SECONDS, 'backlog': BACKLOG}


def validate_descriptor(value):
    require(type(value) is dict and set(value) == {'schema', 'label', 'hostNet', 'privateNet',
            'sourceSha256', 'names', 'timeoutSeconds', 'backlog'}, 'invalid closed C3 descriptor')
    expected = derive(value['label'], value['hostNet'], value['privateNet'], value['sourceSha256'])
    require(value == expected and type(value['timeoutSeconds']) is int and type(value['backlog']) is int,
            'C3 descriptor differs from fixed derivation')
    return detached(expected)


def command(stage, descriptor):
    require(stage in ('c3-arm', 'c3-cross'), 'invalid C3 command stage')
    return {'schema': COMMAND_SCHEMA, 'stage': stage, 'descriptor': detached(descriptor)}


def validate_command(value, stage, descriptor=None):
    require(type(value) is dict and set(value) == {'schema', 'stage', 'descriptor'} and
            value['schema'] == COMMAND_SCHEMA and value['stage'] == stage, 'unexpected C3 command')
    found = validate_descriptor(value['descriptor'])
    require(descriptor is None or found == descriptor, 'C3 command identity changed')
    return found


def verify_source(descriptor):
    fd = os.open(__file__, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_size <= 1024 * 1024, 'C3 source is not bounded regular file')
        digest = hashlib.sha256(); size = 0
        while True:
            part = os.read(fd, 65536)
            if not part:
                break
            size += len(part); require(size <= 1024 * 1024, 'C3 source grew beyond bound'); digest.update(part)
        after = os.fstat(fd)
        fields = ('st_dev', 'st_ino', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
        require(all(getattr(before, key) == getattr(after, key) for key in fields) and size == before.st_size,
                'C3 source changed during read')
        require(digest.hexdigest() == descriptor['sourceSha256'], 'C3 source hash differs from descriptor')
    finally:
        os.close(fd)


def receive_event(transport, expected_credentials):
    """Exact allow-list of kernel sender triples; stage-specific pin checks stay owner-side."""
    allowed = [expected_credentials] if type(expected_credentials) is tuple else expected_credentials
    require(type(allowed) is list and 1 <= len(allowed) <= 2 and all(type(row) in (tuple, list) and
            len(row) == 3 and all(type(x) is int and x >= 0 for x in row) for row in allowed), 'invalid C3 sender allow-list')
    value, credential = _receive(transport, [tuple(row) for row in allowed], False, MAX_EVENT)
    return value, {'hostPid': credential[0], 'uid': credential[1], 'gid': credential[2]}


def receive_command(transport):
    """Mapped owner credentials on the inherited endpoint; host PID is not visible privately."""
    value, _ = _receive(transport, [(0, 0, 0)], True, MAX_PACKET)
    return value


def _receive(transport, allowed, allow_x, maximum):
    """Own/close all received rights even when packet metadata is malformed."""

    rights = []
    cleanup = []
    try:
        raw, ancillary, flags, _ = transport.recvmsg(maximum,
            socket.CMSG_SPACE(64 * array.array('i').itemsize) + socket.CMSG_SPACE(12),
            socket.MSG_CMSG_CLOEXEC)
        credentials = []
        unknown = []
        malformed = False
        for level, kind, value in ancillary:
            if (level, kind) == (socket.SOL_SOCKET, socket.SCM_RIGHTS):
                usable = len(value) - len(value) % array.array('i').itemsize
                received = array.array('i'); received.frombytes(value[:usable]); rights.extend(received)
                malformed = malformed or usable != len(value)
                unknown.append('rights')
            elif (level, kind) == (socket.SOL_SOCKET, socket.SCM_CREDENTIALS):
                if len(value) != 12:
                    malformed = True
                else:
                    credentials.append(struct.unpack('3i', value))
            else:
                unknown.append([level, kind])
        require(not (flags & ~socket.MSG_CMSG_CLOEXEC), 'truncated C3 command')
        require(not malformed and not unknown and len(credentials) == 1 and credentials[0] in allowed, 'C3 command sender or ancillary data refused')
        require(raw and len(raw) < maximum, 'missing or oversized C3 packet')
        if raw == b'X':
            require(allow_x, 'scalar C3 event refused')
            return raw, credentials[0]
        def pairs(items):
            row = {}
            for key, value in items:
                require(key not in row, 'duplicate C3 JSON key'); row[key] = value
            return row
        value = json.loads(raw, object_pairs_hook=pairs,
                           parse_constant=lambda value: (_ for _ in ()).throw(Refusal('nonfinite C3 JSON')))
        require(type(value) is dict, 'C3 packet must be an object')
        return value, credentials[0]
    except BaseException as exc:
        for fd in set(rights):
            try:
                os.close(fd)
            except BaseException as close_error:
                cleanup.append({'fd': fd, **error(close_error)})
        exc.evidence = {'stage': 'receive-c3-command', 'receivedRights': rights,
                        'closedRightsAttempted': sorted(set(rights)), 'cleanupErrors': cleanup}
        raise


class Endpoint:
    def __init__(self, descriptor, side, identity):
        self.descriptor = validate_descriptor(descriptor)
        require(side in ('host', 'private') and callable(identity), 'invalid C3 endpoint')
        self.side = side
        self.identity = identity
        self.anchor = None
        self.sockets = []
        self.listeners = {}
        self.local = []
        self.cross = None
        self.cleanup_errors = []
        self.closed = False
        self.failure = None

    def call(self, operation, fn, *args):
        try:
            return fn(*args)
        except BaseException as exc:
            if not hasattr(exc, 'ipcOperation'):
                exc.ipcOperation = operation
            raise

    def check_identity(self):
        value = self.identity()
        require(type(value) is dict and set(value) == {'pid', 'net'} and type(value['pid']) is int
                and value['pid'] > 1 and value['net'] == self.descriptor[self.side + 'Net'], 'C3 endpoint identity mismatch')
        require(self.anchor is None or value == self.anchor, 'C3 endpoint identity changed')
        self.anchor = detached(value)
        return self.anchor

    def own(self, sock, role):
        row = {'role': role, 'fd': None, 'identity': None, 'closeAttempted': False, 'closed': False, 'closeError': None}
        entry = {'socket': sock, 'record': row}; self.sockets.append(entry)
        row['fd'] = self.call('fileno:' + role, sock.fileno)
        require(type(row['fd']) is int and row['fd'] >= 0, 'invalid C3 socket descriptor')
        self.call('settimeout:' + role, sock.settimeout, TIMEOUT_SECONDS)
        row['identity'] = self.socket_identity(entry)
        return entry

    def socket_identity(self, entry):
        sock = entry['socket']; fd = entry['record']['fd']; info = os.fstat(fd)
        require(stat.S_ISSOCK(info.st_mode) and not os.get_inheritable(fd), 'C3 socket kind or CLOEXEC mismatch')
        require((sock.family, sock.type, sock.proto) == (socket.AF_UNIX, socket.SOCK_SEQPACKET, 0),
                'C3 actual socket shape mismatch')
        flags = fcntl.fcntl(fd, fcntl.F_GETFL)
        require(flags & os.O_ACCMODE == os.O_RDWR and flags & os.O_NONBLOCK, 'C3 timeout socket flags mismatch')
        return {'device': info.st_dev, 'inode': info.st_ino, 'mode': info.st_mode,
                'inheritable': False, 'flags': flags, 'family': int(sock.family), 'type': int(sock.type),
                'protocol': sock.proto}

    def check_listener(self, name):
        entry = self.listeners[name]
        require(not entry['record']['closeAttempted'] and
                self.socket_identity(entry) == entry['record']['identity'], 'C3 listener identity changed')
        require(entry['socket'].getsockopt(socket.SOL_SOCKET, socket.SO_ACCEPTCONN) == 1 and
                entry['socket'].getsockname() == self.descriptor['names'][name].encode('ascii'),
                'C3 destination listener no longer active at exact address')

    def create(self, role):
        return self.own(self.call('socket:' + role, socket.socket, socket.AF_UNIX, socket.SOCK_SEQPACKET | socket.SOCK_CLOEXEC, 0), role)

    def close_one(self, entry):
        row = entry['record']
        if row['closeAttempted']:
            return
        row['closeAttempted'] = True  # Never retry a possibly reused descriptor.
        try:
            self.call('close:' + row['role'], entry['socket'].close)
            if row['fd'] is not None:
                try:
                    os.fstat(row['fd'])
                except OSError as exc:
                    require(exc.errno == errno.EBADF, 'C3 closed FD status was not EBADF')
                else:
                    raise Refusal('C3 socket descriptor remains open after close')
            row['closed'] = True
        except BaseException as exc:
            row['closeError'] = error(exc)
            self.cleanup_errors.append({'role': row['role'], 'fd': row['fd'], **error(exc)})

    def close(self):
        for entry in reversed(self.sockets):
            self.close_one(entry)
        self.closed = True

    def fail(self, exc):
        self.failure = error(exc)
        if hasattr(exc, 'evidence'):
            self.failure['causeEvidence'] = detached(exc.evidence)
        self.close()
        exc.evidence = self.snapshot()

    def bind(self, name):
        self.check_identity()
        entry = self.create('listener-' + name)
        self.call('bind:' + name, entry['socket'].bind, self.descriptor['names'][name].encode('ascii'))
        self.call('listen:' + name, entry['socket'].listen, BACKLOG)
        self.listeners[name] = entry

    def local_positive(self, name, token_key, phase='before-cross'):
        self.check_identity(); self.check_listener(name)
        require(phase in ('before-cross', 'after-cross'), 'invalid C3 positive phase')
        client = accepted = None
        token = TOKENS[token_key]
        try:
            client = self.create('local-' + phase + '-' + name + '-client')
            self.call('local-connect:' + name, client['socket'].connect, self.descriptor['names'][name].encode('ascii'))
            raw, _ = self.call('accept:' + name, self.listeners[name]['socket'].accept)
            accepted = self.own(raw, 'local-' + phase + '-' + name + '-accepted')
            require(self.call('send-token:' + name, client['socket'].send, token) == len(token), 'short C3 local token send')
            require(self.call('recv-token:' + name, accepted['socket'].recv, 64) == token, 'wrong C3 local token')
            response = b'ok:' + token
            require(self.call('send-response:' + name, accepted['socket'].send, response) == len(response), 'short C3 local response send')
            require(self.call('recv-response:' + name, client['socket'].recv, 64) == response, 'wrong C3 local response')
        finally:
            for entry in (accepted, client):
                if entry is not None:
                    self.close_one(entry)
        require(not self.cleanup_errors, 'C3 local descriptor cleanup failed')
        self.check_listener(name)
        self.local.append({'name': name, 'phase': phase, 'addressHex': self.descriptor['names'][name].encode('ascii').hex(),
                           'tokenHex': token.hex(), 'responseHex': (b'ok:' + token).hex(), 'pass': True})

    def cross_denial(self, target):
        self.check_identity()
        for name in self.listeners:
            self.check_listener(name)
        entry = self.create('cross-' + target)
        try:
            try:
                self.call('cross-connect:' + target, entry['socket'].connect, self.descriptor['names'][target].encode('ascii'))
            except OSError as exc:
                self.cross = {'target': target, 'addressHex': self.descriptor['names'][target].encode('ascii').hex(),
                              'errno': exc.errno, 'exception': error(exc), 'pass': exc.errno == errno.ECONNREFUSED}
                require(exc.errno == errno.ECONNREFUSED, 'C3 cross response is not exact ECONNREFUSED')
            else:
                self.cross = {'target': target, 'addressHex': self.descriptor['names'][target].encode('ascii').hex(),
                              'errno': None, 'exception': None, 'pass': False}
                raise Refusal('C3 cross-namespace connection unexpectedly succeeded')
        finally:
            self.close_one(entry)
        require(not self.cleanup_errors, 'C3 cross descriptor cleanup failed')

    def snapshot(self):
        return detached({'descriptor': self.descriptor, 'identity': self.anchor, 'side': self.side,
                'localPositives': self.local, 'cross': self.cross, 'closed': self.closed,
                'heldNames': sorted(name for name, entry in self.listeners.items() if not entry['record']['closeAttempted']),
                'requestShape': {'family': int(socket.AF_UNIX), 'type': int(socket.SOCK_SEQPACKET | socket.SOCK_CLOEXEC), 'protocol': 0},
                'fds': [entry['record'] for entry in self.sockets], 'cleanupErrors': self.cleanup_errors, 'failure': self.failure})


def verify_private(proof, descriptor, closed, previous=None):
    require(type(proof) is dict and set(proof) == {'descriptor', 'identity', 'side', 'localPositives', 'cross',
            'closed', 'heldNames', 'requestShape', 'fds', 'cleanupErrors', 'failure'}, 'invalid closed private C3 proof')
    require(proof['descriptor'] == descriptor and proof['side'] == 'private' and proof['closed'] is closed
            and proof['cleanupErrors'] == [] and proof['failure'] is None, 'private C3 evidence mismatch')
    who = proof['identity']
    require(type(who) is dict and set(who) == {'pid', 'net'} and type(who['pid']) is int and who['pid'] > 1
            and who['net'] == descriptor['privateNet'], 'private C3 identity mismatch')
    require(proof['requestShape'] == {'family': int(socket.AF_UNIX),
            'type': int(socket.SOCK_SEQPACKET | socket.SOCK_CLOEXEC), 'protocol': 0}, 'private C3 request shape mismatch')
    expected = []
    for phase in (('before-cross', 'after-cross') if closed else ('before-cross',)):
        for name, key in [('private', 'private'), ('shared', 'private-shared')]:
            token = TOKENS[key]
            expected.append({'name': name, 'phase': phase, 'addressHex': descriptor['names'][name].encode('ascii').hex(),
                             'tokenHex': token.hex(), 'responseHex': (b'ok:' + token).hex(), 'pass': True})
    require(proof['localPositives'] == expected, 'private C3 positive brackets missing or changed')
    require(proof['heldNames'] == ([] if closed else ['private', 'shared']), 'private C3 listener lifetime mismatch')
    records = proof['fds']
    expected_roles = ['listener-private', 'local-before-cross-private-client', 'local-before-cross-private-accepted',
                      'listener-shared', 'local-before-cross-shared-client', 'local-before-cross-shared-accepted']
    if closed:
        expected_roles += ['local-after-cross-private-client', 'local-after-cross-private-accepted',
                           'local-after-cross-shared-client', 'local-after-cross-shared-accepted', 'cross-host']
    require(type(records) is list and all(type(row) is dict for row in records) and
            [row.get('role') for row in records] == expected_roles, 'private C3 FD roles mismatch')
    for row in records:
        require(set(row) == {'role', 'fd', 'identity', 'closeAttempted', 'closed', 'closeError'} and
                type(row['fd']) is int and row['fd'] >= 0 and row['closeError'] is None, 'invalid private C3 FD record')
        pin = row['identity']
        require(type(pin) is dict and set(pin) == {'device', 'inode', 'mode', 'inheritable', 'flags', 'family', 'type', 'protocol'}
                and all(type(pin[k]) is int and pin[k] >= 0 for k in ('device','inode','mode','flags','family','type','protocol'))
                and pin['inode'] > 0 and stat.S_ISSOCK(pin['mode']) and pin['inheritable'] is False
                and (pin['family'], pin['type'], pin['protocol']) == (1, 5, 0)
                and pin['flags'] & os.O_ACCMODE == os.O_RDWR and pin['flags'] & os.O_NONBLOCK,
                'private C3 socket pin mismatch')
        done = closed or not row['role'].startswith('listener-')
        require(row['closeAttempted'] is done and row['closed'] is done, 'private C3 FD closure mismatch')
    require(len({row['fd'] for row in records if not row['closed']}) == (0 if closed else 2), 'private C3 live FD alias')
    if closed:
        cross = proof['cross']
        require(type(cross) is dict and set(cross) == {'target','addressHex','errno','exception','pass'}
                and cross['target'] == 'host' and cross['addressHex'] == descriptor['names']['host'].encode('ascii').hex()
                and type(cross['errno']) is int and cross['errno'] == errno.ECONNREFUSED and cross['pass'] is True,
                'private C3 cross denial mismatch')
        exc = cross['exception']
        require(type(exc) is dict and set(exc) == {'type','message','errno','strerror','operation','at','traceback'} and type(exc['type']) is str
                and 0 < len(exc['type']) <= 80 and type(exc['message']) is str and len(exc['message']) <= 512
                and type(exc['errno']) is int and exc['errno'] == errno.ECONNREFUSED
                and exc['operation'] == 'cross-connect:host' and type(exc['at']) in (int, float) and exc['at'] > 0
                and type(exc['traceback']) is list and 1 <= len(exc['traceback']) <= 16
                and all(type(f) is dict and set(f) == {'file','line','function'} and type(f['file']) is str
                        and len(f['file']) <= 1024 and type(f['line']) is int and f['line'] > 0
                        and type(f['function']) is str and len(f['function']) <= 120 for f in exc['traceback']),
                'private C3 original exception missing')
        require(previous is not None and previous['identity'] == who and previous['localPositives'] == proof['localPositives'][:2],
                'private C3 source identity or observations changed')
        for before, after in zip(previous['fds'], records):
            require(all(before[k] == after[k] for k in ('role','fd','identity')), 'private C3 retained socket identity changed')
    else:
        require(proof['cross'] is None, 'private C3 cross occurred before authorization')


class HostFixture(Endpoint):
    def __init__(self, descriptor, *, identity):
        super().__init__(descriptor, 'host', identity)
        self.phase = 'new'
        self.private_ready = None
        self.private_closed = None

    def start(self):
        try:
            require(self.phase == 'new' and not self.closed, 'C3 host fixture already started/closed')
            verify_source(self.descriptor)
            self.bind('host'); self.local_positive('host', 'host')
            self.bind('shared'); self.local_positive('shared', 'host-shared')
            self.phase = 'host-ready'
        except BaseException as exc:
            self.fail(exc); raise

    def arm_packet(self):
        require(self.phase == 'host-ready' and not self.closed, 'C3 host not ready to arm')
        self.check_identity(); self.phase = 'armed'
        return command('c3-arm', self.descriptor)

    def accept_ready(self, proof):
        try:
            require(self.phase == 'armed' and not self.closed, 'unexpected C3 private ready')
            verify_private(proof, self.descriptor, False)
            self.private_ready = detached(proof)
            self.cross_denial('private')
            self.phase = 'cross-ready'
        except BaseException as exc:
            self.fail(exc); raise

    def cross_packet(self):
        require(self.phase == 'cross-ready' and not self.closed, 'C3 host cross not completed')
        self.check_identity(); self.phase = 'cross-sent'
        return command('c3-cross', self.descriptor)

    def accept_closed(self, proof):
        try:
            require(self.phase == 'cross-sent' and not self.closed, 'unexpected C3 private closed')
            self.check_identity(); verify_private(proof, self.descriptor, True, self.private_ready)
            self.private_closed = detached(proof)
            self.local_positive('host', 'host', 'after-cross')
            self.local_positive('shared', 'host-shared', 'after-cross')
            self.phase = 'private-closed'
        except BaseException as exc:
            self.fail(exc); raise

    def proof(self):
        own = self.snapshot()
        return detached({'schema': 'f5-c3-abstract-ipc-proof/v1', 'descriptor': self.descriptor,
            'pass': self.phase == 'private-closed' and self.closed and not self.cleanup_errors and self.failure is None,
            'phase': self.phase, 'host': own, 'privateReady': self.private_ready, 'privateClosed': self.private_closed,
            'closed': self.closed, 'cleanupErrors': self.cleanup_errors,
            'scope': 'Two-way abstract-UNIX network namespace separation; not SysV or all host IPC.'})


def send_proof(transport, stage, proof, send):
    require(len(json.dumps({'stage': stage, 'at': 9999999999.999999, 'proof': proof}, allow_nan=False).encode()) < MAX_EVENT,
            'C3 event exceeds fixed wire bound')
    send(transport, stage, proof=proof)


def run_private(transport, arm, expected_net, *, identity, send):
    endpoint = None
    try:
        descriptor = validate_command(arm, 'c3-arm')
        require(expected_net == descriptor['privateNet'], 'C3 private target NET changed')
        verify_source(descriptor)
        endpoint = Endpoint(descriptor, 'private', identity)
        endpoint.bind('private'); endpoint.local_positive('private', 'private')
        endpoint.bind('shared'); endpoint.local_positive('shared', 'private-shared')
        send_proof(transport, 'c3-ready', endpoint.snapshot(), send)
        cross = receive_command(transport)
        validate_command(cross, 'c3-cross', descriptor)
        endpoint.local_positive('private', 'private', 'after-cross')
        endpoint.local_positive('shared', 'private-shared', 'after-cross')
        endpoint.cross_denial('host')
        endpoint.close()
        require(not endpoint.cleanup_errors, 'C3 private cleanup failed')
        send_proof(transport, 'c3-closed', endpoint.snapshot(), send)
        return endpoint.snapshot()
    except BaseException as exc:
        if endpoint is not None:
            endpoint.fail(exc)
        elif not hasattr(exc, 'evidence'):
            exc.evidence = {'stage': 'private-c3-start', 'failure': error(exc)}
        raise
