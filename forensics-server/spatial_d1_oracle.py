"""D1: bounded, observational first-step oracle for the failed frozen F5 recipe.

This is a separate research executable. It never trains a new scene, changes a
kernel, enables deterministic settings, or changes the historical recipe.
Only a source-bound governed capsule may call ``run``. Every retained tensor is
losslessly content-addressed; repeated content references the same NPZ member.
"""
import hashlib
import importlib.util
import io
import itertools
import json
import pathlib
import sys

import numpy as np

VERSION = 'forensic-spatial-d1/v1'
CONTROLS = ['full-first-step', 'fixed-native-backward', 'fixed-gradient-adam',
            'native-raster-single-warp', 'native-raster-multiple-warps']
REPETITIONS = 10
REPORT_MAX = 1024 ** 2
TENSORS_MAX = 32 * 1024 ** 2
RAW_MAX = 192 * 1024 ** 2
GROUPS = ('positions', 'logScales', 'rotations', 'opacityLogits', 'colorLogits')
NATIVE = ('rasterize_to_pixels_3dgs_bwd', 'projection_ewa_3dgs_fused_bwd')
SOURCE_PINS = {
    'spatial_gpu_child.py': 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5',
    'gsplat/cuda/_wrapper.py': '940fb323a12e71ec4263f3e33cc4ce5aaa7b2e1b901efc8261eb9650273abadd',
    'gsplat/rendering.py': 'c6318ba036938d9391c1733caa14ad3fb394223a06a0b4a6af98782e54596a9f',
}
KERNEL_SOURCE_EVIDENCE = {
    'sourceCommit': '512d366b67073d77ca099ede742683c165dfc23b',
    'rasterBackward': {
        'path': 'gsplat/cuda/csrc/RasterizeToPixels3DGSSerialBatchBwd.cu',
        'sha256': '00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e',
        'warpReductionLines': [285, 292], 'atomicAccumulationLines': [293, 319],
        'blockGeometryLine': 364},
    'projectionBackward': {
        'path': 'gsplat/cuda/csrc/ProjectionEWA3DGSFused.cu',
        'sha256': 'ff00a36c40813fbf7e2aa39c1a8c84378334b2e7282a09a4e3114aeae3e04ce0'},
    'scope': 'Pinned upstream source evidence; installed native extension identity is recorded separately, not rebuilt or modified.'}


def require(value, message):
    if not value:
        raise ValueError('D1: ' + message)


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def load_child():
    path = pathlib.Path(__file__).with_name('spatial_gpu_child.py')
    require(hashlib.sha256(path.read_bytes()).hexdigest() == SOURCE_PINS[path.name], 'frozen child source drift')
    spec = importlib.util.spec_from_file_location('spatial_d1_frozen_child', path)
    child = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(child)
    return child


def validate_request(request):
    require(set(request) == {'action', 'gpuBudgetBytes', 'parameters'}, 'request fields differ')
    require(request['action'] == 'spatial-d1-oracle' and request['gpuBudgetBytes'] == 8589934592,
            'action or unchanged GPU budget differs')
    p = request['parameters']
    require(set(p) == {'version', 'initialSha256', 'trainingSha256', 'historySha256',
                      'firstFrameId', 'repetitions', 'seed', 'controls'}, 'parameter fields differ')
    require(p['version'] == VERSION and type(p['repetitions']) is int and p['repetitions'] == 10
            and type(p['seed']) is int and p['seed'] == 7 and p['controls'] == CONTROLS,
            'frozen D1 design differs')
    for name in ('initialSha256', 'trainingSha256', 'historySha256'):
        require(isinstance(p[name], str) and len(p[name]) == 64
                and all(c in '0123456789abcdef' for c in p[name]), 'malformed input identity')
    return p


