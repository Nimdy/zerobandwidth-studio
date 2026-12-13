"""Isolated f5-bounded-3dgs/v3 prospective densification helpers. GPU child owns dispatch.

Do not mutate spatial_train_v2.py. Do not import the isolated R&D reconstruction package.
Shared knn/loss/LR remain the v2 implementations.
"""
import math
import numpy as np
import spatial_train_v2 as v2

SH_C0 = v2.SH_C0
KNN_K = v2.KNN_K
GROW_STOP_STEP = v2.GROW_STOP_STEP
LOSS_LAMBDA = v2.LOSS_LAMBDA
MEANS_LR_BASE = v2.MEANS_LR_BASE
ADAM_BETAS = v2.ADAM_BETAS
ADAM_EPS = v2.ADAM_EPS
PARAMETER_KEYS = v2.PARAMETER_KEYS
F4_SCOPE = v2.F4_SCOPE
GENERATOR_SCOPE = v2.GENERATOR_SCOPE
SHA = v2.SHA
DEPTH_POLICY = v2.DEPTH_POLICY
RESOURCE_ENVELOPE = dict(v2.RESOURCE_ENVELOPE)
FAMILY_LR_CONSTANT = dict(v2.FAMILY_LR_CONSTANT)
DEFAULT_STRATEGY_V3_KWARGS = dict(v2.DEFAULT_STRATEGY_V2_KWARGS)
DENSITY_REASONS = (
    'refine-v3', 'refine-budgeted-v3', 'opacity-reset-v3', 'grow-frozen-v3', 'prune-only-v3',
)
HISTORY_SCHEMA = 'forensic-spatial-history/v3'
POLICY_VERSION = 'gaussian-train-policy/v3'
RECIPE_ID = 'f5-bounded-3dgs/v3'
DENSIFICATION = 'default-strategy-prospective-budget-v3'
HARD_CAP_CODE = 'gaussian-hard-cap-violation'
OVERLAP_CODE = 'gaussian-grow-class-overlap'
RUNAWAY_CODE = 'gaussian-runaway-planned-budgeted'
DEGENERATE_CODE = 'gaussian-count-degenerate'
FORBIDDEN_TRUNCATION_PATTERNS = (
    'params[k] = params[k][:max]',
    '[:maxGaussians]',
    'apply_count_caps',
    'gaussian-cap-exceeded',
    'gaussian-runaway-growth',
)

knn_mean_dist = v2.knn_mean_dist
rgb_to_sh = v2.rgb_to_sh
sh0_to_rgb = v2.sh0_to_rgb
random_unit_quats = v2.random_unit_quats
family_learning_rates = v2.family_learning_rates
means_lr_at = v2.means_lr_at
c2_threshold = v2.c2_threshold
scheduled_grow_freeze = v2.scheduled_grow_freeze
require_sh_degree = v2.require_sh_degree
require_background = v2.require_background
require_finite_arrays = v2.require_finite_arrays
require_optimizer_alignment = v2.require_optimizer_alignment
require_v3_parameter_shapes = v2.require_v2_parameter_shapes
checkpoint_steps = v2.checkpoint_steps
train_output_names = v2.train_output_names
photometric_loss_torch = v2.photometric_loss_torch
ssim_map_torch = v2.ssim_map_torch
masked_l1_ssim_numpy = v2.masked_l1_ssim_numpy


def c3_threshold(max_gaussians):
    return max_gaussians * 25 // 100


