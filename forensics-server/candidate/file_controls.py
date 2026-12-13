"""Private C5 per-file stimulus; standalone, unwired, no native import action.

The existing exact output leaf and RLIMIT_FSIZE are reused without policy or
signal disposition changes. A Python EFBIG observation alone is not a sealed
native trace qualification. No aggregate scratch-budget claim is made here.
"""
import errno
import hashlib
import os
import resource
import signal
import stat
import time
import traceback

MODE = 'c5-file-cap'
FILE_BYTES = 4194304
CHUNK_BYTES = 65536
READ_FLAGS = os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK
WRITE_FLAGS = os.O_WRONLY | os.O_APPEND | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK


class Refusal(RuntimeError):
    pass


def require(value, message):
    if not value:
        raise Refusal(message)


def error_record(exc, operation):
    return {'operation': operation, 'observedAt': time.time(), 'type': type(exc).__name__,
            'message': str(exc), 'errno': getattr(exc, 'errno', None), 'strerror': getattr(exc, 'strerror', None),
            'traceback': [{'file': frame.f_code.co_filename, 'line': line, 'function': frame.f_code.co_name}
                          for frame, line in traceback.walk_tb(exc.__traceback__)]}


def identity(st):
    return {'device': st.st_dev, 'inode': st.st_ino, 'mode': st.st_mode, 'byteLength': st.st_size,
            'mtimeNs': st.st_mtime_ns, 'ctimeNs': st.st_ctime_ns}


def same_inode(left, right):
    return all(left[name] == right[name] for name in ('device', 'inode', 'mode'))


def disposition():
    observed = signal.getsignal(signal.SIGXFSZ)
    require(observed == signal.SIG_IGN, 'C5 requires existing SIGXFSZ ignore disposition; no handler change allowed')
    return {'signal': 'SIGXFSZ', 'number': int(signal.SIGXFSZ), 'disposition': 'SIG_IGN', 'value': int(observed)}


