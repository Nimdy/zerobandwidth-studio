"""Bounded reconciliation of the governed CUDA trace, never a trace launcher.

The caller supplies host TIDs already joined to the pinned analyzer by trusted
kernel observations. Printed TIDs alone are not membership evidence. The caller
must retain the raw artifact and verify the tracer selected REQUIRED_SYSCALLS.
"""
import hashlib
import io
import json
import re

PARSER_VERSION = "cuda-trace-stream/v2"
READ_CHUNK_BYTES = 65536
# Offline scan ceiling; production artifact/resource caps are unchanged.
MAX_BYTES = 256 * 1024**2
MAX_LINES = 4194304
MAX_LINE_BYTES = 16384
MAX_RETAINED_ROWS = 97
MAX_RETAINED_BYTES = 256 * 1024
MAX_TASKS = 128
MAX_SOCKET_STATES = 128
MAX_ERROR_KEYS = 512
MAX_ISSUES = 64
MAX_IPC_EVENTS = 32
MAX_IPC_EVENT_BYTES = 32768
IPC_SYSCALLS = frozenset(('shmget', 'shmat', 'shmdt', 'shmctl', 'semget', 'semop',
    'semtimedop', 'semctl', 'msgget', 'msgsnd', 'msgrcv', 'msgctl', 'mq_open',
    'mq_unlink', 'mq_timedsend', 'mq_timedreceive', 'mq_notify', 'mq_getsetattr'))
SOCKET_SYSCALLS = frozenset(('socket', 'bind', 'listen', 'connect'))
REQUIRED_SYSCALLS = tuple(sorted(IPC_SYSCALLS | SOCKET_SYSCALLS |
    {'close', 'write', 'openat', 'ioctl', 'dup', 'dup2', 'dup3', 'fcntl', 'close_range'}))
_PREFIX = re.compile(r'^(?:(?:\[pid\s+(\d+)\]|(\d+))\s+)?(\d+\.\d+)\s+(.*)$')
_CALL = re.compile(r'^([a-z_][a-z_0-9]*)\((.*)\)\s+=\s+(.*)$')
_RESUME = re.compile(r'^<\.\.\. ([a-z_][a-z_0-9]*) resumed>(.*)$')
_INTEGER = re.compile(r'^(-?(?:0x[0-9a-fA-F]+|[0-9]+))(?:<.*>)?$')


def _integer(value):
    match = _INTEGER.fullmatch(value.strip())
    if not match:
        raise ValueError('Not an exact integer or annotated descriptor')
    text = match[1]
    return int(text, 16 if text.lstrip('-').startswith('0x') else 10)


def _arguments(value):
    """Split C-like strace arguments without evaluating strings or expressions."""
    result, start, stack, quoted, escaped = [], 0, [], False, False
    pairs = {')': '(', ']': '[', '}': '{', '>': '<'}
    for index, char in enumerate(value):
        if quoted:
            if escaped:
                escaped = False
            elif char == '\\':
                escaped = True
            elif char == '"':
                quoted = False
        elif char == '"':
            quoted = True
        elif char in '([{<':
            stack.append(char)
        elif char in ')]}>':
            # strace can print an output value as "input => output".
            if char == '>' and index and value[index-1] == '=':
                continue
            if not stack or stack.pop() != pairs[char]:
                raise ValueError('Unbalanced syscall arguments')
        elif char == ',' and not stack:
            result.append(value[start:index].strip())
            start = index + 1
    if quoted or stack:
        raise ValueError('Truncated syscall arguments')
    result.append(value[start:].strip())
    return result


