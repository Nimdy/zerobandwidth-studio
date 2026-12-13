"""Offline provisioning uses exact existing dependencies; no implicit download."""
import copy
import contextlib
import hashlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import provision
import provision_geometry


class Tests(unittest.TestCase):
    def test_offline_flag_missing_cache_refuses_without_download(self):
        with tempfile.TemporaryDirectory(prefix='forensic-offline-cache-') as directory:
            root = pathlib.Path(directory)
            destination = root / 'missing-approved-tool.tar.gz'
            pin = {'url': 'https://invalid.example/approved-tool.tar.gz', 'sha256': 'a' * 64}
            with patch.object(provision.urllib.request, 'urlopen',
                              side_effect=AssertionError('Offline provisioning must never contact the network')) as network:
                with self.assertRaisesRegex((ValueError, RuntimeError), '[Oo]ffline'):
                    provision.download(pin, destination, offline=True)
                network.assert_not_called()
            self.assertFalse(destination.exists())
            self.assertEqual(list(root.iterdir()), [], 'A missing offline archive must leave no receiving file')

    def test_offline_cached_archive_accepts_exact_bytes_and_refuses_corrupt_bytes_without_network(self):
        with tempfile.TemporaryDirectory(prefix='forensic-offline-existing-cache-') as directory:
            root = pathlib.Path(directory)
            destination = root / 'approved-tool.tar.gz'
            approved = b'Existing approved offline archive fixture.\n'
            pin = {'url': 'https://invalid.example/approved-tool.tar.gz',
                   'sha256': hashlib.sha256(approved).hexdigest()}
            for name, raw in (('exact', approved), ('corrupt', approved + b'changed')):
                with self.subTest(cache=name):
                    destination.write_bytes(raw)
                    before = (destination.read_bytes(), destination.stat().st_ino,
                              destination.stat().st_mtime_ns, destination.stat().st_ctime_ns)
                    with patch.object(provision.urllib.request, 'urlopen',
                                      side_effect=AssertionError('Offline cache checks must never contact the network')) as network:
                        if name == 'exact':
                            provision.download(pin, destination, offline=True)
                        else:
                            with self.assertRaisesRegex((ValueError, RuntimeError), '[Cc]ached|[Ss][Hh][Aa]|[Pp]in'):
                                provision.download(pin, destination, offline=True)
                        network.assert_not_called()
                    self.assertEqual((destination.read_bytes(), destination.stat().st_ino,
                                      destination.stat().st_mtime_ns, destination.stat().st_ctime_ns), before)
                    self.assertEqual(list(root.iterdir()), [destination])

    def test_spatial_cpu_capsule_uses_frozen_output_adapter_and_refuses_changed_science(self):
        with tempfile.TemporaryDirectory(prefix='forensic-approved-cpu-source-') as directory:
            root = pathlib.Path(directory)
            source = root / 'source'
            (source / 'adapters').mkdir(parents=True)
            frozen = ('spatial_child.py', 'spatial_io.py', 'spatial_dataset.py', 'spatial_math.py')
            for relative in (*frozen, 'adapters/spatial_cpu_output.py', 'geometry_math.py', 'geometry-tool-lock.json'):
                (source / relative).write_bytes((HERE / relative).read_bytes())
            environment = root / 'approved-environment'
            environment.mkdir()
            library = environment / 'unit-library.fixture'
            library.write_bytes(b'Offline environment inventory boundary; never executed.\n')
            base = {'executable': provision.record(library),
                    'script': provision.record(source / 'geometry_math.py'),
                    'readFiles': [provision.record(library), provision.record(source / 'geometry_math.py')],
                    'directoryFiles': [], 'readDirs': [str(environment)], 'versionOutput': 'unit environment inventory'}
            with patch.object(provision_geometry, 'HERE', source), \
                    patch.object(provision_geometry, 'capsule', side_effect=lambda _env: copy.deepcopy(base)):
                result = provision_geometry.spatial_cpu_capsule(environment)
                self.assertEqual(result['script'], provision.record(source / 'adapters/spatial_cpu_output.py'),
                                 'The write-only output adapter is the CPU entry point; the child is a frozen read dependency')
                expected = [provision.record(library), *(provision.record(source / name) for name in frozen)]
                self.assertEqual(len(result['readFiles']), len(expected))
                self.assertEqual({item['path']: item for item in result['readFiles']},
                                 {item['path']: item for item in expected})
                for key in ('executable', 'directoryFiles', 'readDirs'):
                    self.assertEqual(result[key], base[key])
                for name in ('spatial_child.py', 'spatial_math.py'):
                    with self.subTest(changed=name):
                        path = source / name
                        original = path.read_bytes()
                        path.write_bytes(original + b'\n# Deliberately changed private source fixture.\n')
                        try:
                            with self.assertRaisesRegex((ValueError, RuntimeError), '[Ff]rozen|[Ss]ource|[Dd]rift'):
                                provision_geometry.spatial_cpu_capsule(environment)
                        finally:
                            path.write_bytes(original)

    def test_geometry_cli_reuses_verified_prefix_without_installing_or_rewriting_its_witness(self):
        with tempfile.TemporaryDirectory(prefix='forensic-geometry-reuse-') as directory:
            root = pathlib.Path(directory)
            installed = root / 'existing-geometry'
            environment = installed / 'env'
            (environment / 'bin').mkdir(parents=True)
            python = environment / 'bin/python'
            python.write_bytes(b'Existing environment executable inventory fixture; never executed.\n')
            lock_sha = provision.record(HERE / 'geometry-tool-lock.json')['sha256']
            witness = installed / 'installed-environment.json'
            witness.write_text(json.dumps(provision_geometry.environment_manifest(environment, lock_sha), sort_keys=True))
            base_path = root / 'fresh-base-capsule.json'
            base_tool = {'executable': provision.record(python), 'readFiles': [], 'readDirs': [],
                         'versionOutput': 'fresh independently inventoried base fixture'}
            fresh_base = {'schema': 'forensics-tool-capsule/v1', 'tools': {'container': base_tool}}
            base_path.write_text(json.dumps(fresh_base, sort_keys=True))
            candidate = root / 'candidate-runtime'
            geometry_inventory = {'executable': provision.record(python),
                                  'script': provision.record(HERE / 'geometry_child.py'),
                                  'readFiles': [provision.record(HERE / 'geometry_math.py')],
                                  'directoryFiles': [], 'readDirs': [str(environment)],
                                  'versionOutput': 'unit geometry environment inventory'}

            def protected_snapshot():
                paths = [path for path in installed.rglob('*') if path.is_file()] + [base_path]
                return {str(path): (path.read_bytes(), path.stat().st_ino,
                                    path.stat().st_mtime_ns, path.stat().st_ctime_ns) for path in paths}

            def argv(output):
                return ['provision_geometry.py', '--runtime-root', str(output), '--existing-capsule', str(base_path),
                        '--reuse-geometry-root', str(installed), '--offline']

            before = protected_snapshot()
            real_verify = provision_geometry.verify_environment
            with patch.object(sys, 'argv', argv(candidate)), \
                    patch.object(provision_geometry.platform, 'machine', return_value='aarch64'), \
                    patch.object(provision_geometry, 'capsule', side_effect=lambda _env: copy.deepcopy(geometry_inventory)) as inventory, \
                    patch.object(provision_geometry, 'verify_environment', wraps=real_verify) as verify, \
                    patch.object(provision_geometry, 'fetch', side_effect=AssertionError('Reuse must not fetch')) as fetch, \
                    patch.object(provision_geometry.tarfile, 'open', side_effect=AssertionError('Reuse must not extract bootstrap')) as archive, \
                    patch.object(provision_geometry, 'save_environment_manifest', side_effect=AssertionError('Reuse must not rewrite the witness')) as save, \
                    patch.object(provision_geometry.subprocess, 'run', side_effect=AssertionError('Reuse must not invoke micromamba')) as install, \
                    patch.object(provision_geometry.subprocess, 'check_output', return_value=b'3.13.0\n') as version, \
                    patch.object(provision.urllib.request, 'urlopen', side_effect=AssertionError('Reuse must not contact the network')) as network, \
                    contextlib.redirect_stdout(io.StringIO()):
                provision_geometry.main()
                self.assertGreaterEqual(verify.call_count, 2, 'The existing witness owner verifies before and after capsule creation')
                for observed in verify.call_args_list:
                    self.assertEqual(observed.args, (environment, witness, lock_sha))
                for observed in inventory.call_args_list:
                    self.assertEqual(observed.args, (environment,))
                self.assertEqual(version.call_args.args[0][:3], [str(python), '-I', '-B'])
                for forbidden in (fetch, archive, save, install, network):
                    forbidden.assert_not_called()
                self.assertEqual(protected_snapshot(), before)
                self.assertEqual(sorted(path.relative_to(candidate).as_posix() for path in candidate.rglob('*')), ['tool-capsule.json'])
                output = json.loads((candidate / 'tool-capsule.json').read_text())
                self.assertEqual(output['tools']['container'], fresh_base['tools']['container'])
                self.assertEqual(output['tools']['geometry'], geometry_inventory)
                self.assertEqual(output['tools']['spatial_cpu']['script'], provision.record(HERE / 'adapters/spatial_cpu_output.py'))
                self.assertEqual(output['geometryInstalledManifestSha256'], provision.record(witness)['sha256'])

                # A real witness mismatch must fail before the version check or
                # inventory is reached; it cannot be rescued by rewriting it.
                bad_candidate = root / 'refused-candidate-runtime'
                python.write_bytes(python.read_bytes() + b'Changed private environment fixture.\n')
                version.reset_mock()
                inventory.reset_mock()
                with patch.object(sys, 'argv', argv(bad_candidate)):
                    with self.assertRaisesRegex(RuntimeError, '[Ww]itness|[Dd]iffer'):
                        provision_geometry.main()
                version.assert_not_called()
                inventory.assert_not_called()
                for forbidden in (fetch, archive, save, install, network):
                    forbidden.assert_not_called()
                self.assertFalse((bad_candidate / 'tool-capsule.json').exists())
                self.assertEqual((witness.read_bytes(), witness.stat().st_ino,
                                  witness.stat().st_mtime_ns, witness.stat().st_ctime_ns), before[str(witness)])

    def test_geometry_reuse_refuses_overlapping_output_before_creating_any_directory(self):
        for relative in ('env/candidate', 'candidate'):
            with self.subTest(output=relative), tempfile.TemporaryDirectory(prefix='forensic-geometry-overlap-') as directory:
                root = pathlib.Path(directory)
                installed = root / 'existing-geometry'
                environment = installed / 'env'
                (environment / 'bin').mkdir(parents=True)
                (environment / 'bin/python').write_bytes(b'Private inventory fixture; never executed.\n')
                witness = installed / 'installed-environment.json'
                lock_sha = provision.record(HERE / 'geometry-tool-lock.json')['sha256']
                provision_geometry.save_environment_manifest(environment, witness, lock_sha)
                base = root / 'fresh-base-capsule.json'
                base.write_text(json.dumps({'schema': 'forensics-tool-capsule/v1', 'tools': {}}))
                candidate = installed / relative

                def snapshot():
                    return {path.relative_to(root).as_posix():
                            (path.is_dir(), None if path.is_dir() else path.read_bytes(),
                             path.stat().st_ino, path.stat().st_mtime_ns, path.stat().st_ctime_ns)
                            for path in root.rglob('*')}

                before = snapshot()
                argv = ['provision_geometry.py', '--runtime-root', str(candidate),
                        '--existing-capsule', str(base), '--reuse-geometry-root', str(installed), '--offline']
                with patch.object(sys, 'argv', argv), \
                        patch.object(provision_geometry.platform, 'machine', return_value='aarch64'), \
                        patch.object(provision_geometry.subprocess, 'check_output',
                                     side_effect=AssertionError('Overlapping roots must refuse before executing a tool')) as version, \
                        patch.object(provision_geometry, 'capsule',
                                     side_effect=AssertionError('Overlapping roots must refuse before inventory')) as inventory, \
                        patch.object(provision_geometry, 'save_environment_manifest',
                                     side_effect=AssertionError('Overlap refusal must not rewrite the witness')) as save, \
                        patch.object(provision_geometry, 'fetch',
                                     side_effect=AssertionError('Overlap refusal must not fetch')) as fetch:
                    with self.assertRaisesRegex(RuntimeError, '[Ss]eparate|[Oo]verlap|[Rr]eused'):
                        provision_geometry.main()
                    for forbidden in (version, inventory, save, fetch):
                        forbidden.assert_not_called()
                self.assertFalse(candidate.exists(), 'Refusing an overlapping output must not create it')
                self.assertEqual(snapshot(), before, 'Refusal must preserve every directory member and existing file')


if __name__ == '__main__':
    unittest.main()
