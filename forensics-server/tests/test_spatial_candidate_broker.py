"""Actual session lifecycle under fake listener/thread/native authority."""
import copy
import importlib.util
import json
import pathlib
import sys
import types
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_candidate_broker as subject


class Error(RuntimeError):
    def __init__(self, message, *, session=None, evidence=None):
        super().__init__(message)
        self.session, self.evidence = session, evidence


class Event:
    def __init__(self): self.value = False
    def set(self): self.value = True
    def is_set(self): return self.value
    def wait(self, timeout): return True


class Platform:
    def __init__(self):
        self.operations = []
        self.fault = None
        self.threads = []
        self.instances = []
        owner = self
        class Broker:
            def __init__(self, *args, **kwargs):
                owner.operations.append(('constructor', args, kwargs))
                if owner.fault == 'constructor':
                    owner.operations.append('original-constructor-listener-close')
                    raise OSError('constructor failure')
                self.done = Event()
                self.closes = 0
                owner.instances.append(self)
            def serve(self, stop):
                owner.operations.append(('original-serve-finally', stop.is_set()))
                if owner.fault == 'serve-close': raise OSError('serve-finally close failure')
                self.done.set()
            def close(self):
                self.closes += 1; owner.operations.append('original-close-pins')
                if owner.fault == 'pin-close': raise OSError('ambiguous close')
            def proof(self): return {'done': self.done.is_set(), 'source': 'mocked original core'}
            def final_filter_proof(self): return {'configuredPhases': ['pre-torch', 'post-cuda'], 'complete': False}
        class Thread:
            def __init__(self, *, target, name, daemon):
                self.target, self.ident, self.alive = target, None, False
                owner.threads.append(self)
            def start(self):
                owner.operations.append('start')
                if owner.fault == 'start': raise RuntimeError('start refused')
                self.ident, self.alive = 123, True
                if owner.fault == 'started-then-raise': raise RuntimeError('partially started')
            def is_alive(self): return self.alive
            def join(self, timeout):
                owner.operations.append(('join', timeout))
                if not self.alive: return
                if owner.fault in ('stuck', 'started-then-raise'): return
                self.target(); self.alive = False
        self.Thread = Thread
        def require(ok, message):
            if not ok: raise ValueError(message)
        def receive(*args, **kwargs):
            self.operations.append(('receive', args, kwargs))
            if self.fault == 'receive': raise Error('receiver closed refused rights', evidence={'closed': True})
            return 70, {'ownership': 'caller'}
        def factory(core):
            self.operations.append(('factory', core)); return Broker
        self.helper = types.SimpleNamespace(require=require, SessionError=Error,
            error_record=lambda exc: {'type': type(exc).__name__, 'message': str(exc)},
            detached=lambda value: json.loads(json.dumps(value)), receive_listener=receive,
            final_filter_broker_class=factory,
            validate_final_filter_configuration=lambda callback, phases: require(callable(callback) and phases == ('pre-torch', 'post-cuda'), 'wrong phases'))
        self.args = dict(analyzer_identity={'hostPid': 101, 'startTicks': 44, 'uid': 1000, 'gid': 1000,
                'scopePath': '/fixed.scope', 'pidNamespace': {'inode': 99}, 'innerTgid': 3},
            analyzer_pidfd=7, broker_module=object(), session_module=self.helper,
            namespaces={'pid': 'pid:[99]', 'ipc': 'ipc:[98]'}, source_hashes={'broker_candidate.py': 'a'*64},
            final_filter_witness=lambda *a: {'fixture': True})
    def enter(self):
        with mock.patch.object(subject.threading, 'Event', Event), mock.patch.object(subject.threading, 'Thread', self.Thread):
            return subject.CandidateBroker.receive_and_start('existing-channel', **self.args)


