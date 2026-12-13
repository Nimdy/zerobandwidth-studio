"""PR5 CPU/unit tests: v2 GPU runtime identity probe. No live CUDA, no Q-gates."""
import ast
import hashlib
import inspect
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
REPO = ROOT.parents[0]
sys.path.insert(0, str(ROOT))
import protocol
import spatial_gpu_probe as probe
import spatial_gpu_runtime as gpu
import spatial_gpu_child as child
import spatial_train_v2 as v2
import spatial_train_v3 as v3
from spatial_adapter import checkpoints as adapter_checkpoints

V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
HISTORICAL_V1 = 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5'
GSPLAT_COMMIT = '512d366b67073d77ca099ede742683c165dfc23b'
LANE_A = {
    REPO / 'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
    REPO / 'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
    ROOT / 'protocol.py': '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31',
}
FROZEN_CPU = {
    'spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
    'spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
}
V1_BODY = {
    'initialization': '2ecd849e27c0eccb70b44993b248a077cd3bb349dc04b6a2db0e0b24011acd30',
    'raster': '199600c1699ce3479a91b80e56b6e240bbfd66485aa1db2a3060c048cec88fd7',
    'snapshot': '3add1a0a2c5e1a5600e620161ecf774218a853a8c108c623f9b713432a4349fc',
    'train': '7b6b56f8d8ed53958abd396120abe83fbc24bdcaf20bc937619a14fa123c1a60',
    'render': '702cdf3d39be9dd85488781187cdc35bf6e80ff4bb9d2d41fd6fbc671bd5b6b1',
}
Q_MARKERS = (
    'Q-SANITY', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6',
    'q2-elevated', 'f5-q2-elevated-correlated-albedo',
    'qualification fixture', 'held-out reconstruction',
)


