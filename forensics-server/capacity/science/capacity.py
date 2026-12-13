"""Capacity observation around the unchanged, privately loaded numerical child.

This module launches nothing and changes no persistent authority. The existing
governed worker supplies the frozen request, exact file grants and loaded runtime.
Only metadata globals, observational hooks and the already measured D1c raster
backward interceptor are installed, then restored even when execution fails. The existing count-dependent initializer
is retained; the independent training-view RNG is paired to sealed D3 state.
"""
import copy
import hashlib
import importlib.util
import inspect
import json
import pathlib
import time
import types

import numpy as np

EXPERIMENT_ID = 'cd714d1d-4cbc-4bb0-a942-dad09b445c21'
SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
GROUPS = ('positions', 'logScales', 'rotations', 'opacityLogits', 'colorLogits')
CHECKPOINTS = (500, 1000)
OBSERVATION_STEPS = (1, 2, 5, 10, 25, 50, *range(100, 1001, 100))
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'checkpointEvery': 500, 'initialGaussians': 4096, 'maxGaussians': 4096,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
HISTORICAL_DIAGNOSTIC_SHA = '783b57765274429eaf3d8426062737e16dc6e2419869be8278ecd78795867d53'
CAPACITY_LEVELS = (4096, 8192, 16384)
PRODUCTION_SHA = 'ef2be3ff02d827cf0b8e36393b360487d028f8245a162e62d2ecb384ac30c1a3'
SOURCE_PINS = {
    'spatial_gpu_child.py': 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5',
    'spatial_d1c.py': 'f2a76549af0ac2671c6f54ed60e15dff51904e1b834bfa0cff8a7f6febc5e791',
    'spatial_d1b_oracle.py': '4cf44ef9811b52eff107518d079893b7451d1f4c3748c35e72430126cde6025d',
    'spatial_d1_oracle.py': 'd35507c1a06f8cc8af3d05c2e7781555cd5e26b64d5e9ba7b8c43be34c2dd07d',
    'spatial_math.py': 'd5f22ee925c8a823ba4b8fd7833ed1ba753af4c10d2a1ca211817f6c824bebf7',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': 'c11504160e9e518ddde2e9c709f149038a5b89918a0cd9c6bf532b25bb9bd773',
}
WRAPPER_PINS = {
    'gsplat.cuda._wrapper': '940fb323a12e71ec4263f3e33cc4ce5aaa7b2e1b901efc8261eb9650273abadd',
    'gsplat.rendering': 'c6318ba036938d9391c1733caa14ad3fb394223a06a0b4a6af98782e54596a9f',
}
FUNCTIONS = ('train', 'render', 'initialization', 'snapshot', 'raster', 'normalized', 'tensor_camera')
LIMITATIONS = [
    'Fixed generator ground-truth cameras are admitted synthetic camera authority, not an F4 reconstruction.',
    'Only the seven frozen TRAIN images and their cameras enter optimization; validation and held-out pixels are absent from its file grants.',
    'Fixed-count 4096/8192/16384-Gaussian SH0 masked display-RGB L1 fit; no densification, pruning, camera optimization, exposure compensation or view-dependent color.',
    'The count-generalized D1c collector/reducer preserves arithmetic and accumulation order; repeatability of this Capacity execution is checked separately and is not an accuracy qualification.',
    'Random TRAIN-camera-frustum initialization can yield incorrect geometry; appearance fit does not validate geometry or authenticity.',
    'All capacities use1000updates and the exact sealed D3 TRAIN-view sequence; count-dependent initializer sampling and footprints are recorded. Validation is report-only.',
    'The Torch allocator budget is not a device-wide kernel cap; the existing guardian and sealed whole-process resource evidence remain authoritative.',
]
MAX_JSON = 1024 ** 2
BACKWARD_DESCRIPTION = 'Raster backward uses the capacity-count generalization of the D1c diagnostic collector and serial RN+FTZ reducer; projection backward remains the pinned native operation. Capacity controlled repeats are evaluated separately.'


def require(value, message):
    if not value:
        raise ValueError('Capacity: ' + message)


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def file_sha(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def sha(value):
    return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)


