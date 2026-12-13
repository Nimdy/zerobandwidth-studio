"""Real-namespace qualification of the host-sentinel identity proof (f5-host-sentinel-identity/v1).

Runs on the Spark as the ordinary user, with no sudo and no change to the host's PID counter. The
driver makes a private user+PID+mount namespace with its own fresh proc. Its numbering starts at 1,
so the owner of this run is PID 2 there, its bootstrap 3 and its helper 4: a fresh-boot, low-PID
host. From that owner, the real proc_cpu bootstrap and the real trusted helper build the
candidate's nested namespaces, as production does. The nested numbers collide with the owner's
sentinels for real: the proc mounter is local PID 2 (the owner's number), and an analyzer
stand-in at local PID 3 carries the bootstrap's number.

Positive proofs (all must be accepted):
  * the helper identifies the low-PID sentinels independently, before setns;
  * the mounter's and PID1's fresh-proc proofs are accepted by the owner (confirm_proc_proof);
  * at local PID 3, the analyzer checks (check_host_sentinel_config, observe_host_sentinels) are
    accepted, and then accepted again by the owner (confirm_analyzer_sentinels).
Negative controls (all must be refused, each for its own stated reason):
  * a forged pin is refused by the real helper before it joins any namespace;
  * a candidate left in the owner's PID namespace is refused;
  * a candidate in the private PID namespace that still sees the owner's proc is refused, because
    that proc is not rooted at its own PID namespace (not by a permission error);
  * the review's E2s reader: forked from the owner (same user namespace, so no ptrace refusal), it
    joins only the private PID namespace and reads the owner's proc, also from a time namespace
    whose +1000 s boottime offset makes every start time differ. Patched copies with guards removed
    show each guard's share: the rooting proof refuses alone; without it the time-namespace check
    refuses; only with the per-row namespace check, the rooting proof and the time-namespace check
    all removed does the copy accept (a control that the case is a real attack);
  * a correctly rooted candidate inside a time namespace of its own is refused;
  * owner-side forged rows (review E3: a local row the proof does not list, an absent row for a
    listed PID) and an analyzer identity that is not the observing process are refused;
  * a process at a sentinel number that carries the sentinel's start time is refused;
  * a sentinel that exits during the proof is refused (as a zombie, and after it is reaped);
  * real PID reuse is refused. The reuse is made in the PRIVATE namespace, by setting that
    namespace's own ns_last_pid; the host counter is never written. The driver checks that the
    host's ns_last_pid only moved forward across the run, through its own children's host PIDs.

Usage on the Spark: python3 -B host_sentinel_namespace_qualification.py > result.json
The exit status is 0 only when every check holds. Standard library only.
"""
import array
import copy
import ctypes
import importlib.util
import json
import os
import pathlib
import signal
import socket
import subprocess
import sys
import time
import traceback

HERE = pathlib.Path(__file__).resolve().parent
CANDIDATE = HERE.parent / 'candidate'
CLONE_NEWNS, CLONE_NEWUSER, CLONE_NEWPID, CLONE_NEWTIME = 0x00020000, 0x10000000, 0x20000000, 0x00000080
MS_NOSUID, MS_NODEV, MS_NOEXEC, MS_BIND, MS_REC, MS_PRIVATE, MNT_DETACH = 2, 4, 8, 0x1000, 0x4000, 1 << 18, 2
PIVOT_ROOT = {"aarch64": 41, "x86_64": 155}[os.uname().machine]
LIBC = ctypes.CDLL(None, use_errno=True)
LIBC.unshare.argtypes = [ctypes.c_int]
LIBC.setns.argtypes = [ctypes.c_int, ctypes.c_int]
LIBC.mount.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_char_p]
LIBC.umount2.argtypes = [ctypes.c_char_p, ctypes.c_int]
LIBC.syscall.restype = ctypes.c_long
EXPECTED_CHECKS = 28
HOST_PID_DRIFT_BOUND = 100000  # ordinary process creation on the host during one run, generously
ALWAYS = 'sentinel_require(True or '
GUARDS = {  # trusted_helper.py text removed from patched copies (control copies only, never loaded by production)
    'ns-row': ['sentinel_require(namespace == own_pid_namespace,'],
    'rooting': ["sentinel_require(reader['readlink']('/proc/self') == str(me),", "sentinel_require(own['Pid'] == me and own['NSpid'] == [me],"],
    'time': ["sentinel_require(view['timeNamespace'] == descriptor['hostTimeNamespace'], 'candidate time"],
}


def checked(value, operation):
    if value < 0:
        number = ctypes.get_errno()
        raise OSError(number, operation + ': ' + os.strerror(number))
    return value


def load(name):
    if str(CANDIDATE) not in sys.path:
        sys.path.insert(0, str(CANDIDATE))
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, CANDIDATE / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def start_ticks(pid='self'):
    raw = pathlib.Path('/proc/%s/stat' % pid).read_text()
    return int(raw[raw.rindex(')') + 2:].split()[19])