def require_v3_policy(policy):
    if not isinstance(policy, dict) or policy.get('version') != POLICY_VERSION:
        raise ValueError('v3 train requires gaussian-train-policy/v3')
    if 'learningRate' in policy:
        raise ValueError('v3 train cannot carry a shared v1 learningRate')
    if policy.get('shDegree') != 0 or type(policy.get('shDegree')) is not int:
        raise ValueError('v3 training is SH0 only')
    if policy.get('densification') != DENSIFICATION:
        raise ValueError('Unknown topology policy')
    if policy.get('initialization') != 'train-ray-knn-v2':
        raise ValueError('Unknown initialization')
    if policy.get('loss') != 'masked-l1-ssim-v2':
        raise ValueError('Unknown loss')
    if policy.get('optimizer') != 'adam-per-family-v2':
        raise ValueError('Unknown optimizer')
    background = policy.get('background')
    if not isinstance(background, (list, tuple)) or len(background) != 3:
        raise ValueError('v3 train background requires RGB')
    for value in background:
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or value > 1:
            raise ValueError('v3 train background requires RGB')
    if type(policy.get('iterations')) is not int or not 1 <= policy['iterations'] <= 8000:
        raise ValueError('Training checkpoint/iteration bound exceeded')
    if type(policy.get('initialGaussians')) is not int or not 16 <= policy['initialGaussians'] <= 65536:
        raise ValueError('Unsupported bounded v3 reference recipe')
    if type(policy.get('maxGaussians')) is not int or not 16 <= policy['maxGaussians'] <= 131072:
        raise ValueError('Unsupported bounded v3 reference recipe')
    if policy['initialGaussians'] > policy['maxGaussians']:
        raise ValueError('Initial Gaussian count exceeds maximum')
    if type(policy.get('checkpointEvery')) is not int or not 1 <= policy['checkpointEvery'] <= policy['iterations']:
        raise ValueError('Training checkpoint/iteration bound exceeded')
    if math.ceil(policy['iterations'] / policy['checkpointEvery']) > 4:
        raise ValueError('Training checkpoint/iteration bound exceeded')


def require_v3_scope(training, params):
    scope = training.get('scope')
    has_admission = 'qualificationAdmissionSha256' in params
    if scope == GENERATOR_SCOPE:
        if not has_admission:
            raise ValueError('v3 generator training requires qualificationAdmissionSha256')
        digest = params['qualificationAdmissionSha256']
        if not isinstance(digest, str) or not SHA.fullmatch(digest):
            raise ValueError('v3 generator qualificationAdmissionSha256 must be 64 hex')
    elif scope == F4_SCOPE:
        if has_admission:
            raise ValueError('v3 F4 training cannot carry a qualification admission digest')
    else:
        raise ValueError('v3 training scope is not admitted')


def assert_count_legal(n, max_gaussians):
    if type(n) is not int or type(max_gaussians) is not int:
        raise ValueError('v3 Gaussian count types are invalid')
    if n > max_gaussians:
        raise ValueError(HARD_CAP_CODE)
    if n < 16:
        raise ValueError(DEGENERATE_CODE)
    return n


def apply_post_event_freeze(n, max_gaussians, grow_live, step, grow_frozen_at):
    assert_count_legal(n, max_gaussians)
    froze = False
    if grow_live and n >= c2_threshold(max_gaussians):
        grow_live = False
        if grow_frozen_at is None:
            grow_frozen_at = step
        froze = True
    return grow_live, grow_frozen_at, froze


def start_of_event_skip_grow(n, max_gaussians, grow_live):
    return (not grow_live) or n >= c2_threshold(max_gaussians)


def _bool_numpy(mask):
    if hasattr(mask, 'detach'):
        return mask.detach().to('cpu').numpy().astype(bool, copy=False)
    return np.asarray(mask, dtype=bool)


def _float64_numpy(values):
    if hasattr(values, 'detach'):
        return values.detach().to('cpu', dtype=__import__('torch').float64).numpy()
    return np.asarray(values, dtype=np.float64)


def _row_count(params):
    means = params['means']
    return int(means.shape[0])


def stock_grow_candidates(grad2d, count, scales, grow_grad2d, grow_scale3d, scene_scale):
    grads = np.asarray(grad2d, np.float64) / np.maximum(np.asarray(count, np.float64), 1.0)
    max_scale = np.exp(np.asarray(scales, np.float64)).max(axis=-1)
    is_grad_high = grads > float(grow_grad2d)
    is_small = max_scale <= float(grow_scale3d) * float(scene_scale)
    is_dupli = is_grad_high & is_small
    is_split = is_grad_high & ~is_small
    if np.any(is_dupli & is_split):
        raise ValueError(OVERLAP_CODE)
    return grads, is_dupli, is_split


