"""CPU topology tests A–J for f5-bounded-3dgs/v3 prospective densification.

Numpy-only. No live GPU, no PR5, no Q1. Injectable duplicate/split/prune ops.
"""
import hashlib
import pathlib
import sys
import unittest
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import spatial_train_v2 as v2
import spatial_train_v3 as v3

MAX = 131072
C2 = 117964
C3 = 32768
GROW_GRAD = 0.0002
GROW_SCALE3D = 0.01
SCENE = 1.0
SMALL_LOG = float(np.log(0.005))
LARGE_LOG = float(np.log(0.05))


class Opt:
    def __init__(self, param):
        self.param_groups = [{'params': [param]}]
        self.state = {id(param): {
            'exp_avg': np.ones_like(param),
            'exp_avg_sq': np.full_like(param, 2.0),
        }}


class Grad:
    def __init__(self, data):
        self.data = np.asarray(data, np.float64)

    @property
    def shape(self):
        return self.data.shape

    def zero_(self):
        self.data[...] = 0
        return self

    def __array__(self, dtype=None):
        return np.asarray(self.data, dtype=dtype) if dtype is not None else self.data


class Strategy:
    prune_opa = 0.005
    grow_grad2d = GROW_GRAD
    grow_scale3d = GROW_SCALE3D
    grow_scale2d = 0.05
    prune_scale3d = 0.1
    prune_scale2d = 0.15
    refine_start_iter = 500
    refine_stop_iter = 15000
    reset_every = 3000
    refine_every = 100
    pause_refine_after_reset = 0
    revised_opacity = False

    def __init__(self):
        self.calls = []

    def _update_state(self, params, state, info, packed=False):
        self.calls.append(('update', packed))

    def _prune_gs(self, params, optimizers, state, step):
        self.calls.append(('prune', step))
        return 0


def make_params(n, log_scale=SMALL_LOG):
    return {
        'means': np.zeros((n, 3), np.float32),
        'scales': np.full((n, 3), log_scale, np.float32),
        'quats': np.tile(np.array([1, 0, 0, 0], np.float32), (n, 1)),
        'opacities': np.full(n, -2.1972246, np.float32),
        'sh0': np.zeros((n, 1, 3), np.float32),
        'shN': np.zeros((n, 0, 3), np.float32),
    }


def make_optimizers(params):
    return {name: Opt(params[name]) for name in v3.PARAMETER_KEYS}


def _row_state(state, n):
    out = {}
    for key, value in list(state.items()):
        arr = getattr(value, 'data', value)
        if hasattr(arr, 'shape') and getattr(arr, 'shape', ()) and arr.shape[0] == n:
            out[key] = arr
    return out


def numpy_duplicate(params=None, optimizers=None, state=None, mask=None, **_):
    mask = np.asarray(mask, dtype=bool)
    sel = np.flatnonzero(mask)
    n = int(mask.shape[0])
    for key, value in list(params.items()):
        value = np.asarray(value)
        extra = value[sel]
        new = np.concatenate([value, extra], axis=0)
        opt = optimizers[key]
        old = opt.state.get(id(value), {})
        exp_avg = np.asarray(old.get('exp_avg', np.zeros_like(value)))
        exp_avg_sq = np.asarray(old.get('exp_avg_sq', np.zeros_like(value)))
        zeros = np.zeros_like(extra)
        params[key] = new
        opt.param_groups = [{'params': [new]}]
        opt.state = {id(new): {
            'exp_avg': np.concatenate([exp_avg, zeros], axis=0),
            'exp_avg_sq': np.concatenate([exp_avg_sq, zeros], axis=0),
        }}
    for key, value in list(state.items()):
        arr = getattr(value, 'data', value)
        if hasattr(arr, 'shape') and getattr(arr, 'shape', ()) and arr.shape[0] == n:
            extra = np.asarray(arr)[sel]
            new = np.concatenate([np.asarray(arr), extra], axis=0)
            if isinstance(value, Grad):
                value.data = new
            else:
                state[key] = new


