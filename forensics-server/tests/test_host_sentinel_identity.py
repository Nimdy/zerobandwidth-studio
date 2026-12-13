"""Host-sentinel identity proof (f5-host-sentinel-identity/v1) that replaced the 65536 PID floor.

Faithful fake proc views cover low, high, fresh-boot and colliding PIDs, PID reuse, a sentinel that
exits mid-proof, unreadable entries and a different boot. Negative controls show that a candidate
sharing the host PID namespace, or seeing a host sentinel with its own identity, is refused. The
owner-side liveness checks also run against real processes (a live child, a zombie, a reaped
child). System python3, standard library only; no namespace is created here (see
host_sentinel_namespace_qualification.py for the real-namespace runs on the Spark).
"""
import copy
import errno
import hashlib
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import types
import unittest

HERE = pathlib.Path(__file__).resolve().parents[1]
CANDIDATE = HERE / 'candidate'


def _load(name, path):
    saved = list(sys.path)
    sys.path.insert(0, str(CANDIDATE))
    try:
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path[:] = saved


proc_cpu = _load('_sentinel_test_proc_cpu', CANDIDATE / 'proc_cpu.py')
# The identity proof lives in trusted_helper.py (no new candidate module). Use the very module
# proc_cpu imported, so a refusal raised through proc_cpu is the class asserted here.
helper = proc_cpu.trusted_helper
if pathlib.Path(helper.__file__).resolve() != (CANDIDATE / 'trusted_helper.py').resolve():
    raise RuntimeError('trusted_helper resolved outside the candidate tree: ' + helper.__file__)
analyzer = _load('_sentinel_test_analyzer_cpu', CANDIDATE / 'analyzer_cpu.py')
sentinels = types.SimpleNamespace(
    SCHEMA=helper.SENTINEL_SCHEMA, ROW_SCHEMA=helper.SENTINEL_ROW_SCHEMA, BOOT_ID_PATH=helper.BOOT_ID_PATH,
    PID_MAX_LIMIT=helper.PID_MAX_LIMIT, SentinelRefusal=helper.SentinelRefusal, pin=helper.pin_sentinels,
    observe=helper.observe_sentinels, confirm_live=helper.confirm_sentinels_live, check_rows=helper.check_sentinel_rows,
    validate=helper.validate_sentinels, pids=helper.sentinel_pids, by_role=helper.sentinel_by_role,
    proc_reader=helper.sentinel_proc_reader)

BOOT = '0b6f3a52-8d1e-4c2a-9f61-2b7c9d0e4a11'
OTHER_BOOT = '7d2c1e90-5a4b-4c3d-8e2f-1a0b9c8d7e6f'
HOST = 'pid:[4026531836]'
PRIVATE = 'pid:[4026532901]'
OTHER = 'pid:[4026532999]'
TIME = 'time:[4026531834]'
OTHER_TIME = 'time:[4026532950]'


def stat_line(pid, state, start):
    # Field 2 holds spaces and parentheses, as a real comm may; field 22 is the start time.
    return '%d (py (x) y) %s %s %d %s\n' % (pid, state, ' '.join(['0'] * 18), start, ' '.join(['0'] * 30))


class FakeProc:
    """One proc mount as one observer sees it: lstat, bounded text read, readlink and getpid.

    self_pid is the observer's PID in its own namespace; self_nspid is what this proc's
    /proc/self/status shows for it (one level when the proc is rooted at the observer's namespace,
    more when the proc belongs to an ancestor namespace), and self_link is /proc/self."""

    def __init__(self, own_ns, processes, boot=BOOT, denied=(), self_pid=3, self_nspid=None, self_link=None, time_ns=TIME):
        self.own_ns = own_ns
        self.processes = copy.deepcopy(processes)  # pid -> {'start', 'state', 'ns', 'NSpid'}
        self.boot = boot
        self.denied = set(denied)
        self.self_pid = self_pid
        self.self_nspid = [self_pid] if self_nspid is None else self_nspid
        self.self_link = str(self_pid) if self_link is None else self_link
        self.time_ns = time_ns
        self.calls = []

    def _guard(self, path):
        self.calls.append(path)
        if path in self.denied:
            raise PermissionError(errno.EACCES, 'denied', path)

    def _process(self, path):
        parts = path.split('/')
        if len(parts) < 3 or parts[1] != 'proc' or not parts[2].isdecimal() or int(parts[2]) not in self.processes:
            raise FileNotFoundError(errno.ENOENT, 'absent', path)
        return int(parts[2]), self.processes[int(parts[2])], '/'.join(parts[3:])

    def stat(self, path):
        self._guard(path)
        pid, _, rest = self._process(path)
        if rest:
            raise FileNotFoundError(errno.ENOENT, 'absent', path)
        return types.SimpleNamespace(st_mode=0o40555, st_ino=pid)

    def read(self, path):
        self._guard(path)
        if path == sentinels.BOOT_ID_PATH:
            return self.boot + '\n'
        if path == '/proc/self/status':
            nspid = ' '.join(str(x) for x in self.self_nspid)
            return 'Name:\tpy\nState:\tR\nTgid:\t%d\nPid:\t%d\nNSpid:\t%s\n' % (self.self_nspid[0], self.self_nspid[0], nspid)
        pid, row, rest = self._process(path)
        if rest == 'stat':
            return stat_line(pid, row['state'], row['start'])
        if rest == 'status':
            nspid = ' '.join(str(x) for x in row['NSpid'])
            return 'Name:\tpy\nState:\t%s\nTgid:\t%d\nPid:\t%d\nNSpid:\t%s\n' % (row['state'], pid, pid, nspid)
        raise FileNotFoundError(errno.ENOENT, 'absent', path)

    def readlink(self, path):
        self._guard(path)
        if path == '/proc/self':
            return self.self_link
        if path == '/proc/self/ns/pid':
            return self.own_ns
        if path == '/proc/self/ns/time':
            return self.time_ns
        pid, row, rest = self._process(path)
        if rest == 'ns/pid':
            return row['ns']
        if rest == 'exe':
            return '/usr/bin/python3.12'
        raise FileNotFoundError(errno.ENOENT, 'absent', path)

    def getpid(self):
        return self.self_pid

    def reader(self):
        return {'stat': self.stat, 'read': self.read, 'readlink': self.readlink, 'getpid': self.getpid}


