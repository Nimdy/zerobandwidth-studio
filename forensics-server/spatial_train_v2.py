"""Isolated f5-bounded-3dgs/v2 training helpers. GPU child owns dispatch.

Do not import the isolated R&D reconstruction package. Do not change v1 raster/train bodies.
"""
import math
import re
import numpy as np

SH_C0 = 0.28209479177387814
KNN_K = 4
GROW_STOP_STEP = 4000
LOSS_LAMBDA = 0.2
MEANS_LR_BASE = 1.6e-4
ADAM_BETAS = (0.9, 0.999)
ADAM_EPS = 1e-15
PARAMETER_KEYS = ('means', 'scales', 'quats', 'opacities', 'sh0', 'shN')
F4_SCOPE = 'fixed-F4-camera-conditional-appearance-holdout'
GENERATOR_SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
SHA = re.compile(r'^[0-9a-f]{64}$')
DENSITY_REASONS = ('refine-v2', 'opacity-reset-v2', 'grow-frozen-v2', 'prune-only-v2')
DEPTH_POLICY = (
    'TRAIN optical-axis least-squares focus; positive depth in [.1,100] times train baseline accepted, '
    'otherwise 2x baseline; sampled uniformly .5..1.5x depth; knn-k=4 mean-distance log-scales'
)
RESOURCE_ENVELOPE = {
    'deviceMemoryBudgetBytes': 8589934592,
    'ramBytes': 17179869184,
    'timeoutSeconds': 1800,
    'maxFileBytes': 32 * 1024 ** 2,
    'cpuEvaluateTimeoutSeconds': 120,
}
DEFAULT_STRATEGY_V2_KWARGS = {
    'prune_opa': 0.005,
    'grow_grad2d': 0.0002,
    'grow_scale3d': 0.01,
    'grow_scale2d': 0.05,
    'prune_scale3d': 0.1,
    'prune_scale2d': 0.15,
    'refine_start_iter': 500,
    'reset_every': 3000,
    'refine_every': 100,
    'pause_refine_after_reset': 0,
    'absgrad': False,
    'verbose': False,
}
FAMILY_LR_CONSTANT = {
    'scales': 5e-3,
    'quats': 1e-3,
    'opacities': 5e-2,
    'sh0': 2.5e-3,
    'shN': 2.5e-3,
}


def knn_mean_dist(points, k=KNN_K, chunk=2048):
    points = np.asarray(points, np.float64)
    if points.ndim != 2 or points.shape[1] != 3 or not np.isfinite(points).all():
        raise ValueError('knn requires finite Nx3 points')
    n = len(points)
    out = np.empty(n, np.float64)
    if n == 0:
        return out
    if n == 1:
        out[0] = 1e-8
        return out
    k_use = min(k + 1, n)
    for start in range(0, n, chunk):
        end = min(start + chunk, n)
        delta = points[start:end, None, :] - points[None, :, :]
        dist = np.linalg.norm(delta, axis=2)
        part = np.partition(dist, k_use - 1, axis=1)[:, :k_use]
        part.sort(axis=1)
        out[start:end] = np.maximum(part[:, 1:].mean(axis=1), 1e-8)
    if not np.isfinite(out).all():
        raise ValueError('knn mean distance is non-finite')
    return out


def rgb_to_sh(rgb):
    rgb = np.asarray(rgb, np.float64)
    return (rgb - 0.5) / SH_C0


def sh0_to_rgb(sh0):
    sh0 = np.asarray(sh0, np.float64)
    return np.clip(sh0[:, 0, :] * SH_C0 + 0.5, 0, 1)


def random_unit_quats(rng, n):
    q = rng.standard_normal((n, 4))
    nrm = np.linalg.norm(q, axis=1, keepdims=True)
    if np.any(nrm <= 0) or not np.isfinite(nrm).all():
        raise ValueError('Invalid quaternion')
    q = q / nrm
    if not np.isfinite(q).all():
        raise ValueError('Invalid quaternion')
    return q.astype(np.float32)


