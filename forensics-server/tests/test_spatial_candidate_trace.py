"""Trace text only: no ptrace, socket, process, namespace, Torch or GPU work."""
import hashlib
import io
import tracemalloc
import json
import pathlib
import sys
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_candidate_trace as trace

NAME = r'cuda-uvmfd--1-3\0'
NAME_BYTES = b'cuda-uvmfd--1-3\0'
LENGTH = 3 + len(NAME_BYTES)


def line(call, tid=500, stamp='1790900000.123456'):
    return f'{tid} {stamp} {call}\n'


def calls(fd=15):
    return [f'socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0) = {fd} <0.000001>',
            f'bind({fd}, {{sa_family=AF_UNIX, sun_path=@"{NAME}"}}, {LENGTH}) = 0 <0.000002>',
            f'listen({fd}, 128) = 0 <0.000001>']


def raw(c=None, tids=None):
    c = calls() if c is None else c
    return ''.join(line(row, (tids or [500]*len(c))[i]) for i, row in enumerate(c)).encode()


class Tests(unittest.TestCase):
    def parse(self, value=None, trusted=(), module=trace):
        return module.reconcile_trace(raw() if value is None else value, 500, trusted)

    def test_stream_scans_large_error_prefix_through_late_uvm_and_eof(self):
        noise = line('openat(AT_FDCWD, "/missing", O_RDONLY) = -1 ENOENT (arbitrary repeated error text)').encode()
        data = noise * 40000 + raw() + line('+++ exited with 0 +++').encode()
        class BoundedReader(io.BytesIO):
            def read(self, size=-1):
                self_test.assertGreater(size, 0)
                self_test.assertLessEqual(size, 65536)
                return super().read(size)
        self_test = self
        result = trace.reconcile_trace_stream(BoundedReader(data), 500, [],
            expected_sha256=hashlib.sha256(data).hexdigest(), expected_byte_length=len(data))
        self.assertGreater(len(data), 4 * 1024**2)
        self.assertTrue(result['completeScan'])
        self.assertTrue(result['complete'])
        self.assertEqual(result['raw']['lineCount'], 40004)
        self.assertEqual(result['uvmChains'][0]['socket']['line'], 40001)
        self.assertEqual(result['errorCounts'][0]['count'], 40000)
        self.assertLess(len(json.dumps(result)), 16384)
        self.assertNotIn('arbitrary repeated error text', json.dumps(result))
        self.assertEqual(result, trace.reconcile_trace_stream(io.BytesIO(data), 500, []))

    def test_stream_read_failure_is_incomplete_not_parser_failure(self):
        class BrokenReader:
            def __init__(self): self.calls = 0
            def read(self, size):
                self.calls += 1
                if self.calls == 1: return raw()
                raise OSError(5, 'arbitrary path must not be retained')
        result = trace.reconcile_trace_stream(BrokenReader(), 500, [])
        self.assertEqual(result['status'], 'TRACE_SCAN_INCOMPLETE')
        self.assertFalse(result['completeScan'])
        self.assertIsNone(result['raw']['sha256'])
        self.assertEqual(result['raw']['scannedSha256'], hashlib.sha256(raw()).hexdigest())
        self.assertEqual(result['scanError'], {'type': 'OSError', 'errno': 5})
        self.assertNotIn('arbitrary path', json.dumps(result))

    def test_complete_exact_uvm_chain_and_raw_identity(self):
        data = raw()
        result = self.parse(data)
        self.assertTrue(result['complete'])
        self.assertTrue(result['parseComplete'])
        self.assertEqual(result['raw'], {'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data), 'lineCount': 3, 'scannedSha256': hashlib.sha256(data).hexdigest()})
        chain, = result['uvmChains']
        self.assertEqual((chain['fd'], chain['hostTid'], chain['socketType'], chain['protocol']), (15, 500, 524293, 0))
        self.assertEqual(chain['address']['nameBytesHex'], NAME_BYTES.hex())
        self.assertEqual(chain['address']['sockaddrBytes'], LENGTH)
        self.assertEqual([chain[k]['line'] for k in ('socket', 'bind', 'listen')], [1, 2, 3])
        self.assertEqual(chain['socket']['sourceRanges'], [{'line': 1, 'byteOffset': 0, 'byteLength': len(data.splitlines(keepends=True)[0]), 'sha256': hashlib.sha256(data.splitlines(keepends=True)[0]).hexdigest()}])
        self.assertLess(len(json.dumps(result)), 4*1024**2)

    def test_numeric_flags_fd_annotations_and_saved_historical_name_shape(self):
        value = raw([calls()[0].replace('SOCK_SEQPACKET|SOCK_CLOEXEC', '524293').replace('= 15', '= 15<UNIX:[123]>'),
                     calls()[1].replace('bind(15,', 'bind(15<UNIX:[123]>,').replace(NAME, r'cuda-uvmfd--1-2021605\0').replace(str(LENGTH)+')', '25)'),
                     calls()[2].replace('listen(15,', 'listen(15<UNIX:[123]>,')])
        self.assertTrue(self.parse(value)['complete'])

    def test_thread_identity_is_external_and_cross_thread_chain_not_inferred(self):
        self.assertTrue(self.parse(raw(tids=[501]*3), [501])['complete'])
        bad = self.parse(raw(tids=[501]*3))
        self.assertFalse(bad['complete'])
        self.assertEqual(bad['unattributedHostTids'], [501])
        self.assertFalse(self.parse(raw(tids=[500, 501, 501]), [501])['complete'])
        self.assertFalse(self.parse(raw(tids=[500, 500, 501]), [501])['complete'])

    def test_exact_socket_bind_listen_values_and_success_required(self):
        changes = [(0, 'SOCK_SEQPACKET', 'SOCK_STREAM'), (0, 'SOCK_CLOEXEC', 'SOCK_NONBLOCK'),
                   (0, 'AF_UNIX', 'AF_INET'), (0, ', 0)', ', 1)'), (0, '= 15', '= -1 EPERM (denied)'),
                   (1, '@"', '"'), (1, 'cuda-uvmfd-', 'other-uvmfd-'),
                   (1, '= 0', '= -1 EACCES (denied)'), (2, ', 128)', ', 127)'),
                   (2, '= 0', '= -1 EPERM (denied)')]
        for index, old, new in changes:
            with self.subTest(change=(index, old, new)):
                value = calls(); value[index] = value[index].replace(old, new)
                self.assertFalse(self.parse(raw(value))['complete'])
        value = calls(); value[1] = value[1].replace(str(LENGTH)+')', str(LENGTH-1)+')')
        self.assertFalse(self.parse(raw(value))['parseComplete'])

    def test_close_reuse_dup_and_range_mutations_invalidate_lineage(self):
        mutations = ['close(15) = 0', 'close(15) = -1 EINTR (Interrupted system call)',
                     'openat(AT_FDCWD, "/fixture", O_RDONLY) = 15',
                     'socket(AF_UNIX, SOCK_STREAM, 0) = 15', 'dup(10) = 15',
                     'dup2(10, 15) = 15', 'dup3(10, 15, O_CLOEXEC) = 15',
                     'fcntl(10, F_DUPFD_CLOEXEC, 15) = 15', 'close_range(3, 4294967295, 0) = 0']
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                c = calls(); c.insert(2, mutation)
                self.assertFalse(self.parse(raw(c))['complete'])
        c = calls(); c.insert(2, 'dup2(10, 15) = -1 EPERM (denied)')
        self.assertTrue(self.parse(raw(c))['complete'])
        c = calls() + ['close(15) = 0']
        self.assertTrue(self.parse(raw(c))['complete'])

    def test_interleaved_close_from_unknown_tid_also_invalidates(self):
        c = calls(); c.insert(2, 'close(15) = 0')
        result = self.parse(raw(c, [500, 500, 999, 500]))
        self.assertFalse(result['complete'])
        self.assertEqual(result['unattributedHostTids'], [999])

    def test_unfinished_resumed_pairing_and_inflight_close(self):
        value = (line('socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0 <unfinished ...>') +
                 line('openat(AT_FDCWD, "/missing", O_RDONLY) = -1 ENOENT (No such file)', 501) +
                 line('<... socket resumed>) = 15 <0.000003>') +
                 line(calls()[1]) + line(calls()[2])).encode()
        result = self.parse(value)
        self.assertTrue(result['complete'])
        self.assertEqual(result['uvmChains'][0]['socket']['endLine'], 3)
        self.assertEqual(len(result['uvmChains'][0]['socket']['sourceRanges']), 2)
        value = (line(calls()[0]) + line(calls()[1]) + line('close(15 <unfinished ...>', 501) +
                 line(calls()[2]) + line('<... close resumed>) = 0', 501)).encode()
        self.assertFalse(self.parse(value)['complete'])
        for tail in ('<... bind resumed>) = 0', 'close(15 <unfinished ...>'):
            self.assertFalse(self.parse(raw()+line(tail).encode())['parseComplete'])

    def test_prefixes_signals_and_c_string_literal_decoding(self):
        c = calls()
        value = ''.join('1790900000.123456 '+row+'\n' for row in c).encode()
        self.assertTrue(self.parse(value)['complete'])
        value = raw().replace(b'500 ', b'[pid 500] ')
        self.assertTrue(self.parse(value)['complete'])
        value += line('+++ exited with 0 +++').encode()
        self.assertTrue(self.parse(value)['complete'])
        self.assertEqual(trace._cstring(r'"a\000\x62\t\\\""'), b'a\0b\t\\"')
        for bad in ('"truncated"...', r'"a\z"', r'"a\777"'):
            with self.assertRaises(ValueError):trace._cstring(bad)

    def test_errors_and_ipc_observations_count_without_retaining_prose(self):
        extra = ['mq_open("/host", O_RDONLY) = -1 ENOENT (No such file or directory)',
                 'shmget(123, 4096, IPC_CREAT|IPC_EXCL|0600) = 12',
                 'connect(8, {sa_family=AF_UNIX, sun_path="/missing"}, 11) = -1 EPERM (Operation not permitted)',
                 'write(1, "a, b) = c\\n", 10) = 10',
                 'ioctl(9, _IOC(_IOC_READ|_IOC_WRITE, 0x46, 0x29, 0x20), 0xffff12340000) = -1 EINVAL (Invalid argument)',
                 'ioctl(9, _IOC(_IOC_READ|_IOC_WRITE, 0x46, 0x29, 0x20), 0xffff12340000) = 0']
        result = self.parse(raw(extra+calls()))
        self.assertTrue(result['complete'])
        self.assertEqual([r['syscall'] for r in result['errorCounts']], ['mq_open', 'connect', 'ioctl'])
        self.assertEqual(result['syscallCounts']['ioctl'], 2)
        self.assertEqual(result['errorCounts'][-1]['errnoName'], 'EINVAL')
        self.assertEqual(result['ipcCounts'], {'mq_open': 1, 'shmget': 1})
        self.assertEqual(result['errorCounts'][0]['errnoName'], 'ENOENT')
        self.assertNotIn('No such file or directory', json.dumps(result))
        self.assertNotIn('rawLines', json.dumps(result))

    def test_incomplete_malformed_and_bounds_never_qualify(self):
        for value in (b'', raw()[:-1], b'\xff\n', raw()+b'garbage\n', raw()+line('socket(broken = 4').encode(),
                      b'x'*(trace.MAX_LINE_BYTES+1), raw()+line('untraced_syscall(1) = 0').encode()):
            with self.subTest(size=len(value)):
                self.assertFalse(self.parse(value)['complete'])
        with patch.object(trace, 'MAX_RETAINED_ROWS', 1):
            self.assertFalse(self.parse()['complete'])
        with patch.object(trace, 'MAX_RETAINED_BYTES', 1):
            self.assertFalse(self.parse()['complete'])
        with patch.object(trace, 'MAX_LINES', 1):
            self.assertFalse(self.parse()['complete'])
        with patch.object(trace, 'MAX_LINE_BYTES', 1):
            self.assertFalse(self.parse()['complete'])

    def test_source_ranges_remain_exact_across_chunk_boundaries_and_resumption(self):
        data = (line('socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0 <unfinished ...>') +
                line('close(99) = 0', 501) + line('<... socket resumed>) = 15') +
                line(calls()[1]) + line(calls()[2]) + line('+++ exited with 0 +++')).encode()
        for size in (1, 7, 101, 65536):
            class FragmentReader(io.BytesIO):
                def read(self, bound): return super().read(min(size, bound))
            result = trace.reconcile_trace_stream(FragmentReader(data), 500, [])
            self.assertTrue(result['complete'])
            events = [result['uvmChains'][0][k] for k in ('socket', 'bind', 'listen')] + [result['analyzerExit']]
            for event in events:
                for source in event['sourceRanges']:
                    selected = data[source['byteOffset']:source['byteOffset'] + source['byteLength']]
                    self.assertEqual(selected, data.splitlines(keepends=True)[source['line'] - 1])
                    self.assertEqual(hashlib.sha256(selected).hexdigest(), source['sha256'])
            self.assertEqual(result['analyzerExit']['returnValue'], 0)
            index = {'schema': 'cuda-trace-event-index/v2', 'sourceSha256': result['raw']['sha256'], 'events': events}
            self.assertEqual(hashlib.sha256(trace._canonical(index)).hexdigest(), result['extractionManifest']['indexSha256'])

    def test_late_errors_and_lineage_mutations_cannot_hide_after_large_prefix(self):
        noise = line('ioctl(3, 1, 0) = -1 EINVAL (ignored prose)').encode() * 22000
        value = raw(calls()[:2]) + noise + line('close(15) = 0', 900).encode() + raw(calls()[2:])
        result = self.parse(value)
        self.assertTrue(result['completeScan'])
        self.assertTrue(result['parseComplete'])
        self.assertEqual(result['status'], 'TRACE_REQUIRED_EVENT_MISSING')
        malformed = self.parse(noise + raw() + b'late malformed line\n')
        self.assertEqual(malformed['status'], 'TRACE_PARSER_FAILED')
        self.assertTrue(malformed['completeScan'])
        self.assertEqual(malformed['raw']['sha256'], hashlib.sha256(noise + raw() + b'late malformed line\n').hexdigest())

    def test_scan_ceilings_and_bad_reads_are_explicit_prefixes(self):
        data = raw()
        with patch.object(trace, 'MAX_BYTES', 17):
            result = self.parse(data)
        self.assertEqual(result['status'], 'TRACE_SCAN_INCOMPLETE')
        self.assertEqual(result['raw']['byteLength'], 17)
        self.assertEqual(result['raw']['scannedSha256'], hashlib.sha256(data[:17]).hexdigest())
        self.assertIsNone(result['raw']['sha256'])
        with patch.object(trace, 'MAX_BYTES', len(data)):
            self.assertTrue(self.parse(data)['completeScan'])
        with patch.object(trace, 'MAX_LINES', 1):
            self.assertEqual(self.parse(data)['status'], 'TRACE_SCAN_INCOMPLETE')
        for bad in ('text', None, b'x' * 65537):
            class InvalidReader:
                def read(self, size): return bad
            self.assertEqual(trace.reconcile_trace_stream(InvalidReader(), 500, [])['status'], 'TRACE_SCAN_INCOMPLETE')

    def test_semantic_and_index_saturation_continue_full_scan(self):
        data = raw() + line('+++ exited with 0 +++').encode()
        with patch.object(trace, 'MAX_RETAINED_ROWS', 1):
            result = self.parse(data)
        self.assertEqual(result['status'], 'TRACE_PARSER_FAILED')
        self.assertTrue(result['completeScan'])
        self.assertEqual(result['raw']['lineCount'], 4)
        self.assertEqual(result['raw']['sha256'], hashlib.sha256(data).hexdigest())
        oversized = b'x' * (trace.MAX_LINE_BYTES + 65536) + b'\n' + raw()
        result = self.parse(oversized)
        self.assertEqual(result['status'], 'TRACE_PARSER_FAILED')
        self.assertTrue(result['completeScan'])
        event = result['uvmChains'][0]['socket']
        self.assertEqual(event['sourceRanges'][0]['byteOffset'], trace.MAX_LINE_BYTES + 65537)
        self.assertEqual(event['line'], 2)
        many = b''.join(line('close(999) = 0', tid).encode() for tid in range(600, 730)) + raw()
        result = self.parse(many)
        self.assertTrue(result['completeScan'])
        self.assertEqual(result['status'], 'TRACE_PARSER_FAILED')
        self.assertLessEqual(len(result['observedHostTids']), 128)

    def test_ipc_index_is_bounded_separately_and_preserves_ordered_coordinates(self):
        data = raw(['shmget(123, 4096, IPC_CREAT|IPC_EXCL|0600) = 12'] + calls())
        result = self.parse(data)
        event, = result['ipcEvents']
        self.assertEqual(event['eventType'], 'ipc-syscall')
        self.assertEqual(event['arguments'], ['123', '4096', 'IPC_CREAT|IPC_EXCL|0600'])
        self.assertEqual(event['returnValue'], 12)
        self.assertEqual(event['line'], 1)
        self.assertTrue(result['complete'])
        data = raw(['mq_open("/host", O_RDONLY) = -1 ENOENT (unretained text)'] * 34 + calls())
        result = self.parse(data)
        self.assertTrue(result['completeScan'])
        self.assertEqual(result['status'], 'TRACE_PARSER_FAILED')
        self.assertEqual(len(result['ipcEvents']), 32)
        self.assertEqual(result['ipcCounts'], {'mq_open': 34})
        self.assertEqual(len(result['uvmChains']), 1)
        self.assertEqual(result['extractionManifest']['eventCount'], 35)
        self.assertNotIn('unretained text', json.dumps(result))

    def test_expected_identity_mismatch_and_signal_exit_never_fabricate_wait(self):
        for kwargs in ({'expected_sha256': '0' * 64}, {'expected_byte_length': 3}):
            result = trace.reconcile_trace_stream(io.BytesIO(raw()), 500, [], **kwargs)
            self.assertEqual(result['status'], 'TRACE_PARSER_FAILED')
            self.assertTrue(result['completeScan'])
        result = self.parse(raw() + line('+++ killed by SIGKILL +++').encode())
        self.assertIsNone(result['analyzerExit']['returnValue'])
        self.assertEqual(result['analyzerExit']['arguments'], ['SIGKILL'])
        self.assertNotIn('rawWaitStatus', result['analyzerExit'])
        for kwargs in ({'expected_sha256': 'invalid'}, {'expected_byte_length': True}):
            with self.assertRaises(ValueError):
                trace.reconcile_trace_stream(io.BytesIO(raw()), 500, [], **kwargs)

    def test_lazy_multimegabyte_scan_memory_is_bounded(self):
        noise = line('openat(AT_FDCWD, "/missing", O_RDONLY) = -1 ENOENT (unretained error)').encode()
        class LazyReader:
            def __init__(self, count): self.remaining = count; self.tail = io.BytesIO(raw())
            def read(self, size):
                if not self.remaining: return self.tail.read(size)
                count = min(self.remaining, size // len(noise))
                self.remaining -= count
                return noise * count
        peaks = []
        for count in (2000, 50000):
            tracemalloc.start()
            result = trace.reconcile_trace_stream(LazyReader(count), 500, [])
            _, peak = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            peaks.append(peak)
            self.assertTrue(result['complete'])
            self.assertEqual(result['raw']['lineCount'], count + 3)
            self.assertLess(len(json.dumps(result)), 16384)
        self.assertLess(max(peaks), 2 * 1024**2)
        self.assertLess(peaks[1], peaks[0] + 512 * 1024)

    def test_closed_identity_inputs_and_required_fd_mutation_coverage(self):
        for pid, tids in ((True, []), (1, []), (500, [True]), (500, [1]), (500, list(range(2, 68)))):
            with self.assertRaises(ValueError):trace.reconcile_trace(raw(), pid, tids)
        with self.assertRaises(TypeError):trace.reconcile_trace('text', 500, [])
        self.assertTrue({'dup', 'dup2', 'dup3', 'fcntl', 'close_range', 'ioctl'} <= set(trace.REQUIRED_SYSCALLS))

    def test_causal_early_eof_mutant_hides_late_failure_and_is_detected(self):
        source = pathlib.Path(trace.__file__).read_text()
        old = 'if not chunk:\n            eof = True'
        self.assertEqual(source.count(old), 1)
        mutant = types.ModuleType('early_eof_mutant')
        exec(compile(source.replace(old, "if not chunk or proof['uvmChains']:\n            eof = True"),
                     '<early-eof-mutant>', 'exec'), mutant.__dict__)
        data = raw() + line('close(999) = 0').encode() * 3000 + b'late malformed line\n'
        actual = self.parse(data)
        # An aligned first chunk removes an unrelated partial-line refusal.
        with patch.object(mutant, 'READ_CHUNK_BYTES', len(raw())):
            wrong = self.parse(data, module=mutant)
        self.assertTrue(actual['completeScan'])
        self.assertEqual(actual['status'], 'TRACE_PARSER_FAILED')
        self.assertTrue(wrong['complete'])
        self.assertNotEqual(wrong['raw']['byteLength'], len(data))
        self.assertNotEqual(wrong['raw']['sha256'], hashlib.sha256(data).hexdigest())

    def test_causal_mutants_demonstrate_membership_and_close_guards(self):
        source = pathlib.Path(trace.__file__).read_text()
        mutations = [('if tid in trusted and args[0]', 'if True and args[0]', raw(tids=[999]*3)),
                     ('sockets.pop(_integer(args[0]), None)', 'None', raw(calls()[:2]+['close(15) = 0']+calls()[2:]))]
        for old, new, stimulus in mutations:
            self.assertEqual(source.count(old), 1)
            mutant = types.ModuleType('trace_mutant')
            exec(compile(source.replace(old, new), '<trace-guard-mutant>', 'exec'), mutant.__dict__)
            self.assertFalse(self.parse(stimulus)['complete'])
            self.assertTrue(self.parse(stimulus, module=mutant)['complete'])


if __name__ == '__main__':
    unittest.main()