class TensorArchive:
    def __init__(self, torch):
        self.torch = torch
        self.arrays = {}
        self.by_content = {}
        self.raw_bytes = 0

    def array(self, value, *, stride=None, device='cpu'):
        a = np.asarray(value)
        require(a.dtype.kind in 'biuf' and a.ndim <= 5, 'unsupported tensor representation')
        a = a.copy(order='C')
        raw = a.tobytes()
        sha = hashlib.sha256(raw).hexdigest()
        identity = (a.dtype.str, a.shape, sha)
        if identity not in self.by_content:
            require(self.raw_bytes + len(raw) <= RAW_MAX, 'raw retained tensor budget exceeded; no truncation')
            key = 't%05d' % len(self.arrays)
            self.arrays[key] = a.copy()
            self.by_content[identity] = key
            self.raw_bytes += len(raw)
        key = self.by_content[identity]
        return {'tensor': key, 'sha256': sha, 'dtype': a.dtype.str, 'shape': list(a.shape),
                'stride': list(stride) if stride is not None else None, 'device': device,
                'finite': bool(np.isfinite(a).all()), 'nonfiniteCount': int((~np.isfinite(a)).sum())}

    def capture(self, value):
        if self.torch.is_tensor(value):
            return self.array(value.detach().cpu().contiguous().numpy(),
                              stride=value.stride(), device=str(value.device))
        if isinstance(value, np.ndarray):
            return self.array(value)
        if isinstance(value, dict):
            return {str(k): self.capture(v) for k, v in value.items()}
        if isinstance(value, (tuple, list)):
            return [self.capture(v) for v in value]
        if value is None or type(value) in (bool, int, float, str):
            encoded(value)
            return value
        # The frozen native projection takes a pybind11 CameraModelType enum.
        require(type(value).__name__ == 'CameraModelType', 'unsupported native scalar type: ' + type(value).__name__)
        return {'nativeEnum': type(value).__name__, 'value': int(value)}

    def finite(self, record):
        if isinstance(record, dict):
            if 'tensor' in record:
                return record['finite']
            return all(self.finite(v) for v in record.values())
        return not isinstance(record, list) or all(self.finite(v) for v in record)

    def bytes(self):
        target = io.BytesIO()
        np.savez_compressed(target, **self.arrays)
        raw = target.getvalue()
        require(len(raw) <= TENSORS_MAX, 'NPZ budget exceeded; no truncation')
        return raw

    def differences(self, baseline, current, prefix=''):
        rows = []
        if isinstance(baseline, dict) and 'tensor' in baseline:
            require(all(baseline[k] == current[k] for k in ('dtype', 'shape', 'stride', 'device')),
                    'compared tensor structure differs')
            a, b = self.arrays[baseline['tensor']], self.arrays[current['tensor']]
            same = baseline['sha256'] == current['sha256']
            finite = np.isfinite(a) & np.isfinite(b)
            d = np.abs(a.astype(np.float64) - b.astype(np.float64)) if finite.all() else None
            rows.append({'path': prefix, 'exact': same,
                         'changedElements': int(np.count_nonzero(a != b)) if finite.all() else None,
                         'maxAbs': float(d.max()) if d is not None and d.size else None,
                         'nonfiniteInput': not bool(finite.all())})
        elif isinstance(baseline, dict):
            require(set(baseline) == set(current), 'compared mapping fields differ')
            for key in baseline:
                rows.extend(self.differences(baseline[key], current[key], prefix + '/' + key))
        elif isinstance(baseline, list):
            require(len(baseline) == len(current), 'compared sequence lengths differ')
            for index, (a, b) in enumerate(zip(baseline, current)):
                rows.extend(self.differences(a, b, prefix + '/' + str(index)))
        else:
            require(baseline == current, 'compared non-tensor native argument differs')
        return rows


def clone_tree(torch, value):
    if torch.is_tensor(value):
        result = value.detach().clone(memory_format=torch.preserve_format)
        require(result.shape == value.shape and result.stride() == value.stride(), 'native clone changed layout')
        return result
    if isinstance(value, tuple):
        return tuple(clone_tree(torch, x) for x in value)
    if isinstance(value, list):
        return [clone_tree(torch, x) for x in value]
    if isinstance(value, dict):
        return {k: clone_tree(torch, v) for k, v in value.items()}
    return value