def family_learning_rates(scene_scale):
    scale = float(scene_scale)
    if not math.isfinite(scale) or scale < 1e-3:
        raise ValueError('v2 scene scale is not usable')
    rates = {'means': MEANS_LR_BASE * scale}
    rates.update(FAMILY_LR_CONSTANT)
    return rates


def means_lr_at(step, iterations, lr0):
    if type(step) is not int or type(iterations) is not int or step < 1 or iterations < 1 or step > iterations:
        raise ValueError('v2 means LR step is outside 1..T')
    lr0 = float(lr0)
    if not math.isfinite(lr0) or lr0 <= 0:
        raise ValueError('v2 means LR initial value is not usable')
    return lr0 * (0.01 ** (step / iterations))


def c2_threshold(max_gaussians):
    return max_gaussians * 90 // 100


def c3_threshold(max_gaussians):
    return max_gaussians * 25 // 100


def scheduled_grow_freeze(step, grow_live, grow_frozen_at):
    if grow_live and step >= GROW_STOP_STEP:
        return False, GROW_STOP_STEP if grow_frozen_at is None else grow_frozen_at, True
    return grow_live, grow_frozen_at, False


def apply_count_caps(n, max_gaussians, grown, grow_live, step, grow_frozen_at):
    if n > max_gaussians:
        raise ValueError('gaussian-cap-exceeded')
    froze = False
    if grow_live and n >= c2_threshold(max_gaussians):
        grow_live = False
        if grow_frozen_at is None:
            grow_frozen_at = step
        froze = True
    if grown > c3_threshold(max_gaussians):
        raise ValueError('gaussian-runaway-growth')
    if n < 16:
        raise ValueError('gaussian-count-degenerate')
    return grow_live, grow_frozen_at, froze


def require_sh_degree(sh_degree):
    if sh_degree is None or type(sh_degree) is not int or sh_degree != 0:
        raise ValueError('v2 raster requires sh_degree=0')


def require_background(actual, expected):
    if list(actual) != list(expected):
        raise ValueError('v2 background differs from the frozen train raster contract')


def require_v2_policy(policy):
    if not isinstance(policy, dict) or policy.get('version') != 'gaussian-train-policy/v2':
        raise ValueError('v2 train requires gaussian-train-policy/v2')
    if 'learningRate' in policy:
        raise ValueError('v2 train cannot carry a shared v1 learningRate')
    if policy.get('shDegree') != 0 or type(policy.get('shDegree')) is not int:
        raise ValueError('v2 training is SH0 only')
    if policy.get('densification') != 'default-strategy-bounded-v2':
        raise ValueError('Unknown topology policy')
    if policy.get('initialization') != 'train-ray-knn-v2':
        raise ValueError('Unknown initialization')
    if policy.get('loss') != 'masked-l1-ssim-v2':
        raise ValueError('Unknown loss')
    if policy.get('optimizer') != 'adam-per-family-v2':
        raise ValueError('Unknown optimizer')
    background = policy.get('background')
    if not isinstance(background, (list, tuple)) or len(background) != 3:
        raise ValueError('v2 train background requires RGB')
    for value in background:
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or value > 1:
            raise ValueError('v2 train background requires RGB')
    if type(policy.get('iterations')) is not int or not 1 <= policy['iterations'] <= 8000:
        raise ValueError('Training checkpoint/iteration bound exceeded')
    if type(policy.get('initialGaussians')) is not int or not 16 <= policy['initialGaussians'] <= 65536:
        raise ValueError('Unsupported bounded v2 reference recipe')
    if type(policy.get('maxGaussians')) is not int or not 16 <= policy['maxGaussians'] <= 131072:
        raise ValueError('Unsupported bounded v2 reference recipe')
    if policy['initialGaussians'] > policy['maxGaussians']:
        raise ValueError('Initial Gaussian count exceeds maximum')
    if type(policy.get('checkpointEvery')) is not int or not 1 <= policy['checkpointEvery'] <= policy['iterations']:
        raise ValueError('Training checkpoint/iteration bound exceeded')
    if math.ceil(policy['iterations'] / policy['checkpointEvery']) > 4:
        raise ValueError('Training checkpoint/iteration bound exceeded')


