"""Private C2 stimuli; normal return always refuses, never grants a verdict.

All helpers and the parking Event are created before policy enforcement. The
owner owns actual cancellation and terminal accounting. This module creates no
process, starts no worker, sends no signal and opens no extra control channel.
"""
import errno
import os
import threading

MODES = ('c2-caller-expiry', 'c2-event-budget')
BARRIER_INNER_TID = 2147483647
MISSING_PATH = '/proc/self/task/2147483647/comm'
OPEN_FLAGS = 577
OPEN_MODE = 0o666
EVENT_BUDGET = 512
PARK_SECONDS = 10
ORIGINAL_CHECKS = 193


class Refusal(RuntimeError):
    pass


def require(condition, reason):
    if not condition:
        raise Refusal(reason)


class PreparedControls:
    def __init__(self, context):
        self.context = context
        self.mode = context['config'].get('cpuDiagnosticMode', 'c1')
        require(type(self.mode) is str and self.mode in MODES, 'invalid C2 diagnostic mode')
        self.runner = context['brokerControlRunner']
        self.main_tid = context['brokerPreflight']['mainInnerTid']
        require(type(self.main_tid) is int and 1 < self.main_tid < BARRIER_INNER_TID,
                'invalid retained main namespace TID')
        self.park = threading.Event()  # No lazy construction after Landlock/filter.
        self.started = False

    def deny_missing(self, record):
        fd = None
        try:
            fd = self.runner.raw_open(MISSING_PATH, OPEN_FLAGS, OPEN_MODE)
        except OSError as exc:
            record['lastErrno'] = exc.errno
            require(exc.errno == errno.EPERM, 'C2 missing-TID response was not exact EPERM')
            record['completedDenials'] += 1
            return
        finally:
            if fd is not None:
                # Even an erroneous broker grant transfers an FD: close it once.
                record['unexpectedGrant'] = True
                record['unexpectedFdClosed'] = False
                os.close(fd)
                record['unexpectedFdClosed'] = True
        raise Refusal('C2 missing-TID request unexpectedly granted')

    def run(self, result, emit):
        require(not self.started, 'C2 stimulus cannot run twice')
        self.started = True
        checks = result.get('checks')
        require(type(checks) is list and len(checks) == ORIGINAL_CHECKS and
                all(type(row) is dict and row.get('pass') is True for row in checks),
                'C2 requires the complete successful 193-check prelude')
        require(self.context.get('brokerArmed') is True, 'C2 broker is not armed')
        require(threading.get_native_id() == self.main_tid, 'C2 stimulus is not the retained main thread')
        record = {'mode': self.mode, 'expectedOwnerTermination': True,
                  'completedDenials': 0, 'lastErrno': None, 'unexpectedGrant': False,
                  'unexpectedFdClosed': None, 'parkSeconds': PARK_SECONDS,
                  'maximumRequests': 2 if self.mode == 'c2-caller-expiry' else EVENT_BUDGET}
        result['lifecycleStimulus'] = record
        # A checkpoint records observed progress only, never an expected-negative
        # PASS. SIGKILL can preempt all later writes; host SENDs remain authority.
        emit({'stage': 'analyzer-c2-ready', 'mode': self.mode,
              'originalChecks': ORIGINAL_CHECKS, 'originalChecksPassed': True,
              'maximumRequests': record['maximumRequests']})
        if self.mode == 'c2-caller-expiry':
            self.deny_missing(record)
            emit({'stage': 'analyzer-c2-progress', 'mode': self.mode,
                  'completedDenials': 1, 'phase': 'before-main-self-open'})
            record['mainSelfRequestIssued'] = True
            fd = self.runner.raw_open('/proc/self/task/' + str(self.main_tid) + '/comm', OPEN_FLAGS, OPEN_MODE)
            record['unexpectedGrant'] = True
            record['unexpectedFdClosed'] = False
            os.close(fd)
            record['unexpectedFdClosed'] = True
            raise Refusal('C2 held main-self request unexpectedly returned a descriptor')
        for _ in range(EVENT_BUDGET):
            self.deny_missing(record)
        # After SEND512 the owner may already be killing this process. Do not
        # start another stdout record that SIGKILL could leave partially written.
        record['parkEntered'] = True
        record['parkReturned'] = bool(self.park.wait(PARK_SECONDS))
        raise Refusal('C2 event-budget stimulus survived the bounded owner-termination window')