class NativeObserver:
    """Observe registered Python backward boundaries; execute original ops once."""
    def __init__(self, torch, wrapper, archive):
        self.torch, self.wrapper, self.archive = torch, wrapper, archive
        self.original = wrapper._make_lazy_cuda_func
        self.calls = []
        self.frozen = {}

    def __enter__(self):
        def factory(name):
            original = self.original(name)
            if name not in NATIVE:
                return original
            def observed(*args, **kwargs):
                require(not kwargs, 'native backward unexpectedly used keyword arguments')
                self.torch.cuda.synchronize()
                before = self.archive.capture(args)
                if name not in self.frozen:
                    self.frozen[name] = clone_tree(self.torch, args)
                result = original(*args)
                self.torch.cuda.synchronize()
                after = self.archive.capture(args)
                require(before == after, 'native backward mutated its inputs')
                output = self.archive.capture(result)
                require(self.archive.finite(output), 'nonfinite native backward output')
                self.calls.append({'op': name, 'inputs': before, 'outputs': output,
                                   'inputsUnchanged': True})
                return result
            return observed
        self.wrapper._make_lazy_cuda_func = factory
        return self

    def __exit__(self, *args):
        self.wrapper._make_lazy_cuda_func = self.original


def parameters_and_adam(torch, initial, policy):
    parameters = {k: torch.nn.Parameter(torch.tensor(initial[k], device='cuda')) for k in GROUPS}
    optimizer = torch.optim.Adam([{'params': [parameters[k]], 'name': k} for k in GROUPS],
                                 lr=policy['learningRate'], betas=(.9, .999), eps=1e-8,
                                 weight_decay=0, foreach=False, fused=False)
    require(len(optimizer.state) == 0, 'Adam initial state is not lazy-empty')
    return parameters, optimizer


def normative_gradients(initial):
    """Same exact binary32 control in every independent process, before GPU use."""
    return {name: (((np.arange(initial[name].size, dtype=np.int64) + family * 17) % 257 - 128)
                   .astype(np.float32) / np.float32(1048576)).reshape(initial[name].shape)
            for family, name in enumerate(GROUPS)}


def normative_projection_inputs(torch, args):
    require(len(args) == 18, 'native projection backward signature differs')
    result = list(args)
    for position in (13, 14, 15, 16):
        if args[position] is not None:
            shape = tuple(args[position].shape)
            values = ((np.arange(int(np.prod(shape)), dtype=np.int64) + position * 17) % 257 - 128).astype(np.float32)
            values = (values / np.float32(1048576)).reshape(shape)
            result[position] = torch.tensor(values, device=args[position].device)
    return tuple(result)


def adam_state(parameters, optimizer):
    return {k: {name: value for name, value in optimizer.state[p].items()}
            for k, p in parameters.items() if p in optimizer.state}


def apply_constraints(torch, parameters):
    with torch.no_grad():
        parameters['logScales'].clamp_(-12, 8)
        parameters['opacityLogits'].clamp_(-12, 12)
        parameters['colorLogits'].clamp_(-12, 12)
        parameters['rotations'].copy_(torch.nn.functional.normalize(parameters['rotations'], dim=-1))


def defined_projection_metadata(metadata):
    """Preserve raw storage elsewhere; compare only documented valid projections."""
    radii = metadata['radii']
    active = (radii > 0).all(dim=-1)
    result = dict(metadata)
    for name in ('means2d', 'depths', 'conics', 'opacities'):
        if name in result and result[name] is not None:
            result[name] = result[name][active]
    result['projectionValid'] = active
    return result


def repeat_native(torch, observer, archive, name, frozen_args, repeats=10):
    # Reuse the exact frozen objects, layouts and pointers; mutation is forbidden.
    args = clone_tree(torch, frozen_args)
    baseline = archive.capture(args)
    rows = []
    fn = observer.original(name)
    for index in range(repeats):
        torch.cuda.synchronize()
        before = archive.capture(args)
        require(before == baseline, 'fixed native inputs changed before replay')
        with torch.no_grad():
            output = fn(*args)
        torch.cuda.synchronize()
        after = archive.capture(args)
        require(before == after, 'fixed native inputs mutated during replay')
        record = archive.capture(output)
        require(archive.finite(record), 'fixed native replay produced nonfinite gradients')
        rows.append({'repetition': index, 'inputDigestBefore': digest(before),
                     'inputDigestAfter': digest(after), 'outputs': record})
    return {'op': name, 'inputs': baseline, 'repetitions': rows,
            'comparisonsToFirst': [archive.differences(rows[0]['outputs'], row['outputs']) for row in rows]}


