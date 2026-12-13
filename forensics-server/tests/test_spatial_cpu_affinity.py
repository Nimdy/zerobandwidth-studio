"""Actual GPU-launch affinity seam; synthetic kernel files, no GPU or scope."""
import contextlib
import json
import os
import pathlib
import resource
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol
import sandbox
import spatial_gpu_runtime as gpu
import server

Path = pathlib.Path
ATTEMPT = '19000000-0000-4000-8000-000000000001'
GROUP = '/user.slice/user-1000.slice/user@1000.service/app.slice/' + gpu.scope_name(ATTEMPT)


class Fixture:
    def __init__(self, directory):
        self.root = Path(directory) / 'cgroup'
        self.proc = Path(directory) / 'proc'
        self.pid = 4242
        self.leaf = self.root / GROUP.lstrip('/')
        self.leaf.mkdir(parents=True)
        process = self.proc / str(self.pid)
        process.mkdir(parents=True)
        (process / 'cgroup').write_text('0::' + GROUP + '\n')
        (process / 'status').write_text('Name:\tfixture\nCpus_allowed_list:\t4-7\n')
        self.allowed = {4, 5, 6, 7}

    def resolve(self, **kwargs):
        return gpu.resolve_effective_cpu_allocation(GROUP, 2, pid=self.pid, cgroup_root=self.root,
            proc_root=self.proc, get_affinity=kwargs.pop('get_affinity', lambda _: self.allowed), **kwargs)


