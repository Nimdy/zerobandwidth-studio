"""Characterization GPU runtime identity probe for f5-capacity-d2/v1.

Invoked ONLY by the governed Runner as probeScript in a characterization
isolated tree. Production spatial_gpu_probe.py remains frozen. This probe
does not train D2.

GPU children launch as python -I -B {script}. Isolated mode omits the script
directory from sys.path, so this module loads capsule helpers the same way
frozen spatial_gpu_probe.py does: importlib.util.spec_from_file_location
from exact capsule records, with hash/size identity. It does not prepend
sys.path.
"""
import argparse,ast,errno,hashlib,importlib.util,inspect,json,math,os,pathlib,socket,subprocess,sys

CAPACITY_CHILD_SHA256 = 'f928e04634c5d0d2cbfa0499631368d8b936df44087824026f8e57a323aa4951'
V3_GPU_CHILD_SHA256 = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_TRAIN_HELPER_SHA256 = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
V2_TRAIN_HELPER_SHA256 = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
PROTOCOL_SHA256 = '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31'
PROD_PROBE_SHA256 = '668f916eb3cef177174a5c77a2704cee7384fd8ca7e773f2fff4a53cd51c6f43'
CAPACITY_MODULE_SHA256 = '85592fd1f9e0fd204bcaca783056bb95b250f623d514b9a3de37df1eb6f1ebbc'
POLICY_SHA256 = 'c82f148c84809b9778c683c7b6cb34da82e6cfc49cf744de1027992c30747ca7'
GPU_RUNTIME_SHA256 = '83fa5560c23795470508cb843a075f507eb7b5e05511e9ad4117399c72a1d6e6'
EVALUATE_CAPACITY_SHA256 = 'e80e528c1a5fb880bfecd40f54f1233913fdc09098f061aa858db10c4395de94'
GSPLAT_PIN_COMMIT = '512d366b67073d77ca099ede742683c165dfc23b'
GSPLAT_PIN_VERSION = '1.6.0'
SHAPE_N = 140000
UNAUTHORIZED_SIBLING = '/home/user/.local/share/zerobandwidth/forensics-f5-pr5-v3-probe-fix-20261006/spatial-environment.json'
HISTORICAL_SEALED_V2_OUTPUT = '/home/user/.local/share/zerobandwidth/forensics-f5-pr5-ptxjit-rlimit-20261005/spatial-environment.json'
D1_PROBE_PURPOSES = ('spatial-d1-oracle/v1', 'spatial-d1b-oracle/v1', 'spatial-d1c-gate/v1')
F5_CAPACITY_RECIPE = {
    'recipeId': 'f5-capacity-d2/v1',
    'policy': 'gaussian-train-policy/v3',
    'iterations': 7000,
    'initialGaussians': 32768,
    'maxGaussians': 196608,
    'checkpointEvery': 2000,
    'shDegree': 0,
    'densification': 'default-strategy-prospective-budget-v3',
    'initialization': 'train-ray-knn-v2',
    'loss': 'masked-l1-ssim-v2',
    'optimizer': 'adam-per-family-v2',
}
CAPACITY_PROBE_OPERATIONS = (
    'characterizationChildImported', 'recipeDiscriminatorSelectsCapacityChild', 'productionV3SelectsProductionChild',
    'torchImported', 'cudaInitialized', 'gb10Visible', 'gsplatPinned',
    'characterizationPolicyAccepts196608', 'productionV3Rejects196608', 'characterizationShapeAcceptsNAbove131072',
    'prospectiveDensificationCallable', 'ninetyPercentThresholdFromSelectedCap', 'growStopStep4000',
    'hardCapFromSelectedCap', 'noPostGrowthTruncation', 'productionLossCallable', 'exactGroupedConv2d',
    'raster', 'backward', 'optimizerUpdate', 'outputWrite', 'outputReread', 'ptxJitPath', 'rlimit32MiB',
    'checkpointPreflightAccepts196608', 'preflightRefuses262144FileByteCap', 'preflightRefuses524288Envelope',
    'externalNetworkDenied', 'unixStreamDenied', 'hostProcDenied', 'foreignDeviceDenied',
    'unauthorizedSiblingReadDenied', 'historicalOutputDenied', 'finiteState',
    'characterizationChildStandaloneUnderPythonI', 'characterizationChildCapsuleBootstrap', 'noSysPathBroadening',
    'spatialCapacityPinnedLoad', 'spatialGpuProductionHelperPinnedLoad', 'spatialTrainV3PinnedLoad',
)
# import_name, capsule filename, pinned sha256. Order is dependency order.
REGISTER_SPEC = (
    ('protocol', 'protocol.py', PROTOCOL_SHA256),
    ('spatial_policy', 'spatial_policy.py', POLICY_SHA256),
    ('spatial_gpu_runtime', 'spatial_gpu_runtime.py', GPU_RUNTIME_SHA256),
    ('spatial_gpu_child', 'spatial_gpu_child.py', V3_GPU_CHILD_SHA256),
    ('spatial_train_v2', 'spatial_train_v2.py', V2_TRAIN_HELPER_SHA256),
    ('spatial_train_v3', 'spatial_train_v3.py', V3_TRAIN_HELPER_SHA256),
    ('spatial_capacity', 'spatial_capacity.py', CAPACITY_MODULE_SHA256),
    ('spatial_gpu_capacity_child', 'spatial_gpu_capacity_child.py', CAPACITY_CHILD_SHA256),
)
HASH_ONLY_SPEC = (
    ('spatial_evaluate_capacity.py', EVALUATE_CAPACITY_SHA256),
    ('spatial_gpu_probe.py', PROD_PROBE_SHA256),
)


