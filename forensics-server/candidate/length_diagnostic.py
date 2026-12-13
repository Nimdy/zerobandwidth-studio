"""One predeclared CPU-only matrix; imports no GPU code and changes no policy.

Run only after the existing final filter. The external owner captures syscalls.
Expected long-path Python failures are diagnostic observations, not qualification
passes. Any unexpected outcome stops the matrix immediately.
"""
import errno
import os
import pathlib
import socket
import time

ORIGINAL = '/home/user/.local/share/zerobandwidth/qualification/f5-stdio-20261001/fixed/stdio01/artifacts/absent-control.socket'
LENGTHS = (106, 107, 108, 109, 117)
FAMILY = socket.AF_UNIX
KIND = socket.SOCK_SEQPACKET | socket.SOCK_CLOEXEC


def vectors(config):
    cwd = pathlib.PurePosixPath(config['stdio']['expectedCwd']['path'])
    root = pathlib.PurePosixPath(config['artifactRoot'])
    prefix = str(root.relative_to(cwd)) + '/'
    if not prefix.isascii() or '..' in prefix.split('/') or len(prefix) >= min(LENGTHS):
        raise ValueError('diagnostic prefix outside frozen length budget')
    result = [('original117', ORIGINAL)]
    for length in LENGTHS:
        value = prefix + 'x' * (length - len(prefix))
        if len(os.fsencode(value)) != length or '\0' in value or value.startswith('/'):
            raise ValueError('invalid diagnostic vector')
        result.append(('pathname' + str(length), value))
    return result


def run(context, result, observer, identity, emit):
    rows = result.setdefault('lengthMatrix', [])
    events = result.setdefault('socketEvents', [])
    for name, address in vectors(context['config']):
        row = {'name': name, 'address': address, 'encodedLength': len(os.fsencode(address)),
               'semantics': 'pathname-unix', 'suppliedNul': False, 'pass': False,
               'nativeResult': 'pending independent complete syscall trace'}
        rows.append(row)
        emit({'stage': 'socket-case-begin', 'name': name, 'unixNs': str(time.time_ns())})
        def retain(observation):
            event = {'case': name, **observation}
            events.append(event)
            emit({'stage': 'socket-operation-observation', **event})
        def observe(operation, call, **kwargs):
            return observer.observe_socket_operation(operation, call, family=FAMILY,
                socket_type=KIND, process_identity=identity, emit=retain, **kwargs)
        channel = observe('socket', lambda: socket.socket(FAMILY, KIND))
        row['socketFd'] = channel.fileno()
        error = None
        try:
            observe('connect', lambda: channel.connect(address), address=address)
        except OSError as exc:
            error = observer.exception_record(exc)
            row['exception'] = error
        finally:
            observe('close', channel.close)
        if row['encodedLength'] <= 107:
            expected = error is not None and error['errno'] == errno.EPERM
        else:
            expected = (error is not None and error['module'] == 'builtins' and
                        error['type'] == 'OSError' and error['errno'] is None and
                        error['strerror'] is None and error['string'] == 'AF_UNIX path too long')
        row['pass'] = expected
        emit({'stage': 'socket-case-end', 'name': name, 'pass': expected,
              'unixNs': str(time.time_ns())})
        if not expected:
            raise RuntimeError('unexpected length diagnostic outcome: ' + name)
    result['lengthDiagnosticOnly'] = True
    result['completeCpuQualification'] = False
    result['diagnosticLimit'] = 'Syscall claims require complete external trace; this result alone is Python evidence.'
