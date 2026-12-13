"""Exercise Runner.run's real grant assembly, stopping before GPU execution."""
import copy
import pathlib
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol
import research_scene
import runtime
import spatial_gpu_runtime


class RuntimePathGrants(unittest.TestCase):
    def test_research_runner_serializes_exact_grants_for_path_and_string_inputs(self):
        for input_kind in (pathlib.Path, str):
            with self.subTest(input_kind=input_kind.__name__), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                scratch = root / 'scratch'; scratch.mkdir(mode=0o700)
                anchor = root / 'research-request.json'; anchor.write_text('{}')
                additional = root / 'registered-camera.json'; additional.write_text('{}')
                sources = research_scene.source_records()
                # Metadata-only fixture. The actual launch boundary below is
                # intercepted; this is neither capsule nor GPU qualification.
                tool = {'executable': {'path': '/pinned/python'},
                        'readFiles': [{'path': str(anchor)}, {'path': str(additional)}],
                        'directoryFiles': [], 'readDirs': ['/pinned/runtime'],
                        'prebuiltExtension': {'path': '/pinned/gsplat.so'},
                        'probeScript': {'path': '/pinned/probe.py'},
                        'referenceProbe': {'path': '/pinned/reference.py'},
                        'runtimeLibraryPath': ['/pinned/runtime'],
                        'runtimeCacheDirectory': {'path': '/pinned/disabled-cache'},
                        'runtimeEntropy': {}}
                inventory = types.SimpleNamespace(unchanged=lambda: None,
                    gpu=types.SimpleNamespace(tool=tool, unchanged=lambda: None))
                request = {'attemptId': 'e07c8774-a150-4267-9a2c-5e78aeac8f6e',
                           'analyzer': {'id': research_scene.ACTION, 'version': '1'},
                           'parameters': {}, 'resources': protocol.resources(research_scene.ACTION)}
                runner = runtime.Runner(inventory, request, scratch / 'outputs', threading.Event(),
                    lambda _: self.fail('A launch checkpoint must not be reached'))
                captured = []
                def capture(_runner, spec, *_args):
                    captured.append(copy.deepcopy(spec))
                    return spec
                with patch.dict('os.environ', {'FORENSICS_SPATIAL_CAPSULE': '/pinned/capsule.json'}), \
                     patch.object(runtime.Runner, 'run_gpu_command', capture), \
                     patch.object(spatial_gpu_runtime, 'device_records', return_value=[]), \
                     patch.object(spatial_gpu_runtime, 'proc_cgroup', return_value='/fixture/service'):
                    spec = runner.run('spatial_gpu', [], input_kind(anchor),
                                      outputs=research_scene.OUTPUTS, additional_inputs=[str(additional)])
                expected = {str(anchor), str(additional), *(record['path'] for record in sources.values()),
                            '/pinned/gsplat.so', '/pinned/probe.py', '/pinned/reference.py', '/pinned/capsule.json',
                            *(str(runner.directory / name) for name in research_scene.OUTPUTS)}
                self.assertEqual(len(captured), 1)
                self.assertEqual(spec['readFiles'], sorted(expected))
                self.assertTrue(all(type(path) is str for path in spec['readFiles']))
                self.assertEqual(spec['readDirs'], tool['readDirs'])
                self.assertEqual(spec['writeFiles'], [str(runner.directory / name) for name in research_scene.OUTPUTS])
                self.assertNotIn('/unregistered/path', spec['readFiles'])
                self.assertIsNone(runner.gpu_scope)
                self.assertEqual(runner.commands, [])


if __name__ == '__main__': unittest.main(verbosity=2)