def write_all(fd, data):
    while data:
        data = data[os.write(fd, data):]


def read_all(fd):
    parts = []
    while True:
        part = os.read(fd, 65536)
        if not part:
            return b''.join(parts)
        parts.append(part)


def in_child(operation):
    """Run operation in a forked child (the first process inside any PID or time namespace joined or
    made for children); return its JSON result."""
    read_end, write_end = os.pipe()
    child = os.fork()
    if child == 0:
        os.close(read_end)
        try:
            out = operation()
        except BaseException:
            out = {'error': traceback.format_exc()}
        write_all(write_end, json.dumps(out, default=repr).encode())
        os._exit(0)
    os.close(write_end)
    data = read_all(read_end)
    os.close(read_end)
    os.waitpid(child, 0)
    return json.loads(data)


def set_time_namespace(offset_seconds):
    """A time namespace for this process's future children, its boottime shifted (start times move with it)."""
    checked(LIBC.unshare(CLONE_NEWTIME), 'unshare time namespace')
    with open('/proc/self/timens_offsets', 'w') as handle:
        handle.write('boottime %d 0\n' % offset_seconds)


def attempt_with(module, operation):
    try:
        return {'accepted': operation()}
    except module.SentinelRefusal as exc:
        return {'refused': str(exc)}
    except BaseException as exc:
        return {'otherError': type(exc).__name__ + ': ' + str(exc)}


def patched_helper(removed):
    """A private copy of trusted_helper with the named guards made vacuous (controls only)."""
    import types
    text = (CANDIDATE / 'trusted_helper.py').read_text()
    for guard in removed:
        for anchor in GUARDS[guard]:
            if text.count(anchor) != 1:
                raise RuntimeError('guard anchor is not unique: ' + anchor)
            text = text.replace(anchor, ALWAYS + anchor[len('sentinel_require('):])
    module = types.ModuleType('patched_trusted_helper_' + '_'.join(removed))
    exec(compile(text, 'patched trusted_helper (' + ', '.join(removed) + ')', 'exec'), module.__dict__)
    return module


# --- Stand-in: a process placed in (or wrongly outside) the candidate's namespaces ----------------

def standin(mode, user_fd, mnt_fd, pid_fd):
    helper = load('trusted_helper')
    analyzer = load('analyzer_cpu')
    request = json.loads(sys.stdin.read())
    if mode in ('nested', 'pid-only'):
        checked(LIBC.setns(user_fd, CLONE_NEWUSER), 'stand-in setns user')
        if mode == 'nested':
            checked(LIBC.setns(mnt_fd, CLONE_NEWNS), 'stand-in setns mnt')
            os.chdir('/')
        checked(LIBC.setns(pid_fd, CLONE_NEWPID), 'stand-in setns pid')
    for fd in (user_fd, mnt_fd, pid_fd):
        os.close(fd)
    read_end, write_end = os.pipe()
    child = os.fork()  # the first process that is actually inside the joined PID namespace
    if child == 0:
        os.close(read_end)
        try:
            out = standin_checks(mode, helper, analyzer, request['descriptor'], request['nestedPidNamespace'])
        except BaseException:
            out = {'error': traceback.format_exc()}
        write_all(write_end, json.dumps(out).encode())
        os._exit(0)
    os.close(write_end)
    data = read_all(read_end)
    os.waitpid(child, 0)
    sys.stdout.write(data.decode())
    return 0


def standin_checks(mode, helper, analyzer, descriptor, nested):
    def attempt(operation):
        try:
            return {'accepted': operation()}
        except (helper.SentinelRefusal, analyzer.Refusal) as exc:
            return {'refused': str(exc), 'refusal': type(exc).__name__}
    own = os.readlink('/proc/self/ns/pid')
    status = helper.parse_proc_status(pathlib.Path('/proc/self/status').read_text())
    config = {'hostSentinels': descriptor, 'hostSentinelPids': helper.sentinel_pids(descriptor), 'namespaces': {'pid': own}}
    checks = {
        'observe': attempt(lambda: helper.observe_sentinels(descriptor, own, helper.sentinel_proc_reader())),
        'analyzerConfig': attempt(lambda: analyzer.check_host_sentinel_config(config, helper) or 'accepted'),
        'analyzerObserve': attempt(lambda: analyzer.observe_host_sentinels(config, own, helper)),
    }
    if mode == 'host':
        checks['observeClaimingNested'] = attempt(lambda: helper.observe_sentinels(descriptor, nested, helper.sentinel_proc_reader()))
    if mode == 'nested':
        forged = copy.deepcopy(descriptor)
        for row in forged['sentinels']:
            if row['pid'] == os.getpid():
                row['startTicks'] = start_ticks()  # the sentinel "is" this very process
        checks['observeForgedIdentity'] = attempt(lambda: helper.observe_sentinels(forged, own, helper.sentinel_proc_reader()))

        def in_own_time_namespace():  # rooted correctly, but reading start times through its own offset
            set_time_namespace(1000)
            return in_child(lambda: {'timeNamespace': os.readlink('/proc/self/ns/time'),
                                     'observe': attempt(lambda: helper.observe_sentinels(descriptor, own, helper.sentinel_proc_reader())),
                                     'analyzerObserve': attempt(lambda: analyzer.observe_host_sentinels(config, own, helper))})
        checks['inOwnTimeNamespace'] = in_child(in_own_time_namespace)
    # startTicks: this process's own reading, made in the owner's time namespace (it has exited by
    # the time the owner checks the rows; production reads the live analyzer from the host side).
    return {'mode': mode, 'pid': os.getpid(), 'NSpid': status['NSpid'], 'pidNamespace': own, 'startTicks': start_ticks(),
            'timeNamespace': os.readlink('/proc/self/ns/time'),
            'apparmor': pathlib.Path('/proc/self/attr/current').read_text().strip(), 'checks': checks}