class Tests(unittest.TestCase):
    def test_controller_aggregate_quota_preserves_inherited_external_affinity(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(os, 'sched_setaffinity', side_effect=AssertionError('Startup must preserve inherited mask')):
            root = Path(directory) / 'cgroup'; proc = Path(directory) / 'proc'
            group = '/user.slice/user-1000.slice/user@1000.service/app.slice/zb-forensics.service'
            leaf = root / group.lstrip('/'); leaf.mkdir(parents=True)
            process = proc / '4242'; process.mkdir(parents=True); (process / 'cgroup').write_text('0::' + group)
            maximum = leaf / 'cpu.max'; maximum.write_text('100000 100000\n')
            for cpus in ({4}, {4, 5, 6, 7}):
                result = server.controller_cpu_budget(cgroup_root=root, proc_root=proc, pid=4242, get_affinity=lambda _: cpus)
                self.assertEqual(result['inheritedCpus'], sorted(cpus))
                self.assertFalse(result['affinityChanged'])
                self.assertEqual(result['quotaMicroseconds'], result['periodMicroseconds'])
            for invalid in ('max 100000', '200000 100000', '100000 200000', '0 0', 'bad', '100000 100000 extra'):
                maximum.write_text(invalid)
                with self.assertRaises(RuntimeError): server.controller_cpu_budget(cgroup_root=root, proc_root=proc, pid=4242, get_affinity=lambda _: {4, 5})
            maximum.unlink()
            with self.assertRaises(FileNotFoundError): server.controller_cpu_budget(cgroup_root=root, proc_root=proc, pid=4242, get_affinity=lambda _: {4, 5})

    def test_actual_service_main_refuses_unverified_cpu_quota_before_accepting_jobs(self):
        with patch.object(server.argparse.ArgumentParser, 'parse_args', return_value=types.SimpleNamespace(root='unused', socket='unused', capsule='unused')), patch.object(server, 'controller_cpu_budget', side_effect=RuntimeError('quota missing')), patch.object(server, 'Service') as service, patch.object(server, 'Server') as listener:
            with self.assertRaisesRegex(RuntimeError, 'quota missing'): server.main()
            service.assert_not_called(); listener.assert_not_called()

    def test_actual_service_main_keeps_inherited_mask_and_checks_quota_before_listener(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); socket_path = root / 'service.sock'; order = []
            class Listener:
                def __init__(self, path, service): order.append('listener'); Path(path).touch(mode=0o600)
                def __enter__(self): return self
                def __exit__(self, *_): pass
                def serve_forever(self, **_): order.append('serve')
            def budget(): order.append('quota'); return {'fixture': True}
            def make_service(data_root, capsule, *, runtime_root):
                self.assertEqual(data_root, str(root)); self.assertEqual(capsule, 'fixture')
                self.assertEqual(runtime_root, socket_path.parent)
                order.append('service'); return object()
            args = types.SimpleNamespace(root=str(root), socket=str(socket_path), capsule='fixture')
            with open(root / 'service.lock', 'a') as lock, patch('builtins.open', return_value=lock), patch.object(server.argparse.ArgumentParser, 'parse_args', return_value=args), patch.object(server, 'controller_cpu_budget', side_effect=budget), patch.object(server, 'Service', side_effect=make_service), patch.object(server, 'Server', Listener), patch.object(server.os, 'sched_setaffinity', side_effect=AssertionError('Startup cannot reset inherited affinity')), patch('builtins.print'):
                server.main()
            self.assertEqual(order, ['quota', 'service', 'listener', 'serve'])

    def test_actual_service_launcher_declares_quota_without_changing_cpu_analyzer_limits(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); tools = root / 'bin'; tools.mkdir(); runtime = root / 'runtime'; (runtime / 'venv/bin').mkdir(parents=True)
            (runtime / 'tool-capsule.json').write_text('{}'); python = runtime / 'venv/bin/python'; python.touch(); python.chmod(0o700)
            control = tools / 'systemctl'; control.write_text('#!/bin/sh\ncase "$*" in *is-active*) exit 3;; *) exit 0;; esac\n'); control.chmod(0o700)
            capture = root / 'args'; run = tools / 'systemd-run'; run.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$AFFINITY_FIXTURE_ARGS"\n'); run.chmod(0o700)
            env = {**os.environ, 'PATH': str(tools) + ':/usr/bin:/bin', 'FORENSICS_RUNTIME_DIR': str(runtime), 'AFFINITY_FIXTURE_ARGS': str(capture)}
            subprocess.run(['/bin/bash', str(Path(gpu.__file__).parent / 'forensics-server.sh'), 'start'], env=env, capture_output=True, text=True, timeout=3, check=True)
            args = capture.read_text().splitlines()
            self.assertEqual(args.count('--property=CPUQuota=100%'), 1)
            self.assertIn('--property=TasksMax=32', args)
            self.assertIn('--property=MemoryMax=2147483648', args)
            self.assertEqual(protocol.resources('container')['threads'], 1)
            self.assertEqual(protocol.resources('spatial-runtime-probe')['threads'], 2)

    def test_probe_cannot_qualify_missing_duplicate_or_wide_cpu_affinity(self):
        from test_spatial_gpu_runtime import probe
        value = probe(); value['runtime']['cpuAffinity'] = [4, 5]
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        gpu.validate_probe(value, tool)
        for cpus in (None, [], [4], [4, 4], [4, 5, 6], [5, 4], [False, 5], [-1, 4]):
            value['runtime']['cpuAffinity'] = cpus
            with self.assertRaises(protocol.Refusal): gpu.validate_probe(value, tool)

    def test_terminal_scope_observation_keeps_actual_manager_and_device_facts(self):
        record = {'unit': gpu.scope_name(ATTEMPT), 'process': {'pid': 4242, 'startTicks': 77, 'bootId': 'fixture'}}
        def command(argv):
            return '' if 'nvidia-smi' in argv[0] else 'LoadState=not-found\nActiveState=inactive\nControlGroup=\nInvocationID=\n'
        observed = {}
        self.assertTrue(gpu.scope_settled(record, lambda _: None, command, observation=observed))
        self.assertTrue(observed['scopeMissing']); self.assertIsNone(observed['processIdentity'])
        self.assertEqual(observed['deviceProcessIds'], []); self.assertTrue(observed['settled'])
        self.assertEqual(observed['manager']['LoadState'], 'not-found')
        self.assertFalse(gpu.scope_settled(record, lambda _: record['process'], command, observation=observed))
        self.assertFalse(observed['settled']); self.assertIsNone(observed['manager'])

    def test_direct_effective_cpuset_is_intersected_with_process_mask(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory)
            (f.leaf / 'cpuset.cpus.effective').write_text('0-5\n')
            result = f.resolve()
            self.assertEqual(result['status'], 'resolved')
            self.assertEqual(result['effectiveCpus'], [4, 5])
            self.assertEqual(result['selectedCpus'], [4, 5])
            self.assertEqual(result['source'], str(f.leaf / 'cpuset.cpus.effective'))
            self.assertEqual(result['cgroupVersion'], 2)
            self.assertIsNone(result['appliedCpus'], 'Discovery does not enforce affinity')

    def test_empty_and_missing_children_find_inherited_cpuset_without_widening(self):
        for child in (None, '\n'):
            with self.subTest(child=child), tempfile.TemporaryDirectory() as directory:
                f = Fixture(directory)
                if child is not None: (f.leaf / 'cpuset.cpus.effective').write_text(child)
                (f.leaf.parent / 'cpuset.cpus.effective').write_text('5-8\n')
                (f.root / 'cpuset.cpus.effective').write_text('0-19\n')
                result = f.resolve()
                self.assertEqual(result['effectiveCpus'], [5, 6, 7])
                self.assertEqual(result['selectedCpus'], [5, 6])
                self.assertEqual(result['hierarchy'][0]['state'], 'missing' if child is None else 'empty')
                self.assertEqual(result['source'], str(f.leaf.parent / 'cpuset.cpus.effective'))

    def test_missing_cpuset_controller_uses_kernel_process_affinity_not_host_count(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(gpu.os, 'cpu_count', side_effect=AssertionError('Host count is not authority')), patch.object(gpu.os, 'sched_setaffinity', side_effect=AssertionError('Discovery must not mutate')):
            f = Fixture(directory)
            result = f.resolve()
            self.assertEqual(result['authority'], 'kernel-process-affinity')
            self.assertEqual(result['source'], 'sched_getaffinity')
            self.assertEqual(result['effectiveCpus'], [4, 5, 6, 7])
            self.assertTrue(all(row['state'] == 'missing' for row in result['hierarchy']))

    def test_proc_status_is_authoritative_fallback_when_sched_query_unavailable(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory)
            def unavailable(_): raise PermissionError('fixture denied syscall')
            result = f.resolve(get_affinity=unavailable)
            self.assertEqual(result['status'], 'resolved')
            self.assertEqual(result['processAffinity'], {'source': '/proc/pid/status', 'state': 'present', 'cpus': [4, 5, 6, 7]})
            self.assertEqual(result['selectedCpus'], [4, 5])

    def test_unrestricted_kernel_mask_is_recorded_without_invented_capacity(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory); f.allowed = set(range(20))
            (f.root / 'cpuset.cpus.effective').write_text('0-19\n')
            result = f.resolve()
            self.assertEqual(result['effectiveCount'], 20)
            self.assertEqual(result['selectedCpus'], [0, 1])

    def test_systemd_effective_observation_can_only_narrow_exact_scope(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory)
            effective = {'source': 'systemd.EffectiveCPUs', 'scopePath': GROUP, 'cpus': [0, 5, 6, 10]}
            result = f.resolve(systemd_effective=effective)
            self.assertEqual(result['selectedCpus'], [5, 6])
            self.assertEqual(result['source'], 'systemd.EffectiveCPUs')
            for bad in ({**effective, 'scopePath': '/foreign'}, {**effective, 'source': 'systemd.AllowedCPUs'}, {**effective, 'cpus': [True, 5]}):
                self.assertEqual(f.resolve(systemd_effective=bad)['status'], 'malformed')

    def test_actual_controller_one_cpu_shape_is_insufficient_despite_root_capacity(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory); f.allowed = {0}
            (f.root / 'cpuset.cpus.effective').write_text('0-19\n')
            result = f.resolve()
            self.assertEqual(result['status'], 'insufficient')
            self.assertEqual(result['effectiveCpus'], [0])
            self.assertEqual(result['selectedCpus'], [])
            self.assertIsNone(result['appliedCpus'])

    def test_malformed_positive_cpuset_is_not_bypassed_by_valid_process_fallback(self):
        for text in ('3-1', '0,,2', 'x', '-1', '0-1048576', '0,0', '0-4096', '1 2'):
            with self.subTest(text=text), tempfile.TemporaryDirectory() as directory:
                f = Fixture(directory)
                (f.leaf / 'cpuset.cpus.effective').write_text(text)
                result = f.resolve()
                self.assertEqual(result['status'], 'malformed')
                self.assertEqual(result['selectedCpus'], [])

    def test_missing_status_and_unavailable_syscall_is_unknown_not_cpu_capacity(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory)
            (f.proc / str(f.pid) / 'status').unlink()
            def unavailable(_): raise PermissionError('fixture denied syscall')
            self.assertEqual(f.resolve(get_affinity=unavailable)['status'], 'unavailable')

    def test_process_and_scope_disappearance_have_distinct_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory)
            def gone(_): raise ProcessLookupError('exited')
            self.assertEqual(f.resolve(get_affinity=gone)['status'], 'disappeared')
            def remove_scope(_): f.leaf.rmdir(); return f.allowed
            self.assertEqual(f.resolve(get_affinity=remove_scope)['status'], 'disappeared')

    def test_scope_migration_and_malformed_proc_cgroup_are_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory); path = f.proc / str(f.pid) / 'cgroup'
            path.write_text('0::/different\n')
            self.assertEqual(f.resolve()['status'], 'disappeared')
            path.write_text('2:cpuset:/legacy\n')
            self.assertEqual(f.resolve()['status'], 'malformed')

    def test_real_narrowed_child_discovery_never_expands_inherited_mask(self):
        source = '''import json,os,pathlib,sys,tempfile
sys.path.insert(0,sys.argv[1]);import spatial_gpu_runtime as gpu
cpu=min(os.sched_getaffinity(0));os.sched_setaffinity(0,{cpu})
with tempfile.TemporaryDirectory() as d:
 root=pathlib.Path(d)/'cg';(root/'scope').mkdir(parents=True)
 proc=pathlib.Path(d)/'proc';(proc/str(os.getpid())).mkdir(parents=True)
 (proc/str(os.getpid())/'cgroup').write_text('0::/scope\\n')
 (root/'cpuset.cpus.effective').write_text(str(cpu)+','+str(cpu+1))
 result=gpu.resolve_effective_cpu_allocation('/scope',2,cgroup_root=root,proc_root=proc)
 print(json.dumps({'result':result,'after':sorted(os.sched_getaffinity(0)),'original':[cpu]}))
'''
        value = subprocess.run([sys.executable, '-I', '-B', '-c', source, str(Path(gpu.__file__).parent)], capture_output=True, text=True, timeout=5, check=True)
        result = json.loads(value.stdout)
        self.assertEqual(result['result']['status'], 'insufficient')
        self.assertEqual(result['after'], result['original'])

    def test_proof_writer_requires_private_empty_regular_precreated_file(self):
        with tempfile.TemporaryDirectory() as directory:
            f = Fixture(directory); value = f.resolve(); path = Path(directory) / 'proof.json'
            path.touch(mode=0o600); gpu.write_cpu_allocation(path, value)
            self.assertEqual(json.loads(path.read_text()), value)
            with self.assertRaises(protocol.Refusal): gpu.write_cpu_allocation(path, value)
            link = Path(directory) / 'link'; link.symlink_to(path)
            with self.assertRaises(OSError): gpu.write_cpu_allocation(link, value)
            other = Path(directory) / 'public'; other.touch(mode=0o644)
            with self.assertRaises(protocol.Refusal): gpu.write_cpu_allocation(other, value)
            fifo = Path(directory) / 'fifo'; os.mkfifo(fifo)
            with self.assertRaises(OSError): gpu.write_cpu_allocation(fifo, value)
            with self.assertRaises(protocol.Refusal): gpu.write_cpu_allocation(Path(directory) / 'missing', {'huge': 'x' * 65536})

    def test_actual_launcher_accepts_missing_child_cpuset_with_inherited_allocation(self):
        for kernel_ignores_request in (False, True):
            with self.subTest(kernel_ignores_request=kernel_ignores_request), tempfile.TemporaryDirectory() as directory, contextlib.ExitStack() as stack:
                root = Path(directory) / 'cgroup'
                leaf = root / GROUP.lstrip('/')
                leaf.mkdir(parents=True)
                for name, value in [('memory.max', 17179869184), ('memory.swap.max', 0), ('pids.max', 64)]:
                    (leaf / name).write_text(str(value))
                (root / 'cpuset.cpus.effective').write_text('0-19\n')
                proof = Path(directory) / 'gpu-affinity.json'
                proof.touch(mode=0o600)
                spec = {**protocol.resources('spatial-runtime-probe'), 'gpuScope': {'attemptId': ATTEMPT, 'controlGroup': GROUP},
                        'devices': [], 'parentPid': os.getppid(), 'cpuSeconds': 120, 'fileBytes': 1024,
                        'readFiles': [], 'readDirs': [], 'executable': '/fixed/python', 'writeFiles': [],
                        'affinityProofPath': str(proof), 'runtimeEntropy': gpu.entropy_dependency()}
                current = {4, 5, 6} if kernel_ignores_request else {4, 5}
                def set_affinity(pid, values):
                    self.assertEqual(pid, 0)
                    self.assertTrue(set(values) <= current, 'Never widen inherited process affinity')
                    if kernel_ignores_request: return
                    current.clear()
                    current.update(values)
                stack.enter_context(patch.object(gpu.pathlib, 'Path', side_effect=lambda p: root if str(p) == '/sys/fs/cgroup' else Path(p)))
                stack.enter_context(patch.object(gpu, 'proc_cgroup', return_value=GROUP))
                stack.enter_context(patch.object(gpu, 'device_records', return_value=[]))
                stack.enter_context(patch.object(gpu, 'verify_disabled_cache'))
                stack.enter_context(patch.object(gpu.os, 'sched_getaffinity', side_effect=lambda _: set(current)))
                stack.enter_context(patch.object(gpu.os, 'sched_setaffinity', side_effect=set_affinity))
                stack.enter_context(patch.object(gpu.os, 'umask'))
                stack.enter_context(patch.object(resource, 'setrlimit'))
                stack.enter_context(patch.object(sandbox, '_libc', return_value=types.SimpleNamespace(prctl=lambda *_: 0)))
                stack.enter_context(patch.object(sandbox, 'load_seccomp'))
                filesystem = stack.enter_context(patch.object(sandbox, 'restrict_filesystem'))
                cpu_filter = stack.enter_context(patch.object(sandbox, 'restrict_syscalls'))
                gpu_filter = stack.enter_context(patch.object(sandbox, 'restrict_gpu_syscalls'))
                # Affinity is host-independent. The production ptxjit grant is
                # proven by test_spatial_gpu_ptxjit_rlimit; this WSL checkout
                # has no libnvidia-ptxjitcompiler.so.1.
                ptxjit = stack.enter_context(patch.object(
                    gpu, 'apply_gpu_ptxjit_compiler',
                    return_value={'path': 'ptxjit-mock', 'landlockAccess': 'READ_FILE', 'soname': gpu.PTXJIT_SONAME},
                ))
                if kernel_ignores_request:
                    with self.assertRaisesRegex(protocol.Refusal, 'readback differs'): gpu.apply_gpu_sandbox(spec)
                    self.assertEqual(json.loads(proof.read_text())['status'], 'unavailable')
                    ptxjit.assert_not_called()
                else:
                    gpu.apply_gpu_sandbox(spec)
                    self.assertEqual(current, {4, 5})
                    self.assertEqual(filesystem.call_args.args[0], ['/dev/urandom', '/proc/self/maps', '/proc/self/status'])
                    self.assertEqual(filesystem.call_args.args[3], ['/proc/self/task'])
                    self.assertEqual(filesystem.call_args.args[5], [])
                    gpu_filter.assert_called_once()
                    cpu_filter.assert_not_called()
                    ptxjit.assert_called_once()
                self.assertEqual(json.loads(proof.read_text())['selectedCpus'], [4, 5])


if __name__ == '__main__':
    unittest.main()