def sha256(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def function_body_sha(source, name):
    tree = ast.parse(source)
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return hashlib.sha256(ast.get_source_segment(source, node).encode()).hexdigest()
    raise AssertionError('missing function ' + name)


class FakeTensor:
    def zero_(self):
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


class Tests(unittest.TestCase):
    def test_a_probe_targets_v2_child_hash_not_historical_v1(self):
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(probe.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(gpu.V3_GPU_CHILD_SHA256, V3_CHILD)
        self.assertEqual(probe.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(gpu.V2_GPU_CHILD_SHA256, V2_CHILD)
        self.assertEqual(probe.HISTORICAL_V1_GPU_CHILD_SHA256, HISTORICAL_V1)
        self.assertEqual(gpu.HISTORICAL_V1_GPU_CHILD_SHA256, HISTORICAL_V1)
        self.assertNotEqual(V2_CHILD, HISTORICAL_V1)
        self.assertNotEqual(V3_CHILD, V2_CHILD)
        from test_spatial_gpu_runtime import probe as proof
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        gpu.validate_probe(proof(), tool)
        bad = proof()
        bad['v2Implementation']['spatialGpuChildSha256'] = HISTORICAL_V1
        with self.assertRaisesRegex(protocol.Refusal, 'historical v1 GPU child|frozen child'):
            gpu.validate_probe(bad, tool)

    def test_b_spatial_train_v2_helper_hash_bound(self):
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)
        self.assertEqual(probe.V2_TRAIN_HELPER_SHA256, V2_HELPER)
        self.assertEqual(gpu.V2_TRAIN_HELPER_SHA256, V2_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(probe.V3_TRAIN_HELPER_SHA256, V3_HELPER)
        self.assertEqual(gpu.V3_TRAIN_HELPER_SHA256, V3_HELPER)
        from test_spatial_gpu_runtime import probe as proof
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        bad = proof()
        bad['v2Implementation']['spatialTrainV2Sha256'] = '0' * 64
        with self.assertRaisesRegex(protocol.Refusal, 'frozen child'):
            gpu.validate_probe(bad, tool)

    def test_c_gsplat_pin_bound(self):
        self.assertEqual(probe.GSPLAT_PIN_COMMIT, GSPLAT_COMMIT)
        self.assertEqual(gpu.GSPLAT_PIN_COMMIT, GSPLAT_COMMIT)
        self.assertEqual(probe.GSPLAT_PIN_VERSION, '1.6.0')
        self.assertEqual(gpu.GSPLAT_PIN_VERSION, '1.6.0')
        self.assertEqual(child.REFERENCE_COMMIT, GSPLAT_COMMIT)
        from test_spatial_gpu_runtime import probe as proof
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        bad = proof()
        bad['gsplatIdentity']['sourceCommit'] = 'deadbeef' * 5
        with self.assertRaisesRegex(protocol.Refusal, 'gsplat identity'):
            gpu.validate_probe(bad, tool)

    def test_d_frozen_profile_exact(self):
        limits = protocol.resources('spatial-runtime-probe')
        self.assertEqual(limits['ramBytes'], 17179869184)
        self.assertEqual(limits['timeoutSeconds'], 120)
        self.assertEqual(limits['gpuProfile']['id'], 'spatial-cuda/v1')
        self.assertEqual(limits['gpuProfile']['deviceMemoryBudgetBytes'], 8589934592)
        self.assertEqual(limits['gpuProfile']['maxTasks'], 64)
        train = protocol.resources('gaussian-train')
        self.assertEqual(train['timeoutSeconds'], 1800)
        self.assertEqual(train['ramBytes'], 17179869184)
        render = protocol.resources('spatial-render')
        self.assertEqual(render['timeoutSeconds'], 300)
        cpu = protocol.resources('spatial-evaluate')
        self.assertEqual(cpu['timeoutSeconds'], 120)
        self.assertEqual(v2.RESOURCE_ENVELOPE['deviceMemoryBudgetBytes'], 8589934592)
        self.assertEqual(v2.RESOURCE_ENVELOPE['maxFileBytes'], 32 * 1024 ** 2)
        self.assertEqual(probe.F5_BOUNDED_RECIPE, gpu.F5_BOUNDED_RECIPE)
        self.assertEqual(probe.F5_BOUNDED_RECIPE['iterations'], 7000)
        self.assertEqual(probe.F5_BOUNDED_RECIPE['initialGaussians'], 32768)
        self.assertEqual(probe.F5_BOUNDED_RECIPE['maxGaussians'], 131072)
        self.assertEqual(probe.F5_BOUNDED_RECIPE['shDegree'], 0)
        self.assertEqual(probe.F5_BOUNDED_RECIPE['recipeId'], 'f5-bounded-3dgs/v2')
        self.assertEqual(protocol.GPU_PROFILE['id'], 'spatial-cuda/v1')

    def test_e_gpu_train_output_count_stays_27(self):
        names = v2.train_output_names(7000, 2000)
        self.assertEqual(len(names), 27)
        self.assertNotIn('coverage.json', names)
        self.assertNotIn('instrument-finding.json', names)
        gpu_src = (ROOT / 'spatial_gpu_child.py').read_text()
        self.assertNotIn('coverage.json', gpu_src)
        self.assertNotIn('instrument-finding.json', gpu_src)
        self.assertEqual(adapter_checkpoints({'iterations': 7000, 'checkpointEvery': 2000}), [2000, 4000, 6000, 7000])

    def test_f_v1_function_body_identities_remain(self):
        source = (ROOT / 'spatial_gpu_child.py').read_text()
        for name, digest in V1_BODY.items():
            self.assertEqual(function_body_sha(source, name), digest, name)
        main = inspect.getsource(child.main)
        self.assertIn("version=='gaussian-train-policy/v1':train(", main)
        self.assertIn("version=='gaussian-train-policy/v2':train_v2(", main)

    def test_g_default_strategy_wrapper_source_and_callable(self):
        self.assertNotIn('refine_stop_iter', v2.DEFAULT_STRATEGY_V2_KWARGS)
        self.assertEqual(dict(v2.DEFAULT_STRATEGY_V2_KWARGS), dict(probe.EXPECTED_STRATEGY_KWARGS))
        self.assertEqual(v2.GROW_STOP_STEP, 4000)
        src = inspect.getsource(v2.default_strategy_bounded_v2_step_post_backward)
        self.assertNotIn('strategy = None', src)
        self.assertNotIn('strategy=None', src)
        self.assertNotIn('.step_post_backward(', src)
        strategy = FakeStrategy()
        state = {}
        resets = []

        def reset_opa(**kwargs):
            resets.append(kwargs['value'])

        event1 = v2.default_strategy_bounded_v2_step_post_backward(strategy, {}, {}, state, 1, {}, False, True, reset_opa)
        event_grow = v2.default_strategy_bounded_v2_step_post_backward(strategy, {}, {}, state, 600, {}, False, True, reset_opa)
        event_freeze = v2.default_strategy_bounded_v2_step_post_backward(strategy, {}, {}, state, 700, {}, False, False, reset_opa)
        event_reset = v2.default_strategy_bounded_v2_step_post_backward(strategy, {}, {}, state, 3000, {}, False, False, reset_opa)
        self.assertIsNotNone(strategy)
        self.assertEqual(strategy.refine_stop_iter, 15000)
        self.assertEqual(event1['cloned'], 0)
        self.assertEqual(event_grow['cloned'], 2)
        self.assertEqual(event_grow['split'], 1)
        self.assertEqual(event_freeze['cloned'], 0)
        self.assertEqual(event_freeze['split'], 0)
        self.assertTrue(event_freeze['refined'])
        self.assertIn(('prune', 700), strategy.calls)
        self.assertNotIn(('grow', 700), strategy.calls)
        self.assertTrue(event_reset['reset'])
        self.assertEqual(resets[-1], 0.01)
        self.assertIn(('update', False), strategy.calls)

    def test_h_no_q_gate_execution_in_pr5_sources(self):
        for name in ('spatial_gpu_probe.py', 'spatial_gpu_runtime.py', 'spatial_gpu_child.py', 'spatial_train_v2.py'):
            text = (ROOT / name).read_text()
            for marker in Q_MARKERS:
                if marker in ('Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'):
                    self.assertNotRegex(text, r'\b' + marker + r'\b')
                else:
                    self.assertNotIn(marker, text)
        self.assertNotIn('import spatial_gpu_runtime', (ROOT / 'spatial_gpu_probe.py').read_text())

    def test_i_no_qualification_fixture_creation(self):
        self.assertFalse((REPO / 'tests/fixtures/f5-q2-elevated-correlated-albedo').exists())
        probe_src = (ROOT / 'spatial_gpu_probe.py').read_text()
        self.assertNotIn('cameras.json', probe_src)
        self.assertNotIn('coverage.json', probe_src)
        self.assertIn("iterations':7000", probe_src)
        self.assertIn('initialGaussians', probe_src)
        self.assertIn('count=64', probe_src)
        self.assertIn('require_optimizer_alignment(splats,optimizers,count)', probe_src)
        self.assertNotIn('require_optimizer_alignment(splats,optimizers,16)', probe_src)
        self.assertNotIn('7000-step', probe_src)

    def test_j_lane_a_hashes_unchanged(self):
        for path, digest in LANE_A.items():
            self.assertEqual(sha256(path), digest, path.name)

    def test_k_cpu_frozen_sources_unchanged(self):
        for name, digest in FROZEN_CPU.items():
            self.assertEqual(sha256(ROOT / name), digest, name)
        adapter = (ROOT / 'adapters/spatial_cpu_output.py').read_text()
        for name, digest in FROZEN_CPU.items():
            self.assertIn(f"'{name}': '{digest}'", adapter)

    def test_l_implementation_and_environment_hashes_required_on_probe_proof(self):
        from test_spatial_gpu_runtime import probe as proof
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        value = proof()
        gpu.validate_probe(value, tool)
        self.assertEqual(value['v2Implementation']['spatialGpuChildSha256'], V2_CHILD)
        self.assertEqual(value['v2Implementation']['spatialTrainV2Sha256'], V2_HELPER)
        self.assertEqual(value['v2Implementation']['analyzerVersion'], '1')
        self.assertEqual(value['v2Implementation']['gpuProfileId'], 'spatial-cuda/v1')
        self.assertEqual(value['gsplatIdentity']['sourceCommit'], GSPLAT_COMMIT)
        historical = proof()
        for key in ('v2Implementation', 'v2Probe', 'gsplatIdentity'):
            historical.pop(key)
        gpu.validate_probe(historical, tool)
        missing = proof()
        missing.pop('v2Implementation')
        with self.assertRaisesRegex(protocol.Refusal, 'v2 implementation identity'):
            gpu.validate_probe(missing, tool)
        ops = proof()
        ops['v2Probe']['operations']['resourceAccounting'] = False
        with self.assertRaisesRegex(protocol.Refusal, 'v2 runtime probe operations'):
            gpu.validate_probe(ops, tool)
        src = (ROOT / 'server.py').read_text()
        self.assertIn("'implementationSha256':manifest['analyzer']['implementationSha256']", src)
        self.assertIn("'environmentSha256':manifest['analyzer']['environmentSha256']", src)

    def test_m_optimizer_alignment_uses_initialized_count_not_sixteen(self):
        class Param:
            def __init__(self, shape):
                self.shape = shape

        class Opt:
            def __init__(self, param):
                self.param_groups = [{'params': [param]}]

        n = 64
        params = {
            'means': Param((n, 3)), 'scales': Param((n, 3)), 'quats': Param((n, 4)),
            'opacities': Param((n,)), 'sh0': Param((n, 1, 3)), 'shN': Param((n, 0, 3)),
        }
        optimizers = {name: Opt(params[name]) for name in params}
        with self.assertRaisesRegex(ValueError, 'optimizer shape mismatch'):
            v2.require_optimizer_alignment(params, optimizers, 16)
        v2.require_optimizer_alignment(params, optimizers, n)
        probe_src = (ROOT / 'spatial_gpu_probe.py').read_text()
        self.assertIn('count=64', probe_src)
        self.assertIn('require_optimizer_alignment(splats,optimizers,count)', probe_src)
        self.assertNotIn('require_optimizer_alignment(splats,optimizers,16)', probe_src)

    def test_n_full_profile_probe_uses_d1_proven_32mib_file_cap(self):
        src = (ROOT / 'server.py').read_text()
        self.assertIn("max_file_bytes=32*1024**2)", src)
        self.assertNotIn('else 4*1024**2', src)
        self.assertEqual(v2.RESOURCE_ENVELOPE['maxFileBytes'], 32 * 1024 ** 2)

    def test_o_v3_probe_identity_and_operations_are_required(self):
        self.assertEqual(probe.V3_PROBE_OPERATIONS, gpu.V3_PROBE_OPERATIONS)
        self.assertIn('v3InitializationReachable', gpu.V3_PROBE_OPERATIONS)
        self.assertIn('prospectiveBudgetCallable', gpu.V3_PROBE_OPERATIONS)
        self.assertIn('hostProcDenied', gpu.V3_PROBE_OPERATIONS)
        self.assertIn("'spatial_train_v3.py'", (ROOT / 'provision_spatial.py').read_text())
        run_src = inspect.getsource(probe.run)
        self.assertIn('exercise_v3(', run_src)
        self.assertNotIn('exercise_v2(', run_src)
        self.assertIn('HISTORICAL_SEALED_V2_OUTPUT', (ROOT / 'spatial_gpu_probe.py').read_text())
        self.assertIn('/proc/1/status', run_src)
        identity = {
            'spatialGpuChildSha256': V3_CHILD, 'spatialTrainV3Sha256': V3_HELPER,
            'spatialTrainV2Sha256': V2_HELPER, 'analyzerVersion': '1', 'gpuProfileId': 'spatial-cuda/v1',
            **gpu.F5_BOUNDED_RECIPE_V3,
        }
        def v3_proof():
            from test_spatial_gpu_runtime import probe as base
            value = base()
            value.pop('v2Implementation')
            value.pop('v2Probe')
            value['v3Implementation'] = dict(identity)
            value['v3Probe'] = {'success': True, 'operations': {key: True for key in gpu.V3_PROBE_OPERATIONS}}
            return value
        tool = {'prebuiltExtension': {'sha256': 'a' * 64}, 'runtimeEntropy': gpu.entropy_dependency()}
        gpu.validate_probe(v3_proof(), tool)
        bad_child = v3_proof()
        bad_child['v3Implementation']['spatialGpuChildSha256'] = V2_CHILD
        with self.assertRaisesRegex(protocol.Refusal, 'sealed prior GPU child|frozen child'):
            gpu.validate_probe(bad_child, tool)
        missing_op = v3_proof()
        missing_op['v3Probe']['operations']['prospectiveBudgetCallable'] = False
        with self.assertRaisesRegex(protocol.Refusal, 'v3 runtime probe operations'):
            gpu.validate_probe(missing_op, tool)
        missing_impl = v3_proof()
        missing_impl.pop('v3Implementation')
        with self.assertRaisesRegex(protocol.Refusal, 'v3 implementation identity'):
            gpu.validate_probe(missing_impl, tool)

    def test_p_v3_stock_remove_binds_through_prune_gs_not_wrapper_substring(self):
        src = inspect.getsource(probe.exercise_v3)
        self.assertNotIn("'_stock_remove' not in grow_src", src)
        self.assertNotIn('v3 grow path does not bind stock DefaultStrategy ops', src)
        self.assertIn('from gsplat.strategy.ops import remove', src)
        self.assertIn('gsplat.strategy.default', src)
        self.assertIn('DefaultStrategy._prune_gs', src)
        self.assertIn('strategy._prune_gs', src)
        self.assertIn('duplicate_fn or _stock_duplicate', src)
        self.assertIn('split_fn or _stock_split', src)
        grow_src = inspect.getsource(v3.grow_gs_prospective_budget_v3)
        wrap_src = inspect.getsource(v3.default_strategy_prospective_budget_v3_step_post_backward)
        self.assertIn('_stock_duplicate', grow_src)
        self.assertIn('_stock_split', grow_src)
        self.assertNotIn('_stock_remove', grow_src)
        self.assertNotIn('_stock_remove', wrap_src)
        self.assertIn('if prune_fn is None', wrap_src)
        self.assertIn('strategy._prune_gs', wrap_src)
        self.assertIn('from gsplat.strategy.ops import remove', inspect.getsource(v3._stock_remove))
        self.assertEqual(sha256(ROOT / 'spatial_train_v3.py'), V3_HELPER)
        self.assertEqual(sha256(ROOT / 'spatial_gpu_child.py'), V3_CHILD)
        self.assertEqual(sha256(ROOT / 'spatial_train_v2.py'), V2_HELPER)


if __name__ == '__main__':
    unittest.main()
