"""Private Python-boundary observation; no sockets, proc reads or native probes.

Import before confinement. A caller supplies its already captured process identity
and the exact operation closure. Records are observations, never denial verdicts.
The same exception is re-raised after capture, including when evidence emission
fails. Tracebacks use code objects: no linecache or source-file reads occur.
"""
import json
import os
import socket
import sys
import time

NO_ADDRESS = object()
OPERATIONS = frozenset(('socket', 'socketpair', 'bind', 'listen', 'connect', 'accept', 'close'))


class ObservationEmissionError(RuntimeError):
    """The operation succeeded but its evidence could not be emitted."""


def _text(value, method):
    try:
        return {'value': method(value), 'formatError': None}
    except BaseException as error:
        return {'value': None, 'formatError': {'module': type(error).__module__, 'type': type(error).__qualname__}}


def _frames(tb):
    rows = []
    while tb is not None:
        rows.append({'file': tb.tb_frame.f_code.co_filename,
                     'function': tb.tb_frame.f_code.co_name, 'line': tb.tb_lineno})
        tb = tb.tb_next
    return rows


def exception_record(error):
    """No replacement exception, errno inference, traceback formatting or I/O."""
    rendered = _text(error, str)
    representation = _text(error, repr)
    result = {'module': type(error).__module__, 'type': type(error).__qualname__,
              'string': rendered['value'], 'repr': representation['value'],
              'stringFormatError': rendered['formatError'], 'reprFormatError': representation['formatError'],
              'errno': getattr(error, 'errno', None), 'strerror': getattr(error, 'strerror', None),
              'objectIdentity': {'value': str(id(error)), 'scope': 'process-local Python object identity; not a durable or kernel identity'},
              'traceback': _frames(error.__traceback__),
              'cause': None, 'context': None, 'suppressContext': bool(error.__suppress_context__)}
    for name, related in [('cause', error.__cause__), ('context', error.__context__)]:
        if related is not None:
            result[name] = {'module': type(related).__module__, 'type': type(related).__qualname__,
                            'string': _text(related, str)['value'], 'objectIdentity': str(id(related))}
    return result


def address_record(address, family):
    """Length is actual filesystem-encoded argument bytes, not a sockaddr size.

    No platform limit is assumed. Non-UNIX and invalid argument types retain
    their representation; the real closure still runs and supplies its error.
    """
    if address is NO_ADDRESS:
        return {'supplied': False, 'type': None, 'repr': None, 'semantics': 'not-applicable',
                'encodedLength': None, 'encodedHex': None, 'encoding': None,
                'encodingError': None, 'terminatingNul': None}
    result = {'supplied': True, 'type': type(address).__qualname__, 'repr': _text(address, repr)['value'],
              'semantics': 'non-unix-address' if family != socket.AF_UNIX else 'invalid-unix-argument-type',
              'encodedLength': None, 'encodedHex': None, 'encoding': None,
              'encodingError': None, 'terminatingNul': None}
    if family != socket.AF_UNIX or not isinstance(address, (str, bytes)):
        return result
    try:
        encoded = os.fsencode(address)
    except BaseException as error:
        result['encodingError'] = exception_record(error)
        return result
    abstract = encoded.startswith(b'\0')
    result.update({'encodedLength': len(encoded), 'encodedHex': encoded.hex(),
                   'encoding': {'source': 'bytes-exact' if isinstance(address, bytes) else 'os.fsencode',
                                'filesystemEncoding': sys.getfilesystemencoding(),
                                'filesystemErrors': sys.getfilesystemencodeerrors()},
                   'semantics': 'abstract-unix' if abstract else 'pathname-unix' if encoded else 'empty-unix-address',
                   'containsNul': b'\0' in encoded,
                   'terminatingNul': {'includedInEncodedLength': False,
                                      'convention': 'No automatically added terminator counted for abstract name; leading NUL is counted.' if abstract else 'Encoded argument excludes a pathname C terminator; usable kernel/API boundary requires separate measurement.',
                                      'platformUsableLimit': None}})
    return result


def _clock():
    return time.time_ns(), time.monotonic_ns()


def _timestamp(clock):
    wall, monotonic = clock()
    if type(wall) is not int or type(monotonic) is not int or wall < 0 or monotonic < 0:
        raise ValueError('clock must return nonnegative integer (unix_ns, monotonic_ns)')
    return {'unixNs': str(wall), 'monotonicNs': str(monotonic)}


def _identity(value):
    # Accept the caller's richer authenticated identity without inventing a
    # host PID from a PID-namespace-local getpid(). Require an explicit local PID.
    frozen = json.loads(json.dumps(value, allow_nan=False))
    if not isinstance(frozen, dict) or type(frozen.get('pid')) is not int or frozen['pid'] < 1:
        raise ValueError('process_identity requires positive namespace-local pid')
    if len(json.dumps(frozen)) > 65536:
        raise ValueError('process identity exceeds observation bound')
    return frozen


def observe_socket_operation(operation, call, *, family, socket_type,
                             process_identity, emit, address=NO_ADDRESS, clock=_clock):
    """Emit observation then return unchanged result or re-raise SAME exception.

    `call` must contain ONE actual operation, not socket+connect+cleanup together.
    Wrap socket construction, connect and close separately to preserve which
    operation raised. A finally-close can itself fail; both records survive.
    `emit` should durably append the record to a caller-owned result collection.
    Native entry/syscall results stay unobserved unless independently traced.
    """
    if operation not in OPERATIONS or not callable(call) or not callable(emit):
        raise ValueError('invalid observation operation/call/emitter')
    if not isinstance(family, int) or not isinstance(socket_type, int):
        raise TypeError('family and socket_type must be integer constants')
    caller = sys._getframe(1)
    source = {'file': caller.f_code.co_filename, 'function': caller.f_code.co_name, 'line': caller.f_lineno}
    del caller
    row = {'schema': 'f5-socket-operation-observation/v1', 'operation': operation,
           'family': int(family), 'socketType': int(socket_type),
           'address': address_record(address, family), 'source': source,
           'processIdentity': _identity(process_identity), 'startedAt': _timestamp(clock),
           'finishedAt': None, 'success': None, 'exception': None, 'resultType': None,
           'nativeObservation': {'entry': 'not-observed', 'syscallResult': None,
                                 'reason': 'Python wrapper observes return or exception only; errno does not establish native entry.'}}
    try:
        result = call()
    except BaseException as error:
        row['success'] = False
        row['exception'] = exception_record(error)
        try:
            row['finishedAt'] = _timestamp(clock)
        except BaseException as clock_error:
            row['clockFailure'] = exception_record(clock_error)
        # Keep captured evidence attached to the SAME exception even if an
        # emitter fails; never replace the original operation exception.
        try:
            setattr(error, '__socket_operation_observation__', row)
        except BaseException:
            pass
        try:
            emit(row)
        except BaseException as emission_error:
            row['emissionFailure'] = exception_record(emission_error)
        raise
    row['success'] = True
    row['resultType'] = {'module': type(result).__module__, 'type': type(result).__qualname__}
    row['finishedAt'] = _timestamp(clock)
    try:
        emit(row)
    except BaseException as emission_error:
        failure = ObservationEmissionError('operation succeeded but observation emission failed')
        failure.observation = row
        failure.operation_result = result
        raise failure from emission_error
    return result