def blocked(operation):
    try:
        operation()
    except OSError as exc:
        return exc.errno in (errno.EACCES, errno.EPERM)
    return False


def load_pinned(name, record):
    path = pathlib.Path(record['path'])
    if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != record['sha256'] or path.stat().st_size != record['byteLength']:
        raise RuntimeError('Pinned probe module differs')
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError('Pinned %s has no loader' % name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def capsule_file(capsule, name):
    rows = [capsule.get(key) for key in ('script', 'probeScript', 'referenceProbe', 'denialProbeHelpers')]
    rows += list(capsule.get('readFiles') or [])
    for rec in rows:
        if rec and pathlib.Path(rec['path']).name == name:
            return rec
    raise RuntimeError('Pinned ' + name + ' is missing from the spatial capsule')


def load_and_register(import_name, record, expected_sha256):
    path = pathlib.Path(record['path'])
    if path.name != import_name + '.py':
        raise RuntimeError('capsule record name mismatch for ' + import_name)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if record['sha256'] != expected_sha256 or digest != expected_sha256:
        raise RuntimeError('Pinned ' + import_name + ' hash differs')
    if import_name in sys.modules:
        existing = sys.modules[import_name]
        existing_path = pathlib.Path(getattr(existing, '__file__', '') or '')
        if not existing_path or existing_path.resolve() != path.resolve():
            raise RuntimeError('sys.modules ' + import_name + ' is not the capsule file')
        return existing
    module = load_pinned(import_name, record)
    sys.modules[import_name] = module
    return module


def bootstrap_capsule_modules(capsule):
    """Load characterization helpers from exact capsule paths. No sys.path edits."""
    path_before = list(sys.path)
    for import_name, filename, expected_sha in REGISTER_SPEC:
        load_and_register(import_name, capsule_file(capsule, filename), expected_sha)
    for filename, expected_sha in HASH_ONLY_SPEC:
        rec = capsule_file(capsule, filename)
        digest = hashlib.sha256(pathlib.Path(rec['path']).read_bytes()).hexdigest()
        if rec['sha256'] != expected_sha or digest != expected_sha:
            raise RuntimeError('Pinned ' + filename + ' hash differs')
    prod_probe = load_pinned('forensic_spatial_gpu_probe', capsule_file(capsule, 'spatial_gpu_probe.py'))
    if list(sys.path) != path_before:
        raise RuntimeError('characterization probe must not broaden sys.path')
    return {
        'protocol': sys.modules['protocol'],
        'spatial_capacity': sys.modules['spatial_capacity'],
        'spatial_gpu_capacity_child': sys.modules['spatial_gpu_capacity_child'],
        'spatial_train_v3': sys.modules['spatial_train_v3'],
        'spatial_gpu_child': sys.modules['spatial_gpu_child'],
        'prod_probe': prod_probe,
    }


def cpu_arrays(n):
    import numpy as np
    return {
        'means': np.zeros((n, 3), np.float32),
        'scales': np.zeros((n, 3), np.float32),
        'quats': np.zeros((n, 4), np.float32),
        'opacities': np.zeros((n,), np.float32),
        'sh0': np.zeros((n, 1, 3), np.float32),
        'shN': np.zeros((n, 0, 3), np.float32),
    }


def refuse_code(operation, expected, Refusal):
    try:
        operation()
    except Refusal as exc:
        if exc.code == expected:
            return True
        raise RuntimeError('expected refusal %s, got %s' % (expected, exc.code)) from exc
    return False


def prove_characterization_child_bootstrap(capsule, child, mods):
    """Prove the live child is independently executable under python -I.

    Nested exec of the interpreter is denied by GPU Landlock (compilerExecDenied).
    The governed process already is python -I -B. This checks the child's HERE
    loader resolved capsule helpers, did not broaden sys.path, and main() reaches
    argument parsing.
    """
    if not sys.flags.isolated:
        raise RuntimeError('characterization child is not running under python -I')
    src = pathlib.Path(child.__file__).read_text()
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in ('insert', 'append', 'extend'):
            target = node.func.value
            if isinstance(target, ast.Attribute) and target.attr == 'path' and isinstance(target.value, ast.Name) and target.value.id == 'sys':
                raise RuntimeError('characterization child broadens sys.path')
        if isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Attribute) and node.target.attr == 'path':
            if isinstance(node.target.value, ast.Name) and node.target.value.id == 'sys':
                raise RuntimeError('characterization child broadens sys.path')
    if 'spec_from_file_location' not in src or 'PINNED_HELPERS' not in src:
        raise RuntimeError('characterization child lacks pinned capsule bootstrap')
    child_dir = pathlib.Path(child.__file__).resolve().parent
    for entry in sys.path:
        if not entry:
            continue
        try:
            resolved = pathlib.Path(entry).resolve()
        except OSError:
            continue
        if resolved == child_dir:
            raise RuntimeError('characterization child directory is on sys.path under python -I')
    path_before = list(sys.path)
    loaded = child.bootstrap_here_modules()
    if list(sys.path) != path_before:
        raise RuntimeError('characterization child bootstrap broadened sys.path')
    cap_path = pathlib.Path(capsule_file(capsule, 'spatial_capacity.py')['path']).resolve()
    prod_path = pathlib.Path(capsule_file(capsule, 'spatial_gpu_child.py')['path']).resolve()
    v3_path = pathlib.Path(capsule_file(capsule, 'spatial_train_v3.py')['path']).resolve()
    if pathlib.Path(loaded['spatial_capacity'].__file__).resolve() != cap_path:
        raise RuntimeError('spatial_capacity was not loaded from the capsule path')
    if pathlib.Path(loaded['spatial_gpu_child'].__file__).resolve() != prod_path:
        raise RuntimeError('spatial_gpu_child was not loaded from the capsule path')
    if pathlib.Path(loaded['spatial_train_v3'].__file__).resolve() != v3_path:
        raise RuntimeError('spatial_train_v3 was not loaded from the capsule path')
    if pathlib.Path(child.v3.__file__).resolve() != v3_path or child.v3 is not child.prod.v3:
        raise RuntimeError('characterization child.v3 is not the production helper')
    if pathlib.Path(mods['spatial_capacity'].__file__).resolve() != cap_path:
        raise RuntimeError('probe spatial_capacity is not the capsule file')
    if pathlib.Path(mods['spatial_gpu_child'].__file__).resolve() != prod_path:
        raise RuntimeError('probe spatial_gpu_child is not the capsule file')
    if pathlib.Path(mods['spatial_train_v3'].__file__).resolve() != v3_path:
        raise RuntimeError('probe spatial_train_v3 is not the capsule file')
    names = tuple(row[0] for row in child.PINNED_HELPERS)
    if 'spatial_capacity' not in names or 'spatial_gpu_child' not in names or 'spatial_train_v3' not in names:
        raise RuntimeError('PINNED_HELPERS omitted a required characterization helper')
    saved_argv = sys.argv
    try:
        sys.argv = [str(pathlib.Path(child.__file__))]
        try:
            child.main()
        except ValueError as exc:
            if 'capacity GPU child requires request and destination' not in str(exc):
                raise RuntimeError('characterization child main() did not demand request and destination') from exc
        else:
            raise RuntimeError('characterization child main() skipped argument parsing')
    finally:
        sys.argv = saved_argv
    return {
        'characterizationChildStandaloneUnderPythonI': True,
        'characterizationChildCapsuleBootstrap': True,
        'noSysPathBroadening': True,
        'spatialCapacityPinnedLoad': True,
        'spatialGpuProductionHelperPinnedLoad': True,
        'spatialTrainV3PinnedLoad': True,
    }


