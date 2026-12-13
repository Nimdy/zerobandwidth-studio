"""gaussian-reconstruction/v1 inside the existing candidate final image. Never invoked directly.

The canonical Runner grants exactly the sealed inputs, these verified sources and the four precreated
outputs; the candidate sandbox is active before this module imports Torch. Training reads only the
training photographs. Held-back photographs are opened only after the final optimizer step, to render
and score them at their ESTIMATED (localized) poses. Nothing is retried and nothing resumes.
Typed terminations (time-cap, non-finite, device-memory-cap, gaussian-count-bound) still write every
output they can, then fail the attempt so its receipt is a failed one with partial evidence.
"""
import hashlib
import json
import os
import pathlib
import resource
import sys
import time
import types


def load_verified(name, record):
    fd = os.open(record['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        raw = b''
        while True:
            block = os.read(fd, 65536)
            if not block:
                break
            raw += block
            if len(raw) > 1024 * 1024:
                raise ValueError('Reconstruction source exceeds bound')
    finally:
        os.close(fd)
    if len(raw) != record['byteLength'] or hashlib.sha256(raw).hexdigest() != record['sha256']:
        raise ValueError('Reconstruction source identity differs')
    module = types.ModuleType(name); module.__file__ = record['path']; module.__package__ = name.rpartition('.')[0]
    sys.modules[name] = module
    exec(compile(raw, record['path'], 'exec'), module.__dict__)
    return module


def read_record(record, maximum):
    fd = os.open(record['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        chunks = []; size = 0
        while True:
            block = os.read(fd, 1 << 20)
            if not block:
                break
            size += len(block)
            if size > maximum:
                raise ValueError('Reconstruction input exceeds bound')
            chunks.append(block)
    finally:
        os.close(fd)
    raw = b''.join(chunks)
    if len(raw) != record['byteLength'] or hashlib.sha256(raw).hexdigest() != record['sha256']:
        raise ValueError('Reconstruction input identity differs')
    return raw


def setup(runtime):
    """Pinned runtime identity and the allocator request. Observed by the candidate's SceneObservation."""
    import torch
    budget = runtime['spec']['gpuProfile']['deviceMemoryBudgetBytes']
    if budget != 8 * 1024 ** 3:
        raise ValueError('Unknown reconstruction GPU budget')
    if torch.__version__ != '2.11.0+cu130' or torch.version.cuda != '13.0':
        raise ValueError('Reconstruction requires the pinned candidate runtime')
    if torch.cuda.get_device_name(0) != 'NVIDIA GB10' or list(torch.cuda.get_device_capability(0)) != [12, 1]:
        raise ValueError('Reconstruction is admitted only on DGX GB10')
    total = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1., budget / total), 0)
    import torch.utils.cpp_extension as cpp
    def no_jit(*args, **kwargs): raise RuntimeError('Runtime extension compilation is forbidden')
    cpp.load = no_jit; cpp.load_inline = no_jit
    import gsplat
    import gsplat.csrc as extension
    pinned = runtime['capsule']['prebuiltExtension']
    raw = pathlib.Path(extension.__file__).read_bytes()
    if gsplat.__version__ != '1.6.0' or len(raw) != pinned['byteLength'] or hashlib.sha256(raw).hexdigest() != pinned['sha256']:
        raise ValueError('Reconstruction GSplat prebuilt identity differs')
    torch.cuda.reset_peak_memory_stats()
    reference = {'name': 'gsplat', 'version': gsplat.__version__, 'sourceCommit': '512d366b67073d77ca099ede742683c165dfc23b',
                 'implementationSha256': pinned['sha256'], 'torchVersion': torch.__version__, 'torchCudaVersion': torch.version.cuda,
                 'gpuName': torch.cuda.get_device_name(0), 'gpuCapability': list(torch.cuda.get_device_capability(0)),
                 'deviceTotalBytes': int(total), 'pythonVersion': sys.version.split()[0]}
    return torch, gsplat, reference


def write_json(path, value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    if len(raw) > 4 * 1024 * 1024:
        raise ValueError('Reconstruction report exceeds bound')
    fd = os.open(path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        offset = 0
        while offset < len(raw):
            offset += os.write(fd, raw[offset:])
        os.fsync(fd)
    finally:
        os.close(fd)
    return {'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def audit_output(path, basename, maximum):
    """Bounded finite reader for the four fixed outputs (called by the candidate after main returns)."""
    import numpy as np
    if basename.endswith('.json'):
        raw = pathlib.Path(path).read_bytes()
        if len(raw) > min(maximum, 4 * 1024 * 1024):
            raise ValueError('JSON output exceeds bound')
        json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('non-finite JSON')))
    elif basename == 'gaussians.ply':
        inc = sys.modules['_forensic_reconstruction_reference.incremental']
        count, rows = inc.read_ply(path, maximum)
        for start in range(0, count, 262144):
            if not np.isfinite(rows[start:start + 262144]).all():
                raise ValueError('Gaussian export is not finite')
    elif basename == 'heldout-renders.npz':
        with np.load(path, allow_pickle=False, max_header_size=4096) as arrays:
            for key in arrays.files:
                a = arrays[key]
                if a.dtype.kind not in 'fu' or a.ndim > 3 or not np.isfinite(a).all():
                    raise ValueError('Held-back render array invalid')
    else:
        raise ValueError('Unexpected reconstruction output')


def real_only_strategy(base):
    """gsplat's DefaultStrategy whose densification statistics take photographs only (syntheticViews densify 'real-only').

    Used only under a synthetic configuration; every other configuration trains with DefaultStrategy itself. gsplat 1.6.0
    accumulates grad2d, count and radii (the statistics grow, split and prune read) in _update_state, which
    step_post_backward calls before it refines. With accumulate False (a synthetic step) nothing is added; refinement and
    the opacity reset still run on their schedule from what photographs accumulated. The accumulators are still created,
    as zeros, exactly as gsplat creates them on its first update, so a refinement that follows only synthetic steps has
    zero statistics instead of none.
    """
    class RealOnlyStrategy(base):
        accumulate = True

        def _update_state(self, params, state, info, packed=False):
            if self.accumulate:
                return super()._update_state(params, state, info, packed=packed)
            n = len(list(params.values())[0])
            for key in ('grad2d', 'count') + (('radii',) if self.refine_scale2d_stop_iter > 0 else ()):
                if state.get(key) is None:
                    state[key] = params['means'].new_zeros(n)
            return None
    return RealOnlyStrategy


def strategy_class(base, bundle):
    """The densification strategy a run trains with: gsplat's own, unmodified, unless a synthetic bundle is bound."""
    return base if bundle is None else real_only_strategy(base)


def strategy_step(strategy, plan, bundled):
    """The step the densification strategy is called with on this training step (policy.step_plan's clock), or None when
    it is not called at all: no strategy (frozen), or an extra step of a paired schedule. With a bundle bound, whether the
    view adds to the statistics is set first. Without a paired schedule the clock is the step and every step calls it."""
    if strategy is None or not plan['strategy']:
        return None
    if bundled:
        strategy.accumulate = plan['accumulate']
    return plan['clock']


def main(runtime, emit):
    started = time.monotonic()
    w = runtime['workload']; sources = w['reconstruction']['sources']
    load_verified('protocol', sources['protocol.py'])
    policy = load_verified('reconstruction_policy', sources['reconstruction_policy.py'])
    request = json.loads(read_record(w['request'], 4 * 1024 * 1024))
    params = policy.parameters(request['parameters'], path=sources['reconstruction-configs.json']['path'])
    config, criteria = policy.frozen(params, path=sources['reconstruction-configs.json']['path'])
    policy.require(request['config'] == config and request['criteria'] == criteria and w['action'] == policy.ACTION
                   and w['schema'] == policy.WORKLOAD_SCHEMA and request['gpuBudgetBytes'] == 8 * 1024 ** 3,
                   'Reconstruction request differs from the frozen registry')
    records = {r['sha256']: r for r in w['inputs']}
    roles = w['reconstruction']['roles']
    by_role = {}
    for sha in sorted(roles):
        by_role.setdefault(roles[sha], []).append(sha)
    learned = params['recipeId'] == policy.RECIPE_GAUSSIAN_DA3INIT
    policy.require(learned == (policy.ROLE_LEARNED in by_role) and learned != (policy.ROLE_GEOMETRY in by_role), 'The recipe and the frozen model differ in kind')
    (localization_sha,) = by_role[policy.ROLE_LOCALIZATION]
    localization = json.loads(read_record(records[localization_sha], 16 * 1024 ** 2))
    if learned:
        # Every sealed input of the DA3 run is re-checked here, against the same rule the service applied.
        (geometry_sha,), (manifest_sha,), (arrays_sha,) = by_role[policy.ROLE_LEARNED], by_role[policy.ROLE_LEARNED_MANIFEST], by_role[policy.ROLE_LEARNED_ARRAYS]
        geometry = json.loads(read_record(records[geometry_sha], 64 * 1024 ** 2))
        manifest = json.loads(read_record(records[manifest_sha], 4 * 1024 * 1024))
        policy.validate_localization(localization, geometry_sha, policy.LOCALIZE_METHOD_DA3)
        policy.require(localization['model'].get('manifestSha256') == manifest_sha and localization['model'].get('arraysSha256') == arrays_sha,
                       'Localization was not made against these learned artifacts')
        files = policy.learned_manifest(geometry, manifest, manifest_sha)
        train = policy.learned_training_frames(geometry)
        seen = set(geometry['inputFrames'])
    else:
        (geometry_sha,) = by_role[policy.ROLE_GEOMETRY]
        geometry = json.loads(read_record(records[geometry_sha], 64 * 1024 ** 2))
        policy.validate_localization(localization, geometry_sha)
        train = policy.training_frames(geometry)
        seen = policy.mapper_frames(geometry)
    held = [f for f in localization['frames'] if f['status'] == 'registered']
    failed = [f for f in localization['frames'] if f['status'] == 'failed']
    if {f['displaySha256'] for f in localization['frames']} & seen:
        raise policy.Refusal('heldout-in-training', 'A held-back photograph was an input to the frozen model')
    policy.require(set(by_role.get(policy.ROLE_TRAIN, [])) == {f['displaySha256'] for f, _ in train}
                   and set(by_role.get(policy.ROLE_HELDOUT, [])) == {f['displaySha256'] for f in held}, 'Granted photographs differ from the closure')
    bundle = None
    if policy.synthetic_block(config) is not None:
        # Research only: the request's bound bundle, re-validated against this very run.
        bundle_sha = params[policy.SYNTHETIC_PARAMETER]
        policy.require(learned and by_role.get(policy.ROLE_SYNTHETIC_MANIFEST) == [bundle_sha], 'The synthetic bundle granted is not the one the request names',
                       'synthetic-bundle-unbound')
        facts = policy.synthetic_closure_facts(geometry_sha, manifest_sha, arrays_sha, localization_sha, train, localization, by_role.get(policy.ROLE_HELDOUT, []))
        bundle = policy.validate_synthetic_bundle(read_record(records[bundle_sha], policy.SYNTHETIC_MANIFEST_LIMIT), bundle_sha, config, facts)
        policy.require(sorted(by_role.get(policy.ROLE_SYNTHETIC_FRAME, [])) == sorted(f['displaySha256'] for f, _ in bundle['frames'])
                       and sorted(by_role.get(policy.ROLE_SYNTHETIC_MASK, [])) == sorted({f['mask']['sha256'] for f, _ in bundle['frames'] if f['mask'] is not None}),
                       'Granted synthetic frames or masks differ from the bundle', 'synthetic-bundle-unbound')
    else:
        policy.require(not {policy.ROLE_SYNTHETIC_MANIFEST, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_MASK} & set(by_role),
                       'This configuration trains on photographs only; a synthetic bundle is refused', 'synthetic-refused')
    paths = {sha: rec['path'] for sha, rec in records.items()}
    # The run's seed: the configuration's fixed one, or the one the request names from the configuration's declared set.
    seed = policy.run_seed(config, params)
    schedule = policy.step_schedule(config)

    import numpy as np
    torch, gsplat, reference = setup(runtime)
    torch.set_num_threads(2); torch.set_num_interop_threads(1)
    package = types.ModuleType('_forensic_reconstruction_reference'); package.__path__ = []
    sys.modules[package.__name__] = package
    m = {}
    for name in ('cameras', 'config', 'datasets', 'gaussian_model', 'loss', 'incremental'):
        m[name] = load_verified(package.__name__ + '.' + name, sources['reference_reconstruction/' + name + '.py'])
    inc, gm = m['incremental'], m['gaussian_model']
    real = policy.real; lr = config['learningRates']; d = config['densify']; r = config['rasterizer']
    background = tuple(float(v) for v in config['background'])
    cfg = m['config'].ReferenceConfig(name=config['id'], seed=seed, max_steps=config['steps'], sh_degree=config['shDegree'],
            sh_degree_interval=config['shDegreeInterval'], means_lr=real(lr['means']), means_lr_final_ratio=real(lr['meansFinalRatio']),
            scales_lr=real(lr['scales']), opacities_lr=real(lr['opacities']), quats_lr=real(lr['quats']), sh0_lr=real(lr['sh0']),
            shN_lr=real(lr['shN']), ssim_lambda=real(config['ssimLambda']), near_plane=real(r['nearPlane']), far_plane=real(r['farPlane']),
            eps2d=real(r['eps2d']), packed=r['packed'], rasterize_mode=r['mode'], background=background, densify=True,
            prune_opa=real(d['pruneOpacity']), grow_grad2d=real(d['growGrad2d']), grow_scale3d=real(d['growScale3d']),
            grow_scale2d=real(d['growScale2d']), prune_scale3d=real(d['pruneScale3d']), prune_scale2d=real(d['pruneScale2d']),
            refine_start_iter=d['start'], refine_stop_iter=d['stop'], reset_every=d['resetEvery'], refine_every=d['every'],
            max_gaussians=d['freezeAtGaussians'])

    # --- training scene: training photographs only ---
    cameras = inc.training_cameras(train, paths, background)
    for cam in cameras:
        policy.require((cam.width, cam.height) == (config['resolution']['width'], config['resolution']['height']), 'Training photograph is not native resolution')
    rgb = {f['id']: inc.load_rgb(paths[f['displaySha256']]) for f, _ in train}
    for (f, _), cam in zip(train, cameras):
        policy.require(rgb[f['id']].shape == (cam.height, cam.width, 3), 'Training photograph size differs from its camera')
    # Synthetic views (synthetic configuration only): designed cameras, never estimated; never initialization, scene scale,
    # densification statistics, evaluation or held-back frames.
    synthetic_cameras = inc.training_cameras(bundle['frames'], paths, background) if bundle is not None else []
    synthetic_rgb = [inc.load_rgb(paths[f['displaySha256']]) for f, _ in bundle['frames']] if bundle is not None else []
    for image, cam in zip(synthetic_rgb, synthetic_cameras):
        policy.require(image.shape == (cam.height, cam.width, 3), 'Synthetic frame size differs from its camera', 'synthetic-bundle-invalid')
    # Optional per-frame masks: 8-bit L, 255 = valid, the frame's size; read as [H, W, 1] in [0, 1]. No mask = all valid.
    synthetic_masks = []
    for (f, _), cam in zip(bundle['frames'] if bundle is not None else [], synthetic_cameras):
        synthetic_masks.append(None if f['mask'] is None else inc.load_mask(paths[f['mask']['sha256']], cam.width, cam.height))
    if learned:
        points, colours, per_view = inc.learned_points(records[arrays_sha]['path'], files, train, rgb, config['init'])
        policy.require(per_view == [policy.dense_grid(f['width'], f['height'], config['init']['stride'], config['init']['offset']) for f, _ in train],
                       'Learned initialization differs from the frozen dense rule')
        uncoloured = 0
        init_record = {'kind': 'learned-dense', 'points': int(points.shape[0]), 'perView': per_view, 'stride': config['init']['stride'],
                       'offset': config['init']['offset'], 'uncolouredPoints': 0,
                       'source': {'documentSha256': geometry_sha, 'manifestSha256': manifest_sha, 'arraysSha256': arrays_sha},
                       'cameras': 'DA3-BASE estimates; principal point +0.5 px to gsplat pixel centres'}
    else:
        points, colours, uncoloured = inc.sparse_points(geometry, train, {'cameras': cameras, 'rgb': rgb})
        init_record = {'kind': 'sparse-points', 'points': int(points.shape[0]), 'uncolouredPoints': uncoloured}
    scale = inc.scene_scale(cameras)
    device = torch.device('cuda:0')
    torch.manual_seed(seed); torch.cuda.manual_seed_all(seed)
    gen = torch.Generator(device='cpu'); gen.manual_seed(seed)
    means = torch.tensor(points, device=device)
    dist = gm.knn_mean_dist(means, k=config['init']['knn'])
    n = means.shape[0]
    splats = torch.nn.ParameterDict({
        'means': torch.nn.Parameter(means),
        'scales': torch.nn.Parameter(torch.log(dist * real(config['init']['scale'])).unsqueeze(-1).repeat(1, 3)),
        'quats': torch.nn.Parameter(torch.nn.functional.normalize(torch.randn(n, 4, generator=gen), dim=-1).to(device)),
        'opacities': torch.nn.Parameter(torch.logit(torch.full((n,), real(config['init']['opacity']), device=device))),
        'sh0': torch.nn.Parameter(gm.rgb_to_sh(torch.tensor(colours, device=device)).unsqueeze(1)),
        'shN': torch.nn.Parameter(torch.zeros(n, (config['shDegree'] + 1) ** 2 - 1, 3, device=device)),
    })
    optimizers = gm.make_optimizers(splats, cfg, scale)
    from gsplat.strategy import DefaultStrategy
    strategy = strategy_class(DefaultStrategy, bundle)(prune_opa=cfg.prune_opa, grow_grad2d=cfg.grow_grad2d, grow_scale3d=cfg.grow_scale3d, grow_scale2d=cfg.grow_scale2d,
                               prune_scale3d=cfg.prune_scale3d, prune_scale2d=cfg.prune_scale2d, refine_start_iter=cfg.refine_start_iter,
                               refine_stop_iter=cfg.refine_stop_iter, reset_every=cfg.reset_every, refine_every=cfg.refine_every, verbose=False)
    strategy.check_sanity(splats, optimizers)
    state = strategy.initialize_state(scene_scale=scale)
    images = [torch.tensor(rgb[f['id']], device=device) for f, _ in train]
    synthetic_images = [torch.tensor(image, device=device) for image in synthetic_rgb]
    synthetic_mask_tensors = [None if mask is None else torch.tensor(mask, device=device) for mask in synthetic_masks]
    synthetic_steps = 0; extra_steps = 0
    rng = np.random.default_rng(seed)
    # A second generator draws the synthetic views (or a paired schedule's extra views), so the real-view draws are the same
    # sequence whatever the bundle or the schedule. For a fixed-seed synthetic configuration its entropy is exactly
    # synthetic_draw_seed(config).
    extra_rng = np.random.default_rng(policy.extra_draw_seed(config, seed)) if bundle is not None or schedule is not None else None
    draw_real = lambda n: int(rng.integers(0, n))
    draw_extra = lambda n: int(extra_rng.integers(0, n))
    termination = 'completed'; step_done = 0; frozen_at = None; last_loss = None; error = None
    gpu_start = torch.cuda.Event(enable_timing=True); gpu_end = torch.cuda.Event(enable_timing=True)
    train_started = time.monotonic(); gpu_start.record()
    emit('progress', step=0, steps=config['steps'], phase='initialized', gaussians=n, loss=None,
         torchPeakAllocatedBytes=torch.cuda.max_memory_allocated(), torchPeakReservedBytes=torch.cuda.max_memory_reserved())
    try:
        for step in range(1, config['steps'] + 1):
            # Without stepSchedule the plan is the existing behaviour: next_view's draw (int(rng.integers(0, len(cameras)))
            # on every photograph-only step), clock == step, the strategy on every step, a synthetic view weighted and kept
            # out of the densification statistics. Under a paired schedule the clock counts primary steps (policy.step_plan).
            plan = policy.step_plan(config, step, len(cameras), len(synthetic_cameras), draw_real, draw_extra)
            clock, index = plan['clock'], plan['index']
            synthetic = plan['view'] == 'synthetic'
            gm.set_means_lr(optimizers, policy.means_lr(config, scale, clock))
            view, target = (synthetic_cameras[index], synthetic_images[index]) if synthetic else (cameras[index], images[index])
            sh_degree = min(clock // config['shDegreeInterval'], config['shDegree'])
            for opt in optimizers.values():
                opt.zero_grad(set_to_none=True)
            renders, alphas, info = gm.rasterize(gsplat, splats, view, sh_degree, cfg, device, render_mode='RGB')
            if synthetic and synthetic_mask_tensors[index] is not None:
                target = policy.masked_target(renders[0], target, synthetic_mask_tensors[index], lambda t: t.detach())
            loss, l1, ssim = m['loss'].photometric_loss(renders[0], target, cfg.ssim_lambda)
            if plan['extra']:
                loss = loss * plan['weight']
            finite = bool(torch.isfinite(loss))
            if not finite:
                termination = policy.step_guard(config, elapsed=time.monotonic() - started, loss_finite=False, gaussians=int(splats['means'].shape[0]))
                break
            strategy_at = strategy_step(strategy, plan, bundle is not None)
            if strategy_at is not None:
                strategy.step_pre_backward(splats, optimizers, state, strategy_at, info)
            loss.backward()
            for opt in optimizers.values():
                opt.step()
            if strategy_at is not None:
                strategy.step_post_backward(splats, optimizers, state, strategy_at, info, packed=cfg.packed)
            with torch.no_grad():
                splats['quats'].copy_(torch.nn.functional.normalize(splats['quats'], dim=-1))
            step_done = step; last_loss = float(loss.detach()); synthetic_steps += synthetic; extra_steps += plan['extra']
            count = int(splats['means'].shape[0])
            if strategy is not None and policy.freeze_due(config, count):
                strategy = None; frozen_at = step
            guard = policy.step_guard(config, elapsed=time.monotonic() - started, loss_finite=True, gaussians=count)
            if guard is not None:
                termination = guard
                break
            if policy.progress_due(config, step):
                emit('progress', step=step, steps=config['steps'], phase='training' if strategy is not None else 'densification-frozen',
                     gaussians=count, loss=last_loss, torchPeakAllocatedBytes=torch.cuda.max_memory_allocated(),
                     torchPeakReservedBytes=torch.cuda.max_memory_reserved())
    except torch.cuda.OutOfMemoryError as exc:
        termination = 'device-memory-cap'; error = str(exc)[:500]
    gpu_end.record(); torch.cuda.synchronize()
    train_seconds = time.monotonic() - train_started; gpu_seconds = gpu_start.elapsed_time(gpu_end) / 1000.0
    count = int(splats['means'].shape[0])
    destination = pathlib.Path(w['outputs'][0]['path']).parent

    # --- lossless export of the final state (no optimizer state; nothing resumes from it) ---
    ply = None
    if count <= d['hardMaxGaussians']:
        with torch.no_grad():
            arrays = {k: splats[k].detach().float().cpu().numpy() for k in ('means', 'sh0', 'shN', 'opacities', 'scales', 'quats')}
        try:
            rows = inc.ply_rows(arrays['means'], arrays['sh0'], arrays['shN'], arrays['opacities'], arrays['scales'], arrays['quats'])
            fd = os.open(destination / 'gaussians.ply', os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
            try:
                size = inc.write_ply(fd, rows)
            finally:
                os.close(fd)
            digest = hashlib.sha256()
            with open(destination / 'gaussians.ply', 'rb') as f:
                for block in iter(lambda: f.read(1 << 20), b''):
                    digest.update(block)
            ply = {'basename': 'gaussians.ply', 'sha256': digest.hexdigest(), 'byteLength': size, 'gaussians': count,
                   'layout': inc.PLY_LAYOUT, 'shDegree': config['shDegree'], 'step': step_done}
        except ValueError as exc:
            if termination == 'completed':
                termination = 'non-finite'
            error = (error or '') + ' export: ' + str(exc)[:300]
        del arrays

    # --- held-back photographs: opened only now, after the final optimizer step ---
    evaluation_views, train_views, npz = [], [], {}
    opened_after = None
    if termination == 'completed':
        emit('progress', step=step_done, steps=config['steps'], phase='evaluating', gaussians=count, loss=last_loss,
             torchPeakAllocatedBytes=torch.cuda.max_memory_allocated(), torchPeakReservedBytes=torch.cuda.max_memory_reserved())
        opened_after = step_done
        held_cameras = inc.heldout_cameras(held, paths, background)
        sh_eval = min(policy.schedule_clock(config, step_done) // config['shDegreeInterval'], config['shDegree'])
        def render(cam):
            with torch.no_grad():
                out, alpha, _ = gm.rasterize(gsplat, splats, cam, sh_eval, cfg, device, render_mode='RGB+ED')
            return out[0, ..., :3].clamp(0, 1), out[0, ..., 3], alpha[0, ..., 0]
        def score(pred, target):
            with torch.no_grad():
                ssim = float(m['loss'].ssim_map(pred, target).mean())
            return inc.psnr(pred.cpu().numpy(), target.cpu().numpy()), ssim
        for i, (frame, cam) in enumerate(zip(held, held_cameras)):
            target = torch.tensor(inc.load_rgb(paths[frame['displaySha256']]), device=device)
            pred, depth, alpha = render(cam)
            p, s = score(pred, target)
            evaluation_views.append({'displaySha256': frame['displaySha256'], 'index': i, 'psnrDb': p, 'ssim': s, 'pose': 'estimated (%s)' % localization['method']})
            npz['rgb_%02d' % i] = (pred.cpu().numpy() * 255).round().astype(np.uint8)
            npz['depth_%02d' % i] = depth.cpu().numpy().astype(np.float32)
            npz['alpha_%02d' % i] = alpha.cpu().numpy().astype(np.float32)
        for (frame, _), cam, image in zip(train, cameras, images):
            pred, _, _ = render(cam)
            p, s = score(pred, image)
            train_views.append({'frameId': frame['id'], 'displaySha256': frame['displaySha256'], 'psnrDb': p, 'ssim': s})
    if not npz:
        npz['none'] = np.zeros(1, dtype=np.float32)
    fd = os.open(destination / 'heldout-renders.npz', os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'wb') as out:
        np.savez(out, **npz); out.flush(); os.fsync(out.fileno())

    mean = lambda rows, key: (sum(r[key] for r in rows) / len(rows)) if rows else None
    labels = policy.labels(params['recipeId'], bundle['generator'] if bundle is not None else None)
    evaluation = {
        'schema': 'forensic-reconstruction-evaluation/v1', 'criteriaId': criteria['id'], 'criteriaSha256': params['criteriaSha256'],
        'labels': dict(labels), 'separation': criteria['separation'],
        'appearance': {
            'heldOut': {'label': labels['appearance'], 'views': evaluation_views,
                        'meanPsnrDb': mean(evaluation_views, 'psnrDb'), 'meanSsim': mean(evaluation_views, 'ssim')},
            'training': {'label': 'appearance at the %s poses of the training photographs (fit, not generalization)' % ('DA3-BASE' if learned else 'mapper'), 'views': train_views,
                         'meanPsnrDb': mean(train_views, 'psnrDb'), 'meanSsim': mean(train_views, 'ssim')}},
        'registration': {'label': labels['registration'], 'registered': [f['displaySha256'] for f in held], 'failed': len(failed)},
        'registrationFailures': [{'displaySha256': f['displaySha256'], 'reason': f['reason']} for f in failed],
        'depth': {'label': labels['depth'], 'artifact': 'heldout-renders.npz', 'members': 'depth_XX float32 camera-z, alpha_XX float32, rgb_XX uint8, XX = held-back index'},
        'metricScale': {'computed': False, 'reason': 'Not computed by this job; relative gauge. The recon-eval harness owns metric evaluation.'},
        'similarityAligned': {'computed': False, 'reason': 'Not computed by this job. The recon-eval harness owns Sim(3)-aligned evaluation.'},
        'physicalGeometry': {'computed': False, 'reason': 'Rendered depth is exported, not scored here.'},
    }
    write_json(destination / 'evaluation.json', evaluation)
    usage = resource.getrusage(resource.RUSAGE_SELF)
    report = {
        'schema': policy.REPORT_SCHEMA, 'recipeId': params['recipeId'], 'parameters': params, 'configSha256': params['configSha256'],
        'criteriaSha256': params['criteriaSha256'], 'configId': config['id'], 'termination': termination, 'error': error,
        'steps': step_done, 'stepsPlanned': config['steps'], 'seed': seed, 'gaussians': count, 'lastLoss': last_loss,
        'densification': {'frozenAtStep': frozen_at, 'freezeAtGaussians': d['freezeAtGaussians'], 'hardMaxGaussians': d['hardMaxGaussians']},
        'init': dict(init_record, sceneScale=scale),
        'training': {'photographs': len(train), 'resolution': config['resolution'], 'background': list(config['background'])},
        'heldOut': {'openedAfterStep': opened_after, 'registered': len(held), 'failed': len(failed)},
        'ply': ply,
        'runtime': {'wallSeconds': time.monotonic() - started, 'trainingWallSeconds': train_seconds, 'trainingGpuSeconds': gpu_seconds,
                    'torchPeakAllocatedBytes': int(torch.cuda.max_memory_allocated()), 'torchPeakReservedBytes': int(torch.cuda.max_memory_reserved()),
                    'deviceMemoryBudgetBytes': 8 * 1024 ** 3, 'hostPeakRssBytes': int(usage.ru_maxrss) * 1024,
                    'cpuUserSeconds': usage.ru_utime, 'cpuSystemSeconds': usage.ru_stime,
                    'budgetEnforcement': 'Torch allocator fraction and the existing guardian; no kernel VRAM cap is claimed'},
        'reference': reference, 'determinism': 'Seeded initialization and view order; gsplat backward uses atomics, so repeat runs are not claimed bit-identical.',
        'labels': dict(labels),
    }
    if bundle is not None:
        report['methodId'] = policy.method_id(params, config, bundle['generator'])
        report['syntheticViews'] = {'manifestSha256': bundle['manifestSha256'], 'generator': {'id': bundle['generator']['id'], 'kind': bundle['generator']['kind']},
                                    'count': bundle['count'], 'masked': bundle['masked'], 'weight': config['syntheticViews']['weight'],
                                    'densify': config['syntheticViews']['densify'], 'realStepShare': config['syntheticViews']['realStepShare'],
                                    'realSteps': step_done - synthetic_steps, 'syntheticSteps': synthetic_steps, 'label': labels['synthetic']}
    if schedule is not None:
        report['stepSchedule'] = policy.schedule_record(config, step_done, extra_steps)
    write_json(destination / 'reconstruction-report.json', report)
    if termination != 'completed':
        raise RuntimeError('reconstruction terminated: ' + termination)
