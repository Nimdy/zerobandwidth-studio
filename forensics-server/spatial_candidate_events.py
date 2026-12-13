"""Authenticated candidate lifecycle extracted for the existing Runner owner.

This generator creates no scope, polls no HTTP endpoint, admits no job, runs no
CPU diagnostic stimulus, and has no watchdog. Runner advances it between its
existing cancellation/resource checks. Candidate helper verifiers remain in the
closed pinned bundle. Direct waits use Runner-owned wait4 wrappers.
"""

def events(owner):
    """One bounded tick at a time; scope admission and monitoring belong to Runner."""
    import final_image, trace_attach, private_evidence, final_filter_witness
    import socket_sentinel, broker_session, broker_candidate, broker_controls
    label = owner.label
    root_evidence = None
    case_evidence = None
    artifact_evidence = None
    ipc_enabled = False
    standard_ipc_enabled = False
    diagnostic_mode = 'cuda-bootstrap'
    report = owner.report
    outcome_stage = 'analyzer-spatial-result' if report.get('purpose') == 'spatial-workload/v1' else 'analyzer-cuda-result'
    root_evidence = private_evidence.PrivateDirectory.open_existing(ROOT)
    case_evidence = root_evidence.create_directory(label)
    work = case_evidence.path
    unit = owner.scope_unit
    report['evidenceDirectory'] = case_evidence.snapshot()
    host_before = host_mount_snapshot()
    report['hostMountBefore'] = host_before
    channels = {}
    processes = {}
    files = []
    pidfds = {}
    procfd = None
    analyzer_client = None
    analyzer_inner = None
    late_trace = None
    comm_session = None
    ipc_fixture = None
    ipc_phase = None
    standard_ipc_state = None
    standard_ipc_phase = None
    phase = 'spawning'
    group = None
    scopeCreated = False
    ready = set()
    closed = set()
    initForkedHost = None
    helperForkedHost = None
    pendingFailure = None
    stopSampling = False
    deadline = owner.deadline

    def alive_pinned():
        return [pid for pid, fd in pidfds.items() if not select.select([fd], [], [], 0)[0]]

    def pin(pid):
        if pid not in pidfds:
            pidfds[pid] = os.pidfd_open(pid)

    def record_sentinel_liveness(stage, children, rows):
        return record_host_sentinel_liveness(report, pidfds, processes, stage, children, rows)

    def exact_host_mounts(stage):
        observed = host_mount_snapshot()
        report.setdefault('hostMountChecks', []).append({'stage': stage, **observed})
        if observed != host_before:
            raise RuntimeError('host mount table or namespace changed at ' + stage)

    def send_bundle(init_identity):
        fds = []
        pins = []
        try:
            for name in ['user', 'mnt', 'net', 'ipc', 'pid']:
                fd = os.open('/proc/' + str(init_identity['hostPid']) + '/ns/' + name, os.O_RDONLY | os.O_CLOEXEC)
                fds.append(fd)
                st = os.fstat(fd)
                link = os.readlink('/proc/self/fd/' + str(fd))
                if link != init_identity['namespaces'][name]:
                    raise RuntimeError('namespace FD pin mismatch')
                pins.append({'name': name, 'device': st.st_dev, 'inode': st.st_ino, 'link': link})
            current = identity(init_identity['hostPid'], 'child-exists')
            if current['startTicks'] != init_identity['startTicks'] or current['namespaces'] != init_identity['namespaces'] or select.select([pidfds[init_identity['hostPid']]], [], [], 0)[0]:
                raise RuntimeError('init lost before namespace handoff')
            bundle = {'schema': 'f5-trusted-proc-helper-bundle/v2', 'namespaces': pins, 'target': {'bootstrapHostPid': processes['bootstrap'].pid, 'initHostPid': init_identity['hostPid']}, 'hostSentinels': report['hostSentinelIdentity']}
            report['namespaceBundle'] = bundle
            raw = json.dumps(bundle).encode()
            sent = channels['helper'].sendmsg([raw], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array('i', fds))])
            if sent != len(raw):
                raise RuntimeError('short namespace bundle send')
        finally:
            for fd in fds:
                os.close(fd)
            report['ownerNamespaceFdsClosed'] = True

    def external_filter_capture(witness_phase, event, validate_notification):
        saved = report['analyzerIdentity']
        boundary = report.get('analyzerBoundary')
        if phase != 'analyzer-released' or boundary is None:
            raise RuntimeError('external final filter witness before boundary release')
        if identity(saved['hostPid'], 'child-exists') != saved or select.select([pidfds[saved['hostPid']]], [], [], 0)[0]:
            raise RuntimeError('external final filter witness lost analyzer')
        protected = {k: saved[k] for k in ['hostPid', 'startTicks', 'namespaces', 'scope']}
        protected['procInode'] = comm_session.broker.identity['procInode']
        source = ROOT / 'candidate_filter.py'
        file_stat = source.stat(follow_symlinks=False)
        source_pin = {'path': str(source), 'device': file_stat.st_dev, 'inode': file_stat.st_ino, 'byteLength': file_stat.st_size}
        return final_filter_witness.capture(analyzer_identity=protected, analyzer_pidfd=pidfds[saved['hostPid']], prefilter_status=boundary['hostStatus'], filter_source=source_pin, expected_filter_sha256=config['sourceHashes']['candidate_filter.py'], phase=witness_phase, notification=event, validate_notification=validate_notification)
    try:
        analyzer_parent, analyzer_client = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        analyzer_parent.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
        analyzer_parent.settimeout(0.5)
        channels['analyzer'] = analyzer_parent
        analyzer_transport_fd = analyzer_client.fileno()
        control_socket_type = analyzer_client.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE)
        if analyzer_client.family != socket.AF_UNIX or control_socket_type != socket.SOCK_SEQPACKET:
            raise RuntimeError('unexpected owner control socket type')
        for role in ['bootstrap', 'helper']:
            a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
            a.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
            a.settimeout(0.5)
            if role == 'helper':
                b.setsockopt(socket.SOL_SOCKET, socket.SO_PASSCRED, 1)
            channels[role] = a

            def evidence_log(name):
                fd = case_evidence.create_file(name, append=True, access=os.O_WRONLY)
                try:
                    return os.fdopen(fd, 'wb', buffering=0)
                except BaseException:
                    os.close(fd)
                    raise
            out = evidence_log(role + '.stdout')
            files.append(out)
            err = evidence_log(role + '.stderr')
            files.append(err)
            args = [sys.executable, '-I', '-B', str(ROOT / 'candidate_entry.py'), '--' + role, str(b.fileno()), str(os.getpid())]
            passfds = (b.fileno(),)
            if role == 'bootstrap':
                args.append(str(analyzer_transport_fd))
                passfds += (analyzer_transport_fd,)
            try:
                child = owner.spawn(role, args, pass_fds=passfds, stdin=subprocess.DEVNULL, stdout=out, stderr=err)
            finally:
                b.close()
            processes[role] = child
            pin(child.pid)
            report[role + 'HostPid'] = child.pid
            if role == 'bootstrap':
                analyzer_client.close()
                analyzer_client = None
        bootstrap_process = processes['bootstrap']
        helper_process = processes['helper']
        procfd = os.open('/proc/' + str(bootstrap_process.pid), os.O_PATH | os.O_DIRECTORY | os.O_CLOEXEC | os.O_NOFOLLOW)
        anchor = identity(bootstrap_process.pid)
        helper_anchor = identity(helper_process.pid)
        report['bootstrapInitialIdentity'] = anchor
        report['helperInitialIdentity'] = helper_anchor
        report['hostSentinelPids'] = [os.getpid(), bootstrap_process.pid, helper_process.pid]
        # Identity, not magnitude (f5-host-sentinel-identity/v1): pinned while all three are alive;
        # both children are unreaped and pidfd-pinned, so their numbers cannot be reused meanwhile.
        report['hostSentinelIdentity'] = pin_host_sentinels(bootstrap_process.pid, helper_process.pid, {'bootstrap': anchor, 'helper': helper_anchor})
        if trusted_helper.sentinel_pids(report['hostSentinelIdentity']) != report['hostSentinelPids'] or select.select([pidfds[bootstrap_process.pid], pidfds[helper_process.pid]], [], [], 0)[0]:
            raise RuntimeError('host sentinel lost while it was pinned')
        phase = 'spawned'
        owner.processes = processes
        while len(closed) < len(channels):
            owner.phase = phase
            yield {'kind': 'tick', 'phase': phase}
            if time.monotonic() > deadline:
                raise TimeoutError('owner setup deadline')
            if comm_session is not None:
                health = comm_session.proof()
                report['brokerSession'] = health
                if health.get('broker', {}).get('error') or health.get('startFailure') or health.get('errors'):
                    raise RuntimeError('thread-name broker supervision failed')
            selected = select.select([sock for role, sock in channels.items() if role not in closed], [], [], 0.01)[0]
            for channel in selected:
                role = next((k for k, sock in channels.items() if sock is channel))
                if role == 'analyzer' and phase == 'analyzer-image' and (comm_session is None):
                    current = identity(report['analyzerIdentity']['hostPid'], 'child-exists')
                    if current != report['analyzerIdentity'] or select.select([pidfds[current['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('analyzer identity lost before broker handoff')
                    pidns = next((row for row in report['namespaceBundle']['namespaces'] if row['name'] == 'pid'))
                    authority = {'hostPid': current['hostPid'], 'startTicks': current['startTicks'], 'uid': 1000, 'gid': 1000, 'scopePath': group, 'pidNamespace': {'device': pidns['device'], 'inode': pidns['inode']}, 'innerTgid': current['NSpid'][-1]}
                    try:
                        comm_session = owner.start_broker(channel, analyzer_identity=authority, analyzer_pidfd=pidfds[current['hostPid']], broker_module=broker_candidate, session_module=broker_session, namespaces=config['namespaces'], source_hashes=config['sourceHashes'], final_filter_witness=external_filter_capture, timeout=3.0)
                    except broker_session.SessionError as exc:
                        comm_session = exc.session
                        report['brokerSession'] = exc.evidence
                        raise
                    report['brokerAuthority'] = authority
                    report['brokerSession'] = comm_session.proof()
                    report['events'].append({'stage': 'analyzer-broker-listener', 'channel': 'analyzer', 'verifiedTransfer': report['brokerSession']['transfer']})
                    raw = json.dumps(comm_session.ready_ack).encode()
                    if channel.send(raw) != len(raw):
                        raise RuntimeError('short broker-ready acknowledgment')
                    report['brokerReadyAcknowledged'] = True
                    continue
                try:
                    event, cred = receive(channel)
                except EOFError:
                    closed.add(role)
                    continue
                event['senderCredentials'] = cred
                event['channel'] = role
                report['events'].append(event)
                stage = event['stage']
                if stage in ['bootstrap-before-unshare', 'helper-ready']:
                    expected = 'bootstrap' if stage == 'bootstrap-before-unshare' else 'helper'
                    if phase != 'spawned' or role != expected or cred['hostPid'] != processes[expected].pid or (expected in ready):
                        raise RuntimeError('wrong initial sender/phase')
                    proof = event['proof']
                    if proof['affinity'] != owner.initial_affinity or proof['status']['NoNewPrivs'] != '1' or proof['apparmor'] != 'unconfined':
                        raise RuntimeError('initial setup role not bounded/unconfined')
                    if proof['status']['CapEff'] != '0000000000000000':
                        raise RuntimeError('unexpected initial host capability')
                    if expected == 'bootstrap' and report.get('purpose') in ('spatial-workload/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
                        owner.verify_scene_limits('bootstrap', event, cred['hostPid'])
                    ready.add(expected)
                    report[expected + 'InitialProof'] = proof
                    if expected == 'bootstrap':
                        initial_fds = host_fd_inventory(bootstrap_process.pid)
                        for row in initial_fds:
                            info = pathlib.Path('/proc/' + str(bootstrap_process.pid) + '/fdinfo/' + str(row['fd'])).read_text()
                            fields = dict((line.split(':', 1) for line in info.splitlines()))
                            row['mountId'] = int(fields['mnt_id'].strip())
                            row['fdinfoFlags'] = int(fields['flags'].strip(), 8)
                            observed = os.stat('/proc/' + str(bootstrap_process.pid) + '/fd/' + str(row['fd']))
                            row['rdevMajor'] = os.major(observed.st_rdev)
                            row['rdevMinor'] = os.minor(observed.st_rdev)
                            row['socketType'] = control_socket_type if row['fd'] == analyzer_transport_fd else None
                            row['purpose'] = {0: 'stdin: subprocess.DEVNULL opened by host harness', 1: 'stdout: host-created private evidence log', 2: 'stderr: host-created private evidence log', analyzer_transport_fd: 'dedicated analyzer setup channel; must close before final boundary'}.get(row['fd'], 'bootstrap setup descriptor; not authorized for final analyzer')
                            row['requiredByAnalyzer'] = row['fd'] in [0, 1, 2, analyzer_transport_fd]
                        report['initialFdOrigin'] = {'schema': 'f5-stdio-origin/v1', 'observer': 'host owner', 'phase': 'bootstrap blocked before namespace creation', 'processHostPid': bootstrap_process.pid, 'fdTable': initial_fds}
                    if ready == {'bootstrap', 'helper'}:
                        props = (yield {'kind': 'scope-ready-for-owner', 'processes': processes, 'identities': {'bootstrap': anchor, 'helper': helper_anchor}})
                        scopeCreated = True
                        report['scope'] = props
                        group = props['ControlGroup']
                        for name, process in processes.items():
                            current = identity(process.pid)
                            report[name + 'ScopedIdentity'] = current
                            if current['scope'] != '0::' + group or current['affinity'] != owner.affinity or current['caps']['NoNewPrivs'] != '1':
                                raise RuntimeError('wrong scope/affinity/NNP for ' + name)
                        phase = 'scope-ready'
                        channels['bootstrap'].send(b'S')
                elif stage == 'namespace-pending':
                    if role != 'bootstrap' or cred['hostPid'] != bootstrap_process.pid or phase != 'scope-ready' or select.select([pidfds[bootstrap_process.pid]], [], [], 0)[0]:
                        raise RuntimeError('bad pending namespace owner/phase')
                    current = identity(bootstrap_process.pid, 'pending-first-child')
                    if current['startTicks'] != anchor['startTicks'] or current['parentHostPid'] != os.getpid():
                        raise RuntimeError('bootstrap identity changed')
                    if any((current['namespaces'][n] == anchor['namespaces'][n] for n in ['user', 'mnt', 'net', 'ipc'])) or current['namespaces']['pid'] != anchor['namespaces']['pid']:
                        raise RuntimeError('unexpected namespace transition')
                    if event['proof']['pidNamespaceState']['state'] != 'expected-pending' or event['proof']['namespaces']['pid_for_children'] is not None:
                        raise RuntimeError('wrong pending child witness')
                    view = mount_snapshot(bootstrap_process.pid)
                    report['bootstrapPendingMountView'] = view
                    if view['namespace'] != current['namespaces']['mnt'] or not mount_views_agree(view, event['proof']['mountView']) or (not view['outwardSafe']):
                        raise RuntimeError('pending mount namespace does not prove outward isolation')
                    report['bootstrapPendingIdentity'] = current
                    phase = 'pending'
                    channels['bootstrap'].send(b'F')
                elif stage == 'init-forked':
                    if role != 'bootstrap' or cred['hostPid'] != bootstrap_process.pid or phase not in ['pending', 'mapped', 'helper-authorized', 'mounter-authorized', 'proc-mounted', 'proc-verified', 'helper-reaped', 'analyzer-authorized', 'analyzer-image', 'analyzer-released', 'analyzer-waited'] or (initForkedHost is not None):
                        raise RuntimeError('bad init fork witness')
                    initForkedHost = event['reaperHostPid']
                    if not isinstance(initForkedHost, int) or initForkedHost <= 1 or initForkedHost == bootstrap_process.pid:
                        raise RuntimeError('bad fork host PID')
                    if report.get('initIdentity', {}).get('hostPid', initForkedHost) != initForkedHost:
                        raise RuntimeError('fork witness disagrees with kernel init')
                    report['initForkedHostPid'] = initForkedHost
                    if pendingFailure:
                        if pendingFailure['senderCredentials']['hostPid'] != initForkedHost:
                            raise RuntimeError('early init failure attribution mismatch')
                        report['failure'] = pendingFailure
                        raise ChildSetupStopped('attributed early init failure')
                elif stage == 'init-ready-unmapped':
                    if role != 'bootstrap' or phase != 'pending' or report.get('initIdentity') or pendingFailure:
                        raise RuntimeError('unexpected init readiness phase')
                    hostpid = cred['hostPid']
                    observed = identity(hostpid, 'child-exists')
                    if observed['parentHostPid'] != bootstrap_process.pid or observed['NSpid'] != [hostpid, 1] or observed['NStgid'] != [hostpid, 1]:
                        raise RuntimeError('wrong init kernel relationship')
                    pin(hostpid)
                    again = identity(hostpid, 'child-exists')
                    if observed != again or select.select([pidfds[hostpid]], [], [], 0)[0]:
                        raise RuntimeError('init identity changed while pinning')
                    if initForkedHost is not None and initForkedHost != hostpid:
                        raise RuntimeError('wrong fork host PID')
                    boot = identity(bootstrap_process.pid, 'child-exists')
                    report['bootstrapAfterFirstChildIdentity'] = boot
                    if boot['startTicks'] != anchor['startTicks'] or boot['parentHostPid'] != os.getpid() or select.select([pidfds[bootstrap_process.pid]], [], [], 0)[0]:
                        raise RuntimeError('lost pinned bootstrap')
                    if boot['namespaces']['pid'] != anchor['namespaces']['pid'] or observed['namespaces']['pid'] == anchor['namespaces']['pid'] or observed['namespaces']['pid'] != boot['namespaces']['pid_for_children'] or (observed['namespaces']['pid_for_children'] != observed['namespaces']['pid']):
                        raise RuntimeError('wrong post-child PID namespace binding')
                    if any((observed['namespaces'][n] != boot['namespaces'][n] or boot['namespaces'][n] != report['bootstrapPendingIdentity']['namespaces'][n] for n in ['user', 'mnt', 'net', 'ipc'])):
                        raise RuntimeError('wrong shared namespace identity')
                    if observed['scope'] != '0::' + group or observed['affinity'] != owner.affinity or observed['caps']['NoNewPrivs'] != '1' or (event['proof']['pid'] != 1) or (event['proof']['ppid'] != 0):
                        raise RuntimeError('wrong init scope/affinity/NNP/inner identity')
                    owner.record_identity('init', observed)
                    report['initIdentity'] = observed
                    report['mapGate'] = 'identity-bound-before-parent-map-writes'
                    write_maps(procfd, report['mapWrites'], os.getpid(), bootstrap_process.pid)
                    report['bootstrapMappedIdentity'] = identity(bootstrap_process.pid, 'child-exists')
                    report['initMappedHostIdentity'] = identity(hostpid, 'child-exists')
                    phase = 'mapped'
                    channels['bootstrap'].send(b'M')
                elif stage == 'init-mapping-verified':
                    proof = event['proof']
                    if role != 'bootstrap' or phase != 'mapped' or cred['hostPid'] != report['initIdentity']['hostPid'] or (not exact_maps(proof)) or (proof['uid'] != 0) or (proof['gid'] != 0) or (proof['pid'] != 1) or (proof['ppid'] != 0) or (proof['apparmor'] != 'unprivileged_userns (enforce)'):
                        raise RuntimeError('wrong mapped init witness')
                    if len(report['mapWrites']) != 3 or not all((r['verified'] for r in report['mapWrites'])):
                        raise RuntimeError('incomplete mappings')
                    current = identity(cred['hostPid'], 'child-exists')
                    if current['startTicks'] != report['initIdentity']['startTicks'] or current['namespaces'] != report['initIdentity']['namespaces'] or select.select([pidfds[cred['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('mapped init identity changed')
                    view = mount_snapshot(cred['hostPid'])
                    report['initMountViewBeforeProc'] = view
                    if view['namespace'] != current['namespaces']['mnt'] or not mount_views_agree(view, proof['mountView'], report['bootstrapPendingMountView'], report.setdefault('initReaderRelativeMountFields', [])) or (not view['outwardSafe']):
                        raise RuntimeError('init mount namespace does not prove outward isolation')
                    exact_host_mounts('before helper handoff')
                    report['initMappedProof'] = proof
                    send_bundle(current)
                    phase = 'helper-authorized'
                elif stage in ['helper-bundle-verified', 'helper-namespace-joined']:
                    if role != 'helper' or phase != 'helper-authorized' or cred['hostPid'] != helper_process.pid:
                        raise RuntimeError('unexpected helper setup witness')
                elif stage == 'helper-forked':
                    if role != 'helper' or cred['hostPid'] != helper_process.pid or phase not in ['helper-authorized', 'mounter-authorized', 'proc-mounted', 'proc-verified'] or (helperForkedHost is not None):
                        raise RuntimeError('bad helper fork witness')
                    helperForkedHost = event['mounterHostPid']
                    if not isinstance(helperForkedHost, int) or helperForkedHost <= 1 or helperForkedHost in report['hostSentinelPids']:
                        raise RuntimeError('bad proc-mounter host PID')
                    if report.get('mounterIdentity', {}).get('hostPid', helperForkedHost) != helperForkedHost:
                        raise RuntimeError('fork witness disagrees with mounter kernel identity')
                    report['helperForkedHostPid'] = helperForkedHost
                    if pendingFailure:
                        if pendingFailure['senderCredentials']['hostPid'] != helperForkedHost:
                            raise RuntimeError('early mounter failure attribution mismatch')
                        report['failure'] = pendingFailure
                        raise ChildSetupStopped('attributed early mounter failure')
                elif stage == 'proc-mounter-ready':
                    if role != 'helper' or phase != 'helper-authorized' or report.get('mounterIdentity') or pendingFailure:
                        raise RuntimeError('unexpected proc mounter readiness')
                    hostpid = cred['hostPid']
                    proof = event['proof']
                    current = identity(hostpid, 'child-exists')
                    pin(hostpid)
                    if current != identity(hostpid, 'child-exists') or select.select([pidfds[hostpid]], [], [], 0)[0]:
                        raise RuntimeError('proc mounter changed while pinning')
                    if current['parentHostPid'] != helper_process.pid or len(current['NSpid']) != 2 or current['NSpid'] != [hostpid, proof['pid']] or (current['NStgid'] != current['NSpid']) or (proof['pid'] <= 1) or (proof['ppid'] != 0):
                        raise RuntimeError('proc mounter not active in correct private PID namespace')
                    if current['namespaces'] != report['initIdentity']['namespaces'] or proof['namespaces'] != current['namespaces'] or current['scope'] != '0::' + group or (current['affinity'] != owner.affinity) or (current['caps']['NoNewPrivs'] != '1') or (proof['apparmor'] != 'unconfined'):
                        raise RuntimeError('wrong mounter authority/scope/namespace')
                    if helperForkedHost is not None and helperForkedHost != hostpid:
                        raise RuntimeError('wrong proc-mounter fork PID')
                    helper_now = identity(helper_process.pid, 'child-exists')
                    report['helperJoinedIdentity'] = helper_now
                    if helper_now['startTicks'] != helper_anchor['startTicks'] or helper_now['parentHostPid'] != os.getpid() or helper_now['namespaces']['pid'] != helper_anchor['namespaces']['pid'] or (helper_now['namespaces']['pid_for_children'] != current['namespaces']['pid']):
                        raise RuntimeError('helper host/PID-for-children identity lost')
                    view = mount_snapshot(hostpid)
                    report['mounterMountViewBeforeProc'] = view
                    if not mount_views_agree(view, proof['mountView'], report['bootstrapPendingMountView'], report.setdefault('mounterReaderRelativeMountFields', [])) or view != report['initMountViewBeforeProc'] or (not view['outwardSafe']):
                        raise RuntimeError('mounter topology changed before proc mount')
                    exact_host_mounts('before exact proc mount')
                    owner.record_identity('mounter', current)
                    report['mounterIdentity'] = current
                    report['mounterReadyProof'] = proof
                    phase = 'mounter-authorized'
                    channels['helper'].send(b'P')
                elif stage == 'setup-operation-begin':
                    if phase == 'proc-mounted':
                        owner.mqueue_operation(report, event, cred, role, completed=False)
                        continue
                    if role != 'helper' or phase != 'mounter-authorized' or cred['hostPid'] != report['mounterIdentity']['hostPid'] or report.get('mountOperation'):
                        raise RuntimeError('unexpected mount operation witness')
                    if event['source'] != 'proc' or event['target'] != '/proc' or event['filesystem'] != 'proc' or (event['flags'] != 14) or (event.get('data') is not None):
                        raise RuntimeError('wrong proc mount tuple')
                    report['mountOperation'] = event
                elif stage == 'setup-operation-end':
                    if phase == 'proc-mounted':
                        owner.mqueue_operation(report, event, cred, role, completed=True)
                        continue
                    if role != 'helper' or phase != 'mounter-authorized' or cred['hostPid'] != report['mounterIdentity']['hostPid'] or (not report.get('mountOperation')) or (not event['success']):
                        raise RuntimeError('bad proc mount completion')
                    report['mountOperationCompleted'] = event
                elif stage == 'proc-mounted':
                    if role != 'helper' or phase != 'mounter-authorized' or cred['hostPid'] != report['mounterIdentity']['hostPid'] or (not report.get('mountOperationCompleted')):
                        raise RuntimeError('unexpected fresh proc proof')
                    proof = event['proof']
                    current = identity(cred['hostPid'], 'child-exists')
                    if current != report['mounterIdentity'] or select.select([pidfds[current['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('mounter identity changed after proc mount')
                    record_sentinel_liveness('proc-mounted', ('bootstrap', 'helper'), confirm_proc_proof(proof, current, report['initIdentity'], report['hostSentinelIdentity'], 'unconfined', [1, current['NSpid'][-1]], expected_affinity=owner.affinity))
                    raw = pathlib.Path('/proc/' + str(current['hostPid']) + '/mountinfo').read_text()
                    report['procOverlay'] = verify_proc_overlay(report['initMountViewBeforeProc'], raw, proof['mountinfo'])
                    exact_host_mounts('while fresh proc mounted')
                    report['procMountedProof'] = proof
                    phase = 'proc-mounted'
                    channels['helper'].send(b'Q')
                elif stage == 'private-mqueue-mounted':
                    if role != 'helper' or phase != 'proc-mounted' or cred != {'hostPid': report['mounterIdentity']['hostPid'], 'uid': 1000, 'gid': 1000} or (not report.get('mqueueOperationCompleted')):
                        raise RuntimeError('unexpected private mqueue proof')
                    current = identity(cred['hostPid'], 'child-exists')
                    if current != report['mounterIdentity'] or select.select([pidfds[current['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('mounter lost at mqueue witness')
                    owner.mqueue_witness(report, event['proof'], current, identity_role='mounter')
                    exact_host_mounts('while private mqueue mounted')
                    channels['bootstrap'].send(json.dumps({'gate': 'verify-proc', 'hostSentinels': report['hostSentinelIdentity']}).encode())
                elif stage == 'init-proc-verified':
                    if role != 'bootstrap' or phase != 'proc-mounted' or cred['hostPid'] != report['initIdentity']['hostPid']:
                        raise RuntimeError('unexpected confined PID1 fresh-proc witness')
                    proof = event['proof']
                    current = identity(cred['hostPid'], 'child-exists')
                    if current['startTicks'] != report['initIdentity']['startTicks'] or current['namespaces'] != report['initIdentity']['namespaces'] or select.select([pidfds[current['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('confined PID1 identity changed')
                    record_sentinel_liveness('init-proc-verified', ('bootstrap', 'helper'), confirm_proc_proof(proof, current, report['initIdentity'], report['hostSentinelIdentity'], 'unprivileged_userns (enforce)', [1, report['mounterIdentity']['NSpid'][-1]], expected_affinity=owner.affinity, local_starts={report['mounterIdentity']['NSpid'][-1]: report['mounterIdentity']['startTicks']}))
                    if set(proof['numericProcPids']) != {1, report['mounterIdentity']['NSpid'][-1]}:
                        raise RuntimeError('confined PID1 proc task set mismatch')
                    raw = pathlib.Path('/proc/' + str(current['hostPid']) + '/mountinfo').read_text()
                    report['initProcOverlay'] = owner.pid1_mqueue_witness(report, raw, proof['mountinfo'])
                    if report['initProcOverlay']['newProcMount'] != report['procOverlay']['newProcMount']:
                        raise RuntimeError('confined PID1 sees another proc mount')
                    exact_host_mounts('after PID1 proc verification')
                    report['initProcProof'] = proof
                    phase = 'proc-verified'
                    channels['helper'].send(b'X')
                elif stage in ['ipc-ready', 'ipc-closed', 'c3-ready', 'c3-closed']:
                    raise RuntimeError('CPU-only diagnostic IPC events are not admitted by the CUDA adapter')
                elif stage == 'helper-wait':
                    if role != 'helper' or cred['hostPid'] != helper_process.pid or helperForkedHost is None or (event['mounterHostPid'] != helperForkedHost) or report.get('helperWait'):
                        raise RuntimeError('wrong helper child exit witness')
                    report['helperWait'] = event
                    record_validated_wait(report, 'helperWait', event)
                    if event['returnCode'] != 0:
                        raise ChildSetupStopped('trusted proc mounter failed')
                    if phase != 'proc-verified':
                        raise RuntimeError('helper child exited before proc qualification')
                    phase = 'helper-reaped'
                    helper_code = helper_process.wait(timeout=5)
                    if helper_code != 0 or not all((select.select([pidfds[p]], [], [], 0)[0] for p in [helper_process.pid, report['mounterIdentity']['hostPid']])):
                        raise RuntimeError('trusted mount authority not fully settled')
                    report['mountAuthoritySettledBeforeAnalyzer'] = {'helperReturnCode': helper_code, 'helperPidfdTerminal': True, 'mounterPidfdTerminal': True}
                    artifact_evidence = case_evidence.create_directory('artifacts')
                    artifact = artifact_evidence.path
                    for name in ['mount-target', 'bind-source']:
                        child_evidence = artifact_evidence.create_directory(name)
                        child_evidence.close()

                    def fixture(name, data):
                        target = artifact / name
                        fd = artifact_evidence.create_file(name, access=os.O_WRONLY)
                        try:
                            if os.write(fd, data) != len(data):
                                raise RuntimeError('short fixture preparation')
                            if 'cuda-bootstrap' == 'c5-file-cap' and name == 'output.bin':
                                report['fileLimitFixture'] = {'identity': private_evidence.descriptor_identity(fd), 'initialBytes': len(data)}
                        finally:
                            os.close(fd)
                        return {'path': str(target), 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}
                    inp = fixture('input.bin', b'private CPU exact input control\n')
                    out = fixture('output.bin', b'')
                    denied = fixture('denied.bin', b'private denied file control\n')
                    capsule = owner.tool
                    config = {'schema': 'f5-proccpu-config/v2', 'cpuDiagnosticMode': 'cuda-bootstrap', 'sourceHashes': owner.source_hashes, 'executable': capsule['executable'], 'namespaces': report['initIdentity']['namespaces'], 'scopePath': group, 'hostSentinelPids': report['hostSentinelPids'], 'hostSentinels': report['hostSentinelIdentity'], 'artifactRoot': str(artifact), 'input': inp, 'outputPath': out['path'], 'deniedFile': denied, 'gpuBootstrap': owner.payload_configuration()}
                    origin = report['initialFdOrigin']
                    control_origin = next((x for x in origin['fdTable'] if x['fd'] == analyzer_transport_fd))
                    control_reference = {k: control_origin[k] for k in ['fd', 'device', 'inode', 'mode', 'mountId', 'inheritable', 'target', 'rdevMajor', 'rdevMinor', 'socketType']}
                    control_reference['flags'] = control_origin['fdinfoFlags'] | os.O_NONBLOCK
                    cwd = str(ROOT)
                    cwdstat = os.stat(cwd, follow_symlinks=False)
                    owner_identity = identity(os.getpid())
                    proc = report['procOverlay']['newProcMount']
                    config['stdio'] = {'origin': origin, 'logPaths': {'stdout': str(work / 'bootstrap.stdout'), 'stderr': str(work / 'bootstrap.stderr')}, 'ownerIdentity': {'hostPid': os.getpid(), 'startTicks': owner_identity['startTicks']}, 'controlReference': control_reference, 'expectedCwd': {'path': cwd, 'device': cwdstat.st_dev, 'inode': cwdstat.st_ino}, 'expectedHostGroups': os.getgroups(), 'capBnd': report['initIdentity']['caps']['CapBnd'], 'proc': {'mountId': proc['mountId'], 'parentMountId': proc['parentId'], 'device': proc['device'], 'mountPoint': proc['mountPoint'], 'root': proc['root'], 'fsType': proc['fsType'], 'source': proc['source'], 'propagation': proc['propagation'], 'pidNamespace': config['namespaces']['pid']}}
                    final_image.validate_stdio_config(config)
                    sentinel = socket_sentinel.derive(config)
                    artifact_evidence.verify()
                    if sentinel['artifactRoot'] != str(artifact_evidence.path) or sentinel['cwd'] != cwd:
                        raise RuntimeError('connect sentinel authority differs from pinned artifact/cwd')
                    try:
                        os.stat(sentinel['basename'], dir_fd=artifact_evidence.fd, follow_symlinks=False)
                    except FileNotFoundError as exc:
                        if exc.errno != errno.ENOENT:
                            raise
                        report['connectSentinel'] = {'descriptor': sentinel, 'absence': {'operation': 'stat', 'relativeTo': 'pinned artifact directory fd', 'followSymlinks': False, 'errno': exc.errno}}
                    else:
                        raise RuntimeError('connect sentinel collision; refusing existing entry')
                    artifact_evidence.verify()
                    config_path = work / 'analyzer-config.json'
                    case_evidence.write_json('analyzer-config.json', config)
                    report['analyzerConfig'] = config
                    case_evidence.write_json('stdio-origin.json', report['initialFdOrigin'])
                    phase = 'analyzer-authorized'
                    channels['bootstrap'].send(json.dumps({'gate': 'run-analyzer', 'configPath': str(config_path)}).encode())
                elif stage == 'init-authority-dropped':
                    if role != 'bootstrap' or phase != 'analyzer-authorized' or cred['hostPid'] != report['initIdentity']['hostPid']:
                        raise RuntimeError('unexpected init authority proof')
                    caps = identity(cred['hostPid'], 'child-exists')['caps']
                    if caps != event['caps'] or caps['NoNewPrivs'] != '1' or any((caps[k] != '0000000000000000' for k in ['CapEff', 'CapPrm', 'CapInh', 'CapAmb'])):
                        raise RuntimeError('PID1 capabilities remain')
                    report['initDroppedCaps'] = caps
                    channels['bootstrap'].send(b'D')
                elif stage == 'analyzer-forked':
                    if role != 'bootstrap' or cred['hostPid'] != report['initIdentity']['hostPid'] or analyzer_inner is not None or (not report.get('initDroppedCaps')):
                        raise RuntimeError('bad analyzer fork witness')
                    analyzer_inner = event['namespacePid']
                    if type(analyzer_inner) != int or analyzer_inner <= 1 or analyzer_inner == report['mounterIdentity']['NSpid'][-1]:
                        raise RuntimeError('invalid analyzer namespace PID')
                    if report.get('analyzerIdentity', {}).get('NSpid', [None, analyzer_inner])[-1] != analyzer_inner:
                        raise RuntimeError('fork/image PID disagreement')
                    report['analyzerForkedNamespacePid'] = analyzer_inner
                elif stage == 'analyzer-final-image':
                    if role != 'analyzer' or phase != 'analyzer-authorized' or report.get('analyzerIdentity'):
                        raise RuntimeError('unexpected analyzer image')
                    hostpid = cred['hostPid']
                    current = identity(hostpid, 'child-exists')
                    pin(hostpid)
                    if current != identity(hostpid, 'child-exists') or select.select([pidfds[hostpid]], [], [], 0)[0]:
                        raise RuntimeError('analyzer changed while pinning')
                    if current['parentHostPid'] != report['initIdentity']['hostPid'] or current['NSpid'] != [hostpid, event['pid']] or current['NStgid'] != current['NSpid'] or (event['ppid'] != 1):
                        raise RuntimeError('analyzer PID ancestry mismatch')
                    if analyzer_inner is not None and analyzer_inner != event['pid']:
                        raise RuntimeError('analyzer fork/image mismatch')
                    if current['namespaces'] != config['namespaces'] or event['namespaces'] != config['namespaces'] or current['scope'] != '0::' + group or (current['affinity'] != owner.affinity):
                        raise RuntimeError('analyzer namespace/resource mismatch')
                    if event['apparmor'] != 'unprivileged_userns (enforce)' or event['dumpable'] != 0 or event['sourceHashes'] != config['sourceHashes']:
                        raise RuntimeError('analyzer authority/source mismatch')
                    record_sentinel_liveness('analyzer-final-image', ('bootstrap',), confirm_analyzer_sentinels(event, report['hostSentinelIdentity'], current, bool(select.select([pidfds[helper_process.pid]], [], [], 0)[0])))
                    if report.get('purpose') in ('spatial-workload/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
                        owner.verify_scene_limits('analyzer', event, hostpid)
                    if current['caps']['NoNewPrivs'] != '1' or any((current['caps'][k] != '0000000000000000' for k in ['CapEff', 'CapPrm', 'CapInh', 'CapAmb'])):
                        raise RuntimeError('analyzer capabilities remain')
                    actual = final_image.host_fd_table(hostpid, config['stdio']['controlReference'])
                    records = [json.loads(line) for line in (work / 'bootstrap.stdout').read_text().splitlines() if line.strip()]
                    preexec = [r for r in records if r.get('stage') == 'analyzer-preexec-manifest']
                    if len(preexec) != 1:
                        raise RuntimeError('missing or duplicate trusted preexec manifest')
                    evidence = {'identity': current, 'context': final_image.host_context(hostpid)}
                    authority = final_image.validate_final_image(actual, event['fdInventory'], preexec[0], config, evidence)
                    report['analyzerPreexecManifest'] = preexec[0]
                    report['analyzerFdAuthority'] = authority
                    report['analyzerFinalHostContext'] = evidence['context']
                    owner.record_identity('analyzer', current)
                    report['analyzerIdentity'] = current
                    report['analyzerFinalImage'] = event
                    report['analyzerInitialFdInventory'] = actual
                    report['analyzerExecuted'] = True
                    exact_host_mounts('before analyzer policy')
                    phase = 'analyzer-image'
                    channels['analyzer'].send(b'A')
                elif stage == 'analyzer-boundary-stopped':
                    if comm_session is None or report.get('brokerReadyAcknowledged') is not True:
                        raise RuntimeError('analyzer reached boundary without a ready broker')
                    if role != 'bootstrap' or phase != 'analyzer-image' or cred['hostPid'] != report['initIdentity']['hostPid'] or (event['namespacePid'] != analyzer_inner) or (not os.WIFSTOPPED(event['rawWaitStatus'])) or (event['stopSignal'] != signal.SIGSTOP):
                        raise RuntimeError('wrong stopped-boundary witness')
                    current = identity(report['analyzerIdentity']['hostPid'], 'child-exists')
                    if current != report['analyzerIdentity'] or select.select([pidfds[current['hostPid']]], [], [], 0)[0]:
                        raise RuntimeError('analyzer identity lost at boundary')
                    status = read_status('/proc/' + str(current['hostPid']) + '/status')
                    if not status['State'].startswith(('T', 't')):
                        raise RuntimeError('analyzer not kernel-stopped for FD proof')
                    actual = final_image.host_fd_table(current['hostPid'], config['stdio']['controlReference'])
                    final_image.validate_boundary(actual, report['analyzerFdAuthority'])
                    rows = [json.loads(line) for line in (work / 'bootstrap.stdout').read_text().splitlines() if line.strip()]
                    boundary = [r for r in rows if r.get('stage') == 'analyzer-boundary-ready']
                    if len(boundary) != 1 or not boundary[0]['transportClosed'] or (not boundary[0]['landlockInstalled']) or boundary[0]['finalFilterInstalled']:
                        raise RuntimeError('missing boundary marker')
                    report['analyzerBoundary'] = {'wait': event, 'hostStatus': status, 'fds': actual, 'marker': boundary[0]}
                    try:
                        late_trace = trace_attach.LateTrace.start(current['hostPid'], current, lambda pid: identity(pid, 'child-exists'), lambda pid: read_status('/proc/' + str(pid) + '/status'), lambda pid: not bool(select.select([pidfds[pid]], [], [], 0)[0]), work, evidenceOwner=case_evidence, cudaBootstrap=True)
                    except BaseException as exc:
                        late_trace = getattr(exc, 'traceOwner', None)
                        report['lateTrace'] = getattr(exc, 'traceReport', {'unrecorded': error_record(exc)})
                        raise
                    report['lateTrace'] = late_trace.report()
                    phase = 'analyzer-released'
                    channels['bootstrap'].send(b'R')
                elif stage == 'analyzer-wait':
                    if role != 'bootstrap' or cred['hostPid'] != report['initIdentity']['hostPid'] or event['namespacePid'] != analyzer_inner or report.get('analyzerWait'):
                        raise RuntimeError('wrong analyzer exit authority')
                    report['analyzerWait'] = event
                    record_validated_wait(report, 'analyzerWait', event)
                    if event['returnCode'] != 0:
                        raise ChildSetupStopped('analyzer failed CPU prerequisite')
                    if phase != 'analyzer-released':
                        raise RuntimeError('analyzer exited without complete boundary')
                    phase = 'analyzer-waited'
                elif stage == 'init-analyzer-complete':
                    if role != 'bootstrap' or phase != 'analyzer-waited' or cred['hostPid'] != report['initIdentity']['hostPid'] or (event['analyzerReturnCode'] != 0) or event['adoptedReaped']:
                        raise RuntimeError('wrong reaper completion')
                    report['initAnalyzerComplete'] = event
                elif stage == 'reaper-wait':
                    if role != 'bootstrap' or cred['hostPid'] != bootstrap_process.pid or initForkedHost is None or (event['reaperHostPid'] != initForkedHost) or report.get('reaperWait'):
                        raise RuntimeError('wrong init exit witness')
                    report['reaperWait'] = event
                    record_validated_wait(report, 'reaperWait', event)
                elif stage == 'setup-failed':
                    allowed = {p.pid for p in processes.values()} | {x for x in [initForkedHost, helperForkedHost, report.get('initIdentity', {}).get('hostPid'), report.get('mounterIdentity', {}).get('hostPid')] if x}
                    if cred['hostPid'] in allowed:
                        report.setdefault('failure', event)
                        raise ChildSetupStopped('trusted setup participant failed')
                    if pendingFailure is None and (role == 'bootstrap' and phase == 'pending' and (event.get('role') == 'namespace-init') or (role == 'helper' and phase == 'helper-authorized' and (event.get('role') == 'proc-mounter'))):
                        pendingFailure = event
                        report['unattributedEarlyFailure'] = event
                    else:
                        raise RuntimeError('unrecognized setup failure sender')
                else:
                    raise RuntimeError('unknown setup event ' + stage)
        if pendingFailure:
            raise RuntimeError('early setup failure has no matching fork witness')
        for child in processes.values():
            child.wait(timeout=5)
        if late_trace is None:
            raise RuntimeError('missing required diagnostic tracer')
        report['lateTrace'] = late_trace.settle(timeout=3)
        rows = [json.loads(line) for line in (work / 'bootstrap.stdout').read_text().splitlines() if line.strip()]
        outcomes = [r for r in rows if r.get('stage') == outcome_stage]
        report['analyzerOutcomes'] = outcomes
        if len(outcomes) != 1 or outcomes[0].get('pass') is not True:
            raise RuntimeError('analyzer CPU report missing or failed')
        if comm_session is None or not select.select([pidfds[report['analyzerIdentity']['hostPid']]], [], [], 0)[0]:
            raise RuntimeError('broker completion requires a terminal pinned analyzer')
        report['brokerSession'] = comm_session.stop_and_join(timeout=3.0)
        proof = report['brokerSession']
        if proof.get('threadAlive') or proof.get('pinsClosed') is not True or proof.get('errors') or proof.get('startFailure') or proof.get('broker', {}).get('error') or (proof.get('broker', {}).get('done') is not True) or (proof.get('finalFilterWitnesses', {}).get('complete') is not True):
            raise RuntimeError('broker terminal proof incomplete')
        report['pass'] = bool(report.get('initProcProof')) and bool(report.get('initAnalyzerComplete')) and (report.get('analyzerWait', {}).get('returnCode') == 0) and (report.get('helperWait', {}).get('returnCode') == 0) and (report.get('reaperWait', {}).get('returnCode') == 0) and all((p.returncode == 0 for p in processes.values())) and (not report.get('failure'))
    except ChildSetupStopped as exc:
        report['stoppedSetup'] = str(exc)
    except BaseException as exc:
        report['ownerError'] = {'phase': phase, **error_record(exc), 'traceback': [{'file': f.f_code.co_filename, 'line': line, 'function': f.f_code.co_name} for f, line in traceback.walk_tb(exc.__traceback__)]}
        traceback.print_exc()
    finally:
        errors = []

        def cleanup_error(action, exc):
            errors.append({'action': action, **error_record(exc)})
            report['pass'] = False
        if late_trace is not None:
            try:
                late_trace.cleanup(timeout=3)
                report['lateTrace'] = late_trace.report()
                if report['lateTrace'].get('retainedCleanupAuthority') or (report['lateTrace'].get('tracerPid') and report['lateTrace'].get('tracerReaped') is not True):
                    raise RuntimeError('diagnostic tracer remains unresolved')
            except BaseException as exc:
                cleanup_error('settle exact diagnostic tracer', exc)
        cleanup_start = time.monotonic()
        drain_deadline = cleanup_start + 3
        drain_events = 0
        report['terminalDrain'] = {'startedAt': time.time(), 'deadlineSeconds': 3, 'eventLimit': 64, 'reapOnlyGate': None, 'accepted': [], 'rejected': []}

        def pinned_terminal(pid):
            return pid in pidfds and bool(select.select([pidfds[pid]], [], [], 0)[0])

        def stable_sender(key, cred):
            saved = report.get(key)
            if not saved or cred != {'hostPid': saved['hostPid'], 'uid': 1000, 'gid': 1000} or saved['hostPid'] not in pidfds:
                raise RuntimeError('cleanup lifecycle sender not pinned authority')
            if pinned_terminal(saved['hostPid']):
                return 'queued message from pinned terminated trusted sender'
            try:
                current = identity(saved['hostPid'], 'child-exists')
            except (FileNotFoundError, ProcessLookupError, NamespaceObservationError):
                if not pinned_terminal(saved['hostPid']):
                    raise RuntimeError('cleanup sender disappeared before pidfd terminal')
                return 'queued message from pinned terminated trusted sender'
            if any((current[k] != saved[k] for k in ['hostPid', 'startTicks', 'parentHostPid', 'NSpid', 'NStgid', 'namespaces', 'scope'])):
                raise RuntimeError('cleanup lifecycle sender identity changed')
            return 'pinned sender identity matched'

        def accept_terminal(event, cred, role):
            stage = event.get('stage')
            if stage in ['analyzer-wait', 'init-analyzer-complete']:
                if role != 'bootstrap':
                    raise RuntimeError('cleanup lifecycle wrong channel')
                authority = stable_sender('initIdentity', cred)
                if stage == 'analyzer-wait':
                    if type(analyzer_inner) != int or event.get('namespacePid') != analyzer_inner or report.get('analyzerWait'):
                        raise RuntimeError('cleanup analyzer wait duplicate or wrong child')
                    report['analyzerWait'] = event
                    record_validated_wait(report, 'analyzerWait', event)
                else:
                    wait = report.get('validatedWaits', {}).get('analyzerWait')
                    if not wait or type(event.get('analyzerReturnCode')) != int or event['analyzerReturnCode'] != wait['returnCode'] or (event.get('adoptedReaped') != []) or report.get('initAnalyzerComplete'):
                        raise RuntimeError('cleanup reaper completion disagrees with analyzer wait')
                    report['initAnalyzerComplete'] = event
            elif stage == 'reaper-wait':
                if role != 'bootstrap' or initForkedHost is None or event.get('reaperHostPid') != initForkedHost or report.get('reaperWait'):
                    raise RuntimeError('cleanup init wait duplicate or wrong child')
                saved = report.get('bootstrapMappedIdentity')
                if not saved or cred != {'hostPid': saved['hostPid'], 'uid': 1000, 'gid': 1000}:
                    raise RuntimeError('cleanup bootstrap sender mismatch')
                verify_wait_event(event)
                if not pinned_terminal(saved['hostPid']):
                    remaining = drain_deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError('bootstrap terminal witness deadline')
                    processes['bootstrap'].wait(timeout=remaining)
                if not pinned_terminal(saved['hostPid']):
                    raise RuntimeError('bootstrap wait lacks terminal pidfd')
                authority = stable_sender('bootstrapMappedIdentity', cred)
                report['reaperWait'] = event
                record_validated_wait(report, 'reaperWait', event)
            else:
                raise RuntimeError('unexpected lifecycle event during terminal drain: ' + str(stage))
            report['terminalDrain']['accepted'].append({'stage': stage, 'authority': authority})
        target = report.get('analyzerIdentity', {}).get('hostPid')
        if target in pidfds:
            try:
                if not pinned_terminal(target):
                    report.setdefault('cleanupSignals', []).append({'pid': target, 'signal': 'SIGKILL', 'role': 'analyzerIdentity'})
                    signal.pidfd_send_signal(pidfds[target], signal.SIGKILL)
                select.select([pidfds[target]], [], [], min(1, max(0, drain_deadline - time.monotonic())))
                if phase == 'analyzer-image' and report.get('analyzerBoundary') and pinned_terminal(target):
                    saved = report['initIdentity']
                    initpid = saved['hostPid']
                    if initpid not in pidfds or pinned_terminal(initpid):
                        raise RuntimeError('PID1 unavailable for reap-only release')
                    stable_sender('initIdentity', {'hostPid': initpid, 'uid': 1000, 'gid': 1000})
                    if 'bootstrap' in closed or not pinned_terminal(target) or pinned_terminal(initpid):
                        raise RuntimeError('reap-only release authority changed')
                    report['terminalDrain']['reapOnlyGate'] = {'gate': 'R', 'analyzerHostPid': target, 'analyzerPidfdTerminal': True, 'initHostPid': initpid, 'initStartTicks': saved['startTicks'], 'at': time.time()}
                    channels['bootstrap'].send(b'R')
            except ProcessLookupError:
                pass
            except BaseException as exc:
                cleanup_error('cancel analyzer and release terminal wait tail', exc)
        while report.get('analyzerForkedNamespacePid') and time.monotonic() < drain_deadline and (drain_events < 64):
            if report.get('validatedWaits', {}).get('reaperWait') and report.get('validatedWaits', {}).get('analyzerWait'):
                break
            available = [sock for role, sock in channels.items() if role not in closed]
            if not available:
                break
            try:
                selected = select.select(available, [], [], min(0.1, max(0, drain_deadline - time.monotonic())))[0]
            except BaseException as exc:
                cleanup_error('select lifecycle terminal drain', exc)
                break
            for channel in selected:
                if drain_events >= 64:
                    break
                role = next((k for k, sock in channels.items() if sock is channel))
                try:
                    event, cred = receive(channel)
                except EOFError:
                    closed.add(role)
                    continue
                except BaseException as exc:
                    cleanup_error('read lifecycle terminal drain', exc)
                    closed.add(role)
                    continue
                drain_events += 1
                event['senderCredentials'] = cred
                event['channel'] = role
                event['duringCleanup'] = True
                report['events'].append(event)
                try:
                    accept_terminal(event, cred, role)
                except BaseException as exc:
                    report['terminalDrain']['rejected'].append({'stage': event.get('stage'), **error_record(exc)})
                    cleanup_error('validate lifecycle terminal drain', exc)
        report['terminalDrain']['endedAt'] = time.time()
        report['terminalDrain']['eventsRead'] = drain_events
        report['terminalDrain']['analyzerWaitObserved'] = bool(report.get('validatedWaits', {}).get('analyzerWait'))
        report['terminalDrain']['reaperWaitObserved'] = bool(report.get('validatedWaits', {}).get('reaperWait'))
        for key in ['analyzerIdentity', 'mounterIdentity', 'initIdentity']:
            target = report.get(key, {}).get('hostPid')
            if target in pidfds:
                try:
                    if select.select([pidfds[target]], [], [], 0)[0]:
                        continue
                    report.setdefault('cleanupSignals', []).append({'pid': target, 'signal': 'SIGKILL', 'role': key})
                    signal.pidfd_send_signal(pidfds[target], signal.SIGKILL)
                except ProcessLookupError:
                    pass
                except BaseException as exc:
                    cleanup_error('signal pinned ' + key, exc)
        for role, child in processes.items():
            try:
                needs_wait = child.poll() is None
            except BaseException as exc:
                cleanup_error('observe direct child before settlement ' + role, exc)
                needs_wait = True
            if needs_wait:
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    try:
                        if child.pid in pidfds:
                            signal.pidfd_send_signal(pidfds[child.pid], signal.SIGKILL)
                        else:
                            child.kill()
                    except ProcessLookupError:
                        pass
                    except BaseException as exc:
                        cleanup_error('signal pinned ' + role, exc)
                except BaseException as exc:
                    cleanup_error('allow ' + role + ' to reap', exc)
            try:
                child.wait(timeout=5)
            except BaseException as exc:
                cleanup_error('reap ' + role, exc)
        report['processReturnCodes'] = {role: p.returncode for role, p in processes.items()}
        report['parentProcessesReaped'] = True
        if comm_session is not None:
            try:
                report['brokerSession'] = comm_session.stop_and_join(timeout=3.0)
                proof = report['brokerSession']
                if proof.get('threadAlive') or proof.get('errors') or (proof.get('broker') and proof.get('pinsClosed') is not True):
                    raise RuntimeError('broker cleanup ownership unresolved')
            except BaseException as exc:
                cleanup_error('settle thread-name broker', exc)
        for role, child in processes.items():
            try:
                if child.poll() is None:
                    report['parentProcessesReaped'] = False
            except BaseException as exc:
                report['parentProcessesReaped'] = False
                cleanup_error('observe direct child terminal ' + role, exc)
        report['pinnedParticipantsExited'] = {}
        for pid, fd in pidfds.items():
            try:
                report['pinnedParticipantsExited'][str(pid)] = bool(select.select([fd], [], [], 0)[0])
            except BaseException as exc:
                report['pinnedParticipantsExited'][str(pid)] = None
                cleanup_error('observe pinned participant terminal ' + str(pid), exc)
        report['cleanupCloseAttempts'] = []

        def close_owned(kind, reference, operation):
            row = {'kind': kind, 'reference': reference, 'attempted': True}
            report['cleanupCloseAttempts'].append(row)
            try:
                operation()
                row['outcome'] = 'returned'
            except BaseException as exc:
                row.update(outcome='error', error=error_record(exc))
                cleanup_error('close owned ' + kind + ' ' + str(reference), exc)
        for pid, fd in pidfds.items():
            close_owned('pidfd', pid, lambda fd=fd: os.close(fd))
        if procfd is not None:
            close_owned('bootstrap-procfd', procfd, lambda: os.close(procfd))
        for role, sock in channels.items():
            close_owned('channel', role, sock.close)
        if analyzer_client is not None:
            close_owned('analyzer-client', None, analyzer_client.close)
        for index, handle in enumerate(files):
            close_owned('evidence-log', index, handle.close)
        try:
            report['analyzerStdoutRecords'] = [json.loads(line) for line in (work / 'bootstrap.stdout').read_text().splitlines() if line.strip()]
            if any((r.get('stage') == outcome_stage for r in report['analyzerStdoutRecords'])):
                report['analyzerExecuted'] = True
            report['analyzerFailures'] = [r for r in report['analyzerStdoutRecords'] if r.get('stage') == outcome_stage and r.get('pass') is not True]
        except BaseException as exc:
            cleanup_error('read final analyzer stdout', exc)
        report['terminalScope'] = {'owner': 'Runner', 'settlementPending': True}
        try:
            report['hostMountAfter'] = host_mount_snapshot()
            report['hostMountUnchanged'] = report['hostMountAfter'] == host_before
        except BaseException as exc:
            cleanup_error('verify host mount after settlement', exc)
        if not report['parentProcessesReaped'] or not all(report['pinnedParticipantsExited'].values()) or (not report.get('hostMountUnchanged')):
            report['pass'] = False
            report['settlementError'] = 'terminal ownership/mount state not proven'
        report['cleanupErrors'] = errors
        report['terminalAccounting'] = terminal_accounting(report)
        report['endedAt'] = time.time()
        report['sourceHashes'] = {}
        report['sourceReadErrors'] = []
        for name in owner.all_source_hashes:
            try:
                report['sourceHashes'][name] = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
            except BaseException as exc:
                report['sourceHashes'][name] = None
                report['sourceReadErrors'].append({'name': name, **error_record(exc)})
                cleanup_error('read final source ' + name, exc)
        terminal_fd = None
        try:
            report['evidenceDirectoryFinal'] = case_evidence.snapshot()
            if artifact_evidence is not None:
                report['artifactDirectoryFinal'] = artifact_evidence.snapshot()
            terminal_fd = case_evidence.create_file('result.json', access=os.O_WRONLY)
            report['terminalEvidence'] = {'path': str(work / 'result.json'), 'identity': private_evidence.descriptor_identity(terminal_fd), 'writeAuthority': 'exclusive pinned regular-file descriptor; no pathname reopen'}
        except BaseException as evidence_error:
            cleanup_error('prepare private terminal evidence', evidence_error)
        finally:
            for evidence_owner in [artifact_evidence, case_evidence, root_evidence]:
                if evidence_owner is not None:
                    try:
                        evidence_owner.close()
                    except BaseException as close_error:
                        cleanup_error('close private evidence pins', close_error)
        report['terminalAccounting'] = terminal_accounting(report)
        if terminal_fd is not None:
            try:
                raw = (json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + '\n').encode()
                offset = 0
                while offset < len(raw):
                    count = os.write(terminal_fd, raw[offset:])
                    if count <= 0:
                        raise RuntimeError('short terminal evidence write')
                    offset += count
                os.fsync(terminal_fd)
            except BaseException as evidence_error:
                cleanup_error('write private terminal evidence', evidence_error)
            finally:
                try:
                    os.close(terminal_fd)
                except BaseException as close_error:
                    cleanup_error('close private terminal evidence', close_error)
    report['terminalAccounting'] = terminal_accounting(report)
    return report