def numpy_split(params=None, optimizers=None, state=None, mask=None, revised_opacity=False, **_):
    mask = np.asarray(mask, dtype=bool)
    rest = ~mask
    sel = np.flatnonzero(mask)
    n = int(mask.shape[0])
    for key, value in list(params.items()):
        value = np.asarray(value)
        kept = value[rest]
        parent = value[sel]
        if key == 'scales':
            child = np.log(np.exp(parent.astype(np.float64)) / 1.6).astype(value.dtype)
            children = np.concatenate([child, child], axis=0)
        else:
            children = np.concatenate([parent, parent], axis=0)
        new = np.concatenate([kept, children], axis=0)
        opt = optimizers[key]
        old = opt.state.get(id(value), {})
        exp_avg = np.asarray(old.get('exp_avg', np.zeros_like(value)))
        exp_avg_sq = np.asarray(old.get('exp_avg_sq', np.zeros_like(value)))
        zeros = np.zeros_like(children)
        params[key] = new
        opt.param_groups = [{'params': [new]}]
        opt.state = {id(new): {
            'exp_avg': np.concatenate([exp_avg[rest], zeros], axis=0),
            'exp_avg_sq': np.concatenate([exp_avg_sq[rest], zeros], axis=0),
        }}
    for key, value in list(state.items()):
        arr = getattr(value, 'data', value)
        if hasattr(arr, 'shape') and getattr(arr, 'shape', ()) and arr.shape[0] == n:
            src = np.asarray(arr)
            new = np.concatenate([src[rest], src[sel], src[sel]], axis=0)
            if isinstance(value, Grad):
                value.data = new
            else:
                state[key] = new


def numpy_remove(params, optimizers, state, step, mask=None):
    if mask is None:
        mask = state.get('prune_mask')
    mask = np.asarray(mask, dtype=bool)
    keep = ~mask
    n = int(mask.shape[0])
    pruned = int(mask.sum())
    for key, value in list(params.items()):
        value = np.asarray(value)
        new = value[keep]
        opt = optimizers[key]
        old = opt.state.get(id(value), {})
        exp_avg = np.asarray(old.get('exp_avg', np.zeros_like(value)))[keep]
        exp_avg_sq = np.asarray(old.get('exp_avg_sq', np.zeros_like(value)))[keep]
        params[key] = new
        opt.param_groups = [{'params': [new]}]
        opt.state = {id(new): {'exp_avg': exp_avg, 'exp_avg_sq': exp_avg_sq}}
    for key, value in list(state.items()):
        arr = getattr(value, 'data', value)
        if hasattr(arr, 'shape') and getattr(arr, 'shape', ()) and arr.shape[0] == n:
            new = np.asarray(arr)[keep]
            if isinstance(value, Grad):
                value.data = new
            else:
                state[key] = new
    return pruned


def scene(n, high=None, small=None, grad_values=None):
    high = np.zeros(n, dtype=bool) if high is None else np.asarray(high, dtype=bool)
    small = np.ones(n, dtype=bool) if small is None else np.asarray(small, dtype=bool)
    log_scale = np.where(small, SMALL_LOG, LARGE_LOG).astype(np.float32)
    params = make_params(n)
    params['scales'] = np.repeat(log_scale[:, None], 3, axis=1)
    grads = np.zeros(n, np.float64)
    if grad_values is None:
        grads[high] = GROW_GRAD * 2
    else:
        grads = np.asarray(grad_values, np.float64)
    count = np.ones(n, np.float64)
    grad2d = grads * count
    state = {
        'grad2d': Grad(grad2d),
        'count': Grad(count),
        'scene_scale': SCENE,
    }
    return params, make_optimizers(params), state, grads


def grow(params, optimizers, state, max_gaussians=MAX, grow_live=True, step=600):
    return v3.grow_gs_prospective_budget_v3(
        Strategy(), params, optimizers, state, step, max_gaussians, grow_live,
        duplicate_fn=numpy_duplicate, split_fn=numpy_split,
    )


def refine(params, optimizers, state, max_gaussians=MAX, grow_live=True, step=600, prune_fn=None):
    strategy = Strategy()
    resets = []

    def reset_opa(**kwargs):
        resets.append(kwargs.get('value'))

    event = v3.default_strategy_prospective_budget_v3_step_post_backward(
        strategy, params, optimizers, state, step, {}, False, grow_live, reset_opa,
        max_gaussians, duplicate_fn=numpy_duplicate, split_fn=numpy_split, prune_fn=prune_fn,
    )
    return event, strategy, resets