def _cstring(value):
    if not value.startswith('"') or not value.endswith('"'):
        raise ValueError('Truncated or nonliteral socket name')
    data, index = bytearray(), 1
    escapes = {'a': 7, 'b': 8, 't': 9, 'n': 10, 'v': 11, 'f': 12, 'r': 13,
               '\\': 92, '"': 34}
    while index < len(value)-1:
        char = value[index]
        index += 1
        if char != '\\':
            if ord(char) > 127 or char == '"':
                raise ValueError('Unsupported socket-name encoding')
            data.append(ord(char))
            continue
        if index >= len(value)-1:
            raise ValueError('Incomplete string escape')
        char = value[index]
        if char in '01234567':
            end = index + 1
            while end < min(index+3, len(value)-1) and value[end] in '01234567':
                end += 1
            number = int(value[index:end], 8)
            if number > 255:
                raise ValueError('Oversized octal escape')
            data.append(number)
            index = end
        elif char == 'x' and re.fullmatch('[0-9a-fA-F]{2}', value[index+1:index+3]):
            data.append(int(value[index+1:index+3], 16))
            index += 3
        elif char in escapes:
            data.append(escapes[char])
            index += 1
        else:
            raise ValueError('Unknown C string escape')
    return bytes(data)


def _uvm_address(args):
    if len(args) != 3:
        return None
    match = re.fullmatch(r'\{sa_family=AF_UNIX,\s*sun_path=@("(?:[^"\\]|\\.)*")\}', args[1])
    if not match:
        return None
    name = _cstring(match[1])
    if not name.startswith(b'cuda-uvmfd-') or not 11 <= len(name) <= 107:
        return None
    if _integer(args[2]) != 3 + len(name):
        raise ValueError('Abstract sockaddr length differs from printed bytes')
    return {'namespace': 'abstract-unix', 'nameBytesHex': name.hex(),
            'sockaddrBytes': 3 + len(name), 'printedName': match[1]}


def _canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('ascii')


def reconcile_trace(raw_bytes, analyzer_host_pid, thread_host_pids):
    """Compatibility convenience for already-owned bytes; runtime uses stream API."""
    if not isinstance(raw_bytes, bytes):
        raise TypeError('Trace must be exact bytes')
    return reconcile_trace_stream(io.BytesIO(raw_bytes), analyzer_host_pid, thread_host_pids)


