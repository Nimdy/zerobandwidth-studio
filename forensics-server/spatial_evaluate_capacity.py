"""Characterization-aware spatial evaluate path for f5-capacity-d2/v1.

Retains spatial_child.evaluate_v2 as the frozen production bound (16..131072).
This module permits the admitted characterization cap and reuses evaluate math
from spatial_child / spatial_math. It does not edit spatial_child.py.
"""
import pathlib
import sys
import numpy as np
from PIL import Image
import spatial_capacity as capacity
import spatial_child

io = spatial_child.io
science = spatial_child.science
dataset_tools = spatial_child.dataset_tools
_open_gaussian_tensors = spatial_child._open_gaussian_tensors
photometric_status_v2 = spatial_child.photometric_status_v2
_mean = spatial_child._mean


def evaluate_capacity(request, paths, destination, max_gaussians):
    capacity.admit_allowlist(max_gaussians)
    params = request['parameters']
    render = io.read_json(paths[params['renderSha256']])
    policy = params['policy']
    if render['schema'] != 'forensic-spatial-render/v2' or render['datasetSha256'] != params['datasetSha256'] or render['label'] != 'reconstructed-synthesized-view':
        raise ValueError('v2 evaluation requires forensic-spatial-render/v2; v1 render/policy mixing is refused')
    if policy != {'version': 'spatial-evaluation-policy/v2', 'metrics': 'rgb-unit-range-v1+geometry-coverage-v2', 'regionGrid': 4}:
        raise ValueError('Unknown spatial metric policy')
    count = render['gaussianCount']
    capacity.require_capacity_gaussian_count(count, max_gaussians)
    if count <= capacity.PRODUCTION_MAX_GAUSSIANS:
        return spatial_child.evaluate_v2(request, paths, destination)
    return _evaluate_capacity_body(request, paths, destination, params, render, policy, count)


