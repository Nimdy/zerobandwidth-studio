"""Focused v3 policy admission and GPU-child dispatch. No live GPU, no PR5, no Q1."""
import inspect
import json
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from protocol import Refusal
import spatial_adapter
import spatial_gpu_child as child
import spatial_gpu_probe as probe
import spatial_gpu_runtime as gpu
import spatial_policy
import spatial_train_v2 as v2
import spatial_train_v3 as v3

SHA = 'a' * 64
V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'


def sha256(path):
    import hashlib
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def v3_policy(**over):
    policy = {
        'version': 'gaussian-train-policy/v3', 'seed': 7, 'iterations': 7000,
        'initialGaussians': 32768, 'maxGaussians': 131072, 'checkpointEvery': 2000,
        'shDegree': 0, 'densification': 'default-strategy-prospective-budget-v3',
        'initialization': 'train-ray-knn-v2', 'loss': 'masked-l1-ssim-v2',
        'optimizer': 'adam-per-family-v2', 'background': [0.0, 0.0, 0.0],
    }
    policy.update(over)
    return policy


def v2_policy(**over):
    policy = {
        'version': 'gaussian-train-policy/v2', 'seed': 7, 'iterations': 7000,
        'initialGaussians': 32768, 'maxGaussians': 131072, 'checkpointEvery': 2000,
        'shDegree': 0, 'densification': 'default-strategy-bounded-v2',
        'initialization': 'train-ray-knn-v2', 'loss': 'masked-l1-ssim-v2',
        'optimizer': 'adam-per-family-v2', 'background': [0.0, 0.0, 0.0],
    }
    policy.update(over)
    return policy


def v1_policy():
    return {
        'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1,
        'initialGaussians': 16, 'maxGaussians': 16, 'checkpointEvery': 1,
        'learningRate': 0.01, 'shDegree': 0, 'densification': 'disabled-v1',
    }


