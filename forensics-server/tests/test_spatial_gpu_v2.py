"""PR3 CPU/unit tests for f5-bounded-3dgs/v2 GPU child mechanics. No live GPU qualification."""
import hashlib
import inspect
import json
import math
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import spatial_gpu_child as child
import spatial_train_v2 as v2
from spatial_adapter import checkpoints as adapter_checkpoints

LANE_A = {
    ROOT.parents[0] / 'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
    ROOT.parents[0] / 'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
    ROOT / 'protocol.py': '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31',
}
FROZEN_CPU = {
    'spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
    'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
}
SHA = 'a' * 64
FRAME = '00000000-0000-4000-8000-00000000000a:0'


def look_at(center, target=(0.0, 0.0, 0.0)):
    center = np.asarray(center, np.float64)
    z = np.asarray(target, np.float64) - center
    z = z / np.linalg.norm(z)
    x = np.cross(np.array([0.0, 1.0, 0.0]), z)
    if np.linalg.norm(x) < 1e-8:
        x = np.cross(np.array([1.0, 0.0, 0.0]), z)
    x = x / np.linalg.norm(x)
    y = np.cross(z, x)
    rotation = np.stack([x, y, z])
    translation = -rotation @ center
    return {
        'model': 'PINHOLE', 'params': [40.0, 45.0, 16.0, 16.0],
        'worldToCameraR': rotation.tolist(), 'worldToCameraT': translation.tolist(), 'center': center.tolist(),
    }


def v2_policy(**over):
    policy = {
        'version': 'gaussian-train-policy/v2', 'seed': 7, 'iterations': 7000, 'initialGaussians': 16,
        'maxGaussians': 131072, 'checkpointEvery': 2000, 'shDegree': 0,
        'densification': 'default-strategy-bounded-v2', 'initialization': 'train-ray-knn-v2',
        'loss': 'masked-l1-ssim-v2', 'optimizer': 'adam-per-family-v2', 'background': [0.0, 0.0, 0.0],
    }
    policy.update(over)
    return policy


def v1_policy():
    return {
        'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1, 'initialGaussians': 16,
        'maxGaussians': 16, 'checkpointEvery': 1, 'learningRate': 0.01, 'shDegree': 0, 'densification': 'disabled-v1',
    }


def training_fixture(scope='fixed-F4-camera-conditional-appearance-holdout', count=3, width=32, height=32):
    frames, images = [], []
    for i in range(count):
        frame_id = f'00000000-0000-4000-8000-{i + 1:012d}:0'
        image = np.full((height, width, 3), 30 + i * 40, np.uint8)
        frames.append({
            'frameId': frame_id, 'displaySha256': hashlib.sha256(str(i).encode()).hexdigest(),
            'width': width, 'height': height, 'masks': [], 'camera': look_at((2.0 + i, -1.0, 0.3)),
        })
        images.append(image)
    training = {
        'schema': 'forensic-spatial-training/v1', 'datasetSha256': SHA, 'scope': scope,
        'initialization': 'train-camera-frustum-v1', 'frames': frames,
    }
    return training, images


class FakeTensor:
    def __init__(self, n=32):
        self.n = n
        self.zeroed = 0

    def zero_(self):
        self.zeroed += 1
        return self


class FakeStrategy:
    prune_opa = 0.005
    refine_start_iter = 500
    refine_stop_iter = 15000
    reset_every = 3000
    refine_every = 100
    pause_refine_after_reset = 0

    def __init__(self):
        self.calls = []

    def _update_state(self, params, state, info, packed=False):
        self.calls.append(('update', packed))
        state.setdefault('grad2d', FakeTensor())
        state.setdefault('count', FakeTensor())

    def _grow_gs(self, params, optimizers, state, step):
        self.calls.append(('grow', step))
        return 2, 1

    def _prune_gs(self, params, optimizers, state, step):
        self.calls.append(('prune', step))
        return 1

    def step_post_backward(self, *args, **kwargs):
        raise AssertionError('stock step_post_backward')


