"""D1c bounded generalization gate and observed frozen full-training experiment.

Production, D1 and D1b remain immutable. The original child owns all training
math and checkpoint output. This module owns input binding, a separate native
backward interceptor, and observations shared identically by both arms.
"""
import hashlib
import importlib.util
import io
import json
import pathlib
import time
import types

import numpy as np


def load_pinned(name, sha):
    path = pathlib.Path(__file__).with_name(name + '.py')
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
        raise ValueError('D1c frozen helper drift: ' + name)
    spec = importlib.util.spec_from_file_location('d1c_' + name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


d1b = load_pinned('spatial_d1b_oracle', '4cf44ef9811b52eff107518d079893b7451d1f4c3748c35e72430126cde6025d')
d1 = d1b.d1
require, encoded, digest = d1.require, d1.encoded, d1.digest
GROUPS = d1.GROUPS
DIAGNOSTIC_STEPS = (1, 2, 5, 10, 25, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000)
CHECKPOINT_PINS = {'500': '565baa62f2a18747ba14e64177da259f9de255dedc6e12ad3330add70bf7368a',
                   '1000': 'c34f6af1fc549ed8a0f3c525d6f57017c5498dfc3394bf89b8330487b4c2bf4e'}
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'checkpointEvery': 500, 'initialGaussians': 4096, 'maxGaussians': 4096,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
GATE_CASES = [{'id': state+'-view-'+str(view), 'state': state, 'viewIndex': view}
              for state in ('initial', '500', '1000') for view in range(7)] + [
              {'id': 'zero-visible', 'state': 'zero', 'viewIndex': 1},
              {'id': 'cluster-multi-batch', 'state': 'cluster', 'viewIndex': 1}]
MAX_FILE = 32 * 1024**2


def validate_request(request, training=False):
    require(set(request) == {'action', 'gpuBudgetBytes', 'parameters'}
            and request['gpuBudgetBytes'] == 8589934592, 'D1c request envelope differs')
    p = request['parameters']
    require(set(p) == {'version', 'initialSha256', 'trainingSha256', 'historySha256',
                       'checkpoint500Sha256', 'checkpoint1000Sha256', 'selector'}, 'D1c request fields differ')
    suffix = 'train' if training else 'gate'
    require(request['action'] == 'spatial-d1c-'+suffix and p['version'] == 'forensic-spatial-d1c-'+suffix+'/v1',
            'D1c action differs')
    require(p['checkpoint500Sha256'] == CHECKPOINT_PINS['500'] and p['checkpoint1000Sha256'] == CHECKPOINT_PINS['1000'],
            'D1c archived checkpoint identity differs')
    for key in ('initialSha256', 'trainingSha256', 'historySha256'):
        require(isinstance(p[key], str) and len(p[key]) == 64 and all(c in '0123456789abcdef' for c in p[key]),
                'D1c input hash malformed')
    require(p['selector'] in ('atomic', 'deterministic') if training else p['selector'] in [c['id'] for c in GATE_CASES],
            'D1c selector not prospectively registered')
    return p


def validate_criteria(criteria):
    require(criteria['schema'] == 'forensic-spatial-d1c-criteria/v1'
            and criteria['gateCases'] == GATE_CASES and criteria['exactIntegerPairBound'] == d1b.FORMULA
            and criteria['diagnosticSteps'] == list(DIAGNOSTIC_STEPS)
            and criteria['checkpointSteps'] == [500, 1000]
            and criteria['clusterGaussianIndex'] == 2435 and criteria['clusterOpacity'] == .005,
            'D1c prospective criteria differ')


class Evidence(d1.TensorArchive):
    """Lossless large-tensor chunks, then two bounded NPZ leaves per gate case."""
    def array(self, value, *, stride=None, device='cpu'):
        a = np.asarray(value)
        if a.nbytes <= 16 * 1024**2:
            return super().array(a, stride=stride, device=device)
        flat = a.reshape(-1); count = 16 * 1024**2 // a.dtype.itemsize
        refs = [super(Evidence, self).array(flat[start:start+count]) for start in range(0, flat.size, count)]
        return {'chunkedTensor': True, 'sha256': hashlib.sha256(a.tobytes(order='C')).hexdigest(),
                'dtype': a.dtype.str, 'shape': list(a.shape), 'stride': list(stride) if stride is not None else None,
                'device': device, 'finite': bool(np.isfinite(a).all()), 'nonfiniteCount': int((~np.isfinite(a)).sum()),
                'chunks': refs}

    def resolve(self, ref):
        if ref.get('chunkedTensor'):
            return np.concatenate([self.arrays[x['tensor']].reshape(-1) for x in ref['chunks']]).reshape(ref['shape'])
        return self.arrays[ref['tensor']]

    def shards(self):
        groups = [{}, {}]; totals = [0, 0]
        for key, value in sorted(self.arrays.items(), key=lambda item: (-item[1].nbytes, item[0])):
            index = 0 if totals[0] <= totals[1] else 1
            groups[index][key] = value; totals[index] += value.nbytes
        result = []
        for group in groups:
            output = io.BytesIO(); np.savez_compressed(output, **group); raw = output.getvalue()
            require(len(raw) <= MAX_FILE, 'D1c gate NPZ exceeds fixed bound; no truncation')
            result.append(raw)
        return result

    def training_shards(self):
        # Observation values are at most one 4096x4 binary32 family. The exact
        # sixteen snapshots contain at most fifty array references each. This
        # protects the existing per-leaf budget without dropping any evidence.
        require(self.raw_bytes <= 32*1024**2 and len(self.arrays) <= 800
                and all(a.nbytes <= 65536 and a.dtype == np.float32 and a.ndim <= 2 for a in self.arrays.values()),
                'training diagnostic raw evidence exceeds prospective packaging bound')
        groups = [{}, {}, {}, {}]; totals = [0, 0, 0, 0]
        for key, value in sorted(self.arrays.items(), key=lambda item: (-item[1].nbytes, item[0])):
            index = min(range(4), key=lambda i: (totals[i], i))
            groups[index][key] = value; totals[index] += value.nbytes
        result = []
        for group, total in zip(groups, totals):
            # These bounded dtype/shape/name NPY headers and ZIP64 metadata are
            # below1024 bytes/member; one percent covers DEFLATE worst expansion.
            upper = total + (total+99)//100 + len(group)*1024 + 4096
            require(total <= 8*1024**2+65536 and upper <= 10*1024**2,
                    'training shard conservative archive-size bound exceeded')
            output = io.BytesIO(); np.savez_compressed(output, **group); raw = output.getvalue()
            require(len(raw) <= upper, 'serialized training shard exceeded conservative bound')
            result.append(raw)
        return result


def cpu_reduce(partials, writes, offsets, order):
    result = np.zeros((len(offsets)-1, 9), np.float32)
    lengths = np.diff(offsets)
    for ordinal in range(int(lengths.max(initial=0))):
        valid = np.flatnonzero(lengths > ordinal)
        intersections = order[offsets[valid] + ordinal]
        for warp in range(8):
            active = writes[intersections, warp].astype(bool)
            g = valid[active]; i = intersections[active]
            result[g] = d1b.flush32(np.add(d1b.flush32(result[g]), d1b.flush32(partials[i, warp]), dtype=np.float32))
    require(np.isfinite(result).all(), 'D1c CPU serial reference nonfinite')
    return result[None]


def inputs(request, paths, training_mode=False):
    p = validate_request(request, training_mode); child = d1.load_child()
    for sha, path in paths.items():
        require(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == sha, 'D1c bound input bytes drift')
    training = child.io.read_json(paths[p['trainingSha256']]); history = child.io.read_json(paths[p['historySha256']])
    initial = child.io.load_arrays(paths[p['initialSha256']])
    expected = {p['initialSha256'], p['trainingSha256'], p['historySha256'],
                p['checkpoint500Sha256'], p['checkpoint1000Sha256'], *(f['displaySha256'] for f in training['frames'])}
    require(set(paths) == expected and len(training['frames']) == 7, 'D1c exact twelve-input closure differs')
    require(history['policy'] == POLICY and history['trainingSha256'] == p['trainingSha256']
            and history['datasetSha256'] == training['datasetSha256']
            and history['initialization']['initialStateSha256'] == p['initialSha256'], 'D1c frozen v1 lineage differs')
    require(set(initial) == set(GROUPS) and all(v.dtype == np.float32 and np.isfinite(v).all() for v in initial.values()),
            'D1c archived initialization invalid')
    images = [child.io.image_rgb(paths[f['displaySha256']], f['width'], f['height']) for f in training['frames']]
    require(all((f['width'], f['height']) == (512, 384) for f in training['frames']), 'frozen geometry differs')
    return p, child, training, history, initial, images


def runtime(child, history, torch=None, gsplat=None):
    if torch is None:
        import torch
        import gsplat
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1, 'bootstrap thread contract differs')
    reference = child.reference(torch, gsplat)
    require(reference == history['reference'] and not torch.are_deterministic_algorithms_enabled(),
            'D1c original native runtime or deterministic flags differ')
    import gsplat.cuda._wrapper as wrapper
    import gsplat.rendering as rendering
    for name, path in [('gsplat/cuda/_wrapper.py', wrapper.__file__), ('gsplat/rendering.py', rendering.__file__)]:
        require(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == d1.SOURCE_PINS[name], 'D1c native wrapper source drift')
    return torch, gsplat, wrapper, reference