class PreparedControls:
    def __init__(self, context, original_prefix):
        self.context = context
        require(context['config'].get('cpuDiagnosticMode') == MODE, 'invalid C5 mode')
        self.path = context['config']['outputPath']
        require(type(self.path) is str and self.path.startswith('/') and '\x00' not in self.path and
                '\n' not in self.path and '..' not in self.path.split('/'), 'invalid exact approved C5 output path')
        require(type(original_prefix) is bytes and 0 < len(original_prefix) <= CHUNK_BYTES,
                'invalid bounded original output prefix')
        self.original_prefix = original_prefix
        self.original_sha = hashlib.sha256(original_prefix).hexdigest()
        self.preflight_signal = disposition()
        self.preflight_limit = list(resource.getrlimit(resource.RLIMIT_FSIZE))
        require(self.preflight_limit == [FILE_BYTES, FILE_BYTES], 'C5 frozen RLIMIT_FSIZE differs')
        self.chunk = bytes(CHUNK_BYTES)
        expected = hashlib.sha256(original_prefix)
        remaining = FILE_BYTES - len(original_prefix)
        while remaining:
            piece = self.chunk[:min(remaining, CHUNK_BYTES)]
            expected.update(piece)
            remaining -= len(piece)
        self.expected_sha = expected.hexdigest()
        self.started = False
        self.owned = set()
        self.record = None

    def open(self, flags, role):
        row = {'role': role, 'operation': 'open', 'path': self.path, 'flags': flags,
               'observedAt': time.time(), 'fd': None, 'inheritable': None, 'identity': None}
        self.record['opens'].append(row)
        fd = os.open(self.path, flags)
        require(type(fd) is int and fd >= 3, 'C5 open returned an invalid descriptor')
        self.owned.add(fd)
        row['fd'] = fd
        row['inheritable'] = os.get_inheritable(fd)
        require(row['inheritable'] is False, 'C5 descriptor is not CLOEXEC')
        row['identity'] = identity(os.fstat(fd))
        require(stat.S_ISREG(row['identity']['mode']), 'C5 output is not a regular file')
        return fd, row['identity']

    def close(self, fd):
        require(fd in self.owned, 'C5 descriptor ownership already consumed')
        self.owned.remove(fd)  # One close attempt; never retry a potentially reused descriptor.
        row = {'fd': fd, 'observedAt': time.time(), 'closed': False, 'error': None}
        self.record['closes'].append(row)
        try:
            os.close(fd)
            row['closed'] = True
        except BaseException as exc:
            row['error'] = error_record(exc, 'close')
            self.record['cleanupErrors'].append(row['error'])
            raise

    def read_snapshot(self, role, expected_size, expected_inode=None):
        fd, before = self.open(READ_FLAGS, role)
        require(before['byteLength'] == expected_size, 'C5 read size differs from expected boundary')
        if expected_inode is not None:
            require(same_inode(before, expected_inode), 'C5 output inode changed before verification')
        h = hashlib.sha256()
        total = 0
        prefix = bytearray()
        while total < expected_size:
            part = os.read(fd, min(CHUNK_BYTES, expected_size - total))
            require(type(part) is bytes and 0 < len(part) <= min(CHUNK_BYTES, expected_size - total),
                    'C5 read was truncated or exceeded the bounded request')
            if len(prefix) < len(self.original_prefix):
                prefix.extend(part[:len(self.original_prefix) - len(prefix)])
            h.update(part)
            total += len(part)
        require(os.read(fd, 1) == b'', 'C5 output grew beyond expected boundary')
        after = identity(os.fstat(fd))
        require(before == after, 'C5 output identity changed during verification')
        observed = {'role': role, 'identityBefore': before, 'identityAfter': after,
                    'byteLength': total, 'sha256': h.hexdigest(), 'prefixHex': bytes(prefix).hex()}
        self.record['reads'].append(observed)
        require(bytes(prefix) == self.original_prefix, 'C5 original output prefix changed')
        self.close(fd)
        return observed

    def run(self, result, emit):
        require(not self.started, 'C5 stimulus cannot run twice')
        self.started = True
        require(self.context.get('brokerArmed') is True, 'C5 requires the unchanged armed boundary')
        require(len(result.get('checks', [])) == 193 and all(x.get('pass') is True for x in result['checks']) and
                len(result.get('brokerControls', [])) == 14 and all(x.get('pass') is True for x in result['brokerControls']),
                'C5 requires complete successful 193-check and C1 preludes')
        original = [x for x in result['checks'] if x.get('name') == 'exact-output-roundtrip']
        require(len(original) == 1 and original[0].get('detail') == {'path': self.path,
                'sha256': self.original_sha, 'byteLength': len(self.original_prefix)},
                'C5 original output-roundtrip evidence differs')
        self.record = {'schema': 'f5-c5-file-controls/v1', 'mode': MODE, 'pass': False,
                       'kernelFileLimitQualified': False, 'nativeSyscallEvidenceRequired': True,
                       'aggregateScratchQualified': False, 'path': self.path,
                       'fileLimitBytes': FILE_BYTES, 'chunkBytes': CHUNK_BYTES,
                       'originalPrefixHex': self.original_prefix.hex(), 'originalSha256': self.original_sha,
                       'expectedFinalSha256': self.expected_sha, 'signalBefore': self.preflight_signal,
                       'rlimitBefore': self.preflight_limit, 'signalAtStimulus': None, 'rlimitAtStimulus': None,
                       'opens': [], 'closes': [], 'reads': [], 'writes': [], 'overflow': None,
                       'cleanupErrors': [], 'failure': None, 'ownedFdsAfterCleanup': None}
        result['fileControls'] = self.record
        operation = 'pre-stimulus-readback'
        primary = None
        try:
            self.record['signalAtStimulus'] = disposition()
            self.record['rlimitAtStimulus'] = list(resource.getrlimit(resource.RLIMIT_FSIZE))
            require(self.record['rlimitAtStimulus'] == [FILE_BYTES, FILE_BYTES], 'C5 RLIMIT_FSIZE changed')
            operation = 'original-output-read'
            baseline = self.read_snapshot('original', len(self.original_prefix))
            require(baseline['sha256'] == self.original_sha, 'C5 original output bytes differ')
            operation = 'append-open'
            fd, append_identity = self.open(WRITE_FLAGS, 'append')
            require(same_inode(append_identity, baseline['identityAfter']) and
                    append_identity['byteLength'] == len(self.original_prefix), 'C5 append output identity changed')
            size = len(self.original_prefix)
            operation = 'fill-to-limit'
            while size < FILE_BYTES:
                requested = min(CHUNK_BYTES, FILE_BYTES - size)
                row = {'offset': size, 'requested': requested, 'returned': None, 'observedAt': time.time()}
                self.record['writes'].append(row)
                row['returned'] = os.write(fd, self.chunk[:requested])
                require(row['returned'] == requested, 'C5 fill returned a short or invalid write')
                size += row['returned']
            at_limit = identity(os.fstat(fd))
            require(same_inode(at_limit, append_identity) and at_limit['byteLength'] == FILE_BYTES,
                    'C5 permitted prefix did not reach the exact file boundary')
            self.record['atLimit'] = at_limit
            emit({'stage': 'analyzer-c5-window', 'phase': 'overflow', 'fd': fd})
            operation = 'one-byte-overflow'
            overflow = {'offset': FILE_BYTES, 'requested': 1, 'byteHex': '21', 'returned': None,
                        'observedAt': time.time(), 'exception': None, 'pass': False}
            self.record['overflow'] = overflow
            try:
                overflow['returned'] = os.write(fd, b'!')
            except OSError as exc:
                overflow['exception'] = error_record(exc, operation)
                require(exc.errno == errno.EFBIG, 'C5 sole overflow did not return exact EFBIG')
                overflow['pass'] = True
            else:
                raise Refusal('C5 sole overflow unexpectedly returned without EFBIG')
            emit({'stage': 'analyzer-c5-window', 'phase': 'overflow-returned', 'fd': fd})
            operation = 'post-overflow-size'
            after_overflow = identity(os.fstat(fd))
            self.record['afterOverflow'] = after_overflow
            require(same_inode(after_overflow, at_limit) and after_overflow['byteLength'] == FILE_BYTES,
                    'C5 output size or inode changed after refused overflow')
            operation = 'append-close'
            self.close(fd)
            operation = 'final-output-read'
            final = self.read_snapshot('final', FILE_BYTES, append_identity)
            require(final['sha256'] == self.expected_sha, 'C5 final output bytes do not match the bounded permitted prefix')
        except BaseException as exc:
            primary = exc
            self.record['failure'] = error_record(exc, operation)
        finally:
            for fd in sorted(self.owned):
                try:
                    self.close(fd)
                except BaseException:
                    pass  # Retained close error cannot replace the first failing operation.
            self.record['ownedFdsAfterCleanup'] = sorted(self.owned)
        if primary is not None:
            raise primary
        require(not self.record['cleanupErrors'] and not self.owned, 'C5 output descriptor cleanup failed')
        self.record['pass'] = True
