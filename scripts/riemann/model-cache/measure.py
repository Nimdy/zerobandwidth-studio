#!/usr/bin/env python3
"""P11-T04 instruments: the ungoverned half of the disposable model-cache experiment.

These instruments only READ the original model files and only WRITE inside a registered disposable directory. They
never load anything onto the GPU, and they never point a loader at the live weights. Each subcommand prints one JSON
line. Run each subcommand in a fresh process so that `ru_maxrss` belongs to that one measurement.

  measure.py copy SRC DST           O_DIRECT read of SRC (no page-cache pollution), hashed; O_DIRECT write of DST;
                                    DST re-read with O_DIRECT and hashed; DST chmod 0444. Refuses unless DST is new.
  measure.py residency FILE         fraction of FILE's pages in the page cache (mincore over a read-only mmap)
  measure.py evict FILE             posix_fadvise(DONTNEED) on FILE, then its residency. No root is needed, and only
                                    this file's clean pages are dropped.
  measure.py load FILE MODE CACHE   MODE: stream (parse the safetensors/GGUF header, then read every byte into a reused
                                    16 MiB buffer: bounded memory) | materialize (safetensors.torch.load_file(...,
                                    device="cpu"), which ComfyUI's CPU path calls; run with the ComfyUI venv
                                    interpreter, CUDA hidden). CACHE: cold (evict first; residency is recorded) | warm
                                    (read once first) | asis (the caller prepared the cache; residency is recorded).
  measure.py warm FILE              read FILE once into the page cache, then report its residency. Run this OUTSIDE a
                                    memory-capped scope: a capped scope reclaims the pages it charges, so a "warm"
                                    pass inside one is not warm for a file larger than its cap.
  measure.py xz FILE OUTDIR LEVEL   external control: `xz -T4 -LEVEL` to OUTDIR, then `xz -dc | sha256`, both timed
  measure.py sha FILE               streaming SHA-256 (buffered reads) with time

Cold measurements cannot use drop_caches, which needs root. Eviction is per file through fadvise, and it is checked
with mincore. A pass whose residency stays above 1% is reported as such, not called cold.
"""
import ctypes
import ctypes.util
import hashlib
import json
import mmap
import os
import resource
import struct
import subprocess
import sys
import time

BLOCK = 16 * 1024 * 1024
LIBC = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
LIBC.mincore.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_ubyte)]
LIBC.posix_fadvise.argtypes = [ctypes.c_int, ctypes.c_long, ctypes.c_long, ctypes.c_int]
POSIX_FADV_DONTNEED = 4
PAGE = mmap.PAGESIZE


def out(obj):
    obj["peakRssBytes"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
    print(json.dumps(obj))


LIBC.mmap.restype = ctypes.c_void_p
LIBC.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_long]
LIBC.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
PROT_READ, MAP_SHARED = 1, 1
MAP_FAILED = ctypes.c_void_p(-1).value


def residency(path):
    """Fraction of FILE's pages resident in the page cache: mincore over a read-only libc mmap (touches no page)."""
    size = os.path.getsize(path)
    if size == 0:
        return 1.0
    fd = os.open(path, os.O_RDONLY)
    try:
        addr = LIBC.mmap(None, size, PROT_READ, MAP_SHARED, fd, 0)
        if addr in (None, MAP_FAILED):
            raise OSError(ctypes.get_errno(), "mmap")
        try:
            pages = (size + PAGE - 1) // PAGE
            vec = (ctypes.c_ubyte * pages)()
            if LIBC.mincore(ctypes.c_void_p(addr), size, vec) != 0:
                raise OSError(ctypes.get_errno(), "mincore")
            return sum(v & 1 for v in bytes(vec)) / pages
        finally:
            LIBC.munmap(ctypes.c_void_p(addr), size)
    finally:
        os.close(fd)


def evict(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        rc = LIBC.posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED)
        if rc != 0:
            raise OSError(rc, "posix_fadvise")
    finally:
        os.close(fd)


def aligned_buffer(n):
    return mmap.mmap(-1, n)  # anonymous maps are page-aligned, as O_DIRECT requires


def direct_hash_copy(src, dst=None):
    """Hash src with O_DIRECT reads; if dst is given, also write it with O_DIRECT (tail padded then truncated)."""
    h = hashlib.sha256()
    buf = aligned_buffer(BLOCK)
    fd = os.open(src, os.O_RDONLY | os.O_DIRECT)
    wfd = None
    size = os.fstat(fd).st_size
    total = 0
    try:
        if dst is not None:
            wfd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_DIRECT, 0o600)
        while True:
            n = os.readv(fd, [buf])
            if n == 0:
                break
            h.update(memoryview(buf)[:n])
            total += n
            if wfd is not None:
                padded = (n + 4095) // 4096 * 4096
                if padded != n:
                    buf[n:padded] = b"\0" * (padded - n)
                w = os.writev(wfd, [memoryview(buf)[:padded]])
                if w != padded:
                    raise OSError("short write")
            if n < BLOCK:
                break
        if wfd is not None:
            os.ftruncate(wfd, total)
            os.fsync(wfd)
    finally:
        os.close(fd)
        if wfd is not None:
            os.close(wfd)
        buf.close()
    if total != size:
        raise OSError("short read")
    return h.hexdigest(), total


