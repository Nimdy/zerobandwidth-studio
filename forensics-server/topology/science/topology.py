"""Topology observation around the unchanged, privately loaded numerical child.

This module launches nothing and changes no persistent authority. The existing
governed worker supplies the frozen request, exact file grants and loaded runtime.
The frozen topology event, metadata facade, observational hooks and measured
D1c backward interceptor are restored even on failure. The original4096
initializer and its natural post-initialization RNG are retained.
"""
import copy
import hashlib
import importlib.util
import inspect
import math
import json
import pathlib
import time
import types

import numpy as np

EXPERIMENT_ID = 'e0185d2a-8200-488b-90e1-beb0db32dd56'
SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
GROUPS = ('positions', 'logScales', 'rotations', 'opacityLogits', 'colorLogits')
CHECKPOINTS = (500, 1000)
OBSERVATION_STEPS = (1, 2, 5, 10, 25, 50, *range(100, 1001, 100))
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'checkpointEvery': 500, 'initialGaussians': 4096, 'maxGaussians': 4096,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
DIAGNOSTIC_SHA = '46aba6ecbbf45dcea4aea119bde48b11036f9438bb348f4e39dfe4c84fec3629'
DESIGN_ID = 'f5-topology-fixed4096-one128-event500-20261003'
DESIGN_SHA = '7183180745ad628e548e49c81bf95ee39a604e3868d017a9e346dba6fc49490a'
REPORT_SHA = '72585741b63474ff4eb28c074b41fd383ca3dfb6e4db1e3d37d39728d2112a74'
COUNT = 4096
PAIRS = 128
WINDOW = range(251, 501)
WINDOW_COUNTS = (34, 35, 30, 34, 33, 43, 41)
SHAPES = {'positions': (4096,3), 'logScales': (4096,3), 'rotations': (4096,4), 'opacityLogits': (4096,), 'colorLogits': (4096,3)}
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
    'Fixed4096 SH0 masked display-RGB L1 fit; the separately bound frozen topology policy may replace128 parents and128 donors by256 children once after update500; no camera optimization, exposure compensation or view-dependent color.',
    'The unchanged capacity-compatible D1c collector/reducer preserves arithmetic and accumulation order; repeatability of this Topology execution is checked separately and is not an accuracy qualification.',
    'Random TRAIN-camera-frustum initialization can yield incorrect geometry; appearance fit does not validate geometry or authenticity.',
    'All arms use1000updates and the exact retained4096 initialization and TRAIN-view sequence; validation and held-out observations are evaluation-only.',
    'The Torch allocator budget is not a device-wide kernel cap; the existing guardian and sealed whole-process resource evidence remain authoritative.',
]
MAX_JSON = 1024 ** 2
BACKWARD_DESCRIPTION = 'Raster backward uses the unchanged capacity-compatible D1c diagnostic collector and serial RN+FTZ reducer at4096; projection backward remains the pinned native operation. Topology controlled repeats are evaluated separately.'


def require(value, message):
    if not value:
        raise ValueError('Topology: ' + message)


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def file_sha(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def sha(value):
    return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)