def host_view(owner, bootstrap, helper_pid, starts=(1000, 2000, 2001), states=('S', 'S', 'S'), boot=BOOT, ns=None):
    rows = {}
    for (pid, start, state) in zip((owner, bootstrap, helper_pid), starts, states):
        rows[pid] = {'start': start, 'state': state, 'ns': HOST if ns is None else ns.get(pid, HOST), 'NSpid': [pid]}
    return FakeProc(HOST, rows, boot=boot, self_pid=owner)


def candidate_view(local, own_ns=PRIVATE, boot=BOOT, denied=(), self_pid=3, **kw):
    """local: {pid: start} of the candidate's own namespace-local processes."""
    rows = {pid: {'start': start, 'state': 'S', 'ns': own_ns, 'NSpid': [pid]} for pid, start in local.items()}
    return FakeProc(own_ns, rows, boot=boot, denied=denied, self_pid=self_pid, **kw)


def descriptor(owner, bootstrap, helper_pid, starts=(1000, 2000, 2001)):
    return sentinels.pin([('owner', owner), ('bootstrap', bootstrap), ('helper', helper_pid)],
                         host_view(owner, bootstrap, helper_pid, starts).reader())


class IdentityPin(unittest.TestCase):
    def test_pin_records_start_time_boot_and_host_namespace(self):
        d = descriptor(39910, 41246, 41247)
        self.assertEqual(d, {'schema': sentinels.SCHEMA, 'bootId': BOOT, 'hostPidNamespace': HOST, 'hostTimeNamespace': TIME, 'sentinels': [
            {'role': 'owner', 'pid': 39910, 'startTicks': 1000}, {'role': 'bootstrap', 'pid': 41246, 'startTicks': 2000},
            {'role': 'helper', 'pid': 41247, 'startTicks': 2001}]})

    def test_pin_refuses_a_sentinel_outside_the_owner_pid_namespace(self):
        view = host_view(10, 11, 12, ns={12: OTHER})
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'outside the owner PID namespace: helper'):
            sentinels.pin([('owner', 10), ('bootstrap', 11), ('helper', 12)], view.reader())

    def test_pin_refuses_a_dead_or_changing_sentinel(self):
        view = host_view(10, 11, 12, states=('S', 'Z', 'S'))
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'changed while it was pinned: bootstrap'):
            sentinels.pin([('owner', 10), ('bootstrap', 11), ('helper', 12)], view.reader())
        view = host_view(10, 11, 12)
        original = view.read
        reads = []

        def reused(path):
            text = original(path)
            if path == '/proc/12/stat':
                reads.append(path)
                if len(reads) == 2:  # the number is reaped and reused between the two reads
                    return stat_line(12, 'S', 9999)
            return text
        reader = view.reader()
        reader['read'] = reused
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'changed while it was pinned: helper'):
            sentinels.pin([('owner', 10), ('bootstrap', 11), ('helper', 12)], reader)

    def test_pin_refuses_a_proc_not_rooted_at_the_owner_namespace(self):
        # The owner reads a proc of an ancestor PID namespace: its own NSpid has two levels there,
        # or /proc/self resolves to its outer number. NSpid and ns links would mean nothing.
        roles = [('owner', 10), ('bootstrap', 11), ('helper', 12)]
        for changes in ({'self_nspid': [900, 10]}, {'self_link': '900'}, {'self_nspid': [11]}):
            view = host_view(10, 11, 12)
            for key, value in changes.items():
                setattr(view, key, value)
            with self.assertRaisesRegex(sentinels.SentinelRefusal, 'proc is not rooted at the observer PID namespace', msg=changes):
                sentinels.pin(roles, view.reader())

    def test_pin_refuses_a_boot_or_namespace_change_while_pinning(self):
        roles = [('owner', 10), ('bootstrap', 11), ('helper', 12)]
        view = host_view(10, 11, 12)
        original = view.read
        boots = []

        def rebooted(path):
            if path == sentinels.BOOT_ID_PATH:
                boots.append(path)
                return (BOOT if len(boots) == 1 else OTHER_BOOT) + '\n'
            return original(path)
        reader = view.reader()
        reader['read'] = rebooted
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'host boot identity changed while pinning'):
            sentinels.pin(roles, reader)
        for link, other in (('/proc/self/ns/time', OTHER_TIME), ('/proc/self/ns/pid', OTHER)):
            view = host_view(10, 11, 12)
            links = []

            def moved(path, view=view, link=link, other=other):
                if path == link:
                    links.append(path)
                    if len(links) > 1:
                        return other
                return FakeProc.readlink(view, path)
            reader = view.reader()
            reader['readlink'] = moved
            with self.assertRaisesRegex(sentinels.SentinelRefusal, 'owner namespaces changed while pinning', msg=link):
                sentinels.pin(roles, reader)
            links.clear()

    def test_pin_refuses_a_stat_naming_another_pid(self):
        view = host_view(10, 11, 12)
        original = view.read

        def other(path):
            return stat_line(13, 'S', 2001) if path == '/proc/12/stat' else original(path)
        reader = view.reader()
        reader['read'] = other
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'proc stat names another PID'):
            sentinels.pin([('owner', 10), ('bootstrap', 11), ('helper', 12)], reader)

    def test_validate_is_closed_and_bounded(self):
        good = descriptor(10, 11, 12)
        sentinels.validate(good)
        bad = []
        for mutate in (lambda d: d.update(schema='f5-host-sentinel-identity/v0'), lambda d: d.update(extra=1),
                       lambda d: d['sentinels'][0].update(pid=1), lambda d: d['sentinels'][0].update(pid=sentinels.PID_MAX_LIMIT + 1),
                       lambda d: d['sentinels'][2].update(pid=10), lambda d: d['sentinels'].reverse(),
                       lambda d: d['sentinels'].pop(), lambda d: d['sentinels'][1].update(startTicks=-1),
                       lambda d: d['sentinels'][1].update(startTicks='2000'), lambda d: d.update(bootId='not-a-boot'),
                       lambda d: d.update(hostPidNamespace='net:[1]'), lambda d: d['sentinels'][0].update(extra=True),
                       lambda d: d.update(hostTimeNamespace='pid:[4026531834]'), lambda d: d.pop('hostTimeNamespace')):
            value = copy.deepcopy(good)
            mutate(value)
            bad.append(value)
        for value in bad:
            with self.assertRaises(sentinels.SentinelRefusal, msg=json.dumps(value)):
                sentinels.validate(value)
        # The numeric floor is gone: the smallest and the largest valid PIDs are accepted.
        sentinels.validate(descriptor(2, 3, sentinels.PID_MAX_LIMIT))