def source_pins(diagnostic):
    return {**d1.SOURCE_PINS, 'oracle': hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
            'diagnosticExtension': hashlib.sha256(pathlib.Path(diagnostic.__file__).read_bytes()).hexdigest(),
            'd1Helper': hashlib.sha256(pathlib.Path(d1.__file__).read_bytes()).hexdigest(),
            'd1bHelper': hashlib.sha256(pathlib.Path(d1b.__file__).read_bytes()).hexdigest()}


def topology(args):
    ids = args[7].detach().cpu().numpy().copy()
    offsets = args[6].detach().cpu().numpy().reshape(-1).copy()
    require(len(offsets) == 768 and offsets.dtype == np.int64 and offsets[0] == 0
            and np.all(np.diff(offsets) >= 0) and offsets[-1] <= len(ids), 'invalid native tile ranges')
    csr_offsets, order = d1b.csr(ids)
    ends = np.r_[offsets[1:], len(ids)]
    for start, end in zip(offsets, ends):
        require(len(np.unique(ids[start:end])) == end-start, 'Gaussian appears twice in one tile')
    return ids, offsets, np.asarray(ends-offsets, np.int64), csr_offsets, order


def stress_state(initial, frame, state):
    result = {k: v.copy() for k, v in initial.items()}
    if state == 'zero':
        camera = frame['camera']; position = np.asarray(camera['center']) - np.asarray(camera['worldToCameraR'])[2]
        result['positions'][:] = position.astype(np.float32)
    elif state == 'cluster':
        for name in GROUPS: result[name][:] = initial[name][2435]
        result['opacityLogits'].fill(np.float32(np.log(.005/.995)))
    return result


