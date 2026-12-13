"""D1b: separate diagnostic reduction; production and D1 sources stay frozen.

Runs one archived first step, reset ten times for each native/diagnostic arm.
No training, runtime substitution, deterministic switch or qualification.
"""
import hashlib
import importlib.util
import json
import pathlib

import numpy as np


def _load_helpers():
    path = pathlib.Path(__file__).with_name('spatial_d1_oracle.py')
    if hashlib.sha256(path.read_bytes()).hexdigest() != 'd35507c1a06f8cc8af3d05c2e7781555cd5e26b64d5e9ba7b8c43be34c2dd07d':
        raise ValueError('D1b frozen D1 helper drift')
    spec = importlib.util.spec_from_file_location('spatial_d1b_frozen_d1', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


d1 = _load_helpers()
require, digest, encoded = d1.require, d1.digest, d1.encoded
VERSION = 'forensic-spatial-d1b/v1'
CONTROLS = ['atomic-first-step', 'deterministic-first-step',
            'selected-tile-native-parity', 'all-tile-warp-native-parity']
FORMULA = 'abs(nativeInt-detInt)*(2^24-m)<=2*(D*(2^24-m)+m*N+m*2^47)'
SLICES = ((0, 2), (2, 5), (5, 8), (8, 9))
STAGES = ('before', 'forward', 'gradients', 'afterAdamBeforeConstraints', 'afterConstraints')


def validate_request(request):
    copy = json.loads(json.dumps(request))
    require(copy['action'] == 'spatial-d1b-oracle' and copy['parameters']['version'] == VERSION
            and copy['parameters']['controls'] == CONTROLS, 'D1b request design differs')
    copy['action'] = 'spatial-d1-oracle'
    copy['parameters']['version'] = d1.VERSION
    copy['parameters']['controls'] = d1.CONTROLS
    d1.validate_request(copy)
    return request['parameters']


def validate_criteria(criteria):
    require(criteria['schema'] == 'forensic-spatial-d1b-criteria/v1'
            and criteria['exactIntegerPairBound'] == FORMULA
            and criteria['selectedTile']['origin'] == [384, 240]
            and len(criteria['selectedTile']['warps']) == 8
            and criteria['repetitionsPerArmPerProcess'] == 10
            and criteria['processes'] == 2, 'prospective criteria differ')
    for warp in criteria['selectedTile']['warps']:
        require(len(warp['families']) == 4, 'selected-tile family reference missing')


def integer_units(bits):
    """Exact signed integer representation of binary32 in units of 2^-149."""
    bits = int(bits)
    exponent, fraction = (bits >> 23) & 255, bits & 0x7fffff
    require(exponent != 255, 'nonfinite integer conversion')
    value = fraction if exponent == 0 else ((1 << 23) | fraction) << (exponent - 1)
    return -value if bits >> 31 else value


def flush32(values, positive_zero=False):
    result = np.array(values, dtype=np.float32, copy=True, order='C')
    bits = result.view(np.uint32)
    subnormal = (bits & np.uint32(0x7f800000)) == 0
    bits[subnormal] &= np.uint32(0x80000000)
    if positive_zero:
        bits[(bits & np.uint32(0x7fffffff)) == 0] = 0
    return result


def csr(flatten_ids, gaussians=4096):
    ids = np.asarray(flatten_ids)
    require(ids.dtype == np.int32 and ids.ndim == 1 and np.all((ids >= 0) & (ids < gaussians)),
            'invalid Gaussian intersection IDs')
    order = np.argsort(ids, kind='stable').astype(np.int64)
    offsets = np.r_[0, np.cumsum(np.bincount(ids, minlength=gaussians), dtype=np.int64)]
    require(np.array_equal(np.sort(order), np.arange(len(ids)))
            and all(np.all(np.diff(order[offsets[g]:offsets[g+1]]) > 0) for g in range(gaussians)),
            'CSR lost, duplicated or reordered intersections')
    return offsets, order


def cpu_reduce(partials, offsets, order):
    """Independent vectorized CPU execution of the declared serial RN+FTZ rule."""
    count = len(offsets) - 1
    result = np.zeros((count, partials.shape[2]), dtype=np.float32)
    lengths = np.diff(offsets)
    for ordinal in range(int(lengths.max(initial=0))):
        valid = lengths > ordinal
        selected = order[offsets[:-1][valid] + ordinal]
        for warp in range(partials.shape[1]):
            result[valid] = flush32(np.add(flush32(result[valid]), flush32(partials[selected, warp]), dtype=np.float32))
    require(np.isfinite(result).all(), 'CPU serial reference overflow')
    return result[None]


def exact_statistics(partials, ids, gaussians=4096):
    """Full componentwise exact S/N/D and nonzero m; no float64 sum estimates."""
    shape = (gaussians, partials.shape[2])
    m = np.zeros(shape, dtype=np.int32)
    sums, magnitudes, subnormals = (np.zeros(shape, dtype=object) for _ in range(3))
    bits = np.ascontiguousarray(partials).view(np.uint32)
    require(np.isfinite(partials).all(), 'nonfinite raw contribution')
    intersections, warps, components = np.nonzero(bits & np.uint32(0x7fffffff))
    for intersection, warp, component in zip(intersections.tolist(), warps.tolist(), components.tolist()):
        g = int(ids[intersection]); b = int(bits[intersection, warp, component])
        v = integer_units(b)
        m[g, component] += 1
        sums[g, component] += v
        magnitudes[g, component] += abs(v)
        if (b & 0x7f800000) == 0:
            subnormals[g, component] += abs(v)
    require(np.all(m < 2 ** 24), 'roundoff denominator invalid')
    return m, sums, magnitudes, subnormals


def parity(native, deterministic, stats, archive):
    m, sums, magnitudes, subnormals = stats
    a = np.asarray(native, dtype=np.float32).reshape(m.shape)
    b = np.asarray(deterministic, dtype=np.float32).reshape(m.shape)
    require(np.isfinite(a).all() and np.isfinite(b).all(), 'nonfinite reduction output')
    pair, first, second = (np.zeros(m.shape, dtype=np.bool_) for _ in range(3))
    for index in np.ndindex(m.shape):
        x, y = integer_units(a.view(np.uint32)[index]), integer_units(b.view(np.uint32)[index])
        n = int(m[index]); den = 2 ** 24 - n
        bound = int(subnormals[index]) * den + n * int(magnitudes[index]) + n * 2 ** 47
        pair[index] = abs(x-y) * den <= 2 * bound
        first[index] = abs(x-int(sums[index])) * den <= bound
        second[index] = abs(y-int(sums[index])) * den <= bound
    signed_zeros = (a == 0) & (b == 0) & (a.view(np.uint32) != b.view(np.uint32))
    return {'formula': FORMULA, 'components': int(m.size), 'maxNonzeroTerms': int(m.max(initial=0)),
            'zeroTermComponents': int(np.count_nonzero(m == 0)),
            'pairBoundPassed': bool(pair.all()), 'nativeToExactSumPassed': bool(first.all()),
            'deterministicToExactSumPassed': bool(second.all()),
            'pairPassComponents': archive.array(pair), 'nativeToExactPassComponents': archive.array(first),
            'deterministicToExactPassComponents': archive.array(second),
            'signedZeroDifferences': archive.array(signed_zeros),
            'maxAbsDifference': float(np.abs(a.astype(np.float64)-b.astype(np.float64)).max(initial=0)),
            'signDifferencesAtNonzero': int(np.count_nonzero((a != 0) & (b != 0) & (np.signbit(a) != np.signbit(b))))}


def combined_numpy(outputs):
    return np.concatenate([np.asarray(outputs[i]).reshape(1, -1, stop-start)
                           for i, (start, stop) in enumerate(SLICES, 1)], axis=-1)


def native_outputs(combined):
    return (None, combined[..., :2].contiguous(), combined[..., 2:5].contiguous(),
            combined[..., 5:8].contiguous(), combined[..., 8].contiguous(), None)


class Observer:
    def __init__(self, torch, wrapper, archive, diagnostic):
        self.torch, self.wrapper, self.archive, self.diagnostic = torch, wrapper, archive, diagnostic
        self.original = wrapper._make_lazy_cuda_func
        self.arm, self.calls, self.partial_rows = 'atomic', [], []
        self.frozen_args = None
        self.offsets = self.order = self.ids = None

    def __enter__(self):
        def factory(name):
            original = self.original(name)
            if name not in d1.NATIVE:
                return original
            def observed(*args, **kwargs):
                require(not kwargs, 'native backward keyword arguments changed')
                before = self.archive.capture(args)
                extra = {}
                if name == d1.NATIVE[0]:
                    if self.frozen_args is None:
                        self.frozen_args = d1.clone_tree(self.torch, args)
                        self.ids = args[7].detach().cpu().numpy().copy()
                        offsets, order = csr(self.ids)
                        self.offsets, self.order = offsets, order
                        self.device_offsets = self.torch.tensor(offsets, device='cuda')
                        self.device_order = self.torch.tensor(order, device='cuda')
                    require(np.array_equal(self.ids, args[7].detach().cpu().numpy()), 'intersection IDs changed')
                    partials = self.diagnostic.collect_partials(*args)
                    reduced = self.diagnostic.deterministic_reduce(partials, self.device_offsets, self.device_order)
                    extra = {'partials': self.archive.capture(partials), 'deterministicReduction': self.archive.capture(reduced)}
                    self.partial_rows.append(extra)
                    result = original(*args) if self.arm == 'atomic' else native_outputs(reduced)
                else:
                    result = original(*args)
                self.torch.cuda.synchronize()
                require(before == self.archive.capture(args), 'native backward mutated input')
                outputs = self.archive.capture(result)
                require(self.archive.finite(outputs) and self.archive.finite(extra), 'nonfinite native derivative')
                self.calls.append({'op': name, 'inputs': before, 'outputs': outputs,
                                   'inputsUnchanged': True, **extra})
                return result
            return observed
        self.wrapper._make_lazy_cuda_func = factory
        return self

    def __exit__(self, *args):
        self.wrapper._make_lazy_cuda_func = self.original


def run_arms(torch, gsplat, child, wrapper, initial, policy, first, image, archive, diagnostic):
    target = torch.tensor(image.astype(np.float32) / 255, device='cuda')
    mask = torch.tensor(child.science.included_mask(first['width'], first['height'], first['masks']), device='cuda')
    arms = {}
    with Observer(torch, wrapper, archive, diagnostic) as observer:
        for arm in ('atomic', 'deterministic'):
            observer.arm = arm
            rows = []
            for repetition in range(10):
                torch.manual_seed(policy['seed']); torch.cuda.manual_seed_all(policy['seed'])
                parameters, optimizer = d1.parameters_and_adam(torch, initial, policy)
                rng_before = archive.capture({'cpu': torch.get_rng_state(), 'cuda': torch.cuda.get_rng_state()})
                normalized = child.normalized(torch, parameters)
                before = archive.capture({'parameters': parameters, 'normalized': normalized, 'adam': d1.adam_state(parameters, optimizer)})
                start = len(observer.calls)
                prediction, alpha, metadata = child.raster(torch, gsplat, normalized, first['camera'], first['width'], first['height'])
                residual = prediction[0] - target
                absolute = residual.abs(); included = absolute[mask]; loss = included.mean()
                forward = archive.capture({'prediction': prediction, 'alpha': alpha,
                    'metadataDefined': d1.defined_projection_metadata(metadata), 'residual': residual,
                    'absoluteResidual': absolute, 'includedLossComponents': included, 'scalarLoss': loss})
                raw_metadata = archive.capture(metadata)
                loss.backward()
                gradients = archive.capture({k: value.grad for k, value in parameters.items()})
                calls = observer.calls[start:]
                require([c['op'] for c in calls] == list(d1.NATIVE), 'native backward coverage differs')
                require(all(parameters[k].grad is not None for k in d1.GROUPS), 'missing gradient family')
                optimizer.step()
                after = archive.capture({'parameters': parameters, 'adam': d1.adam_state(parameters, optimizer)})
                d1.apply_constraints(torch, parameters)
                row = {'repetition': repetition, 'rngBefore': rng_before, 'before': before, 'forward': forward,
                       'rawProjectionMetadata': raw_metadata, 'nativeBackward': calls, 'gradients': gradients,
                       'afterAdamBeforeConstraints': after, 'afterConstraints': archive.capture(parameters),
                       'rngAfter': archive.capture({'cpu': torch.get_rng_state(), 'cuda': torch.cuda.get_rng_state()})}
                require(all(archive.finite(row[k]) for k in STAGES), 'nonfinite defined first-step state')
                rows.append(row)
            arms[arm] = rows
    return arms, observer


def controls(torch, observer, archive, arms, criteria):
    first = arms['atomic'][0]['nativeBackward'][0]
    partials = archive.arrays[first['partials']['tensor']]
    reduced = archive.arrays[first['deterministicReduction']['tensor']]
    cpu = cpu_reduce(partials, observer.offsets, observer.order)
    stats = exact_statistics(partials, observer.ids)
    original = observer.original(d1.NATIVE[0])
    full_parity = []
    for arm in ('atomic', 'deterministic'):
        for row in arms[arm]:
            call = row['nativeBackward'][0]
            current = archive.arrays[call['partials']['tensor']]
            current_stats = stats if call['partials']['sha256'] == first['partials']['sha256'] else exact_statistics(current, observer.ids)
            native = combined_numpy([archive.arrays[o['tensor']] if isinstance(o, dict) else o for o in call['outputs']])
            det = archive.arrays[call['deterministicReduction']['tensor']]
            full_parity.append({'arm': arm, 'repetition': row['repetition'], **parity(native, det, current_stats, archive)})
    # Full selected-tile arrays from the original D1 original-native oracle.
    args = observer.frozen_args
    tile_offsets = args[6].detach().cpu().numpy().reshape(-1)
    x, y = criteria['selectedTile']['origin']; tile = (y // 16) * 32 + x // 16
    start = int(tile_offsets[tile]); end = int(tile_offsets[tile+1])
    tile_ids = observer.ids[start:end]
    require(len(np.unique(tile_ids)) == len(tile_ids), 'duplicate Gaussian in selected tile')
    selected = []
    for warp in range(8):
        raw = np.zeros((1, 4096, 9), dtype=np.float32)
        raw[0, tile_ids] = partials[start:end, warp]
        flushed = flush32(raw, positive_zero=True)
        families = []
        for index, (lo, hi) in enumerate(SLICES):
            value = flushed[..., lo:hi] if index < 3 else flushed[..., lo]
            expected = criteria['selectedTile']['warps'][warp]['families'][index]
            record = archive.array(value)
            families.append({'nativeOutputIndex': index+1, 'expectedRawSha256': expected['rawSha256'],
                             'expectedFtzPositiveZeroSha256': expected['ftzPositiveZeroSha256'],
                             'ftzPositiveZeroExact': record['sha256'] == expected['ftzPositiveZeroSha256'],
                             'actual': record})
        selected.append({'warp': warp, 'rawCombined': archive.array(raw), 'families': families})
    # Eight native calls cover every tile, with one warp's upstream support each.
    all_tiles = []
    for warp in range(8):
        mask = torch.zeros((1, 384, 512, 1), dtype=args[14].dtype, device=args[14].device)
        for tile_y in range(0, 384, 16):
            mask[:, tile_y+warp*2:tile_y+warp*2+2, :, :] = 1
        masked = list(args); masked[14] = args[14] * mask; masked[15] = args[15] * mask
        before = archive.capture(masked)
        result = original(*masked)
        torch.cuda.synchronize()
        require(before == archive.capture(masked), 'all-tile native control mutated input')
        outputs = archive.capture(result)
        warp_partials = partials[:, warp:warp+1, :]
        expected = cpu_reduce(warp_partials, observer.offsets, observer.order)
        native = combined_numpy([r.detach().cpu().numpy() if r is not None else None for r in result])
        all_tiles.append({'warp': warp, 'inputs': before, 'inputsUnchanged': True, 'outputs': outputs,
                          'cpuSerialReference': archive.array(expected),
                          'parity': parity(native, expected, exact_statistics(warp_partials, observer.ids), archive)})
    return {'csr': archive.capture({'offsets': observer.offsets, 'intersectionOrder': observer.order,
                                   'gaussianIds': observer.ids}),
            'cpuSerialReference': archive.array(cpu),
            'cpuSerialReferenceExact': cpu.tobytes() == reduced.tobytes(),
            'rasterParity': full_parity, 'selectedTileNativeParity': selected,
            'allTileWarpNativeParity': all_tiles,
            'equivalenceScope': 'Selected tile: all eight warps and every Gaussian/component checked against frozen original-native arrays after explicit FTZ/zero normalization. Other tiles: eight whole-image warp support checks use every contribution in aggregate under the prospective exact integer bound; individual per-tile compiled arithmetic equivalence is not proven.'}


def validate_outputs(request, report, arrays):
    p = validate_request(request)
    require(report['schema'] == VERSION and report['request'] == request
            and report['requestCanonicalSha256'] == digest(request) and report['success'] is True
            and report['scientificQualification'] is False and report['trainingPerformed'] is False
            and report['repetitions'] == 10 and report['inputs'] == p, 'D1b report identity differs')
    used = set()
    def inspect(value, finite=False):
        if isinstance(value, dict) and 'tensor' in value:
            a = arrays[value['tensor']]; used.add(value['tensor'])
            require(a.dtype.str == value['dtype'] and list(a.shape) == value['shape']
                    and hashlib.sha256(a.tobytes(order='C')).hexdigest() == value['sha256']
                    and bool(np.isfinite(a).all()) == value['finite']
                    and int((~np.isfinite(a)).sum()) == value['nonfiniteCount'], 'tensor integrity differs')
            require(not finite or np.isfinite(a).all(), 'nonfinite defined tensor')
        elif isinstance(value, dict):
            for item in value.values(): inspect(item, finite)
        elif isinstance(value, list):
            for item in value: inspect(item, finite)
    inspect(report)
    require(used == set(arrays), 'unreferenced evidence')
    arms = report['measurements']['arms']
    require(set(arms) == {'atomic', 'deterministic'}, 'arm missing')
    for rows in arms.values():
        require(len(rows) == 10 and [r['repetition'] for r in rows] == list(range(10)), 'reset repetition missing')
        for row in rows:
            require(row['before']['adam'] == {} and set(row['gradients']) == set(d1.GROUPS), 'state/family missing')
            for stage in (*STAGES, 'rngBefore', 'rngAfter'): inspect(row[stage], True)
            require([c['op'] for c in row['nativeBackward']] == list(d1.NATIVE), 'native coverage differs')
            for call in row['nativeBackward']:
                require(call['inputsUnchanged'], 'input mutation')
                inspect(call['outputs'], True)
            for key in ('partials', 'deterministicReduction'): inspect(row['nativeBackward'][0][key], True)
            raw, defined = row['rawProjectionMetadata'], row['forward']['metadataDefined']
            valid = (arrays[raw['radii']['tensor']] > 0).all(axis=-1)
            require(np.array_equal(valid, arrays[defined['projectionValid']['tensor']]), 'validity mask differs')
            for key in ('means2d', 'depths', 'conics', 'opacities'):
                if raw.get(key) is not None:
                    require(np.array_equal(arrays[raw[key]['tensor']][valid], arrays[defined[key]['tensor']]), 'defined projection differs')
    controls_record = report['measurements']['controls']
    require(len(controls_record['rasterParity']) == 20 and len(controls_record['selectedTileNativeParity']) == 8
            and len(controls_record['allTileWarpNativeParity']) == 8, 'control coverage missing')
    for row in controls_record['allTileWarpNativeParity']:
        require(row['inputsUnchanged'], 'all-tile input mutation')
        inspect(row['outputs'], True); inspect(row['cpuSerialReference'], True)
    return {'complete': True, 'definedScientificValuesFinite': True, 'rawUndefinedStorageRetained': True,
            'repetitions': 10, 'arms': ['atomic', 'deterministic'], 'controls': CONTROLS}


def run(request, paths, destination, *, diagnostic, criteria, build_manifest, torch=None, gsplat=None):
    p = validate_request(request); validate_criteria(criteria)
    child = d1.load_child()
    for sha, path in paths.items():
        require(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == sha, 'input bytes changed')
    training = child.io.read_json(paths[p['trainingSha256']]); history = child.io.read_json(paths[p['historySha256']])
    initial = child.io.load_arrays(paths[p['initialSha256']])
    require(set(paths) == {p['initialSha256'], p['trainingSha256'], p['historySha256'],
                           *(f['displaySha256'] for f in training['frames'])}, 'input closure differs')
    policy = history['policy']
    require(policy == {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
                      'checkpointEvery': 500, 'initialGaussians': 4096, 'maxGaussians': 4096,
                      'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}, 'policy differs')
    require(history['trainingSha256'] == p['trainingSha256'] and history['datasetSha256'] == training['datasetSha256']
            and history['initialization']['initialStateSha256'] == p['initialSha256']
            and len(training['frames']) == 7 and set(initial) == set(d1.GROUPS), 'frozen input identity differs')
    images = [child.io.image_rgb(paths[f['displaySha256']], f['width'], f['height']) for f in training['frames']]
    regenerated, rng, initialization, _ = child.initialization(training, images, policy)
    rng_before = rng.bit_generator.state; selected = int(rng.integers(0, len(training['frames'])))
    first = training['frames'][selected]
    require(first['frameId'] == p['firstFrameId'] == history['iterations'][0]['frameId'], 'first frame differs')
    if torch is None:
        import torch
        import gsplat
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1, 'bootstrap threads differ')
    reference = child.reference(torch, gsplat)
    require(reference == history['reference'], 'original runtime identity differs')
    import gsplat.cuda._wrapper as wrapper
    import gsplat.rendering as rendering
    for label, source in [('gsplat/cuda/_wrapper.py', wrapper.__file__), ('gsplat/rendering.py', rendering.__file__)]:
        require(hashlib.sha256(pathlib.Path(source).read_bytes()).hexdigest() == d1.SOURCE_PINS[label], 'gsplat source drift')
    settings = {'deterministicAlgorithms': torch.are_deterministic_algorithms_enabled(),
                'cudnnDeterministic': torch.backends.cudnn.deterministic,
                'cudnnBenchmark': torch.backends.cudnn.benchmark,
                'cudaMatmulAllowTF32': torch.backends.cuda.matmul.allow_tf32}
    require(settings['deterministicAlgorithms'] is False, 'global deterministic switch enabled')
    archive = d1.TensorArchive(torch)
    input_state = archive.capture({'initial': initial, 'targetImage': images[selected]})
    arms, observer = run_arms(torch, gsplat, child, wrapper, initial, policy, first, images[selected], archive, diagnostic)
    control = controls(torch, observer, archive, arms, criteria)
    comparisons = {arm: [{stage: archive.differences(rows[0][stage], row[stage]) for stage in STAGES}
                        for row in rows] for arm, rows in arms.items()}
    diagnostic_sha = hashlib.sha256(pathlib.Path(diagnostic.__file__).read_bytes()).hexdigest()
    report = {'schema': VERSION, 'request': request, 'requestCanonicalSha256': digest(request), 'success': True,
              'scientificQualification': False, 'trainingPerformed': False, 'repetitions': 10,
              'sourcePins': {**d1.SOURCE_PINS, 'oracle': hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
                             'd1Helper': hashlib.sha256(pathlib.Path(d1.__file__).read_bytes()).hexdigest(),
                             'diagnosticExtension': diagnostic_sha},
              'criteria': criteria, 'criteriaCanonicalSha256': digest(criteria),
              'buildManifestCanonicalSha256': digest(build_manifest), 'diagnosticBuildInfo': diagnostic.build_info(),
              'reference': reference, 'settingsObservedUnchanged': settings, 'inputs': p, 'inputState': input_state,
              'firstFrame': first, 'historicalFirstIteration': history['iterations'][0], 'initialization': initialization,
              'regeneratedCpuComparison': {k: {'exact': initial[k].tobytes() == regenerated[k].tobytes(),
                 'maxAbs': float(np.abs(initial[k]-regenerated[k]).max())} for k in d1.GROUPS},
              'numpyRngBeforeFirstView': rng_before, 'numpyRngAfterFirstView': rng.bit_generator.state,
              'measurements': {'arms': arms, 'controls': control, 'comparisonsToFirst': comparisons,
                 'armDifferenceAtFirst': {stage: archive.differences(arms['atomic'][0][stage], arms['deterministic'][0][stage]) for stage in STAGES}},
              'resources': {'torchPeakAllocatedBytes': torch.cuda.max_memory_allocated(),
                            'torchPeakReservedBytes': torch.cuda.max_memory_reserved(),
                            'uniqueTensorMembers': len(archive.arrays), 'uncompressedTensorBytes': archive.raw_bytes},
              'limitations': ['Diagnostic first step only; no training, quality or production qualification.',
                  'Raw culled projection storage is retained but excluded from defined numerical repeatability.',
                  'Exact raster accumulation bounds are conditional on the recorded extraction-equivalence coverage; they do not certify downstream autograd or Adam numerical parity.',
                  'Cross-process equality is assessed offline using both independently governed reports; a transport success is not a scientific pass.']}
    validate_outputs(request, report, archive.arrays)
    tensor_raw = archive.bytes()
    report['tensors'] = {'basename': 'd1b-tensors.npz', 'sha256': hashlib.sha256(tensor_raw).hexdigest(), 'byteLength': len(tensor_raw)}
    report_raw = encoded(report)
    require(len(report_raw) <= d1.REPORT_MAX, 'D1b report exceeds bounded output; no truncation')
    destination = pathlib.Path(destination)
    with (destination / 'd1b-tensors.npz').open('wb') as target: target.write(tensor_raw)
    with (destination / 'd1b-oracle.json').open('wb') as target: target.write(report_raw)
    return {'schema': VERSION, 'success': True, 'scientificQualification': False, 'repetitions': 10,
            'requestCanonicalSha256': digest(request),
            'outputs': [{'basename': 'd1b-oracle.json', 'sha256': hashlib.sha256(report_raw).hexdigest(), 'byteLength': len(report_raw)}, report['tensors']]}