class CandidateObservation(unittest.TestCase):
    def test_high_pids_are_absent(self):
        d = descriptor(700001, 700002, 700003)
        rows = sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 3: 5001}).reader())
        self.assertEqual([r['disposition'] for r in rows], ['absent'] * 3)
        self.assertTrue(all(r['statErrno'] == r['statusReadErrno'] == r['exeReadlinkErrno'] == errno.ENOENT for r in rows))
        sentinels.check_rows(d, rows, PRIVATE)

    def test_low_pids_after_a_wrapped_counter_are_absent(self):
        # The refused Spark attempt of 2026-12-11: [39910, 41246, 41247].
        d = descriptor(39910, 41246, 41247)
        rows = sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 3: 5001}).reader())
        self.assertEqual([r['disposition'] for r in rows], ['absent'] * 3)
        sentinels.check_rows(d, rows, PRIVATE)

    def test_fresh_boot_single_and_double_digit_sentinels(self):
        for pids in ((4, 9, 10), (5, 7, 8), (61, 62, 99)):
            d = descriptor(*pids)
            rows = sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 2: 5001}).reader())
            self.assertEqual([r['disposition'] for r in rows], ['absent'] * 3, pids)
            sentinels.check_rows(d, rows, PRIVATE)

    def test_collision_with_a_namespace_local_process_is_proven_distinct(self):
        # Host owner PID 2 and bootstrap PID 3 equal the candidate's mounter (2) and analyzer (3).
        d = descriptor(2, 3, 9, starts=(100, 4000, 4001))
        rows = sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 2: 5001, 3: 5002}).reader())
        self.assertEqual([r['disposition'] for r in rows], ['namespace-local-distinct', 'namespace-local-distinct', 'absent'])
        self.assertEqual(rows[0]['local'], {'startTicks': 5001, 'NSpid': [2], 'pidNamespace': PRIVATE})
        sentinels.check_rows(d, rows, PRIVATE)

    def test_colliding_process_that_changes_during_the_proof_is_refused(self):
        d = descriptor(2, 3, 9, starts=(100, 4000, 4001))
        view = candidate_view({1: 5000, 2: 5001, 3: 5002})
        original = view.read
        reads = []

        def reused(path):
            if path == '/proc/2/stat':
                reads.append(path)
                if len(reads) == 2:  # local PID 2 exits and the number is reused between the two reads
                    return stat_line(2, 'S', 6000)
            return original(path)
        reader = view.reader()
        reader['read'] = reused
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'process at a host sentinel PID changed during the proof'):
            sentinels.observe(d, PRIVATE, reader)

    def test_stat_naming_another_pid_is_refused(self):
        d = descriptor(2, 3, 9, starts=(100, 4000, 4001))
        view = candidate_view({1: 5000, 2: 5001, 3: 5002})
        original = view.read

        def other(path):
            return stat_line(7, 'S', 5001) if path == '/proc/2/stat' else original(path)
        reader = view.reader()
        reader['read'] = other
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'proc stat names another PID'):
            sentinels.observe(d, PRIVATE, reader)

    def test_status_naming_another_process_is_refused(self):
        # An inconsistent identity read (status Pid is not the number looked up) is never accepted,
        # even when its NSpid line alone would look local.
        d = descriptor(2, 3, 9, starts=(100, 4000, 4001))
        view = candidate_view({1: 5000, 2: 5001, 3: 5002})
        original = view.read

        def other(path):
            if path == '/proc/2/status':
                return 'Name:\tpy\nState:\tS\nTgid:\t7\nPid:\t7\nNSpid:\t2\n'
            return original(path)
        reader = view.reader()
        reader['read'] = other
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'not local to this namespace: owner'):
            sentinels.observe(d, PRIVATE, reader)

    def test_negative_control_proc_of_an_ancestor_pid_namespace_is_refused(self):
        # Review E2s: a reader in the private PID namespace (own link correct) that reads the owner's
        # proc. There its own NSpid has two levels and /proc/self is its outer number; the owner is
        # visible at its host number with NSpid [n]. A time namespace offset makes the start time
        # differ, so only the rooting proof stands between this view and acceptance.
        d = descriptor(2, 41246, 41247, starts=(100, 4000, 4001))
        processes = {2: {'start': 100 + 100000, 'state': 'S', 'ns': PRIVATE, 'NSpid': [2]},
                     41246: {'start': 4000 + 100000, 'state': 'S', 'ns': PRIVATE, 'NSpid': [41246]},
                     41247: {'start': 4001 + 100000, 'state': 'S', 'ns': PRIVATE, 'NSpid': [41247]}}
        for kw in ({'self_nspid': [41250, 3], 'self_link': '41250'}, {'self_nspid': [41250, 3]}, {'self_link': '41250'}):
            view = FakeProc(PRIVATE, processes, self_pid=3, **kw)
            with self.assertRaisesRegex(sentinels.SentinelRefusal, 'proc is not rooted at the observer PID namespace', msg=kw):
                sentinels.observe(d, PRIVATE, view.reader())
        # The same reader, rooted correctly but in a time namespace of its own, is refused before
        # any start time is compared.
        view = FakeProc(PRIVATE, processes, self_pid=3, time_ns=OTHER_TIME)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'candidate time namespace differs from the host sentinel pin'):
            sentinels.observe(d, PRIVATE, view.reader())

    def test_candidate_time_namespace_must_be_the_owner_time_namespace(self):
        # Review E1b: a candidate-made time namespace can shift a local start time onto (or away
        # from) the pinned one. Start times are only compared in the owner's time namespace.
        d = descriptor(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'candidate time namespace differs from the host sentinel pin'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 3: 5001}, time_ns=OTHER_TIME).reader())
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'invalid time namespace identity'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 3: 5001}, time_ns='pid:[4026531834]').reader())

    def test_pid_collision_carrying_the_sentinel_identity_is_refused(self):
        # Same number and same start time: nothing proves it is not the sentinel itself.
        d = descriptor(2, 30, 31, starts=(5001, 4000, 4001))
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'carries the sentinel identity: owner'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 2: 5001}).reader())

    def test_negative_control_candidate_in_the_host_pid_namespace_is_refused(self):
        # An incorrectly isolated candidate: no private PID namespace, host proc. Its own namespace
        # is the host's, and the sentinels are visible with their own identities.
        d = descriptor(39910, 41246, 41247)
        host = host_view(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'shares the host PID namespace'):
            sentinels.observe(d, HOST, host.reader())
        # Even if the namespace link were misreported as private, the visible sentinels refuse.
        host.own_ns = PRIVATE
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'in another PID namespace: owner'):
            sentinels.observe(d, PRIVATE, host.reader())

    def test_negative_control_host_proc_view_from_a_private_namespace_is_refused(self):
        # A private PID namespace with the host's proc still mounted: /proc/<sentinel> resolves to the
        # host process, whose NSpid is not a single local level of this namespace.
        d = descriptor(39910, 41246, 41247)
        view = candidate_view({1: 5000, 3: 5001})
        view.processes[39910] = {'start': 1000, 'state': 'S', 'ns': HOST, 'NSpid': [39910]}
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'another PID namespace: owner'):
            sentinels.observe(d, PRIVATE, view.reader())
        view.processes[39910] = {'start': 7777, 'state': 'S', 'ns': PRIVATE, 'NSpid': [39910, 4]}
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'not local to this namespace: owner'):
            sentinels.observe(d, PRIVATE, view.reader())

    def test_unreadable_entries_refuse(self):
        d = descriptor(2, 30, 31, starts=(100, 4000, 4001))
        for denied in ('/proc/2/ns/pid', '/proc/2/stat', '/proc/2/status'):
            with self.assertRaisesRegex(sentinels.SentinelRefusal, 'cannot be established: owner', msg=denied):
                sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 2: 5001}, denied=(denied,)).reader())
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'visibility is unproven: bootstrap'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, denied=('/proc/30',)).reader())
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'absence is inconsistent: helper'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, denied=('/proc/31/status',)).reader())
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'absence is inconsistent: helper'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, denied=('/proc/31/exe',)).reader())
        with self.assertRaises(PermissionError):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, denied=(sentinels.BOOT_ID_PATH,)).reader())

    def test_mismatched_boot_and_namespace_pins_refuse(self):
        d = descriptor(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'boot identity differs'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, boot=OTHER_BOOT).reader())
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'differs from its pin'):
            sentinels.observe(d, PRIVATE, candidate_view({1: 5000}, own_ns=OTHER).reader())

    def test_owner_check_rows_refuses_tampered_observations(self):
        d = descriptor(2, 3, 9, starts=(100, 4000, 4001))
        good = sentinels.observe(d, PRIVATE, candidate_view({1: 5000, 2: 5001, 3: 5002}).reader())
        tampered = []
        for mutate in (lambda r: r[2].update(statErrno=None), lambda r: r[2].update(local={'startTicks': 1, 'NSpid': [9], 'pidNamespace': PRIVATE}),
                       lambda r: r[0]['local'].update(startTicks=100), lambda r: r[0]['local'].update(pidNamespace=HOST),
                       lambda r: r[0]['local'].update(NSpid=[2, 1]), lambda r: r[0].update(statErrno=errno.ENOENT),
                       lambda r: r[1].update(disposition='visible'), lambda r: r[2].update(pid=10), lambda r: r.reverse(),
                       lambda r: r.pop(), lambda r: r[0].update(schema='f5-host-sentinel-observation/v0'), lambda r: r[2].update(extra=1)):
            rows = copy.deepcopy(good)
            mutate(rows)
            tampered.append(rows)
        for rows in tampered:
            with self.assertRaises(sentinels.SentinelRefusal, msg=json.dumps(rows)):
                sentinels.check_rows(d, rows, PRIVATE)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'shares the host PID namespace'):
            sentinels.check_rows(d, good, HOST)