def permutation_evidence(archive, isolated, combined):
    """Exact float32 sequential sums of unchanged per-warp native contributions.

    This reconstructs the source's warp-to-global accumulation, not a renderer.
    At most sixteen varying scalar components and all 8! warp orders are tested.
    """
    outputs = [x['repetitions'][0]['outputs'] for x in isolated]
    stable = all(all(row['exact'] for comparison in x['comparisonsToFirst'] for row in comparison)
                 for x in isolated)
    orders = np.asarray(list(itertools.permutations(range(8))), dtype=np.int16)
    records = []
    for index, base in enumerate(combined['repetitions'][0]['outputs']):
        if not isinstance(base, dict) or 'tensor' not in base:
            continue
        values = np.stack([archive.arrays[x['outputs'][index]['tensor']].reshape(-1)
                           for x in combined['repetitions']])
        contributions = np.stack([archive.arrays[x[index]['tensor']].reshape(-1) for x in outputs])
        varied = np.flatnonzero(np.any(values.view(np.uint32) != values[0].view(np.uint32), axis=0))
        selected = [int(i) for i in varied if np.count_nonzero(contributions[:, i]) >= 2][:16]
        if not selected:
            continue
        c = contributions[:, selected].astype(np.float32, copy=False)
        sums = np.zeros((len(orders), len(selected)), dtype=np.float32)
        for slot in range(8):
            sums = np.add(sums, c[orders[:, slot]], dtype=np.float32)
        for column, scalar in enumerate(selected):
            observed = values[:, scalar].astype(np.float32)
            matches = sums[:, column].view(np.uint32)[:, None] == observed.view(np.uint32)[None, :]
            records.append({'nativeOutputIndex': index, 'flattenedScalarIndex': scalar,
                            'nonzeroContributingWarps': int(np.count_nonzero(c[:, column])),
                            'perWarpContributions': c[:, column].tolist(),
                            'observedNativeValues': observed.tolist(),
                            'permutationMin': float(sums[:, column].min()),
                            'permutationMax': float(sums[:, column].max()),
                            'exactOrderMatchesPerObserved': matches.sum(axis=0).tolist(),
                            'matchingOrderExamples': [orders[np.flatnonzero(matches[:, j])[0]].tolist()
                                                      if matches[:, j].any() else None for j in range(len(observed))]})
    return {'isolatedContributionsRepeatExactly': stable, 'ordersEnumerated': len(orders),
            'components': records,
            'allSelectedObservedValuesReproduced': bool(records) and stable and all(
                all(n > 0 for n in row['exactOrderMatchesPerObserved']) for row in records),
            'limitation': 'Order reconstruction is causal support for floating-point accumulation order; it does not observe the hardware atomic linearization order.'}


def support_controls(torch, observer, archive):
    name = NATIVE[0]
    original = observer.frozen[name]
    require(len(original) == 17 and original[12] == 16 and original[13] is False,
            'native raster signature/tile size/absgrad differs')
    width, height = original[10:12]
    grad, alpha_grad = original[14:16]
    require(list(grad.shape) == [1, height, width, 3]
            and list(alpha_grad.shape) == [1, height, width, 1]
            and width % 16 == 0 and height % 16 == 0, 'native upstream dimensions differ')
    alpha = original[8].detach().cpu().numpy()[0, :, :, 0]
    active = np.any(grad.detach().cpu().numpy()[0] != 0, axis=-1) & (alpha > 0)
    tiles = []
    for y in range(0, height, 16):
        for x in range(0, width, 16):
            if active[y:y+16, x:x+16].all():
                tiles.append((float(alpha[y:y+16, x:x+16].mean()), y, x))
    require(tiles, 'no fully contributing tile for declared warp support controls')
    _, y, x = max(tiles)
    isolated = []
    for warp in range(8):
        mask = torch.zeros((1, height, width, 1), dtype=grad.dtype, device=grad.device)
        mask[:, y+warp*2:y+warp*2+2, x:x+16, :] = 1
        args = list(original)
        args[14], args[15] = grad * mask, alpha_grad * mask
        isolated.append(repeat_native(torch, observer, archive, name, tuple(args)))
    mask = torch.zeros((1, height, width, 1), dtype=grad.dtype, device=grad.device)
    mask[:, y:y+16, x:x+16, :] = 1
    args = list(original)
    args[14], args[15] = grad * mask, alpha_grad * mask
    combined = repeat_native(torch, observer, archive, name, tuple(args))
    return {'tileOrigin': [x, y], 'tileSize': 16, 'warpPixelConvention': 'CUDA row-major thread_rank; 32 lanes = two 16-pixel rows',
            'selection': 'maximum mean frozen alpha among tiles with all 256 nonzero RGB upstream pixels',
            'singleWarpRepetitions': isolated, 'multipleWarpRepetitions': combined,
            'accumulationOrderEvidence': permutation_evidence(archive, isolated, combined)}