def require_v2_scope(training, params):
    scope = training.get('scope')
    has_admission = 'qualificationAdmissionSha256' in params
    if scope == GENERATOR_SCOPE:
        if not has_admission:
            raise ValueError('v2 generator training requires qualificationAdmissionSha256')
        digest = params['qualificationAdmissionSha256']
        if not isinstance(digest, str) or not SHA.fullmatch(digest):
            raise ValueError('v2 generator qualificationAdmissionSha256 must be 64 hex')
    elif scope == F4_SCOPE:
        if has_admission:
            raise ValueError('v2 F4 training cannot carry a qualification admission digest')
    else:
        raise ValueError('v2 training scope is not admitted')


def require_v2_parameter_shapes(arrays, n):
    if type(n) is not int or not 16 <= n <= 131072:
        raise ValueError('v2 Gaussian count is outside 16..131072')
    expected = {
        'means': (n, 3),
        'scales': (n, 3),
        'quats': (n, 4),
        'opacities': (n,),
        'sh0': (n, 1, 3),
        'shN': (n, 0, 3),
    }
    if set(arrays) != set(expected):
        raise ValueError('bad parameter shape')
    for key, shape in expected.items():
        got = tuple(getattr(arrays[key], 'shape', np.shape(arrays[key])))
        if got != shape:
            raise ValueError('bad parameter shape')


def require_finite_arrays(arrays):
    for value in arrays.values():
        data = np.asarray(value)
        if data.size and not np.isfinite(data).all():
            raise ValueError('Non-finite Gaussian state; no artifact adoption')


def require_optimizer_alignment(params, optimizers, n):
    if set(params) != set(optimizers) or set(params) != set(PARAMETER_KEYS):
        raise ValueError('optimizer shape mismatch')
    for name, parameter in params.items():
        shape = tuple(parameter.shape)
        if shape[0] != n:
            raise ValueError('optimizer shape mismatch')
        optimizer = optimizers[name]
        groups = optimizer.param_groups
        if len(groups) != 1 or groups[0]['params'][0] is not parameter:
            raise ValueError('optimizer shape mismatch')


def checkpoint_steps(iterations, checkpoint_every):
    steps = list(range(checkpoint_every, iterations + 1, checkpoint_every))
    if not steps or steps[-1] != iterations:
        steps.append(iterations)
    if not 1 <= len(steps) <= 4:
        raise ValueError('Training checkpoint/iteration bound exceeded')
    return steps


def train_output_names(iterations, checkpoint_every):
    names = ['initial.npz', 'training-history.json', 'state.json']
    for step in checkpoint_steps(iterations, checkpoint_every):
        names.extend([
            f'state-{step:06d}.json', f'gaussians-{step:06d}.npz', f'preview-{step:06d}.json',
            f'optimizer-{step:06d}.npz', f'rng-{step:06d}.npz', f'checkpoint-{step:06d}.json',
        ])
    if len(names) != 27:
        raise ValueError('v2 GPU train output-name count must remain 27')
    return names


def masked_l1_ssim_numpy(pred, target, included, ssim_mean):
    pred = np.clip(np.asarray(pred, np.float64), 0, 1)
    target = np.asarray(target, np.float64)
    included = np.asarray(included, bool)
    if not included.any():
        raise ValueError('UNKNOWN: training view has no unmasked pixels')
    l1 = float(np.abs(pred - target)[included].mean())
    ssim_mean = float(ssim_mean)
    if not math.isfinite(l1) or not math.isfinite(ssim_mean):
        raise ValueError('Non-finite training loss; no convergence claim')
    return (1.0 - LOSS_LAMBDA) * l1 + LOSS_LAMBDA * (1.0 - ssim_mean)