class Liveness(unittest.TestCase):
    def test_live_sentinels_confirm(self):
        d = descriptor(39910, 41246, 41247)
        rows = sentinels.confirm_live(d, host_view(39910, 41246, 41247).reader())
        self.assertEqual([(r['role'], r['startTicks']) for r in rows], [('owner', 1000), ('bootstrap', 2000), ('helper', 2001)])

    def test_pid_reuse_is_refused(self):
        d = descriptor(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'now names another process: helper'):
            sentinels.confirm_live(d, host_view(39910, 41246, 41247, starts=(1000, 2000, 88888)).reader())

    def test_sentinel_that_exits_mid_proof_is_refused(self):
        d = descriptor(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: bootstrap'):
            sentinels.confirm_live(d, host_view(39910, 41246, 41247, states=('S', 'Z', 'S')).reader())
        gone = host_view(39910, 41246, 41247)
        del gone.processes[41246]
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: bootstrap'):
            sentinels.confirm_live(d, gone.reader())
        # Only the named roles are liveness witnesses (the analyzer proof runs after the helper is reaped).
        del gone.processes[41247]
        gone.processes[41246] = {'start': 2000, 'state': 'S', 'ns': HOST, 'NSpid': [41246]}
        self.assertEqual(len(sentinels.confirm_live(d, gone.reader(), ('owner', 'bootstrap'))), 2)

    def test_other_boot_or_namespace_is_refused(self):
        d = descriptor(39910, 41246, 41247)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'boot identity differs'):
            sentinels.confirm_live(d, host_view(39910, 41246, 41247, boot=OTHER_BOOT).reader())
        view = host_view(39910, 41246, 41247)
        view.own_ns = PRIVATE
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'outside the host PID namespace'):
            sentinels.confirm_live(d, view.reader())
        view = host_view(39910, 41246, 41247)
        view.time_ns = OTHER_TIME
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'liveness observer time namespace differs from the pin'):
            sentinels.confirm_live(d, view.reader())
        view = host_view(39910, 41246, 41247)
        view.self_nspid = [77, 39910]
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'proc is not rooted at the observer PID namespace'):
            sentinels.confirm_live(d, view.reader())


