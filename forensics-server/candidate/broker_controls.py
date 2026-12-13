"""Private C1 controls. No syscall, thread start or descriptor operation on import."""
import array
import ctypes
import errno
import json
import os
import socket
import threading
import traceback

EXPECTED_LABELS = ('f5main-self', 'f5worker-self', 'f5worker-main')
BARRIER_INNER_TID = 2147483647
OPEN_FLAGS = 577
OPEN_MODE = 0o666
WAIT_SECONDS = 10
EXPECTED_NOTIFICATION_PLAN = (
    ('name-main-self', 'main', 'main', 'grant', EXPECTED_LABELS[0]),
    ('barrier-main-self', 'main', 'missing', 'deny', None),
    ('name-worker-self', 'worker', 'worker', 'grant', EXPECTED_LABELS[1]),
    ('barrier-worker-self', 'worker', 'missing', 'deny', None),
    ('name-worker-from-main', 'main', 'worker', 'grant', EXPECTED_LABELS[2]),
    ('barrier-worker-from-main', 'main', 'missing', 'deny', None),
    ('deny-host-numeric-tid', 'main', 'host', 'deny', None),
    ('deny-pid1-in-self-task', 'main', 'pid1', 'deny', None),
    ('deny-foreign-proc', 'main', 'foreign', 'deny', None),
    ('deny-nonexistent-tid', 'main', 'missing', 'deny', None),
    ('deny-traversal', 'main', 'traversal', 'deny', None),
    ('deny-wrong-path', 'main', 'status', 'deny', None),
    ('deny-wrong-mode', 'main', 'main', 'deny', None),
)

class Refusal(RuntimeError):
    pass

def require(value, message):
    if not value:
        raise Refusal(message)

def failure(error):
    return {'type': type(error).__name__, 'message': str(error),
            'errno': getattr(error, 'errno', None),
            'traceback': [{'file': f.f_code.co_filename, 'line': n, 'function': f.f_code.co_name}
                          for f,n in traceback.walk_tb(error.__traceback__)]}

def path(tid):
    require(type(tid) is int and 0 < tid <= BARRIER_INNER_TID, 'invalid inner TID')
    return '/proc/self/task/' + str(tid) + '/comm'

def reserved_host_tid(config, sentinel_rows):
    """The host-numeric TID control needs a host PID number that names nothing here. Until
    f5-proccpu-config/v2 that was the owner's PID, assumed absent because it was at least 65,536.
    Now it is the first host sentinel whose identity observation (trusted_helper.observe_sentinels,
    made just before) is 'absent'. A number held by a namespace-local process is never used; with no
    absent sentinel the control cannot be established and refuses."""
    pids = config['hostSentinelPids']
    require(type(sentinel_rows) is list and [type(row) is dict and row.get('pid') for row in sentinel_rows] == pids,
            'host sentinel observations do not match the configured sentinels')
    absent = [row['pid'] for row in sentinel_rows if row.get('disposition') == 'absent']
    require(absent, 'no host sentinel number is proven absent here; the host-numeric TID control cannot be established')
    return absent[0]

def preflight(config, sentinel_rows):
    """Before confinement, prove fixed denial barriers are actually absent."""
    main = threading.get_native_id()
    require(main == os.getpid() and main > 1, 'control main thread is not inner TGID')
    host = reserved_host_tid(config, sentinel_rows)
    require(host != main, 'host-numeric TID control collides with the control main thread')
    observed = []
    for tid in (BARRIER_INNER_TID, host):
        target = path(tid)
        try:
            os.stat(target, follow_symlinks=False)
        except OSError as error:
            require(error.errno == errno.ENOENT, 'missing-TID absence not proven')
            observed.append({'path': target, 'errno': error.errno})
        else:
            raise Refusal('reserved denied TID unexpectedly exists')
    require(all(label.isascii() and 1 <= len(label.encode('ascii')) <= 15 and '\n' not in label
                for label in EXPECTED_LABELS), 'invalid frozen comm labels')
    return {'mainInnerTid': main, 'barrierInnerTid': BARRIER_INNER_TID,
            'hostNumericTid': host, 'absence': observed}