def run_steps(torch, gsplat, child, wrapper, initial, policy, first_frame, image, archive):
    target = torch.tensor(image.astype(np.float32) / 255, device='cuda')
    mask = torch.tensor(child.science.included_mask(first_frame['width'], first_frame['height'], first_frame['masks']), device='cuda')
    first_steps, replay_steps = [], []
    fixed_gradients = {name: torch.tensor(value, device='cuda')
                       for name, value in normative_gradients(initial).items()}
    with NativeObserver(torch, wrapper, archive) as observer:
        for repetition in range(REPETITIONS):
            torch.manual_seed(policy['seed'])
            torch.cuda.manual_seed_all(policy['seed'])
            parameters, optimizer = parameters_and_adam(torch, initial, policy)
            rng_before = archive.capture({'cpu': torch.get_rng_state(), 'cuda': torch.cuda.get_rng_state()})
            normalized = child.normalized(torch, parameters)
            before = archive.capture({'parameters': parameters, 'normalized': normalized, 'adam': adam_state(parameters, optimizer)})
            require(archive.finite(before), 'nonfinite initial or normalized scientific state')
            start = len(observer.calls)
            prediction, alpha, metadata = child.raster(torch, gsplat, normalized, first_frame['camera'], first_frame['width'], first_frame['height'])
            residual = prediction[0] - target
            absolute = residual.abs()
            included = absolute[mask]
            loss = included.mean()
            raw_metadata = archive.capture(metadata)
            forward = archive.capture({'prediction': prediction, 'alpha': alpha, 'metadataDefined': defined_projection_metadata(metadata),
                                       'residual': residual, 'absoluteResidual': absolute,
                                       'includedLossComponents': included, 'scalarLoss': loss})
            require(archive.finite(forward), 'nonfinite defined scientific forward state')
            loss.backward()
            gradients = {k: p.grad for k, p in parameters.items()}
            require(all(g is not None for g in gradients.values()), 'missing first-step gradient family')
            grad_record = archive.capture(gradients)
            require(archive.finite(grad_record), 'nonfinite first-step gradient family')
            native_calls = observer.calls[start:]
            require([x['op'] for x in native_calls] == list(NATIVE), 'unexpected native backward call order/count')
            optimizer.step()
            raw_update = archive.capture({'parameters': parameters, 'adam': adam_state(parameters, optimizer)})
            apply_constraints(torch, parameters)
            constrained = archive.capture(parameters)
            require(archive.finite(raw_update) and archive.finite(constrained), 'nonfinite optimizer state')
            first_steps.append({'repetition': repetition, 'rngBefore': rng_before, 'before': before,
                                'forward': forward, 'rawProjectionMetadata': raw_metadata,
                                'nativeBackward': native_calls, 'gradients': grad_record,
                                'afterAdamBeforeConstraints': raw_update, 'afterConstraints': constrained,
                                'rngAfter': archive.capture({'cpu': torch.get_rng_state(), 'cuda': torch.cuda.get_rng_state()})})
        fixed_native = {name: repeat_native(torch, observer, archive, name, observer.frozen[name]) for name in NATIVE}
        normative_projection = repeat_native(torch, observer, archive, NATIVE[1],
                                              normative_projection_inputs(torch, observer.frozen[NATIVE[1]]))
        supports = support_controls(torch, observer, archive)
        for repetition in range(REPETITIONS):
            parameters, optimizer = parameters_and_adam(torch, initial, policy)
            for name, parameter in parameters.items():
                parameter.grad = fixed_gradients[name].clone()
            before = archive.capture({'parameters': parameters, 'gradients': {k: p.grad for k, p in parameters.items()},
                                      'adam': adam_state(parameters, optimizer)})
            optimizer.step()
            after = archive.capture({'parameters': parameters, 'adam': adam_state(parameters, optimizer)})
            apply_constraints(torch, parameters)
            replay_steps.append({'repetition': repetition, 'before': before, 'afterAdamBeforeConstraints': after,
                                 'afterConstraints': archive.capture(parameters)})
    return {'firstStep': first_steps, 'fixedNativeBackward': fixed_native,
            'normativeProjectionBackward': normative_projection,
            'normativeProjectionDefinition': 'native derivative argument positions 13..16, when tensors: float32((arange(numel)+17*argumentPosition)%257-128)/1048576; all scene, saved forward, camera and flag arguments unchanged',
            'fixedGradientDefinition': 'per family in GROUPS order: float32((arange(numel)+17*family)%257-128)/1048576; exact binary fractions, reshaped to archived parameter shape',
            'fixedGradientTensors': archive.capture(fixed_gradients),
            'fixedGradientAdam': replay_steps, 'warpSupportControls': supports,
            'firstStepComparisons': [{stage: archive.differences(first_steps[0][stage], row[stage])
                                     for stage in ('before', 'forward', 'gradients', 'afterAdamBeforeConstraints', 'afterConstraints')}
                                    for row in first_steps],
            'fixedGradientAdamComparisons': [archive.differences(replay_steps[0]['afterAdamBeforeConstraints'], row['afterAdamBeforeConstraints']) for row in replay_steps]}