class TrustedHelper(unittest.TestCase):
    def bundle(self, d, bootstrap=41246, init=41250):
        return {'schema': helper.BUNDLE_SCHEMA, 'namespaces': [], 'target': {'bootstrapHostPid': bootstrap, 'initHostPid': init},
                'hostSentinels': d}

    def test_helper_independently_identifies_the_sentinels_before_setns(self):
        d = descriptor(39910, 41246, 41247)
        rows = helper.verify_bundle_sentinels(self.bundle(d), 39910, 41247, {'proc_reader': host_view(39910, 41246, 41247).reader()})
        self.assertEqual(len(rows), 3)
        with self.assertRaisesRegex(RuntimeError, 'Owner, helper and bootstrap must be host sentinels'):
            helper.verify_bundle_sentinels(self.bundle(d), 39911, 41247, {'proc_reader': host_view(39910, 41246, 41247).reader()})
        with self.assertRaisesRegex(RuntimeError, 'Owner, helper and bootstrap must be host sentinels'):
            helper.verify_bundle_sentinels(self.bundle(d, bootstrap=41249), 39910, 41247, {'proc_reader': host_view(39910, 41246, 41247).reader()})
        with self.assertRaisesRegex(RuntimeError, 'Namespace init cannot be a host sentinel'):
            helper.verify_bundle_sentinels(self.bundle(d, init=41247), 39910, 41247, {'proc_reader': host_view(39910, 41246, 41247).reader()})
        # The helper's own reading of the owner disagrees with the pin: refused before any setns.
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'now names another process: owner'):
            helper.verify_bundle_sentinels(self.bundle(d), 39910, 41247, {'proc_reader': host_view(39910, 41246, 41247, starts=(1, 2000, 2001)).reader()})

    def fake_api(self, view, local_pid, listed):
        ops = types.SimpleNamespace(
            getpid=lambda: local_pid, getppid=lambda: 0, listdir=lambda path: [str(p) for p in listed] + ['self', 'sys'],
            readlink=lambda path: str(local_pid) if path == '/proc/self' else view.readlink(path),
            stat=lambda path, follow_symlinks=True: view.stat(path), sched_getaffinity=lambda pid: {2, 3})
        texts = {'/proc/self/attr/current': 'unconfined\n', '/proc/self/mountinfo': 'fresh proc\n'}
        paths = types.SimpleNamespace(Path=lambda path: types.SimpleNamespace(read_text=lambda: texts[path] if path in texts else view.read(path)))
        status = {'/proc/self/status': {'Pid': str(local_pid), 'Tgid': str(local_pid), 'NSpid': str(local_pid), 'NStgid': str(local_pid)},
                  '/proc/1/status': {'Pid': '1', 'Tgid': '1', 'NSpid': '1', 'NStgid': '1'}}
        return {'os': ops, 'pathlib': paths, 'read_status': lambda path: status[path],
                'namespaces': lambda root, phase: {'namespaces': {'pid': view.own_ns, 'pid_for_children': view.own_ns}}}

    def test_fresh_proc_proof_with_low_and_colliding_host_pids(self):
        d = descriptor(2, 41246, 41247, starts=(100, 4000, 4001))
        view = candidate_view({1: 5000, 2: 5001}, self_pid=2)
        proof = helper.collect_proc_proof(d, self.fake_api(view, 2, [1, 2]))
        self.assertEqual([r['disposition'] for r in proof['hostSentinels']], ['namespace-local-distinct', 'absent', 'absent'])
        sentinels.check_rows(d, proof['hostSentinels'], PRIVATE)

    def test_fresh_proc_proof_refuses_a_visible_host_sentinel(self):
        d = descriptor(39910, 41246, 41247)
        view = candidate_view({1: 5000, 2: 5001}, self_pid=2)
        view.processes[41246] = {'start': 2000, 'state': 'S', 'ns': HOST, 'NSpid': [41246]}
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'another PID namespace: bootstrap'):
            helper.collect_proc_proof(d, self.fake_api(view, 2, [1, 2]))
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'invalid host sentinel identity shape'):
            helper.collect_proc_proof([39910, 41246, 41247], self.fake_api(candidate_view({1: 5000, 2: 5001}, self_pid=2), 2, [1, 2]))


def analyzer_config(stage, d, pids=None, private=PRIVATE):
    root = stage / 'artifacts'
    record = {'path': str(stage / 'python'), 'sha256': 'a' * 64, 'byteLength': 1}
    return {'schema': analyzer.SCHEMA, 'sourceHashes': {name: 'b' * 64 for name in analyzer.SOURCE_NAMES},
            'executable': record, 'namespaces': {'user': 'user:[1]', 'mnt': 'mnt:[2]', 'net': 'net:[3]', 'ipc': 'ipc:[4]',
                                                 'pid': private, 'pid_for_children': private},
            'scopePath': '/user.slice/exact.scope', 'hostSentinelPids': sentinels.pids(d) if pids is None else pids,
            'hostSentinels': d, 'artifactRoot': str(root), 'input': {'path': str(root / 'input.bin'), 'sha256': 'c' * 64, 'byteLength': 3},
            'outputPath': str(root / 'output.bin'), 'deniedFile': {'path': str(stage / 'denied.bin'), 'sha256': 'd' * 64, 'byteLength': 3},
            'stdio': {}}


def stage_dir(case):
    holder = tempfile.TemporaryDirectory()
    case.addCleanup(holder.cleanup)
    return pathlib.Path(holder.name)


PREPARE_PROBE = r'''
import ctypes, importlib.util, json, sys
stage = sys.argv[1]
config = json.loads(sys.stdin.read())
if ctypes.CDLL(None, use_errno=True).prctl(38, 1, 0, 0, 0) != 0:  # NNP, as the final image inherits it
    raise SystemExit('NNP')
sys.path.insert(0, stage)
spec = importlib.util.spec_from_file_location('prepare_probe_analyzer', stage + '/analyzer_cpu.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
try:
    module.prepare(config, 3)
    print(json.dumps({'refused': None}))
except module.Refusal as exc:
    print(json.dumps({'refused': str(exc)}))
'''


def prepare_refusal(config):
    """Run the real analyzer prepare() in a fresh single-threaded NNP child, up to its first refusal.
    Without the confined namespace it cannot get far, but every step before the interpreter check
    (closed config, zero caps, source bytes, the identity module and its config check) is real."""
    run = subprocess.run([sys.executable, '-I', '-B', '-c', PREPARE_PROBE, str(CANDIDATE)], input=json.dumps(config),
                         capture_output=True, text=True, timeout=60)
    if run.returncode != 0:
        raise AssertionError(run.stderr[-2000:])
    return json.loads(run.stdout)['refused']


