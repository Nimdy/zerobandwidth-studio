"""Installer launcher contracts; all service/tool executions are local fixtures."""
import os
import pathlib
import subprocess
import tempfile
import unittest


LAUNCHER = pathlib.Path(__file__).resolve().parents[1] / 'forensics-server.sh'


class Tests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='forensic-install-launcher-')
        self.addCleanup(self.temporary.cleanup)
        self.root = pathlib.Path(self.temporary.name)
        self.tools = self.root / 'bin'
        self.tools.mkdir()
        self.log = self.root / 'calls.log'
        self.environment = {
            **os.environ,
            'PATH': str(self.tools) + ':/usr/bin:/bin',
            'FORENSICS_UNIT': 'zb-forensics-installcheck.service',
            'FORENSICS_RUNTIME_DIR': str(self.root / 'runtime'),
            'FORENSICS_GEOMETRY_DIR': str(self.root / 'geometry'),
            'FORENSICS_SPATIAL_DIR': str(self.root / 'spatial'),
            'FORENSICS_SPATIAL_CAPSULE': str(self.root / 'spatial/spatial-environment.json'),
            'FORENSICS_STATE_DIR': str(self.root / 'state'),
            'FORENSICS_SOCKET': str(self.root / 'state/service.sock'),
            'COCKPIT_FORENSICS_ROOT': str(self.root / 'data'),
            'FORENSIC_INSTALL_CALL_LOG': str(self.log),
        }
        self.executable(self.tools / 'uname', '#!/bin/sh\nprintf "aarch64\\n"\n')
        self.executable(self.tools / 'systemctl', '''#!/bin/sh
printf 'systemctl' >> "$FORENSIC_INSTALL_CALL_LOG"
printf ' <%s>' "$@" >> "$FORENSIC_INSTALL_CALL_LOG"
printf '\\n' >> "$FORENSIC_INSTALL_CALL_LOG"
case "$*" in *is-active*) printf 'inactive\\n'; exit 3;; esac
''')
        self.executable(self.tools / 'systemd-run', '''#!/bin/sh
printf 'systemd-run' >> "$FORENSIC_INSTALL_CALL_LOG"
printf ' <%s>' "$@" >> "$FORENSIC_INSTALL_CALL_LOG"
printf '\\n' >> "$FORENSIC_INSTALL_CALL_LOG"
''')

    @staticmethod
    def executable(path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        path.chmod(0o700)

    def invoke(self, *arguments):
        return subprocess.run(['/bin/bash', str(LAUNCHER), *arguments],
                              env=self.environment, capture_output=True, text=True, timeout=5)

    def runtime_fixture(self):
        runtime = self.root / 'runtime'
        self.executable(runtime / 'venv/bin/python', '''#!/bin/sh
printf 'python' >> "$FORENSIC_INSTALL_CALL_LOG"
printf ' <%s>' "$@" >> "$FORENSIC_INSTALL_CALL_LOG"
printf '\\n' >> "$FORENSIC_INSTALL_CALL_LOG"
''')
        (runtime / 'tool-capsule.json').write_text('{"tools":{}}')
        return runtime

    def test_custom_unit_setup_never_consults_production_unit(self):
        self.runtime_fixture()
        result = self.invoke('setup')
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.log.read_text()
        self.assertNotIn('<zb-forensics.service>', calls)
        self.assertIn('systemctl <--user> <is-active> <zb-forensics-installcheck.service>', calls)

    def test_custom_unit_cannot_start_or_restart_the_controller(self):
        self.runtime_fixture()
        for action in ('start', 'restart'):
            with self.subTest(action=action):
                result = self.invoke(action)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn('canonical zb-forensics.service cgroup', result.stderr)
                self.assertFalse(self.log.exists())

    def test_default_unit_remains_unchanged(self):
        self.environment.pop('FORENSICS_UNIT')
        result = self.invoke('status')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('<show> <zb-forensics.service>', self.log.read_text())

    def test_start_passes_the_da3_capsule_it_is_given_and_none_by_default(self):
        self.environment.pop('FORENSICS_UNIT')
        self.runtime_fixture()
        for value in ('/srv/da3 capsule/da3-environment.json', None):
            with self.subTest(value=value):
                self.log.unlink(missing_ok=True)
                if value is None:
                    self.environment.pop('FORENSICS_DA3_CAPSULE', None)
                else:
                    self.environment['FORENSICS_DA3_CAPSULE'] = value
                result = self.invoke('start')
                self.assertEqual(result.returncode, 0, result.stderr)
                runs = [line for line in self.log.read_text().splitlines() if line.startswith('systemd-run ')]
                self.assertEqual(len(runs), 1)
                self.assertIn('<--unit=zb-forensics.service>', runs[0])
                self.assertIn('<--setenv=FORENSICS_DA3_CAPSULE=%s>' % (value or ''), runs[0])

    def test_plan_has_no_service_actions_or_filesystem_mutations(self):
        def snapshot():
            return {str(p.relative_to(self.root)): (p.read_bytes(), p.stat().st_mtime_ns)
                    for p in self.root.rglob('*') if p.is_file()}
        before = snapshot()
        result = self.invoke('plan')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(snapshot(), before)
        self.assertFalse(self.log.exists(), 'Plan must not call systemctl, systemd-run or provisioning')
        for directory in ('runtime', 'geometry', 'spatial', 'state', 'data'):
            self.assertFalse((self.root / directory).exists())
        self.assertIn('zb-forensics-installcheck.service', result.stdout)
        self.assertIn(str(self.root / 'data'), result.stdout)
        self.assertIn('tool-lock.json', result.stdout)
        self.assertIn('geometry-tool-lock.json', result.stdout)
        self.assertIn('F5 remains experimental/unqualified', result.stdout)

    def test_plan_reports_dgx_only_support_without_execution(self):
        self.executable(self.tools / 'uname', '#!/bin/sh\nprintf "x86_64\\n"\n')
        result = self.invoke('plan')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('UNSUPPORTED - Forensics Lab is DGX Spark-only', result.stdout)
        self.assertFalse(self.log.exists())

    def test_invalid_unit_refuses_before_service_control(self):
        for unit in ('other.service', '../zb-forensics.service', 'zb-forensics.service --all',
                     'zb-forensics-.service', 'zb-forensics-' + 'a' * 250 + '.service'):
            with self.subTest(unit=unit):
                self.environment['FORENSICS_UNIT'] = unit
                result = self.invoke('stop')
                self.assertEqual(result.returncode, 2)
                self.assertIn('FORENSICS_UNIT must be', result.stderr)
                self.assertFalse(self.log.exists())

    def test_offline_is_forwarded_to_both_existing_provisioners(self):
        self.runtime_fixture()
        geometry = self.root / 'geometry'
        geometry.mkdir()
        (geometry / 'tool-capsule.json').write_text('{"tools":{"geometry":{}}}')
        for action, script in (('setup', 'provision.py'), ('setup-geometry', 'provision_geometry.py')):
            with self.subTest(action=action):
                self.log.unlink(missing_ok=True)
                result = self.invoke(action, '--offline')
                self.assertEqual(result.returncode, 0, result.stderr)
                lines = self.log.read_text().splitlines()
                calls = [line for line in lines if line.startswith('python ')]
                self.assertEqual(len(calls), 1)
                self.assertIn(str(LAUNCHER.parent / script), calls[0])
                self.assertIn('<--offline>', calls[0])

    def test_offline_on_service_actions_refuses_before_service_control(self):
        result = self.invoke('start', '--offline')
        self.assertEqual(result.returncode, 2)
        self.assertIn('--offline is only valid', result.stderr)
        self.assertFalse(self.log.exists())


if __name__ == '__main__':
    unittest.main()
