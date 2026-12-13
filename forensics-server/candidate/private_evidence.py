"""Private diagnostic evidence owner; no native processes or policy changes.

All creation is exclusive through a pinned directory. The default ancestry
permits only root:root or this exact effective UID:GID with no group/other
writes. Root-owned sticky /tmp and explicitly declared intermediate0775 behind an
earlier owner0700 barrier are the only shared-parent exceptions. Distinct
ancestor mounts require an explicit expected mountId; new descendants never
cross mounts. A same-UID malicious process/root is outside discretionary
permission isolation, but path replacement cannot redirect owned writes.
"""
import copy
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import stat

MAX_JSON_BYTES = 16 * 1024 * 1024
NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z')
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC


def effective_umask():
    # Reading proc is observational; never use process-global os.umask to query.
    with open('/proc/self/status', encoding='ascii') as stream:
        lines = stream.read(65537).splitlines()
    matches = [x.split(':', 1)[1].strip() for x in lines if x.startswith('Umask:')]
    if len(matches) != 1 or re.fullmatch(r'[0-7]{4}', matches[0]) is None:
        raise RuntimeError('effective umask observation unavailable')
    return {'source': '/proc/self/status:Umask', 'octal': matches[0], 'value': int(matches[0], 8)}


def mount_id(fd):
    with open('/proc/self/fdinfo/' + str(fd), encoding='ascii') as stream:
        values = [x.split(':', 1)[1].strip() for x in stream.read(65537).splitlines()
                  if x.startswith('mnt_id:')]
    if len(values) != 1 or not values[0].isascii() or not values[0].isdecimal():
        raise RuntimeError('descriptor mount identity unavailable')
    return int(values[0])


def descriptor_identity(fd):
    s = os.fstat(fd)
    return {'device': s.st_dev, 'inode': s.st_ino, 'mode': s.st_mode,
            'uid': s.st_uid, 'gid': s.st_gid, 'mountId': mount_id(fd)}


