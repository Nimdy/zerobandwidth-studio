"""The content hash of a node-pack directory, and the one copy routine that
agrees with it.

ONE implementation, two callers. The pack hashes its own directory at import,
so the running ComfyUI can say which pack code is LOADED (it rides in every
node's description and every manifest). The Spark installer
(`scripts/spark/studio-ensure.sh`) hashes the synced source and the installed
copy with this same file, so INSTALLED and LOADED are compared in one currency.
Two hand-written hashers would disagree about a stray `__pycache__` one day and
the installer would restart ComfyUI for nothing, forever.

Standard library only: the installer runs it with the Spark's system python3,
outside ComfyUI's venv.

    python3 pack_hash.py DIR                 print DIR's hash
    python3 pack_hash.py --copy SRC DEST     copy exactly the hashed files of SRC
                                             into DEST (which must not exist) and
                                             print DEST's hash
"""

from __future__ import annotations

import hashlib
import os
import shutil
import stat
import sys

EXCLUDED_DIR_NAMES = frozenset({"__pycache__"})


def _excluded(name: str) -> bool:
    return name.startswith(".") or name in EXCLUDED_DIR_NAMES


def pack_files(root: str) -> list[str]:
    """Every file that makes the pack, as sorted POSIX paths relative to root.

    Dot entries, `__pycache__` and compiled `.pyc` files are not the pack: the
    interpreter writes them into an installed copy at import. A symlink inside
    the pack is refused, because what it points at is not in the hash.
    """
    root = os.path.realpath(root)
    out: list[str] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not _excluded(d))
        for d in dirnames:
            if os.path.islink(os.path.join(dirpath, d)):
                raise ValueError(f"a node pack may not contain a symlink: {os.path.join(dirpath, d)}")
        for name in sorted(filenames):
            if _excluded(name) or name.endswith((".pyc", ".pyo")):
                continue
            full = os.path.join(dirpath, name)
            if os.path.islink(full):
                raise ValueError(f"a node pack may not contain a symlink: {full}")
            mode = os.lstat(full).st_mode
            if not stat.S_ISREG(mode):
                raise ValueError(f"a node pack may contain only regular files: {full}")
            out.append(os.path.relpath(full, root).replace(os.sep, "/"))
    return sorted(out)


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pack_sha256(root: str) -> str:
    """sha256 over `relpath NUL sha256(file) LF` for every pack file, in order."""
    root = os.path.realpath(root)
    files = pack_files(root)
    if not files:
        raise ValueError(f"{root} holds no pack files")
    h = hashlib.sha256()
    for rel in files:
        h.update(rel.encode("utf-8") + b"\0" + file_sha256(os.path.join(root, rel)).encode("ascii") + b"\n")
    return h.hexdigest()


def copy_pack(src: str, dest: str) -> str:
    """Copy exactly the files `pack_sha256` counts; return the copy's hash."""
    if os.path.lexists(dest):
        raise FileExistsError(f"{dest} already exists")
    src = os.path.realpath(src)
    os.makedirs(dest)
    for rel in pack_files(src):
        target = os.path.join(dest, *rel.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copy2(os.path.join(src, *rel.split("/")), target)
    return pack_sha256(dest)


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[1] not in ("-h", "--help"):
        print(pack_sha256(argv[1]))
        return 0
    if len(argv) == 4 and argv[1] == "--copy":
        print(copy_pack(argv[2], argv[3]))
        return 0
    print("usage: pack_hash.py DIR | pack_hash.py --copy SRC DEST", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