def exercise_capacity(capsule, torch, properties, mods, authorized_output_reread=False):
    import numpy as np
    import torch.nn.functional as F
    import gsplat
    from gsplat.strategy import DefaultStrategy
    from gsplat.strategy.ops import duplicate as stock_duplicate, split as stock_split, remove as stock_remove
    capacity = mods['spatial_capacity']
    gpu_cap = mods['spatial_gpu_capacity_child']
    v3 = mods['spatial_train_v3']
    Refusal = mods['protocol'].Refusal
    look_at = mods['prod_probe'].look_at
    child_rec = capsule_file(capsule, 'spatial_gpu_capacity_child.py')
    prod_rec = capsule_file(capsule, 'spatial_gpu_child.py')
    helper_rec = capsule_file(capsule, 'spatial_train_v3.py')
    v2_helper_rec = capsule_file(capsule, 'spatial_train_v2.py')
    eval_rec = capsule_file(capsule, 'spatial_evaluate_capacity.py')
    cap_mod_rec = capsule_file(capsule, 'spatial_capacity.py')
    child_sha = hashlib.sha256(pathlib.Path(child_rec['path']).read_bytes()).hexdigest()
    prod_sha = hashlib.sha256(pathlib.Path(prod_rec['path']).read_bytes()).hexdigest()
    helper_sha = hashlib.sha256(pathlib.Path(helper_rec['path']).read_bytes()).hexdigest()
    v2_helper_sha = hashlib.sha256(pathlib.Path(v2_helper_rec['path']).read_bytes()).hexdigest()
    if child_sha != CAPACITY_CHILD_SHA256:
        raise RuntimeError('Probe is not bound to the characterization GPU child')
    if prod_sha != V3_GPU_CHILD_SHA256:
        raise RuntimeError('Production GPU child identity drifted')
    if helper_sha != V3_TRAIN_HELPER_SHA256:
        raise RuntimeError('Probe is not bound to the frozen spatial_train_v3 helper')
    if v2_helper_sha != V2_TRAIN_HELPER_SHA256:
        raise RuntimeError('capacity probe requires unmodified spatial_train_v2 helper')
    if gsplat.__version__ != GSPLAT_PIN_VERSION:
        raise RuntimeError('Installed gsplat version differs from the frozen pin')
    if capsule.get('gsplatCommit') != GSPLAT_PIN_COMMIT:
        raise RuntimeError('Capsule gsplat commit differs from the frozen pin')
    if pathlib.Path(capsule['script']['path']).name != capacity.PRODUCTION_GPU_CHILD:
        raise RuntimeError('Capsule production script is not spatial_gpu_child.py')
    if capacity.gpu_script_name(capacity.RECIPE_ID) != capacity.CAPACITY_GPU_CHILD:
        raise RuntimeError('recipe discriminator does not select the characterization child')
    if capacity.gpu_script_name('f5-bounded-3dgs/v3') != capacity.PRODUCTION_GPU_CHILD:
        raise RuntimeError('recipe discriminator does not preserve the production child')
    if capacity.gpu_script_name(None) != capacity.PRODUCTION_GPU_CHILD:
        raise RuntimeError('absent recipeId must keep the production GPU child')
    selected = capacity.select_gpu_script(capsule, capacity.RECIPE_ID)
    production_selected = capacity.select_gpu_script(capsule, 'f5-bounded-3dgs/v3')
    if pathlib.Path(selected['path']).name != capacity.CAPACITY_GPU_CHILD:
        raise RuntimeError('select_gpu_script did not return the characterization child')
    if pathlib.Path(production_selected['path']).name != capacity.PRODUCTION_GPU_CHILD:
        raise RuntimeError('select_gpu_script did not return the production child')
    child = mods['spatial_gpu_capacity_child']
    prod_child = mods['spatial_gpu_child']
    if pathlib.Path(child.__file__).name != capacity.CAPACITY_GPU_CHILD:
        raise RuntimeError('loaded characterization child path differs')
    if pathlib.Path(prod_child.__file__).name != capacity.PRODUCTION_GPU_CHILD:
        raise RuntimeError('loaded production child path differs')
    bootstrap_ops = prove_characterization_child_bootstrap(capsule, child, mods)
    if hashlib.sha256(pathlib.Path(child.v3.__file__).read_bytes()).hexdigest() != helper_sha:
        raise RuntimeError('Imported spatial_train_v3 identity differs')
    eval_src = pathlib.Path(eval_rec['path']).read_text()
    if 'spatial_child.evaluate_v2' not in eval_src:
        raise RuntimeError('characterization evaluate does not preserve evaluate_v2')
    main_src = inspect.getsource(child.main)
    if "capacity GPU child requires recipeId f5-capacity-d2/v1" not in main_src and 'f5-capacity-d2/v1' not in main_src:
        raise RuntimeError('characterization child does not require recipeId')
    prod_main = inspect.getsource(prod_child.main)
    if "version=='gaussian-train-policy/v3':train_v3(" not in prod_main:
        raise RuntimeError('production v3 dispatch is not reachable')
    if 'f5-capacity-d2/v1' in pathlib.Path(prod_rec['path']).read_text():
        raise RuntimeError('production GPU child carries the characterization recipe')
    train_src = inspect.getsource(child.train_capacity)
    if 'apply_count_caps' in train_src or '[:maxGaussians]' in train_src or 'gaussian-cap-exceeded' in train_src:
        raise RuntimeError('characterization training wrapper uses post-growth truncation')
    if v3.wrapper_source_forbids_truncation():
        raise RuntimeError('v3 grow wrapper source contains forbidden truncation')
    ssim_src = inspect.getsource(v3.ssim_map_torch)
    if 'window_size=11' not in ssim_src or 'sigma=1.5' not in ssim_src or 'groups=channel' not in ssim_src or 'F.conv2d' not in ssim_src:
        raise RuntimeError('production SSIM is not 11x11 grouped F.conv2d')
    if v3.GROW_STOP_STEP != 4000:
        raise RuntimeError('grow_stop_step is not 4000')
    policy_196608 = capacity.characterization_policy(196608)
    capacity.admit_capacity_policy(policy_196608)
    admitted = capacity.admit_execution(196608)
    if admitted['maxGaussians'] != 196608 or admitted['executable'] is not True:
        raise RuntimeError('characterization checkpoint preflight rejected 196608')
    if capacity.optimizer_uncompressed_bytes(196608) != 33030144:
        raise RuntimeError('196608 optimizer uncompressed identity drifted')
    if capacity.freeze_threshold(196608) != 176947 or v3.c2_threshold(196608) != 176947:
        raise RuntimeError('90 percent threshold is not floor(0.90 * 196608) = 176947')
    if not v3.start_of_event_skip_grow(176947, 196608, True):
        raise RuntimeError('90 percent freeze was not reachable at 176947')
    if v3.start_of_event_skip_grow(176946, 196608, True):
        raise RuntimeError('90 percent freeze triggered below the derived threshold')
    v3.assert_count_legal(196608, 196608)
    try:
        v3.assert_count_legal(196609, 196608)
    except ValueError:
        pass
    else:
        raise RuntimeError('hard cap did not derive from the selected characterization cap')
    try:
        prod_child.v3.require_v3_policy(policy_196608)
    except (ValueError, Refusal):
        production_rejects = True
    else:
        raise RuntimeError('production v3 accepted maxGaussians=196608')
    try:
        v3.require_v3_parameter_shapes(cpu_arrays(SHAPE_N), SHAPE_N)
    except ValueError:
        pass
    else:
        raise RuntimeError('production v3 parameter-shape validator accepted N>131072')
    capacity.require_capacity_parameter_shapes(cpu_arrays(SHAPE_N), SHAPE_N, 196608)
    if not refuse_code(lambda: capacity.admit_execution(262144), 'file-byte-cap', Refusal):
        raise RuntimeError('262144 was not refused for file-byte-cap')
    codes_524 = [row['code'] for row in capacity.envelope_failures(524288)]
    if 'file-byte-cap' not in codes_524 or 'scratch-limit' not in codes_524:
        raise RuntimeError('524288 envelope failures drifted')
    try:
        capacity.admit_execution(524288)
    except Refusal:
        pass
    else:
        raise RuntimeError('524288 was admitted under the current envelope')
    width = height = 32
    frames = []
    images = []
    for i in range(3):
        frame_id = '00000000-0000-4000-8000-%012d:0' % (i + 1)
        frames.append({'frameId': frame_id, 'displaySha256': 'a' * 64, 'width': width, 'height': height, 'masks': [], 'camera': look_at((2. + i, -1., 0.3))})
        images.append(np.full((height, width, 3), 30 + i * 40, np.uint8))
    training = {'schema': 'forensic-spatial-training/v1', 'datasetSha256': 'a' * 64, 'scope': v3.F4_SCOPE, 'initialization': 'train-camera-frustum-v1', 'frames': frames}
    count = 64
    policy = capacity.characterization_policy(196608, initialGaussians=count)
    saved = gpu_cap._patch_v3_bounds(196608)
    try:
        v3.require_v3_policy(policy)
        arrays, rng, init_record, cell_size, scene_s = prod_child.initialization_v3(training, images, policy)
        v3.require_v3_parameter_shapes(arrays, count)
        v3.require_finite_arrays(arrays)
        if init_record.get('method') != 'train-ray-knn-v2' or arrays['means'].shape != (count, 3):
            raise RuntimeError('characterization initialization shapes are invalid')
        splats = torch.nn.ParameterDict({k: torch.nn.Parameter(torch.tensor(value, device='cuda')) for k, value in arrays.items()})
        lrs = v3.family_learning_rates(scene_s)
        optimizers = {name: torch.optim.Adam([splats[name]], lr=lrs[name], betas=v3.ADAM_BETAS, eps=v3.ADAM_EPS, weight_decay=0, foreach=False, fused=False) for name in v3.PARAMETER_KEYS}
        v3.require_optimizer_alignment(splats, optimizers, count)
        strategy = DefaultStrategy(**v3.DEFAULT_STRATEGY_V3_KWARGS)
        if strategy.refine_stop_iter != 15000:
            raise RuntimeError('Constructed DefaultStrategy refine_stop_iter is not the stock 15000')
        strategy.check_sanity(splats, optimizers)
        strat_state = strategy.initialize_state(scene_scale=scene_s)
        target = torch.tensor(images[0].astype(np.float32) / 255, device='cuda')
        included = torch.tensor(prod_child.science.included_mask(width, height, []), device='cuda')
        colors = torch.cat([splats['sh0'], splats['shN']], dim=1)
        prediction, alpha, info = prod_child.raster_v2(torch, gsplat, splats['means'], torch.nn.functional.normalize(splats['quats'], dim=-1), splats['scales'].exp(), splats['opacities'].flatten().sigmoid(), colors, frames[0]['camera'], width, height, [0., 0., 0.], 0, False)
        if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):
            raise RuntimeError('Non-finite characterization rasterization')
        strategy.step_pre_backward(splats, optimizers, strat_state, 1, info)
        real_conv = F.conv2d
        conv_seen = []
        def wrapped_conv(input, weight, bias=None, stride=1, padding=0, dilation=1, groups=1):
            conv_seen.append({'groups': int(groups), 'kH': int(weight.shape[-2]), 'kW': int(weight.shape[-1])})
            return real_conv(input, weight, bias, stride, padding, dilation, groups)
        F.conv2d = wrapped_conv
        try:
            loss = v3.photometric_loss_torch(torch, F, prediction[0], target, included)
        finally:
            F.conv2d = real_conv
        if not any(row['groups'] in (3, 4) and row['kH'] == 11 and row['kW'] == 11 for row in conv_seen):
            raise RuntimeError('exact 11x11 grouped F.conv2d did not execute')
        loss.backward()
        for name, parameter in splats.items():
            if parameter.numel() == 0:
                continue
            if parameter.grad is None or not bool(torch.isfinite(parameter.grad).all()):
                raise RuntimeError('Non-finite or missing characterization gradient')
        for optimizer in optimizers.values():
            optimizer.step()
        v3.require_v3_parameter_shapes(splats, count)
        v3.require_finite_arrays({k: splats[k].detach().cpu().numpy() for k in v3.PARAMETER_KEYS})
        n_small = 16
        max_small = 20
        remaining = max_small - n_small
        small_arrays = {k: np.array(arrays[k][:n_small], copy=True) for k in arrays}
        cap = float(strategy.grow_scale3d) * float(scene_s)
        small_arrays['scales'][:2] = math.log(max(cap * 0.1, 1e-6))
        small_arrays['scales'][2:] = math.log(max(cap * 10.0, 1e-4))
        small = torch.nn.ParameterDict({k: torch.nn.Parameter(torch.tensor(value, device='cuda')) for k, value in small_arrays.items()})
        small_opts = {name: torch.optim.Adam([small[name]], lr=lrs[name], betas=v3.ADAM_BETAS, eps=v3.ADAM_EPS, weight_decay=0, foreach=False, fused=False) for name in v3.PARAMETER_KEYS}
        strategy_small = DefaultStrategy(**v3.DEFAULT_STRATEGY_V3_KWARGS)
        strategy_small.check_sanity(small, small_opts)
        stock_calls = {'duplicate': 0, 'split': 0, 'remove': 0}
        def dup_fn(**kwargs):
            stock_calls['duplicate'] += 1
            stock_duplicate(**kwargs)
        def split_fn(**kwargs):
            stock_calls['split'] += 1
            stock_split(**kwargs)
        state_small = {'grad2d': torch.ones(n_small, device='cuda'), 'count': torch.ones(n_small, device='cuda'), 'scene_scale': float(scene_s)}
        planned_event = v3.grow_gs_prospective_budget_v3(strategy_small, small, small_opts, state_small, 600, max_small, True, duplicate_fn=dup_fn, split_fn=split_fn)
        n_after = int(small['means'].shape[0])
        if planned_event.get('planned', 0) <= remaining:
            raise RuntimeError('controlled topology witness did not exceed remaining')
        if n_after > max_small:
            raise RuntimeError(v3.HARD_CAP_CODE)
        v3.assert_count_legal(n_after, max_small)
        v3.require_optimizer_alignment(small, small_opts, n_after)
        if stock_calls['duplicate'] < 1 or stock_calls['split'] < 1:
            raise RuntimeError('prospective densification did not call stock duplicate/split')
    finally:
        gpu_cap._restore_v3_bounds(*saved)
    gb10 = properties.name == 'NVIDIA GB10' and [properties.major, properties.minor] == [12, 1]
    operations = {key: True for key in CAPACITY_PROBE_OPERATIONS}
    operations.update({
        'characterizationChildImported': True,
        'recipeDiscriminatorSelectsCapacityChild': True,
        'productionV3SelectsProductionChild': True,
        'torchImported': True,
        'cudaInitialized': True,
        'gb10Visible': gb10,
        'gsplatPinned': True,
        'characterizationPolicyAccepts196608': True,
        'productionV3Rejects196608': True,
        'characterizationShapeAcceptsNAbove131072': True,
        'prospectiveDensificationCallable': True,
        'ninetyPercentThresholdFromSelectedCap': True,
        'growStopStep4000': True,
        'hardCapFromSelectedCap': True,
        'noPostGrowthTruncation': True,
        'productionLossCallable': True,
        'exactGroupedConv2d': True,
        'raster': True,
        'backward': True,
        'optimizerUpdate': True,
        'outputWrite': False,
        'outputReread': bool(authorized_output_reread),
        'ptxJitPath': True,
        'rlimit32MiB': False,
        'checkpointPreflightAccepts196608': True,
        'preflightRefuses262144FileByteCap': True,
        'preflightRefuses524288Envelope': True,
        'externalNetworkDenied': False,
        'unixStreamDenied': False,
        'hostProcDenied': False,
        'foreignDeviceDenied': False,
        'unauthorizedSiblingReadDenied': False,
        'historicalOutputDenied': False,
        'finiteState': True,
        'characterizationChildStandaloneUnderPythonI': False,
        'characterizationChildCapsuleBootstrap': False,
        'noSysPathBroadening': False,
        'spatialCapacityPinnedLoad': False,
        'spatialGpuProductionHelperPinnedLoad': False,
        'spatialTrainV3PinnedLoad': False,
    })
    operations.update(bootstrap_ops)
    return {
        'success': True,
        'spatialGpuCapacityChildSha256': child_sha,
        'spatialGpuChildSha256': prod_sha,
        'spatialTrainV3Sha256': helper_sha,
        'spatialTrainV2Sha256': v2_helper_sha,
        'spatialCapacitySha256': hashlib.sha256(pathlib.Path(cap_mod_rec['path']).read_bytes()).hexdigest(),
        'spatialEvaluateCapacitySha256': hashlib.sha256(pathlib.Path(eval_rec['path']).read_bytes()).hexdigest(),
        'initializationMethod': init_record['method'],
        'initializedCount': count,
        'shapeWitnessCount': SHAPE_N,
        'freezeThreshold196608': 176947,
        'growStopStep': int(v3.GROW_STOP_STEP),
        'sceneScale': float(scene_s),
        'lossFinite': bool(torch.isfinite(loss)),
        'countAfterGrow': n_after,
        'operations': operations,
    }