def native_array_outputs(outputs):
    return d1b.combined_numpy([x.detach().cpu().numpy() if x is not None else None for x in outputs])


def gate_measure(torch, gsplat, child, wrapper, state, frame, image, archive, diagnostic):
    torch.manual_seed(7); torch.cuda.manual_seed_all(7)
    params, _ = d1.parameters_and_adam(torch, state, POLICY)
    target = torch.tensor(image.astype(np.float32)/255, device='cuda')
    included = torch.tensor(child.science.included_mask(512, 384, frame['masks']), device='cuda')
    forwards = []
    with d1.NativeObserver(torch, wrapper, archive) as observer:
        for repetition in range(1):
            prediction, alpha, meta = child.raster(torch, gsplat, child.normalized(torch, params), frame['camera'], 512, 384)
            loss = (prediction[0]-target).abs()[included].mean()
            forwards.append(archive.capture({'prediction': prediction, 'alpha': alpha,
                'metadataDefined': d1.defined_projection_metadata(meta), 'loss': loss}))
            if repetition == 0:
                raw_metadata = archive.capture(meta); loss.backward()
    require(all(archive.finite(row) for row in forwards), 'D1c nonfinite defined forward')
    args = observer.frozen[d1.NATIVE[0]]; native = observer.original(d1.NATIVE[0])
    ids, tile_offsets, populations, csr_offsets, order = topology(args)
    device_offsets = torch.tensor(csr_offsets, device='cuda'); device_order = torch.tensor(order, device='cuda')
    frozen = archive.capture(args); trials = []; first_partial = first_writes = first_reduced = None
    for repetition in range(3):
        require(archive.capture(args) == frozen, 'gate native input mutated before diagnostic')
        partials, writes = diagnostic.collect_partials(*args)
        reduced = diagnostic.deterministic_reduce(partials, writes, device_offsets, device_order)
        torch.cuda.synchronize()
        require(archive.capture(args) == frozen, 'gate native input mutated by diagnostic')
        p = partials.detach().cpu().numpy(); w = writes.detach().cpu().numpy(); r = reduced.detach().cpu().numpy()
        require(np.isfinite(p).all() and np.isfinite(r).all() and np.isin(w, [0, 1]).all()
                and np.all(p[w == 0] == 0), 'invalid or nonfinite emitted contributions')
        trials.append({'repetition': repetition, 'partials': archive.capture(partials),
                       'writes': archive.capture(writes), 'reduced': archive.capture(reduced)})
        if first_partial is None: first_partial, first_writes, first_reduced = p.copy(), w.copy(), r.copy()
    cpu = cpu_reduce(first_partial, first_writes, csr_offsets, order)
    stats = d1b.exact_statistics(first_partial, ids)
    original_result = native(*args)
    full_parity = d1b.parity(native_array_outputs(original_result), first_reduced, stats, archive)
    selected_tiles = []
    positive = np.flatnonzero(populations > 0)
    if len(positive):
        selected_tiles = sorted(set([int(positive[np.argmin(populations[positive])]), int(np.argmax(populations))]))
    tile_checks = []
    for tile in selected_tiles:
        start = int(tile_offsets[tile]); end = start + int(populations[tile]); gx = (tile % 32)*16; gy = (tile//32)*16
        for warp in range(8):
            mask = torch.zeros((1,384,512,1), dtype=args[14].dtype, device=args[14].device)
            mask[:, gy+2*warp:gy+2*warp+2, gx:gx+16, :] = 1
            local_args = list(args); local_args[14] = args[14]*mask; local_args[15] = args[15]*mask
            before = archive.capture(local_args); output = native(*local_args); torch.cuda.synchronize()
            require(archive.capture(local_args) == before, 'isolated native inputs mutated')
            expected = np.zeros((1,4096,9), np.float32)
            expected[0, ids[start:end]] = first_partial[start:end, warp]
            # A sole native global addition starts at +0 and uses FTZ. Normalize
            # the zero sign for numeric contribution semantics; retain both raw.
            observed = native_array_outputs(output)
            exact = d1b.flush32(expected, True).tobytes() == d1b.flush32(observed, True).tobytes()
            tile_checks.append({'tile': tile, 'warp': warp, 'inputs': before, 'inputsUnchanged': True,
                'nativeOutputs': archive.capture(output), 'extractedRaw': archive.array(expected), 'exactFtzZeroNormalized': exact})
    global_checks = []
    for warp in range(8):
        mask = torch.zeros((1,384,512,1), dtype=args[14].dtype, device=args[14].device)
        for y in range(0,384,16): mask[:,y+2*warp:y+2*warp+2,:,:] = 1
        local_args = list(args); local_args[14] = args[14]*mask; local_args[15] = args[15]*mask
        before = archive.capture(local_args); output = native(*local_args); torch.cuda.synchronize()
        require(archive.capture(local_args) == before, 'whole-image warp native inputs mutated')
        selected_writes = np.zeros_like(first_writes); selected_writes[:,warp] = first_writes[:,warp]
        expected = cpu_reduce(first_partial, selected_writes, csr_offsets, order)
        selected_partials = first_partial[:,warp:warp+1,:]
        global_checks.append({'warp': warp, 'inputs': before, 'inputsUnchanged': True,
            'nativeOutputs': archive.capture(output), 'cpuSerial': archive.array(expected),
            'parity': d1b.parity(native_array_outputs(output), expected, d1b.exact_statistics(selected_partials, ids), archive)})
    require(archive.capture(args) == frozen, 'gate frozen inputs changed')
    # Re-render the same state after the diagnostic/control calls. This checks
    # forward preservation across execution of the separate reduction path.
    for repetition in range(2):
        prediction, alpha, meta = child.raster(torch, gsplat, child.normalized(torch, params), frame['camera'], 512, 384)
        loss = (prediction[0]-target).abs()[included].mean()
        forwards.append(archive.capture({'prediction': prediction, 'alpha': alpha,
            'metadataDefined': d1.defined_projection_metadata(meta), 'loss': loss}))
    require(all(archive.finite(row) for row in forwards), 'nonfinite post-diagnostic native forward')
    written_later_batches = 0; max_active_intersections = 0; max_active_batches = 0
    for start, population in zip(tile_offsets, populations):
        # Original traverses from the final intersection backwards in batches.
        # b>=1 addresses offsets strictly before population-256.
        if population > 256:
            written_later_batches += int(first_writes[int(start):int(start+population-256)].sum())
        active_local = np.flatnonzero(first_writes[int(start):int(start+population)].any(axis=1))
        max_active_intersections = max(max_active_intersections, len(active_local))
        max_active_batches = max(max_active_batches, len(np.unique((population-1-active_local)//256)))
    return {'forwards': forwards, 'rawProjectionMetadata': raw_metadata, 'nativeInputs': frozen,
            'nativeFullOutputs': archive.capture(original_result), 'originalBackward': observer.calls,
            'trials': trials, 'csr': archive.capture({'offsets': csr_offsets, 'order': order, 'gaussianIds': ids}),
            'tilePopulations': archive.array(populations), 'cpuSerial': archive.array(cpu),
            'cpuSerialExact': cpu.tobytes() == first_reduced.tobytes(), 'fullParity': full_parity,
            'isolatedTileChecks': tile_checks, 'wholeImageWarpChecks': global_checks,
            'coverage': {'intersections': len(ids), 'activeWrites': int(first_writes.sum()),
                         'visibleGaussians': int(((archive.resolve(raw_metadata['radii'])>0).all(axis=-1)).sum()),
                         'emptyTiles': int(np.count_nonzero(populations == 0)),
                         'maxTilePopulation': int(populations.max(initial=0)),
                         'maxTileBatches': int((populations.max(initial=0)+255)//256),
                         'activeWritesInLaterBatches': written_later_batches,
                         'maxActiveIntersectionsPerTile': max_active_intersections,
                         'maxActiveBatchesPerTile': max_active_batches,
                         'selectedTileIndices': selected_tiles,
                         'nonzeroRawTerms': int(np.count_nonzero(first_partial)),
                         'subnormalRawTerms': int(np.count_nonzero((np.abs(first_partial)>0)&(np.abs(first_partial)<2**-126))),
                         'rawNegativeZeroTerms': int(np.count_nonzero(first_partial.view(np.uint32)==0x80000000))}}


def parity_pass(value):
    return all(value[k] for k in ('pairBoundPassed', 'nativeToExactSumPassed', 'deterministicToExactSumPassed'))


def gate_verdict(case, m):
    trials = m['trials']; forwards = m['forwards']
    same = lambda values: all(digest(v) == digest(values[0]) for v in values)
    checks = {'definedForwardExact': same(forwards),
              'partialsExact': len({r['partials']['sha256'] for r in trials}) == 1,
              'writeMasksExact': len({r['writes']['sha256'] for r in trials}) == 1,
              'reducedExact': len({r['reduced']['sha256'] for r in trials}) == 1,
              'cpuSerialExact': m['cpuSerialExact'], 'fullRasterBounds': parity_pass(m['fullParity']),
              'isolatedNativeContributionsExact': all(c['exactFtzZeroNormalized'] for c in m['isolatedTileChecks']),
              'wholeImageWarpBounds': all(parity_pass(c['parity']) for c in m['wholeImageWarpChecks']),
              'zeroBranch': case['state'] != 'zero' or (m['coverage']['intersections'] == 0 and m['coverage']['nonzeroRawTerms'] == 0),
              'multiBatchBranch': case['state'] != 'cluster' or (m['coverage']['maxTilePopulation'] > 256
                    and m['coverage']['activeWritesInLaterBatches'] > 0
                    and m['coverage']['maxActiveIntersectionsPerTile'] > 256
                    and m['coverage']['maxActiveBatchesPerTile'] > 1)}
    return {'passed': all(checks.values()), 'checks': checks, 'stopRequired': not all(checks.values())}


def write_outputs(destination, report, leaves):
    records = []
    for name, raw in leaves:
        require(len(raw) <= MAX_FILE, 'D1c output exceeds32MiB; no truncation')
        with (pathlib.Path(destination)/name).open('wb') as out: out.write(raw)
        records.append({'basename': name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)})
    report['tensors'] = records
    return records


def run_gate(request, paths, destination, *, diagnostic, criteria, build_manifest, torch=None, gsplat=None):
    validate_criteria(criteria)
    p, child, training, history, initial, images = inputs(request, paths)
    torch, gsplat, wrapper, identity = runtime(child, history, torch, gsplat)
    case = next(c for c in GATE_CASES if c['id'] == p['selector']); frame = training['frames'][case['viewIndex']]
    if case['state'] in CHECKPOINT_PINS:
        checkpoint = child.io.load_arrays(paths[CHECKPOINT_PINS[case['state']]])
        state = {k: checkpoint[k] for k in GROUPS}
    else: state = stress_state(initial, frame, case['state'])
    require(all(a.dtype == np.float32 and np.isfinite(a).all() for a in state.values()), 'gate raw state invalid')
    archive = Evidence(torch); state_record = archive.capture(state); began = time.monotonic()
    measurements = gate_measure(torch, gsplat, child, wrapper, state, frame, images[case['viewIndex']], archive, diagnostic)
    report = {'schema': 'forensic-spatial-d1c-gate/v1', 'success': True, 'scientificQualification': False,
              'trainingPerformed': False, 'request': request, 'requestCanonicalSha256': digest(request),
              'sourcePins': source_pins(diagnostic), 'criteriaCanonicalSha256': digest(criteria),
              'buildManifestCanonicalSha256': digest(build_manifest), 'case': case, 'frame': frame,
              'reference': identity, 'rawParameterState': state_record, 'measurements': measurements,
              'gate': gate_verdict(case, measurements),
              'resources': {'elapsedSeconds': time.monotonic()-began, 'torchPeakAllocatedBytes': torch.cuda.max_memory_allocated(),
                  'torchPeakReservedBytes': torch.cuda.max_memory_reserved(), 'uncompressedTensorBytes': archive.raw_bytes},
              'limitations': ['Gate-only parameter states do not train or change the original fixture.',
                  'Isolated selected tiles verify every native component there; whole-image warp checks cover every contributor in aggregate. This is a bounded generalization test, not universal compiled-contribution equality.']}
    validate_gate_outputs(request, report, archive.arrays)
    shards = archive.shards(); write_outputs(destination, report, [('d1c-gate-0.npz', shards[0]), ('d1c-gate-1.npz', shards[1])])
    raw = encoded(report); require(len(raw) <= 1024**2, 'gate JSON exceeds fixed1MiB bound')
    with (pathlib.Path(destination)/'d1c-gate.json').open('wb') as out: out.write(raw)
    return {'schema': report['schema'], 'success': True, 'gatePassed': report['gate']['passed'],
            'outputs': [{'basename': 'd1c-gate.json', 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}, *report['tensors']]}


def inspect_evidence(report, arrays):
    used = set()
    def inspect(value):
        if isinstance(value, dict) and 'tensor' in value:
            a = arrays[value['tensor']]; used.add(value['tensor'])
            require(a.dtype.str == value['dtype'] and list(a.shape) == value['shape']
                    and hashlib.sha256(a.tobytes()).hexdigest() == value['sha256']
                    and bool(np.isfinite(a).all()) == value['finite'], 'D1c tensor descriptor drift')
        elif isinstance(value, dict):
            for v in value.values(): inspect(v)
            if value.get('chunkedTensor'):
                a = np.concatenate([arrays[x['tensor']].reshape(-1) for x in value['chunks']]).reshape(value['shape'])
                require(a.dtype.str == value['dtype'] and hashlib.sha256(a.tobytes()).hexdigest() == value['sha256'],
                        'D1c lossless chunk reconstruction differs')
        elif isinstance(value, list):
            for v in value: inspect(v)
    inspect(report); require(used == set(arrays), 'D1c unreferenced evidence')


def validate_gate_outputs(request, report, arrays):
    if set(arrays) == {'d1c-gate-0.npz', 'd1c-gate-1.npz'}:
        merged = {}
        for archive in arrays.values():
            require(not set(merged).intersection(archive.files), 'duplicate tensor names across gate shards')
            merged.update({name: archive[name] for name in archive.files})
        arrays = merged
    p = validate_request(request)
    require(report['schema'] == 'forensic-spatial-d1c-gate/v1' and report['request'] == request
            and report['requestCanonicalSha256'] == digest(request) and report['success'] is True
            and report['scientificQualification'] is False and report['trainingPerformed'] is False
            and report['case']['id'] == p['selector'], 'gate identity differs')
    inspect_evidence(report, arrays)
    m = report['measurements']
    require(len(m['forwards']) == len(m['trials']) == 3 and len(m['wholeImageWarpChecks']) == 8
            and len(m['isolatedTileChecks']) == len(m['coverage']['selectedTileIndices'])*8,
            'gate control coverage incomplete')
    require(report['gate'] == gate_verdict(report['case'], m), 'gate verdict differs from measurements')
    return {'complete': True, 'gatePassed': report['gate']['passed']}


class TrainingObserver:
    def __init__(self, torch, gsplat, wrapper, child, initial, archive, diagnostic, mode):
        self.torch, self.gsplat, self.wrapper, self.child = torch, gsplat, wrapper, child
        self.initial, self.archive, self.diagnostic, self.mode = initial, archive, diagnostic, mode
        self.rows, self.snapshots, self.current, self.parameters, self.optimizer = [], [], None, None, None
        self.rng = None; self.step = 0; self.original_factory = wrapper._make_lazy_cuda_func
        self.time_reduction = 0.; self.time_observation = 0.

    def hashes(self, value):
        if self.torch.is_tensor(value): value = value.detach().cpu().contiguous().numpy()
        if isinstance(value, np.ndarray):
            require(np.isfinite(value).all(), 'D1c nonfinite observed scientific state')
            return {'sha256': hashlib.sha256(value.tobytes(order='C')).hexdigest(),
                    'dtype': value.dtype.str, 'shape': list(value.shape)}
        if isinstance(value, dict): return {str(k): self.hashes(v) for k, v in value.items()}
        if isinstance(value, (tuple, list)): return [self.hashes(v) for v in value]
        return value

    def rng_hashes(self):
        return {'numpy': digest(self.rng.bit_generator.state),
                'torchCpu': self.hashes(self.torch.get_rng_state()), 'torchCuda': self.hashes(self.torch.cuda.get_rng_state())}

    def finish_step(self):
        if self.current is None or 'afterConstraints' in self.current: return
        self.current['afterConstraints'] = self.hashes(self.parameters)
        if self.step in DIAGNOSTIC_STEPS:
            self.snapshots[-1]['afterConstraints'] = self.archive.capture(self.parameters)

    def optimizer_factory(self, groups, **kwargs):
        optimizer = self.torch.optim.Adam(groups, **kwargs)
        self.optimizer = optimizer; self.parameters = {g['name']: g['params'][0] for g in optimizer.param_groups}
        original_step = optimizer.step
        def observed_step(*args, **kw):
            start = time.monotonic()
            gradients = {k: p.grad for k, p in self.parameters.items()}
            before = {'parameters': self.parameters, 'gradients': gradients, 'adam': d1.adam_state(self.parameters, optimizer)}
            self.current['gradients'] = self.hashes(gradients)
            self.current['adamBefore'] = self.hashes(d1.adam_state(self.parameters, optimizer))
            if self.step in DIAGNOSTIC_STEPS:
                self.snapshots.append({'iteration': self.step, 'beforeAdam': self.archive.capture(before)})
            self.time_observation += time.monotonic()-start
            result = original_step(*args, **kw)
            start = time.monotonic()
            after = {'parameters': self.parameters, 'adam': d1.adam_state(self.parameters, optimizer)}
            self.current['afterAdamBeforeConstraints'] = self.hashes(after)
            self.current['rngAfter'] = self.rng_hashes()
            if self.step in DIAGNOSTIC_STEPS: self.snapshots[-1]['afterAdamBeforeConstraints'] = self.archive.capture(after)
            self.time_observation += time.monotonic()-start
            return result
        optimizer.step = observed_step
        return optimizer

    def __enter__(self):
        self.original_initialization = self.child.initialization
        self.original_raster = self.child.raster; self.original_snapshot = self.child.snapshot
        def initialize(training, images, policy):
            regenerated, rng, record, cell = self.original_initialization(training, images, policy)
            self.rng = rng; self.rng_initial = rng.bit_generator.state
            self.initial_comparison = {k: regenerated[k].tobytes() == self.initial[k].tobytes() for k in GROUPS}
            require(all(self.initial_comparison.values()), 'frozen initializer no longer reproduces archived initial tensors')
            return {k: v.copy() for k, v in self.initial.items()}, rng, record, cell
        def raster(*args, **kwargs):
            began = time.monotonic(); self.finish_step(); self.step += 1
            require(self.step <= 1000, 'more than frozen1000 training forwards')
            self.current = {'iteration': self.step, 'before': self.hashes(self.parameters),
                            'rngAfterViewSelection': self.rng_hashes(), 'nativeBackward': []}
            self.rows.append(self.current); self.time_observation += time.monotonic()-began
            output = self.original_raster(*args, **kwargs)
            began = time.monotonic()
            self.current['forward'] = self.hashes({'prediction': output[0], 'alpha': output[1],
                'metadataDefined': d1.defined_projection_metadata(output[2])})
            self.time_observation += time.monotonic()-began
            return output
        def snapshot(*args, **kwargs):
            self.finish_step(); return self.original_snapshot(*args, **kwargs)
        def factory(name):
            native = self.original_factory(name)
            if name not in d1.NATIVE: return native
            def backward(*args, **kwargs):
                require(not kwargs, 'native backward keyword ABI differs')
                extra = {}
                if name == d1.NATIVE[0]:
                    began = time.monotonic()
                    ids, tile_offsets, populations, offsets, order = topology(args)
                    extra['topology'] = {'intersectionCount': len(ids), 'maxTilePopulation': int(populations.max(initial=0)),
                        'tileOffsets': self.hashes(tile_offsets), 'gaussianIds': self.hashes(ids)}
                    self.time_observation += time.monotonic()-began
                    if self.mode == 'deterministic':
                        began = time.monotonic()
                        partials, writes = self.diagnostic.collect_partials(*args)
                        reduced = self.diagnostic.deterministic_reduce(partials, writes,
                            self.torch.tensor(offsets, device='cuda'), self.torch.tensor(order, device='cuda'))
                        result = d1b.native_outputs(reduced)
                        self.torch.cuda.synchronize(); self.time_reduction += time.monotonic()-began
                    else: result = native(*args)
                else: result = native(*args)
                began = time.monotonic()
                self.current['nativeBackward'].append({'op': name, 'outputs': self.hashes(result), **extra})
                self.time_observation += time.monotonic()-began
                return result
            return backward
        self.child.initialization = initialize; self.child.raster = raster; self.child.snapshot = snapshot
        self.wrapper._make_lazy_cuda_func = factory
        # Only Adam construction is observed. Every other Torch attribute is the
        # same original object; no global module or deterministic flag changes.
        original_torch = self.torch; observed_optim = types.SimpleNamespace(Adam=self.optimizer_factory)
        class TorchFacade:
            optim = observed_optim
            def __getattr__(self, name): return getattr(original_torch, name)
        return TorchFacade()

    def __exit__(self, *args):
        self.wrapper._make_lazy_cuda_func = self.original_factory
        self.child.initialization = self.original_initialization; self.child.raster = self.original_raster
        self.child.snapshot = self.original_snapshot


def run_training(request, paths, destination, *, diagnostic, criteria, build_manifest,
                 mode, child, torch, gsplat, reference, initial_path):
    validate_criteria(criteria)
    validate_training_request(request, mode, criteria)
    require(hashlib.sha256(pathlib.Path(child.__file__).read_bytes()).hexdigest()
            == d1.SOURCE_PINS['spatial_gpu_child.py'], 'passed frozen child drift')
    p = request['parameters']; training = child.io.read_json(paths[p['trainingSha256']])
    require(set(paths) == {p['trainingSha256'], *(f['displaySha256'] for f in training['frames'])},
            'training read closure must be original eight inputs only')
    for sha, path in paths.items():
        require(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == sha, 'training input drift')
    require(hashlib.sha256(pathlib.Path(initial_path).read_bytes()).hexdigest() == criteria['initialSha256'],
            'archived initial bytes drift')
    initial = child.io.load_arrays(initial_path)
    torch, gsplat, wrapper, identity = runtime(child, {'reference': criteria['reference']}, torch, gsplat)
    require(reference == identity, 'passed bootstrap reference differs')
    archive = Evidence(torch)
    observer = TrainingObserver(torch, gsplat, wrapper, child, initial, archive, diagnostic, mode)
    began = time.monotonic()
    with observer as facade: child.train(request, paths, pathlib.Path(destination), facade, gsplat, identity)
    history = child.io.read_json(pathlib.Path(destination)/'training-history.json')
    require(len(observer.rows) == 1000 and [x['iteration'] for x in observer.snapshots] == list(DIAGNOSTIC_STEPS),
            'D1c full trajectory observation incomplete')
    require(history['policy'] == POLICY and history['initialization']['initialStateSha256'] == criteria['initialSha256'],
            'frozen training policy or serialized initial bytes drift')
    require(digest([r['frameId'] for r in history['iterations']]) == criteria['viewSequenceCanonicalSha256'],
            'D1c sampled TRAIN view sequence changed')
    for row, actual in zip(observer.rows, history['iterations']):
        row['frameId'] = actual['frameId']; row['loss'] = actual['loss']; row['gaussianCount'] = actual['gaussianCount']
        require([c['op'] for c in row['nativeBackward']] == list(d1.NATIVE) and 'afterConstraints' in row,
                'D1c perstep native or constrained state missing')
    raw_trace = b''.join(encoded(row)+b'\n' for row in observer.rows)
    require(len(raw_trace) <= MAX_FILE, 'trajectory exceeds output bound')
    with (pathlib.Path(destination)/'d1c-trajectory.jsonl').open('wb') as out: out.write(raw_trace)
    tensor_records = []
    for index, raw_tensors in enumerate(archive.training_shards()):
        name = 'd1c-diagnostics-'+str(index)+'.npz'
        with (pathlib.Path(destination)/name).open('wb') as out: out.write(raw_tensors)
        tensor_records.append({'basename': name, 'sha256': hashlib.sha256(raw_tensors).hexdigest(), 'byteLength': len(raw_tensors)})
    report = {'schema': 'forensic-spatial-d1c-training/v1', 'success': True, 'scientificQualification': False,
              'trainingPerformed': True, 'mode': mode, 'request': request, 'requestCanonicalSha256': digest(request),
              'sourcePins': source_pins(diagnostic), 'criteriaCanonicalSha256': digest(criteria),
              'buildManifestCanonicalSha256': digest(build_manifest), 'reference': identity,
              'frozenPolicy': POLICY, 'checkpointSteps': [500,1000], 'diagnosticSteps': list(DIAGNOSTIC_STEPS),
              'criteria': criteria,
              'regeneratedCpuExact': observer.initial_comparison, 'numpyRngAfterInitialization': observer.rng_initial,
              'diagnostics': observer.snapshots, 'completeIterations': 1000,
              'trajectory': {'basename': 'd1c-trajectory.jsonl', 'sha256': hashlib.sha256(raw_trace).hexdigest(), 'byteLength': len(raw_trace)},
              'tensors': tensor_records,
              'originalHistory': child.io.blob(pathlib.Path(destination)/'training-history.json','application/json'),
              'resources': {'elapsedSeconds': time.monotonic()-began, 'observerSeconds': observer.time_observation,
                  'diagnosticReductionSeconds': observer.time_reduction, 'torchPeakAllocatedBytes': torch.cuda.max_memory_allocated(),
                  'torchPeakReservedBytes': torch.cuda.max_memory_reserved(), 'uncompressedDiagnosticBytes': archive.raw_bytes},
              'limitations': ['Only the separate raster backward global reduction differs between experimental arms.',
                  'Additional observation snapshots are not continuation checkpoints; original checkpoint schedule remains500/1000.',
                  'Repeatability is judged by the existing frozen v1 policy; this report does not establish accuracy, fixture validity or v2 qualification.']}
    validate_training_outputs(request, report, archive.arrays, observer.rows)
    raw_report = encoded(report); require(len(raw_report) <= 1024**2, 'training diagnostic report exceeds1MiB')
    with (pathlib.Path(destination)/'d1c-training.json').open('wb') as out: out.write(raw_report)
    return {'schema': report['schema'], 'success': True, 'outputs': [
        {'basename': 'd1c-training.json', 'sha256': hashlib.sha256(raw_report).hexdigest(), 'byteLength': len(raw_report)},
        report['trajectory'], *report['tensors']]}


def validate_training_request(request, mode, criteria):
    require(request == criteria['originalTrainingRequest'] and mode in ('atomic','deterministic'),
            'original scientific request or controlled mode differs')


def validate_training_outputs(request, report, arrays, rows):
    shard_names = ['d1c-diagnostics-'+str(i)+'.npz' for i in range(4)]
    if set(arrays) == set(shard_names):
        merged = {}
        for archive in arrays.values():
            require(not set(merged).intersection(archive.files), 'duplicate tensor names across training shards')
            merged.update({name: archive[name] for name in archive.files})
        arrays = merged
    validate_training_request(request, report['mode'], report['criteria'])
    require(report['schema'] == 'forensic-spatial-d1c-training/v1' and report['success'] is True
            and report['scientificQualification'] is False and report['trainingPerformed'] is True
            and report['request'] == request
            and report['requestCanonicalSha256'] == digest(request) and report['frozenPolicy'] == POLICY
            and report['checkpointSteps'] == [500,1000] and report['diagnosticSteps'] == list(DIAGNOSTIC_STEPS)
            and report['completeIterations'] == 1000, 'D1c training report scope differs')
    require([r['basename'] for r in report['tensors']] == shard_names
            and all(0 < r['byteLength'] <= 10*1024**2 for r in report['tensors']), 'training diagnostic shards differ')
    inspect_evidence(report, arrays)
    require(len(rows) == 1000 and [r['iteration'] for r in rows] == list(range(1,1001))
            and [r['iteration'] for r in report['diagnostics']] == list(DIAGNOSTIC_STEPS), 'training coverage differs')
    for row in rows:
        require(set(row['gradients']) == set(GROUPS) and set(row['afterConstraints']) == set(GROUPS)
                and [c['op'] for c in row['nativeBackward']] == list(d1.NATIVE)
                and np.isfinite(row['loss']) and row['gaussianCount'] == 4096, 'trajectory fields incomplete')
    return {'complete': True, 'iterations': 1000, 'mode': report['mode']}
