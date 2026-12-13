"""One fail-fast host-local CPU instrument, in the child itself.

The kernel lock lives through runpy and SIGKILL. Parent death kills this process;
no detached child or reclamation loop may inherit an abandoned CPU inference.
"""
import argparse
import ctypes
import fcntl
import os
import pathlib
import runpy
import signal
import stat
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--parent-pid", required=True, type=int)
    parser.add_argument("--lock", required=True)
    parser.add_argument("script")
    parser.add_argument("args", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if sys.platform != "linux" or args.parent_pid < 2 or os.getppid() != args.parent_pid:
        raise RuntimeError("CPU owner platform or parent is unavailable")
    # Set death protection before lock acquisition, then close the classic
    # parent-exits-before-prctl race by rereading the actual parent immediately.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != args.parent_pid:
        raise RuntimeError("CPU owner parent-death protection is unavailable")
    lock_path = pathlib.Path(args.lock)
    if not lock_path.is_absolute():
        raise RuntimeError("CPU lock must have an absolute stable path")
    fd = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
            raise RuntimeError("CPU lock is not an owned regular file")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Another Prism CPU observation is active") from None
        # The lock path is never unlinked by this owner. A replaced lock must
        # refuse rather than permit simultaneous work behind a new inode.
        visible = os.stat(lock_path, follow_symlinks=False)
        if (visible.st_dev, visible.st_ino) != (info.st_dev, info.st_ino):
            raise RuntimeError("CPU lock identity changed")
        script = pathlib.Path(args.script)
        if not script.is_absolute():
            raise RuntimeError("CPU instrument script must be absolute")
        sys.argv = [str(script), *args.args]
        sys.path.insert(0, str(script.parent))
        runpy.run_path(str(script), run_name="__main__")
    finally:
        os.close(fd)


if __name__ == "__main__":
    main()
