"""Bounded six-file sidecar identity and exact installer copy, standard library only.

Usage: pack_hash.py DIR | pack_hash.py --copy SRC DEST
Generated __pycache__ is ignored. Missing, additional, symlink or special runtime
entries refuse; this contract cannot silently hash a mixed sidecar revision.
"""
from __future__ import annotations
import hashlib
import os
from pathlib import Path
import stat
import sys

FILES = ('__init__.py', 'bootstrap.py', 'bridge.py', 'conditioning.py', 'observer.py', 'pack_hash.py')
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_PACK_BYTES = 8 * 1024 * 1024

def need(ok, reason):
    if not ok:
        raise ValueError(reason)

def stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns

def snapshot(root):
    root = os.path.realpath(root)
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        before_root = os.fstat(fd)
        def entries():
            names = os.listdir(fd)
            if '__pycache__' in names:
                need(stat.S_ISDIR(os.stat('__pycache__', dir_fd=fd, follow_symlinks=False).st_mode), 'invalid generated cache entry')
                names.remove('__pycache__')
            need(sorted(names) == list(FILES), 'sidecar must contain exactly its six runtime files')
        entries()
        result = {}
        identities = {}
        total = 0
        for name in FILES:
            child = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            try:
                before = os.fstat(child)
                need(stat.S_ISREG(before.st_mode) and 0 < before.st_size <= MAX_FILE_BYTES, 'sidecar file is not bounded regular bytes')
                total += before.st_size
                need(total <= MAX_PACK_BYTES, 'sidecar exceeds pack byte bound')
                chunks = []
                left = before.st_size
                while left:
                    block = os.read(child, min(left, 65536))
                    need(block, 'sidecar file ended early')
                    chunks.append(block)
                    left -= len(block)
                need(stamp(before) == stamp(os.fstat(child)) == stamp(os.stat(name, dir_fd=fd, follow_symlinks=False)), 'sidecar file changed while reading')
                result[name] = b''.join(chunks)
                identities[name] = stamp(before)
            finally:
                os.close(child)
        entries()
        need(all(stamp(os.stat(name, dir_fd=fd, follow_symlinks=False)) == identity for name, identity in identities.items()), 'sidecar snapshot changed before completion')
        after_root = os.stat(root, follow_symlinks=False)
        need((before_root.st_dev, before_root.st_ino) == (after_root.st_dev, after_root.st_ino), 'sidecar directory changed while reading')
        return result
    finally:
        os.close(fd)

def files_sha256(files):
    need(sorted(files) == list(FILES), 'sidecar snapshot file set differs')
    return {name: hashlib.sha256(files[name]).hexdigest() for name in FILES}

def snapshot_sha256(files):
    hashes = files_sha256(files)
    return hashlib.sha256(b''.join(name.encode() + b'\0' + hashes[name].encode('ascii') + b'\n' for name in FILES)).hexdigest()

def pack_sha256(root):
    return snapshot_sha256(snapshot(root))

def copy_pack(src, dest):
    files = snapshot(src)
    expected = snapshot_sha256(files)
    os.mkdir(dest)  # Existing files, folders and symlinks are never replaced.
    fd = os.open(dest, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for name, raw in files.items():
            child = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644, dir_fd=fd)
            try:
                with os.fdopen(child, 'wb', closefd=False) as handle:
                    handle.write(raw)
                    handle.flush()
                    os.fsync(child)
            finally:
                os.close(child)
        os.fsync(fd)
    finally:
        os.close(fd)
    need(pack_sha256(src) == expected == pack_sha256(dest), 'sidecar copy differs or source changed')
    return expected

def main(argv):
    if len(argv) == 2 and argv[1] not in ('-h', '--help'):
        print(pack_sha256(argv[1]))
        return 0
    if len(argv) == 4 and argv[1] == '--copy':
        print(copy_pack(argv[2], argv[3]))
        return 0
    print(__doc__.splitlines()[2], file=sys.stderr)
    return 2

if __name__ == '__main__':
    raise SystemExit(main(sys.argv))
