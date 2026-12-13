"""Characterization GPU child for f5-capacity-d2/v1.

Production spatial_gpu_child.py is unchanged: render_v2/render_v3 stay <=131072.
This module admits the selected characterization maxGaussians for train/render
state counts. It is not the provisioned production GPU script.

GPU children launch as python -I -B {script}. Isolated mode omits the script
directory from sys.path, so this child loads co-located capsule helpers the
same way frozen spatial_gpu_child.py does (spec_from_file_location from
Path(__file__).parent) and the repaired probe does (hash/size fail-closed).
It does not prepend sys.path, does not use PYTHONPATH, and does not disable -I.
"""
import hashlib
import importlib.util
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
# Frozen production and characterization helpers. spatial_gpu_runtime.py is
# loaded from HERE without a compiled-in hash because it also pins this
# child's SHA; pinning both files at each other cannot close. The probe
# hash-pins spatial_gpu_runtime.py.
PINNED_HELPERS = (
    ('protocol', 'protocol.py', '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31'),
    ('spatial_policy', 'spatial_policy.py', 'c82f148c84809b9778c683c7b6cb34da82e6cfc49cf744de1027992c30747ca7'),
    ('spatial_io', 'spatial_io.py', '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2'),
    ('spatial_math', 'spatial_math.py', '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c'),
    ('spatial_dataset', 'spatial_dataset.py', '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a'),
    ('spatial_train_v2', 'spatial_train_v2.py', 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'),
    ('spatial_train_v3', 'spatial_train_v3.py', 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'),
    ('spatial_gpu_runtime', 'spatial_gpu_runtime.py', None),
    ('spatial_gpu_child', 'spatial_gpu_child.py', 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'),
    ('spatial_capacity', 'spatial_capacity.py', '85592fd1f9e0fd204bcaca783056bb95b250f623d514b9a3de37df1eb6f1ebbc'),
)


def _load_pinned(name, filename, expected_sha256):
    path = HERE / filename
    if path.is_symlink() or not path.is_file():
        raise RuntimeError('Pinned %s path missing' % filename)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    size = path.stat().st_size
    if size <= 0:
        raise RuntimeError('Pinned %s is empty' % filename)
    if expected_sha256 is not None and digest != expected_sha256:
        raise RuntimeError('Pinned %s hash differs' % filename)
    if name in sys.modules:
        existing = sys.modules[name]
        existing_path = pathlib.Path(getattr(existing, '__file__', '') or '')
        if not existing_path or existing_path.resolve() != path.resolve():
            raise RuntimeError('sys.modules %s is not the capsule file' % name)
        return existing
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError('Pinned %s has no loader' % name)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def bootstrap_here_modules():
    """Load characterization helpers from exact sibling paths. No sys.path edits."""
    path_before = list(sys.path)
    loaded = {}
    for name, filename, expected_sha in PINNED_HELPERS:
        loaded[name] = _load_pinned(name, filename, expected_sha)
    if list(sys.path) != path_before:
        raise RuntimeError('characterization child must not broaden sys.path')
    return loaded


_BOOTSTRAP = bootstrap_here_modules()
import numpy as np
from PIL import Image
capacity = _BOOTSTRAP['spatial_capacity']
prod = _BOOTSTRAP['spatial_gpu_child']
# Production child.module() reloads v2/v3 into sys.modules after PINNED_HELPERS
# hashed them. Patch the helper train_v3 actually calls.
v3 = prod.v3

io = prod.io
v2 = prod.v2
dataset_tools = prod.dataset_tools
LIMITATIONS_V3 = prod.LIMITATIONS_V3
raster_v2 = prod.raster_v2
snapshot_v3 = prod.snapshot_v3
setup = prod.setup


def _patch_v3_bounds(max_gaussians):
    saved_policy = v3.require_v3_policy
    saved_shapes = v3.require_v3_parameter_shapes

    def require_policy(policy):
        capacity.admit_capacity_policy(policy)

    def require_shapes(arrays, n):
        capacity.require_capacity_parameter_shapes(arrays, n, max_gaussians)

    v3.require_v3_policy = require_policy
    v3.require_v3_parameter_shapes = require_shapes
    return saved_policy, saved_shapes


def _restore_v3_bounds(saved_policy, saved_shapes):
    v3.require_v3_policy = saved_policy
    v3.require_v3_parameter_shapes = saved_shapes


def train_capacity(request, paths, destination, torch, gsplat, identity):
    params = request['parameters']
    policy = params['policy']
    if params.get('recipeId', request.get('recipeId')) != capacity.RECIPE_ID:
        raise ValueError('capacity train requires recipeId f5-capacity-d2/v1')
    capacity.admit_capacity_policy(policy)
    capacity.admit_execution(policy['maxGaussians'])
    saved = _patch_v3_bounds(policy['maxGaussians'])
    try:
        return prod.train_v3(request, paths, destination, torch, gsplat, identity)
    finally:
        _restore_v3_bounds(*saved)


def render_capacity(request, paths, destination, torch, gsplat, identity):
    params = request['parameters']
    state = io.read_json(paths[params['stateSha256']])
    policy = params['policy']
    max_gaussians = request.get('maxGaussians') or params.get('maxGaussians')
    if max_gaussians is None:
        raise ValueError('capacity render requires admitted maxGaussians')
    capacity.admit_allowlist(max_gaussians)
    if state['schema'] != 'forensic-gaussian-state/v2' or state['datasetSha256'] != params['datasetSha256'] or state['shDegree'] != 0 or state['quaternionOrder'] != 'wxyz':
        raise ValueError('Unsupported normalized Gaussian state')
    contract = state['rasterContract']
    if contract.get('near') != 0.01 or contract.get('far') != 1e10 or contract.get('shDegree') != 0 or contract.get('policyVersion') != 'gaussian-train-policy/v3':
        raise ValueError('unsupported v3 raster contract')
    v3.require_background(policy['background'], contract['background'])
    if set(paths) != {params['stateSha256'], state['tensors']['sha256']}:
        raise ValueError('Prediction may read only normalized scene state; no source images')
    arrays = io.load_arrays(paths[state['tensors']['sha256']])
    count = state['count']
    capacity.require_capacity_gaussian_count(count, max_gaussians)
    shapes = {'positions': (count, 3), 'scales': (count, 3), 'rotations': (count, 4), 'opacities': (count,), 'colors': (count, 3)}
    if set(arrays) != set(shapes) or any(a.shape != shapes[k] or a.dtype != np.float32 for k, a in arrays.items()):
        raise ValueError('Normalized Gaussian tensor dimensions/types exceed profile')
    if np.any(arrays['scales'] <= 0) or np.any((arrays['opacities'] < 0) | (arrays['opacities'] > 1)) or np.any((arrays['colors'] < 0) | (arrays['colors'] > 1)) or not np.allclose(np.linalg.norm(arrays['rotations'], axis=1), 1, atol=1e-4):
        raise ValueError('Invalid normalized Gaussian scales/rotation/opacity/color')
    tensors = {k: torch.tensor(value, device='cuda') for k, value in arrays.items()}
    views = []
    with torch.no_grad():
        sh0 = ((tensors['colors'] - .5) / v3.SH_C0)[:, None, :]
        shN = torch.zeros((count, 0, 3), device='cuda', dtype=torch.float32)
        colors = torch.cat([sh0, shN], dim=1)
        for index, view in enumerate(params['views']):
            prediction, alpha, _ = raster_v2(torch, gsplat, tensors['positions'], tensors['rotations'], tensors['scales'], tensors['opacities'], colors, view['camera'], view['width'], view['height'], policy['background'], 0, True)
            if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):
                raise ValueError('Non-finite reference rasterization')
            rgb = np.rint(np.clip(prediction[0, :, :, :3].cpu().numpy(), 0, 1) * 255).astype(np.uint8)
            png = destination / f'view-{index:03d}.png'
            Image.fromarray(rgb).save(png)
            layers = destination / f'view-{index:03d}-layers.npz'
            np.savez_compressed(layers, alpha=alpha[0, :, :, 0].cpu().numpy().astype(np.float32), depth=prediction[0, :, :, 3].cpu().numpy().astype(np.float32))
            views.append({**view, 'rgb': io.blob(png, 'image/png'), 'layers': io.blob(layers, 'application/x-npz')})
    output = {
        'schema': 'forensic-spatial-render/v2',
        'datasetSha256': params['datasetSha256'],
        'stateSha256': params['stateSha256'],
        'scope': dataset_tools.SCOPE,
        'label': 'reconstructed-synthesized-view',
        'policy': policy,
        'renderer': {k: identity[k] for k in ('name', 'version', 'implementationSha256')},
        'gaussianCount': count,
        'localizationCellSize': state['localizationCellSize'],
        'views': views,
        'rasterContract': contract,
        'limitations': LIMITATIONS_V3 + [
            'Every RGB image here is a synthesized analytical derivative, including renders from observed cameras.',
            'Depth is alpha-weighted expected camera-Z from the tested model; unseen regions and transparency are not established observations.',
            'Characterization render bound is the admitted f5-capacity-d2/v1 maxGaussians.',
        ],
    }
    io.write_json(destination / 'render.json', output)
    return output


def main():
    if len(sys.argv) < 3:
        raise ValueError('capacity GPU child requires request and destination')
    request = io.read_json(sys.argv[1], 4 * 1024 ** 2)
    destination = pathlib.Path(sys.argv[2])
    pairs = sys.argv[3:]
    if len(pairs) % 2:
        raise ValueError('Malformed closed input map')
    paths = dict(zip(pairs[::2], pairs[1::2]))
    torch, gsplat, identity = setup(request)
    params = request['parameters']
    if request.get('recipeId', params.get('recipeId')) != capacity.RECIPE_ID:
        raise ValueError('capacity GPU child requires recipeId f5-capacity-d2/v1')
    if request['action'] == 'gaussian-train':
        version = params['policy']['version']
        if version != 'gaussian-train-policy/v3':
            raise ValueError('capacity train requires gaussian-train-policy/v3')
        train_capacity(request, paths, destination, torch, gsplat, identity)
    elif request['action'] == 'spatial-render':
        render_capacity(request, paths, destination, torch, gsplat, identity)
    else:
        raise ValueError('Unregistered characterization GPU action')


if __name__ == '__main__':
    main()
