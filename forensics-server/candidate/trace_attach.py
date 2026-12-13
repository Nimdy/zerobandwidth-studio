"""Private late tracer owner; never signals or changes the analyzer.

Call only AFTER its real PID1 consumed WUNTRACED and the owner validated the
stopped FD boundary, BEFORE the existing R gate. No native action at import.
Callbacks take the target host PID. start/settle failure is STOP, not retry.
"""
import copy
import hashlib
import os
from pathlib import Path
import signal
import stat
import subprocess
import time
from private_evidence import PrivateDirectory, descriptor_identity


MAX_LOG_BYTES = 16 * 1024 * 1024
STRACE = '/usr/bin/strace'


def error_record(exc):
    return {'module': type(exc).__module__, 'type': type(exc).__qualname__,
            'message': str(exc), 'errno': getattr(exc, 'errno', None)}


class TraceAttachError(RuntimeError):
    def __init__(self, message, report, owner=None):
        super().__init__(message)
        self.traceReport = copy.deepcopy(report)
        self.traceOwner = owner


class LateTrace:
    @classmethod
    def start(cls, targetPid, expectedIdentity, identityfn, readStatusFn,
              pinnedAliveFn, workdir, evidenceOwner=None, taskCap=False, cudaBootstrap=False):
        if type(taskCap) is not bool:raise ValueError("taskCap must be a boolean")
        if type(cudaBootstrap) is not bool or (taskCap and cudaBootstrap):raise ValueError("invalid trace mode")
        owner = cls();owner.taskCap=taskCap;owner.cudaBootstrap=cudaBootstrap
        owner.target = targetPid
        owner.expected = copy.deepcopy(expectedIdentity)
        owner.identityfn, owner.statusfn, owner.alivefn = identityfn, readStatusFn, pinnedAliveFn
        owner.directory = None
        owner.suppliedDirectory = evidenceOwner
        owner.process = None
        owner.pidfd = None
        owner.files = {}
        owner.closed = False
        owner.workdir = Path(workdir)
        owner.data = {'schema': 'f5-late-trace/v1', 'targetPid': targetPid,
                      'expectedIdentity': copy.deepcopy(expectedIdentity),
                      'startedAt': time.time(), 'status': 'starting', 'observations': [],
                      'signalsToTarget': [], 'cleanup': [], 'logs': {},
                      'limitations': ['Diagnostic ptrace observation, not an untraced qualification.',
                                      'strace may create/reap its own capability-test child.',
                                      'strace reopens only /proc/self/fd/N for its explicitly inherited preopened output; no evidence pathname lookup. Same-UID content mutation remains outside discretionary-permission isolation.',
                                      'A cleanup bound is separate from the three-second attach/wait bound.']}
        try:
            owner._start()
            return owner
        except BaseException as exc:
            owner.data['failure'] = error_record(exc)
            owner.data['status'] = 'attach-failed'
            owner._cleanup_preserving_failure()
            raise TraceAttachError('late trace attachment failed', owner.report(), owner) from exc

    def _target(self, allowed_tracers):
        if not self.alivefn(self.target):
            raise RuntimeError('pinned analyzer is not alive')
        first = self.identityfn(self.target)
        status = self.statusfn(self.target)
        second = self.identityfn(self.target)
        if first != self.expected or second != self.expected:
            raise RuntimeError('analyzer identity changed while attaching')
        if not self.alivefn(self.target):
            raise RuntimeError('analyzer exited during identity observation')
        raw = status.get('TracerPid')
        if not isinstance(raw, str) or not raw.isascii() or not raw.isdecimal():
            raise RuntimeError('invalid TracerPid observation')
        tracer = int(raw)
        if tracer not in allowed_tracers:
            raise RuntimeError('unexpected tracer owns analyzer')
        state = status.get('State')
        if not isinstance(state, str) or not state or state[0] not in 'Tt':
            raise RuntimeError('analyzer left stopped boundary before R')
        self.data['observations'].append({'at': time.time(), 'tracerPid': tracer,
                                         'state': state, 'identityMatched': True})
        return tracer

    def _open_log(self, name):
        fd = self.directory.create_file(name)
        # Ownership transfers immediately, including failing later validation.
        self.files[name] = {'fd': fd, 'path': str(self.workdir / name), 'identity': None}
        self.files[name]['identity'] = descriptor_identity(fd)
        return fd

    def _start(self):
        started = time.monotonic()
        if type(self.target) is not int or self.target <= 1:
            raise ValueError('invalid target host PID')
        if not isinstance(self.expected, dict) or self.expected.get('hostPid') != self.target:
            raise ValueError('expected identity is not the target')
        for key in ('startTicks', 'scope', 'namespaces'):
            if key not in self.expected:
                raise ValueError('incomplete pinned identity: ' + key)
        if not all(callable(f) for f in (self.identityfn, self.statusfn, self.alivefn)):
            raise TypeError('identity callbacks must be callable')
        if self.suppliedDirectory is not None:
            if not isinstance(self.suppliedDirectory, PrivateDirectory) or self.suppliedDirectory.path != self.workdir:
                raise ValueError('trace workdir differs from pinned evidence owner')
            self.directory = self.suppliedDirectory.duplicate()
        else:
            self.directory = PrivateDirectory.open_existing(self.workdir)
        self.data['directoryIdentity'] = self.directory.snapshot()
        self._target({0})
        tracefd = self._open_log('connect-syscalls.strace')
        stdout = self._open_log('trace.stdout')
        stderr = self._open_log('trace.stderr')
        argv = [STRACE, '-ttt', '-T', '-s', '256', '-e',
                ('trace=socket,bind,listen,connect,ioctl,close,close_range,dup,dup2,dup3,fcntl,write,openat,shmget,shmat,shmdt,shmctl,semget,semop,semtimedop,semctl,msgget,msgsnd,msgrcv,msgctl,mq_open,mq_unlink,mq_timedsend,mq_timedreceive,mq_notify,mq_getsetattr' if self.cudaBootstrap else 'trace=socket,connect,close,write'+(',clone,clone3' if self.taskCap else '')), '-o',
                '/proc/self/fd/' + str(tracefd), '-p', str(self.target)]
        if self.cudaBootstrap:argv.insert(1,'-f')
        self.directory.verify()
        for name, entry in self.files.items():
            self.directory.verify_file(name, entry['fd'], entry['identity'])
        self.data['argv'] = argv
        self.data['outputDescriptor'] = {'fd': tracefd, 'identity': self.files['connect-syscalls.strace']['identity'], 'passFds': [tracefd]}
        self.process = subprocess.Popen(argv, stdin=subprocess.DEVNULL,
                                        stdout=stdout, stderr=stderr, close_fds=True, pass_fds=(tracefd,))
        self.data['tracerPid'] = self.process.pid
        if type(self.process.pid) is not int or self.process.pid <= 1 or self.process.pid == self.target:
            raise RuntimeError('invalid tracer child identity')
        self.pidfd = os.pidfd_open(self.process.pid, 0)
        self.data['tracerPidfdOpened'] = True
        deadline = started + 3.0
        while time.monotonic() < deadline:
            code = self.process.poll()
            if code is not None:
                self.data['returnCode'] = code
                raise RuntimeError('tracer exited before attachment')
            tracer = self._target({0, self.process.pid})
            if tracer == self.process.pid:
                if self.process.poll() is not None:
                    raise RuntimeError('tracer exited while attachment was observed')
                self.data.update(status='attached', attachedAt=time.time(),
                                 attachElapsedSeconds=time.monotonic() - started)
                return
            time.sleep(min(0.02, max(0.0, deadline - time.monotonic())))
        raise TimeoutError('tracer did not attach within three seconds')

    def _logs(self):
        for name, entry in self.files.items():
            try:
                fd = entry['fd']
                before = os.fstat(fd)
                self.directory.verify_file(name, fd, entry['identity'])
                if before.st_size > MAX_LOG_BYTES:
                    raise RuntimeError('trace evidence exceeds bounded read')
                digest = hashlib.sha256()
                offset = 0
                while offset < before.st_size:
                    chunk = os.pread(fd, min(65536, before.st_size-offset), offset)
                    if not chunk:
                        raise RuntimeError('short trace evidence read')
                    digest.update(chunk)
                    offset += len(chunk)
                after = os.fstat(fd)
                if (after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (before.st_size, before.st_mtime_ns, before.st_ctime_ns):
                    raise RuntimeError('trace evidence changed during hashing')
                os.fsync(fd)
                self.data['logs'][name] = {'path': entry['path'], 'sha256': digest.hexdigest(),
                                          'byteLength': offset, 'device': before.st_dev, 'inode': before.st_ino}
            except BaseException as exc:
                self.data['logs'][name] = {'path': entry['path'], 'error': error_record(exc)}

    def _close(self):
        if self.closed:
            return
        self._logs()
        for item in self.files.values():
            try:
                os.close(item['fd'])
            except OSError as exc:
                self.data['cleanup'].append({'operation': 'close-log', 'error': error_record(exc)})
        if self.directory is not None:
            try:
                self.directory.close()
            except OSError as exc:
                self.data['cleanup'].append({'operation': 'close-evidence-directory', 'error': error_record(exc), 'descriptorErrors': copy.deepcopy(getattr(exc, 'evidenceCloseErrors', []))})
            self.directory = None
        if self.pidfd is not None:
            try:
                os.close(self.pidfd)
            except OSError as exc:
                self.data['cleanup'].append({'operation': 'close-tracer-pidfd', 'error': error_record(exc)})
            self.pidfd = None
        self.closed = True

    def _signal_tracer(self, sig):
        if self.process is None or self.process.poll() is not None:
            return
        if self.pidfd is not None:
            signal.pidfd_send_signal(self.pidfd, sig)
            method = 'pidfd'
        else:
            # Popen child remains owned and unreaped. Never use a supplied PID.
            self.process.send_signal(sig)
            method = 'owned-unreaped-Popen-child-before-pidfd'
        self.data['cleanup'].append({'operation': 'signal-tracer', 'pid': self.process.pid,
                                     'signal': sig, 'method': method})

    def _cleanup_preserving_failure(self):
        try:
            self.cleanup()
        except BaseException as exc:
            self.data['cleanup'].append({'operation': 'cleanup-raised', 'error': error_record(exc)})
            self.data['retainedCleanupAuthority'] = not self.closed

    def cleanup(self, timeout=3):
        if self.closed:
            return self.report()
        if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or not 0 < timeout <= 3:
            raise ValueError('cleanup timeout must be within (0,3] seconds')
        deadline = time.monotonic()+timeout
        try:
            if self.process is not None:
                if self.process.poll() is None:
                    self._signal_tracer(signal.SIGTERM)
                    try:
                        self.process.wait(timeout=max(0.001, timeout/2))
                    except subprocess.TimeoutExpired:
                        self._signal_tracer(signal.SIGKILL)
                        self.process.wait(timeout=max(0.001, deadline-time.monotonic()))
                self.data['returnCode'] = self.process.returncode
                self.data['tracerReaped'] = self.process.poll() is not None
        except BaseException as exc:
            self.data['cleanup'].append({'operation': 'settle-tracer', 'error': error_record(exc)})
            self.data['tracerReaped'] = False
        if self.process is not None and not self.data.get('tracerReaped', False):
            # Do not surrender the only exact handle to an unresolved child.
            # The exception retains this owner for terminal cleanup, never a
            # fresh attachment/retry. Live-writer log hashes are not sealed.
            self.data['retainedCleanupAuthority'] = True
            self.data['logsSealed'] = False
        else:
            self._close()
            self.data['retainedCleanupAuthority'] = False
            self.data['logsSealed'] = bool(self.data['logs']) and not any('error' in x for x in self.data['logs'].values())
        return self.report()

    def settle(self, timeout=3):
        if self.closed:
            if self.data.get('status') == 'settled':
                return self.report()
            raise TraceAttachError('tracer was closed without successful settlement', self.report(), self)
        try:
            if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or not 0 < timeout <= 3:
                raise ValueError('settle timeout must be within (0,3] seconds')
            if self.alivefn(self.target):
                raise RuntimeError('settle called before pinned analyzer exit')
            code = self.process.wait(timeout=timeout)
            self.data.update(returnCode=code, tracerReaped=True, settledAt=time.time())
            if code != 0:
                raise RuntimeError('tracer exited unsuccessfully')
            self._close()
            if any('error' in row for row in self.data['logs'].values()) or self.data['cleanup']:
                raise RuntimeError('trace evidence could not be sealed cleanly')
            if self.data['logs']['connect-syscalls.strace']['byteLength'] == 0:
                raise RuntimeError('tracer produced an empty syscall log')
            self.data['status'] = 'settled'
            self.data['logsSealed'] = True
            return self.report()
        except BaseException as exc:
            self.data['failure'] = error_record(exc)
            self.data['status'] = 'settlement-failed'
            self._cleanup_preserving_failure()
            raise TraceAttachError('late tracer settlement failed', self.report(), self) from exc

    def report(self):
        return copy.deepcopy(self.data)