class AnalyzerConfig(unittest.TestCase):
    def test_v2_config_accepts_low_pids_and_binds_the_identities(self):
        stage = stage_dir(self)
        d = descriptor(39910, 41246, 41247)
        config = analyzer_config(stage, d)
        analyzer.validate_config(config, stage)
        analyzer.check_host_sentinel_config(config, helper)
        rows = analyzer.observe_host_sentinels(config, PRIVATE, helper, candidate_view({1: 5000, 3: 5001}).reader())
        self.assertEqual([r['disposition'] for r in rows], ['absent'] * 3)
        fresh = analyzer_config(stage, descriptor(4, 9, 10))
        analyzer.validate_config(fresh, stage)
        analyzer.check_host_sentinel_config(fresh, helper)

    def test_prepare_checks_the_pinned_identities_after_verifying_the_sources(self):
        # The real prepare(), wired as production runs it: a swapped PID list or a host PID namespace
        # refuses at check_host_sentinel_config; a good config passes it and stops at the next step.
        d = descriptor(39910, 41246, 41247)
        hashes = {name: hashlib.sha256((CANDIDATE / name).read_bytes()).hexdigest() for name in analyzer.SOURCE_NAMES}

        def config(**kw):
            value = analyzer_config(CANDIDATE, d, **kw)
            value['sourceHashes'] = dict(hashes)
            return value
        self.assertEqual(prepare_refusal(config(pids=[41246, 39910, 41247])), 'host sentinel PIDs differ from their pinned identities')
        self.assertEqual(prepare_refusal(config(private=HOST)), 'private PID namespace is the host PID namespace')
        self.assertEqual(prepare_refusal(config()), 'wrong final interpreter')
        drift = config()
        drift['sourceHashes']['trusted_helper.py'] = 'e' * 64
        self.assertEqual(prepare_refusal(drift), 'source drift: trusted_helper.py')

    def test_post_policy_sentinel_checks(self):
        # Absent numbers must still be ENOENT after the final policy; a namespace-local number must
        # still name a process (here: this process, and a PID above any kernel limit for the vanished case).
        missing = helper.PID_MAX_LIMIT
        rows = [{'pid': missing, 'disposition': 'absent'}, {'pid': os.getpid(), 'disposition': 'namespace-local-distinct'},
                {'pid': missing, 'disposition': 'namespace-local-distinct'}]
        checks = analyzer.sentinel_post_policy_checks(rows)
        self.assertEqual([(kind, name, allowed) for kind, name, _, allowed in checks], [
            ('denied', 'host-pid-stat-absent:%d' % missing, (errno.ENOENT,)), ('denied', 'host-pid-exe-link-absent:%d' % missing, (errno.ENOENT,)),
            ('positive', 'host-pid-number-namespace-local:%d' % os.getpid(), None), ('positive', 'host-pid-number-namespace-local:%d' % missing, None)])
        for _, _, operation, _ in checks[:2]:
            with self.assertRaises(FileNotFoundError):
                operation()
        checks[2][2]()
        with self.assertRaises(FileNotFoundError):
            checks[3][2]()

    def test_v2_config_refusals(self):
        stage = stage_dir(self)
        d = descriptor(39910, 41246, 41247)
        old = analyzer_config(stage, d)
        old['schema'] = 'f5-proccpu-config/v1'
        with self.assertRaisesRegex(analyzer.Refusal, 'unknown config version'):
            analyzer.validate_config(old, stage)
        missing = analyzer_config(stage, d)
        del missing['hostSentinels']
        with self.assertRaisesRegex(analyzer.Refusal, 'invalid closed config'):
            analyzer.validate_config(missing, stage)
        bare = analyzer_config(stage, d)
        bare['hostSentinels'] = sentinels.pids(d)  # numbers without identities
        with self.assertRaisesRegex(analyzer.Refusal, 'missing host sentinel identities'):
            analyzer.validate_config(bare, stage)
        for pids in ([1, 41246, 41247], [39910, 41246], [39910, 39910, 41247], [39910, 41246, 4194305]):
            with self.assertRaisesRegex(analyzer.Refusal, 'invalid host sentinel list'):
                analyzer.validate_config(analyzer_config(stage, d, pids=pids), stage)
        swapped = analyzer_config(stage, d, pids=[41246, 39910, 41247])
        analyzer.validate_config(swapped, stage)
        with self.assertRaisesRegex(analyzer.Refusal, 'differ from their pinned identities'):
            analyzer.check_host_sentinel_config(swapped, helper)
        shared = analyzer_config(stage, d, private=HOST)
        with self.assertRaisesRegex(analyzer.Refusal, 'private PID namespace is the host PID namespace'):
            analyzer.check_host_sentinel_config(shared, helper)
        visible = candidate_view({1: 5000})
        visible.processes[41247] = {'start': 2001, 'state': 'S', 'ns': HOST, 'NSpid': [41247]}
        with self.assertRaisesRegex(analyzer.Refusal, 'host PID visible in fresh proc or its identity unproven'):
            analyzer.observe_host_sentinels(analyzer_config(stage, d), PRIVATE, helper, visible.reader())