def run_wrapper(steps, grow_live_at=None):
    strategy = FakeStrategy()
    state = {}
    resets = []
    grow_live = True
    grow_frozen_at = None
    density = []

    def reset_opa(**kwargs):
        resets.append((kwargs['value'], kwargs.get('params')))

    for step in range(1, steps + 1):
        grow_live, grow_frozen_at, just_froze = v2.scheduled_grow_freeze(step, grow_live, grow_frozen_at)
        if grow_live_at is not None and step >= grow_live_at and grow_live:
            grow_live = False
            grow_frozen_at = step
            just_froze = True
        grew = grow_live
        event = v2.default_strategy_bounded_v2_step_post_backward(
            strategy, {}, {}, state, step, {}, False, grow_live, reset_opa)
        density.extend(v2.density_rows_for_step(step, 32, event, grew, just_froze, grow_frozen_at is not None))
    return strategy, resets, density, grow_frozen_at


class Tests(unittest.TestCase):
    def test_a_v1_bodies_and_dispatch_remain(self):
        self.assertEqual(child.GROUPS, ('positions', 'logScales', 'rotations', 'opacityLogits', 'colorLogits'))
        raster = inspect.getsource(child.raster)
        train = inspect.getsource(child.train)
        init = inspect.getsource(child.initialization)
        self.assertIn('sh_degree=None', raster)
        self.assertIn('near_plane=.0001', raster)
        self.assertIn('far_plane=1e8', raster)
        self.assertIn("densification']!='disabled-v1'", init)
        self.assertIn("'method':'train-camera-frustum-v1'", init)
        self.assertIn('forensic-spatial-history/v1', train)
        self.assertIn("policy['learningRate']", train)
        self.assertIn("len(initial['positions'])", train)
        self.assertIn('masked-rgb-l1/v1', train)
        main = inspect.getsource(child.main)
        self.assertIn("version=='gaussian-train-policy/v1':train(", main)
        self.assertIn("version=='gaussian-train-policy/v2':train_v2(", main)

    def test_b_v2_request_selects_train_v2(self):
        calls = []
        request = {'action': 'gaussian-train', 'parameters': {'policy': v2_policy()}, 'gpuBudgetBytes': 8 * 1024 ** 3}
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / 'req.json'
            path.write_text(json.dumps(request))
            dest = pathlib.Path(tmp) / 'out'
            dest.mkdir()
            argv = ['child', str(path), str(dest)]
            with patch.object(sys, 'argv', argv), patch.object(child, 'setup', return_value=(None, None, {})), \
                 patch.object(child, 'train', side_effect=lambda *a, **k: calls.append('v1')), \
                 patch.object(child, 'train_v2', side_effect=lambda *a, **k: calls.append('v2')):
                child.main()
        self.assertEqual(calls, ['v2'])

    def test_c_mixed_policy_body_refuses(self):
        with self.assertRaisesRegex(ValueError, 'v2 train requires gaussian-train-policy/v2'):
            v2.require_v2_policy(v1_policy())
        training, images = training_fixture()
        with self.assertRaisesRegex(ValueError, 'Unsupported bounded static reference recipe'):
            child.initialization(training, images, v2_policy(initialGaussians=16, maxGaussians=32, iterations=2, checkpointEvery=2))
        with self.assertRaisesRegex(ValueError, 'shared v1 learningRate'):
            v2.require_v2_policy(v2_policy(learningRate=0.01))

    def test_d_train_ray_knn_v2_shapes(self):
        training, images = training_fixture()
        arrays, rng, record, cell, scene_s = child.initialization_v2(training, images, v2_policy(initialGaussians=16, maxGaussians=32, iterations=2, checkpointEvery=2))
        self.assertEqual(record['method'], 'train-ray-knn-v2')
        self.assertEqual(record['knnK'], 4)
        self.assertEqual(training['initialization'], 'train-camera-frustum-v1')
        self.assertEqual(arrays['means'].shape, (16, 3))
        self.assertEqual(arrays['scales'].shape, (16, 3))
        self.assertEqual(arrays['quats'].shape, (16, 4))
        self.assertEqual(arrays['opacities'].shape, (16,))
        self.assertEqual(arrays['sh0'].shape, (16, 1, 3))
        self.assertEqual(arrays['shN'].shape, (16, 0, 3))
        self.assertTrue(np.allclose(np.linalg.norm(arrays['quats'], axis=1), 1, atol=1e-5))
        self.assertGreater(record['baseline'], 1e-8)
        self.assertGreaterEqual(record['sceneScale'], 1e-3)
        self.assertEqual(len(record['focus']), 3)
        self.assertIsInstance(record['maskedPixelsExcluded'], int)
        self.assertEqual(record['frameOrder'], [f['frameId'] for f in training['frames']])
        self.assertNotIn('colorLogits', arrays)
        self.assertNotIn('positions', arrays)

    def test_e_v2_raster_uses_sh_degree_zero(self):
        captured = {}

        def rasterization(*args, **kwargs):
            captured.update(kwargs)
            return None, None, None

        gsplat = types.SimpleNamespace(rasterization=rasterization)
        torch = types.SimpleNamespace(
            tensor=lambda value, dtype=None, device=None: value,
            float32='float32',
        )
        colors = np.zeros((16, 1, 3), np.float32)
        camera = look_at((2.0, -1.0, 0.3))
        with patch.object(child, 'tensor_camera', return_value=(None, None)):
            child.raster_v2(torch, gsplat, None, None, None, None, colors, camera, 32, 32, [0.07, 0.07, 0.07], 0, False)
        self.assertEqual(captured['sh_degree'], 0)
        self.assertIsNot(captured['sh_degree'], None)
        self.assertEqual(captured['near_plane'], 0.01)
        self.assertEqual(captured['far_plane'], 1e10)
        self.assertEqual(list(captured['backgrounds'][0]), [0.07, 0.07, 0.07])

    def test_f_sh_not_zero_rejects(self):
        with self.assertRaisesRegex(ValueError, 'sh_degree=0'):
            v2.require_sh_degree(None)
        with self.assertRaisesRegex(ValueError, 'sh_degree=0'):
            v2.require_sh_degree(1)
        with self.assertRaisesRegex(ValueError, 'SH0 only'):
            v2.require_v2_policy(v2_policy(shDegree=1))

    def test_g_background_mismatch_rejects(self):
        with self.assertRaisesRegex(ValueError, 'background differs'):
            v2.require_background([0, 0, 0], [1, 0, 0])
        v2.require_background([18 / 255, 18 / 255, 18 / 255], [18 / 255, 18 / 255, 18 / 255])

    def test_h_generator_without_admission_rejects(self):
        training, _ = training_fixture(scope=v2.GENERATOR_SCOPE)
        with self.assertRaisesRegex(ValueError, 'qualificationAdmissionSha256'):
            v2.require_v2_scope(training, {'policy': v2_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA})

    def test_i_generator_with_matching_sha_accepts(self):
        training, _ = training_fixture(scope=v2.GENERATOR_SCOPE)
        v2.require_v2_scope(training, {
            'policy': v2_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA,
            'qualificationAdmissionSha256': SHA,
        })

    def test_j_f4_with_admission_rejects(self):
        training, _ = training_fixture(scope=v2.F4_SCOPE)
        with self.assertRaisesRegex(ValueError, 'cannot carry a qualification admission'):
            v2.require_v2_scope(training, {
                'policy': v2_policy(), 'trainingSha256': SHA, 'datasetSha256': SHA,
                'qualificationAdmissionSha256': SHA,
            })

    def test_k_per_family_optimizer_lrs(self):
        rates = v2.family_learning_rates(1.0)
        self.assertEqual(rates['scales'], 5e-3)
        self.assertEqual(rates['quats'], 1e-3)
        self.assertEqual(rates['opacities'], 5e-2)
        self.assertEqual(rates['sh0'], 2.5e-3)
        self.assertEqual(rates['shN'], 2.5e-3)
        self.assertEqual(v2.ADAM_EPS, 1e-15)
        self.assertEqual(v2.ADAM_BETAS, (0.9, 0.999))

    def test_l_means_lr_scene_scale_law(self):
        rates = v2.family_learning_rates(5.0)
        self.assertEqual(rates['means'], 8.0e-4)
        self.assertAlmostEqual(v2.means_lr_at(7000, 7000, 8.0e-4), 8.0e-6)
        self.assertAlmostEqual(v2.means_lr_at(1, 7000, 8.0e-4), 8.0e-4 * (0.01 ** (1 / 7000)))

    def test_m_masked_l1_ssim_formula(self):
        pred = np.zeros((4, 4, 3))
        target = np.ones((4, 4, 3))
        included = np.ones((4, 4), bool)
        self.assertAlmostEqual(v2.masked_l1_ssim_numpy(pred, target, included, 0.0), 0.8 * 1.0 + 0.2 * 1.0)
        self.assertAlmostEqual(v2.masked_l1_ssim_numpy(target, target, included, 1.0), 0.0)
        self.assertEqual(v2.LOSS_LAMBDA, 0.2)

    def test_n_strategy_allocated_all_7000_steps(self):
        strategy, resets, density, frozen = run_wrapper(7000)
        updates = [c for c in strategy.calls if c[0] == 'update']
        self.assertEqual(len(updates), 7000)
        self.assertEqual(frozen, 4000)
        self.assertTrue(all(row['reason'] in v2.DENSITY_REASONS for row in density))
        self.assertLessEqual(len(density), 128)
        self.assertGreaterEqual(len(density), 1)

    def test_o_wrapper_updates_after_growth_freeze(self):
        strategy, _, _, _ = run_wrapper(7000)
        self.assertEqual(sum(1 for c in strategy.calls if c[0] == 'update'), 7000)
        self.assertNotIn('step_post_backward', [c[0] if isinstance(c, tuple) else c for c in strategy.calls])

    def test_p_grow_skipped_after_step_4000(self):
        strategy, _, _, _ = run_wrapper(7000)
        grows = [c[1] for c in strategy.calls if c[0] == 'grow']
        prunes = [c[1] for c in strategy.calls if c[0] == 'prune']
        self.assertEqual(grows, list(range(600, 4000, 100)))
        self.assertIn(3900, grows)
        self.assertNotIn(4000, grows)
        self.assertIn(4000, prunes)
        self.assertIn(7000, prunes)

    def test_q_grow_skipped_after_c2(self):
        strategy, _, density, frozen = run_wrapper(7000, grow_live_at=800)
        grows = [c[1] for c in strategy.calls if c[0] == 'grow']
        self.assertEqual(max(grows), 700)
        self.assertEqual(frozen, 800)
        self.assertTrue(any(row['reason'] == 'grow-frozen-v2' and row['iteration'] == 800 for row in density))
        self.assertIn(4000, [c[1] for c in strategy.calls if c[0] == 'prune'])

    def test_r_prune_active_after_growth_freeze(self):
        strategy, _, _, _ = run_wrapper(7000)
        prunes = [c[1] for c in strategy.calls if c[0] == 'prune']
        self.assertGreater(max(prunes), 4000)
        self.assertEqual(prunes[-1], 7000)

    def test_s_opacity_reset_at_3000_and_6000(self):
        _, resets, density, _ = run_wrapper(7000)
        self.assertEqual([value for value, _ in resets], [0.01, 0.01])
        self.assertEqual(sorted(row['iteration'] for row in density if row['reason'] == 'opacity-reset-v2'), [3000, 6000])

    def test_t_c1_count_over_cap_aborts(self):
        with self.assertRaisesRegex(ValueError, 'gaussian-cap-exceeded'):
            v2.apply_count_caps(131073, 131072, 0, True, 100, None)

    def test_u_c2_freezes_at_90_percent(self):
        live, frozen, froze = v2.apply_count_caps(117964, 131072, 0, True, 1200, None)
        self.assertFalse(live)
        self.assertEqual(frozen, 1200)
        self.assertTrue(froze)
        self.assertEqual(v2.c2_threshold(131072), 117964)

    def test_v_c3_runaway_aborts(self):
        with self.assertRaisesRegex(ValueError, 'gaussian-runaway-growth'):
            v2.apply_count_caps(40000, 131072, 32769, True, 600, None)
        v2.apply_count_caps(40000, 131072, 32768, True, 600, None)

    def test_w_c4_count_under_16_aborts(self):
        with self.assertRaisesRegex(ValueError, 'gaussian-count-degenerate'):
            v2.apply_count_caps(15, 131072, 0, False, 6000, 4000)

    def test_x_variable_n_history_contract(self):
        rows = [{'iteration': i, 'frameId': FRAME, 'loss': 0.4, 'gaussianCount': 16 + (i % 8), 'elapsedSeconds': 0.1 * i} for i in range(1, 5)]
        self.assertTrue(all(16 <= row['gaussianCount'] <= 131072 for row in rows))
        self.assertEqual([row['iteration'] for row in rows], [1, 2, 3, 4])
        event = {'cloned': 4, 'split': 2, 'pruned': 1, 'refined': True, 'reset': False}
        density = v2.density_rows_for_step(600, 22, event, True, False, False)
        self.assertEqual(density[0]['reason'], 'refine-v2')
        self.assertEqual(density[0]['count'], 22)

    def test_y_checkpoint_schedule_exactly_2000_4000_6000_7000(self):
        self.assertEqual(v2.checkpoint_steps(7000, 2000), [2000, 4000, 6000, 7000])
        self.assertEqual(adapter_checkpoints({'iterations': 7000, 'checkpointEvery': 2000}), [2000, 4000, 6000, 7000])
        self.assertNotIn(500, v2.checkpoint_steps(7000, 2000))

    def test_z_output_name_count_stays_27(self):
        names = v2.train_output_names(7000, 2000)
        self.assertEqual(len(names), 27)
        self.assertEqual(names[:3], ['initial.npz', 'training-history.json', 'state.json'])
        self.assertNotIn('coverage.json', names)
        self.assertNotIn('instrument-finding.json', names)

    def test_aa_topology_preserves_optimizer_key_alignment(self):
        class Opt:
            def __init__(self, param):
                self.param_groups = [{'params': [param]}]

        class Param:
            def __init__(self, n, *rest):
                self.shape = (n,) + rest

        n = 40
        params = {
            'means': Param(n, 3), 'scales': Param(n, 3), 'quats': Param(n, 4),
            'opacities': Param(n,), 'sh0': Param(n, 1, 3), 'shN': Param(n, 0, 3),
        }
        optimizers = {name: Opt(params[name]) for name in params}
        v2.require_optimizer_alignment(params, optimizers, n)
        optimizers['means'] = Opt(Param(n, 3))
        with self.assertRaisesRegex(ValueError, 'optimizer shape mismatch'):
            v2.require_optimizer_alignment(params, optimizers, n)

    def test_ab_finite_state_guards(self):
        good = {
            'means': np.zeros((16, 3), np.float32), 'scales': np.zeros((16, 3), np.float32),
            'quats': np.tile([1, 0, 0, 0], (16, 1)).astype(np.float32), 'opacities': np.zeros(16, np.float32),
            'sh0': np.zeros((16, 1, 3), np.float32), 'shN': np.zeros((16, 0, 3), np.float32),
        }
        v2.require_finite_arrays(good)
        bad = dict(good)
        bad['means'] = np.full((16, 3), np.nan, np.float32)
        with self.assertRaisesRegex(ValueError, 'Non-finite Gaussian state'):
            v2.require_finite_arrays(bad)
        inf = dict(good)
        inf['opacities'] = np.full(16, np.inf, np.float32)
        with self.assertRaisesRegex(ValueError, 'Non-finite Gaussian state'):
            v2.require_finite_arrays(inf)

    def test_ac_v1_state_remains_fixed_n(self):
        self.assertIn("len(initial['positions'])", inspect.getsource(child.train))
        self.assertIn('16<=count<=16384', inspect.getsource(child.render))
        self.assertIn("schema':'forensic-gaussian-state/v1'", inspect.getsource(child.snapshot))

    def test_ad_lane_a_mutation_guard(self):
        for path, expected in LANE_A.items():
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), expected, path.name)
        for name, expected in FROZEN_CPU.items():
            self.assertEqual(hashlib.sha256((ROOT / name).read_bytes()).hexdigest(), expected, name)
        source = (ROOT / 'spatial_gpu_child.py').read_text()
        self.assertNotIn('reference_reconstruction', source)
        self.assertNotIn('reference_reconstruction', pathlib.Path(v2.__file__).read_text())
        self.assertNotIn('refine_stop_iter', v2.DEFAULT_STRATEGY_V2_KWARGS)
        self.assertEqual(v2.DEFAULT_STRATEGY_V2_KWARGS['prune_opa'], 0.005)
        self.assertEqual(v2.GROW_STOP_STEP, 4000)

    def test_knn_mean_dist_excludes_self(self):
        points = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [2, 0, 0]], np.float64)
        dist = v2.knn_mean_dist(points, k=4)
        self.assertEqual(dist.shape, (5,))
        self.assertTrue(np.all(dist >= 1e-8))
        self.assertTrue(np.isfinite(dist).all())

    def test_rgb_to_sh_roundtrip(self):
        rgb = np.array([[0.2, 0.5, 0.8]])
        sh = v2.rgb_to_sh(rgb)
        back = np.clip(sh * v2.SH_C0 + 0.5, 0, 1)
        self.assertTrue(np.allclose(back, rgb))
        self.assertEqual(v2.SH_C0, 0.28209479177387814)

    def test_v1_dispatch_path_still_calls_train(self):
        calls = []
        request = {'action': 'gaussian-train', 'parameters': {'policy': v1_policy()}, 'gpuBudgetBytes': 8 * 1024 ** 3}
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / 'req.json'
            path.write_text(json.dumps(request))
            dest = pathlib.Path(tmp) / 'out'
            dest.mkdir()
            with patch.object(sys, 'argv', ['child', str(path), str(dest)]), \
                 patch.object(child, 'setup', return_value=(None, None, {})), \
                 patch.object(child, 'train', side_effect=lambda *a, **k: calls.append('v1')), \
                 patch.object(child, 'train_v2', side_effect=lambda *a, **k: calls.append('v2')):
                child.main()
        self.assertEqual(calls, ['v1'])

    def test_render_dispatch_on_state_schema(self):
        calls = []
        with tempfile.TemporaryDirectory() as tmp:
            state_path = pathlib.Path(tmp) / 'state.json'
            req_path = pathlib.Path(tmp) / 'req.json'
            dest = pathlib.Path(tmp) / 'out'
            dest.mkdir()
            sha = hashlib.sha256(b'state').hexdigest()
            state_path.write_bytes(b'state')
            request = {
                'action': 'spatial-render', 'gpuBudgetBytes': 8 * 1024 ** 3,
                'parameters': {'policy': {'background': [0, 0, 0]}, 'stateSha256': sha, 'datasetSha256': SHA, 'views': []},
            }
            req_path.write_text(json.dumps(request))
            def read_json(path, maximum=None):
                if pathlib.Path(path) == req_path:
                    return request
                return {'schema': 'forensic-gaussian-state/v2'}
            with patch.object(sys, 'argv', ['child', str(req_path), str(dest), sha, str(state_path)]), \
                 patch.object(child, 'setup', return_value=(None, None, {})), \
                 patch.object(child.io, 'read_json', side_effect=read_json), \
                 patch.object(child, 'render', side_effect=lambda *a, **k: calls.append('v1')), \
                 patch.object(child, 'render_v2', side_effect=lambda *a, **k: calls.append('v2')):
                child.main()
        self.assertEqual(calls, ['v2'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