def acl_observation(fd):
    result = {}
    for label in ('access', 'default'):
        try:
            raw = os.getxattr(fd, 'system.posix_acl_' + label)
            result[label] = {'status': 'present', 'byteLength': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
        except OSError as exc:
            if exc.errno == errno.ENODATA:
                result[label] = {'status': 'absent'}
            elif exc.errno in (errno.ENOTSUP, errno.EOPNOTSUPP):
                result[label] = {'status': 'filesystem-unsupported'}
            else:
                raise
    return result


def basename(name):
    if not isinstance(name, str) or not NAME.fullmatch(name) or name in ('.', '..'):
        raise ValueError('evidence name must be one bounded ASCII basename')
    return name


def _absolute(path):
    raw = os.fspath(path)
    if not isinstance(raw, str) or not raw.startswith('/') or raw.startswith('//') or str(Path(raw)) != raw:
        raise ValueError('evidence path must be absolute and lexical-canonical')
    if any(x in ('.', '..') for x in raw.split('/')):
        raise ValueError('evidence path cannot traverse dot components')
    return Path(raw)


def _parent_safe(path, row, uid, gid, protected=None, barrier=False, leaf=False):
    if not stat.S_ISDIR(row['mode']):
        raise ValueError('evidence ancestor is not a directory')
    # /tmp's sticky bit prevents another UID from replacing this user's entry;
    # it does not promise protection against other processes of the same UID.
    if str(path) == '/tmp' and row['uid'] == 0 and row['gid'] == 0 and row['mode'] & stat.S_ISVTX:
        return
    expected = (protected or {}).get(str(path))
    if expected is not None:
        actual = {'uid': row['uid'], 'gid': row['gid'], 'mode': stat.S_IMODE(row['mode'])}
        if leaf or not barrier or actual != expected or (row['uid'], row['gid']) != (uid, gid):
            raise ValueError('protected intermediate ancestor requires exact row and prior private barrier')
        return
    if (row['uid'], row['gid']) not in ((0, 0), (uid, gid)) or row['mode'] & 0o022:
        raise ValueError('unsafe evidence ancestor ownership or permissions: ' + str(path))


def _private(row, uid, gid):
    if (not stat.S_ISDIR(row['mode']) or row['uid'] != uid or row['gid'] != gid
            or row['mode'] & 0o022):
        raise ValueError('unsafe trace evidence directory')
    if stat.S_IMODE(row['mode']) != 0o700:
        raise ValueError('private evidence directory must be exactly 0700')


class PrivateDirectory:
    @classmethod
    def open_existing(cls, path, *, expected_uid=None, expected_gid=None, allowed_mounts=None, protected_ancestors=None):
        self = cls.__new__(cls)
        self.path = _absolute(path)
        self.uid = os.geteuid() if expected_uid is None else expected_uid
        self.gid = os.getegid() if expected_gid is None else expected_gid
        if type(self.uid) is not int or type(self.gid) is not int or self.uid < 0 or self.gid < 0:
            raise ValueError('invalid expected evidence owner')
        self.allowed_mounts = dict(allowed_mounts or {})
        self.protected_ancestors = copy.deepcopy(protected_ancestors or {})
        if self.allowed_mounts and self.protected_ancestors:
            raise ValueError('protected intermediate ancestry cannot allow mount transitions')
        for key, value in self.protected_ancestors.items():
            _absolute(key)
            if not isinstance(value, dict) or set(value) != {"uid", "gid", "mode"} or any(type(x) is not int for x in value.values()) or value["uid"] != self.uid or value["gid"] != self.gid or value["mode"] != 0o775:
                raise ValueError("invalid explicitly protected intermediate ancestor")
        for key, value in self.allowed_mounts.items():
            _absolute(key)
            if type(value) is not int or value <= 0:
                raise ValueError('invalid approved ancestor mount')
        self.pins, self.closed, self.creations = [], False, []
        self.umask = effective_umask()
        try:
            fd = os.open('/', DIR_FLAGS)
            self.pins.append({'fd': fd, 'path': '/', 'name': None, 'identity': None})
            self.pins[-1]['identity'] = descriptor_identity(fd)
            _parent_safe('/', self.pins[0]['identity'], self.uid, self.gid)
            current = Path('/')
            barrier = False
            for part in self.path.parts[1:]:
                current /= part
                previous = self.pins[-1]
                fd = os.open(part, DIR_FLAGS, dir_fd=previous['fd'])
                self.pins.append({'fd': fd, 'path': str(current), 'name': part, 'identity': None})
                self.pins[-1]['identity'] = descriptor_identity(fd)
                row = self.pins[-1]['identity']
                _parent_safe(current, row, self.uid, self.gid, self.protected_ancestors, barrier, current == self.path)
                barrier = barrier or ((row["uid"], row["gid"]) == (self.uid, self.gid) and stat.S_IMODE(row["mode"]) == 0o700)
                if row['mountId'] != previous['identity']['mountId']:
                    if self.allowed_mounts.get(str(current)) != row['mountId']:
                        raise ValueError('unexpected evidence ancestor mount: ' + str(current))
            _private(self.pins[-1]['identity'], self.uid, self.gid)
            self.verify()
            return self
        except BaseException:
            self.close()
            raise

    @property
    def fd(self):
        if self.closed:
            raise RuntimeError('evidence directory owner is closed')
        return self.pins[-1]['fd']

    def duplicate(self):
        self.verify()
        other = self.__class__.__new__(self.__class__)
        other.path, other.uid, other.gid = self.path, self.uid, self.gid
        other.allowed_mounts = dict(self.allowed_mounts)
        other.protected_ancestors = copy.deepcopy(self.protected_ancestors)
        other.umask, other.creations = copy.deepcopy(self.umask), copy.deepcopy(self.creations)
        other.closed, other.pins = False, []
        try:
            for pin in self.pins:
                fd = os.dup(pin['fd'])
                other.pins.append({**pin, 'fd': fd, 'identity': copy.deepcopy(pin['identity'])})
                os.set_inheritable(fd, False)
            other.verify()
            return other
        except BaseException:
            other.close()
            raise

    def verify(self):
        if self.closed:
            raise RuntimeError('evidence directory owner is closed')
        barrier = False
        for index, pin in enumerate(self.pins):
            now = descriptor_identity(pin['fd'])
            if now != pin['identity']:
                raise RuntimeError('pinned evidence directory identity changed')
            _parent_safe(pin['path'], now, self.uid, self.gid, self.protected_ancestors, barrier, index == len(self.pins)-1)
            barrier = barrier or ((now['uid'], now['gid']) == (self.uid, self.gid) and stat.S_IMODE(now['mode']) == 0o700)
            parent = self.pins[index-1]['fd'] if index else None
            check = os.open(pin['name'] if index else '/', DIR_FLAGS, dir_fd=parent)
            try:
                if descriptor_identity(check) != pin['identity']:
                    raise RuntimeError('evidence path identity changed')
            finally:
                os.close(check)
        _private(self.pins[-1]['identity'], self.uid, self.gid)
        return True

    def create_directory(self, name):
        name = basename(name)
        self.verify()
        umask = effective_umask()
        os.mkdir(name, 0o700, dir_fd=self.fd)
        # No chmod/reuse. Restrictive umask/default ACL may remove owner rights;
        # that remains fail-closed rather than repaired after content creation.
        fd = os.open(name, DIR_FLAGS, dir_fd=self.fd)
        child = None
        try:
            row = descriptor_identity(fd)
            _private(row, self.uid, self.gid)
            if row['mountId'] != self.pins[-1]['identity']['mountId']:
                raise ValueError('new evidence directory is on an unexpected mount')
            self.verify()
            child = self.duplicate()
            child.path = self.path / name
            child.pins.append({'fd': fd, 'path': str(child.path), 'name': name, 'identity': row})
            fd = None
            child.umask = umask
            child.creations.append({'operation': 'mkdir-exclusive', 'name': name,
                                    'requestedMode': '0700', 'observed': row, 'umask': umask, 'acl': acl_observation(child.fd)})
            child.verify()
            os.fsync(child.fd)
            os.fsync(self.fd)
            return child
        except BaseException:
            if child is not None:
                child.close()
            raise
        finally:
            if fd is not None:
                os.close(fd)

    def create_file(self, name, *, append=False, access=os.O_RDWR):
        name = basename(name)
        self.verify()
        umask = effective_umask()
        if type(append) is not bool or type(access) is not int or access not in (os.O_WRONLY, os.O_RDWR):
            raise ValueError("invalid evidence file access")
        flags = access | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
        if append:
            flags |= os.O_APPEND
        fd = os.open(name, flags, 0o600, dir_fd=self.fd)
        try:
            row = descriptor_identity(fd)
            s = os.fstat(fd)
            if (not stat.S_ISREG(s.st_mode) or stat.S_IMODE(s.st_mode) != 0o600
                    or (s.st_uid, s.st_gid) != (self.uid, self.gid) or s.st_nlink != 1
                    or row['mountId'] != self.pins[-1]['identity']['mountId']):
                raise ValueError('unsafe exclusive evidence file')
            self.verify_file(name, fd, row)
            self.creations.append({'operation': 'openat-exclusive', 'name': name,
                                    'requestedMode': '0600', 'append': append,
                                    'observed': row, 'umask': umask, 'acl': acl_observation(fd)})
            os.fsync(self.fd)
            return fd
        except BaseException:
            os.close(fd)
            raise

    def verify_file(self, name, fd, expected):
        name = basename(name)
        self.verify()
        if descriptor_identity(fd) != expected:
            raise RuntimeError('evidence file descriptor identity changed')
        s = os.fstat(fd)
        if (not stat.S_ISREG(s.st_mode) or stat.S_IMODE(s.st_mode) != 0o600
                or s.st_nlink != 1 or (s.st_uid, s.st_gid) != (self.uid, self.gid)
                or mount_id(fd) != self.pins[-1]['identity']['mountId']):
            raise RuntimeError('evidence file attributes changed')
        check = os.open(name, os.O_PATH | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=self.fd)
        try:
            if descriptor_identity(check) != expected:
                raise RuntimeError('evidence file path identity changed')
        finally:
            os.close(check)
        return True

    def write_bytes(self, name, data):
        if not isinstance(data, bytes) or len(data) > MAX_JSON_BYTES:
            raise ValueError('evidence bytes exceed closed write bound')
        fd = self.create_file(name, access=os.O_WRONLY)
        try:
            identity = descriptor_identity(fd)
            view = memoryview(data)
            while view:
                count = os.write(fd, view)
                if count <= 0:
                    raise RuntimeError('short evidence write')
                view = view[count:]
            os.fsync(fd)
            self.verify_file(name, fd, identity)
            os.fsync(self.fd)
            return {'path': str(self.path / name), 'sha256': hashlib.sha256(data).hexdigest(),
                    'byteLength': len(data), 'identity': identity}
        finally:
            os.close(fd)

    def write_json(self, name, value):
        raw = (json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + '\n').encode('utf-8')
        return self.write_bytes(name, raw)

    def snapshot(self):
        self.verify()
        return {'schema': 'f5-private-evidence-directory/v1', 'path': str(self.path),
                'expectedUid': self.uid, 'expectedGid': self.gid,
                'umask': copy.deepcopy(self.umask), 'allowedMounts': dict(self.allowed_mounts),
                'protectedAncestors': copy.deepcopy(self.protected_ancestors), 'acl': acl_observation(self.fd),
                'ancestors': [{k: copy.deepcopy(v) for k, v in x.items() if k != 'fd'} for x in self.pins],
                'creations': copy.deepcopy(self.creations),
                'trust': 'root:root or exact owner UID:GID, no group/other writes; only root-owned sticky /tmp or exact declared0775 intermediate behind prior owner0700 is shared; no unapproved mount transitions',
                'limitation': 'Discretionary permissions do not isolate a hostile process with this same UID or root; pinned FDs prevent pathname substitution from redirecting the owned writer.'}

    def close(self):
        if getattr(self, 'closed', True):
            return
        errors = []
        first_error = None
        for pin in reversed(self.pins):
            try:
                os.close(pin['fd'])
            except OSError as exc:
                if first_error is None:
                    first_error = exc
                errors.append({'fd': pin['fd'], 'path': pin['path'], 'errno': exc.errno, 'message': str(exc)})
        # Linux close errors do not justify retrying a fd number: it may already
        # have been released and reused. Every owned pin gets exactly one attempt.
        self.pins = []
        self.closed = True
        self.close_errors = errors
        if first_error is not None:
            first_error.evidenceCloseErrors = copy.deepcopy(errors)
            raise first_error

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