def parse_header(path):
    with open(path, "rb") as f:
        head = f.read(8)
        if path.endswith(".gguf") or head[:4] == b"GGUF":
            magic, version = struct.unpack("<4sI", head)
            n_tensors, n_kv = struct.unpack("<QQ", f.read(16))
            return {"format": "gguf", "version": version, "tensors": n_tensors, "kv": n_kv}
        (n,) = struct.unpack("<Q", head)
        if n > 100 * 1024 * 1024:
            raise ValueError("safetensors header too large")
        meta = json.loads(f.read(n))
        size = os.fstat(f.fileno()).st_size
        dtypes = {}
        end = 0
        for k, v in meta.items():
            if k == "__metadata__":
                continue
            dtypes[v["dtype"]] = dtypes.get(v["dtype"], 0) + 1
            end = max(end, v["data_offsets"][1])
        if 8 + n + end != size:
            raise ValueError("safetensors offsets do not cover the file")
        return {"format": "safetensors", "headerBytes": n, "tensors": sum(dtypes.values()), "dtypes": dtypes}


def stream_read(path):
    buf = bytearray(BLOCK)
    mv = memoryview(buf)
    total = 0
    with open(path, "rb", buffering=0) as f:
        while True:
            n = f.readinto(mv)
            if not n:
                break
            total += n
    return total


def cmd_load(path, mode, cache):
    if cache == "cold":
        evict(path)
    elif cache == "warm":
        stream_read(path)
    elif cache != "asis":
        raise SystemExit("cache must be cold, warm or asis")
    before = residency(path)
    t0 = time.perf_counter()
    header = parse_header(path)
    t_header = time.perf_counter() - t0
    if mode == "stream":
        n = stream_read(path)
        detail = {"bytes": n}
    elif mode == "materialize":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
        import safetensors.torch  # the ComfyUI venv's loader library
        tensors = safetensors.torch.load_file(path, device="cpu")
        nbytes = sum(t.numel() * t.element_size() for t in tensors.values())
        detail = {"tensorBytes": nbytes, "tensors": len(tensors)}
        del tensors
    else:
        raise SystemExit("mode must be stream or materialize")
    seconds = time.perf_counter() - t0
    out({"cmd": "load", "file": os.path.basename(path), "mode": mode, "cache": cache, "residencyBefore": round(before, 4),
         "coldAchieved": before <= 0.01, "warmAchieved": before >= 0.99, "headerSeconds": t_header, "seconds": seconds,
         "header": header, **detail})


def main(argv):
    cmd = argv[0] if argv else ""
    if cmd == "copy" and len(argv) == 3:
        src, dst = argv[1], argv[2]
        t0 = time.perf_counter()
        src_sha, n = direct_hash_copy(src, dst)
        t_copy = time.perf_counter() - t0
        t1 = time.perf_counter()
        dst_sha, _ = direct_hash_copy(dst)
        t_verify = time.perf_counter() - t1
        if dst_sha != src_sha:
            os.unlink(dst)
            out({"cmd": "copy", "ok": False, "reason": "copy_digest_mismatch"})
            return 4
        os.chmod(dst, 0o444)
        out({"cmd": "copy", "ok": True, "file": os.path.basename(src), "byteLength": n, "sha256": src_sha,
             "copySeconds": t_copy, "verifySeconds": t_verify, "readOnly": True})
        return 0
    if cmd == "residency" and len(argv) == 2:
        out({"cmd": "residency", "file": os.path.basename(argv[1]), "residency": residency(argv[1])})
        return 0
    if cmd == "warm" and len(argv) == 2:
        t0 = time.perf_counter()
        n = stream_read(argv[1])
        out({"cmd": "warm", "file": os.path.basename(argv[1]), "bytes": n, "seconds": time.perf_counter() - t0, "residency": residency(argv[1])})
        return 0
    if cmd == "evict" and len(argv) == 2:
        evict(argv[1])
        out({"cmd": "evict", "file": os.path.basename(argv[1]), "residency": residency(argv[1])})
        return 0
    if cmd == "load" and len(argv) == 4:
        cmd_load(argv[1], argv[2], argv[3])
        return 0
    if cmd == "sha" and len(argv) == 2:
        t0 = time.perf_counter()
        h = hashlib.sha256()
        buf = bytearray(BLOCK)
        mv = memoryview(buf)
        with open(argv[1], "rb", buffering=0) as f:
            while True:
                n = f.readinto(mv)
                if not n:
                    break
                h.update(mv[:n])
        out({"cmd": "sha", "file": os.path.basename(argv[1]), "sha256": h.hexdigest(), "seconds": time.perf_counter() - t0})
        return 0
    if cmd == "xz" and len(argv) == 4:
        src, outdir, level = argv[1], argv[2], argv[3]
        if not level.isdigit():
            raise SystemExit("level")
        dst = os.path.join(outdir, os.path.basename(src) + f".{level}.xz")
        t0 = time.perf_counter()
        with open(dst, "xb") as w:
            subprocess.run(["xz", "-T4", f"-{level}", "-c", src], stdout=w, check=True)
        t_pack = time.perf_counter() - t0
        t1 = time.perf_counter()
        p = subprocess.Popen(["xz", "-dc", "-T4", dst], stdout=subprocess.PIPE)
        h = hashlib.sha256()
        while True:
            chunk = p.stdout.read(BLOCK)
            if not chunk:
                break
            h.update(chunk)
        if p.wait() != 0:
            raise OSError("xz -d failed")
        t_restore = time.perf_counter() - t1
        child = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024
        size = os.path.getsize(dst)
        os.unlink(dst)
        out({"cmd": "xz", "file": os.path.basename(src), "level": int(level), "artifactBytes": size, "packSeconds": t_pack,
             "restoreSeconds": t_restore, "restoredSha256": h.hexdigest(), "childPeakRssBytes": child})
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