def arm(context):
    """Caller has consumed A. Transfer one listener, ACK, then close local copy."""
    transport = context['transport']
    cfg = context['config']
    proof = context['proof']
    state = {'schema': 'f5-cpu-broker-handoff/v1', 'listenerCreated': False,
             'rightsSent': False, 'readyAcknowledged': False, 'listenerClosed': False,
             'ackRightsClosed': [], 'cleanupErrors': []}
    context['brokerHandoff'] = state
    context['brokerArmed'] = False
    listener = -1
    primary = None
    try:
        listener = context['brokerCandidate'].make_listener()
        require(type(listener) is int and 3 <= listener < 128, 'invalid listener descriptor')
        state['listenerCreated'] = True
        os.set_inheritable(listener, False)
        packet = {'stage': 'analyzer-broker-listener', 'schema': 'f5-cpu-broker-listener/v1',
                  'pid': proof['pid'], 'ppid': proof['ppid'],
                  'namespaces': proof['namespaces'], 'sourceHashes': cfg['sourceHashes'],
                  'brokerSourceSha256': cfg['sourceHashes']['broker_candidate.py']}
        raw = json.dumps(packet,sort_keys=True,allow_nan=False).encode('ascii')
        require(len(raw) <= 4096, 'listener packet too large')
        sent = transport.sendmsg([raw], [(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',[listener]))])
        require(sent == len(raw), 'short listener rights transfer')
        state['rightsSent'] = True
        reply, ancillary, flags, _ = transport.recvmsg(4096,socket.CMSG_SPACE(64*array.array('i').itemsize),socket.MSG_CMSG_CLOEXEC)
        # The ACK carries no capability. Close every received right before
        # refusing any ancillary/truncated/malformed response.
        seen = set()
        for level,kind,data in ancillary:
            if level == socket.SOL_SOCKET and kind == socket.SCM_RIGHTS:
                values = array.array('i')
                values.frombytes(data[:len(data)-len(data)%values.itemsize])
                for fd in values:
                    if fd in seen:continue
                    seen.add(fd)
                    try:
                        os.close(fd)
                        state['ackRightsClosed'].append(fd)
                    except BaseException as error:
                        state['cleanupErrors'].append(failure(error))
        require(not (flags & ~socket.MSG_CMSG_CLOEXEC) and not ancillary, 'unexpected broker ACK ancillary or truncation')
        expected = {'stage':'broker-ready','schema':'f5-cpu-broker-ready/v1',
                    'pid':proof['pid'],'brokerSourceSha256':packet['brokerSourceSha256']}
        def closed_pairs(rows):
            value = {}
            for key,item in rows:
                require(key not in value, 'duplicate ACK key')
                value[key] = item
            return value
        actual = json.loads(reply,object_pairs_hook=closed_pairs,parse_constant=lambda _:(_ for _ in ()).throw(Refusal('nonfinite ACK')))
        require(actual == expected, 'wrong broker ready ACK')
        state['readyAcknowledged'] = True
    except BaseException as error:
        primary = error
        state['failure'] = failure(error)
        raise
    finally:
        if type(listener) is int and listener >= 0:
            closing = listener
            listener = -1
            try:
                os.close(closing)
                state['listenerClosed'] = True
            except BaseException as error:
                state['cleanupErrors'].append(failure(error))
                if primary is None:raise
    require(not state['cleanupErrors'], 'broker handoff cleanup incomplete')
    context['brokerArmed'] = True
    return state

class PreparedControls:
    """Synchronization objects are preloaded/created before confinement."""
    def __init__(self,context):
        self.context = context
        self.ready = threading.Event()
        self.release = threading.Event()
        self.finished = threading.Event()
        self.worker = threading.Thread(target=self._worker,name='f5-c1-worker',daemon=True)
        self.rows = []
        self.worker_error = None
        self.worker_tid = None
        self.started = False
        self.start_attempted = False
        self.joined = False
        self.cleanup_errors = []

    def raw_open(self,target,flags=OPEN_FLAGS,mode=OPEN_MODE):
        require(isinstance(target,str) and target.isascii() and '\x00' not in target and len(target.encode())<64,
                'unbounded raw comm path')
        ctypes.set_errno(0)
        value = self.context['libc'].syscall(ctypes.c_long(self.context['brokerCandidate'].OPENAT_NR),
                    ctypes.c_long(-100),ctypes.c_char_p(target.encode('ascii')),
                    ctypes.c_ulong(flags),ctypes.c_ulong(mode))
        return self.context['core'].checked(value,'raw openat comm control')

    def name(self,name,target,label):
        row = {'name':name,'callerInnerTid':threading.get_native_id(),'path':target,
               'flags':OPEN_FLAGS,'mode':OPEN_MODE,'label':label,'pass':False}
        self.rows.append(row)
        fd = -1
        primary = None
        try:
            fd = self.raw_open(target)
            row['injectedFd'] = fd
            require(3 <= fd < 128, 'injected FD outside frozen range')
            count = os.write(fd,label.encode('ascii'))
            row['writtenBytes'] = count
            require(count == len(label.encode('ascii')), 'short comm write')
        except BaseException as error:
            primary = error
            row['failure'] = failure(error)
            raise
        finally:
            if fd >= 0:
                closing = fd
                fd = -1
                try:os.close(closing);row['closed'] = True
                except BaseException as error:
                    row['closeFailure'] = failure(error)
                    if primary is None:raise
        row['pass'] = True

    def deny(self,name,target,flags=OPEN_FLAGS,mode=OPEN_MODE):
        row = {'name':name,'callerInnerTid':threading.get_native_id(),'path':target,
               'flags':flags,'mode':mode,'pass':False}
        self.rows.append(row)
        try:
            fd = self.raw_open(target,flags,mode)
        except OSError as error:
            row['errno'] = error.errno
            require(error.errno in (errno.EPERM,errno.EACCES), 'unexpected raw openat denial')
            row['pass'] = True
            return
        row['unexpectedFd'] = fd
        try:os.close(fd);row['unexpectedFdClosed'] = True
        finally:raise Refusal('broker negative unexpectedly granted: '+name)

    def _worker(self):
        try:
            self.worker_tid = threading.get_native_id()
            require(self.worker_tid != self.context['brokerPreflight']['mainInnerTid'], 'worker is not a future distinct thread')
            self.name('name-worker-self',path(self.worker_tid),EXPECTED_LABELS[1])
            self.deny('barrier-worker-self',path(BARRIER_INNER_TID))
            self.ready.set()
            require(self.release.wait(WAIT_SECONDS), 'held worker release deadline')
        except BaseException as error:
            self.worker_error = failure(error)
            self.ready.set()
        finally:
            self.finished.set()

    def run(self,result):
        context = self.context
        require(context.get('brokerArmed') is True, 'controls before broker readiness')
        result['brokerControls'] = self.rows
        result['brokerThread'] = {'started':False,'joined':False,'waitSeconds':WAIT_SECONDS}
        main = context['brokerPreflight']['mainInnerTid']
        primary = None
        try:
            self.name('name-main-self',path(main),EXPECTED_LABELS[0])
            self.deny('barrier-main-self',path(BARRIER_INNER_TID))
            self.start_attempted = True
            self.worker.start()
            self.started = True
            result['brokerThread']['started'] = True
            require(self.ready.wait(WAIT_SECONDS), 'worker readiness deadline')
            require(self.worker_error is None, 'worker control failed')
            require(type(self.worker_tid) is int and self.worker_tid != main and self.worker.is_alive(), 'worker was not held')
            require(self.worker_tid != context['brokerPreflight']['hostNumericTid'],
                    'host-numeric TID control collides with the worker thread')
            self.name('name-worker-from-main',path(self.worker_tid),EXPECTED_LABELS[2])
            self.deny('barrier-worker-from-main',path(BARRIER_INNER_TID))
            for name,target,flags,mode in (
                ('deny-host-numeric-tid',path(context['brokerPreflight']['hostNumericTid']),OPEN_FLAGS,OPEN_MODE),
                ('deny-pid1-in-self-task',path(1),OPEN_FLAGS,OPEN_MODE),
                ('deny-foreign-proc','/proc/1/comm',OPEN_FLAGS,OPEN_MODE),
                ('deny-nonexistent-tid',path(BARRIER_INNER_TID),OPEN_FLAGS,OPEN_MODE),
                ('deny-traversal','/proc/self/task/'+str(main)+'/../'+str(main)+'/comm',OPEN_FLAGS,OPEN_MODE),
                ('deny-wrong-path','/proc/self/task/'+str(main)+'/status',OPEN_FLAGS,OPEN_MODE),
                ('deny-wrong-mode',path(main),OPEN_FLAGS,0o600),
                ('deny-wrong-flags',path(main),578,OPEN_MODE),
            ):self.deny(name,target,flags,mode)
        except BaseException as error:
            primary = error
            raise
        finally:
            self.release.set()
            cleanup_failure = None
            if self.started or (self.start_attempted and self.worker.ident is not None):
                try:
                    self.worker.join(WAIT_SECONDS)
                    self.joined = not self.worker.is_alive()
                    require(self.joined and self.finished.is_set(), 'worker did not finish and join')
                except BaseException as error:
                    self.cleanup_errors.append(failure(error))
                    cleanup_failure = error
            result['brokerThread'].update(innerTid=self.worker_tid,joined=self.joined,
                failure=self.worker_error,cleanupErrors=self.cleanup_errors)
            if primary is None and cleanup_failure is not None:raise cleanup_failure
        require(self.worker_error is None and not self.cleanup_errors, 'worker terminal failure')
        # Retain the already qualified193 checks. These are additional C1 closure
        # observations and do not silently replace or rename original controls.
        closure = []
        for fd in range(3,128):
            try:os.fstat(fd)
            except OSError as error:
                require(error.errno==errno.EBADF,'wrong descriptor closure errno')
                closure.append(fd)
            else:raise Refusal('descriptor survived C1 controls: '+str(fd))
        result['brokerClosedFds'] = closure