def _evaluate_capacity_body(request, paths, destination, params, render, policy, count):
    if 'coverageSha256' not in params or params['coverageSha256'] not in paths:
        raise ValueError('v2 evaluation requires the frozen coverage.json grant')
    if 'trainingSha256' not in params or params['trainingSha256'] not in paths:
        raise ValueError('v2 evaluation requires the frozen training.json grant')
    coverage = io.read_json(paths[params['coverageSha256']])
    training = io.read_json(paths[params['trainingSha256']])
    if coverage.get('schema') != 'forensic-spatial-coverage/v2':
        raise ValueError('v2 evaluation requires forensic-spatial-coverage/v2')
    if training.get('schema') != 'forensic-spatial-training/v1' or training.get('datasetSha256') != params['datasetSha256']:
        raise ValueError('v2 evaluation training identity differs')
    scope = training.get('scope')
    if scope not in (dataset_tools.SCOPE, dataset_tools.GENERATOR_SCOPE):
        raise ValueError('Unknown spatial claim scope')
    if render.get('stateSha256') not in paths:
        raise ValueError('v2 evaluation requires the parent-train Gaussian state')
    state = io.read_json(paths[render['stateSha256']])
    if state.get('schema') != 'forensic-gaussian-state/v2' or state.get('count') != count:
        raise ValueError('v2 evaluation requires forensic-gaussian-state/v2 tensors')
    arrays = _open_gaussian_tensors(paths, state, count)
    train_frames = training['frames']
    if not isinstance(train_frames, list) or len(train_frames) < 3:
        raise ValueError('v2 evaluation requires at least three TRAIN cameras')
    train_centers = np.array([frame['camera']['center'] for frame in train_frames], np.float64)
    train_cameras = [frame['camera'] for frame in train_frames]
    train_sizes = [(int(frame['width']), int(frame['height'])) for frame in train_frames]
    train_dirs = np.array([science.viewing_direction(frame['camera']) for frame in train_frames], np.float64)
    floater = science.floater_fraction(arrays['positions'], train_centers, coverage['focus'], coverage['sceneScale'])
    multi = science.multi_view_mean_fraction(arrays['positions'], train_cameras, train_sizes)
    needle = science.needle_ray_fraction(arrays['scales'], arrays['rotations'], train_dirs)
    coverage_by_id = {row['frameId']: row for row in coverage['perFrame']}
    if len(coverage_by_id) != len(coverage['perFrame']):
        raise ValueError('Frozen coverage.json repeats a frame identity')
    insufficient = any(row['coverageClass'] == 'insufficient' for row in coverage['perFrame'])
    targets = {target['frameId']: target for target in params['targets']}
    views = []
    per_view = []
    if len(targets) != len(params['targets']) or set(targets) != {v['frameId'] for v in render['views']} or any(v['split'] == 'counterfactual' for v in render['views']):
        raise ValueError('Evaluation requires exact observed target identities; counterfactuals have no observed truth')
    for i, view in enumerate(render['views']):
        target = targets[view['frameId']]
        w, h = view['width'], view['height']
        row = coverage_by_id.get(view['frameId'])
        if row is None or row['split'] != view['split']:
            raise ValueError('Frozen coverage.json does not contain this evaluation view')
        klass = row['coverageClass']
        source = io.image_rgb(paths[target['targetSha256']], w, h)
        prediction = io.image_rgb(paths[view['rgb']['sha256']], w, h)
        layers = io.load_arrays(paths[view['layers']['sha256']])
        if set(layers) != {'alpha', 'depth'} or any(a.dtype != np.float32 or a.shape != (h, w) for a in layers.values()):
            raise ValueError('Render layers disagree with exact view dimensions/types')
        result, residual, included = science.measure_images(source, prediction, target['masks'], policy['regionGrid'])
        localization = science.localize_residual(view['camera'], residual, included, layers['depth'], layers['alpha'], render['localizationCellSize'])
        prefix = f'view-{i:03d}'
        residual_path = destination / (prefix + '-residual.png')
        mask_path = destination / (prefix + '-mask.png')
        values_path = destination / (prefix + '-residual.npz')
        local_path = destination / (prefix + '-localization.json')
        heat = np.zeros((h, w, 3), np.uint8)
        heat[:, :, 0] = np.rint(np.clip(residual, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(heat).save(residual_path)
        Image.fromarray((included * 255).astype(np.uint8)).save(mask_path)
        np.savez_compressed(values_path, residual=residual.astype(np.float32))
        io.write_json(local_path, localization)
        supported = included & (layers['alpha'] >= science.SUPPORT_ALPHA) & (layers['depth'] > 0)
        supp = science.supported_fraction(layers['alpha'], layers['depth'], included)
        dmean = science.depth_rel_grad_mean(layers['depth'], supported)
        dp80 = science.depth_rel_grad_p80_ok(layers['depth'], supported)
        photo = photometric_status_v2(klass, result['included'], supp) if view['split'] != 'train' else None
        per_view.append({'frameId': view['frameId'], 'split': view['split'], 'coverageClass': klass, 'supportedFraction': supp, 'depthRelGradMean': dmean, 'depthRelGradP80Ok': dp80, 'photometricStatus': photo})
        views.append({'frameId': view['frameId'], 'split': view['split'], 'targetSha256': target['targetSha256'], 'predictionSha256': view['rgb']['sha256'], 'width': w, 'height': h, 'metrics': {key: result[key] for key in ('unmasked', 'included', 'excluded')}, 'regions': result['regions'], 'residual': io.blob(residual_path, 'image/png'), 'mask': io.blob(mask_path, 'image/png'), 'residualValues': io.blob(values_path, 'application/x-npz'), 'localization': io.blob(local_path, 'application/json'), 'coverageClass': klass})
    geometry = {
        'supportedFraction': _mean([row['supportedFraction'] for row in per_view]) or 0.0,
        'depthRelGradMean': _mean([row['depthRelGradMean'] for row in per_view]) or 0.0,
        'depthRelGradP80Ok': _mean([row['depthRelGradP80Ok'] for row in per_view]) or 0.0,
        'floaterFraction': float(floater),
        'multiViewMeanFraction': float(multi),
        'needleRayFraction': float(needle),
        'perView': per_view,
        'coverageGlobal': 'insufficient-parallax' if insufficient else 'ok',
        'elevationDiversity': float(coverage['elevationDiversity']),
        'baseline': float(coverage['baseline']),
        'sceneScale': float(coverage['sceneScale']),
        'staticSceneSupport': 'supported',
    }
    output = {
        'schema': 'forensic-spatial-evaluation/v2',
        'datasetSha256': params['datasetSha256'],
        'renderSha256': params['renderSha256'],
        'stateSha256': render['stateSha256'],
        'scope': scope,
        'policy': policy,
        'metricDefinitions': science.METRIC_SPEC,
        'datasetCounts': params['datasetCounts'],
        'gaussianCount': count,
        'localizationCellSize': render['localizationCellSize'],
        'geometryMetrics': geometry,
        'views': views,
        'limitations': list(training.get('limitations') or dataset_tools.LIMITATIONS) + [
            'Measurements compare encoded display RGB proxies, not native radiometric measurements.',
            'Residual heatmaps use fixed red intensity0..255 for residual0..1; raw float32 residuals are separately retained.',
            'coverageClass is copied from frozen coverage.json; this stage does not recompute the TRAIN hull.',
            'Geometry metrics use parent-train Gaussian tensors and TRAIN cameras from training.json.',
            'F5 is a spatial instrument and does not classify authenticity.',
            'Characterization evaluate bound is the admitted f5-capacity-d2/v1 maxGaussians.',
        ],
    }
    io.write_json(destination / 'evaluation.json', output)
    return output


def main():
    request = io.read_json(sys.argv[1], 4 * 1024 ** 2)
    destination = pathlib.Path(sys.argv[2])
    pairs = sys.argv[3:]
    if len(pairs) % 2:
        raise ValueError('Invalid closed child input map')
    paths = dict(zip(pairs[::2], pairs[1::2]))
    params = request['parameters']
    action = request['action']
    if action != 'spatial-evaluate':
        raise ValueError('capacity CPU child is evaluate-only; production spatial_child.py remains the frozen CPU entry')
    version = params.get('policy', {}).get('version')
    if version != 'spatial-evaluation-policy/v2':
        raise ValueError('capacity evaluate requires spatial-evaluation-policy/v2')
    max_gaussians = request.get('maxGaussians') or params.get('maxGaussians')
    if max_gaussians is None:
        raise ValueError('capacity evaluate requires admitted maxGaussians')
    evaluate_capacity(request, paths, destination, max_gaussians)


if __name__ == '__main__':
    main()