def run(capsule, controls, checkpoint=None, authorized_output_reread=False):
    mods = bootstrap_capsule_modules(capsule)
    prod_probe = mods['prod_probe']
    checks = {
        'networkDenied': blocked(lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM)),
        'unixNetworkDenied': blocked(lambda: socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)),
        'foreignReadDenied': blocked(lambda: pathlib.Path(controls['publicReadable']['path']).read_bytes()),
        'ungrantedInputDenied': blocked(lambda: pathlib.Path(controls['input']['path']).read_bytes()),
        'compilerExecDenied': blocked(lambda: subprocess.run(['/usr/bin/true'], check=True)),
        'cacheWriteDenied': blocked(lambda: (pathlib.Path(capsule['runtimeCacheDirectory']['path']) / 'unapproved-cache').write_bytes(b'forbidden')),
        'foreignDeviceDenied': blocked(lambda: os.open(controls['device']['path'], os.O_RDWR)),
    }
    host_proc_denied = blocked(lambda: pathlib.Path('/proc/1/status').read_bytes())
    historical_output_denied = blocked(lambda: pathlib.Path(HISTORICAL_SEALED_V2_OUTPUT).read_bytes())
    sibling_denied = blocked(lambda: pathlib.Path(UNAUTHORIZED_SIBLING).read_bytes())
    if not all(checks.values()) or not host_proc_denied or not historical_output_denied or not sibling_denied:
        raise RuntimeError('Required hostile isolation probe was not denied')
    entropy = prod_probe.entropy_proof(capsule)
    progress = {'schema': 'forensic-gpu-probe/v1', 'success': False, 'stage': 'entropy-checked', 'checks': checks, 'entropy': entropy}
    if checkpoint:
        checkpoint(progress)
    if entropy['observed'] != {'getrandomBytes': 16, 'urandomBytes': 8} or not all(entropy['checks'].values()):
        raise RuntimeError('Exact read-only entropy qualification failed')
    import torch
    if checkpoint:
        checkpoint({**progress, 'stage': 'torch-imported', 'runtime': {'torch': torch.__version__}})
    if not torch.cuda.is_available() or torch.cuda.device_count() != 1:
        raise RuntimeError('Exactly one CUDA device required')
    properties = torch.cuda.get_device_properties(0)
    if (properties.major, properties.minor) != (12, 1):
        raise RuntimeError('Only the qualified GB10 compute capability is supported')
    budget = 8589934592
    torch.cuda.set_per_process_memory_fraction(min(1.0, budget / properties.total_memory), 0)
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    import torch.utils.cpp_extension as builder
    def forbidden(*_args, **_kwargs):
        raise RuntimeError('Runtime extension compilation is forbidden')
    builder.load = forbidden
    builder.load_inline = forbidden
    import gsplat.csrc as extension
    actual = pathlib.Path(extension.__file__).resolve()
    expected = pathlib.Path(capsule['prebuiltExtension']['path'])
    if actual != expected or hashlib.sha256(actual.read_bytes()).hexdigest() != capsule['prebuiltExtension']['sha256']:
        raise RuntimeError('Loaded extension is not the pinned AOT artifact')
    reference = load_pinned('forensic_gpu_reference_probe', capsule['referenceProbe'])
    result = reference.run_probe()
    torch.cuda.synchronize()
    if not isinstance(result, dict) or result.get('success') is not True:
        raise RuntimeError('Reference projection/forward/gradient qualification failed')
    if checkpoint:
        checkpoint({**progress, 'stage': 'reference-complete', 'runtime': {'torch': torch.__version__}})
    cap_probe = exercise_capacity(capsule, torch, properties, mods, authorized_output_reread)
    torch.cuda.synchronize()
    peak = torch.cuda.max_memory_reserved(0)
    if peak > budget:
        raise RuntimeError('Probe exceeded its recorded allocator budget')
    cap_probe['operations']['externalNetworkDenied'] = bool(checks['networkDenied'])
    cap_probe['operations']['unixStreamDenied'] = bool(checks['unixNetworkDenied'])
    cap_probe['operations']['hostProcDenied'] = bool(host_proc_denied)
    cap_probe['operations']['foreignDeviceDenied'] = bool(checks['foreignDeviceDenied'])
    cap_probe['operations']['unauthorizedSiblingReadDenied'] = bool(sibling_denied)
    cap_probe['operations']['historicalOutputDenied'] = bool(historical_output_denied)
    cap_probe['operations']['outputReread'] = bool(authorized_output_reread)
    identity = {
        'spatialGpuCapacityChildSha256': cap_probe['spatialGpuCapacityChildSha256'],
        'spatialGpuChildSha256': cap_probe['spatialGpuChildSha256'],
        'spatialTrainV3Sha256': cap_probe['spatialTrainV3Sha256'],
        'spatialTrainV2Sha256': cap_probe['spatialTrainV2Sha256'],
        **F5_CAPACITY_RECIPE,
        'analyzerVersion': '1',
        'gpuProfileId': 'spatial-cuda/v1',
    }
    return {
        'schema': 'forensic-gpu-probe/v1',
        'success': True,
        'checks': checks,
        'entropy': entropy,
        'reference': result,
        'capacityImplementation': identity,
        'capacityProbe': cap_probe,
        'gsplatIdentity': {
            'version': GSPLAT_PIN_VERSION,
            'sourceCommit': GSPLAT_PIN_COMMIT,
            'torchVersion': torch.__version__,
            'cudaVersion': torch.version.cuda,
            'deviceName': properties.name,
            'computeCapability': [properties.major, properties.minor],
        },
        'denialControls': {key: {k: v for k, v in record.items() if k != 'path'} for key, record in controls.items()},
        'runtime': {
            'torch': torch.__version__,
            'cuda': torch.version.cuda,
            'deviceName': properties.name,
            'computeCapability': [properties.major, properties.minor],
            'prebuiltExtensionSha256': capsule['prebuiltExtension']['sha256'],
            'maxMemoryAllocatedBytes': int(torch.cuda.max_memory_allocated(0)),
            'maxMemoryReservedBytes': int(peak),
            'deviceMemoryBudgetBytes': budget,
            'cpuAffinity': sorted(os.sched_getaffinity(0)),
        },
        'limitations': [
            'CUDA allocation accounting is PyTorch allocator telemetry, not a kernel VRAM limit.',
            'No dataset, reconstruction quality or media authenticity was evaluated.',
            'Characterization runtime identity probe is not F5 scientific qualification.',
            'CHARACTERIZATION TRAIN NOT RUN.',
        ],
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--capsule', required=True)
    p.add_argument('--controls', required=True)
    p.add_argument('--output', required=True)
    args = p.parse_args()
    capsule = json.loads(pathlib.Path(args.capsule).read_text())
    controls = json.loads(pathlib.Path(args.controls).read_text())
    identity_reread = capsule.get('probePurpose') not in D1_PROBE_PURPOSES
    reread = {'ok': False}
    def save(result):
        encoded = json.dumps(result, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
        if len(encoded) > 1024 ** 2:
            raise RuntimeError('Probe result exceeds bound')
        path = pathlib.Path(args.output)
        path.write_bytes(encoded)
        if identity_reread:
            observed = path.read_bytes()
            if observed != encoded or hashlib.sha256(observed).digest() != hashlib.sha256(encoded).digest():
                raise RuntimeError('authorized output reread mismatch')
            reread['ok'] = True
    result = run(capsule, controls, save, identity_reread)
    if identity_reread:
        result = dict(result)
        prod_probe = load_pinned('forensic_spatial_gpu_probe_rlimit', capsule_file(capsule, 'spatial_gpu_probe.py'))
        result['fileByteCap'] = prod_probe.write_rlimit_witness(args.output)
        ops = result['capacityProbe']['operations']
        ops['outputWrite'] = True
        ops['outputReread'] = bool(reread['ok'])
        ops['rlimit32MiB'] = result['fileByteCap']['rlimitFsize'] == prod_probe.FROZEN_MAX_FILE_BYTES
        result['capacityProbe']['operations'] = ops
        if not all(ops[key] is True for key in CAPACITY_PROBE_OPERATIONS):
            raise RuntimeError('capacity runtime probe operations are incomplete')
    save(result)
    if identity_reread and not reread['ok']:
        raise RuntimeError('authorized output reread did not run')


if __name__ == '__main__':
    main()