def ssim_map_torch(torch, F, pred, target, window_size=11, sigma=1.5):
    if pred.ndim == 3:
        pred_n = pred.permute(2, 0, 1).unsqueeze(0)
        target_n = target.permute(2, 0, 1).unsqueeze(0)
    else:
        pred_n, target_n = pred, target
    channel = pred_n.shape[1]
    coords = torch.arange(window_size, device=pred.device, dtype=pred.dtype) - window_size // 2
    gaussian = torch.exp(-(coords ** 2) / (2 * sigma ** 2))
    gaussian = gaussian / gaussian.sum()
    kernel = (gaussian[:, None] * gaussian[None, :]).expand(channel, 1, window_size, window_size).contiguous()
    padding = window_size // 2
    mu1 = F.conv2d(pred_n, kernel, padding=padding, groups=channel)
    mu2 = F.conv2d(target_n, kernel, padding=padding, groups=channel)
    mu1_sq, mu2_sq, mu12 = mu1 * mu1, mu2 * mu2, mu1 * mu2
    sigma1_sq = F.conv2d(pred_n * pred_n, kernel, padding=padding, groups=channel) - mu1_sq
    sigma2_sq = F.conv2d(target_n * target_n, kernel, padding=padding, groups=channel) - mu2_sq
    sigma12 = F.conv2d(pred_n * target_n, kernel, padding=padding, groups=channel) - mu12
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    ssim = ((2 * mu12 + c1) * (2 * sigma12 + c2)) / ((mu1_sq + mu2_sq + c1) * (sigma1_sq + sigma2_sq + c2))
    return ssim.mean(1)


def photometric_loss_torch(torch, F, pred, target, included):
    if pred.ndim == 4:
        pred = pred[0]
    if not bool(included.any()):
        raise ValueError('UNKNOWN: training view has no unmasked pixels')
    pred = pred.clamp(0, 1)
    l1 = (pred - target).abs()[included].mean()
    pred_star = torch.where(included[..., None], pred, target)
    ssim = ssim_map_torch(torch, F, pred_star, target).mean()
    loss = (1.0 - LOSS_LAMBDA) * l1 + LOSS_LAMBDA * (1.0 - ssim)
    if not bool(torch.isfinite(loss) and torch.isfinite(ssim)):
        raise ValueError('Non-finite training loss; no convergence claim')
    return loss


def default_strategy_bounded_v2_step_post_backward(strategy, params, optimizers, state, step, info, packed, grow_live, reset_opa):
    if getattr(strategy, 'refine_stop_iter', 15000) < 15000:
        raise ValueError('v2 DefaultStrategy refine_stop_iter must remain the stock 15000')
    strategy._update_state(params, state, info, packed=packed)
    cloned = split = pruned = 0
    refined = False
    reset = False
    refine = (
        step > strategy.refine_start_iter
        and step % strategy.refine_every == 0
        and step % strategy.reset_every >= strategy.pause_refine_after_reset
    )
    if refine:
        refined = True
        if grow_live:
            cloned, split = strategy._grow_gs(params, optimizers, state, step)
        pruned = strategy._prune_gs(params, optimizers, state, step)
        state['grad2d'].zero_()
        state['count'].zero_()
    if step % strategy.reset_every == 0 and step > 0:
        reset_opa(params=params, optimizers=optimizers, state=state, value=strategy.prune_opa * 2.0)
        reset = True
    return {
        'cloned': int(cloned),
        'split': int(split),
        'pruned': int(pruned),
        'refined': refined,
        'reset': reset,
    }


def density_rows_for_step(step, count, event, grew, just_froze, grow_frozen):
    rows = []
    if just_froze:
        rows.append({'iteration': step, 'count': count, 'cloned': 0, 'split': 0, 'pruned': 0, 'growFrozen': True, 'reason': 'grow-frozen-v2'})
    if event['refined']:
        rows.append({
            'iteration': step, 'count': count, 'cloned': event['cloned'], 'split': event['split'],
            'pruned': event['pruned'], 'growFrozen': bool(grow_frozen),
            'reason': 'refine-v2' if grew else 'prune-only-v2',
        })
    if event['reset']:
        rows.append({'iteration': step, 'count': count, 'cloned': 0, 'split': 0, 'pruned': 0, 'growFrozen': bool(grow_frozen), 'reason': 'opacity-reset-v2'})
    return rows
