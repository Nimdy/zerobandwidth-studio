"""Research workload through the actual existing owner/retainer; GPU is modeled.

This proves the new action reaches the same cancellation, resource monitoring,
settlement and evidence owner without borrowing legacy model admission. It does
not assert that a GPU renderer ran.
"""
import copy
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import research_scene as scene
import protocol
from test_research_scene import params
from test_spatial_candidate_scene import SceneEnv, SceneFiles


class ResearchFiles:
    complete = SceneFiles.complete

    def __init__(self, directory, runner, original_tool):
        self.root = pathlib.Path(directory); self.runner = runner; self.action = scene.ACTION
        for path in runner.directory.iterdir(): path.unlink()
        self.script = pathlib.Path(scene.source_records()['research_gpu_child.py']['path'])
        records = {}
        for name in ('checkpoint', 'configuration', 'cameras'):
            path = self.root / ('research-' + name); path.write_bytes(('frozen-' + name).encode())
            records[name] = scene.file_record(path, 4096)
        self.records = records
        runner.request.update(analyzer={'id': scene.ACTION, 'version': '1'}, parameters=params(), inputs=[], resources=protocol.resources(scene.ACTION))
        self.request = runner.directory / 'research-request.json'
        self.request.write_text(protocol.canonical({'action': scene.ACTION, 'parameters': runner.request['parameters'], 'gpuBudgetBytes': 8 * 1024 ** 3}))
        self.write = []
        for name in scene.OUTPUTS:
            path = runner.directory / name; path.touch(); self.write.append(path)
        self.tool = copy.deepcopy(original_tool); self.tool['script'] = scene.source_records()['research_gpu_child.py']
        ordered = sorted(records.values(), key=lambda r: r['sha256'])
        self.additional = [r['path'] for r in ordered]
        self.argv = ['/pinned/python', '-I', '-B', str(self.script), str(self.request), str(runner.directory)]
        for row in ordered: self.argv.extend((row['sha256'], row['path']))
        self.spec = {'cpuSeconds': 300, 'fileBytes': 32 * 1024 ** 2, 'threads': 2, 'gpuProfile': copy.deepcopy(protocol.GPU_PROFILE),
            'readFiles': [str(self.script), str(self.request), *self.additional], 'writeFiles': list(map(str, self.write)), 'argv': self.argv}

    def archive_records(self, _):
        for record in self.records.values():
            scene.require(scene.file_record(record['path'], 4096) == record, 'Fixture archive identity changed')
        return self.records


def research_env(directory, mode='happy', scenario='valid'):
    env = SceneEnv(directory, mode, scenario=scenario)
    env.files = ResearchFiles(directory, env.runner, env.files.tool)
    # A historical scene admission must never be consulted for this action.
    env.runner.inventory.gpu.scene_admitted = lambda *args: (_ for _ in ()).throw(AssertionError('legacy admission borrowed'))
    env.runner.inventory.gpu.research_admitted = lambda *args: True
    return env


class Execution(unittest.TestCase):
    def run_env(self, env):
        with patch.object(scene, 'archive_records', env.files.archive_records), patch.object(scene, 'verify_source_camera', return_value={}):
            return env.run()

    def test_actual_research_dispatch_one_scope_evidence_and_late_cancel(self):
        for mode in ('happy', 'late-cancel'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as directory:
                env = research_env(directory, mode); self.run_env(env)
                self.assertEqual(env.scope_count, 1)
                self.assertEqual(env.assert_workload['schema'], scene.WORKLOAD_SCHEMA)
                self.assertEqual(env.assert_workload['action'], scene.ACTION)
                self.assertEqual(env.assert_workload['research']['archive'], env.files.records)
                self.assertEqual(env.runner.candidate_runtime['evidenceClassification']['category'], 'C')
                self.assertEqual(env.runner.commands[0]['terminal']['classification'], 'process-succeeded')
                self.assertFalse(env.session.report['qualification']['scientificQualification'])
                self.assertTrue((env.runner.directory / 'candidate-runtime.json').exists())
                self.assertTrue((env.runner.directory / 'candidate-terminal-status.json').exists())
                self.assertEqual(env.session.report['analyzerStdoutRecords'][0]['telemetry']['iterations'], 0)
                self.assertEqual(env.session.report['analyzerStdoutRecords'][0]['telemetry']['checkpoints'], 0)

    def test_research_cancellation_and_changed_output_preserve_owner_truth(self):
        for mode, scenario, classification in (('cancel', 'valid', 'cancelled'), ('happy', 'tampered-output', 'process-succeeded')):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as directory:
                env = research_env(directory, mode, scenario)
                with self.assertRaises(protocol.Refusal): self.run_env(env)
                self.assertEqual(env.scope_count, 1)
                self.assertEqual(env.runner.commands[0]['terminal']['classification'], classification)
                self.assertFalse(env.runner.candidate_runtime['pass'])
                self.assertTrue(any(call[0] == 'settle' for call in env.calls))

    def test_research_exact_input_and_output_grants_refuse_extras(self):
        for mutation in ('extra-input', 'nonempty-output', 'telemetry-read', 'wrong-script'):
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                env = research_env(directory); f = env.files
                if mutation == 'extra-input': f.additional.append('/arbitrary/not-registered')
                elif mutation == 'nonempty-output': f.write[0].write_bytes(b'old bytes')
                elif mutation == 'telemetry-read': f.spec['readFiles'].append(str(env.runner.directory / 'spatial-observations.jsonl'))
                else: f.argv[3] = '/arbitrary/module.py'
                with self.assertRaises(protocol.Refusal): self.run_env(env)
                self.assertEqual(env.scope_count, 0)


if __name__ == '__main__': unittest.main(verbosity=2)