class RealHostProcesses(unittest.TestCase):
    """Owner-side pin and liveness against the live kernel: real children, a zombie, a reaped child."""

    def spawn(self):
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])
        self.addCleanup(lambda: (child.poll() is None and child.kill(), child.wait()))
        return child

    def wait_state(self, pid, states):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            raw = pathlib.Path('/proc/%d/stat' % pid).read_text()
            if raw[raw.rindex(')') + 2] in states:
                return
            time.sleep(.01)
        self.fail('process %d never reached %s' % (pid, states))

    def test_pin_and_confirm_live_children_then_a_zombie_then_a_reaped_child(self):
        bootstrap, child = self.spawn(), self.spawn()
        reader = sentinels.proc_reader()
        d = sentinels.pin([('owner', os.getpid()), ('bootstrap', bootstrap.pid), ('helper', child.pid)], reader)
        self.assertEqual(d['hostPidNamespace'], os.readlink('/proc/self/ns/pid'))
        self.assertEqual(d['bootId'], pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip())
        self.assertEqual(len(sentinels.confirm_live(d, reader)), 3)
        child.kill()
        self.wait_state(child.pid, ('Z',))  # killed, not yet reaped: a zombie is not alive
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: helper'):
            sentinels.confirm_live(d, reader)
        child.wait()
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: helper'):
            sentinels.confirm_live(d, reader)
        self.assertEqual(len(sentinels.confirm_live(d, reader, ('owner', 'bootstrap'))), 2)

    def test_owner_liveness_record_refuses_a_terminal_pidfd(self):
        # Production wiring shared by parent() and the spatial events owner: a sentinel child whose
        # pinned pidfd is terminal refuses the stage, and nothing is recorded for it.
        child = self.spawn()
        fd = os.pidfd_open(child.pid)
        self.addCleanup(os.close, fd)
        report, rows = {}, [{'role': 'helper', 'pid': child.pid}]
        self.assertIs(proc_cpu.record_host_sentinel_liveness(report, {child.pid: fd}, {'helper': child}, 'proc-mounted', ('helper',), rows), rows)
        self.assertEqual(report['hostSentinelLiveness'], [{'stage': 'proc-mounted', 'rows': rows, 'pidfdLive': ['helper']}])
        child.kill()
        child.wait()
        with self.assertRaisesRegex(RuntimeError, 'host sentinel exited during the proof: helper'):
            proc_cpu.record_host_sentinel_liveness(report, {child.pid: fd}, {'helper': child}, 'init-proc-verified', ('helper',), rows)
        self.assertEqual([entry['stage'] for entry in report['hostSentinelLiveness']], ['proc-mounted'])

    def proof(self, d, rows=None):
        identity = {'NSpid': [41250, 2], 'startTicks': 5001, 'namespaces': {'pid': PRIVATE}}
        return ({'pid': 2, 'procSelf': '2', 'affinity': [0, 1], 'apparmor': 'unconfined', 'namespaces': identity['namespaces'],
                 'selfStatus': {'NSpid': '2', 'Pid': '2', 'Tgid': '2'}, 'pid1Status': {'NSpid': '1', 'Pid': '1', 'Tgid': '1'},
                 'numericProcPids': [1, 2], 'hostSentinels': rows}, identity)

    def test_owner_confirm_proc_proof_requires_matching_rows_and_live_sentinels(self):
        bootstrap, child = self.spawn(), self.spawn()
        anchors = {role: proc_cpu.identity(process.pid) for role, process in (('bootstrap', bootstrap), ('helper', child))}
        d = proc_cpu.pin_host_sentinels(bootstrap.pid, child.pid, anchors)
        absent = [{'schema': sentinels.ROW_SCHEMA, 'role': r['role'], 'pid': r['pid'], 'disposition': 'absent', 'statErrno': errno.ENOENT,
                   'statusReadErrno': errno.ENOENT, 'exeReadlinkErrno': errno.ENOENT, 'local': None} for r in d['sentinels']]
        proof, identity = self.proof(d, absent)
        live = proc_cpu.confirm_proc_proof(proof, identity, identity, d, 'unconfined', [1, 2])
        self.assertEqual([r['role'] for r in live], ['owner', 'bootstrap', 'helper'])
        exposed = copy.deepcopy(absent)
        exposed[1].update(statErrno=None)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'host PID exposed or absence unproven'):
            proc_cpu.confirm_proc_proof(self.proof(d, exposed)[0], identity, identity, d, 'unconfined', [1, 2])
        with self.assertRaisesRegex(RuntimeError, 'differs from its spawn identity: helper'):
            proc_cpu.pin_host_sentinels(bootstrap.pid, child.pid, {'bootstrap': {'startTicks': d['sentinels'][1]['startTicks']}, 'helper': {'startTicks': 1}})
        child.kill()
        child.wait()
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: helper'):
            proc_cpu.confirm_proc_proof(proof, identity, identity, d, 'unconfined', [1, 2])
        event = {'hostSentinelSchema': sentinels.SCHEMA, 'hostSentinels': absent}
        self.assertEqual(len(proc_cpu.confirm_analyzer_sentinels(event, d, identity, True)), 2)
        # The owner validates the analyzer's rows itself: an exposed row, or an analyzer that
        # reports the host PID namespace as its own, refuses before any liveness reading.
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'host PID exposed or absence unproven'):
            proc_cpu.confirm_analyzer_sentinels({**event, 'hostSentinels': exposed}, d, identity, True)
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'candidate shares the host PID namespace'):
            proc_cpu.confirm_analyzer_sentinels(event, d, {'namespaces': {'pid': d['hostPidNamespace']}}, True)
        with self.assertRaisesRegex(RuntimeError, 'helper is not settled'):
            proc_cpu.confirm_analyzer_sentinels(event, d, identity, False)
        with self.assertRaisesRegex(RuntimeError, 'analyzer host sentinel version differs'):
            proc_cpu.confirm_analyzer_sentinels({**event, 'hostSentinelSchema': 'f5-host-sentinel-identity/v0'}, d, identity, True)
        bootstrap.kill()
        bootstrap.wait()
        with self.assertRaisesRegex(sentinels.SentinelRefusal, 'exited during the proof: bootstrap'):
            proc_cpu.confirm_analyzer_sentinels(event, d, identity, True)


