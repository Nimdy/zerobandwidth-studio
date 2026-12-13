"""Limited gsplat oracle inside the existing governed candidate boundary.

The frozen reference is called twice without changing its inputs or output
objects. The observer adds shape/visibility checks and exact forward repeats.
No scene, download, compiler, queue owner or sandbox policy lives here.
"""
import copy
import json
import math
import re

PURPOSE = 'gsplat-bootstrap/v1'
SCHEMA = 'forensic-gsplat-bootstrap-probe/v1'
STAGE = 'gsplat-reference-complete'
QUALIFICATION = {'gsplatExecution': True, 'spatialTraining': False, 'heldOutEvaluation': False}
COMPARED = ['rendered-rgb-depth', 'alpha', 'projected-means']
IDENTITY_KEYS = {'schema', 'version', 'sourceCommit', 'wheelSha256',
                 'installedManifestSha256', 'prebuiltExtensionSha256'}


def require(value, message):
    if not value:
        raise ValueError(message)


def same(left, right):
    return json.dumps(left, sort_keys=True, separators=(',', ':'), allow_nan=False) == json.dumps(right, sort_keys=True, separators=(',', ':'), allow_nan=False)


def identity(capsule):
    value = capsule.get('gsplatIdentity')
    require(isinstance(value, dict) and set(value) == IDENTITY_KEYS, 'Pinned gsplat identity is incomplete')
    require(value['schema'] == 'forensic-gsplat-identity/v1' and value['version'] == '1.6.0', 'Pinned gsplat version differs')
    require(isinstance(value['sourceCommit'], str) and re.fullmatch('[a-f0-9]{40}', value['sourceCommit']), 'Pinned gsplat source commit is missing')
    for key in ('wheelSha256', 'installedManifestSha256', 'prebuiltExtensionSha256'):
        require(isinstance(value[key], str) and re.fullmatch('[a-f0-9]{64}', value[key]), 'Pinned gsplat artifact identity is missing')
    require(value['prebuiltExtensionSha256'] == capsule['prebuiltExtension']['sha256'], 'Pinned gsplat extension identities disagree')
    return value


class RasterObserver:
    """Forward the exact callable/objects; retain only four tiny CPU snapshots."""
    def __init__(self, torch, rasterization):
        self.torch = torch
        self.rasterization = rasterization
        self.run_index = 0
        self.rows = []
        self.snapshots = [[], []]

    def __call__(self, *args, **kwargs):
        result = self.rasterization(*args, **kwargs)
        require(isinstance(result, tuple) and len(result) == 3, 'Unexpected gsplat raster return')
        rendered, alpha, info = result
        require(isinstance(info, dict) and 'means2d' in info, 'Projected coordinates are missing')
        means = info['means2d']
        shapes = [list(x.shape) for x in (rendered, alpha, means)]
        require(shapes == [[1, 32, 32, 4], [1, 32, 32, 1], [1, 1, 2]], 'Gsplat oracle output dimensions differ')
        require(all(str(x.device) == 'cuda:0' for x in (rendered, alpha, means)), 'Gsplat oracle used another device')
        self.torch.cuda.synchronize()
        snapshots = tuple(x.detach().cpu().clone() for x in (rendered, alpha, means))
        require(all(bool(self.torch.isfinite(x).all()) for x in snapshots), 'Gsplat oracle has nonfinite values')
        rgbd, weights, projected = snapshots
        minimum, maximum = float(weights.min()), float(weights.max())
        covered = int((weights > .05).sum())
        require(0 <= minimum <= maximum <= 1 and 0 < covered <= 1024, 'Known visible Gaussian has invalid alpha coverage')
        case_index = len(self.snapshots[self.run_index])
        require(case_index < 2, 'Frozen oracle emitted an unexpected camera')
        self.snapshots[self.run_index].append(snapshots)
        self.rows.append({'runIndex': self.run_index, 'caseIndex': case_index,
            'renderShape': shapes[0], 'alphaShape': shapes[1], 'means2dShape': shapes[2],
            'device': 'cuda:0', 'finite': True, 'alphaMin': minimum, 'alphaMax': maximum,
            'coveredPixels': covered, 'projectedPixel': projected.reshape(-1, 2)[0].tolist()})
        return result

    def repeatability(self):
        require([len(x) for x in self.snapshots] == [2, 2], 'Both frozen camera cases must repeat')
        rows = []
        for case_index, (first, second) in enumerate(zip(*self.snapshots)):
            differences = [float((left - right).abs().max()) for left, right in zip(first, second)]
            exact = all(bool(self.torch.equal(left, right)) for left, right in zip(first, second))
            rows.append({'caseIndex': case_index, 'maxRenderedDifference': differences[0],
                'maxAlphaDifference': differences[1], 'maxProjectionDifference': differences[2], 'exact': exact})
        proof = {'schema': 'forensic-gsplat-oracle-repeatability/v1', 'runs': 2,
            'absoluteTolerance': 0, 'compared': COMPARED, 'cases': rows,
            'pass': all(row['exact'] and all(row[key] == 0 for key in ('maxRenderedDifference', 'maxAlphaDifference', 'maxProjectionDifference')) for row in rows)}
        require(proof['pass'], 'Tiny gsplat forward oracle is not exactly repeatable')
        return proof