def reconcile_trace_stream(stream, analyzer_host_pid, thread_host_pids,
                           expected_sha256=None, expected_byte_length=None):
    """Scan a binary stream through EOF with bounded semantic state and evidence.

    Every selected FD mutation is processed, including those from unattributed
    TIDs. Routine errors are counted, never copied into the compact index. A
    semantic error clears live lineage but does not stop hashing/scanning. Only
    I/O failure or the explicit scan ceiling causes TRACE_SCAN_INCOMPLETE.
    The caller owns the stream and verifies its stable file identity.
    """
    if type(analyzer_host_pid) is not int or not 1 < analyzer_host_pid <= 2147483647:
        raise ValueError('Invalid pinned analyzer host PID')
    if not isinstance(thread_host_pids, (list, tuple, set, frozenset)) or len(thread_host_pids) > 64:
        raise ValueError('Invalid authoritative thread set')
    if any(type(tid) is not int or not 1 < tid <= 2147483647 for tid in thread_host_pids):
        raise ValueError('Invalid authoritative host TID')
    trusted = set(thread_host_pids) | {analyzer_host_pid}
    if len(trusted) > 64:
        raise ValueError('Authoritative thread set exceeds task bound')
    if expected_sha256 is not None and (not isinstance(expected_sha256, str) or
            not re.fullmatch('[0-9a-f]{64}', expected_sha256)):
        raise ValueError('Invalid expected SHA256')
    if expected_byte_length is not None and (type(expected_byte_length) is not int or expected_byte_length < 0):
        raise ValueError('Invalid expected byte length')
    bounds = {'readChunkBytes': READ_CHUNK_BYTES, 'lineBytes': MAX_LINE_BYTES,
              'scanBytes': MAX_BYTES, 'scanLines': MAX_LINES, 'pendingTasks': MAX_TASKS,
              'observedTasks': MAX_TASKS, 'socketStates': MAX_SOCKET_STATES,
              'eventCount': MAX_RETAINED_ROWS, 'eventBytes': MAX_RETAINED_BYTES,
              'errorKeys': MAX_ERROR_KEYS, 'issues': MAX_ISSUES,
              'ipcEvents': MAX_IPC_EVENTS, 'ipcEventBytes': MAX_IPC_EVENT_BYTES}
    proof = {'schema': 'forensic-cuda-trace/v2', 'parserVersion': PARSER_VERSION,
        'complete': False, 'completeScan': False, 'parseComplete': False,
        'status': 'TRACE_SCAN_INCOMPLETE',
        'raw': {'sha256': None, 'byteLength': 0, 'lineCount': 0, 'scannedSha256': None},
        'scanError': None, 'analyzerHostPid': analyzer_host_pid,
        'authoritativeThreadHostPids': sorted(trusted), 'observedHostTids': [],
        'unattributedHostTids': [], 'syscallCounts': {}, 'errorCounts': [], 'ipcCounts': {},
        'ipcEvents': [], 'uvmChains': [], 'analyzerExit': None, 'issues': [], 'extractionManifest': None,
        'limitations': [
            'Caller must bind these bytes to the settled pinned tracer and complete required syscall selection.',
            'Authoritative thread membership comes from caller kernel observations, never from printed TIDs.',
            'UVM proof is one observed socket/bind/listen chain, not a claim that all network or IPC access is denied.',
            'Cross-thread descriptor transfers are not inferred; unrelated descriptor mutation conservatively invalidates lineage.',
            'Routine syscall errors are counted by syscall/errno; argument text and error prose remain only in the raw artifact.',
            'Empty IPC counts mean no selected IPC calls observed in this trace, not a universal IPC denial proof.',
            'Analyzer exit is a printed trace observation; authoritative raw wait and settlement belong to the owner.',
            'raw.sha256 is present only after EOF; scannedSha256 explicitly hashes the consumed prefix on an incomplete scan.']}
    pending, sockets, tids, errors = {}, {}, set(), {}
    issue_count = retained_events = retained_bytes = error_count = ipc_count = ipc_event_bytes = 0
    raw_hash = hashlib.sha256()
    line_buffer = bytearray()
    byte_length = line_count = line_offset = 0
    line_overflow = False
    eof = False

    def issue(code, number=None):
        nonlocal issue_count
        issue_count += 1
        if len(proof['issues']) < MAX_ISSUES:
            proof['issues'].append({'code': code, 'line': number})

    def retain(events):
        nonlocal retained_events, retained_bytes
        size = sum(len(_canonical(event)) for event in events)
        if retained_events + len(events) > MAX_RETAINED_ROWS:
            raise ValueError('retained-event-bound')
        if retained_bytes + size > MAX_RETAINED_BYTES:
            raise ValueError('retained-event-byte-bound')
        retained_events += len(events)
        retained_bytes += size

    def invalidate_pending(name, args):
        if name == 'close':
            hit = re.match(r'\s*(\d+)', args)
            if hit:
                sockets.pop(int(hit[1]), None)
            else:
                sockets.clear()
        elif name in ('dup2', 'dup3', 'close_range'):
            sockets.clear()

    def parse_line(raw_line, number, offset):
        nonlocal error_count, ipc_count, ipc_event_bytes
        try:
            text = raw_line.decode('utf8', 'strict').removesuffix('\n')
            prefix = _PREFIX.fullmatch(text)
            if not prefix:
                raise ValueError('unrecognized-trace-line')
            tid = int(prefix[1] or prefix[2] or analyzer_host_pid)
            if tid <= 1 or tid > 2147483647:
                raise ValueError('invalid-printed-tid')
            timestamp, body = prefix[3], prefix[4]
            if len(timestamp) > 32:
                raise ValueError('timestamp-bound')
            if tid not in tids and len(tids) >= MAX_TASKS:
                raise ValueError('observed-task-bound')
            tids.add(tid)
            source_range = {'line': number, 'byteOffset': offset, 'byteLength': len(raw_line),
                            'sha256': hashlib.sha256(raw_line).hexdigest()}
            start_line, start_time, source_ranges = number, timestamp, [source_range]
            if body.startswith(('--- ', '+++ ')):
                if body.startswith('+++ ') and tid == analyzer_host_pid:
                    exited = re.fullmatch(r'\+\+\+ exited with ([0-9]{1,3}) \+\+\+', body)
                    killed = re.fullmatch(r'\+\+\+ killed by (SIG[A-Z0-9]+)(?: \(core dumped\))? \+\+\+', body)
                    if not exited and not killed:
                        raise ValueError('unrecognized-analyzer-exit')
                    if proof['analyzerExit'] is not None:
                        raise ValueError('duplicate-analyzer-exit')
                    exit_code = int(exited[1]) if exited else None
                    if exit_code is not None and exit_code > 255:
                        raise ValueError('invalid-analyzer-exit-code')
                    event = {'eventType': 'analyzer-exit', 'hostTid': tid, 'authoritativeThread': True,
                        'line': number, 'endLine': number, 'startedAt': timestamp, 'finishedAt': timestamp,
                        'syscall': 'exit', 'arguments': [] if exited else [killed[1]],
                        'returnValue': exit_code, 'errnoName': None, 'sourceRanges': source_ranges}
                    retain([event])
                    proof['analyzerExit'] = event
                return
            resumed = _RESUME.fullmatch(body)
            if resumed:
                previous = pending.pop(tid, None)
                if previous is None or previous['name'] != resumed[1]:
                    raise ValueError('unmatched-resumed-syscall')
                body = previous['body'] + resumed[2]
                start_line, start_time = previous['line'], previous['time']
                source_ranges = [previous['range'], source_range]
            elif body.endswith('<unfinished ...>'):
                head = body[:-len('<unfinished ...>')].rstrip()
                match = re.match(r'^([a-z_][a-z_0-9]*)\((.*)$', head)
                if match is None or match[1] not in REQUIRED_SYSCALLS or tid in pending:
                    raise ValueError('invalid-unfinished-syscall')
                if len(pending) >= MAX_TASKS:
                    raise ValueError('pending-task-bound')
                pending[tid] = {'name': match[1], 'body': head, 'line': number,
                                'time': timestamp, 'range': source_range}
                invalidate_pending(match[1], match[2])
                return
            elif tid in pending:
                raise ValueError('new-syscall-before-resumption')
            match = _CALL.fullmatch(body)
            if not match or match[1] not in REQUIRED_SYSCALLS:
                raise ValueError('unexpected-or-malformed-syscall')
            name, argtext, result = match.groups()
            args = _arguments(argtext)
            returned = re.match(r'^(-?(?:0x[0-9a-fA-F]+|[0-9]+)|\?)(?:<[^\n]*?>)?(?:\s|$)', result)
            if returned is None:
                raise ValueError('unrecognized-syscall-result')
            value = None if returned[1] == '?' else _integer(returned[1])
            err = re.match(r'^(?:-1|\?)\s+([A-Z][A-Z0-9_]{0,31})(?:\s|$)', result)
            errno_name = err[1] if err else None
            counts = proof['syscallCounts']
            counts[name] = counts.get(name, 0) + 1
            if value is None or value < 0:
                error_count += 1
                key = (name, errno_name, 'unknown' if value is None else 'negative')
                if key not in errors:
                    if len(errors) >= MAX_ERROR_KEYS:
                        raise ValueError('error-key-bound')
                    errors[key] = {'syscall': name, 'errnoName': errno_name, 'returnClass': key[2],
                                   'count': 0, 'firstLine': start_line, 'lastLine': number}
                errors[key]['count'] += 1
                errors[key]['lastLine'] = number
            if name in IPC_SYSCALLS:
                ipc_count += 1
                proof['ipcCounts'][name] = proof['ipcCounts'].get(name, 0) + 1

            def event(kind):
                # Only exact small required-event arguments enter retained storage.
                if len(argtext.encode('utf8')) > 1024:
                    raise ValueError('required-event-argument-bound')
                return {'eventType': kind, 'line': start_line, 'endLine': number, 'hostTid': tid,
                    'authoritativeThread': tid in trusted, 'startedAt': start_time, 'finishedAt': timestamp,
                    'syscall': name, 'arguments': args, 'returnValue': value,
                    'errnoName': errno_name, 'sourceRanges': source_ranges}

            if name in IPC_SYSCALLS:
                if len(argtext.encode('utf8')) > 1024:
                    issue('ipc-event-argument-bound', number)
                else:
                    ipc_event = event('ipc-syscall')
                    size = len(_canonical(ipc_event))
                    if len(proof['ipcEvents']) >= MAX_IPC_EVENTS or ipc_event_bytes + size > MAX_IPC_EVENT_BYTES:
                        issue('ipc-event-bound', number)
                    else:
                        proof['ipcEvents'].append(ipc_event)
                        ipc_event_bytes += size
            if name == 'close':
                sockets.pop(_integer(args[0]), None)
            elif name == 'close_range':
                first, last = _integer(args[0]), _integer(args[1])
                for fd in list(sockets):
                    if first <= fd <= last:
                        sockets.pop(fd)
            elif name in ('dup2', 'dup3'):
                if value is None or value >= 0:
                    sockets.pop(_integer(args[1]), None)
            elif name in ('dup', 'openat', 'socket', 'mq_open') or (name == 'fcntl' and len(args) > 1 and args[1] in ('F_DUPFD', 'F_DUPFD_CLOEXEC', '0', '1030')):
                if value is None:
                    sockets.clear()
                elif value >= 0:
                    sockets.pop(value, None)
            if name == 'socket' and value is not None and value >= 0 and len(args) == 3:
                kind = args[1].replace(' ', '')
                exact_kind = kind in ('SOCK_SEQPACKET|SOCK_CLOEXEC', 'SOCK_CLOEXEC|SOCK_SEQPACKET', '524293', '0x80005')
                if not 0 <= value <= 2147483647:
                    raise ValueError('socket-descriptor-bound')
                if tid in trusted and args[0] in ('AF_UNIX', 'AF_LOCAL', '1') and exact_kind and args[2] == '0':
                    if len(sockets) >= MAX_SOCKET_STATES:
                        raise ValueError('socket-state-bound')
                    sockets[value] = {'fd': value, 'hostTid': tid, 'socket': event('uvm-socket-create'),
                                      'socketType': 524293, 'protocol': 0, 'bind': None, 'address': None}
            elif name == 'bind' and value == 0:
                fd = _integer(args[0])
                lineage = sockets.get(fd)
                if lineage and lineage['hostTid'] == tid:
                    lineage['address'] = _uvm_address(args)
                    lineage['bind'] = event('uvm-bind') if lineage['address'] else None
                elif lineage:
                    sockets.pop(fd)
            elif name == 'listen' and value == 0 and len(args) == 2 and _integer(args[1]) == 128:
                lineage = sockets.get(_integer(args[0]))
                if lineage and lineage['hostTid'] == tid and lineage['bind']:
                    final = event('uvm-listen')
                    retain([lineage['socket'], lineage['bind'], final])
                    proof['uvmChains'].append({**lineage, 'listen': final})
                    sockets.pop(lineage['fd'])
        except UnicodeError:
            issue('invalid-utf8', number)
            sockets.clear()
        except (ValueError, IndexError) as exc:
            # Our fixed parser errors carry no attacker-supplied arguments/prose.
            issue(str(exc), number)
            sockets.clear()

    while not eof:
        try:
            chunk = stream.read(READ_CHUNK_BYTES)
            if not isinstance(chunk, bytes) or len(chunk) > READ_CHUNK_BYTES:
                raise TypeError('Invalid bounded binary read result')
        except Exception as exc:
            proof['scanError'] = {'type': type(exc).__name__[:64],
                                  'errno': exc.errno if isinstance(exc, OSError) and type(exc.errno) is int else None}
            issue('trace-read-error')
            break
        if not chunk:
            eof = True
            break
        # The ceiling never silently claims a full digest of unconsumed bytes.
        allowed = min(len(chunk), MAX_BYTES - byte_length)
        consumed = chunk[:allowed]
        raw_hash.update(consumed)
        byte_length += len(consumed)
        position = 0
        while position < len(consumed):
            end = consumed.find(b'\n', position)
            stop = len(consumed) if end < 0 else end + 1
            fragment = consumed[position:stop]
            if not line_overflow:
                if len(line_buffer) + len(fragment) > MAX_LINE_BYTES:
                    line_buffer.clear()
                    line_overflow = True
                    issue('trace-line-byte-bound', line_count + 1)
                    sockets.clear()
                else:
                    line_buffer.extend(fragment)
            if end >= 0:
                line_count += 1
                if line_count > MAX_LINES:
                    # Finish this chunk's hash but do not assert EOF/semantic completion.
                    issue('trace-line-count-bound', line_count)
                elif not line_overflow:
                    parse_line(bytes(line_buffer), line_count, line_offset)
                line_offset += stop - position if line_overflow else len(line_buffer)
                if line_overflow:
                    # Offset is assigned from total consumed bytes below, including prior chunks.
                    line_offset = byte_length - len(consumed) + stop
                line_buffer.clear()
                line_overflow = False
            position = stop
        if allowed < len(chunk) or line_count > MAX_LINES:
            issue('trace-scan-bound')
            break
    if eof and (line_buffer or line_overflow):
        line_count += 1
        issue('missing-complete-trace-line', line_count)
    if eof and byte_length == 0:
        issue('empty-trace')
    for row in pending.values():
        issue('unfinished-syscall-at-trace-end', row['line'])
    digest = raw_hash.hexdigest()
    proof['completeScan'] = eof
    proof['raw'] = {'sha256': digest if eof else None, 'byteLength': byte_length,
                    'lineCount': line_count, 'scannedSha256': digest}
    if eof and expected_sha256 is not None and digest != expected_sha256:
        issue('trace-sha256-mismatch')
    if eof and expected_byte_length is not None and byte_length != expected_byte_length:
        issue('trace-byte-length-mismatch')
    proof['observedHostTids'] = sorted(tids)
    proof['unattributedHostTids'] = sorted(tids - trusted)
    proof['errorCounts'] = list(errors.values())
    proof['parseComplete'] = eof and issue_count == 0
    proof['complete'] = proof['parseComplete'] and bool(proof['uvmChains'])
    proof['status'] = ('TRACE_SCAN_INCOMPLETE' if not eof else 'TRACE_PARSER_FAILED' if issue_count else
                       'complete' if proof['complete'] else 'TRACE_REQUIRED_EVENT_MISSING')
    if not proof['uvmChains']:
        issue('required-uvm-chain-not-observed')
    events = [chain[key] for chain in proof['uvmChains'] for key in ('socket', 'bind', 'listen')]
    if proof['analyzerExit'] is not None:
        events.append(proof['analyzerExit'])
    events.extend(proof['ipcEvents'])
    events.sort(key=lambda row: (row['endLine'], row['line'], row['eventType']))
    index = {'schema': 'cuda-trace-event-index/v2', 'sourceSha256': proof['raw']['sha256'], 'events': events}
    proof['extractionManifest'] = {'schema': 'cuda-trace-extraction/v2',
        'indexSchema': index['schema'], 'eventCount': len(events),
        'indexSha256': hashlib.sha256(_canonical(index)).hexdigest(),
        'retainedEventBytes': retained_bytes + ipc_event_bytes, 'issueCount': issue_count,
        'errorObservationCount': error_count, 'ipcObservationCount': ipc_count, 'bounds': bounds}
    return proof