def rank_grow_candidates(is_dupli, is_split, grads):
    is_dupli = np.asarray(is_dupli, dtype=bool)
    is_split = np.asarray(is_split, dtype=bool)
    grads = np.asarray(grads, dtype=np.float64)
    if is_dupli.shape != is_split.shape or grads.shape != is_dupli.shape:
        raise ValueError('v3 grow ranking inputs have mismatched length')
    if np.any(is_dupli & is_split):
        raise ValueError(OVERLAP_CODE)

    def order(idx):
        if idx.size == 0:
            return idx.astype(np.int64, copy=False)
        scores = grads[idx]
        return idx[np.lexsort((idx, -scores))].astype(np.int64, copy=False)

    dup_idx = np.flatnonzero(is_dupli)
    split_idx = np.flatnonzero(is_split)
    return order(dup_idx), order(split_idx)


def admit_prefix(dup_ranked, split_ranked, remaining):
    remaining = int(remaining)
    admitted_dup = []
    admitted_split = []
    for idx in np.asarray(dup_ranked, dtype=np.int64).tolist():
        if remaining <= 0:
            break
        admitted_dup.append(idx)
        remaining -= 1
    for idx in np.asarray(split_ranked, dtype=np.int64).tolist():
        if remaining <= 0:
            break
        admitted_split.append(idx)
        remaining -= 1
    return (
        np.asarray(admitted_dup, dtype=np.int64),
        np.asarray(admitted_split, dtype=np.int64),
    )


def masks_from_indices(n, dup_idx, split_idx):
    is_dupli = np.zeros(int(n), dtype=bool)
    is_split = np.zeros(int(n), dtype=bool)
    if len(dup_idx):
        is_dupli[np.asarray(dup_idx, dtype=np.int64)] = True
    if len(split_idx):
        is_split[np.asarray(split_idx, dtype=np.int64)] = True
    if np.any(is_dupli & is_split):
        raise ValueError(OVERLAP_CODE)
    return is_dupli, is_split


def budget_grow_masks(is_dupli, is_split, grads, remaining, max_gaussians):
    is_dupli = np.asarray(is_dupli, dtype=bool)
    is_split = np.asarray(is_split, dtype=bool)
    grads = np.asarray(grads, dtype=np.float64)
    remaining = int(remaining)
    max_gaussians = int(max_gaussians)
    if remaining < 0:
        raise ValueError(HARD_CAP_CODE)
    if np.any(is_dupli & is_split):
        raise ValueError(OVERLAP_CODE)
    n_dupli = int(is_dupli.sum())
    n_split = int(is_split.sum())
    planned = n_dupli + n_split
    runaway = planned > c3_threshold(max_gaussians)
    if planned <= remaining:
        return is_dupli.copy(), is_split.copy(), {
            'plannedDupli': n_dupli,
            'plannedSplit': n_split,
            'admittedDupli': n_dupli,
            'admittedSplit': n_split,
            'remainingBefore': remaining,
            'budgeted': False,
            'runawayPlanned': runaway,
            'runawayCode': RUNAWAY_CODE if runaway else None,
            'planned': planned,
        }
    dup_ranked, split_ranked = rank_grow_candidates(is_dupli, is_split, grads)
    adm_dup, adm_split = admit_prefix(dup_ranked, split_ranked, remaining)
    out_d, out_s = masks_from_indices(len(is_dupli), adm_dup, adm_split)
    return out_d, out_s, {
        'plannedDupli': n_dupli,
        'plannedSplit': n_split,
        'admittedDupli': int(out_d.sum()),
        'admittedSplit': int(out_s.sum()),
        'remainingBefore': remaining,
        'budgeted': True,
        'runawayPlanned': runaway,
        'runawayCode': RUNAWAY_CODE if runaway else None,
        'planned': planned,
    }


def _stock_duplicate(**kwargs):
    from gsplat.strategy.ops import duplicate
    duplicate(**kwargs)


def _stock_split(**kwargs):
    from gsplat.strategy.ops import split
    split(**kwargs)


def _stock_remove(**kwargs):
    from gsplat.strategy.ops import remove
    remove(**kwargs)


def _as_device_mask(mask_np, like):
    if hasattr(like, 'detach'):
        torch = __import__('torch')
        return torch.as_tensor(np.asarray(mask_np, dtype=bool), dtype=torch.bool, device=like.device)
    return np.asarray(mask_np, dtype=bool)