def run(capsule, controls, checkpoint=None):
    require(capsule.get('probePurpose') == PURPOSE, 'Capsule does not authorize limited gsplat execution')
    pinned = identity(capsule)
    import spatial_gpu_probe as helper
    original_loader = helper.load_pinned
    captured = {}
    loaded = []

    def observed_loader(name, record):
        require(name == 'forensic_gpu_reference_probe' and same(record, capsule['referenceProbe']), 'Unexpected reference probe identity')
        module = original_loader(name, record)
        original_run = module.run_probe
        loaded.append((module, original_run))

        def repeated_reference():
            import importlib.metadata
            import torch
            import gsplat
            require(importlib.metadata.version('gsplat') == pinned['version'], 'Installed gsplat version differs')
            require(torch.__version__ == capsule['torchVersion'] and torch.version.cuda == capsule['cudaVersion'], 'Pinned Torch/CUDA version differs')
            original_rasterization = gsplat.rasterization
            observer = RasterObserver(torch, original_rasterization)
            gsplat.rasterization = observer
            try:
                first = original_run()
                require(first.get('success') is True, 'First frozen reference oracle failed')
                observer.run_index = 1
                second = original_run()
                require(second.get('success') is True, 'Repeated frozen reference oracle failed')
                device_count = torch.cuda.device_count()
                require(device_count == 1, 'Gsplat observed another CUDA device count')
                torch.cuda.synchronize()
                captured.update(reference=first, repeated=second, observations=observer.rows,
                                cuda={'deviceCount': device_count, 'synchronized': True},
                                repeatability=observer.repeatability())
                return first
            finally:
                gsplat.rasterization = original_rasterization
        module.run_probe = repeated_reference
        return module

    def progress(value):
        if checkpoint:
            checkpoint({**value, 'schema': SCHEMA, 'purpose': PURPOSE,
                        'gsplatIdentity': copy.deepcopy(pinned), 'qualification': {**QUALIFICATION, 'gsplatExecution': False}})

    helper.load_pinned = observed_loader
    try:
        result = helper.run(capsule, controls, progress)
    finally:
        helper.load_pinned = original_loader
        for module, original_run in loaded:
            module.run_probe = original_run
    require(captured and result.get('success') is True, 'Gsplat reference was not executed')
    result.update(schema=SCHEMA, purpose=PURPOSE, stage=STAGE, cuda=captured['cuda'],
        gsplatIdentity=copy.deepcopy(pinned), qualification=copy.deepcopy(QUALIFICATION),
        oracle={'schema': 'forensic-gsplat-oracle/v1', 'fixture': 'frozen-two-camera-single-gaussian/v1',
            'referenceProbeSha256': capsule['referenceProbe']['sha256'],
            'renderObservations': captured['observations'], 'repeatedReference': captured['repeated'],
            'repeatability': captured['repeatability']})
    result['runtime']['gsplat'] = pinned['version']
    result['limitations'] += ['Only two fixed single-Gaussian controls were repeated, in one process and one governed attempt.',
        'Exact forward-output repeatability does not assert gradient or scene-training determinism.',
        'This limited gsplat proof does not activate training or qualify reconstruction quality.']
    return result


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def validate(proof, capsule):
    """Host-side receipt validation; never called from the GPU child."""
    from spatial_gpu_runtime import validate_probe
    pinned = identity(capsule)
    require(isinstance(proof, dict) and set(proof) == {'schema', 'purpose', 'stage', 'success', 'checks', 'entropy',
        'reference', 'denialControls', 'runtime', 'limitations', 'gsplatIdentity', 'qualification', 'oracle', 'cuda'}, 'Gsplat proof fields differ')
    require(proof['schema'] == SCHEMA and proof['purpose'] == PURPOSE and proof['stage'] == STAGE and proof['success'] is True, 'Gsplat proof is incomplete')
    require(same(proof['gsplatIdentity'], pinned) and same(proof['qualification'], QUALIFICATION), 'Gsplat proof identity or scope differs')
    base = copy.deepcopy(proof)
    require(same(proof['cuda'], {'deviceCount': 1, 'synchronized': True}), 'Gsplat CUDA context evidence differs')
    for key in ('purpose', 'stage', 'gsplatIdentity', 'qualification', 'oracle', 'cuda'):
        del base[key]
    base['schema'] = 'forensic-gpu-probe/v1'
    require(base['runtime'].pop('gsplat') == pinned['version'], 'Observed gsplat version differs')
    require(base['runtime']['torch'] == capsule['torchVersion'] and base['runtime']['cuda'] == capsule['cudaVersion'] and base['runtime']['deviceName'] == 'NVIDIA GB10', 'Gsplat runtime version/device differs')
    validate_probe(base, capsule)
    oracle = proof['oracle']
    require(isinstance(oracle, dict) and set(oracle) == {'schema', 'fixture', 'referenceProbeSha256', 'renderObservations', 'repeatedReference', 'repeatability'}, 'Gsplat oracle fields differ')
    require(oracle['schema'] == 'forensic-gsplat-oracle/v1' and oracle['fixture'] == 'frozen-two-camera-single-gaussian/v1' and oracle['referenceProbeSha256'] == capsule['referenceProbe']['sha256'], 'Frozen oracle identity differs')
    references = [proof['reference'], oracle['repeatedReference']]
    for reference in references:
        require(isinstance(reference, dict) and reference.get('schema') == 'forensic-spatial-reference-probe/v1' and reference.get('success') is True and reference.get('errors') == [], 'Frozen reference result is incomplete')
        require(reference.get('projectionTolerancePx') == 1e-4 and reference.get('pixelCenterCentroidTolerancePx') == .03 and reference.get('expectedDepthTolerance') == 1e-4, 'Frozen oracle tolerance changed')
        require(isinstance(reference.get('cases'), list) and len(reference['cases']) == 2, 'Frozen reference cameras are missing')
        for case_index, case in enumerate(reference['cases']):
            require(case['angleRadians'] == (0., .37)[case_index] and case['center'] == ([0., 0., 0.], [1.2, -.4, .7])[case_index], 'Frozen reference camera changed')
            require(case['finite'] is True and case['adamFirstStepFinite'] is True, 'Reference numerics failed')
            for key, limit in (('projectionErrorPx', 1e-4), ('centroidErrorPx', .03), ('expectedDepthError', 1e-4)):
                require(finite(case[key]) and 0 <= case[key] <= limit, 'Reference numerical tolerance failed')
            require(case['expectedPixel'] == [17.6, 15.2] and type(case['coveredPixels']) is int and 0 < case['coveredPixels'] <= 1024, 'Reference projection/visibility differs')
            for key, limit in (('referenceMeanPixel', 1e-4), ('alphaCentroidPixel', .03)):
                point = case[key]
                require(isinstance(point, list) and len(point) == 2 and all(finite(v) for v in point), 'Reference pixel measurement is unavailable')
                require(math.dist(point, [17.6, 15.2]) <= limit, 'Reference pixel measurement exceeds its frozen tolerance')
            for name in ('positions', 'rotations', 'scales', 'opacities', 'colors'):
                gradient = case['gradients'][name]
                require(gradient['finite'] is True and finite(gradient['norm']) and gradient['norm'] >= 0, 'Reference gradient is unavailable')
            require(all(case['gradients'][name]['norm'] > 0 for name in ('positions', 'colors', 'opacities')), 'Required reference gradient is zero')
    rows = oracle['renderObservations']
    require(isinstance(rows, list) and len(rows) == 4, 'Observed repeated renders are missing')
    for ordinal, row in enumerate(rows):
        require(set(row) == {'runIndex', 'caseIndex', 'renderShape', 'alphaShape', 'means2dShape', 'device', 'finite', 'alphaMin', 'alphaMax', 'coveredPixels', 'projectedPixel'}, 'Observed raster fields differ')
        run_index, case_index = divmod(ordinal, 2)
        require(type(row['runIndex']) is int and type(row['caseIndex']) is int and row['runIndex'] == run_index and row['caseIndex'] == case_index, 'Observed raster ordering differs')
        require(same([row['renderShape'], row['alphaShape'], row['means2dShape']], [[1, 32, 32, 4], [1, 32, 32, 1], [1, 1, 2]]) and row['device'] == 'cuda:0' and row['finite'] is True, 'Observed output shape/device/finiteness differs')
        require(finite(row['alphaMin']) and finite(row['alphaMax']) and 0 <= row['alphaMin'] <= row['alphaMax'] <= 1, 'Observed alpha is invalid')
        case = references[run_index]['cases'][case_index]
        require(type(row['coveredPixels']) is int and row['coveredPixels'] == case['coveredPixels'], 'Observed visibility differs from the reference')
        require(isinstance(row['projectedPixel'], list) and len(row['projectedPixel']) == 2 and all(finite(v) for v in row['projectedPixel']) and same(row['projectedPixel'], case['referenceMeanPixel']), 'Observed projected coordinates differ')
    repeat = oracle['repeatability']
    require(isinstance(repeat, dict) and set(repeat) == {'schema', 'runs', 'absoluteTolerance', 'compared', 'cases', 'pass'}, 'Repeat proof fields differ')
    require(repeat['schema'] == 'forensic-gsplat-oracle-repeatability/v1' and type(repeat['runs']) is int and repeat['runs'] == 2 and type(repeat['absoluteTolerance']) is int and repeat['absoluteTolerance'] == 0 and same(repeat['compared'], COMPARED) and repeat['pass'] is True, 'Exact repeat policy changed')
    require(isinstance(repeat['cases'], list) and len(repeat['cases']) == 2, 'Repeated camera comparisons are missing')
    for ordinal, row in enumerate(repeat['cases']):
        require(set(row) == {'caseIndex', 'maxRenderedDifference', 'maxAlphaDifference', 'maxProjectionDifference', 'exact'} and type(row['caseIndex']) is int and row['caseIndex'] == ordinal and row['exact'] is True, 'Repeat comparison identity differs')
        require(all(finite(row[key]) and row[key] == 0 for key in ('maxRenderedDifference', 'maxAlphaDifference', 'maxProjectionDifference')), 'Forward outputs changed between repeated controls')
