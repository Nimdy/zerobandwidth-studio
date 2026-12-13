#!/usr/bin/env python3
"""Independent minimal reference for the ZRE container v1.0 (docs/riemann/05-container-format-v1.md).

Written separately from lib/riemann/container/ so the two can cross-check golden vectors (P04-T07) and the
canonicalization fixtures (P01-T07). It is NOT imported by the application. Dependencies: the Python 3 standard
library and the system libzstd (libzstd.so.1) through ctypes; no third-party modules, no network.

Usage (run with `python3 -I -B`):
  zre_reference.py encode --codec raw|zstd --chunk C [--level 3] [--name N] [--version V] [--filename F] SRC DST
  zre_reference.py verify FILE                 -> one JSON line {"ok": bool, "code": ..., "reason": ..., ...}
  zre_reference.py verify-batch FILE...        -> one JSON list, one verify result per file
  zre_reference.py decode FILE OUT             -> decodes after full verification (OUT must not exist)
  zre_reference.py verify-stream FILE [MAXORIG] -> verify through mmap: bounded memory for model-sized containers
  zre_reference.py decode-stream FILE OUT [MAXORIG]
                                               -> decode through mmap to OUT.part, renamed to OUT only after full
                                                  verification (OUT must not exist; the part file is removed on refusal)
  zre_reference.py jcs CASES.json              -> JSON list of {"name", "valid", "canonical_hex" | "reason"}
  zre_reference.py make-golden OUTDIR          -> writes the 05 §9 recipes 1-4 (.zre + .json)
  zre_reference.py profile-verify FILE         -> adaptive-pcm/v1 profile file (docs/riemann/11): one JSON line
  zre_reference.py profile-verify-batch FILE...-> one JSON list, one profile-verify result per file
  zre_reference.py profile-decode FILE OUT     -> restores a profile file after full verification (OUT must not exist)
  zre_reference.py libzstd-version

Exit status: 0 success, 2 usage, 4 refused container, 5 I/O or provider failure.
"""
import ctypes
import ctypes.util
import hashlib
import json
import math
import os
import re
import struct
import sys

MAGIC = b"ZRE\x00\r\n\x1a\n"
CHUNK_MAGIC = b"ZRCK"
TERMINAL_MAGIC = b"ZREEND\x00\n"
D0 = b"ZREv1-chain-start\x00"
D1 = b"ZREv1-chain-step\x00"
DT = b"ZREv1-terminal\x00"
HEADER = 128
CHUNK_HEADER = 96
TERMINAL = 160
MANIFEST_MAX = 1 << 20
CHUNK_TARGET_MAX = 1 << 24
DECODED_CHUNK_MAX = 1 << 24
STORED_PARSER_MAX = 1 << 25
WINDOW_MAX = 1 << 24
COUNT_MAX = 1 << 20
ORIGINAL_MAX = 1 << 40
DEFAULT_QUOTA = 4 << 30


class Refusal(Exception):
    def __init__(self, code, reason):
        super().__init__(f"{code}: {reason}")
        self.code = code
        self.reason = reason


def integrity(reason):
    return Refusal("INTEGRITY_FAILED", reason)


def unsupported(reason):
    return Refusal("FORMAT_UNSUPPORTED", reason)


def limit(reason):
    return Refusal("DECODE_LIMIT", reason)


def H(*parts):
    h = hashlib.sha256()
    for p in parts:
        h.update(p)
    return h.digest()


# ------------------------------------------------------------------------------------------------------------------
# JCS (RFC 8785)