class OwnerCrossCheck(unittest.TestCase):
    """Review F1/F2 (E3): rows that satisfy observe's own rules but contradict the owner's facts.

    Host owner PID 2 collides with the transient mounter (local PID 2, start 5001); the bootstrap's
    host number 3 names nothing in the namespace. The fake pins are on a fake boot, so a proof that
    passes every row check reaches the live check and stops there ('boot identity differs')."""
    MOUNTER = {'NSpid': [41250, 2], 'startTicks': 5001, 'namespaces': {'pid': PRIVATE}}
    INIT = {'NSpid': [41249, 1], 'startTicks': 5000, 'namespaces': {'pid': PRIVATE}}
    ANALYZER = {'NSpid': [41251, 2], 'startTicks': 5003, 'namespaces': {'pid': PRIVATE}}
    PAST_ROW_CHECKS = 'host boot identity differs from the pinned sentinels'

    def setUp(self):
        self.d = descriptor(2, 3, 41247, starts=(100, 4000, 4001))
        self.rows = sentinels.observe(self.d, PRIVATE, candidate_view({1: 5000, 2: 5001}, self_pid=2).reader())
        self.assertEqual([r['disposition'] for r in self.rows], ['namespace-local-distinct', 'absent', 'absent'])

    def proof(self, rows, pid=2):
        return {'pid': pid, 'procSelf': str(pid), 'affinity': [0, 1], 'apparmor': 'unconfined', 'namespaces': {'pid': PRIVATE},
                'selfStatus': {'NSpid': str(pid), 'Pid': str(pid), 'Tgid': str(pid)}, 'pid1Status': {'NSpid': '1', 'Pid': '1', 'Tgid': '1'},
                'numericProcPids': [1, 2], 'hostSentinels': rows}

    def forged(self, role, **fields):
        rows = copy.deepcopy(self.rows)
        next(r for r in rows if r['role'] == role).update(fields)
        return rows

    def local(self, pid, start):
        return {'disposition': 'namespace-local-distinct', 'statErrno': None, 'statusReadErrno': None, 'exeReadlinkErrno': None,
                'local': {'startTicks': start, 'NSpid': [pid], 'pidNamespace': PRIVATE}}

    ABSENT = {'disposition': 'absent', 'statErrno': errno.ENOENT, 'statusReadErrno': errno.ENOENT, 'exeReadlinkErrno': errno.ENOENT, 'local': None}

    def test_mounter_proof_accepts_only_rows_matching_the_owner_facts(self):
        with self.assertRaisesRegex(sentinels.SentinelRefusal, self.PAST_ROW_CHECKS):
            proc_cpu.confirm_proc_proof(self.proof(self.rows), self.MOUNTER, self.INIT, self.d, 'unconfined', [1, 2])
        cases = (
            # F2: 'absent' for the owner's number, which this same proof lists (it is the mounter).
            (self.forged('owner', **self.ABSENT), 'absent host sentinel row names a PID listed in the same fresh proc: owner'),
            # F1: a namespace-local process at the helper's number, which the proof does not list.
            (self.forged('helper', **self.local(41247, 1)), 'namespace-local host sentinel row is not a process the owner identified: helper'),
            (self.forged('bootstrap', **self.local(3, 5000)), 'namespace-local host sentinel row is not a process the owner identified: bootstrap'),
            # The mounter's number with a start time that is not the mounter's.
            (self.forged('owner', **self.local(2, 5002)), 'namespace-local host sentinel row is not a process the owner identified: owner'))
        for rows, reason in cases:
            sentinels.check_rows(self.d, rows, PRIVATE)  # each forgery satisfies observe's own row rules
            with self.assertRaisesRegex(RuntimeError, reason):
                proc_cpu.confirm_proc_proof(self.proof(rows), self.MOUNTER, self.INIT, self.d, 'unconfined', [1, 2])

    def test_init_proof_needs_the_mounter_identity_for_a_local_row(self):
        # PID1's proof lists the mounter too; its local row is accepted only against the owner's own
        # reading of the mounter (parent() passes it as local_starts).
        with self.assertRaisesRegex(sentinels.SentinelRefusal, self.PAST_ROW_CHECKS):
            proc_cpu.confirm_proc_proof(self.proof(self.rows, pid=1), self.INIT, self.INIT, self.d, 'unconfined', [1, 2], local_starts={2: 5001})
        with self.assertRaisesRegex(RuntimeError, 'not a process the owner identified: owner'):
            proc_cpu.confirm_proc_proof(self.proof(self.rows, pid=1), self.INIT, self.INIT, self.d, 'unconfined', [1, 2])
        with self.assertRaisesRegex(RuntimeError, 'not a process the owner identified: owner'):
            proc_cpu.confirm_proc_proof(self.proof(self.rows, pid=1), self.INIT, self.INIT, self.d, 'unconfined', [1, 2], local_starts={2: 4999})
        # A local start for a PID the proof does not expect is ignored.
        with self.assertRaisesRegex(RuntimeError, 'not a process the owner identified: helper'):
            proc_cpu.confirm_proc_proof(self.proof(self.forged('helper', **self.local(41247, 7)), pid=1), self.INIT, self.INIT, self.d,
                                        'unconfined', [1, 2], local_starts={2: 5001, 41247: 7})

    def test_analyzer_rows_may_only_name_the_analyzer_itself(self):
        rows = sentinels.observe(self.d, PRIVATE, candidate_view({1: 5000, 2: 5003}, self_pid=2).reader())
        event = {'hostSentinelSchema': sentinels.SCHEMA, 'hostSentinels': rows}
        with self.assertRaisesRegex(sentinels.SentinelRefusal, self.PAST_ROW_CHECKS):
            proc_cpu.confirm_analyzer_sentinels(event, self.d, self.ANALYZER, True)
        for forged, reason in (
                ({**self.ABSENT}, 'absent host sentinel row names a PID listed in the same fresh proc: owner'),
                (self.local(2, 5001), 'not a process the owner identified: owner')):  # the exited mounter's start
            bad = copy.deepcopy(rows)
            bad[0].update(forged)
            sentinels.check_rows(self.d, bad, PRIVATE)
            with self.assertRaisesRegex(RuntimeError, reason):
                proc_cpu.confirm_analyzer_sentinels({**event, 'hostSentinels': bad}, self.d, self.ANALYZER, True)
        bad = copy.deepcopy(rows)
        bad[1].update(self.local(3, 5004))
        with self.assertRaisesRegex(RuntimeError, 'not a process the owner identified: bootstrap'):
            proc_cpu.confirm_analyzer_sentinels({**event, 'hostSentinels': bad}, self.d, self.ANALYZER, True)


broker = _load('_sentinel_test_broker_controls', CANDIDATE / 'broker_controls.py')


class BrokerHostTid(unittest.TestCase):
    """Review F3 (E4): the host-numeric TID control takes its number from a proven-absent sentinel."""

    def rows(self, pids, dispositions):
        return [{'pid': pid, 'disposition': disposition} for pid, disposition in zip(pids, dispositions)]

    def test_reserved_tid_is_the_first_absent_sentinel(self):
        me, missing, other = os.getpid(), helper.PID_MAX_LIMIT, helper.PID_MAX_LIMIT - 1
        pids = [me, missing, other]
        # The owner's host number equals this (control main) thread's own TID: before the identity
        # binding, preflight used it and refused 'reserved denied TID unexpectedly exists'.
        result = broker.preflight({'hostSentinelPids': pids}, self.rows(pids, ['namespace-local-distinct', 'absent', 'absent']))
        self.assertEqual(result['hostNumericTid'], missing)
        self.assertEqual(result['absence'][1], {'path': '/proc/self/task/%d/comm' % missing, 'errno': errno.ENOENT})
        self.assertEqual(broker.preflight({'hostSentinelPids': [other, missing, 41247]},
                                          self.rows([other, missing, 41247], ['absent'] * 3))['hostNumericTid'], other)
        for rows, reason in (
                (self.rows(pids, ['namespace-local-distinct'] * 3), 'no host sentinel number is proven absent here'),
                (self.rows([missing, me, other], ['absent', 'namespace-local-distinct', 'absent']), 'do not match the configured sentinels'),
                (self.rows(pids[:2], ['namespace-local-distinct', 'absent']), 'do not match the configured sentinels'),
                ([], 'do not match the configured sentinels'), (None, 'do not match the configured sentinels'),
                # An 'absent' row for the control's own TID is a lie the control itself refuses.
                (self.rows(pids, ['absent', 'absent', 'absent']), 'collides with the control main thread')):
            with self.assertRaisesRegex(broker.Refusal, reason, msg=rows):
                broker.preflight({'hostSentinelPids': pids}, rows)


class SourceClosure(unittest.TestCase):
    def test_identity_module_is_in_the_verified_analyzer_closure(self):
        # prepare verifies every SOURCE_NAMES byte against the config before it loads trusted_helper's identity proof;
        # the driver's listener closure (SOURCE_NAMES + the CUDA body and entry) stays within 24.
        self.assertIn('trusted_helper.py', analyzer.SOURCE_NAMES)
        self.assertLessEqual(len(analyzer.SOURCE_NAMES) + 2, 24)


if __name__ == '__main__':
    unittest.main()