class SpatialTrainV3PolicyDispatch(unittest.TestCase):
    def test_identities_are_v3_only(self):
        self.assertEqual(v3.RECIPE_ID, 'f5-bounded-3dgs/v3')
        self.assertEqual(v3.POLICY_VERSION, 'gaussian-train-policy/v3')
        self.assertEqual(v3.DENSIFICATION, 'default-strategy-prospective-budget-v3')
        self.assertEqual(v3.HISTORY_SCHEMA, 'forensic-spatial-history/v3')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['recipeId'], 'f5-bounded-3dgs/v3')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['policy'], 'gaussian-train-policy/v3')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['densification'], 'default-strategy-prospective-budget-v3')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['recipeId'], 'f5-bounded-3dgs/v2')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE['maxGaussians'], 131072)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['maxGaussians'], 131072)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['iterations'], 7000)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['initialGaussians'], 32768)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['shDegree'], 0)
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['initialization'], 'train-ray-knn-v2')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['loss'], 'masked-l1-ssim-v2')
        self.assertEqual(gpu.F5_BOUNDED_RECIPE_V3['optimizer'], 'adam-per-family-v2')
        self.assertEqual(dict(v3.DEFAULT_STRATEGY_V3_KWARGS), dict(v2.DEFAULT_STRATEGY_V2_KWARGS))
        self.assertEqual(len(v3.train_output_names(7000, 2000)), 27)
        self.assertEqual(spatial_policy.TRAIN_V3_KEYS, spatial_policy.TRAIN_V2_KEYS)

    def test_live_hashes_and_sealed_v2_pins(self):
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(probe.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(gpu.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(probe.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(gpu.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(probe.V3_TRAIN_HELPER_SHA256, V3_HELPER)
        self.assertEqual(gpu.V2_TRAIN_HELPER_SHA256, V2_HELPER)

    def test_policy_admits_v3_and_keeps_v1_v2(self):
        self.assertEqual(spatial_policy.policy('gaussian-train', v3_policy())['version'], 'gaussian-train-policy/v3')
        self.assertEqual(spatial_policy.policy('gaussian-train', v2_policy())['version'], 'gaussian-train-policy/v2')
        self.assertEqual(spatial_policy.policy('gaussian-train', v1_policy())['version'], 'gaussian-train-policy/v1')
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', v3_policy(densification='default-strategy-bounded-v2'))
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', v2_policy(densification='default-strategy-prospective-budget-v3'))
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', v3_policy(shDegree=3))
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', {**v3_policy(), 'learningRate': 0.01})
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', v3_policy(maxGaussians=131073))
        bad_v1 = v1_policy()
        bad_v1['densification'] = 'default-strategy-bounded-v2'
        with self.assertRaises(Refusal):
            spatial_policy.policy('gaussian-train', bad_v1)

    def test_parameters_generator_admission_matches_v2(self):
        f4 = spatial_policy.parameters('gaussian-train', {
            'policy': v3_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA,
        })
        self.assertEqual(f4['policy']['version'], 'gaussian-train-policy/v3')
        gen = spatial_policy.parameters('gaussian-train', {
            'policy': v3_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA,
            'qualificationAdmissionSha256': SHA,
        })
        self.assertEqual(gen['qualificationAdmissionSha256'], SHA)
        with self.assertRaises(Refusal):
            spatial_policy.parameters('gaussian-train', {
                'policy': v3_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA, 'extra': 1,
            })

    def test_require_v3_policy_and_scope(self):
        v3.require_v3_policy(v3_policy())
        with self.assertRaisesRegex(ValueError, 'gaussian-train-policy/v3'):
            v3.require_v3_policy(v2_policy())
        with self.assertRaisesRegex(ValueError, 'shared v1 learningRate'):
            v3.require_v3_policy({**v3_policy(), 'learningRate': 0.01})
        v3.require_v3_scope({'scope': v3.F4_SCOPE}, {'policy': v3_policy()})
        with self.assertRaisesRegex(ValueError, 'F4 training cannot carry'):
            v3.require_v3_scope({'scope': v3.F4_SCOPE}, {'qualificationAdmissionSha256': SHA})
        with self.assertRaisesRegex(ValueError, 'qualificationAdmissionSha256'):
            v3.require_v3_scope({'scope': v3.GENERATOR_SCOPE}, {})
        v3.require_v3_scope({'scope': v3.GENERATOR_SCOPE}, {'qualificationAdmissionSha256': SHA})

    def test_adapter_v3_generator_admission_branch(self):
        src = inspect.getsource(spatial_adapter.analyze_spatial)
        self.assertIn("policy.get('version')=='gaussian-train-policy/v3'", src)
        self.assertIn('v3 generator training requires qualificationAdmissionSha256 iff generator scope', src)
        self.assertIn('v2 generator training requires qualificationAdmissionSha256 iff generator scope', src)
        self.assertIn("policy.get('version')=='gaussian-train-policy/v1'", src)

    def test_child_dispatch_v3_then_v2_then_v1(self):
        main = inspect.getsource(child.main)
        self.assertIn("version=='gaussian-train-policy/v3':train_v3(", main)
        self.assertIn("version=='gaussian-train-policy/v2':train_v2(", main)
        self.assertIn("version=='gaussian-train-policy/v1':train(", main)
        self.assertLess(main.index("gaussian-train-policy/v3"), main.index("gaussian-train-policy/v2"))
        self.assertLess(main.index("gaussian-train-policy/v2"), main.index("gaussian-train-policy/v1"))
        self.assertIn("policyVersion')=='gaussian-train-policy/v3':render_v3(", main)
        self.assertIn('forensic-gaussian-state/v2', inspect.getsource(child.snapshot_v3))
        self.assertIn("'policyVersion':'gaussian-train-policy/v3'", inspect.getsource(child.train_v3))
        self.assertIn("'schema':'forensic-spatial-history/v3'", inspect.getsource(child.train_v3))
        self.assertIn("'schema':'forensic-spatial-render/v2'", inspect.getsource(child.render_v3))

        def dispatch(version):
            calls = []
            request = {'action': 'gaussian-train', 'parameters': {'policy': {'version': version}}, 'gpuBudgetBytes': 8 * 1024 ** 3}
            with tempfile.TemporaryDirectory() as tmp:
                path = pathlib.Path(tmp) / 'req.json'
                path.write_text(json.dumps(request))
                dest = pathlib.Path(tmp) / 'out'
                dest.mkdir()
                argv = ['child', str(path), str(dest)]
                with patch.object(sys, 'argv', argv), patch.object(child, 'setup', return_value=(None, None, {})), \
                     patch.object(child, 'train', side_effect=lambda *a, **k: calls.append('v1')), \
                     patch.object(child, 'train_v2', side_effect=lambda *a, **k: calls.append('v2')), \
                     patch.object(child, 'train_v3', side_effect=lambda *a, **k: calls.append('v3')):
                    child.main()
            return calls

        self.assertEqual(dispatch('gaussian-train-policy/v3'), ['v3'])
        self.assertEqual(dispatch('gaussian-train-policy/v2'), ['v2'])
        self.assertEqual(dispatch('gaussian-train-policy/v1'), ['v1'])

    def test_probe_run_calls_exercise_v3_and_keeps_historical_v2(self):
        self.assertTrue(callable(probe.exercise_v2))
        self.assertTrue(callable(probe.exercise_v3))
        src = inspect.getsource(probe.run)
        self.assertIn('exercise_v3(', src)
        self.assertNotIn('exercise_v2(', src)
        self.assertIn('v3 runtime identity probe is not F5 scientific qualification', src)
        self.assertIn("'spatial_train_v3.py'", (ROOT / 'provision_spatial.py').read_text())
        self.assertIn("'spatial_train_v2.py'", (ROOT / 'provision_spatial.py').read_text())
        self.assertEqual(probe.V3_PROBE_OPERATIONS, gpu.V3_PROBE_OPERATIONS)
        self.assertIn('prospectiveBudgetCallable', probe.V3_PROBE_OPERATIONS)
        self.assertIn('v3InitializationReachable', probe.V3_PROBE_OPERATIONS)
        self.assertIn('deterministicBudgetSelection', probe.V3_PROBE_OPERATIONS)
        self.assertIn('ninetyPercentFreezeReachable', probe.V3_PROBE_OPERATIONS)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)


if __name__ == '__main__':
    unittest.main()
