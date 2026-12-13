"""Closed, source-pinned candidate modules; no launch or execution ownership."""
import builtins
import copy
import hashlib
import os
import pathlib
import re
import stat
import sys
import threading
import types

from protocol import Refusal

SCHEMA = 'forensic-candidate-runtime/v1'
ROOT = pathlib.Path(__file__).absolute().parent / 'candidate'
MAX_SOURCE_BYTES = 1024 * 1024


def require(value, message):
    if not value:
        raise Refusal('candidate-source-refused', message)


def directory_pin(value):
    return tuple(getattr(value, key) for key in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid'))


def file_identity(value):
    return tuple(getattr(value, key) for key in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid', 'st_nlink',
                                                'st_size', 'st_mtime_ns', 'st_ctime_ns'))


class PinnedBundle:
    """The caller owns this directory FD; it is never passed to an analyzer.

    Sibling imports execute the already verified bytes in a private module map.
    They cannot resolve another copy through sys.path or a preloaded alias.
    """
    def __init__(self, record, *, expected_root=ROOT):
        self.fd = -1
        self.modules = {}
        self.lock = threading.RLock()
        require(isinstance(record, dict) and set(record) == {'schema', 'root', 'sources'}, 'Unknown candidate bundle shape')
        require(record['schema'] == SCHEMA and record['root'] == str(expected_root), 'Candidate root differs from installed source')
        self.root = pathlib.Path(record['root'])
        require(self.root.is_absolute() and '..' not in self.root.parts, 'Unsafe candidate root')
        require(isinstance(record['sources'], list) and 1 <= len(record['sources']) <= 40, 'Unbounded candidate source closure')
        self.records = {}
        for row in record['sources']:
            require(isinstance(row, dict) and set(row) == {'name', 'sha256', 'byteLength'}, 'Unknown candidate source record')
            name = row['name']
            require(isinstance(name, str) and re.fullmatch('[a-z_]+[.]py', name) and name not in self.records,
                    'Unsafe or duplicate candidate source name')
            require(isinstance(row['sha256'], str) and re.fullmatch('[0-9a-f]{64}', row['sha256'])
                    and type(row['byteLength']) is int and 0 < row['byteLength'] <= MAX_SOURCE_BYTES,
                    'Invalid candidate source identity')
            self.records[name] = dict(row)
        self.record = copy.deepcopy(record)
        self.bytes = {}
        self.observed = {}
        self.ancestry = []
        anchor = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        try:
            for component in self.root.parts[1:]:
                child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=anchor)
                self.ancestry.append(directory_pin(os.fstat(child)))
                os.close(anchor)
                anchor = child
            self.fd = anchor
            anchor = -1
            self.directory_identity = file_identity(os.fstat(self.fd))
            self.verify()
        except BaseException:
            self.close()
            raise
        finally:
            if anchor >= 0:
                os.close(anchor)
        self.private_sys = types.ModuleType('sys')
        self.private_sys.__dict__.update(sys.__dict__)
        self.private_sys.path = list(sys.path)
        self.private_sys.modules = dict(sys.modules)

    def _read(self, name):
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=self.fd)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and not before.st_mode & 0o022,
                    'Candidate source must be a non-writable regular leaf')
            require(before.st_size == self.records[name]['byteLength'], 'Candidate source size changed')
            parts = []
            size = 0
            while True:
                part = os.read(fd, min(65536, MAX_SOURCE_BYTES + 1 - size))
                if not part:
                    break
                parts.append(part)
                size += len(part)
                require(size <= MAX_SOURCE_BYTES, 'Candidate source grew beyond its bound')
            raw = b''.join(parts)
            require(size == before.st_size and file_identity(os.fstat(fd)) == file_identity(before),
                    'Candidate source changed during read')
            require(hashlib.sha256(raw).hexdigest() == self.records[name]['sha256'], 'Candidate source hash changed')
            return raw, file_identity(before)
        finally:
            os.close(fd)

    def verify(self):
        require(self.fd >= 0, 'Candidate source authority is closed')
        # Rewalk every component without following aliases; execution still uses
        # the original pinned directory descriptor. Ancestor mtime is irrelevant.
        anchor = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        try:
            for index, component in enumerate(self.root.parts[1:]):
                child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=anchor)
                os.close(anchor)
                anchor = child
                require(directory_pin(os.fstat(anchor)) == self.ancestry[index], 'Candidate source ancestry changed')
            current = os.fstat(anchor)
        finally:
            os.close(anchor)
        require(stat.S_ISDIR(current.st_mode) and file_identity(current) == self.directory_identity
                and file_identity(os.fstat(self.fd)) == self.directory_identity, 'Candidate source directory changed')
        names = {name for name in os.listdir(self.fd) if name.endswith('.py')}
        require(names == set(self.records), 'Candidate Python closure differs')
        for name in sorted(self.records):
            raw, observed = self._read(name)
            if name in self.observed:
                require(observed == self.observed[name], 'Candidate source inode or metadata changed')
            self.bytes[name] = raw
            self.observed[name] = observed

    def load(self, name):
        require(isinstance(name, str) and name + '.py' in self.records, 'Module is outside the candidate closure')
        with self.lock:
            if name in self.modules:
                return self.modules[name]
            self.verify()
            qualified = '_forensic_candidate_' + name
            module = types.ModuleType(qualified)
            module.__file__ = str(self.root / (name + '.py'))
            module.__package__ = ''
            original_import = builtins.__import__
            def importer(module_name, globals=None, locals=None, fromlist=(), level=0):
                if level == 0 and module_name == 'sys':
                    return self.private_sys
                if level == 0 and module_name + '.py' in self.records:
                    return self.load(module_name)
                return original_import(module_name, globals, locals, fromlist, level)
            module.__dict__['__candidate_import__'] = self.load
            module.__dict__['__builtins__'] = {**builtins.__dict__, '__import__': importer}
            self.modules[name] = module
            self.private_sys.modules[qualified] = module
            try:
                exec(compile(self.bytes[name + '.py'], module.__file__, 'exec'), module.__dict__)
            except BaseException:
                self.modules.pop(name, None)
                self.private_sys.modules.pop(qualified, None)
                raise
            return module

    def close(self):
        if self.fd >= 0:
            fd, self.fd = self.fd, -1
            os.close(fd)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        self.close()