def grow_gs_prospective_budget_v3(
        strategy, params, optimizers, state, step, max_gaussians, grow_live,
        duplicate_fn=None, split_fn=None):
    n = _row_count(params)
    remaining = int(max_gaussians) - n
    empty = {
        'cloned': 0, 'split': 0, 'plannedDupli': 0, 'plannedSplit': 0,
        'admittedDupli': 0, 'admittedSplit': 0, 'remainingBefore': remaining,
        'budgeted': False, 'runawayPlanned': False, 'runawayCode': None, 'planned': 0,
        'skipped': True,
    }
    if start_of_event_skip_grow(n, max_gaussians, grow_live):
        return empty
    if remaining < 0:
        raise ValueError(HARD_CAP_CODE)
    count = state['count']
    grad2d = state['grad2d']
    scales = params['scales']
    if hasattr(grad2d, 'detach'):
        torch = __import__('torch')
        grads_t = grad2d / count.clamp_min(1)
        is_grad_high = grads_t > strategy.grow_grad2d
        is_small = torch.exp(scales).max(dim=-1).values <= strategy.grow_scale3d * state['scene_scale']
        is_dupli_src = is_grad_high & is_small
        is_split_src = is_grad_high & (~is_small)
        if bool((is_dupli_src & is_split_src).any()):
            raise ValueError(OVERLAP_CODE)
        grads_np = _float64_numpy(grads_t)
        is_dupli_np = _bool_numpy(is_dupli_src)
        is_split_np = _bool_numpy(is_split_src)
    else:
        grads_np, is_dupli_np, is_split_np = stock_grow_candidates(
            grad2d, count, scales, strategy.grow_grad2d, strategy.grow_scale3d, state['scene_scale'],
        )
        is_dupli_src = is_dupli_np
        is_split_src = is_split_np
    admitted_d, admitted_s, meta = budget_grow_masks(
        is_dupli_np, is_split_np, grads_np, remaining, max_gaussians,
    )
    if meta['budgeted']:
        mask_d = _as_device_mask(admitted_d, params['means'])
        mask_s = _as_device_mask(admitted_s, params['means'])
    else:
        mask_d = is_dupli_src
        mask_s = is_split_src
    n_dupli = int(_bool_numpy(mask_d).sum())
    n_split = int(_bool_numpy(mask_s).sum())
    dup_fn = duplicate_fn or _stock_duplicate
    split_fn = split_fn or _stock_split
    if n_dupli > 0:
        dup_fn(params=params, optimizers=optimizers, state=state, mask=mask_d)
        assert_count_legal(_row_count(params), max_gaussians)
    added = _row_count(params) - n
    if hasattr(mask_s, 'detach'):
        torch = __import__('torch')
        pad = torch.zeros(added, dtype=torch.bool, device=mask_s.device)
        mask_s = torch.cat([mask_s, pad])
    else:
        mask_s = np.concatenate([np.asarray(mask_s, dtype=bool), np.zeros(added, dtype=bool)])
    n_split = int(_bool_numpy(mask_s).sum())
    if n_split > 0:
        split_fn(
            params=params, optimizers=optimizers, state=state, mask=mask_s,
            revised_opacity=bool(getattr(strategy, 'revised_opacity', False)),
        )
        assert_count_legal(_row_count(params), max_gaussians)
    meta = dict(meta)
    meta.update({
        'cloned': n_dupli,
        'split': n_split,
        'skipped': False,
        'admittedDupli': n_dupli,
        'admittedSplit': n_split,
    })
    return meta