class Tests(unittest.TestCase):
    def test_actual_entrypoint_pins_callback_has_no_c1_policy_and_settles_once(self):
        p = Platform(); session = p.enter()
        args = next(row[2] for row in p.operations if isinstance(row, tuple) and row[0] == 'constructor')
        self.assertEqual(args['max_events'], 512); self.assertEqual(args['max_tasks'], 64)
        self.assertEqual(args['final_filter_phases'], ('pre-torch', 'post-cuda'))
        self.assertIs(args['final_filter_witness'], p.args['final_filter_witness'])
        self.assertNotIn('expected_labels', args)
        self.assertEqual(session.ready_ack['pid'], 3)
        proof = session.stop_and_join(); self.assertTrue(proof['pinsClosed']); self.assertFalse(proof['threadAlive'])
        session.stop_and_join(); self.assertEqual(p.instances[0].closes, 1)
        self.assertEqual(p.operations.count(('original-serve-finally', True)), 1)
        self.assertEqual(len([r for r in p.operations if isinstance(r, tuple) and r[0] == 'receive']), 1)
    def test_bad_arguments_never_receive_listener_or_spawn_thread(self):
        for patch in ({'timeout': 4}, {'final_filter_witness': None}, {'source_hashes': {}}, {'analyzer_identity': {}}):
            p = Platform(); p.args.update(patch)
            with self.assertRaises(ValueError): p.enter()
            self.assertFalse(p.operations); self.assertFalse(p.threads)
    def test_transfer_refusal_has_no_constructor_or_duplicate_close(self):
        p = Platform(); p.fault = 'receive'
        with self.assertRaises(Error) as error: p.enter()
        self.assertEqual(error.exception.evidence, {'closed': True}); self.assertFalse(p.instances); self.assertFalse(p.threads)
    def test_constructor_failure_transferred_fd_retained_without_adapter_close(self):
        p = Platform(); p.fault = 'constructor'
        with self.assertRaises(Error) as error: p.enter()
        proof = error.exception.evidence
        self.assertIsNotNone(proof['startFailure']); self.assertFalse(proof['pinsClosed']); self.assertIsNone(proof['broker'])
        self.assertEqual(p.operations.count('original-constructor-listener-close'), 1)
        self.assertNotIn('original-close-pins', p.operations)
    def test_unstarted_thread_failure_closes_via_original_serve(self):
        p = Platform(); p.fault = 'start'
        with self.assertRaises(Error) as error: p.enter()
        self.assertIn(('original-serve-finally', True), p.operations)
        self.assertTrue(error.exception.evidence['pinsClosed']); self.assertEqual(p.instances[0].closes, 1)
    def test_started_or_stuck_thread_never_has_listener_or_pins_closed_by_owner(self):
        p = Platform(); p.fault = 'started-then-raise'
        with self.assertRaises(Error) as error: p.enter()
        proof = error.exception.evidence
        self.assertTrue(proof['threadAlive']); self.assertFalse(proof['pinsClosed']); self.assertTrue(proof['errors'])
        self.assertEqual(p.instances[0].closes, 0)
        p = Platform(); session = p.enter(); p.fault = 'stuck'; proof = session.stop_and_join()
        self.assertTrue(proof['threadAlive']); self.assertFalse(proof['pinsClosed']); self.assertEqual(p.instances[0].closes, 0)
    def test_pin_close_failure_consumes_attempt_and_is_never_retried(self):
        p = Platform(); session = p.enter(); p.fault = 'pin-close'
        proof = session.stop_and_join(); self.assertTrue(proof['pinCloseAttempted']); self.assertFalse(proof['pinsClosed']); self.assertTrue(proof['errors'])
        session.stop_and_join(); self.assertEqual(p.instances[0].closes, 1)
    def test_original_serve_failure_retains_authority_and_evidence_is_detached(self):
        p = Platform(); session = p.enter(); p.fault = 'serve-close'
        proof = session.stop_and_join(); self.assertFalse(proof['broker']['done']); self.assertFalse(proof['pinsClosed']); self.assertTrue(proof['errors'])
        proof['errors'].clear(); self.assertTrue(session.proof()['errors']); self.assertEqual(p.instances[0].closes, 0)


if __name__ == '__main__': unittest.main(verbosity=2)