def write_json(path, value):
    raw = encoded(value)
    require(len(raw) <= MAX_JSON, 'bounded JSON output exceeded; no truncation')
    pathlib.Path(path).write_bytes(raw)
    return {'basename': pathlib.Path(path).name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def policy_for(count):
    require(type(count) is int and count in CAPACITY_LEVELS, 'capacity outside frozen ladder')
    return {**POLICY, 'initialGaussians': count, 'maxGaussians': count}


def transported_rng(state):
    state = copy.deepcopy(state)
    state['state'] = {k: str(v) for k, v in state['state'].items()}
    return state


def paired_rng(criteria):
    state = copy.deepcopy(criteria['pairedViewRngState'])
    require(state['bit_generator'] == 'PCG64' and set(state['state']) == {'state','inc'}, 'paired PCG64 schema differs')
    for key, value in state['state'].items():
        require(isinstance(value, str) and value.isdecimal(), '128-bit RNG transport must be decimal strings')
        state['state'][key] = int(value)
    return state


def topology(args, helper, count):
    ids = args[7].detach().cpu().numpy().copy()
    offsets = args[6].detach().cpu().numpy().reshape(-1).copy()
    require(len(offsets) == 768 and offsets.dtype == np.int64 and offsets[0] == 0
            and np.all(np.diff(offsets) >= 0) and offsets[-1] <= len(ids), 'invalid native tile ranges')
    csr_offsets, order = helper.d1b.csr(ids, gaussians=count)
    ends = np.r_[offsets[1:], len(ids)]
    for start, end in zip(offsets, ends):
        require(len(np.unique(ids[start:end])) == end-start, 'Gaussian appears twice in one tile')
    return ids, offsets, np.asarray(ends-offsets, np.int64), csr_offsets, order


def validate_criteria(criteria):
    require(criteria['schema'] == 'forensic-spatial-capacity-science/v1'
            and criteria['experimentId'] == EXPERIMENT_ID and criteria['policy'] == POLICY
            and criteria['observationSteps'] == list(OBSERVATION_STEPS)
            and criteria['sourcePins'] == SOURCE_PINS and criteria['capacityLevels'] == list(CAPACITY_LEVELS), 'prospective science contract differs')
    authority = criteria['cameraAuthority']
    require(authority['authorityType'] == 'GENERATOR_GROUND_TRUTH'
            and authority['admissionId'] == '543f5fff-0f88-4cee-a19d-52333e1272b3'
            and authority['admissionSha256'] == '88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde'
            and authority['datasetId'] == '3f7e6c25-f007-4dec-a0b4-9f8e5139c32b'
            and authority['datasetSha256'] == criteria['datasetSha256']
            == 'cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d',
            'admitted generator camera authority differs')
    require(sha(criteria['trainingSha256']) and len(criteria['trainFrameIds']) == 7
            and len(set(criteria['trainFrameIds'])) == 7, 'TRAIN projection identity differs')
    require(set(criteria['renderViews']) == {'validation', 'held-out'}
            and len(criteria['renderViews']['validation']) == 1 and len(criteria['renderViews']['held-out']) == 4,
            'frozen render membership differs')
    return criteria


def validate_request(request, criteria, action):
    validate_criteria(criteria)
    require(set(request) == {'action', 'gpuBudgetBytes', 'parameters'}
            and request['action'] == action and request['gpuBudgetBytes'] == 8589934592,
            'scientific request envelope differs')
    p = request['parameters']; binding = p['capacity']
    require(set(binding) == ({'experimentId', 'freezeSha256', 'stage', 'gaussianCount', 'repeatIndex'}
            if action == 'gaussian-train' else {'experimentId', 'freezeSha256', 'stage', 'gaussianCount', 'repeatIndex', 'checkpoint'}),
            'Capacity execution binding fields differ')
    require(binding['experimentId'] == EXPERIMENT_ID and sha(binding['freezeSha256'])
            and type(binding['repeatIndex']) is int and binding['repeatIndex'] in (0, 1)
            and binding['gaussianCount'] in CAPACITY_LEVELS
            and (binding['gaussianCount'] != 4096 or binding['repeatIndex'] == 0)
            and binding['stage'] == ('train' if action == 'gaussian-train' else 'render'),
            'Capacity execution binding differs')
    require(p['datasetSha256'] == criteria['datasetSha256'], 'dataset identity differs')
    if action == 'gaussian-train':
        require(set(p) == {'policy', 'trainingSha256', 'datasetSha256', 'capacity'}
                and p['policy'] == policy_for(binding['gaussianCount']) and p['trainingSha256'] == criteria['trainingSha256'],
                'capacity-only training policy differs')
    else:
        require(set(p) == {'policy', 'stateSha256', 'datasetSha256', 'views', 'capacity'}
                and binding['repeatIndex'] == 0 and binding['checkpoint'] == 1000
                and sha(p['stateSha256']), 'Capacity render checkpoint differs')
        policy = p['policy']
        require(policy == {'version': 'spatial-render-policy/v1', 'mode': policy['mode'],
                           'frameIds': [v['frameId'] for v in p['views']], 'camera': None, 'background': [0, 0, 0]}
                and policy['mode'] in ('validation', 'held-out')
                and p['views'] == criteria['renderViews'][policy['mode']]
                and len(p['views']) == (1 if policy['mode'] == 'validation' else 4)
                and all(v['split'] == policy['mode'] and (v['width'], v['height']) == (512, 384) for v in p['views']),
                'render policy differs from frozen observed views')
    numerical = copy.deepcopy(request)
    del numerical['parameters']['capacity']
    return numerical


def verify_sources(child):
    root = pathlib.Path(child.__file__).resolve().parent
    require(all(file_sha(root/name) == pin for name, pin in SOURCE_PINS.items()), 'frozen numerical source drift')
    require(pathlib.Path(child.__file__).name == 'spatial_gpu_child.py', 'unrecognized numerical child')
    return {name: hashlib.sha256(inspect.getsource(getattr(child, name)).encode()).hexdigest() for name in FUNCTIONS}


def helpers(child):
    path = pathlib.Path(child.__file__).with_name('spatial_d1c.py')
    spec = importlib.util.spec_from_file_location('capacity_frozen_d1c_helpers', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def verify_runtime(child, torch, gsplat, reference, diagnostic, criteria, build_manifest):
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1
            and not torch.are_deterministic_algorithms_enabled(), 'original runtime flags/threads differ')
    require(reference == child.reference(torch, gsplat) == criteria['reference']
            and reference['implementationSha256'] == PRODUCTION_SHA, 'pinned native runtime differs')
    require(build_manifest['productionExtensionSha256'] == PRODUCTION_SHA
            and build_manifest['diagnosticExtension']['sha256'] == criteria['capacityDiagnosticSha256'],
            'frozen native build identity differs')
    if diagnostic is not None:
        require(file_sha(diagnostic.__file__) == criteria['capacityDiagnosticSha256'], 'frozen capacity extension drift')
        require(diagnostic.build_info() == {
            'schema': 'forensic-spatial-capacity-native/v1',
            'capacityLevels': CAPACITY_LEVELS,
            'parentSourceSha256': 'a8dc4336adfd4120d347ae03c2fd28ba66cdfbec0686185f36f53cf89c54dd6d',
            'componentOrder': 'means2d:2,conics:3,colors:3,opacities:1',
            'originalSourceSha256': '00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e',
            'accumulation': 'original active writes only; intersection ascending, then warp ascending; explicit binary32 RN and signed-zero FTZ'},
            'native diagnostic ABI differs')
    wrapper = None
    for name, pin in WRAPPER_PINS.items():
        module = importlib.import_module(name)
        require(file_sha(module.__file__) == pin, 'gsplat wrapper source drift')
        if name == 'gsplat.cuda._wrapper': wrapper = module
    return wrapper


def verify_paths(paths, expected):
    require(set(paths) == set(expected) and all(file_sha(path) == key for key, path in paths.items()),
            'exact scientific read closure or bytes differ')


class Metadata:
    """Private-module metadata adapter; no numerical function replacement."""
    def __init__(self, child, request, criteria):
        self.child, self.request, self.criteria = child, request, criteria

    def __enter__(self):
        self.original = self.child.dataset_tools, self.child.LIMITATIONS, self.child.io
        self.functions = {name: getattr(self.child, name) for name in FUNCTIONS}
        self.child.dataset_tools = types.SimpleNamespace(SCOPE=SCOPE, COORDINATES=self.original[0].COORDINATES,
                                                        LIMITATIONS=list(LIMITATIONS))
        self.child.LIMITATIONS = list(LIMITATIONS)
        original_io = self.original[2]
        def write(path, value, *args, **kwargs):
            if pathlib.Path(path).name == 'training-history.json':
                value = copy.deepcopy(value)
                value['determinism']['gpuAtomics'] = BACKWARD_DESCRIPTION
            elif pathlib.Path(path).name == 'render.json':
                value = copy.deepcopy(value)
                value.update(schema='forensic-spatial-capacity-render/v1',
                             cameraAuthority=self.criteria['cameraAuthority'], capacity=self.request['parameters']['capacity'])
            return original_io.write_json(path, value, *args, **kwargs)
        self.child.io = types.SimpleNamespace(**{**vars(original_io), 'write_json': write})
        return self

    def __exit__(self, *_):
        self.child.dataset_tools, self.child.LIMITATIONS, self.child.io = self.original
        require(all(getattr(self.child, name) is function for name, function in self.functions.items()),
                'scientific function identity was not restored')


class Observer:
    def __init__(self, child, torch, gsplat, wrapper, diagnostic, helper, count, criteria):
        self.child, self.torch, self.gsplat = child, torch, gsplat
        self.count, self.criteria = count, criteria
        self.native_gate = None
        self.wrapper, self.diagnostic, self.helper = wrapper, diagnostic, helper
        self.rows, self.checkpoints = [], []
        self.current = None; self.step = 0; self.rng = None
        self.parameters = None; self.optimizer = None
        self.native_counts = {name: 0 for name in helper.d1.NATIVE}
        self.started = time.monotonic(); self.observation_seconds = 0.

    def capture(self, value):
        if self.torch.is_tensor(value): value = value.detach().cpu().contiguous().numpy()
        if isinstance(value, np.ndarray):
            a = np.array(value, copy=True, order='C')
            require(a.dtype.kind in 'fiu' and np.isfinite(a).all(), 'nonfinite observed scientific tensor')
            f = a.astype(np.float64)
            return {'sha256': hashlib.sha256(a.tobytes()).hexdigest(), 'dtype': a.dtype.str,
                    'shape': list(a.shape), 'l2': float(np.sqrt(np.sum(f*f))),
                    'maxAbs': float(np.abs(f).max(initial=0)), 'finite': True}
        if isinstance(value, dict): return {str(k): self.capture(v) for k, v in value.items()}
        if isinstance(value, (tuple, list)): return [self.capture(v) for v in value]
        require(value is None, 'unexpected observed scientific tensor structure')
        return None

    def rng_hashes(self):
        return {'numpy': digest(self.rng.bit_generator.state),
                'torchCpu': self.capture(self.torch.get_rng_state()),
                'torchCuda': self.capture(self.torch.cuda.get_rng_state())}

    def finish_step(self):
        if self.current is not None and 'afterConstraints' not in self.current:
            self.current['afterConstraints'] = self.capture(self.parameters)

    def optimizer_factory(self, groups, **kwargs):
        require(kwargs == {'lr': .005, 'betas': (.9, .999), 'eps': 1e-8,
                           'weight_decay': 0, 'foreach': False, 'fused': False}, 'Adam recipe differs')
        require([g['name'] for g in groups] == list(GROUPS), 'Adam family order differs')
        self.optimizer = optimizer = self.torch.optim.Adam(groups, **kwargs)
        self.parameters = {g['name']: g['params'][0] for g in optimizer.param_groups}
        require(not optimizer.state, 'Adam must begin lazy-empty')
        original_step = optimizer.step
        def observed_step(*args, **kw):
            began = time.monotonic()
            if self.current is not None:
                self.current['gradients'] = self.capture({k: p.grad for k, p in self.parameters.items()})
                self.current['adamBefore'] = self.capture(self.helper.d1.adam_state(self.parameters, optimizer))
            self.observation_seconds += time.monotonic()-began
            result = original_step(*args, **kw)
            began = time.monotonic()
            if self.current is not None:
                self.current['afterAdamBeforeConstraints'] = self.capture({
                    'parameters': self.parameters, 'adam': self.helper.d1.adam_state(self.parameters, optimizer)})
                self.current['rngAfter'] = self.rng_hashes()
            self.observation_seconds += time.monotonic()-began
            return result
        optimizer.step = observed_step
        return optimizer

    def __enter__(self):
        child = self.child
        self.original = child.initialization, child.raster, child.snapshot, self.wrapper._make_lazy_cuda_func
        def initialize(training, images, policy):
            initial, rng, record, cell = self.original[0](training, images, policy)
            n = self.count
            shapes = {'positions': (n,3), 'logScales': (n,3), 'rotations': (n,4),
                      'opacityLogits': (n,), 'colorLogits': (n,3)}
            require(set(initial) == set(GROUPS) and all(v.dtype == np.float32 and v.shape == shapes[k]
                    and np.isfinite(v).all() for k, v in initial.items()), 'new TRAIN initialization differs')
            self.natural_rng_initial = copy.deepcopy(rng.bit_generator.state)
            paired = paired_rng(self.criteria)
            if n == 4096:
                require(self.natural_rng_initial == paired, 'baseline initialization RNG differs from sealed D3')
            rng.bit_generator.state = paired
            self.rng = rng; self.initial = self.capture(initial)
            self.rng_initial = copy.deepcopy(rng.bit_generator.state)
            replay = np.random.Generator(np.random.PCG64()); replay.bit_generator.state = copy.deepcopy(self.rng_initial)
            self.expected_views = [training['frames'][int(replay.integers(0,7))]['frameId'] for _ in range(1000)]
            require(self.expected_views == self.criteria['pairedViewSequence'], 'paired view sequence differs')
            return initial, rng, record, cell
        def raster(*args, **kwargs):
            began = time.monotonic(); self.finish_step(); self.step += 1
            require(self.step <= 1000, 'more than frozen1000 training forwards')
            self.current = None
            if self.step in OBSERVATION_STEPS:
                self.current = {'iteration': self.step, 'before': self.capture(self.parameters),
                                'rngAfterViewSelection': self.rng_hashes(), 'nativeBackward': []}
                self.rows.append(self.current)
            self.observation_seconds += time.monotonic()-began
            result = self.original[1](*args, **kwargs)
            if self.current is not None:
                began = time.monotonic()
                self.current['forward'] = self.capture({'prediction': result[0], 'alpha': result[1]})
                self.observation_seconds += time.monotonic()-began
            return result
        def snapshot(*args, **kwargs):
            self.finish_step(); self.torch.cuda.synchronize()
            before = time.monotonic()-self.started
            result = self.original[2](*args, **kwargs)
            self.checkpoints.append({'iteration': args[4], 'beforeSerializationSeconds': before,
                'afterSerializationSeconds': time.monotonic()-self.started, 'checkpoint': result[1],
                'torchPeakAllocatedBytes': self.torch.cuda.max_memory_allocated(),
                'torchPeakReservedBytes': self.torch.cuda.max_memory_reserved()})
            return result
        def factory(name):
            native = self.original[3](name)
            if name not in self.helper.d1.NATIVE: return native
            def backward(*args, **kwargs):
                require(not kwargs, 'native backward keyword ABI differs')
                self.native_counts[name] += 1
                extra = {}
                if name == self.helper.d1.NATIVE[0]:
                    ids, tile_offsets, populations, offsets, order = topology(args, self.helper, self.count)
                    raw_inputs = lambda: [{'sha256':hashlib.sha256(a.detach().cpu().contiguous().numpy().tobytes()).hexdigest(),
                        'dtype':str(a.dtype), 'shape':list(a.shape)} for a in args if self.torch.is_tensor(a)]
                    before = raw_inputs() if self.native_gate is None else None
                    partials, writes = self.diagnostic.collect_partials(*args)
                    reduced = self.diagnostic.deterministic_reduce(partials, writes,
                        self.torch.tensor(offsets, device='cuda'), self.torch.tensor(order, device='cuda'))
                    if self.native_gate is None:
                        again_p, again_w = self.diagnostic.collect_partials(*args)
                        again_r = self.diagnostic.deterministic_reduce(again_p, again_w,
                            self.torch.tensor(offsets, device='cuda'), self.torch.tensor(order, device='cuda'))
                        exact = lambda x,y: x.detach().cpu().contiguous().numpy().tobytes() == y.detach().cpu().contiguous().numpy().tobytes()
                        require(exact(partials,again_p) and exact(writes,again_w) and exact(reduced,again_r), 'capacity native first-backward repeat differs')
                        cpu = self.helper.cpu_reduce(partials.detach().cpu().numpy(), writes.detach().cpu().numpy(), offsets, order)
                        require(reduced.detach().cpu().contiguous().numpy().tobytes() == cpu.tobytes(), 'capacity serial CPU reference differs')
                        require(before == raw_inputs(), 'native gate mutated inputs')
                        self.native_gate = {'iteration':self.step, 'gaussianCount':self.count,
                            'collectorRepeatExact':True, 'reducerRepeatExact':True, 'cpuSerialExact':True,
                            'partials':self.capture(partials), 'writes':self.capture(writes),
                            'reduced':self.capture(reduced), 'cpuSerial':self.capture(cpu)}
                        del again_p, again_w, again_r, cpu
                    result = self.helper.d1b.native_outputs(reduced)
                    if self.current is not None:
                        extra = {'intersectionCount': len(ids), 'maxTilePopulation': int(populations.max(initial=0)),
                                 'gaussianIds': self.capture(ids), 'tileOffsets': self.capture(tile_offsets)}
                else: result = native(*args)
                if self.current is not None:
                    self.current['nativeBackward'].append({'op': name, 'outputs': self.capture(result), **extra})
                return result
            return backward
        child.initialization, child.raster, child.snapshot = initialize, raster, snapshot
        self.wrapper._make_lazy_cuda_func = factory
        owner = self
        class TorchFacade:
            optim = types.SimpleNamespace(Adam=owner.optimizer_factory)
            def __getattr__(self, name): return getattr(owner.torch, name)
        return TorchFacade()

    def __exit__(self, *_):
        self.child.initialization, self.child.raster, self.child.snapshot, self.wrapper._make_lazy_cuda_func = self.original


def common_report(request, criteria, build_manifest, source_codes, reference):
    return {'success': True, 'scientificQualification': False, 'scope': SCOPE,
            'request': request, 'requestCanonicalSha256': digest(request),
            'cameraAuthority': criteria['cameraAuthority'], 'criteriaCanonicalSha256': digest(criteria),
            'buildManifestCanonicalSha256': digest(build_manifest), 'reference': reference,
            'sourcePins': {**SOURCE_PINS, 'oracle': file_sha(__file__), 'diagnosticExtension': criteria['capacityDiagnosticSha256'],
                           'productionExtension': PRODUCTION_SHA},
            'numericalFunctionSourceSha256': source_codes, 'limitations': LIMITATIONS}


def run_training(request, paths, destination, *, diagnostic, criteria, build_manifest,
                 child, torch, gsplat, reference):
    numerical = validate_request(request, criteria, 'gaussian-train')
    source_codes = verify_sources(child)
    wrapper = verify_runtime(child, torch, gsplat, reference, diagnostic, criteria, build_manifest)
    training = child.io.read_json(paths[criteria['trainingSha256']])
    verify_paths(paths, {criteria['trainingSha256'], *(f['displaySha256'] for f in training['frames'])})
    require(set(training) == {'schema', 'datasetSha256', 'cameraAuthority', 'scope', 'coordinateSystem',
                             'seed', 'initialization', 'frames', 'limitations'}
            and training['cameraAuthority'] == criteria['cameraAuthority']
            and training['coordinateSystem'] == child.dataset_tools.COORDINATES
            and training['seed'] == 7 and training['initialization'] == 'train-camera-frustum-v1'
            and training['schema'] == 'forensic-spatial-training/v1' and training['scope'] == SCOPE
            and training['datasetSha256'] == criteria['datasetSha256']
            and [f['frameId'] for f in training['frames']] == criteria['trainFrameIds']
            and all(set(f) == {'frameId','sourceEvidenceId','nativeSha256','displaySha256','width','height','pts',
                               'timeBaseNumerator','timeBaseDenominator','camera','masks'}
                    and (f['width'],f['height']) == (512,384) and f['masks'] == [] for f in training['frames']),
            'TRAIN-only generator projection differs')
    destination = pathlib.Path(destination); helper = helpers(child)
    count = request['parameters']['capacity']['gaussianCount']
    observer = Observer(child, torch, gsplat, wrapper, diagnostic, helper, count, criteria)
    began = time.monotonic()
    with Metadata(child, request, criteria):
        with observer as facade:
            child.train(numerical, paths, destination, facade, gsplat, reference)
    require(verify_sources(child) == source_codes, 'numerical source or function restoration differs')
    history = child.io.read_json(destination/'training-history.json')
    require(history['policy'] == policy_for(count) and len(history['iterations']) == observer.step == 1000
            and [r['frameId'] for r in history['iterations']] == observer.expected_views
            and observer.native_counts == {name: 1000 for name in helper.d1.NATIVE}, 'complete controlled trajectory differs')
    for row in observer.rows:
        actual = history['iterations'][row['iteration']-1]
        row.update(frameId=actual['frameId'], loss=actual['loss'], gaussianCount=actual['gaussianCount'])
    observations = write_json(destination/'capacity-observations.json', observer.rows)
    report = {**common_report(request, criteria, build_manifest, source_codes, reference),
              'schema': 'forensic-spatial-capacity-training/v1', 'trainingPerformed': True,
              'policy': policy_for(count), 'completeIterations': 1000, 'checkpointSteps': list(CHECKPOINTS),
              'observationSteps': list(OBSERVATION_STEPS), 'observations': observations,
              'initial': observer.initial, 'numpyRngAfterInitialization': transported_rng(observer.rng_initial),
              'naturalNumpyRngAfterInitialization': transported_rng(observer.natural_rng_initial),
              'pairedViewRngApplied': True, 'nativeGate': observer.native_gate,
              'viewSequenceCanonicalSha256': digest(observer.expected_views), 'nativeBackwardCounts': observer.native_counts,
              'checkpoints': observer.checkpoints,
              'originalHistory': child.io.blob(destination/'training-history.json','application/json'),
              'initialArtifact': child.io.blob(destination/'initial.npz','application/x-npz'),
              'finalState': child.io.blob(destination/'state.json','application/json'),
              'resources': {'elapsedSeconds': time.monotonic()-began,
                            'selectedObservationSeconds': observer.observation_seconds,
                            'torchPeakAllocatedBytes': torch.cuda.max_memory_allocated(),
                            'torchPeakReservedBytes': torch.cuda.max_memory_reserved(),
                            'timingDefinition': 'beforeSerialization at synchronized completed update; afterSerialization includes checkpoint serialization; whole-process costs are in the governed receipt'}}
    validate_training_outputs(request, report, observer.rows)
    result = write_json(destination/'capacity-training.json', report)
    return {'schema': report['schema'], 'success': True, 'outputs': [observations, result]}


def validate_training_outputs(request, report, rows):
    require(report['schema'] == 'forensic-spatial-capacity-training/v1' and report['success'] is True
            and report['trainingPerformed'] is True and report['scientificQualification'] is False
            and report['request'] == request and report['requestCanonicalSha256'] == digest(request)
            and report['scope'] == SCOPE and report['policy'] == policy_for(request['parameters']['capacity']['gaussianCount'])
            and report['completeIterations'] == 1000 and report['checkpointSteps'] == list(CHECKPOINTS)
            and report['observationSteps'] == list(OBSERVATION_STEPS), 'training report scope differs')
    require([row['iteration'] for row in rows] == list(OBSERVATION_STEPS)
            and [row['iteration'] for row in report['checkpoints']] == list(CHECKPOINTS), 'observation coverage differs')
    for row in rows:
        require(set(row['gradients']) == set(row['afterConstraints']) == set(GROUPS)
                and row['rngAfterViewSelection'] == row['rngAfter'] and np.isfinite(row['loss'])
                and row['gaussianCount'] == request['parameters']['capacity']['gaussianCount'] and len(row['nativeBackward']) == 2,
                'controlled observation incomplete or RNG advanced during update')
        require([r['op'] for r in row['nativeBackward']] == ['rasterize_to_pixels_3dgs_bwd','projection_ewa_3dgs_fused_bwd'],
                'observed native sequence differs')
    require(report['nativeBackwardCounts'] == {'rasterize_to_pixels_3dgs_bwd':1000,'projection_ewa_3dgs_fused_bwd':1000},
            'native call coverage differs')
    gate = report['nativeGate']
    require(gate['iteration'] == 1 and gate['gaussianCount'] == request['parameters']['capacity']['gaussianCount']
            and gate['collectorRepeatExact'] is True and gate['reducerRepeatExact'] is True and gate['cpuSerialExact'] is True
            and gate['reduced'] == gate['cpuSerial'], 'native compatibility gate incomplete')
    validate_measurements(gate)
    validate_measurements(rows)
    require(hashlib.sha256(encoded(rows)).hexdigest() == report['observations']['sha256']
            and len(encoded(rows)) == report['observations']['byteLength'], 'observation bytes differ')
    encoded(report); encoded(rows)
    return {'complete': True, 'iterations': 1000, 'observations': len(rows)}


def validate_measurements(value):
    if isinstance(value, dict):
        if 'finite' in value:
            require(set(value) == {'sha256','dtype','shape','l2','maxAbs','finite'}
                    and value['finite'] is True and sha(value['sha256'])
                    and value['dtype'] in ('<f4','<f8','<i4','<i8','|u1')
                    and isinstance(value['shape'],list) and len(value['shape']) <= 5
                    and all(type(n) is int and 0 <= n <= 16384*768 for n in value['shape'])
                    and all(type(value[k]) in (int,float) and np.isfinite(value[k]) and value[k] >= 0 for k in ('l2','maxAbs')),
                    'defined measurement is invalid')
        else:
            for item in value.values(): validate_measurements(item)
    elif isinstance(value, list):
        for item in value: validate_measurements(item)


def run_render(request, paths, destination, *, criteria, build_manifest, child, torch,
               gsplat, reference, diagnostic=None):
    numerical = validate_request(request, criteria, 'spatial-render')
    source_codes = verify_sources(child)
    verify_runtime(child, torch, gsplat, reference, diagnostic, criteria, build_manifest)
    p = request['parameters']; state = child.io.read_json(paths[p['stateSha256']])
    verify_paths(paths, {p['stateSha256'], state['tensors']['sha256']})
    require(state['iteration'] == p['capacity']['checkpoint'] and state['count'] == p['capacity']['gaussianCount']
            and state['trainingSha256'] == criteria['trainingSha256'], 'render is not the requested Capacity checkpoint')
    destination = pathlib.Path(destination)
    with Metadata(child, request, criteria): child.render(numerical, paths, destination, torch, gsplat, reference)
    require(verify_sources(child) == source_codes, 'render numerical function restoration differs')
    output = child.io.read_json(destination/'render.json')
    require(output['scope'] == SCOPE and output['views'] and output['gaussianCount'] == p['capacity']['gaussianCount'],
            'render authority or capacity differs')
    report = {**common_report(request, criteria, build_manifest, source_codes, reference),
              'schema': 'forensic-spatial-capacity-render/v1', 'trainingPerformed': False,
              'checkpoint': p['capacity']['checkpoint'], 'render': child.io.blob(destination/'render.json','application/json')}
    validate_render_outputs(request, report)
    result = write_json(destination/'capacity-render.json', report)
    return {'schema': report['schema'], 'success': True, 'outputs': [result]}


def validate_render_outputs(request, report):
    require(report['schema'] == 'forensic-spatial-capacity-render/v1' and report['success'] is True
            and report['trainingPerformed'] is False and report['scientificQualification'] is False
            and report['scope'] == SCOPE and report['request'] == request
            and report['requestCanonicalSha256'] == digest(request)
            and report['checkpoint'] == request['parameters']['capacity']['checkpoint'], 'render report scope differs')
    encoded(report)
    return {'complete': True, 'checkpoint': report['checkpoint']}