# --- Owner: PID 2 of the private outer namespace ---------------------------------------------------

class Owner:
    def __init__(self, report):
        self.report = report
        self.proc_cpu = load('proc_cpu')
        self.helper = self.proc_cpu.trusted_helper
        self.channels = {}
        self.processes = {}

    def check(self, name, ok, **detail):
        self.report['checks'].append({'check': name, 'pass': bool(ok), **detail})

    def refused(self, name, operation, fragment):
        try:
            value = operation()
        except (self.helper.SentinelRefusal, RuntimeError) as exc:
            self.check(name, fragment in str(exc), refused=str(exc), expected=fragment)
        else:
            self.check(name, False, accepted=repr(value)[:400], expected=fragment)

    def expect(self, role, required, allowed=()):
        """Events on role's channel until every required stage (repeats counted) was seen."""
        wanted = {}
        for stage in required:
            wanted[stage] = wanted.get(stage, 0) + 1
        seen = {}
        while any(len(seen.get(stage, [])) < count for stage, count in wanted.items()):
            event, cred = self.proc_cpu.receive(self.channels[role])
            stage = event['stage']
            if stage == 'setup-failed':
                raise RuntimeError('setup failed in ' + role + ': ' + json.dumps(event)[:3000])
            if stage not in wanted and stage not in allowed:
                raise RuntimeError('unexpected ' + role + ' event: ' + stage)
            seen.setdefault(stage, []).append((event, cred))
        return seen

    def spawn(self, role, channel_key, analyzer_fd=None):
        a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        a.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
        a.settimeout(20)
        if role == 'helper':
            b.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
        args = [sys.executable, '-I', '-B', str(CANDIDATE / 'proc_cpu.py'), '--' + role, str(b.fileno()), str(os.getpid())]
        fds = (b.fileno(),)
        if analyzer_fd is not None:
            args.append(str(analyzer_fd))
            fds += (analyzer_fd,)
        try:
            self.processes[channel_key] = subprocess.Popen(args, pass_fds=fds, stdin=subprocess.DEVNULL)
        finally:
            b.close()
        self.channels[channel_key] = a
        return self.processes[channel_key]

    def namespace_pins(self, pid):
        fds, pins = [], []
        try:
            for name in ('user', 'mnt', 'net', 'ipc', 'pid'):
                fd = os.open('/proc/%d/ns/%s' % (pid, name), os.O_RDONLY | os.O_CLOEXEC)
                fds.append(fd)
                info = os.fstat(fd)
                pins.append({'name': name, 'device': info.st_dev, 'inode': info.st_ino, 'link': os.readlink('/proc/self/fd/%d' % fd)})
        except BaseException:
            for fd in fds:
                os.close(fd)
            raise
        return fds, pins

    def send_bundle(self, key, descriptor, bootstrap_pid, init_pid):
        fds, pins = self.namespace_pins(init_pid)
        try:
            bundle = {'schema': self.helper.BUNDLE_SCHEMA, 'namespaces': pins,
                      'target': {'bootstrapHostPid': bootstrap_pid, 'initHostPid': init_pid}, 'hostSentinels': descriptor}
            raw = json.dumps(bundle).encode()
            sent = self.channels[key].sendmsg([raw], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array('i', fds))])
            if sent != len(raw):
                raise RuntimeError('short bundle send')
        finally:
            for fd in fds:
                os.close(fd)

    def run_standin(self, mode, init_pid, descriptor, nested):
        fds = [os.open('/proc/%d/ns/%s' % (init_pid, name), os.O_RDONLY | os.O_CLOEXEC) for name in ('user', 'mnt', 'pid')]
        try:
            run = subprocess.run([sys.executable, '-I', '-B', str(pathlib.Path(__file__).resolve()), '--standin', mode, *map(str, fds)],
                                 pass_fds=fds, input=json.dumps({'descriptor': descriptor, 'nestedPidNamespace': nested}),
                                 capture_output=True, text=True, timeout=60)
        finally:
            for fd in fds:
                os.close(fd)
        if run.returncode != 0 or not run.stdout:
            raise RuntimeError('stand-in ' + mode + ' failed: ' + run.stderr[-3000:])
        out = json.loads(run.stdout)
        if 'error' in out:
            raise RuntimeError('stand-in ' + mode + ' error: ' + out['error'])
        self.report['standins'][mode] = out
        return out

    def run(self):
        pc, helper, report = self.proc_cpu, self.helper, self.report
        owner_ns = os.readlink('/proc/self/ns/pid')
        report['facts'].update(ownerPid=os.getpid(), ownerPidNamespace=owner_ns, ownerApparmor=pathlib.Path('/proc/self/attr/current').read_text().strip())
        self.check('fresh-boot analogue: the owner is PID 2 of a private namespace with its own proc',
                   os.getpid() == 2 and owner_ns != report['facts']['driverPidNamespace'], ownerPid=os.getpid())

        analyzer_parent, analyzer_client = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        try:
            bootstrap = self.spawn('bootstrap', 'bootstrap', analyzer_client.fileno())
        finally:
            analyzer_client.close()
        helper_process = self.spawn('helper', 'helper')
        self.expect('bootstrap', ['bootstrap-before-unshare'])
        self.expect('helper', ['helper-ready'])
        anchors = {'bootstrap': pc.identity(bootstrap.pid), 'helper': pc.identity(helper_process.pid)}
        descriptor = pc.pin_host_sentinels(bootstrap.pid, helper_process.pid, anchors)
        report['facts']['hostSentinels'] = descriptor
        pids = helper.sentinel_pids(descriptor)
        self.check('low PIDs are pinned by identity (each below the retired 65536 floor)',
                   pids == [2, 3, 4] and all(pid < 65536 for pid in pids), pids=pids)

        self.channels['bootstrap'].send(b'S')
        self.expect('bootstrap', ['namespace-pending'])
        self.channels['bootstrap'].send(b'F')
        seen = self.expect('bootstrap', ['init-forked', 'init-ready-unmapped'])
        init_pid = seen['init-ready-unmapped'][0][1]['hostPid']
        procfd = os.open('/proc/%d' % bootstrap.pid, os.O_PATH | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
        try:
            pc.write_maps(procfd, [], os.getpid(), bootstrap.pid)
        finally:
            os.close(procfd)
        self.channels['bootstrap'].send(b'M')
        self.expect('bootstrap', ['init-mapping-verified'])
        init_identity = pc.identity(init_pid, 'child-exists')
        nested = init_identity['namespaces']['pid']
        report['facts'].update(initOuterPid=init_pid, nestedPidNamespace=nested, initNSpid=init_identity['NSpid'])

        # Negative control: the real helper refuses a forged pin before it joins any namespace.
        forger = self.spawn('helper', 'forged-helper')
        self.expect('forged-helper', ['helper-ready'])
        forged = copy.deepcopy(descriptor)
        forged['sentinels'][2] = {'role': 'helper', 'pid': forger.pid, 'startTicks': start_ticks(forger.pid)}
        forged['sentinels'][0]['startTicks'] += 1
        self.send_bundle('forged-helper', forged, bootstrap.pid, init_pid)
        event, _ = pc.receive(self.channels['forged-helper'])
        self.check('negative: the real helper refuses a forged owner identity before setns',
                   event['stage'] == 'setup-failed' and event.get('operation') == 'receive-namespace-bundle' and
                   'now names another process: owner' in event.get('error', ''), event={k: event.get(k) for k in ('stage', 'operation', 'error')})
        forger.wait(timeout=10)

        # The production path, with the real helper.
        self.send_bundle('helper', descriptor, bootstrap.pid, init_pid)
        seen = self.expect('helper', ['helper-bundle-verified'] + ['helper-namespace-joined'] * 5 + ['helper-forked', 'proc-mounter-ready'])
        self.check('positive: the real helper identified the low-PID sentinels itself and joined the namespaces',
                   len(seen['helper-namespace-joined']) == 5)
        mounter_pid = seen['proc-mounter-ready'][0][1]['hostPid']
        mounter = pc.identity(mounter_pid, 'child-exists')
        self.channels['helper'].send(b'P')
        seen = self.expect('helper', ['proc-mounted'], allowed=('setup-operation-begin', 'setup-operation-end'))
        proof = seen['proc-mounted'][0][0]['proof']
        rows = proof['hostSentinels']
        live = pc.confirm_proc_proof(proof, mounter, init_identity, descriptor, 'unconfined', [1, mounter['NSpid'][-1]])
        self.check('positive: the mounter proof (local PID 2 = the owner\'s number) is accepted by the owner',
                   mounter['NSpid'][-1] == 2 and [r['disposition'] for r in rows] == ['namespace-local-distinct', 'absent', 'absent']
                   and rows[0]['local']['NSpid'] == [2] and rows[0]['local']['pidNamespace'] == nested and
                   rows[0]['local']['startTicks'] == mounter['startTicks'] and len(live) == 3,
                   rows=rows, mounterNSpid=mounter['NSpid'], mounterStartTicks=mounter['startTicks'], apparmor=proof['apparmor'])
        # Review E3: rows that satisfy observe's own rules but contradict this proof's facts.
        forged = copy.deepcopy(proof)
        forged['hostSentinels'][2].update(disposition='namespace-local-distinct', statErrno=None, statusReadErrno=None, exeReadlinkErrno=None,
                                          local={'startTicks': 1, 'NSpid': [forged['hostSentinels'][2]['pid']], 'pidNamespace': nested})
        self.refused('negative: the owner refuses a local row for a PID the fresh proc does not list (review F1)',
                     lambda: pc.confirm_proc_proof(forged, mounter, init_identity, descriptor, 'unconfined', [1, mounter['NSpid'][-1]]),
                     'namespace-local host sentinel row is not a process the owner identified: helper')
        forged = copy.deepcopy(proof)
        forged['hostSentinels'][0].update(disposition='absent', statErrno=2, statusReadErrno=2, exeReadlinkErrno=2, local=None)
        self.refused('negative: the owner refuses an absent row for a PID the fresh proc lists (review F2)',
                     lambda: pc.confirm_proc_proof(forged, mounter, init_identity, descriptor, 'unconfined', [1, mounter['NSpid'][-1]]),
                     'absent host sentinel row names a PID listed in the same fresh proc: owner')

        self.channels['bootstrap'].send(json.dumps({'gate': 'verify-proc', 'hostSentinels': descriptor}).encode())
        seen = self.expect('bootstrap', ['init-proc-verified'])
        init_proof = seen['init-proc-verified'][0][0]['proof']
        current = pc.identity(init_pid, 'child-exists')
        mounter_local = {mounter['NSpid'][-1]: mounter['startTicks']}
        live = pc.confirm_proc_proof(init_proof, current, init_identity, descriptor, 'unprivileged_userns (enforce)', [1, mounter['NSpid'][-1]],
                                     local_starts=mounter_local)
        self.check('positive: the confined PID1 proof is accepted by the owner (its local row is the mounter, as the owner read it)',
                   [r['disposition'] for r in init_proof['hostSentinels']] == ['namespace-local-distinct', 'absent', 'absent'] and len(live) == 3,
                   rows=init_proof['hostSentinels'], apparmor=init_proof['apparmor'])

        self.channels['helper'].send(b'X')
        self.expect('helper', ['helper-wait'])
        helper_process.wait(timeout=10)
        report['facts']['helperReturnCode'] = helper_process.returncode

        # Analyzer time: the helper is reaped; a stand-in at local PID 3 carries the bootstrap's number.
        out = self.run_standin('nested', init_pid, descriptor, nested)
        checks = out['checks']
        analyzer_rows = checks['analyzerObserve'].get('accepted')
        self.check('positive: at local PID 3 the analyzer accepts its config and observes the bootstrap number as itself',
                   out['NSpid'] == [3] and out['pidNamespace'] == nested and checks['analyzerConfig'] == {'accepted': 'accepted'} and
                   analyzer_rows is not None and [r['disposition'] for r in analyzer_rows] == ['absent', 'namespace-local-distinct', 'absent'],
                   standin={k: out[k] for k in ('pid', 'NSpid', 'apparmor')}, rows=analyzer_rows)
        event = {'hostSentinelSchema': helper.SENTINEL_SCHEMA, 'hostSentinels': analyzer_rows}
        analyzer_identity = {'NSpid': out['NSpid'], 'startTicks': out['startTicks'], 'namespaces': {'pid': nested}}
        live = pc.confirm_analyzer_sentinels(event, descriptor, analyzer_identity, True)
        self.check('positive: the owner accepts the analyzer rows with the owner and bootstrap alive',
                   [r['role'] for r in live] == ['owner', 'bootstrap'] and analyzer_rows[1]['local']['startTicks'] == out['startTicks'], live=live)
        self.refused('negative: the owner refuses an analyzer local row that is not the analyzer itself',
                     lambda: pc.confirm_analyzer_sentinels(event, descriptor, {**analyzer_identity, 'startTicks': mounter['startTicks']}, True),
                     'namespace-local host sentinel row is not a process the owner identified: bootstrap')
        self.check('negative: a process at a sentinel number carrying the sentinel start time is refused',
                   'carries the sentinel identity: bootstrap' in checks['observeForgedIdentity'].get('refused', ''),
                   result=checks['observeForgedIdentity'])
        timed = checks['inOwnTimeNamespace']
        reason = 'candidate time namespace differs from the host sentinel pin'
        self.check('negative: a correctly rooted candidate reading from a time namespace of its own is refused',
                   timed.get('timeNamespace') not in (None, out['timeNamespace']) and reason in timed.get('observe', {}).get('refused', '') and
                   'host PID visible in fresh proc or its identity unproven: ' + reason in timed.get('analyzerObserve', {}).get('refused', ''),
                   result=timed)

        out = self.run_standin('host', init_pid, descriptor, nested)
        checks = out['checks']
        self.check('negative: a candidate left in the owner PID namespace is refused',
                   'candidate shares the host PID namespace' in checks['observe'].get('refused', '') and
                   'candidate shares the host PID namespace' in checks['analyzerObserve'].get('refused', ''), result=checks)
        self.check('negative: the analyzer refuses a config whose private namespace is the host one',
                   'private PID namespace is the host PID namespace' in checks['analyzerConfig'].get('refused', ''), result=checks['analyzerConfig'])
        self.check('negative: claiming the private namespace from the host one is refused',
                   'candidate PID namespace differs from its pin' in checks['observeClaimingNested'].get('refused', ''),
                   result=checks['observeClaimingNested'])

        out = self.run_standin('pid-only', init_pid, descriptor, nested)
        checks = out['checks']
        reason = 'proc is not rooted at the observer PID namespace'
        self.check('negative: a private PID namespace that still sees the owner proc is refused (its proc is not rooted there)',
                   out['pidNamespace'] == nested and reason in checks['observe'].get('refused', '') and
                   'host PID visible in fresh proc or its identity unproven: ' + reason in checks['analyzerObserve'].get('refused', ''),
                   result=checks, NSpid=out['NSpid'])
        self.same_user_namespace_reader(init_pid, descriptor, nested)

        # A sentinel that exits during the proof, then real PID reuse in the private namespace.
        bootstrap.send_signal(signal.SIGKILL)
        deadline = time.monotonic() + 5
        while pathlib.Path('/proc/%d/stat' % bootstrap.pid).read_text().split(') ')[-1][0] != 'Z':
            if time.monotonic() > deadline:
                raise RuntimeError('bootstrap never became a zombie')
            time.sleep(.01)
        self.refused('negative: a sentinel that exited (zombie) during the proof is refused',
                     lambda: pc.confirm_analyzer_sentinels(event, descriptor, analyzer_identity, True),
                     'exited during the proof: bootstrap')
        bootstrap.wait(timeout=10)
        self.refused('negative: a sentinel that exited (reaped) during the proof is refused',
                     lambda: pc.confirm_analyzer_sentinels(event, descriptor, analyzer_identity, True),
                     'exited during the proof: bootstrap')
        with open('/proc/sys/kernel/ns_last_pid', 'w') as handle:  # this private namespace's own counter
            handle.write(str(bootstrap.pid - 1))
        reuser = subprocess.Popen([sys.executable, '-I', '-c', 'import time; time.sleep(30)'])
        self.processes['reuser'] = reuser
        report['facts']['reuse'] = {'sentinelPid': bootstrap.pid, 'reusedPid': reuser.pid}
        self.check('reuse: a new process received the dead bootstrap\'s PID', reuser.pid == bootstrap.pid, reusedPid=reuser.pid)
        self.refused('negative: real PID reuse is refused (the number now names another process)',
                     lambda: helper.confirm_sentinels_live(descriptor, helper.sentinel_proc_reader(), ('owner', 'bootstrap')),
                     'now names another process: bootstrap')
        self.refused('negative: the owner refuses the analyzer proof after the reuse',
                     lambda: pc.confirm_analyzer_sentinels(event, descriptor, analyzer_identity, True),
                     'now names another process: bootstrap')
        self.check('control: the retired 65536 floor would have refused every sentinel of this run',
                   all(not 65536 <= pid <= 2147483647 for pid in pids), pids=pids)

    def same_user_namespace_reader(self, init_pid, descriptor, nested):
        """Review E2s. A reader forked from the owner keeps the owner's user namespace, credentials and
        proc, so no ptrace check refuses its readings; it joins only the private PID namespace, and its
        child reads the owner's proc, once plainly and once from a +1000 s time namespace."""
        variants = {'real': self.helper, 'no-ns-row': patched_helper(['ns-row']),
                    'no-ns-row-no-rooting': patched_helper(['ns-row', 'rooting']),
                    'no-ns-row-no-rooting-no-time': patched_helper(['ns-row', 'rooting', 'time'])}
        owner_pid = descriptor['sentinels'][0]['pid']
        pid_fd = os.open('/proc/%d/ns/pid' % init_pid, os.O_RDONLY | os.O_CLOEXEC)

        def observe_all():
            own = os.readlink('/proc/self/ns/pid')
            out = {'ownPidNamespace': own, 'selfNSpid': self.helper.parse_proc_status(pathlib.Path('/proc/self/status').read_text())['NSpid'],
                   'ownerStartSeen': start_ticks(owner_pid), 'timeNamespace': os.readlink('/proc/self/ns/time')}
            for name, module in variants.items():
                out[name] = attempt_with(module, lambda module=module: module.observe_sentinels(descriptor, own, module.sentinel_proc_reader()))
            return out

        def joined():
            checked(LIBC.setns(pid_fd, CLONE_NEWPID), 'setns PID namespace only')

            def in_time_namespace():
                set_time_namespace(1000)
                return in_child(observe_all)
            return {'plain': in_child(observe_all), 'timeNamespace': in_child(in_time_namespace)}
        try:
            result = in_child(joined)
        finally:
            os.close(pid_fd)
        self.report['standins']['sameUserNamespace'] = result
        plain, timed = result.get('plain', {}), result.get('timeNamespace', {})
        rooting = 'proc is not rooted at the observer PID namespace'

        def refused(row, name, reason):
            return reason in row.get(name, {}).get('refused', '')
        self.check('negative (E2s): a same-user-namespace reader in the private PID namespace is refused by the rooting proof',
                   plain.get('ownPidNamespace') == nested and len(plain.get('selfNSpid', [])) == 2 and
                   refused(plain, 'real', rooting) and refused(plain, 'no-ns-row', rooting), result=plain)
        self.check('negative (E2s, time namespace): the real proof and the copy without the per-row namespace check both refuse',
                   timed.get('ownerStartSeen') != descriptor['sentinels'][0]['startTicks'] and
                   refused(timed, 'real', rooting) and refused(timed, 'no-ns-row', rooting), result=timed)
        self.check('negative (E2s, time namespace): without the rooting proof too, the time-namespace check refuses',
                   refused(timed, 'no-ns-row-no-rooting', 'candidate time namespace differs from the host sentinel pin'), result=timed)
        accepted = timed.get('no-ns-row-no-rooting-no-time', {}).get('accepted')
        self.check('control (E2s): only with all three guards removed does the copy accept the owner as a local process',
                   accepted is not None and accepted[0]['role'] == 'owner' and accepted[0]['disposition'] == 'namespace-local-distinct',
                   result=timed.get('no-ns-row-no-rooting-no-time'))

    def close(self):
        for channel in self.channels.values():
            channel.close()
        for process in self.processes.values():
            if process.poll() is None:
                process.kill()
            process.wait()


def private_root():
    """A root whose only proc is this namespace's fresh one: production's mount views refuse a
    stacked /proc, and the inherited /proc is locked in place, so the owner pivots into a tmpfs root
    holding recursive binds of what Python and the candidate need."""
    new = '/tmp'
    checked(LIBC.mount(b'tmpfs', new.encode(), b'tmpfs', MS_NOSUID | MS_NODEV, b'mode=0755'), 'private root tmpfs')
    binds = []
    for entry in sorted(os.listdir('/')):
        path = '/' + entry
        if os.path.islink(path):
            os.symlink(os.readlink(path), new + path)
        elif entry in ('usr', 'etc', 'home', 'dev'):
            os.mkdir(new + path)
            checked(LIBC.mount(path.encode(), (new + path).encode(), None, MS_BIND | MS_REC, None), 'bind ' + path)
            binds.append(path)
    for entry in ('proc', 'tmp', 'oldroot'):
        os.mkdir(new + '/' + entry)
    checked(LIBC.mount(b'proc', (new + '/proc').encode(), b'proc', MS_NOSUID | MS_NODEV | MS_NOEXEC, None), 'private fresh proc')
    checked(LIBC.syscall(ctypes.c_long(PIVOT_ROOT), ctypes.c_char_p(new.encode()), ctypes.c_char_p((new + '/oldroot').encode())), 'pivot_root')
    os.chdir('/')
    detached = LIBC.umount2(b'/oldroot', MNT_DETACH) == 0
    return {'binds': binds, 'oldRootDetached': detached, 'detachErrno': None if detached else ctypes.get_errno(),
            'procMounts': [line.split()[4] for line in pathlib.Path('/proc/self/mountinfo').read_text().splitlines() if ' - proc ' in line]}


def owner_main(result_fd, driver_ns):
    report = {'facts': {'driverPidNamespace': driver_ns}, 'checks': [], 'standins': {}}
    owner = None
    try:
        checked(LIBC.mount(None, b'/', None, MS_REC | MS_PRIVATE, None), 'private mount propagation')
        report['facts']['privateRoot'] = private_root()
        owner = Owner(report)
        owner.run()
    except BaseException:
        report['error'] = traceback.format_exc()
    finally:
        if owner is not None:
            try:
                owner.close()
            except BaseException:
                report.setdefault('closeError', traceback.format_exc())
    write_all(result_fd, json.dumps(report).encode())
    return 0


# --- Driver: in the host namespaces ---------------------------------------------------------------

def main():
    if len(sys.argv) == 6 and sys.argv[1] == '--standin':
        return standin(sys.argv[2], *map(int, sys.argv[3:6]))
    if os.getuid() != 1000 or os.getgid() != 1000:
        raise SystemExit('the production maps name uid/gid 1000; run as that user')
    driver_ns = os.readlink('/proc/self/ns/pid')
    host = {'driverPid': os.getpid(), 'driverPidNamespace': driver_ns,
            'bootId': pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
            'nsLastPidBefore': int(pathlib.Path('/proc/sys/kernel/ns_last_pid').read_text())}
    to_outer_r, to_outer_w = os.pipe()
    from_outer_r, from_outer_w = os.pipe()
    creator = os.fork()
    if creator == 0:
        os.close(to_outer_w)
        os.close(from_outer_r)
        try:
            checked(LIBC.unshare(CLONE_NEWUSER | CLONE_NEWPID | CLONE_NEWNS), 'outer unshare')
            write_all(from_outer_w, b'u')
            if os.read(to_outer_r, 1) != b'm':
                os._exit(80)
            init = os.fork()
            if init == 0:  # PID 1 of the private outer namespace; lives until the driver closes the pipe
                os.close(from_outer_w)
                os.read(to_outer_r, 1)
                os._exit(0)
            write_all(from_outer_w, b'%d\n' % init)
            os.close(from_outer_w)
            os.waitpid(init, 0)
            os._exit(0)
        except BaseException:
            traceback.print_exc()
            os._exit(81)
    os.close(to_outer_r)
    os.close(from_outer_w)
    if os.read(from_outer_r, 1) != b'u':
        raise SystemExit('outer namespace was not created')
    for name, value in (('setgroups', 'deny'), ('uid_map', '1000 1000 1'), ('gid_map', '1000 1000 1')):
        fd = os.open('/proc/%d/%s' % (creator, name), os.O_WRONLY | os.O_CLOEXEC)
        try:
            write_all(fd, (value + '\n').encode())
        finally:
            os.close(fd)
    write_all(to_outer_w, b'm')
    outer_init = int(read_all(from_outer_r).decode().strip())
    os.close(from_outer_r)
    result_r, result_w = os.pipe()
    joiner = os.fork()
    if joiner == 0:
        os.close(result_r)
        os.close(to_outer_w)
        try:
            fds = {name: os.open('/proc/%d/ns/%s' % (outer_init, name), os.O_RDONLY | os.O_CLOEXEC) for name in ('user', 'mnt', 'pid')}
            checked(LIBC.setns(fds['user'], CLONE_NEWUSER), 'join outer user namespace')
            checked(LIBC.setns(fds['mnt'], CLONE_NEWNS), 'join outer mount namespace')
            os.chdir('/')
            checked(LIBC.setns(fds['pid'], CLONE_NEWPID), 'join outer PID namespace')
            for fd in fds.values():
                os.close(fd)
            owner = os.fork()
            if owner == 0:
                os._exit(owner_main(result_w, driver_ns))
            os.close(result_w)
            _, status = os.waitpid(owner, 0)
            os._exit(os.waitstatus_to_exitcode(status) & 0x7f)
        except BaseException:
            traceback.print_exc()
            os._exit(82)
    os.close(result_w)
    raw = read_all(result_r)
    os.close(result_r)
    _, joiner_status = os.waitpid(joiner, 0)
    os.close(to_outer_w)  # ends the outer PID 1 and with it the private namespaces
    _, creator_status = os.waitpid(creator, 0)
    report = json.loads(raw) if raw else {'error': 'owner wrote no report', 'checks': []}
    host['nsLastPidAfter'] = int(pathlib.Path('/proc/sys/kernel/ns_last_pid').read_text())
    host['driverChildren'] = {'creator': creator, 'joiner': joiner}
    report['host'] = host
    # The host counter is only read here. Across the run it may only have moved forward by ordinary
    # process creation: past this driver's own children, and by no more than a generous bound. A
    # write (backwards, or a jump) fails this check; so would a PID wrap during the run (rerun then).
    drift = host['nsLastPidAfter'] - host['nsLastPidBefore']
    report['checks'].append({'check': 'control: the host ns_last_pid moved only forward, by ordinary process creation',
                             'pass': host['nsLastPidBefore'] < creator < joiner <= host['nsLastPidAfter'] and 0 < drift <= HOST_PID_DRIFT_BOUND,
                             'nsLastPidBefore': host['nsLastPidBefore'], 'nsLastPidAfter': host['nsLastPidAfter'], 'drift': drift,
                             'driverChildren': host['driverChildren'], 'bound': HOST_PID_DRIFT_BOUND})
    report['exit'] = {'joiner': os.waitstatus_to_exitcode(joiner_status), 'creator': os.waitstatus_to_exitcode(creator_status)}
    failed = [row['check'] for row in report['checks'] if not row['pass']]
    report['summary'] = {'checks': len(report['checks']), 'passed': len(report['checks']) - len(failed), 'failed': failed,
                         'expectedChecks': EXPECTED_CHECKS}
    report['pass'] = ('error' not in report and not failed and len(report['checks']) == EXPECTED_CHECKS and
                      report['exit'] == {'joiner': 0, 'creator': 0})
    print(json.dumps(report, indent=1, sort_keys=True))
    return 0 if report['pass'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