def default_strategy_prospective_budget_v3_step_post_backward(
        strategy, params, optimizers, state, step, info, packed, grow_live, reset_opa,
        max_gaussians, duplicate_fn=None, split_fn=None, prune_fn=None):
    if getattr(strategy, 'refine_stop_iter', 15000) < 15000:
        raise ValueError('v3 DefaultStrategy refine_stop_iter must remain the stock 15000')
    strategy._update_state(params, state, info, packed=packed)
    cloned = split = pruned = 0
    refined = False
    reset = False
    grow_meta = {
        'plannedDupli': 0, 'plannedSplit': 0, 'admittedDupli': 0, 'admittedSplit': 0,
        'remainingBefore': int(max_gaussians) - _row_count(params),
        'budgeted': False, 'runawayPlanned': False, 'runawayCode': None, 'planned': 0,
        'skipped': True,
    }
    refine = (
        step > strategy.refine_start_iter
        and step % strategy.refine_every == 0
        and step % strategy.reset_every >= strategy.pause_refine_after_reset
    )
    if refine:
        refined = True
        grow_meta = grow_gs_prospective_budget_v3(
            strategy, params, optimizers, state, step, max_gaussians, grow_live,
            duplicate_fn=duplicate_fn, split_fn=split_fn,
        )
        cloned = int(grow_meta['cloned'])
        split = int(grow_meta['split'])
        if prune_fn is None:
            pruned = strategy._prune_gs(params, optimizers, state, step)
        else:
            pruned = int(prune_fn(params, optimizers, state, step))
        assert_count_legal(_row_count(params), max_gaussians)
        state['grad2d'].zero_()
        state['count'].zero_()
    if step % strategy.reset_every == 0 and step > 0:
        reset_opa(params=params, optimizers=optimizers, state=state, value=strategy.prune_opa * 2.0)
        reset = True
        assert_count_legal(_row_count(params), max_gaussians)
    return {
        'cloned': int(cloned),
        'split': int(split),
        'pruned': int(pruned),
        'refined': refined,
        'reset': reset,
        'plannedDupli': int(grow_meta['plannedDupli']),
        'plannedSplit': int(grow_meta['plannedSplit']),
        'admittedDupli': int(grow_meta.get('admittedDupli', cloned)),
        'admittedSplit': int(grow_meta.get('admittedSplit', split)),
        'remainingBefore': int(grow_meta['remainingBefore']),
        'budgeted': bool(grow_meta['budgeted']),
        'runawayPlanned': bool(grow_meta['runawayPlanned']),
        'runawayCode': grow_meta.get('runawayCode'),
        'planned': int(grow_meta.get('planned', grow_meta['plannedDupli'] + grow_meta['plannedSplit'])),
        'growSkipped': bool(grow_meta.get('skipped')),
    }


def density_rows_for_step(step, count, event, grew, just_froze, grow_frozen):
    rows = []
    extra = {
        'plannedDupli': int(event.get('plannedDupli', 0)),
        'plannedSplit': int(event.get('plannedSplit', 0)),
        'admittedDupli': int(event.get('admittedDupli', event.get('cloned', 0))),
        'admittedSplit': int(event.get('admittedSplit', event.get('split', 0))),
        'remainingBefore': int(event.get('remainingBefore', 0)),
        'budgeted': bool(event.get('budgeted', False)),
        'runawayPlanned': bool(event.get('runawayPlanned', False)),
    }
    if extra['runawayPlanned']:
        extra['runawayCode'] = event.get('runawayCode') or RUNAWAY_CODE
    if just_froze:
        row = {
            'iteration': step, 'count': count, 'cloned': 0, 'split': 0, 'pruned': 0,
            'growFrozen': True, 'reason': 'grow-frozen-v3',
        }
        row.update(extra)
        rows.append(row)
    if event['refined']:
        if event.get('budgeted'):
            reason = 'refine-budgeted-v3'
        elif grew and not event.get('growSkipped'):
            reason = 'refine-v3'
        else:
            reason = 'prune-only-v3'
        row = {
            'iteration': step, 'count': count, 'cloned': event['cloned'], 'split': event['split'],
            'pruned': event['pruned'], 'growFrozen': bool(grow_frozen), 'reason': reason,
        }
        row.update(extra)
        rows.append(row)
    if event['reset']:
        row = {
            'iteration': step, 'count': count, 'cloned': 0, 'split': 0, 'pruned': 0,
            'growFrozen': bool(grow_frozen), 'reason': 'opacity-reset-v3',
        }
        row.update(extra)
        rows.append(row)
    return rows


def wrapper_source_forbids_truncation(source=None):
    if source is None:
        import inspect
        payload = (
            inspect.getsource(grow_gs_prospective_budget_v3)
            + inspect.getsource(default_strategy_prospective_budget_v3_step_post_backward)
        )
    else:
        payload = source
    found = []
    for pattern in FORBIDDEN_TRUNCATION_PATTERNS:
        if pattern in payload:
            found.append(pattern)
    if 'budget_grow_masks' not in payload:
        found.append('budget_grow_masks-missing')
    return tuple(found)