def write_json(path, value, limit=MAX_JSON):
    raw = encoded(value)
    require(len(raw) <= limit, 'bounded JSON output exceeded; no truncation')
    pathlib.Path(path).write_bytes(raw)
    return {'basename': pathlib.Path(path).name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def policy_for(count=COUNT):
    require(type(count) is int and count == COUNT, 'topology count must remain4096')
    return dict(POLICY)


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
    require(criteria['schema'] == 'forensic-spatial-topology-science/v1'
            and criteria['experimentId'] == EXPERIMENT_ID and criteria['policy'] == POLICY
            and criteria['observationSteps'] == list(range(1,1001))
            and criteria['historicalObservationSteps'] == list(OBSERVATION_STEPS)
            and criteria['sourcePins'] == SOURCE_PINS
            and criteria['topologyDiagnosticSha256'] == DIAGNOSTIC_SHA
            and criteria['design'] == {'designId':DESIGN_ID,'designSha256':DESIGN_SHA,'reportSha256':REPORT_SHA}, 'prospective science contract differs')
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
    require(set(request) == {'action','gpuBudgetBytes','parameters'} and request['action'] == action
            and request['gpuBudgetBytes'] == 8589934592, 'scientific request envelope differs')
    p = request['parameters']; binding = p['topology']
    keys = {'experimentId','freezeSha256','stage','arm','repeatIndex','controlPrefixSha256'}
    require(set(binding) == keys | ({'checkpoint'} if action != 'gaussian-train' else set()), 'binding fields differ')
    require(binding['experimentId'] == EXPERIMENT_ID and sha(binding['freezeSha256'])
            and type(binding['repeatIndex']) is int
            and (binding['arm'],binding['repeatIndex']) in (('fixed',0),('adaptive',0),('adaptive',1))
            and binding['stage'] == ('train' if action == 'gaussian-train' else 'render'), 'binding differs')
    require(binding['controlPrefixSha256'] is None if binding['arm'] == 'fixed'
            else sha(binding['controlPrefixSha256']), 'control-prefix dependency differs')
    require(p['datasetSha256'] == criteria['datasetSha256'], 'dataset identity differs')
    if action == 'gaussian-train':
        require(set(p) == {'policy','trainingSha256','datasetSha256','topology'} and p['policy'] == POLICY
                and p['trainingSha256'] == criteria['trainingSha256'], 'retained training policy differs')
    else:
        require(set(p) == {'policy','stateSha256','datasetSha256','views','topology'}
                and binding['checkpoint'] == 1000 and sha(p['stateSha256']), 'render checkpoint differs')
        policy = p['policy']
        require(policy == {'version':'spatial-render-policy/v1','mode':policy['mode'],
                           'frameIds':[v['frameId'] for v in p['views']], 'camera':None,'background':[0,0,0]}
                and policy['mode'] in ('validation','held-out')
                and p['views'] == criteria['renderViews'][policy['mode']]
                and all(v['split'] == policy['mode'] and (v['width'],v['height']) == (512,384) for v in p['views']),
                'render membership differs')
    numerical = copy.deepcopy(request); del numerical['parameters']['topology']
    return numerical


def verify_sources(child):
    root = pathlib.Path(child.__file__).resolve().parent
    require(all(file_sha(root/name) == pin for name, pin in SOURCE_PINS.items()), 'frozen numerical source drift')
    require(pathlib.Path(child.__file__).name == 'spatial_gpu_child.py', 'unrecognized numerical child')
    return {name: hashlib.sha256(inspect.getsource(getattr(child, name)).encode()).hexdigest() for name in FUNCTIONS}


def helpers(child):
    path = pathlib.Path(child.__file__).with_name('spatial_d1c.py')
    spec = importlib.util.spec_from_file_location('topology_frozen_d1c_helpers', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def verify_runtime(child, torch, gsplat, reference, diagnostic, criteria, build_manifest):
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1
            and not torch.are_deterministic_algorithms_enabled(), 'original runtime flags/threads differ')
    require(reference == child.reference(torch, gsplat) == criteria['reference']
            and reference['implementationSha256'] == PRODUCTION_SHA, 'pinned native runtime differs')
    require(build_manifest['productionExtensionSha256'] == PRODUCTION_SHA
            and build_manifest['diagnosticExtension']['sha256'] == criteria['topologyDiagnosticSha256'],
            'frozen native build identity differs')
    if diagnostic is not None:
        require(file_sha(diagnostic.__file__) == criteria['topologyDiagnosticSha256'], 'frozen topology extension drift')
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
                value.update(schema='forensic-spatial-topology-history/v1', cameraAuthority=self.criteria['cameraAuthority'],
                             topology=self.request['parameters']['topology'])
                value['densityHistory'][0]['reason'] = 'initial-fixed4096'
                value['densityHistory'] += [{'iteration':500,'count':4096,'cloned':0,
                    'split':128 if self.request['parameters']['topology']['arm']=='adaptive' else 0,
                    'pruned':128 if self.request['parameters']['topology']['arm']=='adaptive' else 0,
                    'reason':'frozen-one128-event500' if self.request['parameters']['topology']['arm']=='adaptive' else 'fixed-observation-control'}]
            elif pathlib.Path(path).name == 'render.json':
                value = copy.deepcopy(value)
                value.update(schema='forensic-spatial-topology-render/v1',
                             cameraAuthority=self.criteria['cameraAuthority'], topology=self.request['parameters']['topology'])
            return original_io.write_json(path, value, *args, **kwargs)
        self.child.io = types.SimpleNamespace(**{**vars(original_io), 'write_json': write})
        return self

    def __exit__(self, *_):
        self.child.dataset_tools, self.child.LIMITATIONS, self.child.io = self.original
        require(all(getattr(self.child, name) is function for name, function in self.functions.items()),
                'scientific function identity was not restored')


def raw_equal(left, right):
    return left.dtype == right.dtype and left.shape == right.shape and left.tobytes() == right.tobytes()


def write_npz(path, arrays, limit):
    require(all(isinstance(a, np.ndarray) and a.dtype.kind in 'fiu' and np.isfinite(a).all()
                for a in arrays.values()), 'invalid retained numeric archive')
    # Stored ZIP members have a rigorous raw-size bound; no compression assumptions.
    require(sum(a.nbytes for a in arrays.values()) + 1024*len(arrays) < limit,
            'archive raw-size proof exceeded')
    np.savez(path, **arrays)
    require(pathlib.Path(path).stat().st_size < limit, 'archive file bound exceeded')
    return {'basename':pathlib.Path(path).name,'sha256':file_sha(path),
            'byteLength':pathlib.Path(path).stat().st_size}


def validate_state(state):
    expected = {'ids'} | {name+suffix for name in GROUPS for suffix in ('','_exp_avg','_exp_avg_sq','_step')}
    require(set(state) == expected and state['ids'].dtype == np.uint64
            and state['ids'].shape == (COUNT,) and len(np.unique(state['ids'])) == COUNT,
            'state fields or immutable IDs differ')
    for name in GROUPS:
        for suffix in ('','_exp_avg','_exp_avg_sq'):
            a = state[name+suffix]
            require(a.dtype == np.float32 and a.shape == SHAPES[name] and np.isfinite(a).all(),
                    'invalid state array '+name+suffix)
        require(np.all(state[name+'_exp_avg_sq'] >= 0), 'negative Adam second moment')
        step = state[name+'_step']
        require(step.shape == () and step.dtype.kind in 'fi' and float(step) == 500,
                'event must preserve scalar Adam step500')
    for name, lo, hi in (('logScales',-12,8),('opacityLogits',-12,12),('colorLogits',-12,12)):
        require(np.all((state[name] >= lo) & (state[name] <= hi)), 'raw state outside existing clamp')


def split_candidates(state, native_sigmoid):
    """Sealed scalar operation graph. Native sigmoid is injected, never approximated."""
    validate_state(state)
    centers = np.zeros((COUNT,2,3), np.float32)
    major = np.zeros(COUNT, np.float32); logits = np.zeros(COUNT, np.float32)
    axes = np.zeros(COUNT, np.int64); eligible = np.zeros(COUNT, np.uint8)
    for i in range(COUNT):
        try:
            axis = max(range(3), key=lambda j:(float(state['logScales'][i,j]),-j))
            axes[i] = axis
            w,x,y,z = map(float,state['rotations'][i])
            h = math.sqrt(((w*w+x*x)+y*y)+z*z)
            if h == 0: continue
            w,x,y,z = w/h,x/h,y/h,z/h
            xx,yy,zz,xy,xz,yz,wx,wy,wz = x*x,y*y,z*z,x*y,x*z,y*z,w*x,w*y,w*z
            columns = ((1-2*(yy+zz),2*(xy+wz),2*(xz-wy)),
                       (2*(xy-wz),1-2*(xx+zz),2*(yz+wx)),
                       (2*(xz+wy),2*(yz-wx),1-2*(xx+yy)))
            s = math.exp(float(state['logScales'][i,axis])); half = .5*s
            for j in range(3):
                offset = half*columns[axis][j]; mu = float(state['positions'][i,j])
                centers[i,0,j] = np.float32(mu-offset); centers[i,1,j] = np.float32(mu+offset)
            major[i] = np.float32(float(state['logScales'][i,axis]) + (.5*math.log(.75)))
            a = 1/(1+math.exp(-float(state['opacityLogits'][i])))
            c = a/(1+math.sqrt(1-a))
            logits[i] = np.float32(math.log(c)-math.log1p(-c))
            valid = (np.isfinite(centers[i]).all() and np.isfinite(major[i]) and np.isfinite(logits[i])
                     and -12 <= major[i] <= 8 and -12 <= logits[i] <= 12
                     and not np.array_equal(centers[i,0],centers[i,1])
                     and not np.array_equal(centers[i,0],state['positions'][i])
                     and not np.array_equal(centers[i,1],state['positions'][i]))
            eligible[i] = int(valid)
        except (OverflowError, ValueError, ZeroDivisionError):
            eligible[i] = 0
    native_opacity = np.asarray(native_sigmoid(logits))
    require(native_opacity.dtype == np.float32 and native_opacity.shape == (COUNT,)
            and np.isfinite(native_opacity).all(), 'native opacity roundtrip invalid')
    eligible &= (native_opacity > np.float32(1)/np.float32(255)).astype(np.uint8)
    return {'candidateCenters':centers,'candidateMajorLogScale':major,'candidateOpacityLogits':logits,
            'candidateNativeOpacity':native_opacity,'candidateAxes':axes,'candidateEligible':eligible}


def scores(gradients, active, view_indices):
    require(gradients.dtype == np.float32 and gradients.shape == (250,COUNT,3)
            and np.isfinite(gradients).all() and active.dtype == np.uint16
            and active.shape == (250,COUNT) and np.all(active <= 6144)
            and view_indices.dtype == np.int64 and view_indices.shape == (250,)
            and np.all((view_indices >= 0)&(view_indices < 7)), 'statistic window invalid')
    n = np.bincount(view_indices,minlength=7)
    require(tuple(n) == WINDOW_COUNTS, 'frozen view-window counts differ')
    per_view = np.zeros((7,COUNT),np.float64); counts = np.zeros((7,COUNT),np.uint64)
    boolean = np.zeros((7,COUNT),np.uint64)
    for t in range(250):
        v = int(view_indices[t]); g = gradients[t].astype(np.float64)
        # Separate ufuncs: binary64 products/additions, no fused/BLAS reduction.
        xx = g[:,0]*g[:,0]; yy = g[:,1]*g[:,1]; zz = g[:,2]*g[:,2]
        square = (xx+yy)+zz
        per_view[v] = per_view[v]+square
        counts[v] = counts[v]+active[t].astype(np.uint64)
        boolean[v] = boolean[v]+(active[t] > 0).astype(np.uint64)
    q = np.zeros(COUNT,np.float64)
    for v in range(7): q = q+(per_view[v]/int(n[v]))
    q = q/7
    require(np.isfinite(q).all(), 'nonfinite parent score')
    lcm = math.lcm(*(int(x) for x in n)); require(lcm == 69233010,'window denominator differs')
    donor = np.zeros(COUNT,np.uint64)
    for v in range(7): donor += counts[v]*np.uint64(lcm//int(n[v]))
    return {'parentScore':q,'donorNumerator':donor,'viewCounts':n.astype(np.int64),
            'gradientSquareSums':per_view,'activeCountSums':counts,'activityFrequencySums':boolean,
            'donorDenominator':np.asarray(7*6144*lcm,np.uint64)}


def parameter_row_key(state, i):
    # Numeric float32 equality: canonicalize signed zero only in comparison copy.
    parts = []
    for name in GROUPS:
        a = np.array(state[name][i],copy=True,order='C'); a[a == 0] = 0
        parts.append(a.tobytes())
    return b''.join(parts)


def propose_event(before, statistics, native_sigmoid):
    validate_state(before)
    require(np.array_equal(before['ids'],np.arange(COUNT,dtype=np.uint64)), 'event initial lineage differs')
    cand = split_candidates(before,native_sigmoid); q = statistics['parentScore']; d = statistics['donorNumerator']
    require(q.shape == (COUNT,) and q.dtype == np.float64 and np.isfinite(q).all() and np.all(q >= 0)
            and d.shape == (COUNT,) and d.dtype == np.uint64, 'ranking arrays invalid')
    eligible = [i for i in range(COUNT) if cand['candidateEligible'][i] and q[i] > 0]
    require(len(eligible) >= PAIRS,'INTERVENTION_INFEASIBLE: fewer than128 eligible positive-gradient parents')
    parents = sorted(eligible,key=lambda i:(-float(q[i]),int(before['ids'][i])))[:PAIRS]
    parent_set = set(parents)
    donors = sorted((i for i in range(COUNT) if i not in parent_set),
                    key=lambda i:(int(d[i]),int(before['ids'][i])))[:PAIRS]
    require(len(donors) == PAIRS and len(set(parents+donors)) == 2*PAIRS,'invalid disjoint pair assignment')
    after = {k:a.copy() for k,a in before.items()}
    mapping = []
    for r,(p,v) in enumerate(zip(parents,donors)):
        mapping.append({'rank':r,'parentId':int(before['ids'][p]),'donorId':int(before['ids'][v]),
                        'minusSlot':p,'plusSlot':v,'minusId':4096+2*r,'plusId':4097+2*r})
    for name in GROUPS:
        for r,(p,v) in enumerate(zip(parents,donors)):
            for branch,slot in enumerate((p,v)):
                after[name][slot] = before[name][p]
                if name == 'positions': after[name][slot] = cand['candidateCenters'][p,branch]
                if name == 'logScales': after[name][slot,int(cand['candidateAxes'][p])] = cand['candidateMajorLogScale'][p]
                if name == 'opacityLogits': after[name][slot] = cand['candidateOpacityLogits'][p]
                for suffix in ('_exp_avg','_exp_avg_sq'): after[name+suffix][slot] = before[name+suffix][p]
                after['ids'][slot] = np.uint64(4096+2*r+branch)
    changed = set(parents+donors)
    seen = {parameter_row_key(after,i) for i in range(COUNT) if i not in changed}
    for row in mapping:
        for slot in (row['minusSlot'],row['plusSlot']):
            key = parameter_row_key(after,slot)
            require(key not in seen,'new exact complete Gaussian-row duplicate')
            seen.add(key)
    validate_transfer(before,after,mapping)
    receipt = {'schema':'forensic-spatial-topology-proposal/v1','designId':DESIGN_ID,'iteration':500,
               'count':COUNT,'pairs':PAIRS,'eligibleParentCount':len(eligible),'mapping':mapping,
               'parentCutoff':float(q[parents[-1]]),'donorCutoffNumerator':str(int(d[donors[-1]])),
               'parentCutoffTieSize':int(sum(q[i] == q[parents[-1]] for i in eligible)),
               'donorCutoffTieSize':int(sum(d[i] == d[donors[-1]] for i in range(COUNT) if i not in parent_set)),
               'donorActivityDiscriminating':len({int(d[i]) for i in range(COUNT) if i not in parent_set}) > 1,
               'stateSha256':digest({k:hashlib.sha256(a.tobytes()).hexdigest() for k,a in after.items()})}
    return after,receipt,cand


def validate_transfer(before, after, mapping):
    validate_state(before); validate_state(after)
    require(len(mapping) == PAIRS, 'pair quota differs')
    slots = [r[k] for r in mapping for k in ('minusSlot','plusSlot')]
    require(len(set(slots)) == 256 and all(type(i) is int and 0 <= i < COUNT for i in slots),'slot assignment is not disjoint')
    mask = np.ones(COUNT,bool); mask[slots] = False
    require(raw_equal(before['ids'][mask],after['ids'][mask]),'survivor IDs changed')
    for name in GROUPS:
        require(raw_equal(before[name+'_step'],after[name+'_step']),'Adam scalar age changed')
        for suffix in ('','_exp_avg','_exp_avg_sq'):
            require(raw_equal(before[name+suffix][mask],after[name+suffix][mask]),'survivor state changed')
        for r,row in enumerate(mapping):
            require(row['rank']==r and row['parentId']==int(before['ids'][row['minusSlot']])
                    and row['donorId']==int(before['ids'][row['plusSlot']])
                    and row['minusId']==4096+2*r and row['plusId']==4097+2*r,'lineage assignment differs')
            for branch,slot in enumerate((row['minusSlot'],row['plusSlot'])):
                require(after['ids'][slot] == 4096+2*r+branch,'new lineage ID differs')
                for suffix in ('_exp_avg','_exp_avg_sq'):
                    require(raw_equal(before[name+suffix][row['minusSlot']],after[name+suffix][slot]),
                            'child moment inheritance differs')


class Observer:
    def __init__(self, child, torch, gsplat, wrapper, diagnostic, helper, criteria, request, paths, destination):
        self.child,self.torch,self.gsplat = child,torch,gsplat
        self.wrapper,self.diagnostic,self.helper = wrapper,diagnostic,helper
        self.criteria,self.request,self.paths,self.destination = criteria,request,paths,pathlib.Path(destination)
        self.rows,self.checkpoints,self.native_gates = [],[],[]
        self.current = None; self.step = 0; self.rng = None
        self.parameters = None; self.optimizer = None; self.ids = np.arange(COUNT,dtype=np.uint64)
        self.native_counts = {name:0 for name in helper.d1.NATIVE}
        self.started = time.monotonic(); self.observation_seconds = 0.
        self.window_grad = np.empty((250,COUNT,3),np.float32)
        self.window_active = np.empty((250,COUNT),np.uint16)
        self.window_views = np.empty(250,np.int64)
        self.window_seen = np.zeros(250,np.uint8)
        self.footprint_max = np.zeros((7,COUNT,2),np.int32)
        self.footprint_positive = np.zeros((7,COUNT),np.uint64)
        self.event = None; self.probe_records = []; self.probe_metadata = []

    def capture(self, value):
        if self.torch.is_tensor(value): value = value.detach().cpu().contiguous().numpy()
        if isinstance(value,np.ndarray):
            a = np.array(value,copy=True,order='C')
            require(a.dtype.kind in 'fiu' and np.isfinite(a).all(),'nonfinite observed scientific tensor')
            f = a.astype(np.float64)
            return {'sha256':hashlib.sha256(a.tobytes()).hexdigest(),'dtype':a.dtype.str,'shape':list(a.shape),
                    'l2':float(np.sqrt(np.sum(f*f))),'maxAbs':float(np.abs(f).max(initial=0)),'finite':True}
        if isinstance(value,dict): return {str(k):self.capture(v) for k,v in value.items()}
        if isinstance(value,(tuple,list)): return [self.capture(v) for v in value]
        require(value is None,'unexpected scientific structure'); return None

    def array(self, value): return np.array(value.detach().cpu().contiguous().numpy(),copy=True,order='C')

    def rng_arrays(self):
        return {'numpyPcg64':np.frombuffer(encoded(self.rng.bit_generator.state),np.uint8).copy(),
                'torchCpu':self.array(self.torch.get_rng_state()),'torchCuda':self.array(self.torch.cuda.get_rng_state())}

    def rng_hashes(self):
        return {'numpy':digest(self.rng.bit_generator.state),'torchCpu':self.capture(self.torch.get_rng_state()),
                'torchCuda':self.capture(self.torch.cuda.get_rng_state())}

    def state(self):
        out = {'ids':self.ids.copy()}
        for name,p in self.parameters.items():
            out[name] = self.array(p); st = self.optimizer.state[p]
            require(set(st) == {'step','exp_avg','exp_avg_sq'},'Adam state fields differ')
            for key in ('step','exp_avg','exp_avg_sq'): out[name+'_'+key] = self.array(st[key])
        validate_state(out)
        return out

    def finish_step(self):
        if self.current is not None and 'afterConstraints' not in self.current:
            self.current['afterConstraints'] = self.capture(self.parameters)

    def optimizer_factory(self, groups, **kwargs):
        require(kwargs == {'lr':.005,'betas':(.9,.999),'eps':1e-8,'weight_decay':0,'foreach':False,'fused':False},'Adam recipe differs')
        require([g['name'] for g in groups] == list(GROUPS),'Adam family order differs')
        self.optimizer = optimizer = self.torch.optim.Adam(groups,**kwargs)
        self.parameters = {g['name']:g['params'][0] for g in optimizer.param_groups}
        require(not optimizer.state,'Adam must begin lazy-empty'); original_step = optimizer.step
        def observed_step(*args,**kw):
            began = time.monotonic(); caller = inspect.currentframe().f_back
            require(caller.f_code is self.child.train.__code__,'optimizer called outside frozen train')
            frame = caller.f_locals['frame']; index = caller.f_locals['index']; loss = caller.f_locals['loss']
            require(frame['frameId'] == self.expected_views[self.step-1] and index == self.expected_indices[self.step-1], 'view sequence differs')
            self.current.update(frameId=frame['frameId'],loss=float(loss.detach()),gaussianCount=COUNT)
            self.current['gradients'] = self.capture({k:p.grad for k,p in self.parameters.items()})
            self.current['adamBefore'] = self.capture(self.helper.d1.adam_state(self.parameters,optimizer))
            if self.step in WINDOW:
                at = self.step-251
                require(self.window_seen[at] == 1,'native statistic missing/duplicated')
                self.window_grad[at] = self.array(self.parameters['positions'].grad)
                self.window_views[at] = index; self.window_seen[at] = 2
            self.observation_seconds += time.monotonic()-began
            result = original_step(*args,**kw); began = time.monotonic()
            self.current['afterAdamBeforeConstraints'] = self.capture({'parameters':self.parameters,'adam':self.helper.d1.adam_state(self.parameters,optimizer)})
            self.current['rngAfter'] = self.rng_hashes()
            self.observation_seconds += time.monotonic()-began
            return result
        optimizer.step = observed_step
        return optimizer

    def pure_sigmoid(self, logits):
        with self.torch.no_grad():
            result = self.torch.tensor(logits,device='cuda',dtype=self.torch.float32).sigmoid()
        return self.array(result)

    def probes(self, phase):
        before = self.state(); rng = self.rng_arrays(); outputs = []
        with self.torch.no_grad():
            for i,frame in enumerate(self.training['frames']):
                prediction,alpha,_ = self.original[1](self.torch,self.gsplat,self.child.normalized(self.torch,self.parameters),
                    frame['camera'],frame['width'],frame['height'])
                image = self.torch.tensor(self.images[i].astype(np.float32)/255,device='cuda')
                mask = self.torch.tensor(self.child.science.included_mask(512,384,frame['masks']),device='cuda')
                loss = (prediction[0]-image).abs()[mask].mean()
                require(bool(self.torch.isfinite(loss)),'nonfinite TRAIN probe loss')
                rgb = self.array(prediction[0]); require(rgb.shape == (384,512,3) and rgb.dtype == np.float32,'probe RGB shape differs')
                outputs.append(rgb)
                self.probe_metadata.append({'phase':phase,'frameId':frame['frameId'],'viewIndex':i,
                    'prediction':self.capture(rgb),'alpha':self.capture(alpha),'loss':float(loss)})
        require(all(raw_equal(before[k],v) for k,v in self.state().items()) and
                all(raw_equal(rng[k],v) for k,v in self.rng_arrays().items()),'TRAIN probes mutated scientific state/RNG')
        return outputs

    def do_event(self):
        require(self.event is None and self.step == 500 and np.all(self.window_seen == 2),'event/window coverage differs')
        began = time.monotonic(); before = self.state(); rng = self.rng_arrays()
        object_ids = {k:(id(p),id(self.optimizer.state[p]['step']),id(self.optimizer.state[p]['exp_avg']),id(self.optimizer.state[p]['exp_avg_sq'])) for k,p in self.parameters.items()}
        group_refs = tuple((id(g),g['name'],id(g['params'][0])) for g in self.optimizer.param_groups)
        before_probe = self.probes('before')
        replays = []; first = None
        for repeat in range(10):
            stats = scores(self.window_grad.copy(),self.window_active.copy(),self.window_views.copy())
            proposed,receipt,candidates = propose_event({k:v.copy() for k,v in before.items()},stats,self.pure_sigmoid)
            result = {'statistics':self.capture(stats),'proposal':receipt,'proposedState':self.capture(proposed),'candidates':self.capture(candidates)}
            fingerprint = digest(result); replays.append(fingerprint)
            if first is None: first = result; frozen_proposed = proposed; frozen_stats = stats; frozen_candidates = candidates
            else: require(result == first,'pure event-transform replay diverged')
        require(all(raw_equal(before[k],v) for k,v in self.state().items()) and
                all(raw_equal(rng[k],v) for k,v in self.rng_arrays().items()),'pure proposal replay mutated live state/RNG')
        prefix = {'schema':'forensic-spatial-topology-control-prefix/v1','iteration':500,'initial':self.initial,
            'numpyRngAfterInitialization':transported_rng(self.rng_initial),'observationsSha256':digest(self.rows),
            'window':self.capture({'gradients':self.window_grad,'active':self.window_active,'viewIndices':self.window_views}),
            'statistics':first['statistics'],'proposalSha256':digest(first['proposal']),
            'eventBefore':self.capture(before),'rngBefore':self.capture(rng)}
        self.control_prefix = digest(prefix)
        binding = self.request['parameters']['topology']
        require(binding['arm'] == 'fixed' or binding['controlPrefixSha256'] == self.control_prefix,
                'control prefix diverged BEFORE adaptive topology commit')
        if binding['arm'] == 'adaptive':
            with self.torch.no_grad():
                for name in GROUPS:
                    p = self.parameters[name]; st = self.optimizer.state[p]
                    for row in receipt['mapping']:
                        for slot in (row['minusSlot'],row['plusSlot']):
                            p[slot].copy_(self.torch.tensor(frozen_proposed[name][slot],device=p.device))
                            for key in ('exp_avg','exp_avg_sq'):
                                st[key][slot].copy_(self.torch.tensor(frozen_proposed[name+'_'+key][slot],device=st[key].device))
            self.ids = frozen_proposed['ids'].copy()
        self.torch.cuda.synchronize(); after = self.state()
        expected = frozen_proposed if binding['arm'] == 'adaptive' else before
        require(all(raw_equal(expected[k],v) for k,v in after.items()),'committed state differs from pure proposal/control')
        require(object_ids == {k:(id(p),id(self.optimizer.state[p]['step']),id(self.optimizer.state[p]['exp_avg']),id(self.optimizer.state[p]['exp_avg_sq'])) for k,p in self.parameters.items()}
                and group_refs == tuple((id(g),g['name'],id(g['params'][0])) for g in self.optimizer.param_groups),'Parameter/Adam identity changed')
        require(all(raw_equal(rng[k],v) for k,v in self.rng_arrays().items()),'event consumed RNG')
        if binding['arm'] == 'adaptive': validate_transfer(before,after,receipt['mapping'])
        after_probe = self.probes('after')
        for i in range(7):
            self.probe_records.append(write_npz(self.destination/f'topology-probe-{i}.npz',
                {'before':before_probe[i],'after':after_probe[i]},5*1024**2))
        before_arrays = {**before,**{'rng_'+k:v for k,v in rng.items()},**frozen_stats,
                         'footprintMax':self.footprint_max,'footprintPositiveSamples':self.footprint_positive}
        after_arrays = {**{'actual_'+k:v for k,v in after.items()},**{'proposed_'+k:v for k,v in frozen_proposed.items()},**frozen_candidates}
        self.event_before = write_npz(self.destination/'topology-event-before.npz',before_arrays,3*1024**2)
        self.event_after = write_npz(self.destination/'topology-event-after.npz',after_arrays,3*1024**2)
        self.event = {'schema':'forensic-spatial-topology-event/v1','design':self.criteria['design'],
            'iteration':500,'checkpointSemantics':'PRE_TOPOLOGY_EVENT','arm':binding['arm'],
            'applied':binding['arm']=='adaptive','countBefore':COUNT,'countAfter':COUNT,'pairs':PAIRS,
            'proposal':receipt,'proposalSha256':digest(receipt),'pureReplays':replays,'replayCount':10,
            'controlPrefixMaterial':prefix,'controlPrefixSha256':self.control_prefix,
            'before':self.event_before,'after':self.event_after,'beforeState':self.capture(before),
            'actualAfterState':self.capture(after),'proposedAfterState':self.capture(frozen_proposed),
            'statistics':self.capture(frozen_stats),'candidateNativeOpacity':self.capture(frozen_candidates['candidateNativeOpacity']),
            'identityPreserved':True,'survivorsExact':True,'momentInheritanceExact':True,'rngUnchanged':True,
            'probes':self.probe_records,'probeMetadata':self.probe_metadata,
            'elapsedSeconds':time.monotonic()-began}
        self.event_record = write_json(self.destination/'topology-event.json',self.event)

    def __enter__(self):
        child = self.child
        self.original = child.initialization,child.raster,child.snapshot,self.wrapper._make_lazy_cuda_func
        def initialize(training,images,policy):
            initial,rng,record,cell = self.original[0](training,images,policy)
            require(set(initial) == set(GROUPS) and all(v.dtype==np.float32 and v.shape==SHAPES[k]
                    and np.isfinite(v).all() for k,v in initial.items()),'TRAIN initialization dimensions differ')
            self.training,self.images = training,images
            self.natural_rng_initial = copy.deepcopy(rng.bit_generator.state)
            require(self.natural_rng_initial == paired_rng(self.criteria),'retained4096 initialization RNG differs')
            self.rng = rng; self.initial = self.capture(initial); self.rng_initial = copy.deepcopy(rng.bit_generator.state)
            replay = np.random.Generator(np.random.PCG64()); replay.bit_generator.state = copy.deepcopy(self.rng_initial)
            self.expected_indices = [int(replay.integers(0,7)) for _ in range(1000)]
            self.expected_views = [training['frames'][i]['frameId'] for i in self.expected_indices]
            require(self.expected_views == self.criteria['pairedViewSequence'],'retained view sequence differs')
            return initial,rng,record,cell
        def raster(*args,**kwargs):
            began=time.monotonic();self.finish_step();self.step+=1
            require(self.step<=1000,'extra training forward')
            self.current={'iteration':self.step,'before':self.capture(self.parameters),
                          'rngAfterViewSelection':self.rng_hashes(),'nativeBackward':[]}
            self.rows.append(self.current);self.observation_seconds+=time.monotonic()-began
            result=self.original[1](*args,**kwargs);began=time.monotonic()
            self.current['forward']=self.capture({'prediction':result[0],'alpha':result[1]})
            if self.step in WINDOW:
                radii=self.array(result[2]['radii']);require(radii.shape==(1,COUNT,2) and radii.dtype==np.int32,'native radii shape differs')
                positive=np.all(radii[0]>0,axis=1);v=self.expected_indices[self.step-1]
                self.footprint_max[v,positive]=np.maximum(self.footprint_max[v,positive],radii[0,positive])
                self.footprint_positive[v]+=positive.astype(np.uint64)
            self.observation_seconds+=time.monotonic()-began
            return result
        def snapshot(*args,**kwargs):
            self.finish_step();self.torch.cuda.synchronize();began=time.monotonic()-self.started
            result=self.original[2](*args,**kwargs)
            self.checkpoints.append({'iteration':args[4],'beforeSerializationSeconds':began,
                'afterSerializationSeconds':time.monotonic()-self.started,'checkpoint':result[1],
                'torchPeakAllocatedBytes':self.torch.cuda.max_memory_allocated(),
                'torchPeakReservedBytes':self.torch.cuda.max_memory_reserved()})
            if args[4]==500:self.do_event()
            return result
        def factory(name):
            native=self.original[3](name)
            if name not in self.helper.d1.NATIVE:return native
            def backward(*args,**kwargs):
                require(not kwargs,'native backward keyword ABI differs');self.native_counts[name]+=1;extra={}
                if name==self.helper.d1.NATIVE[0]:
                    ids,tile_offsets,populations,offsets,order=topology(args,self.helper,COUNT)
                    gate=self.step in (1,501)
                    raw_inputs=lambda:[{'sha256':hashlib.sha256(a.detach().cpu().contiguous().numpy().tobytes()).hexdigest(),
                        'dtype':str(a.dtype),'shape':list(a.shape)} for a in args if self.torch.is_tensor(a)]
                    before=raw_inputs() if gate else None
                    partials,writes=self.diagnostic.collect_partials(*args)
                    off=self.torch.tensor(offsets,device='cuda');order_t=self.torch.tensor(order,device='cuda')
                    reduced=self.diagnostic.deterministic_reduce(partials,writes,off,order_t)
                    if self.step in WINDOW:
                        mask=self.array(writes);require(mask.dtype==np.uint8 and mask.shape==(len(ids),8)
                            and np.all((mask==0)|(mask==1)),'collector write mask invalid')
                        per=np.zeros(COUNT,np.uint16)
                        for g in range(COUNT):
                            total=0
                            for j in order[offsets[g]:offsets[g+1]]:
                                for w in range(8):total+=int(mask[j,w])
                            require(total<=6144,'per-Gaussian native coverage exceeds tile domain');per[g]=total
                        at=self.step-251;require(self.window_seen[at]==0,'duplicate statistic backward')
                        self.window_active[at]=per;self.window_seen[at]=1
                    if gate:
                        again_p,again_w=self.diagnostic.collect_partials(*args)
                        again_r=self.diagnostic.deterministic_reduce(again_p,again_w,off,order_t)
                        require(all(raw_equal(self.array(x),self.array(y)) for x,y in ((partials,again_p),(writes,again_w),(reduced,again_r))),
                                'native gate repeat differs')
                        cpu=self.helper.cpu_reduce(self.array(partials),self.array(writes),offsets,order)
                        require(raw_equal(self.array(reduced),cpu),'native serial CPU parity differs')
                        require(before==raw_inputs(),'native replay mutated inputs')
                        self.native_gates.append({'iteration':self.step,'gaussianCount':COUNT,'collectorCalls':2,
                            'collectorRepeatExact':True,'reducerRepeatExact':True,'cpuSerialExact':True,'inputBytesUnchanged':True,
                            'partials':self.capture(partials),'writes':self.capture(writes),
                            'reduced':self.capture(reduced),'cpuSerial':self.capture(cpu)})
                    result=self.helper.d1b.native_outputs(reduced)
                    extra={'intersectionCount':len(ids),'maxTilePopulation':int(populations.max(initial=0)),
                           'gaussianIds':self.capture(ids),'tileOffsets':self.capture(tile_offsets)}
                else:result=native(*args)
                self.current['nativeBackward'].append({'op':name,'outputs':self.capture(result),**extra})
                return result
            return backward
        child.initialization,child.raster,child.snapshot=initialize,raster,snapshot
        self.wrapper._make_lazy_cuda_func=factory;owner=self
        class TorchFacade:
            optim=types.SimpleNamespace(Adam=owner.optimizer_factory)
            def __getattr__(self,name):return getattr(owner.torch,name)
        return TorchFacade()

    def __exit__(self,*_):
        self.child.initialization,self.child.raster,self.child.snapshot,self.wrapper._make_lazy_cuda_func=self.original


def common_report(request, criteria, build_manifest, source_codes, reference):
    return {'success': True, 'scientificQualification': False, 'scope': SCOPE,
            'request': request, 'requestCanonicalSha256': digest(request),
            'cameraAuthority': criteria['cameraAuthority'], 'criteriaCanonicalSha256': digest(criteria),
            'buildManifestCanonicalSha256': digest(build_manifest), 'reference': reference,
            'sourcePins': {**SOURCE_PINS, 'oracle': file_sha(__file__), 'diagnosticExtension': criteria['topologyDiagnosticSha256'],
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
    observer = Observer(child, torch, gsplat, wrapper, diagnostic, helper, criteria, request, paths, destination)
    began = time.monotonic()
    with Metadata(child, request, criteria):
        with observer as facade:
            child.train(numerical, paths, destination, facade, gsplat, reference)
    require(verify_sources(child) == source_codes, 'numerical source or function restoration differs')
    history = child.io.read_json(destination/'training-history.json')
    require(history['policy'] == POLICY and len(history['iterations']) == observer.step == 1000
            and [r['frameId'] for r in history['iterations']] == observer.expected_views
            and observer.native_counts == {name:1000 for name in helper.d1.NATIVE}, 'complete controlled trajectory differs')
    require(observer.event is not None and len(observer.rows) == 1000, 'event or observation missing')
    for row,actual in zip(observer.rows,history['iterations']):
        require(all(row[k] == actual[k] for k in ('iteration','frameId','loss','gaussianCount')), 'history/observer differ')
    observations = [write_json(destination/f'topology-observations-{i:02d}.json',observer.rows[i*100:(i+1)*100],2*1024**2) for i in range(10)]
    windows = [write_npz(destination/f'topology-window-{i:02d}.npz', {
        'gradients':observer.window_grad[i*25:(i+1)*25], 'active':observer.window_active[i*25:(i+1)*25],
        'viewIndices':observer.window_views[i*25:(i+1)*25], 'iterations':np.arange(251+i*25,276+i*25,dtype=np.int64)},
        1536*1024) for i in range(10)]
    report = {**common_report(request,criteria,build_manifest,source_codes,reference),
        'schema':'forensic-spatial-topology-training/v1','trainingPerformed':True,
        'policy':dict(POLICY),'completeIterations':1000,'checkpointSteps':list(CHECKPOINTS),
        'observationSteps':list(range(1,1001)),'historicalObservationSteps':list(OBSERVATION_STEPS),
        'observations':observations,'windows':windows,'probes':observer.probe_records,
        'event':{'report':observer.event_record,'before':observer.event_before,'after':observer.event_after},
        'controlPrefixSha256':observer.control_prefix, 'design':criteria['design'],
        'initial':observer.initial,'numpyRngAfterInitialization':transported_rng(observer.rng_initial),
        'naturalNumpyRngAfterInitialization':transported_rng(observer.natural_rng_initial),
        'pairedViewRngApplied':False,'nativeGates':observer.native_gates,
        'viewSequenceCanonicalSha256':digest(observer.expected_views),'nativeBackwardCounts':observer.native_counts,
        'checkpoints':observer.checkpoints,
        'originalHistory':child.io.blob(destination/'training-history.json','application/json'),
        'initialArtifact':child.io.blob(destination/'initial.npz','application/x-npz'),
        'finalState':child.io.blob(destination/'state.json','application/json'),
        'resources':{'elapsedSeconds':time.monotonic()-began,'selectedObservationSeconds':observer.observation_seconds,
            'eventSeconds':observer.event['elapsedSeconds'],'torchPeakAllocatedBytes':torch.cuda.max_memory_allocated(),
            'torchPeakReservedBytes':torch.cuda.max_memory_reserved(),
            'timingDefinition':'synchronized checkpoint500 is PRE-event; event/probes included in elapsed; whole-process costs in governed receipt'}}
    names = [r['basename'] for r in windows+observer.probe_records+[observer.event_before,observer.event_after]]
    archives = {name:np.load(destination/name,allow_pickle=False) for name in names}
    try: validate_training_outputs(request,report,observer.rows,observer.event,archives)
    finally:
        for archive in archives.values(): archive.close()
    result = write_json(destination/'topology-training.json',report)
    return {'schema':report['schema'],'success':True,'outputs':observations+windows+observer.probe_records+
            [observer.event_before,observer.event_after,observer.event_record,result]}


def array_descriptor(a):
    a=np.array(a,copy=True,order='C');f=a.astype(np.float64)
    require(a.dtype.kind in 'fiu' and np.isfinite(a).all(),'invalid retained array')
    return {'sha256':hashlib.sha256(a.tobytes()).hexdigest(),'dtype':a.dtype.str,'shape':list(a.shape),
            'l2':float(np.sqrt(np.sum(f*f))),'maxAbs':float(np.abs(f).max(initial=0)),'finite':True}


def validate_training_outputs(request,report,rows,event,arrays_by_name):
    binding=request['parameters']['topology']
    require(report['schema']=='forensic-spatial-topology-training/v1' and report['success'] is True
            and report['trainingPerformed'] is True and report['scientificQualification'] is False
            and report['request']==request and report['requestCanonicalSha256']==digest(request)
            and report['scope']==SCOPE and report['policy']==POLICY and report['completeIterations']==1000
            and report['checkpointSteps']==list(CHECKPOINTS) and report['observationSteps']==list(range(1,1001))
            and report['historicalObservationSteps']==list(OBSERVATION_STEPS), 'training report scope differs')
    require([row['iteration'] for row in rows]==list(range(1,1001)) and
            [row['iteration'] for row in report['checkpoints']]==list(CHECKPOINTS), 'observation coverage differs')
    for row in rows:
        require(set(row['gradients'])==set(row['afterConstraints'])==set(GROUPS)
            and row['rngAfterViewSelection']==row['rngAfter'] and np.isfinite(row['loss'])
            and row['gaussianCount']==COUNT and len(row['nativeBackward'])==2, 'controlled observation incomplete')
        require([r['op'] for r in row['nativeBackward']]==['rasterize_to_pixels_3dgs_bwd','projection_ewa_3dgs_fused_bwd'], 'native sequence differs')
    require(report['nativeBackwardCounts']=={'rasterize_to_pixels_3dgs_bwd':1000,'projection_ewa_3dgs_fused_bwd':1000}, 'native coverage differs')
    require([g['iteration'] for g in report['nativeGates']]==[1,501], 'native gate coverage differs')
    for g in report['nativeGates']:
        require(g['gaussianCount']==COUNT and g['collectorCalls']==2 and
                all(g[k] is True for k in ('collectorRepeatExact','reducerRepeatExact','cpuSerialExact','inputBytesUnchanged'))
                and g['reduced']==g['cpuSerial'], 'native gate incomplete')
    require(len(report['observations'])==len(report['windows'])==10 and len(report['probes'])==7,'shard coverage differs')
    for i,record in enumerate(report['observations']):
        raw=encoded(rows[i*100:(i+1)*100])
        require(record=={'basename':f'topology-observations-{i:02d}.json','sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
                and len(raw)<=2*1024**2,'observation bytes differ')
    names=[f'topology-window-{i:02d}.npz' for i in range(10)]+['topology-event-before.npz','topology-event-after.npz']+[f'topology-probe-{i}.npz' for i in range(7)]
    require(set(arrays_by_name)==set(names),'NPZ closure differs')
    chunks=[]
    for i,record in enumerate(report['windows']):
        require(record['basename']==names[i] and record['byteLength']<1536*1024 and sha(record['sha256']),'window identity differs')
        a=arrays_by_name[names[i]];require(set(a)=={'gradients','active','viewIndices','iterations'},'window fields differ')
        require(raw_equal(a['iterations'],np.arange(251+i*25,276+i*25,dtype=np.int64)),'window step order differs');chunks.append(a)
    gradients=np.concatenate([a['gradients'] for a in chunks]);active=np.concatenate([a['active'] for a in chunks]);views=np.concatenate([a['viewIndices'] for a in chunks])
    statistics=scores(gradients,active,views)
    for at in range(250):
        require(rows[at+250]['gradients']['positions']==array_descriptor(gradients[at]),'window/final parameter-gradient join differs')
    before_archive=arrays_by_name['topology-event-before.npz'];after_archive=arrays_by_name['topology-event-after.npz']
    state_keys={'ids'}|{n+s for n in GROUPS for s in ('','_exp_avg','_exp_avg_sq','_step')}
    before={k:before_archive[k] for k in state_keys};actual={k:after_archive['actual_'+k] for k in state_keys};proposed={k:after_archive['proposed_'+k] for k in state_keys}
    candidate_keys={'candidateCenters','candidateMajorLogScale','candidateOpacityLogits','candidateNativeOpacity','candidateAxes','candidateEligible'}
    require(set(before_archive)==state_keys|set(statistics)|{'rng_numpyPcg64','rng_torchCpu','rng_torchCuda','footprintMax','footprintPositiveSamples'}
            and set(after_archive)=={prefix+k for prefix in ('actual_','proposed_') for k in state_keys}|candidate_keys,'event NPZ fields differ')
    validate_state(before);validate_state(actual);validate_transfer(before,proposed,event['proposal']['mapping'])
    require(event['candidateNativeOpacity']==array_descriptor(after_archive['candidateNativeOpacity']),'native opacity evidence differs')
    require(all(raw_equal(before_archive[k],v) for k,v in statistics.items()),'retained statistics differ from raw window')
    require(event['schema']=='forensic-spatial-topology-event/v1' and event['iteration']==500
            and event['checkpointSemantics']=='PRE_TOPOLOGY_EVENT' and event['arm']==binding['arm']
            and event['applied']==(binding['arm']=='adaptive') and event['countBefore']==event['countAfter']==COUNT
            and event['pairs']==PAIRS and event['replayCount']==10 and len(event['pureReplays'])==10
            and len(set(event['pureReplays']))==1 and sha(event['pureReplays'][0]),'event coverage differs')
    expected=proposed if event['applied'] else before
    require(all(raw_equal(expected[k],actual[k]) for k in state_keys),'actual event state differs')
    for field,values in (('beforeState',before),('actualAfterState',actual),('proposedAfterState',proposed),('statistics',statistics)):
        require(event[field]=={k:array_descriptor(v) for k,v in values.items()},'event tensor descriptors differ')
    prefix=event['controlPrefixMaterial'];require(digest(prefix)==report['controlPrefixSha256']==event['controlPrefixSha256']
        and prefix['observationsSha256']==digest(rows[:500]) and prefix['proposalSha256']==digest(event['proposal'])==event['proposalSha256']
        and prefix['eventBefore']==event['beforeState'] and prefix['statistics']==event['statistics']
        and prefix['window']=={k:array_descriptor(v) for k,v in {'gradients':gradients,'active':active,'viewIndices':views}.items()},'control prefix join differs')
    require(prefix['schema']=='forensic-spatial-topology-control-prefix/v1' and prefix['iteration']==500
            and prefix['initial']==report['initial'] and prefix['numpyRngAfterInitialization']==report['numpyRngAfterInitialization']
            and prefix['rngBefore']=={k:array_descriptor(before_archive['rng_'+k]) for k in ('numpyPcg64','torchCpu','torchCuda')},'prefix initialization/RNG differs')
    require(report['pairedViewRngApplied'] is False and report['numpyRngAfterInitialization']==report['naturalNumpyRngAfterInitialization']
            and report['viewSequenceCanonicalSha256']==digest([r['frameId'] for r in rows]),'natural RNG/view sequence differs')
    require(binding['arm']=='fixed' or binding['controlPrefixSha256']==report['controlPrefixSha256'],'adaptive prefix dependency differs')
    require(report['event']['before']==event['before'] and report['event']['after']==event['after']
            and report['probes']==event['probes'] and report['event']['report']['sha256']==digest(event)
            and report['event']['report']['byteLength']==len(encoded(event)),'event artifact join differs')
    require(len(event['probeMetadata'])==14,'TRAIN probe coverage differs')
    for i,record in enumerate(report['probes']):
        require(record['basename']==f'topology-probe-{i}.npz' and record['byteLength']<5*1024**2,'probe file bound differs')
        archive=arrays_by_name[record['basename']];require(set(archive)=={'before','after'},'probe fields differ')
        for j,phase in enumerate(('before','after')):
            a=archive[phase];meta=event['probeMetadata'][j*7+i]
            require(a.dtype==np.float32 and a.shape==(384,512,3) and np.isfinite(a).all()
                    and meta['phase']==phase and meta['viewIndex']==i and meta['prediction']==array_descriptor(a)
                    and np.isfinite(meta['loss']),'TRAIN probe identity differs')
    frame_ids=[m['frameId'] for m in event['probeMetadata'][:7]]
    require(len(set(frame_ids))==7 and frame_ids==[m['frameId'] for m in event['probeMetadata'][7:]]
            and all(rows[250+t]['frameId']==frame_ids[int(views[t])] for t in range(250)),'window/TRAIN probe frame join differs')
    for archive in arrays_by_name.values():
        for k in archive: require(np.isfinite(archive[k]).all(),'nonfinite retained evidence')
    validate_measurements(rows);validate_measurements(event);validate_measurements(report['nativeGates'])
    encoded(report);encoded(event)
    return {'complete':True,'iterations':1000,'observations':1000,'eventPairs':PAIRS,'probes':14}


def validate_measurements(value):
    if isinstance(value, dict):
        if 'finite' in value:
            require(set(value) == {'sha256','dtype','shape','l2','maxAbs','finite'}
                    and value['finite'] is True and sha(value['sha256'])
                    and value['dtype'] in ('<f4','<f8','<i4','<i8','|u1','<u2','<u4','<u8')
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
    require(state['iteration'] == p['topology']['checkpoint'] and state['count'] == COUNT
            and state['trainingSha256'] == criteria['trainingSha256'], 'render is not the requested Topology checkpoint')
    destination = pathlib.Path(destination)
    with Metadata(child, request, criteria): child.render(numerical, paths, destination, torch, gsplat, reference)
    require(verify_sources(child) == source_codes, 'render numerical function restoration differs')
    output = child.io.read_json(destination/'render.json')
    require(output['scope'] == SCOPE and output['views'] and output['gaussianCount'] == COUNT,
            'render authority or topology differs')
    report = {**common_report(request, criteria, build_manifest, source_codes, reference),
              'schema': 'forensic-spatial-topology-render-report/v1', 'trainingPerformed': False,
              'checkpoint': p['topology']['checkpoint'], 'render': child.io.blob(destination/'render.json','application/json')}
    validate_render_outputs(request, report, output)
    result = write_json(destination/'topology-render.json', report)
    return {'schema': report['schema'], 'success': True, 'outputs': [result]}


def validate_render_outputs(request, report, output):
    require(report['schema'] == 'forensic-spatial-topology-render-report/v1' and report['success'] is True
            and report['trainingPerformed'] is False and report['scientificQualification'] is False
            and report['scope'] == SCOPE and report['request'] == request
            and report['requestCanonicalSha256'] == digest(request)
            and report['checkpoint'] == request['parameters']['topology']['checkpoint'], 'render report scope differs')
    require(output['schema']=='forensic-spatial-topology-render/v1' and output['cameraAuthority']==report['cameraAuthority']
            and output['topology']==request['parameters']['topology'] and output['gaussianCount']==COUNT
            and output['scope']==SCOPE, 'primary render authority differs')
    encoded(report)
    return {'complete': True, 'checkpoint': report['checkpoint']}