class TopologyV3(unittest.TestCase):
    def test_identities(self):
        self.assertEqual(v3.RECIPE_ID, 'f5-bounded-3dgs/v3')
        self.assertEqual(v3.POLICY_VERSION, 'gaussian-train-policy/v3')
        self.assertEqual(v3.DENSIFICATION, 'default-strategy-prospective-budget-v3')
        self.assertEqual(v3.HISTORY_SCHEMA, 'forensic-spatial-history/v3')
        self.assertEqual(v3.c2_threshold(MAX), C2)
        self.assertEqual(v3.c3_threshold(MAX), C3)
        self.assertEqual(dict(v3.DEFAULT_STRATEGY_V3_KWARGS), dict(v2.DEFAULT_STRATEGY_V2_KWARGS))
        self.assertNotIn('refine_stop_iter', v3.DEFAULT_STRATEGY_V3_KWARGS)
        self.assertEqual(v3.GROW_STOP_STEP, 4000)
        self.assertEqual(v3.LOSS_LAMBDA, 0.2)
        self.assertIs(v3.require_v3_parameter_shapes, v2.require_v2_parameter_shapes)

    def test_a_planned_below_remaining_uses_stock_masks(self):
        n = 32
        high = np.zeros(n, dtype=bool)
        high[[0, 2, 5]] = True
        small = np.ones(n, dtype=bool)
        small[5] = False
        params, opts, state, grads = scene(n, high=high, small=small)
        remaining = MAX - n
        grads_np, dup, split = v3.stock_grow_candidates(
            state['grad2d'].data, state['count'].data, params['scales'], GROW_GRAD, GROW_SCALE3D, SCENE,
        )
        admitted_d, admitted_s, meta = v3.budget_grow_masks(dup, split, grads_np, remaining, MAX)
        self.assertFalse(meta['budgeted'])
        self.assertEqual(meta['planned'], 3)
        self.assertEqual(meta['admittedDupli'], 2)
        self.assertEqual(meta['admittedSplit'], 1)
        self.assertTrue(np.array_equal(admitted_d, dup))
        self.assertTrue(np.array_equal(admitted_s, split))
        event = grow(params, opts, state)
        self.assertEqual(int(params['means'].shape[0]), n + 3)
        self.assertEqual(event['cloned'] + event['split'], 3)
        self.assertFalse(event['budgeted'])

    def test_b_planned_exactly_fills_remaining_and_freezes(self):
        n = 20
        max_g = 24
        high = np.zeros(n, dtype=bool)
        high[:4] = True
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        event = grow(params, opts, state, max_gaussians=max_g)
        n_after = int(params['means'].shape[0])
        self.assertEqual(n_after, max_g)
        self.assertFalse(event['budgeted'])
        live, frozen, froze = v3.apply_post_event_freeze(n_after, max_g, True, 600, None)
        self.assertFalse(live)
        self.assertEqual(frozen, 600)
        self.assertTrue(froze)
        skipped = grow(params, opts, state, max_gaussians=max_g, grow_live=live, step=700)
        self.assertTrue(skipped['skipped'])
        self.assertEqual(int(params['means'].shape[0]), max_g)

    def test_c_planned_over_remaining_ranked_subset_no_abort(self):
        n = 16
        max_g = 20
        remaining = max_g - n
        high = np.ones(n, dtype=bool)
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        event = grow(params, opts, state, max_gaussians=max_g)
        n_after = int(params['means'].shape[0])
        self.assertTrue(event['budgeted'])
        self.assertEqual(event['planned'], n)
        self.assertEqual(event['admittedDupli'] + event['admittedSplit'], remaining)
        self.assertEqual(n_after, max_g)
        self.assertLessEqual(n_after, max_g)
        v3.assert_count_legal(n_after, max_g)

    def test_d_n_117963_legal_bounded_then_freeze(self):
        n = 117963
        remaining = MAX - n
        self.assertEqual(remaining, 13109)
        high = np.zeros(n, dtype=bool)
        high[:40000] = True
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        self.assertFalse(v3.start_of_event_skip_grow(n, MAX, True))
        event = grow(params, opts, state)
        n_after = int(params['means'].shape[0])
        self.assertTrue(event['budgeted'])
        self.assertEqual(event['admittedDupli'] + event['admittedSplit'], remaining)
        self.assertEqual(n_after, MAX)
        self.assertLessEqual(n_after, MAX)
        live, frozen, froze = v3.apply_post_event_freeze(n_after, MAX, True, 1200, None)
        self.assertFalse(live)
        self.assertTrue(froze)
        self.assertEqual(frozen, 1200)
        later = grow(params, opts, state, grow_live=live, step=1300)
        self.assertTrue(later['skipped'])
        self.assertEqual(int(params['means'].shape[0]), MAX)

    def test_e_already_at_90_percent_skips_grow_prune_allowed_freeze(self):
        n = 120000
        self.assertGreaterEqual(n, C2)
        self.assertTrue(v3.start_of_event_skip_grow(n, MAX, True))
        high = np.zeros(n, dtype=bool)
        high[:100] = True
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        prune_mask = np.zeros(n, dtype=bool)
        prune_mask[:10] = True
        state['prune_mask'] = prune_mask

        def prune_fn(p, o, s, step):
            return numpy_remove(p, o, s, step, mask=s['prune_mask'])

        event, strategy, _ = refine(params, opts, state, grow_live=True, prune_fn=prune_fn)
        self.assertTrue(event['growSkipped'])
        self.assertEqual(event['cloned'], 0)
        self.assertEqual(event['split'], 0)
        self.assertEqual(event['pruned'], 10)
        self.assertEqual(int(params['means'].shape[0]), n - 10)
        live, frozen, froze = v3.apply_post_event_freeze(int(params['means'].shape[0]), MAX, True, 800, None)
        self.assertFalse(live)
        self.assertTrue(froze)
        self.assertEqual(frozen, 800)

    def test_f_duplicates_consume_budget_before_splits(self):
        n = 16
        remaining = 3
        is_dupli = np.zeros(n, dtype=bool)
        is_split = np.zeros(n, dtype=bool)
        is_dupli[[0, 2, 4, 6]] = True
        is_split[[1, 3, 5, 7]] = True
        grads = np.zeros(n, np.float64)
        grads[0] = 5
        grads[2] = 4
        grads[4] = 3
        grads[6] = 9
        grads[1] = 100
        grads[3] = 90
        grads[5] = 80
        grads[7] = 70
        out_d, out_s, meta = v3.budget_grow_masks(is_dupli, is_split, grads, remaining, MAX)
        self.assertTrue(meta['budgeted'])
        self.assertEqual(int(out_d.sum()), 3)
        self.assertEqual(int(out_s.sum()), 0)
        self.assertTrue(out_d[6] and out_d[0] and out_d[2])
        self.assertFalse(out_d[4])
        remaining2 = 5
        out_d2, out_s2, meta2 = v3.budget_grow_masks(is_dupli, is_split, grads, remaining2, MAX)
        self.assertEqual(int(out_d2.sum()), 4)
        self.assertEqual(int(out_s2.sum()), 1)
        self.assertTrue(out_s2[1])
        self.assertFalse(out_s2[3])

    def test_g_prune_does_not_fund_pre_grow_budget(self):
        n = 16
        max_g = 20
        remaining = max_g - n
        self.assertLess(n, v3.c2_threshold(max_g))
        high = np.ones(n, dtype=bool)
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        prune_count = 3

        def prune_fn(p, o, s, step):
            count = int(p['means'].shape[0])
            mask = np.zeros(count, dtype=bool)
            mask[: min(prune_count, count)] = True
            return numpy_remove(p, o, s, step, mask=mask)

        event, _, _ = refine(params, opts, state, max_gaussians=max_g, prune_fn=prune_fn)
        self.assertEqual(event['remainingBefore'], remaining)
        self.assertEqual(event['admittedDupli'] + event['admittedSplit'], remaining)
        self.assertEqual(event['cloned'] + event['split'], remaining)
        self.assertEqual(event['pruned'], prune_count)
        self.assertEqual(int(params['means'].shape[0]), n + remaining - prune_count)
        self.assertGreaterEqual(int(params['means'].shape[0]), 16)

    def test_h_optimizer_moments_valid_after_bounded_growth(self):
        n = 16
        max_g = 20
        self.assertLess(n, v3.c2_threshold(max_g))
        high = np.zeros(n, dtype=bool)
        high[:8] = True
        params, opts, state, _ = scene(n, high=high, small=np.ones(n, dtype=bool))
        parent_mark = np.arange(n, dtype=np.float32)
        opts['means'].state[id(params['means'])]['exp_avg'][:, 0] = parent_mark
        event = grow(params, opts, state, max_gaussians=max_g)
        n_after = int(params['means'].shape[0])
        self.assertEqual(n_after, max_g)
        v3.require_v3_parameter_shapes(params, n_after)
        v3.require_optimizer_alignment(params, opts, n_after)
        means = params['means']
        moment = opts['means'].state[id(means)]['exp_avg']
        self.assertEqual(moment.shape, means.shape)
        new_rows = moment[n:]
        self.assertTrue(np.all(new_rows == 0))
        self.assertTrue(np.allclose(moment[:n, 0], parent_mark))

    def test_i_identical_inputs_yield_identical_masks(self):
        n = 64
        is_dupli = np.zeros(n, dtype=bool)
        is_split = np.zeros(n, dtype=bool)
        is_dupli[::4] = True
        is_split[1::4] = True
        rng = np.random.default_rng(7)
        grads = rng.random(n)
        remaining = 11
        a_d, a_s, a_m = v3.budget_grow_masks(is_dupli, is_split, grads, remaining, MAX)
        b_d, b_s, b_m = v3.budget_grow_masks(is_dupli, is_split, grads, remaining, MAX)
        self.assertTrue(np.array_equal(a_d, b_d))
        self.assertTrue(np.array_equal(a_s, b_s))
        self.assertEqual(a_m, b_m)
        dup_a, split_a = v3.rank_grow_candidates(is_dupli, is_split, grads)
        dup_b, split_b = v3.rank_grow_candidates(is_dupli, is_split, grads)
        self.assertTrue(np.array_equal(dup_a, dup_b))
        self.assertTrue(np.array_equal(split_a, split_b))

    def test_j_hard_cap_prevented_or_asserted(self):
        n = 16
        max_g = 20
        remaining = max_g - n
        self.assertLess(n, v3.c2_threshold(max_g))
        high = np.ones(n, dtype=bool)
        params, opts, state, _ = scene(n, high=high)
        legal = grow(params, opts, state, max_gaussians=max_g)
        self.assertEqual(legal['admittedDupli'] + legal['admittedSplit'], remaining)
        self.assertEqual(int(params['means'].shape[0]), max_g)

        params, opts, state, _ = scene(n, high=high)

        def illegal_duplicate(**kwargs):
            numpy_duplicate(**kwargs)
            params_d = kwargs['params']
            for key, value in list(params_d.items()):
                params_d[key] = np.concatenate([value, value[:3]], axis=0)

        with self.assertRaisesRegex(ValueError, v3.HARD_CAP_CODE):
            v3.grow_gs_prospective_budget_v3(
                Strategy(), params, opts, state, 600, max_g, True,
                duplicate_fn=illegal_duplicate, split_fn=numpy_split,
            )

        over = make_params(max_g + 1)
        with self.assertRaisesRegex(ValueError, v3.HARD_CAP_CODE):
            v3.assert_count_legal(int(over['means'].shape[0]), max_g)

    def test_overlap_assertion(self):
        n = 8
        both = np.zeros(n, dtype=bool)
        both[1] = True
        grads = np.ones(n)
        with self.assertRaisesRegex(ValueError, v3.OVERLAP_CODE):
            v3.budget_grow_masks(both, both, grads, 4, MAX)
        with self.assertRaisesRegex(ValueError, v3.OVERLAP_CODE):
            v3.rank_grow_candidates(both, both, grads)

    def test_runaway_planned_is_recorded_not_aborted(self):
        n = 40000
        remaining = 100
        is_dupli = np.ones(n, dtype=bool)
        is_split = np.zeros(n, dtype=bool)
        grads = np.linspace(1.0, 2.0, n)
        out_d, out_s, meta = v3.budget_grow_masks(is_dupli, is_split, grads, remaining, MAX)
        self.assertGreater(meta['planned'], C3)
        self.assertTrue(meta['runawayPlanned'])
        self.assertEqual(meta['runawayCode'], v3.RUNAWAY_CODE)
        self.assertTrue(meta['budgeted'])
        self.assertEqual(int(out_d.sum()) + int(out_s.sum()), remaining)
        params, opts, state, _ = scene(64, high=np.ones(64, dtype=bool))
        event = grow(params, opts, state, max_gaussians=80)
        self.assertLessEqual(int(params['means'].shape[0]), 80)

    def test_repeated_legal_refine_never_raises_old_cap_exceeded(self):
        n = 32
        max_g = 48
        params, opts, state, _ = scene(n, high=np.ones(n, dtype=bool), small=np.ones(n, dtype=bool))
        live = True
        frozen_at = None
        for step in (600, 700, 800, 900, 1000):
            if not live:
                break
            high = np.ones(int(params['means'].shape[0]), dtype=bool)
            params, opts, state, _ = scene(int(params['means'].shape[0]), high=high, small=np.ones(int(params['means'].shape[0]), dtype=bool))
            try:
                event = grow(params, opts, state, max_gaussians=max_g, grow_live=live, step=step)
            except ValueError as error:
                self.assertNotIn('gaussian-cap-exceeded', str(error))
                raise
            n_after = int(params['means'].shape[0])
            self.assertLessEqual(n_after, max_g)
            live, frozen_at, _ = v3.apply_post_event_freeze(n_after, max_g, live, step, frozen_at)
        self.assertLessEqual(int(params['means'].shape[0]), max_g)

    def test_source_scan_rejects_post_growth_truncation(self):
        import inspect
        found = v3.wrapper_source_forbids_truncation()
        self.assertEqual(found, ())
        grow_src = inspect.getsource(v3.grow_gs_prospective_budget_v3)
        wrap_src = inspect.getsource(v3.default_strategy_prospective_budget_v3_step_post_backward)
        payload = grow_src + wrap_src
        for pattern in v3.FORBIDDEN_TRUNCATION_PATTERNS:
            self.assertNotIn(pattern, payload)
        self.assertIn('budget_grow_masks', grow_src)
        self.assertIn('assert_count_legal', grow_src)
        self.assertIn(v3.HARD_CAP_CODE, (ROOT / 'spatial_train_v3.py').read_text())
        child_src = inspect.getsource(__import__('spatial_gpu_child').train_v3)
        self.assertNotIn('apply_count_caps', child_src)
        self.assertNotIn('[:maxGaussians]', child_src)

    def test_ranking_tie_is_original_index_ascending(self):
        is_dupli = np.array([True, True, True, False])
        is_split = np.array([False, False, False, True])
        grads = np.array([1.0, 1.0, 0.5, 9.0])
        dup, split = v3.rank_grow_candidates(is_dupli, is_split, grads)
        self.assertEqual(list(dup), [0, 1, 2])
        self.assertEqual(list(split), [3])
        admitted_d, admitted_s = v3.admit_prefix(dup, split, 2)
        self.assertEqual(list(admitted_d), [0, 1])
        self.assertEqual(list(admitted_s), [])

    def test_density_reasons_and_fields(self):
        event = {
            'cloned': 2, 'split': 1, 'pruned': 0, 'refined': True, 'reset': False,
            'plannedDupli': 4, 'plannedSplit': 3, 'admittedDupli': 2, 'admittedSplit': 1,
            'remainingBefore': 3, 'budgeted': True, 'runawayPlanned': True,
            'runawayCode': v3.RUNAWAY_CODE, 'growSkipped': False,
        }
        rows = v3.density_rows_for_step(600, 40, event, True, True, True)
        reasons = [row['reason'] for row in rows]
        self.assertIn('grow-frozen-v3', reasons)
        self.assertIn('refine-budgeted-v3', reasons)
        budgeted = [row for row in rows if row['reason'] == 'refine-budgeted-v3'][0]
        self.assertEqual(budgeted['plannedDupli'], 4)
        self.assertEqual(budgeted['admittedDupli'], 2)
        self.assertTrue(budgeted['runawayPlanned'])
        self.assertEqual(set(v3.DENSITY_REASONS), {
            'refine-v3', 'refine-budgeted-v3', 'opacity-reset-v3', 'grow-frozen-v3', 'prune-only-v3',
        })

    def test_v2_helper_bytes_untouched(self):
        digest = hashlib.sha256((ROOT / 'spatial_train_v2.py').read_bytes()).hexdigest()
        self.assertEqual(digest, 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583')


if __name__ == '__main__':
    unittest.main(verbosity=2)