class JcsFail(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def _no_dupes(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise JcsFail("duplicate_key")
        out[k] = v
    return out


def _reject_constant(name):
    raise JcsFail("nonfinite")


def _to_float(text):
    v = float(text)
    if math.isinf(v) or math.isnan(v):
        raise JcsFail("nonfinite")
    return v


def _check_tree(value, depth, max_depth):
    if isinstance(value, dict):
        if depth + 1 > max_depth:
            raise JcsFail("depth")
        for k, v in value.items():
            _check_str(k)
            _check_tree(v, depth + 1, max_depth)
    elif isinstance(value, list):
        if depth + 1 > max_depth:
            raise JcsFail("depth")
        for v in value:
            _check_tree(v, depth + 1, max_depth)
    elif isinstance(value, str):
        _check_str(value)


def _check_str(s):
    for ch in s:
        if 0xD800 <= ord(ch) <= 0xDFFF:
            raise JcsFail("lone_surrogate")


def jcs_parse(data, max_depth=64):
    if data[:3] == b"\xef\xbb\xbf":
        raise JcsFail("bom")
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        raise JcsFail("utf8")
    try:
        value = json.loads(text, object_pairs_hook=_no_dupes, parse_constant=_reject_constant,
                           parse_float=_to_float, parse_int=_to_float)
    except JcsFail:
        raise
    except (ValueError, RecursionError):
        raise JcsFail("syntax")
    _check_tree(value, 0, max_depth)
    return value


def es_number(x):
    """ECMAScript Number::toString for a finite binary64 (RFC 8785 §3.2.2.3)."""
    if math.isnan(x) or math.isinf(x):
        raise JcsFail("nonfinite")
    if x == 0:
        return "0"
    if x < 0:
        return "-" + es_number(-x)
    r = repr(x)  # shortest round-trip digits
    m = re.match(r"^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$", r)
    intpart, frac, exp = m.group(1), m.group(2) or "", int(m.group(3) or 0)
    digits = intpart + frac
    point = len(intpart) + exp
    stripped = digits.lstrip("0")
    point -= len(digits) - len(stripped)
    digits = stripped.rstrip("0")
    k, n = len(digits), point
    if k <= n <= 21:
        return digits + "0" * (n - k)
    if 0 < n <= 21:
        return digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return "0." + "0" * (-n) + digits
    e = n - 1
    sign = "+" if e >= 0 else "-"
    if k == 1:
        return digits + "e" + sign + str(abs(e))
    return digits[0] + "." + digits[1:] + "e" + sign + str(abs(e))


_ESC = {0x22: '\\"', 0x5C: "\\\\", 0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r"}


def jcs_string(s):
    out = ['"']
    for ch in s:
        c = ord(ch)
        if c in _ESC:
            out.append(_ESC[c])
        elif c < 0x20:
            out.append("\\u%04x" % c)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def jcs_serialize(value):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return es_number(float(value))
    if isinstance(value, str):
        return jcs_string(value)
    if isinstance(value, list):
        return "[" + ",".join(jcs_serialize(v) for v in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value.keys(), key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(jcs_string(k) + ":" + jcs_serialize(value[k]) for k in keys) + "}"
    raise JcsFail("unsupported_value")


def jcs_bytes(value):
    return jcs_serialize(value).encode("utf-8")


def jcs_assert_canonical(data, max_depth=64):
    value = jcs_parse(data, max_depth)
    if jcs_bytes(value) != data:
        raise JcsFail("noncanonical")
    return value


# ------------------------------------------------------------------------------------------------------------------
# libzstd through ctypes

class Zstd:
    def __init__(self):
        name = "libzstd.so.1"
        try:
            self.lib = ctypes.CDLL(name)
        except OSError:
            found = ctypes.util.find_library("zstd")
            if not found:
                raise
            self.lib = ctypes.CDLL(found)
        L = self.lib
        L.ZSTD_versionString.restype = ctypes.c_char_p
        L.ZSTD_isError.argtypes = [ctypes.c_size_t]
        L.ZSTD_isError.restype = ctypes.c_uint
        L.ZSTD_getErrorName.argtypes = [ctypes.c_size_t]
        L.ZSTD_getErrorName.restype = ctypes.c_char_p
        L.ZSTD_compressBound.argtypes = [ctypes.c_size_t]
        L.ZSTD_compressBound.restype = ctypes.c_size_t
        L.ZSTD_createCCtx.restype = ctypes.c_void_p
        L.ZSTD_freeCCtx.argtypes = [ctypes.c_void_p]
        L.ZSTD_CCtx_setParameter.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
        L.ZSTD_CCtx_setParameter.restype = ctypes.c_size_t
        L.ZSTD_compress2.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
        L.ZSTD_compress2.restype = ctypes.c_size_t
        L.ZSTD_decompress.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
        L.ZSTD_decompress.restype = ctypes.c_size_t
        L.ZSTD_getFrameContentSize.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
        L.ZSTD_getFrameContentSize.restype = ctypes.c_ulonglong
        L.ZSTD_findFrameCompressedSize.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
        L.ZSTD_findFrameCompressedSize.restype = ctypes.c_size_t

    def version(self):
        return self.lib.ZSTD_versionString().decode("ascii")

    def _check(self, rc):
        if self.lib.ZSTD_isError(rc):
            raise RuntimeError(self.lib.ZSTD_getErrorName(rc).decode("ascii"))
        return rc

    def compress(self, raw, level):
        L = self.lib
        cctx = L.ZSTD_createCCtx()
        try:
            for param, value in ((100, level), (201, 1), (200, 1), (202, 0)):
                self._check(L.ZSTD_CCtx_setParameter(cctx, param, value))
            cap = L.ZSTD_compressBound(len(raw))
            dst = ctypes.create_string_buffer(cap)
            src = ctypes.create_string_buffer(raw, len(raw)) if raw else None
            size = self._check(L.ZSTD_compress2(cctx, dst, cap, src, len(raw)))
            return dst.raw[:size]
        finally:
            L.ZSTD_freeCCtx(cctx)

    def decompress_exact(self, frame, raw_len):
        """Decodes exactly one frame to exactly raw_len bytes, or raises Refusal."""
        L = self.lib
        src = ctypes.create_string_buffer(frame, len(frame))
        fcs = L.ZSTD_getFrameContentSize(src, len(frame))
        if fcs >= (1 << 64) - 2:
            raise integrity("zstd_content_size")
        if fcs != raw_len:
            raise integrity("zstd_content_size")
        consumed = L.ZSTD_findFrameCompressedSize(src, len(frame))
        if L.ZSTD_isError(consumed):
            raise integrity("zstd_truncated")
        if consumed != len(frame):
            raise integrity("zstd_trailing")
        dst = ctypes.create_string_buffer(raw_len)
        rc = L.ZSTD_decompress(dst, raw_len, src, len(frame))
        if L.ZSTD_isError(rc):
            name = L.ZSTD_getErrorName(rc).decode("ascii")
            if "Destination buffer is too small" in name:
                raise limit("zstd_bomb")
            if "checksum" in name.lower():
                raise integrity("zstd_checksum")
            raise integrity("zstd_decode")
        if rc != raw_len:
            raise integrity("zstd_output_length")
        return dst.raw[:raw_len]


def check_frame_header(frame, raw_len):
    """Independent RFC 8878 header/block walk (no decoding)."""
    n = len(frame)
    if n < 4:
        raise integrity("zstd_truncated")
    magic = struct.unpack_from("<I", frame, 0)[0]
    if magic & 0xFFFFFFF0 == 0x184D2A50:
        raise unsupported("zstd_skippable")
    if magic != 0xFD2FB528:
        raise integrity("zstd_magic")
    if n < 5:
        raise integrity("zstd_truncated")
    fhd = frame[4]
    fcs_flag, single = fhd >> 6, (fhd >> 5) & 1
    if fhd & 0x08:
        raise unsupported("zstd_reserved_bit")
    if fhd & 0x10:
        raise unsupported("zstd_unused_bit")
    if fhd & 0x03:
        raise unsupported("zstd_dictionary")
    if not fhd & 0x04:
        raise unsupported("zstd_no_checksum")
    pos = 5
    window = 0
    if not single:
        if pos >= n:
            raise integrity("zstd_truncated")
        wd = frame[pos]
        pos += 1
        base = 1 << (10 + (wd >> 3))
        window = base + (base >> 3) * (wd & 7)
    size = {0: 1 if single else 0, 1: 2, 2: 4, 3: 8}[fcs_flag]
    if size == 0:
        raise unsupported("zstd_no_content_size")
    if pos + size > n:
        raise integrity("zstd_truncated")
    fcs = int.from_bytes(frame[pos:pos + size], "little") + (256 if size == 2 else 0)
    pos += size
    if single:
        window = fcs
    if window > WINDOW_MAX:
        raise limit("zstd_window")
    if fcs != raw_len:
        raise integrity("zstd_content_size")
    block_max = min(window, 128 * 1024)
    literal = 0
    while True:
        if pos + 3 > n:
            raise integrity("zstd_truncated")
        bh = int.from_bytes(frame[pos:pos + 3], "little")
        pos += 3
        last, btype, bsize = bh & 1, (bh >> 1) & 3, bh >> 3
        if btype == 3:
            raise integrity("zstd_reserved_block")
        if bsize > block_max:
            raise integrity("zstd_block_size")
        advance = 1 if btype == 1 else bsize
        if pos + advance > n:
            raise integrity("zstd_truncated")
        pos += advance
        if btype in (0, 1):
            literal += bsize
        if literal > raw_len:
            raise limit("zstd_bomb")
        if last:
            break
    if pos + 4 > n:
        raise integrity("zstd_truncated")
    if pos + 4 != n:
        raise integrity("zstd_trailing")


# ------------------------------------------------------------------------------------------------------------------
# Manifest

ENC_FIELD = re.compile(r"^[A-Za-z0-9._+-]{1,64}$")


def advisory_ok(name):
    if not isinstance(name, str) or name in (".", ".."):
        return False
    try:
        b = name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    if not 1 <= len(b) <= 255:
        return False
    return not any(ord(c) <= 0x1F or ord(c) == 0x7F or c in "/\\" for c in name)


def manifest_bytes(codec, n, sha_hex, name, version, filename=None):
    m = {
        "schema": "zre.manifest.v1",
        "original": {"byte_length": n, "sha256": sha_hex},
        "encoding": {"codec": codec, "dictionary": "none", "preservation_scope": "whole_file", "transform": "none"},
        "encoder": {"name": name, "version": version},
    }
    if filename is not None:
        if not advisory_ok(filename):
            raise ValueError("bad filename_advisory")
        m["filename_advisory"] = filename
    return jcs_bytes(m)


def validate_manifest(data):
    try:
        v = jcs_assert_canonical(data, max_depth=3)
    except JcsFail as e:
        raise integrity("manifest_" + e.reason)

    def obj(x, required, optional=()):
        if not isinstance(x, dict):
            raise integrity("manifest_schema")
        if any(k not in x for k in required) or any(k not in required and k not in optional for k in x):
            raise integrity("manifest_schema")

    obj(v, ("schema", "original", "encoding", "encoder"), ("filename_advisory",))
    if not isinstance(v["schema"], str):
        raise integrity("manifest_schema")
    if v["schema"] != "zre.manifest.v1":
        raise unsupported("manifest_schema_id")
    o = v["original"]
    obj(o, ("byte_length", "sha256"))
    bl = o["byte_length"]
    if not isinstance(bl, float) or bl != int(bl) or bl < 0 or bl > ORIGINAL_MAX:
        raise integrity("manifest_schema")
    if not isinstance(o["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", o["sha256"]):
        raise integrity("manifest_schema")
    e = v["encoding"]
    obj(e, ("codec", "dictionary", "preservation_scope", "transform"))
    if not all(isinstance(e[k], str) for k in e):
        raise integrity("manifest_schema")
    if e["codec"] not in ("raw", "zstd"):
        raise unsupported("manifest_codec")
    if e["dictionary"] != "none":
        raise unsupported("manifest_dictionary")
    if e["preservation_scope"] != "whole_file":
        raise unsupported("manifest_preservation_scope")
    if e["transform"] != "none":
        raise unsupported("manifest_transform")
    enc = v["encoder"]
    obj(enc, ("name", "version"))
    if not all(isinstance(enc[k], str) and ENC_FIELD.match(enc[k]) for k in ("name", "version")):
        raise integrity("manifest_schema")
    if "filename_advisory" in v and not advisory_ok(v["filename_advisory"]):
        raise integrity("manifest_filename_advisory")
    return {"byte_length": int(bl), "sha256": o["sha256"], "codec": e["codec"]}


# ------------------------------------------------------------------------------------------------------------------
# Encoder

def encode(src, codec, chunk, level, name, version, filename=None, zstd=None, trace=None):
    if not 1 <= chunk <= CHUNK_TARGET_MAX:
        raise ValueError("chunk target out of range")
    n = len(src)
    k = 0 if n == 0 else (n + chunk - 1) // chunk
    sha = H(src)
    man = manifest_bytes(codec, n, sha.hex(), name, version, filename)
    header = (MAGIC + struct.pack("<HHIIII", 1, 0, 0, HEADER, len(man), chunk) + b"\x00" * 4
              + struct.pack("<QQ", n, k) + sha + H(man) + b"\x00" * 16)
    assert len(header) == HEADER
    out = [header, man]
    q = H(D0, header, man)
    if trace is not None:
        trace["q0"] = q.hex()
        trace["chain"] = []
        trace["chunks"] = []
    stored_total = 0
    for i in range(k):
        raw = src[i * chunk:(i + 1) * chunk]
        payload, c = raw, 0
        if codec == "zstd":
            frame = zstd.compress(raw, level)
            if len(frame) < len(raw):
                check_frame_header(frame, len(raw))
                payload, c = frame, 1
        ch = (CHUNK_MAGIC + struct.pack("<HBBQQII", CHUNK_HEADER, c, 0, i, i * chunk, len(raw), len(payload))
              + H(raw) + H(payload))
        assert len(ch) == CHUNK_HEADER
        q = H(D1, q, ch, payload)
        out += [ch, payload]
        stored_total += len(payload)
        if trace is not None:
            trace["chain"].append(q.hex())
            trace["chunks"].append({"index": i, "codec": c, "raw_offset": i * chunk, "raw_bytes": len(raw),
                                    "stored_bytes": len(payload), "raw_sha256": H(raw).hex(),
                                    "stored_sha256": H(payload).hex(), "chunk_header_hex": ch.hex(),
                                    "stored_hex": payload.hex()})
    before = HEADER + len(man) + CHUNK_HEADER * k + stored_total
    t128 = (TERMINAL_MAGIC + struct.pack("<IIQQQQ", TERMINAL, 0, k, n, stored_total, before) + sha + q + b"\x00" * 16)
    assert len(t128) == 128
    terminal = t128 + H(DT, t128)
    out.append(terminal)
    data = b"".join(out)
    if trace is not None:
        trace.update({"manifest_text": man.decode("utf-8"), "manifest_bytes": len(man), "manifest_sha256": H(man).hex(),
                      "chunk_count": k, "header_hex": header.hex(), "terminal_hex": terminal.hex(),
                      "terminal_sha256": terminal[128:].hex(), "stored_payload_bytes": stored_total,
                      "bytes_before_terminal": before, "total_bytes": len(data), "file_sha256": H(data).hex()})
    return data


# ------------------------------------------------------------------------------------------------------------------
# Decoder / verifier (whole file in memory: reference fixtures are small)

def verify(data, zstd, max_original=DEFAULT_QUOTA, out=None):
    def take(pos, size):
        if pos + size > len(data):
            raise integrity("truncated")
        return data[pos:pos + size]

    h = take(0, HEADER)
    if h[:8] != MAGIC:
        raise unsupported("magic")
    major, minor, flags, hbytes, m, c = struct.unpack_from("<HHIIII", h, 8)
    if (major, minor) != (1, 0):
        raise unsupported("version")
    if flags:
        raise unsupported("header_flags")
    if hbytes != HEADER:
        raise integrity("header_bytes")
    if any(h[28:32]) or any(h[112:128]):
        raise unsupported("header_reserved")
    n, k = struct.unpack_from("<QQ", h, 32)
    if m == 0:
        raise integrity("manifest_bytes")
    if m > MANIFEST_MAX:
        raise limit("manifest_bytes")
    if c == 0:
        raise integrity("raw_chunk_target")
    if c > CHUNK_TARGET_MAX:
        raise limit("raw_chunk_target")
    if n > ORIGINAL_MAX:
        raise limit("original_bytes")
    if n > min(max_original, ORIGINAL_MAX):
        raise limit("original_bytes_quota")
    if k > COUNT_MAX:
        raise limit("chunk_count")
    if k != (0 if n == 0 else (n + c - 1) // c):
        raise integrity("chunk_count")
    if len(data) > 288 + m + 96 * k + n:
        # Mirrors the format input bound; the strict EOF check below reports ordinary trailing data.
        pass
    sha_header, man_sha = h[48:80], h[80:112]
    man = take(HEADER, m)
    if H(man) != man_sha:
        raise integrity("manifest_sha256")
    info = validate_manifest(man)
    if info["byte_length"] != n:
        raise integrity("manifest_byte_length")
    if info["sha256"] != sha_header.hex():
        raise integrity("manifest_original_sha256")
    q = H(D0, h, man)
    pos = HEADER + m
    whole = hashlib.sha256()
    decoded_total = 0
    stored_total = 0
    for i in range(k):
        ch = take(pos, CHUNK_HEADER)
        pos += CHUNK_HEADER
        if ch[:4] != CHUNK_MAGIC:
            raise integrity("chunk_magic")
        hb, codec, cflags, index, offset, r, s = struct.unpack_from("<HBBQQII", ch, 4)
        if hb != CHUNK_HEADER:
            raise integrity("chunk_header_bytes")
        if codec not in (0, 1):
            raise unsupported("chunk_codec")
        if cflags:
            raise unsupported("chunk_flags")
        if index != i:
            raise integrity("chunk_index")
        if offset != i * c:
            raise integrity("chunk_offset")
        if r > DECODED_CHUNK_MAX:
            raise limit("raw_bytes")
        if s > STORED_PARSER_MAX:
            raise limit("stored_bytes")
        if r == 0:
            raise integrity("zero_length_chunk")
        if r != min(c, n - i * c):
            raise integrity("chunk_raw_bytes")
        raw_sha, stored_sha = ch[32:64], ch[64:96]
        if codec == 0:
            if s != r:
                raise integrity("raw_stored_bytes")
            if raw_sha != stored_sha:
                raise integrity("raw_digest_fields")
        else:
            if info["codec"] != "zstd":
                raise integrity("chunk_codec_manifest")
            if not 0 < s < r:
                raise integrity("zstd_stored_bytes")
        payload = take(pos, s)
        pos += s
        if H(payload) != stored_sha:
            raise integrity("stored_sha256")
        if codec == 0:
            raw = payload
        else:
            check_frame_header(payload, r)
            raw = zstd.decompress_exact(payload, r)
        if H(raw) != raw_sha:
            raise integrity("raw_sha256")
        q = H(D1, q, ch, payload)
        whole.update(raw)
        decoded_total += len(raw)
        stored_total += s
        if out is not None:
            out.append(raw)
    t = take(pos, TERMINAL)
    if t[:8] != TERMINAL_MAGIC:
        raise integrity("terminal_magic")
    tb, tflags, tk, tn, ts, tbefore = struct.unpack_from("<IIQQQQ", t, 8)
    if tb != TERMINAL:
        raise integrity("terminal_bytes")
    if H(DT, t[:128]) != t[128:]:
        raise integrity("terminal_sha256")
    if tflags:
        raise unsupported("terminal_flags")
    if any(t[112:128]):
        raise unsupported("terminal_reserved")
    if tk != k:
        raise integrity("terminal_chunk_count")
    if decoded_total != n:
        raise integrity("decoded_length")
    if tn != n:
        raise integrity("terminal_original_bytes")
    if ts != stored_total:
        raise integrity("terminal_stored_payload_bytes")
    if tbefore != pos or tbefore != HEADER + m + CHUNK_HEADER * k + stored_total:
        raise integrity("terminal_bytes_before_terminal")
    if whole.digest() != sha_header:
        raise integrity("decoded_sha256")
    if t[48:80] != sha_header:
        raise integrity("terminal_original_sha256")
    if t[80:112] != q:
        raise integrity("terminal_chain_sha256")
    if pos + TERMINAL != len(data):
        raise integrity("trailing_data")
    return {"original_bytes": n, "original_sha256": sha_header.hex(), "chunk_count": k, "manifest_bytes": m,
            "chunk_target": c, "codec": info["codec"], "stored_payload_bytes": stored_total,
            "chain_sha256": q.hex(), "terminal_sha256": t[128:].hex(), "q0": H(D0, h, man).hex(),
            "total_bytes": len(data)}


# ------------------------------------------------------------------------------------------------------------------
# Profile adaptive-pcm/v1 (docs/riemann/11-profile-adaptive-pcm-v1.md): an INDEPENDENT decoder written from that
# document. It shares nothing with lib/riemann: the WAV walk, the byte planes, the per-channel delta, the LeGall 5/3
# inverse and the unit affine map over Z/2^k are re-derived here with Python integers (exact; no float anywhere).

PROFILE_ID = "adaptive-pcm/v1"
PROFILE_MAGIC = b"ZRRTv1\r\n"
PROFILE_TRANSFORM = b"research:adaptive.v1/pcm"
PROFILE_PREFIX = PROFILE_MAGIC + struct.pack("<H", len(PROFILE_TRANSFORM)) + PROFILE_TRANSFORM
PROFILE_CEILING = 16 * 1024 * 1024
SELECT_WINDOW = 262144
CANDIDATES = ("zstd", "shuffle", "delta", "lifting", "modular")
WAV_LIMIT = 64 * 1024 * 1024
WAV_MAX_CHUNKS = 1024
WAV_MAX_FMT = 1024
PCM_GUID = bytes([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71])
MOD_BLOCK = 4096
MOD_HEADER = 14


def profile_stream_bound(n):
    return n + 384 + (n + 255) // 256


def s_wrap(x, bits):
    """x modulo 2^bits as a signed integer in [-2^(bits-1), 2^(bits-1))."""
    m = 1 << bits
    x %= m
    return x - m if x >= m >> 1 else x


def wav_fields(data, total):
    """The contract's WAV walk (§5.3). Returns (channels, width, data_offset, data_bytes) or None when not in profile."""
    prefix_mode = total != len(data)
    if total > WAV_LIMIT or len(data) < 12:
        return None
    if data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        return None
    riff_end = 8 + struct.unpack_from("<I", data, 4)[0]
    if riff_end > total:
        return None
    fmt = None
    found = None
    count = 0
    o = 12
    while o < riff_end:
        if count >= WAV_MAX_CHUNKS or o + 8 > riff_end or o + 8 > len(data):
            return None
        cid = data[o:o + 4]
        size = struct.unpack_from("<I", data, o + 4)[0]
        end = o + 8 + size
        if end > riff_end:
            return None
        count += 1
        if cid == b"fmt ":
            if fmt is not None or size < 16 or size > WAV_MAX_FMT or end > len(data):
                return None
            p = o + 8
            tag, ch, rate, brate, align, bits = struct.unpack_from("<HHIIHH", data, p)
            if tag == 0xFFFE:
                if size < 40 or struct.unpack_from("<H", data, p + 16)[0] < 22:
                    return None
                if struct.unpack_from("<H", data, p + 18)[0] != bits or data[p + 24:p + 40] != PCM_GUID:
                    return None
            elif tag != 1:
                return None
            fmt = (ch, rate, brate, align, bits)
        elif cid == b"data":
            if found is not None or fmt is None:
                return None
            found = (o + 8, size)
            if prefix_mode:
                break
        o = end + (size & 1)
    if fmt is None or found is None:
        return None
    ch, rate, brate, align, bits = fmt
    if bits not in (16, 24, 32) or not 1 <= ch <= 8:
        return None
    width = bits // 8
    if align != ch * width or brate != rate * align:
        return None
    return ch, width, found[0], found[1]


def read_words(buf, width, count):
    bits = 8 * width
    return [s_wrap(int.from_bytes(buf[i * width:(i + 1) * width], "little"), bits) for i in range(count)]


def unlift_level(s, d, bits):
    ns, nd = len(s), len(d)
    n = ns + nd
    x = [0] * n
    for i in range(ns):
        if nd == 0:
            x[2 * i] = s[i]
        else:
            dl = d[i - 1] if i > 0 else d[0]
            dr = d[i] if i < nd else d[nd - 1]
            x[2 * i] = s_wrap(s[i] - (dl + dr + 2) // 4, bits)
    for i in range(nd):
        left = x[2 * i]
        right = x[2 * i + 2] if 2 * i + 2 < n else left
        x[2 * i + 1] = s_wrap(d[i] + (left + right) // 2, bits)
    return x


def unlift(coeffs, levels, bits):
    lengths = [len(coeffs)]
    while len(lengths) <= levels and lengths[-1] >= 2:
        lengths.append((lengths[-1] + 1) // 2)
    current = coeffs[:lengths[-1]]
    for l in range(len(lengths) - 1, 0, -1):
        current = unlift_level(current, coeffs[lengths[l]:lengths[l - 1]], bits)
    return current if len(lengths) > 1 else list(coeffs)


def undelta(r, bits):
    out = list(r)
    for i in range(1, len(out)):
        out[i] = s_wrap(out[i] + out[i - 1], bits)
    return out


def mat_inverse_mod(m, bits):
    """Inverse of a square integer matrix modulo 2^bits, or None when det(M) is even (no inverse exists)."""
    c = len(m)
    mod = 1 << bits
    a = [[v % mod for v in row] for row in m]
    inv = [[1 if i == j else 0 for j in range(c)] for i in range(c)]
    for col in range(c):
        p = next((r for r in range(col, c) if a[r][col] & 1), None)
        if p is None:
            return None
        a[col], a[p] = a[p], a[col]
        inv[col], inv[p] = inv[p], inv[col]
        piv = pow(a[col][col], -1, mod)
        a[col] = [(v * piv) % mod for v in a[col]]
        inv[col] = [(v * piv) % mod for v in inv[col]]
        for r in range(c):
            if r != col and a[r][col]:
                f = a[r][col]
                a[r] = [(x - f * y) % mod for x, y in zip(a[r], a[col])]
                inv[r] = [(x - f * y) % mod for x, y in zip(inv[r], inv[col])]
    return inv


def samples_inverse(stream, width, channels, stage):
    """The sample pipeline's inverse (§5.4) for stage delta | lifting | modular, byte planes, partial frame kept."""
    bits = 8 * width
    frame = width * channels
    side = 0
    if stage == "modular":
        if len(stream) < MOD_HEADER:
            raise integrity("modular_truncated")
        version, mw, mc = stream[0], stream[1], stream[2]
        frames = struct.unpack_from("<I", stream, 3)[0]
        if (version != 1 or mw not in (2, 3, 4) or not 1 <= mc <= 8 or struct.unpack_from("<I", stream, 7)[0] != MOD_BLOCK
                or any(stream[11:14])):
            raise integrity("modular_header")
        if mw != width or mc != channels:
            raise integrity("modular_header")
        side = MOD_HEADER + ((frames + MOD_BLOCK - 1) // MOD_BLOCK) * (mc * mc + mc) * mw
        if side + frames * frame > len(stream) or len(stream) - side - frames * frame >= frame:
            raise integrity("sample_stream_length")
    else:
        frames = len(stream) // frame
    region = stream[side:side + frames * frame]
    chans = []
    for k in range(channels):
        base = k * frames * width
        words = bytearray(frames * width)
        for b in range(width):
            words[b::width] = region[base + b * frames:base + (b + 1) * frames]
        chans.append(read_words(words, width, frames))
    if stage == "delta" or stage == "modular":
        chans = [undelta(x, bits) for x in chans]
    elif stage == "lifting":
        chans = [unlift(x, 4, bits) for x in chans]
    if stage == "modular":
        o = MOD_HEADER
        for start in range(0, frames, MOD_BLOCK):
            end = min(frames, start + MOD_BLOCK)
            m = []
            for i in range(channels):
                m.append(read_words(stream[o:o + channels * width], width, channels))
                o += channels * width
            b = read_words(stream[o:o + channels * width], width, channels)
            o += channels * width
            inv = mat_inverse_mod(m, bits)
            if inv is None:
                raise integrity("modular_non_unit")
            for f in range(start, end):
                y = [chans[j][f] - b[j] for j in range(channels)]
                for i in range(channels):
                    chans[i][f] = s_wrap(sum(inv[i][j] * y[j] for j in range(channels)), bits)
    mask = (1 << bits) - 1
    out = bytearray(frames * frame)
    for f in range(frames):
        for k in range(channels):
            at = (f * channels + k) * width
            out[at:at + width] = (chans[k][f] & mask).to_bytes(width, "little")
    return bytes(out) + bytes(stream[side + frames * frame:])


def adapter_inverse(body, stage):
    """Candidates 2-4 (§5.3): u8 mode (0 opaque, 1 adapted) then the WAV body."""
    if len(body) < 1:
        raise integrity("adapter_stream_empty")
    mode, rest = body[0], body[1:]
    if mode == 0:
        return bytes(rest)
    if mode != 1:
        raise integrity("adapter_stream_mode")
    if len(rest) < 12:
        raise integrity("wav_body_truncated")
    data_offset, data_bytes, t_bytes = struct.unpack_from("<III", rest, 0)
    if 12 + data_offset + t_bytes > len(rest):
        raise integrity("wav_body_bounds")
    prefix = rest[12:12 + data_offset]
    transformed = rest[12 + data_offset:12 + data_offset + t_bytes]
    suffix = rest[12 + data_offset + t_bytes:]
    fields = wav_fields(prefix, data_offset + data_bytes + len(suffix))
    if fields is None or fields[2] != data_offset or fields[3] != data_bytes:
        raise integrity("wav_body_header")
    channels, width = fields[0], fields[1]
    data = samples_inverse(transformed, width, channels, stage)
    if len(data) != data_bytes:
        raise integrity("wav_body_samples")
    return bytes(prefix) + data + bytes(suffix)


def unshuffle2(body):
    n = len(body) // 2
    out = bytearray(body)
    out[0:2 * n:2] = body[0:n]
    out[1:2 * n:2] = body[n:2 * n]
    return bytes(out)


def profile_stream_inverse(stream):
    if len(stream) < 6 or stream[0] != 1:
        raise integrity("adaptive_header")
    index = stream[1]
    if index >= len(CANDIDATES):
        raise integrity("adaptive_candidate")
    sampled = struct.unpack_from("<I", stream, 2)[0]
    if sampled > SELECT_WINDOW:
        raise integrity("adaptive_budget")
    body = stream[6:]
    name = CANDIDATES[index]
    if name == "zstd":
        restored = bytes(body)
    elif name == "shuffle":
        restored = unshuffle2(body)
    else:
        restored = adapter_inverse(body, name)
    if sampled != min(len(restored), SELECT_WINDOW):
        raise integrity("adaptive_sampled_bytes")
    return restored, index, sampled


def profile_verify(data, zstd, out=None):
    """Verifies a whole profile file (§3-§6). Returns the facts; appends the restored bytes to `out` when given."""
    n = min(len(data), len(PROFILE_PREFIX))
    for i in range(n):
        if data[i] != PROFILE_PREFIX[i]:
            raise unsupported("profile_magic" if i < len(PROFILE_MAGIC) else "profile_identifier")
    if len(data) < len(PROFILE_PREFIX):
        raise integrity("truncated")
    parts = []
    inner = verify(data[len(PROFILE_PREFIX):], zstd, max_original=profile_stream_bound(PROFILE_CEILING), out=parts)
    if inner["codec"] != "zstd":
        raise integrity("profile_inner_codec")
    stream = b"".join(parts)
    restored, index, sampled = profile_stream_inverse(stream)
    if out is not None:
        out.append(restored)
    return {"profile": PROFILE_ID, "candidate_index": index, "candidate_name": CANDIDATES[index], "sampled_bytes": sampled,
            "stream_bytes": len(stream), "stream_sha256": H(stream).hex(), "restored_bytes": len(restored),
            "restored_sha256": H(restored).hex(), "container_bytes": inner["total_bytes"], "chunk_count": inner["chunk_count"],
            "file_bytes": len(data), "file_sha256": H(data).hex()}


# ------------------------------------------------------------------------------------------------------------------
# Golden fixtures (05 §9 recipes 1-4)

RECIPES = [
    ("empty-raw", "05 §9 recipe 1: empty RAW, C=4 MiB", b"", 4 * 1024 * 1024, "raw"),
    ("three-byte-raw", "05 §9 recipe 2: bytes 00 61 ff RAW, C=4 MiB", bytes([0x00, 0x61, 0xFF]), 4 * 1024 * 1024, "raw"),
    ("boundary-raw", "05 §9 recipe 3: bytes 00 01 02 03 04 RAW, C=4", bytes([0, 1, 2, 3, 4]), 4, "raw"),
    ("zeros-4096-zstd", "05 §9 recipe 4: 4096 zero bytes, Zstd level 3 (system libzstd), C=4 MiB", bytes(4096), 4 * 1024 * 1024, "zstd"),
]


def make_golden(outdir, zstd):
    os.makedirs(outdir, exist_ok=True)
    for name, recipe, src, chunk, codec in RECIPES:
        trace = {}
        data = encode(src, codec, chunk, 3, "fixture", "1", None, zstd, trace)
        result = verify(data, zstd)
        assert result["chain_sha256"] == (trace["chain"][-1] if trace["chain"] else trace["q0"])
        if codec == "zstd":
            assert all(c["codec"] == 1 for c in trace["chunks"]), "recipe 4 must store a strictly shorter frame"
        expected = {
            "schema": "zre-golden-vector/v1",
            "name": name,
            "recipe": recipe,
            "generator": {"program": "scripts/riemann/reference/zre_reference.py",
                          "python": sys.version.split()[0],
                          "zstd": ("libzstd " + zstd.version()) if codec == "zstd" else None,
                          "zstd_level": 3 if codec == "zstd" else None},
            "source_hex": src.hex(),
            "source_bytes": len(src),
            "source_sha256": H(src).hex(),
            "chunk_target": chunk,
            "codec": codec,
            "encoder_name": "fixture",
            "encoder_version": "1",
        }
        expected.update(trace)
        with open(os.path.join(outdir, name + ".zre"), "wb") as f:
            f.write(data)
        with open(os.path.join(outdir, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(expected, f, indent=2, sort_keys=True)
            f.write("\n")
        print(name, len(data), H(src).hex()[:16])


# ------------------------------------------------------------------------------------------------------------------

def jcs_cases(path):
    with open(path, "rb") as f:
        cases = json.loads(f.read().decode("utf-8"))["cases"]
    out = []
    for case in cases:
        data = bytes.fromhex(case["input_hex"]) if "input_hex" in case else case["input"].encode("utf-8")
        try:
            value = jcs_parse(data, case.get("max_depth", 64))
            canonical = jcs_bytes(value)
            out.append({"name": case["name"], "valid": True, "canonical_hex": canonical.hex(),
                        "is_canonical": canonical == data})
        except JcsFail as e:
            out.append({"name": case["name"], "valid": False, "reason": e.reason})
    return out


def main(argv):
    if not argv:
        print(__doc__, file=sys.stderr)
        return 2
    cmd = argv[0]
    try:
        if cmd == "libzstd-version":
            print(Zstd().version())
            return 0
        if cmd == "jcs" and len(argv) == 2:
            print(json.dumps(jcs_cases(argv[1])))
            return 0
        if cmd == "make-golden" and len(argv) == 2:
            make_golden(argv[1], Zstd())
            return 0
        if cmd == "verify" and len(argv) == 2:
            with open(argv[1], "rb") as f:
                data = f.read()
            try:
                result = verify(data, Zstd())
            except Refusal as r:
                print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                return 4
            print(json.dumps({"ok": True, **result}))
            return 0
        if cmd == "verify-batch" and len(argv) >= 2:
            z = Zstd()
            results = []
            for name in argv[1:]:
                with open(name, "rb") as f:
                    data = f.read()
                try:
                    results.append({"file": name, "ok": True, **verify(data, z)})
                except Refusal as r:
                    results.append({"file": name, "ok": False, "code": r.code, "reason": r.reason})
            print(json.dumps(results))
            return 0
        if cmd == "profile-verify-batch" and len(argv) >= 2:
            z = Zstd()
            results = []
            for name in argv[1:]:
                with open(name, "rb") as f:
                    data = f.read()
                try:
                    results.append({"file": name, "ok": True, **profile_verify(data, z)})
                except Refusal as r:
                    results.append({"file": name, "ok": False, "code": r.code, "reason": r.reason})
            print(json.dumps(results))
            return 0
        if cmd == "profile-verify" and len(argv) == 2:
            with open(argv[1], "rb") as f:
                data = f.read()
            try:
                result = profile_verify(data, Zstd())
            except Refusal as r:
                print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                return 4
            print(json.dumps({"ok": True, **result}))
            return 0
        if cmd == "profile-decode" and len(argv) == 3:
            with open(argv[1], "rb") as f:
                data = f.read()
            parts = []
            try:
                result = profile_verify(data, Zstd(), out=parts)
            except Refusal as r:
                print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                return 4
            with open(argv[2], "xb") as f:
                f.write(parts[0])
            print(json.dumps({"ok": True, **result}))
            return 0
        if cmd == "decode" and len(argv) == 3:
            with open(argv[1], "rb") as f:
                data = f.read()
            parts = []
            try:
                verify(data, Zstd(), out=parts)
            except Refusal as r:
                print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                return 4
            with open(argv[2], "xb") as f:
                for p in parts:
                    f.write(p)
            print(json.dumps({"ok": True}))
            return 0
        if cmd == "encode":
            args = argv[1:]
            opts = {"--codec": "raw", "--chunk": str(4 * 1024 * 1024), "--level": "3", "--name": "zre-reference",
                    "--version": "1", "--filename": None}
            positional = []
            i = 0
            while i < len(args):
                if args[i] in opts:
                    opts[args[i]] = args[i + 1]
                    i += 2
                else:
                    positional.append(args[i])
                    i += 1
            if len(positional) != 2 or opts["--codec"] not in ("raw", "zstd"):
                print(__doc__, file=sys.stderr)
                return 2
            with open(positional[0], "rb") as f:
                src = f.read()
            data = encode(src, opts["--codec"], int(opts["--chunk"]), int(opts["--level"]), opts["--name"],
                          opts["--version"], opts["--filename"], Zstd() if opts["--codec"] == "zstd" else None)
            with open(positional[1], "xb") as f:
                f.write(data)
            print(json.dumps({"ok": True, "total_bytes": len(data), "file_sha256": H(data).hex()}))
            return 0
    except (OSError, RuntimeError) as e:
        print(json.dumps({"ok": False, "code": "IO", "reason": type(e).__name__}), file=sys.stderr)
        return 5
    print(__doc__, file=sys.stderr)
    return 2


class _PartWriter:
    """`out` for verify(): writes each verified chunk to a private part file instead of keeping it in memory."""

    def __init__(self, f):
        self.f = f

    def append(self, raw):
        self.f.write(raw)


def _stream(argv):
    """verify-stream / decode-stream (P11-T04, 2026-12-01): the same verify() over an mmap of FILE.

    verify() reads the container only through len() and slices, so an mmap gives it the identical bytes while the
    resident set stays bounded by what the kernel keeps mapped; the whole-file commands above are unchanged.
    """
    import mmap
    cmd = argv[0]
    decode = cmd == "decode-stream"
    want = 3 if decode else 2
    if len(argv) not in (want, want + 1) or (len(argv) == want + 1 and not argv[want].isdigit()):
        print(__doc__, file=sys.stderr)
        return 2
    max_original = int(argv[want]) if len(argv) == want + 1 else DEFAULT_QUOTA
    with open(argv[1], "rb") as f:
        size = os.fstat(f.fileno()).st_size
        data = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) if size else b""
        try:
            if not decode:
                try:
                    result = verify(data, Zstd(), max_original=max_original)
                except Refusal as r:
                    print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                    return 4
                print(json.dumps({"ok": True, **result}))
                return 0
            out_path = argv[2]
            if os.path.lexists(out_path):
                raise FileExistsError(out_path)
            part = out_path + ".part"
            fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            done = False
            try:
                with os.fdopen(fd, "wb") as w:
                    try:
                        result = verify(data, Zstd(), max_original=max_original, out=_PartWriter(w))
                    except Refusal as r:
                        print(json.dumps({"ok": False, "code": r.code, "reason": r.reason}))
                        return 4
                    w.flush()
                    os.fsync(w.fileno())
                os.link(part, out_path)
                done = True
            finally:
                os.unlink(part)
            print(json.dumps({"ok": done, **result}))
            return 0
        finally:
            if size:
                data.close()


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] in ("verify-stream", "decode-stream"):
        try:
            sys.exit(_stream(sys.argv[1:]))
        except (OSError, RuntimeError) as e:
            print(json.dumps({"ok": False, "code": "IO", "reason": type(e).__name__}), file=sys.stderr)
            sys.exit(5)
    sys.exit(main(sys.argv[1:]))
