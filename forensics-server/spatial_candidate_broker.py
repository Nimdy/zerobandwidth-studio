"""Existing listener/controller lifecycle for the CUDA-only candidate.

The caller owns analyzer cancellation, pidfds and reaping. This adapter neither
claims work nor installs a policy. Source-pinned modules supply the unchanged
listener receiver/core and the read-only final-filter wrapper; no C1 labels or
diagnostic comm-writing stimuli are required for ordinary runtime naming.
"""
import re
import threading


class CandidateBroker:
    @classmethod
    def receive_and_start(cls, channel, *, analyzer_identity, analyzer_pidfd,
                          broker_module, session_module, namespaces, source_hashes,
                          final_filter_witness, timeout=3.0):
        helper = session_module
        require = helper.require
        require(callable(final_filter_witness), 'CUDA candidate needs both external filter witnesses')
        phases = ('pre-torch', 'post-cuda')
        helper.validate_final_filter_configuration(final_filter_witness, phases)
        require(type(timeout) in (int, float) and 0 < timeout <= 3, 'Invalid broker deadline')
        keys = {'hostPid', 'startTicks', 'uid', 'gid', 'scopePath', 'pidNamespace', 'innerTgid'}
        require(type(analyzer_identity) is dict and set(analyzer_identity) == keys,
                'Invalid closed analyzer identity')
        a = analyzer_identity
        require(all(type(a[k]) is int and a[k] > 0 for k in ('hostPid', 'startTicks', 'innerTgid'))
                and a['hostPid'] > 1 and a['innerTgid'] > 1
                and all(type(a[k]) is int and a[k] >= 0 for k in ('uid', 'gid')),
                'Invalid analyzer identifiers')
        require(type(source_hashes) is dict and 1 <= len(source_hashes) <= 24
                and all(type(k) is str and re.fullmatch(r'[a-z_]+\.py', k)
                        and type(v) is str and re.fullmatch(r'[0-9a-f]{64}', v)
                        for k, v in source_hashes.items())
                and 'broker_candidate.py' in source_hashes, 'Invalid source pins')
        require(type(namespaces) is dict and namespaces
                and all(type(k) is str and type(v) is str for k, v in namespaces.items()),
                'Invalid namespace pins')
        # Resolve this trusted class before receiving any listener ownership.
        klass = helper.final_filter_broker_class(broker_module)
        session = cls()
        session.helper = helper
        session.broker = None
        session.thread = None
        session.stop_event = threading.Event()
        session.ready = threading.Event()
        session.started = False
        session.pins_closed = False
        session.pin_close_attempted = False
        session.errors = []
        session.start_failure = None
        session.transfer = None
        packet = {'stage': 'analyzer-broker-listener', 'schema': 'f5-cpu-broker-listener/v1',
                  'pid': a['innerTgid'], 'ppid': 1, 'namespaces': namespaces,
                  'sourceHashes': source_hashes,
                  'brokerSourceSha256': source_hashes['broker_candidate.py']}
        listener, session.transfer = helper.receive_listener(channel, packet,
            {'pid': a['hostPid'], 'uid': a['uid'], 'gid': a['gid']},
            broker_module=broker_module, timeout=timeout)
        session.transfer['ownership'] = 'Broker constructor (transferred on entry, including failure)'
        try:
            session.broker = klass(listener, a['hostPid'], a['startTicks'], a['scopePath'],
                analyzer_pidfd=analyzer_pidfd, expected_pidns=a['pidNamespace'],
                expected_inner_tgid=a['innerTgid'], max_events=512, max_tasks=64,
                final_filter_witness=final_filter_witness, final_filter_phases=phases)
        except BaseException as exc:
            session.start_failure = helper.error_record(exc)
            raise helper.SessionError('Candidate broker constructor refused: ' + str(exc),
                                      session=session, evidence=session.proof()) from exc
        try:
            def run():
                session.ready.set()
                try:
                    session.broker.serve(session.stop_event)
                except BaseException as exc:
                    session.errors.append({'operation': 'broker thread', 'error': helper.error_record(exc)})
            session.thread = threading.Thread(target=run, name='forensic-candidate-comm-broker', daemon=True)
            session.thread.start()
            session.started = True
            require(session.ready.wait(timeout), 'Broker thread did not reach ready gate')
            require(session.thread.is_alive() and not session.broker.done.is_set() and not session.errors,
                    'Broker exited or failed before readiness acknowledgement')
        except BaseException as exc:
            session.start_failure = helper.error_record(exc)
            if session.thread is not None and (session.thread.ident is not None or session.thread.is_alive()):
                session.started = True
            session.stop_and_join(timeout=timeout)
            raise helper.SessionError('Candidate broker start refused: ' + str(exc),
                                      session=session, evidence=session.proof()) from exc
        session.ready_ack = {'stage': 'broker-ready', 'schema': 'f5-cpu-broker-ready/v1',
                             'pid': a['innerTgid'], 'brokerSourceSha256': source_hashes['broker_candidate.py']}
        return session

    def proof(self):
        return self.helper.detached({'schema': 'forensic-candidate-broker-session/v1',
            'transfer': self.transfer, 'started': self.started, 'startFailure': self.start_failure,
            'threadAlive': self.thread.is_alive() if self.thread is not None else False,
            'pinsClosed': self.pins_closed, 'pinCloseAttempted': self.pin_close_attempted,
            'errors': self.errors, 'broker': self.broker.proof() if self.broker is not None else None,
            'finalFilterWitnesses': self.broker.final_filter_proof() if self.broker is not None else None})

    def stop_and_join(self, *, timeout=3.0):
        helper = self.helper
        helper.require(type(timeout) in (int, float) and 0 < timeout <= 3, 'Invalid broker join deadline')
        self.stop_event.set()
        if self.broker is None:
            return self.proof()
        try:
            if self.started:
                self.thread.join(timeout)
            elif not self.broker.done.is_set():
                # Never close the listener from another thread. The original
                # serve-finally owns its one close even after failed Thread.start.
                self.broker.serve(self.stop_event)
            if (self.thread is not None and self.thread.is_alive()) or not self.broker.done.is_set():
                self.errors.append({'operation': 'bounded broker join',
                                    'error': 'Broker remains active; retain owner and pins'})
            elif not self.pin_close_attempted:
                self.pin_close_attempted = True
                self.broker.close()
                self.pins_closed = True
        except BaseException as exc:
            self.errors.append({'operation': 'broker settlement', 'error': helper.error_record(exc)})
        return self.proof()