def validate_outputs(request, report, arrays):
    """Structural coverage/integrity guard, never a numerical-equality gate.

    Raw culled projection storage is evidence, not scientific values. Its exact
    bytes are retained even if undefined/nonfinite. All defined scientific
    fields, updates and gradient outputs must independently be finite.
    """
    p = validate_request(request)
    require(report.get('schema') == VERSION and report.get('request') == request
            and report.get('requestCanonicalSha256') == digest(request)
            and report.get('success') is True and report.get('scientificQualification') is False
            and report.get('trainingPerformed') is False and report.get('repetitions') == 10,
            'report identity or scientific scope differs')
    used = set()
    def inspect(value, finite=False):
        if isinstance(value, dict) and 'tensor' in value:
            require(value['tensor'] in arrays, 'retained tensor member missing')
            a = arrays[value['tensor']]
            used.add(value['tensor'])
            require(a.dtype.str == value['dtype'] and list(a.shape) == value['shape']
                    and hashlib.sha256(a.tobytes(order='C')).hexdigest() == value['sha256']
                    and bool(np.isfinite(a).all()) == value['finite']
                    and int((~np.isfinite(a)).sum()) == value['nonfiniteCount'], 'tensor descriptor differs from actual bytes')
            require(not finite or bool(np.isfinite(a).all()), 'nonfinite defined scientific tensor')
        elif isinstance(value, dict):
            for v in value.values():
                inspect(v, finite)
        elif isinstance(value, list):
            for v in value:
                inspect(v, finite)
    inspect(report)
    require(used == set(arrays), 'unreferenced tensor evidence')
    m = report['measurements']
    def ten(rows):
        require(len(rows) == 10 and [r['repetition'] for r in rows] == list(range(10)), 'ten reset repetitions missing')
    ten(m['firstStep']); ten(m['fixedGradientAdam'])
    require(set(m['fixedNativeBackward']) == set(NATIVE), 'native isolation operation missing')
    for row in m['firstStep']:
        require(row['before']['adam'] == {}, 'first step optimizer was not lazy-empty')
        for stage in ('before', 'forward', 'gradients', 'afterAdamBeforeConstraints', 'afterConstraints', 'rngBefore', 'rngAfter'):
            inspect(row[stage], True)
        require(set(row['gradients']) == set(GROUPS), 'gradient family missing')
        require([c['op'] for c in row['nativeBackward']] == list(NATIVE), 'native backward boundary coverage differs')
        for call in row['nativeBackward']:
            require(call['inputsUnchanged'] is True, 'native inputs mutated')
            inspect(call['outputs'], True)
        raw, defined = row['rawProjectionMetadata'], row['forward']['metadataDefined']
        radii = arrays[raw['radii']['tensor']]
        valid = (radii > 0).all(axis=-1)
        require(np.array_equal(valid, arrays[defined['projectionValid']['tensor']]), 'projection applicability mask differs')
        for key in ('means2d', 'depths', 'conics', 'opacities'):
            if raw.get(key) is not None:
                require(np.array_equal(arrays[raw[key]['tensor']][valid], arrays[defined[key]['tensor']]), 'defined projection differs from valid raw entries')
    inspect(m['fixedGradientTensors'], True)
    for row in m['fixedGradientAdam']:
        require(row['before']['adam'] == {}, 'fixed-gradient optimizer was not lazy-empty')
        inspect(row, True)
    def native_control(control):
        ten(control['repetitions'])
        expected = digest(control['inputs'])
        for row in control['repetitions']:
            require(row['inputDigestBefore'] == row['inputDigestAfter'] == expected, 'fixed native argument mutation or drift')
            inspect(row['outputs'], True)
    for control in m['fixedNativeBackward'].values():
        native_control(control)
    native_control(m['normativeProjectionBackward'])
    support = m['warpSupportControls']
    require(len(support['singleWarpRepetitions']) == 8 and support['tileSize'] == 16, 'declared warp controls missing')
    for control in [*support['singleWarpRepetitions'], support['multipleWarpRepetitions']]:
        native_control(control)
    require(report['inputs'] == p and report['firstFrame']['frameId'] == p['firstFrameId'], 'fixture binding differs')
    return {'complete': True, 'definedScientificValuesFinite': True, 'rawUndefinedStorageRetained': True,
            'repetitions': 10, 'controls': CONTROLS}


