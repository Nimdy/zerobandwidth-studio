"""Private C4 same-TGID task-cap stimulus. No native action on import.

Python start failure is not kernel EAGAIN evidence. The independent owner and
sealed main-thread clone trace must supply that qualification separately.
"""
import errno
import os
import threading
import time
import traceback

MODE = 'c4-task-cap'
WORKERS = 61
ATTEMPTS = 62
STACK_BYTES = 262144
READY_SECONDS = 10
WORKER_WAIT_SECONDS = 30
JOIN_SECONDS = 10
BARRIER_PATH = '/proc/self/task/2147483647/comm'


class Refusal(RuntimeError):
    pass


def require(value, reason):
    if not value:
        raise Refusal(reason)


def failure(exc):
    return {'type': type(exc).__name__, 'message': str(exc), 'errno': getattr(exc, 'errno', None),
            'strerror': getattr(exc, 'strerror', None),
            'traceback': [{'file': f.f_code.co_filename, 'line': n, 'function': f.f_code.co_name}
                          for f, n in traceback.walk_tb(exc.__traceback__)]}


class PreparedControls:
    def __init__(self, context):
        self.context = context
        require(context['config'].get('cpuDiagnosticMode') == MODE, 'invalid C4 mode')
        self.main_tid = context['brokerPreflight']['mainInnerTid']
        require(type(self.main_tid) is int and self.main_tid > 1, 'invalid C4 main TID')
        self.previous_stack = threading.stack_size(STACK_BYTES)
        self.stack_readback = threading.stack_size()
        require(self.stack_readback == STACK_BYTES and type(self.previous_stack) is int and self.previous_stack >= 0,
                'C4 explicit thread-stack configuration was not accepted')
        self.release = threading.Event()
        self.ready = [threading.Event() for _ in range(ATTEMPTS)]
        self.done = [threading.Event() for _ in range(ATTEMPTS)]
        self.rows = [{'index': i, 'attempted': False, 'startReturned': False, 'innerTid': None,
                      'ready': False, 'finished': False, 'failure': None, 'joinAttempted': False, 'joined': False}
                     for i in range(ATTEMPTS)]
        self.threads = [threading.Thread(target=self.worker, args=(i,), name='f5-c4-worker-' + str(i), daemon=True)
                        for i in range(ATTEMPTS)]
        self.started = False
        self.record = None

    def worker(self, index):
        row = self.rows[index]
        try:
            tid = threading.get_native_id()
            require(type(tid) is int and tid > 1 and tid != self.main_tid, 'C4 worker TID is not a distinct thread')
            row['innerTid'] = tid
            require(not self.release.is_set(), 'C4 worker released before ready')
            row['ready'] = True
            self.ready[index].set()
            require(self.release.wait(WORKER_WAIT_SECONDS), 'C4 worker release deadline exceeded')
        except BaseException as exc:
            row['failure'] = failure(exc)
        finally:
            row['finished'] = True
            self.ready[index].set()  # Wake owner on a failure before readiness.
            self.done[index].set()

    def is_started(self, index):
        thread = self.threads[index]
        return (self.rows[index]['startReturned'] or thread.ident is not None or
                thread.is_alive() or self.ready[index].is_set())

    def checkpoint(self, phase, emit):
        record = self.record
        ids = sorted(row['innerTid'] for row in self.rows if row['ready'] and row['innerTid'] is not None)
        row = {'stage': 'analyzer-c4-phase', 'schema': 'f5-c4-phase/v1', 'phase': phase,
               'mainInnerTid': self.main_tid, 'workerInnerTids': ids, 'startAttempts': record['startAttempts'],
               'successfulStarts': record['successfulStarts'], 'readyWorkers': sum(x['ready'] for x in self.rows),
               'joinedWorkers': sum(x['joined'] for x in self.rows), 'excessStartException': record['excessStartException'],
               'requestedStackBytes': STACK_BYTES}
        emit(row)
        record['checkpoints'].append(row)

    def barrier(self, phase):
        require(threading.get_native_id() == self.main_tid, 'C4 barrier caller changed')
        row = {'phase': phase, 'path': BARRIER_PATH, 'flags': 577, 'mode': 0o666, 'errno': None,
               'pass': False, 'unexpectedFdClosed': None}
        self.record['barriers'].append(row)
        fd = None
        try:
            fd = self.context['brokerControlRunner'].raw_open(BARRIER_PATH, 577, 0o666)
        except OSError as exc:
            row['errno'] = exc.errno
            require(exc.errno == errno.EPERM, 'C4 held missing-TID barrier did not return exact EPERM')
            row['pass'] = True
            return
        finally:
            if fd is not None:
                row['unexpectedFdClosed'] = False
                os.close(fd)
                row['unexpectedFdClosed'] = True
        raise Refusal('C4 missing-TID barrier unexpectedly returned a descriptor')

    def held(self):
        require(not self.release.is_set(), 'C4 workers already released')
        ids = []
        for index in range(WORKERS):
            row = self.rows[index]
            require(row['startReturned'] and row['ready'] and row['failure'] is None and
                    not row['finished'] and not self.done[index].is_set() and self.threads[index].is_alive(),
                    'C4 ready worker not held: ' + str(index))
            ids.append(row['innerTid'])
        require(len(set(ids)) == WORKERS and self.main_tid not in ids, 'C4 worker TIDs are not unique')

    def cleanup(self):
        record = self.record
        record['releaseAttempted'] = True
        try:
            self.release.set()
        except BaseException as exc:
            record['cleanupErrors'].append({'operation': 'release', **failure(exc)})
        deadline = time.monotonic() + JOIN_SECONDS
        record['joinDeadlineScope'] = 'One shared monotonic deadline for all attempted workers.'
        for index, row in enumerate(self.rows):
            if not row['attempted']:
                continue
            try:
                if not self.is_started(index):
                    continue
                row['joinAttempted'] = True
                self.threads[index].join(max(0.0, deadline - time.monotonic()))
                require(not self.threads[index].is_alive() and self.done[index].is_set() and row['finished'],
                        'C4 worker did not terminate within shared join deadline')
                row['joined'] = True
                require(row['failure'] is None, 'C4 worker failed before join')
            except BaseException as exc:
                record['cleanupErrors'].append({'operation': 'join', 'index': index, **failure(exc)})

    def run(self, result, emit):
        require(not self.started, 'C4 stimulus cannot run twice')
        self.started = True
        require(self.context.get('brokerArmed') is True and threading.get_native_id() == self.main_tid,
                'C4 requires armed broker and retained main thread')
        require(len(result.get('checks', [])) == 193 and all(row.get('pass') is True for row in result['checks']) and
                len(result.get('brokerControls', [])) == 14 and all(row.get('pass') is True for row in result['brokerControls']),
                'C4 requires complete successful 193-check and C1 preludes')
        self.record = {'schema': 'f5-c4-task-controls/v1', 'mode': MODE, 'pass': False,
                       'kernelEagainQualified': False, 'externalKernelEvidenceRequired': True,
                       'requestedStackBytes': STACK_BYTES, 'previousStackConfiguration': self.previous_stack,
                       'acceptedStackConfiguration': self.stack_readback,
                       'stackMeasurementScope': 'Python thread stack configuration, not measured kernel thread stack size.',
                       'readyDeadlineSeconds': READY_SECONDS, 'workerWaitSeconds': WORKER_WAIT_SECONDS,
                       'joinDeadlineSeconds': JOIN_SECONDS, 'startAttempts': 0, 'successfulStarts': 0,
                       'excessStartException': None, 'rows': self.rows, 'checkpoints': [], 'barriers': [],
                       'releaseAttempted': False, 'cleanupErrors': []}
        result['taskControls'] = self.record
        primary = None
        try:
            self.checkpoint('baseline', emit)
            self.barrier('baseline')
            emit({'stage': 'analyzer-c4-window', 'phase': 'baseline'})
            ready_deadline = time.monotonic() + READY_SECONDS
            for index in range(WORKERS):
                row = self.rows[index]; row['attempted'] = True; self.record['startAttempts'] += 1
                self.threads[index].start()
                row['startReturned'] = True; self.record['successfulStarts'] += 1
                remaining = ready_deadline - time.monotonic()
                require(remaining > 0 and self.ready[index].wait(remaining), 'C4 shared worker readiness deadline exceeded')
                require(row['ready'] and row['failure'] is None and not row['finished'] and
                        not self.done[index].is_set() and self.threads[index].is_alive(), 'C4 worker did not remain ready')
                require(row['innerTid'] not in [x['innerTid'] for x in self.rows[:index]], 'C4 duplicate worker TID')
            self.held()
            excess = self.rows[WORKERS]; excess['attempted'] = True; self.record['startAttempts'] += 1
            excess_error = None
            try:
                self.threads[WORKERS].start()
                excess['startReturned'] = True; self.record['successfulStarts'] += 1
            except BaseException as exc:
                excess_error = exc; self.record['excessStartException'] = failure(exc)
            emit({'stage': 'analyzer-c4-window', 'phase': 'full'})
            require(type(excess_error) is RuntimeError, 'C4 sole excess start did not yield a Python RuntimeError')
            require(not self.is_started(WORKERS), 'C4 excess start created a task despite its failure')
            self.held()
            self.checkpoint('full', emit)
            self.barrier('full')
        except BaseException as exc:
            primary = exc
        finally:
            self.cleanup()
        if primary is not None:
            raise primary
        require(not self.record['cleanupErrors'] and sum(row['joined'] for row in self.rows) == WORKERS,
                'C4 release/join cleanup failed')
        emit({'stage': 'analyzer-c4-window', 'phase': 'joined'})
        self.checkpoint('joined', emit)
        self.barrier('joined')
        for fd in range(3, 128):
            try:
                os.fstat(fd)
            except OSError as exc:
                require(exc.errno == errno.EBADF, 'C4 final FD readback was not EBADF')
            else:
                raise Refusal('C4 control retained an unexpected descriptor')
        self.record['pass'] = True