def run(request, paths, destination, *, torch=None, gsplat=None):
    p = validate_request(request)
    child = load_child()
    for sha, path in paths.items():
        require(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == sha, 'input bytes changed')
    training = child.io.read_json(paths[p['trainingSha256']])
    history = child.io.read_json(paths[p['historySha256']])
    initial = child.io.load_arrays(paths[p['initialSha256']])
    require(set(paths) == {p['initialSha256'], p['trainingSha256'], p['historySha256'],
                           *(f['displaySha256'] for f in training['frames'])}, 'input closure differs')
    policy = history['policy']
    require(policy == {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
                       'checkpointEvery': 500, 'initialGaussians': 4096, 'maxGaussians': 4096,
                       'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}, 'historical policy differs')
    require(history['trainingSha256'] == p['trainingSha256'] and history['datasetSha256'] == training['datasetSha256']
            and history['initialization']['initialStateSha256'] == p['initialSha256']
            and len(training['frames']) == 7, 'historical scientific identity differs')
    require(set(initial) == set(GROUPS) and all(a.dtype == np.float32 for a in initial.values())
            and all(initial[k].shape == shape for k, shape in zip(GROUPS, [(4096,3),(4096,3),(4096,4),(4096,),(4096,3)])), 'initial tensor schema differs')
    images = [child.io.image_rgb(paths[f['displaySha256']], f['width'], f['height']) for f in training['frames']]
    regenerated, rng, initialization, _ = child.initialization(training, images, policy)
    regenerated_comparison = {k: {'exact': bool(np.array_equal(initial[k], regenerated[k])),
                                    'maxAbs': float(np.abs(initial[k] - regenerated[k]).max())} for k in GROUPS}
    # Always use archived bytes. CPU libm differences are observed, never substituted.
    rng_before = rng.bit_generator.state
    selected = int(rng.integers(0, len(training['frames'])))
    first = training['frames'][selected]
    require(first['frameId'] == p['firstFrameId'] == history['iterations'][0]['frameId'], 'post-init RNG selected another frame')
    if torch is None:
        import torch
        import gsplat
    # The governed bootstrap already set threads, allocator fraction and no-JIT.
    # Re-setting interop threads after bootstrap work would itself be an error.
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1,
            'governed bootstrap thread contract differs')
    reference = child.reference(torch, gsplat)
    require(reference == history['reference'], 'native runtime identity differs from archived training')
    import gsplat.cuda._wrapper as wrapper
    import gsplat.rendering as rendering
    observed_sources = {}
    for label, source in [('gsplat/cuda/_wrapper.py', wrapper.__file__), ('gsplat/rendering.py', rendering.__file__)]:
        actual = hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest()
        require(actual == SOURCE_PINS[label], 'pinned gsplat Python source drift: ' + label)
        observed_sources[label] = actual
    settings = {'deterministicAlgorithms': torch.are_deterministic_algorithms_enabled(),
                'cudnnDeterministic': torch.backends.cudnn.deterministic,
                'cudnnBenchmark': torch.backends.cudnn.benchmark,
                'cudaMatmulAllowTF32': torch.backends.cuda.matmul.allow_tf32}
    require(settings['deterministicAlgorithms'] is False, 'D1 cannot change deterministic algorithm settings')
    archive = TensorArchive(torch)
    input_state = archive.capture({'initial': initial, 'targetImage': images[selected]})
    measurements = run_steps(torch, gsplat, child, wrapper, initial, policy, first, images[selected], archive)
    report = {'schema': VERSION, 'request': request, 'requestCanonicalSha256': digest(request), 'success': True,
              'scientificQualification': False, 'trainingPerformed': False, 'repetitions': REPETITIONS,
              'sourcePins': {**SOURCE_PINS, **observed_sources, 'oracle': hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()},
              'kernelSourceEvidence': KERNEL_SOURCE_EVIDENCE,
              'reference': reference, 'settingsObservedUnchanged': settings,
              'inputs': p, 'inputState': input_state, 'firstFrame': first,
              'historicalFirstIteration': history['iterations'][0],
              'initialization': initialization, 'regeneratedCpuComparison': regenerated_comparison,
              'numpyRngBeforeFirstView': rng_before, 'numpyRngAfterFirstView': rng.bit_generator.state,
              'measurements': measurements,
              'resources': {'torchPeakAllocatedBytes': torch.cuda.max_memory_allocated(),
                            'torchPeakReservedBytes': torch.cuda.max_memory_reserved(),
                            'uniqueTensorMembers': len(archive.arrays), 'uncompressedTensorBytes': archive.raw_bytes},
              'limitations': ['No trained scene, recipe v2, quality improvement or qualification result is produced.',
                              'Raw projection metadata includes culled entries documented as undefined by gsplat; inspect radii before interpreting those entries.',
                              'Direct native backward repeats fix every tensor/scalar argument and verify no input mutation; varying output localizes numerical nondeterminism to that native operation.',
                              'Per-warp support and exact float32 order reconstruction test accumulation-order sensitivity without changing the native kernel; hardware atomic order is not directly observed.']}
    validate_outputs(request, report, archive.arrays)
    tensor_raw = archive.bytes()
    report['tensors'] = {'basename': 'd1-tensors.npz', 'sha256': hashlib.sha256(tensor_raw).hexdigest(), 'byteLength': len(tensor_raw)}
    report_raw = encoded(report)
    require(len(report_raw) <= REPORT_MAX, 'report budget exceeded; no truncation')
    destination = pathlib.Path(destination)
    # Both leaves are exact precreated write-only grants; no output readback.
    with (destination / 'd1-tensors.npz').open('wb') as target:
        target.write(tensor_raw)
    with (destination / 'd1-oracle.json').open('wb') as target:
        target.write(report_raw)
    return {'schema': VERSION, 'success': True, 'scientificQualification': False,
            'repetitions': REPETITIONS, 'requestCanonicalSha256': digest(request),
            'outputs': [{'basename': 'd1-oracle.json', 'sha256': hashlib.sha256(report_raw).hexdigest(), 'byteLength': len(report_raw)}, report['tensors']]}


if __name__ == '__main__':
    request = json.loads(pathlib.Path(sys.argv[1]).read_text())
    pairs = sys.argv[3:]
    require(len(pairs) % 2 == 0, 'malformed exact input map')
    run(request, dict(zip(pairs[::2], pairs[1::2])), sys.argv[2])
