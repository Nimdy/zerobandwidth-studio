"""F5 D2 capacity characterization identity f5-capacity-d2/v1.

This is CHARACTERIZATION, not qualification. Production recipes stay pinned:

- f5-bounded-3dgs/v2 maxGaussians = 131072
- f5-bounded-3dgs/v3 maxGaussians = 131072

Scientific policy remains gaussian-train-policy/v3 with
default-strategy-prospective-budget-v3. The only experimental independent
variable is maxGaussians. Do not seal F5. Do not emit QUALIFIED.
"""
import math
import pathlib
import numpy as np
from protocol import Refusal
import spatial_policy
import spatial_train_v2 as v2
from spatial_gpu_runtime import (
    F5_BOUNDED_RECIPE, F5_BOUNDED_RECIPE_V3, TRAIN_CHECKPOINT_SET_WORST_BYTES,
)

RECIPE_ID = 'f5-capacity-d2/v1'
PRODUCTION_GPU_CHILD = 'spatial_gpu_child.py'
CAPACITY_GPU_CHILD = 'spatial_gpu_capacity_child.py'
CAPACITY_GPU_PROBE = 'spatial_gpu_capacity_probe.py'
POLICY_VERSION = 'gaussian-train-policy/v3'
DENSIFICATION = 'default-strategy-prospective-budget-v3'
HISTORY_SCHEMA = 'forensic-spatial-history/v3'
STATE_SCHEMA = 'forensic-gaussian-state/v2'
RENDER_SCHEMA = 'forensic-spatial-render/v2'
EVALUATION_SCHEMA = 'forensic-spatial-evaluation/v2'
PRODUCTION_V2_RECIPE_ID = 'f5-bounded-3dgs/v2'
PRODUCTION_V3_RECIPE_ID = 'f5-bounded-3dgs/v3'
PRODUCTION_MAX_GAUSSIANS = 131072
FIRST_EXECUTABLE_CAP = 196608
CAPACITY_ALLOWLIST = (131072, 196608, 262144, 524288, 1048576)
EXECUTABLE_CAPS = frozenset({196608})
GROW_STOP_STEP = v2.GROW_STOP_STEP
LOSS_LAMBDA = v2.LOSS_LAMBDA
INITIAL_GAUSSIANS = 32768
ITERATIONS = 7000
CHECKPOINT_EVERY = 2000
SEED = 7
SH_DEGREE = 0
CHECKPOINT_GROUPS = 4
OPTIMIZER_UNCOMPRESSED_BYTES_PER_GAUSSIAN = 168
GAUSSIANS_UNCOMPRESSED_BYTES_PER_GAUSSIAN = 56
OPTIMIZER_COMPRESSED_TENTHS_PER_GAUSSIAN = 1531
GAUSSIANS_COMPRESSED_TENTHS_PER_GAUSSIAN = 473
AUXILIARY_SET_BYTES = 16 * 1024 ** 2
FILE_BYTE_CAP = 32 * 1024 ** 2
SCRATCH_BYTES = 256 * 1024 ** 2
SCRATCH_RESERVE_BYTES = 4 * 1024 ** 2
DEVICE_MEMORY_BUDGET_BYTES = 8 * 1024 ** 3
HOST_RAM_BYTES = 16 * 1024 ** 3
TRAIN_TIMEOUT_SECONDS = 1800
RENDER_TIMEOUT_SECONDS = 300
CPU_EVALUATE_TIMEOUT_SECONDS = 120
MAX_TASKS = 64
CURRENT_ENVELOPE = {
    'deviceMemoryBudgetBytes': DEVICE_MEMORY_BUDGET_BYTES,
    'ramBytes': HOST_RAM_BYTES,
    'maxFileBytes': FILE_BYTE_CAP,
    'scratchBytes': SCRATCH_BYTES,
    'scratchReserveBytes': SCRATCH_RESERVE_BYTES,
    'trainTimeoutSeconds': TRAIN_TIMEOUT_SECONDS,
    'renderTimeoutSeconds': RENDER_TIMEOUT_SECONDS,
    'cpuEvaluateTimeoutSeconds': CPU_EVALUATE_TIMEOUT_SECONDS,
    'maxTasks': MAX_TASKS,
}
F5_CAPACITY_RECIPE = {
    'recipeId': RECIPE_ID,
    'policy': POLICY_VERSION,
    'iterations': ITERATIONS,
    'initialGaussians': INITIAL_GAUSSIANS,
    'maxGaussians': FIRST_EXECUTABLE_CAP,
    'checkpointEvery': CHECKPOINT_EVERY,
    'shDegree': SH_DEGREE,
    'densification': DENSIFICATION,
    'initialization': 'train-ray-knn-v2',
    'loss': 'masked-l1-ssim-v2',
    'optimizer': 'adam-per-family-v2',
    'seed': SEED,
    'characterization': True,
}
TRAIN_CAPACITY_F4_PARAM_KEYS = ('policy', 'trainingSha256', 'datasetSha256', 'recipeId')
TRAIN_CAPACITY_GENERATOR_PARAM_KEYS = (
    'policy', 'trainingSha256', 'datasetSha256', 'qualificationAdmissionSha256', 'recipeId',
)
PARAMETER_LAYOUT = {
    'means': (3,),
    'scales': (3,),
    'quats': (4,),
    'opacities': (),
    'sh0': (1, 3),
    'shN': (0, 3),
}
METRICS_KEYS = (
    'cap', 'maxN', 'finalN', 'growFrozenAt', 'budgetedEvents', 'hardCapViolations',
    'TRAIN_SSIM', 'TRAIN_nMAE', 'needleRayFraction', 'floaterFraction', 'depthRelGradP80Ok',
    'geometryField',
    'HO2_SSIM', 'HO2_nMAE', 'HO2_status',
    'HO5_SSIM', 'HO5_nMAE', 'HO5_status',
    'HO8_SSIM', 'HO8_nMAE', 'HO8_status',
    'VAL10_status', 'HO11_status',
    'wallSeconds',
    'torchAllocated', 'torchReserved', 'maxRSS', 'kernelMemoryPeak', 'nvidiaSmiMiB',
    'largestArtifact', 'scratchBytes', 'fileByteCap',
    'nTrajectory', 'densityHistory', 'visualReview',
)
Q1_GATES_UNCHANGED = {
    'trainIncludedSsimMin': 0.85,
    'trainNmaeMax': 0.06,
    'needleRayFractionMax': 0.20,
    'floaterFractionMax': 0.15,
    'depthRelGradP80OkMin': 0.80,
}
SEALED_V3_131072_BASELINE = {
    'schema': 'forensic-f5-capacity-baseline/v1',
    'immutable': True,
    'recipeId': PRODUCTION_V3_RECIPE_ID,
    'campaign': '2171fd37-7116-4829-9f2b-777f8d1c8b2a',
    'archive': 'forensics-f5-bounded-3dgs-v3-qualification-20261006',
    'dataset': '9f6034a5-a63b-4b0d-bacc-08de51de06e5',
    'train': '4ca6e82b-04f5-487b-b779-3cb9f05e2d0a',
    'cap': 131072,
    'maxN': 130679,
    'finalN': 104828,
    'growFrozenAt': 1200,
    'TRAIN_SSIM': 0.686511,
    'TRAIN_nMAE': 0.123149,
    'needleRayFraction': 0.066604,
    'floaterFraction': 0.047258,
    'depthRelGradP80Ok': 0.870917,
    'geometryField': 'unknown',
    'HO2': {'SSIM': 0.158156, 'nMAE': 0.230980, 'status': 'INVALID'},
    'HO5': {'SSIM': 0.152114, 'nMAE': 0.233458, 'status': 'INVALID'},
    'HO8': {'SSIM': 0.114938, 'nMAE': 0.239635, 'status': 'INVALID'},
    'VAL10': {'status': 'ABSTAIN'},
    'HO11': {'status': 'ABSTAIN'},
    'wallSeconds': 123.702,
    'maxRSS': 8549978112,
    'largestArtifact': 19650034,
    'scratchBytes': 96292610,
    'fileByteCap': 33554432,
    'Q1': 'FAIL',
}
FORBIDDEN_VERDICTS = frozenset(('QUALIFIED', 'QUALIFIED-WITH-WAIVER'))
CHARACTERIZATION_STATUSES = frozenset(('CHARACTERIZATION', 'INCOMPLETE', 'INADMISSIBLE', 'FAILED'))


def fail(message, code='capacity-parameter'):
    raise Refusal(code, message)


def gpu_script_name(recipe_id=None):
    """Recipe discriminator. Production v3 keeps spatial_gpu_child.py."""
    if recipe_id == RECIPE_ID:
        return CAPACITY_GPU_CHILD
    return PRODUCTION_GPU_CHILD


def select_gpu_script(tool, recipe_id=None):
    """Pick the GPU child record from the capsule without replacing production script globally."""
    wanted = gpu_script_name(recipe_id)
    rows = [tool.get('script'), tool.get('probeScript'), *(tool.get('readFiles') or [])]
    for rec in rows:
        if rec and pathlib.Path(rec['path']).name == wanted:
            return rec
    fail('GPU child %s is missing from the spatial capsule' % wanted, 'spatial-gpu-child-missing')


def admit_allowlist(max_gaussians):
    if type(max_gaussians) is not int or max_gaussians not in CAPACITY_ALLOWLIST:
        fail('capacity maxGaussians is not on the characterization allowlist', 'capacity-cap-not-allowlisted')
    return max_gaussians


def freeze_threshold(max_gaussians):
    admit_allowlist(max_gaussians)
    return max_gaussians * 90 // 100


def c2_threshold(max_gaussians):
    return freeze_threshold(max_gaussians)


def c3_threshold(max_gaussians):
    admit_allowlist(max_gaussians)
    return max_gaussians * 25 // 100


def optimizer_uncompressed_bytes(n):
    if type(n) is not int or n < 0:
        fail('capacity Gaussian count is invalid', 'capacity-count')
    return OPTIMIZER_UNCOMPRESSED_BYTES_PER_GAUSSIAN * n


def gaussians_uncompressed_bytes(n):
    if type(n) is not int or n < 0:
        fail('capacity Gaussian count is invalid', 'capacity-count')
    return GAUSSIANS_UNCOMPRESSED_BYTES_PER_GAUSSIAN * n


def _ceil_tenths(tenths, n):
    return (int(tenths) * int(n) + 9) // 10


def optimizer_compressed_bytes(n):
    if type(n) is not int or n < 0:
        fail('capacity Gaussian count is invalid', 'capacity-count')
    return _ceil_tenths(OPTIMIZER_COMPRESSED_TENTHS_PER_GAUSSIAN, n)


def gaussians_compressed_bytes(n):
    if type(n) is not int or n < 0:
        fail('capacity Gaussian count is invalid', 'capacity-count')
    return _ceil_tenths(GAUSSIANS_COMPRESSED_TENTHS_PER_GAUSSIAN, n)


def checkpoint_set_worst_bytes(max_gaussians):
    """Cap-aware simultaneous 27-output train set.

    Production TRAIN_CHECKPOINT_SET_WORST_BYTES stays the frozen 131072 constant.
    Characterization uses uncompressed optimizer (legal without zip) times four
    checkpoints, measured compressed gaussians, plus a fixed auxiliary bound.
    """
    admit_allowlist(max_gaussians)
    n = int(max_gaussians)
    return (
        CHECKPOINT_GROUPS * (optimizer_uncompressed_bytes(n) + gaussians_compressed_bytes(n))
        + AUXILIARY_SET_BYTES
        + gaussians_compressed_bytes(INITIAL_GAUSSIANS)
    )


def scaled_observed_scratch_bytes(max_gaussians):
    """Linear scale of the sealed v3 observed 27-file sum (96292610 at 131072)."""
    admit_allowlist(max_gaussians)
    return int(SEALED_V3_131072_BASELINE['scratchBytes'] * max_gaussians // PRODUCTION_MAX_GAUSSIANS)


def envelope_failures(max_gaussians, envelope=None):
    envelope = envelope or CURRENT_ENVELOPE
    admit_allowlist(max_gaussians)
    failures = []
    opt_u = optimizer_uncompressed_bytes(max_gaussians)
    if opt_u > envelope['maxFileBytes']:
        failures.append({
            'code': 'file-byte-cap',
            'measured': opt_u,
            'limit': envelope['maxFileBytes'],
            'artifact': 'optimizer.npz uncompressed',
        })
    scratch = checkpoint_set_worst_bytes(max_gaussians)
    scratch_limit = envelope['scratchBytes'] - envelope['scratchReserveBytes']
    if scratch > scratch_limit:
        failures.append({
            'code': 'scratch-limit',
            'measured': scratch,
            'limit': scratch_limit,
            'artifact': '27-output checkpoint set',
        })
    return failures


def admit_execution(max_gaussians, envelope=None):
    admit_allowlist(max_gaussians)
    failures = envelope_failures(max_gaussians, envelope)
    if max_gaussians not in EXECUTABLE_CAPS:
        code = failures[0]['code'] if failures else 'capacity-cap-not-executable'
        fail(
            'capacity cap %s is not executable under the current 8 GiB / 16 GiB / 32 MiB / 256 MiB envelope' % max_gaussians,
            code,
        )
    if failures:
        fail(
            'capacity cap %s exceeds the current envelope (%s)' % (max_gaussians, failures[0]['code']),
            failures[0]['code'],
        )
    return {
        'recipeId': RECIPE_ID,
        'maxGaussians': max_gaussians,
        'status': 'admitted',
        'executable': True,
        'optimizerUncompressedBytes': optimizer_uncompressed_bytes(max_gaussians),
        'checkpointSetWorstBytes': checkpoint_set_worst_bytes(max_gaussians),
        'scaledObservedScratchBytes': scaled_observed_scratch_bytes(max_gaussians),
        'fileByteCap': FILE_BYTE_CAP,
        'scratchBytes': SCRATCH_BYTES,
        'scratchReserveBytes': SCRATCH_RESERVE_BYTES,
    }


def admit_capacity_policy(policy):
    if not isinstance(policy, dict) or policy.get('version') != POLICY_VERSION:
        fail('capacity train requires gaussian-train-policy/v3')
    if 'learningRate' in policy:
        fail('capacity train cannot carry a shared v1 learningRate')
    spatial_policy.closed(policy, list(spatial_policy.TRAIN_V3_KEYS), 'Gaussian training policy')
    if policy.get('shDegree') != 0 or type(policy.get('shDegree')) is not int:
        fail('v3 training is SH0 only')
    if policy.get('densification') != DENSIFICATION:
        fail('Unknown topology policy')
    if policy.get('initialization') != 'train-ray-knn-v2':
        fail('Unknown initialization')
    if policy.get('loss') != 'masked-l1-ssim-v2':
        fail('Unknown loss')
    if policy.get('optimizer') != 'adam-per-family-v2':
        fail('Unknown optimizer')
    background = policy.get('background')
    if not isinstance(background, (list, tuple)) or len(background) != 3:
        fail('capacity train background requires RGB')
    for value in background:
        spatial_policy.number(value, 0, 1)
    spatial_policy.integer(policy['seed'], 0, 2147483647)
    spatial_policy.integer(policy['iterations'], 1, 8000)
    spatial_policy.integer(policy['initialGaussians'], 16, 65536)
    admit_allowlist(policy['maxGaussians'])
    if policy['initialGaussians'] > policy['maxGaussians']:
        fail('Initial Gaussian count exceeds maximum')
    spatial_policy.integer(policy['checkpointEvery'], 1, policy['iterations'])
    if math.ceil(policy['iterations'] / policy['checkpointEvery']) > 4:
        fail('At most four checkpoints fit the bounded evidence manifest')
    return policy


def admit_recipe_science(policy, max_gaussians=FIRST_EXECUTABLE_CAP):
    admit_capacity_policy(policy)
    admit_allowlist(max_gaussians)
    if policy['maxGaussians'] != max_gaussians:
        fail('capacity recipe maxGaussians differs from the selected rung')
    if policy['iterations'] != ITERATIONS:
        fail('capacity recipe iterations must remain 7000')
    if policy['initialGaussians'] != INITIAL_GAUSSIANS:
        fail('capacity recipe initialGaussians must remain 32768')
    if policy['checkpointEvery'] != CHECKPOINT_EVERY:
        fail('capacity recipe checkpointEvery must remain 2000')
    if policy['shDegree'] != SH_DEGREE:
        fail('capacity recipe is SH0 only')
    if policy.get('seed') != SEED:
        fail('capacity recipe seed must remain 7')
    return policy


def admit_capacity_train_parameters(value):
    if not isinstance(value, dict):
        fail('Unsupported spatial stage')
    keys = set(value)
    if keys == set(TRAIN_CAPACITY_GENERATOR_PARAM_KEYS):
        spatial_policy.closed(value, list(TRAIN_CAPACITY_GENERATOR_PARAM_KEYS), 'Spatial stage parameters')
        spatial_policy.sha(value['qualificationAdmissionSha256'])
    elif keys == set(TRAIN_CAPACITY_F4_PARAM_KEYS):
        spatial_policy.closed(value, list(TRAIN_CAPACITY_F4_PARAM_KEYS), 'Spatial stage parameters')
    else:
        fail('Spatial stage parameters has missing or unknown keys')
    if value.get('recipeId') != RECIPE_ID:
        fail('Unknown characterization recipe')
    admit_capacity_policy(value['policy'])
    spatial_policy.sha(value['trainingSha256'])
    spatial_policy.sha(value['datasetSha256'])
    return value


def require_capacity_parameter_shapes(arrays, n, max_gaussians):
    admit_allowlist(max_gaussians)
    if type(n) is not int or not 16 <= n <= max_gaussians:
        raise ValueError('capacity Gaussian count is outside 16..selected cap')
    expected = {key: (n, *shape) for key, shape in PARAMETER_LAYOUT.items()}
    if set(arrays) != set(expected):
        raise ValueError('bad parameter shape')
    for key, shape in expected.items():
        got = tuple(getattr(arrays[key], 'shape', np.shape(arrays[key])))
        if got != shape:
            raise ValueError('bad parameter shape')
    return n


def require_capacity_gaussian_count(count, max_gaussians):
    admit_allowlist(max_gaussians)
    if type(count) is not int or not 16 <= count <= max_gaussians:
        raise ValueError('capacity gaussianCount outside 16..selected cap')
    return count


def require_production_count(count):
    if type(count) is not int or not 16 <= count <= PRODUCTION_MAX_GAUSSIANS:
        raise ValueError('production gaussianCount outside 16..131072')
    return count


def verify_production_recipes_frozen():
    if F5_BOUNDED_RECIPE['recipeId'] != PRODUCTION_V2_RECIPE_ID:
        fail('production v2 recipe identity mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE['maxGaussians'] != PRODUCTION_MAX_GAUSSIANS:
        fail('production v2 maxGaussians mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['recipeId'] != PRODUCTION_V3_RECIPE_ID:
        fail('production v3 recipe identity mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['maxGaussians'] != PRODUCTION_MAX_GAUSSIANS:
        fail('production v3 maxGaussians mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['iterations'] != ITERATIONS:
        fail('production v3 iterations mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['initialGaussians'] != INITIAL_GAUSSIANS:
        fail('production v3 initialGaussians mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['checkpointEvery'] != CHECKPOINT_EVERY:
        fail('production v3 checkpointEvery mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['shDegree'] != SH_DEGREE:
        fail('production v3 SH mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['densification'] != DENSIFICATION:
        fail('production v3 densification mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['initialization'] != 'train-ray-knn-v2':
        fail('production v3 initialization mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['loss'] != 'masked-l1-ssim-v2':
        fail('production v3 loss mutated', 'capacity-production-mutated')
    if F5_BOUNDED_RECIPE_V3['optimizer'] != 'adam-per-family-v2':
        fail('production v3 optimizer mutated', 'capacity-production-mutated')
    if TRAIN_CHECKPOINT_SET_WORST_BYTES != 114307567:
        fail('production 131072 checkpoint-set constant mutated', 'capacity-production-mutated')
    if GROW_STOP_STEP != 4000:
        fail('grow_stop_step mutated', 'capacity-production-mutated')
    if F5_CAPACITY_RECIPE['recipeId'] == PRODUCTION_V3_RECIPE_ID:
        fail('characterization recipe overloaded production v3', 'capacity-production-mutated')
    return True


def verify_science_locked(policy, max_gaussians=FIRST_EXECUTABLE_CAP):
    admit_recipe_science(policy, max_gaussians)
    verify_production_recipes_frozen()
    if GROW_STOP_STEP != 4000:
        fail('grow_stop_step mutated')
    if LOSS_LAMBDA != 0.2:
        fail('loss lambda mutated')
    names = v2.train_output_names(policy['iterations'], policy['checkpointEvery'])
    if len(names) != 27:
        fail('GPU train output-name count must remain 27')
    return {
        'recipeId': RECIPE_ID,
        'policy': POLICY_VERSION,
        'densification': DENSIFICATION,
        'maxGaussians': max_gaussians,
        'freezeThreshold': freeze_threshold(max_gaussians),
        'growStopStep': GROW_STOP_STEP,
        'outputNames': list(names),
        'outputNameCount': 27,
    }


def empty_metrics(cap=FIRST_EXECUTABLE_CAP):
    admit_allowlist(cap)
    row = {key: None for key in METRICS_KEYS}
    row['cap'] = cap
    row['fileByteCap'] = FILE_BYTE_CAP
    row['scratchBytes'] = None
    row['nTrajectory'] = []
    row['densityHistory'] = []
    row['visualReview'] = {'schema': 'forensic-f5-capacity-visual-review/v1', 'status': 'NOT-RUN'}
    return row


def collect_metrics(record):
    if not isinstance(record, dict):
        fail('capacity metrics record is not an object', 'capacity-metrics')
    extra = set(record) - set(METRICS_KEYS)
    if extra:
        fail('capacity metrics carried unknown keys', 'capacity-metrics')
    missing = [key for key in METRICS_KEYS if key not in record]
    if missing:
        fail('capacity metrics omitted keys', 'capacity-metrics')
    return {key: record[key] for key in METRICS_KEYS}


def bind_recipe(max_gaussians=FIRST_EXECUTABLE_CAP):
    admit_allowlist(max_gaussians)
    verify_production_recipes_frozen()
    recipe = dict(F5_CAPACITY_RECIPE)
    recipe['maxGaussians'] = max_gaussians
    return recipe


def characterization_policy(max_gaussians=FIRST_EXECUTABLE_CAP, **over):
    policy = {
        'version': POLICY_VERSION,
        'seed': SEED,
        'iterations': ITERATIONS,
        'initialGaussians': INITIAL_GAUSSIANS,
        'maxGaussians': max_gaussians,
        'checkpointEvery': CHECKPOINT_EVERY,
        'shDegree': SH_DEGREE,
        'densification': DENSIFICATION,
        'initialization': 'train-ray-knn-v2',
        'loss': 'masked-l1-ssim-v2',
        'optimizer': 'adam-per-family-v2',
        'background': [0.0, 0.0, 0.0],
    }
    policy.update(over)
    return policy


def mint_campaign_uuid(*_args, **_kwargs):
    raise Refusal('characterization-campaign-forbidden', 'Characterization must not mint a campaign UUID in this implementation')


def seal_f5(*_args, **_kwargs):
    raise Refusal('characterization-seal-forbidden', 'Characterization cannot seal F5')


def promote_production_candidate(*_args, **_kwargs):
    raise Refusal('characterization-promotion-forbidden', 'Characterization cannot promote a production candidate')


def write_latest_alias(*_args, **_kwargs):
    raise Refusal('mutable-latest-forbidden', 'Characterization cannot create a latest alias')


def evaluate_characterization(evidence=None):
    verify_production_recipes_frozen()
    evidence = evidence or {}
    if evidence.get('liveExecuted') or evidence.get('trainAttemptId') or evidence.get('campaignUuid'):
        fail('Characterization live train/campaign is not authorized in this implementation', 'characterization-live-forbidden')
    recipe = evidence.get('recipe') or bind_recipe(evidence.get('maxGaussians', FIRST_EXECUTABLE_CAP))
    if recipe.get('recipeId') != RECIPE_ID:
        fail('characterization harness binds f5-capacity-d2/v1 only')
    cap = recipe['maxGaussians']
    admit_allowlist(cap)
    science = verify_science_locked(characterization_policy(cap), cap)
    envelope = None
    executable = cap in EXECUTABLE_CAPS and not envelope_failures(cap)
    if executable:
        envelope = admit_execution(cap)
        status = 'INCOMPLETE'
        reason = 'Characterization path is implemented; live D2 train is not authorized in this session.'
    else:
        status = 'INADMISSIBLE'
        reason = 'Selected cap is not executable under the current resource envelope.'
    if status in FORBIDDEN_VERDICTS or status == 'QUALIFIED':
        raise RuntimeError('characterization cannot emit QUALIFIED')
    if status not in CHARACTERIZATION_STATUSES:
        raise RuntimeError('characterization status is not a characterization verdict')
    baseline = dict(SEALED_V3_131072_BASELINE)
    if not baseline['immutable'] or baseline['Q1'] != 'FAIL' or baseline['cap'] != 131072:
        fail('sealed 131072 baseline mutated', 'capacity-baseline-mutated')
    return {
        'schema': 'forensic-f5-capacity-characterization/v1',
        'recipeId': RECIPE_ID,
        'status': status,
        'qualified': False,
        'seal': False,
        'latestAlias': False,
        'campaignUuid': None,
        'liveExecuted': False,
        'reason': reason,
        'science': science,
        'envelope': envelope or {
            'failures': envelope_failures(cap),
            'maxGaussians': cap,
            'executable': False,
        },
        'baseline': baseline,
        'metrics': empty_metrics(cap),
        'gates': dict(Q1_GATES_UNCHANGED),
        'dataset': 'D2',
        'pr5': 'NOT-RUN',
        'train': 'NOT-RUN',
    }


def prepare_characterization(max_gaussians=FIRST_EXECUTABLE_CAP):
    recipe = bind_recipe(max_gaussians)
    policy = characterization_policy(max_gaussians)
    science = verify_science_locked(policy, max_gaussians)
    verdict = evaluate_characterization({'recipe': recipe, 'maxGaussians': max_gaussians})
    if verdict['status'] in FORBIDDEN_VERDICTS or verdict.get('qualified') is True or verdict.get('seal') is True:
        raise RuntimeError('characterization cannot emit QUALIFIED or seal F5')
    return {
        'recipe': recipe,
        'policy': policy,
        'science': science,
        'verdict': verdict,
        'baseline': dict(SEALED_V3_131072_BASELINE),
        'gpuChild': 'spatial_gpu_capacity_child.py',
        'cpuEvaluate': 'spatial_evaluate_capacity.py',
        'productionGpuChild': 'spatial_gpu_child.py',
        'productionEvaluate': 'spatial_child.evaluate_v2',
    }


def live_characterization_pr5_prompt():
    return '''PR5 GPU runtime-identity probe for f5-capacity-d2/v1 (maxGaussians=196608).

This is CHARACTERIZATION identity, not F5 qualification.

DO NOT:
- train 196608
- render live D2
- evaluate live D2
- mint a characterization campaign UUID
- emit QUALIFIED or seal F5
- create a latest alias
- push or merge
- mutate sealed v3 Q1 archive ~/.local/share/zerobandwidth/qualification/forensics-f5-bounded-3dgs-v3-qualification-20261006
- retry or mutate campaign 2171fd37-7116-4829-9f2b-777f8d1c8b2a
- retry or mutate train 4ca6e82b-04f5-487b-b779-3cb9f05e2d0a
- retry failed v3 identity probe cfd96830-1878-40d6-9aba-6e5632adcc03
- reuse production v3 PR5 receipt d8488ea9-b799-4cca-af93-9084f58cbb3f as this identity
- change f5-bounded-3dgs/v3 maxGaussians away from 131072
- raise the 8 GiB / 16 GiB / 32 MiB / 256 MiB envelope
- edit spatial_child.py, spatial_gpu_child.py, spatial_train_v3.py, spatial_train_v2.py, protocol.py, sandbox.py, or Lane A

Authoritative status:
- F5 UNQUALIFIED
- v2 FAILED and sealed
- v3 131072 runtime qualified, Q1 scientifically FAILED (immutable baseline)

Sealed 131072 baseline (do not change):
- campaign 2171fd37-7116-4829-9f2b-777f8d1c8b2a
- dataset 9f6034a5-a63b-4b0d-bacc-08de51de06e5
- train 4ca6e82b-04f5-487b-b779-3cb9f05e2d0a
- maxN 130679 finalN 104828 growFrozenAt 1200
- TRAIN SSIM 0.686511 TRAIN nMAE 0.123149 Q1 FAIL

New identity to probe:
- recipeId f5-capacity-d2/v1
- policy gaussian-train-policy/v3
- densification default-strategy-prospective-budget-v3
- maxGaussians 196608
- GPU script spatial_gpu_capacity_child.py
- CPU evaluate spatial_evaluate_capacity.py
- production GPU script remains spatial_gpu_child.py (hash a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13)
- production helper remains spatial_train_v3.py (hash e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581)

Locked science except maxGaussians:
7000 / 32768 / checkpointEvery 2000 / SH0 / seed 7 / train-ray-knn-v2 / masked-l1-ssim-v2 lambda 0.2 / adam-per-family-v2 / grow_stop_step 4000 / 90% freeze derived from selected cap.

Locked envelope:
8 GiB device / 16 GiB RAM / 32 MiB max file / 256 MiB scratch / 1800 s train / 300 s render / 120 s CPU evaluate / 64 tasks.

PR5 work:
1. Wire production adapter/runtime so recipeId f5-capacity-d2/v1 provisions spatial_gpu_capacity_child.py as the GPU script without changing the production v3 script identity.
2. Include spatial_capacity.py on the GPU readFiles list. Keep spatial_gpu_child.py as the production script.
3. Run a governed GPU runtime-identity probe of the characterization child under landlock-seccomp-gpu-sibling/v1 and the frozen envelope.
4. Adopt a NEW receipt. Do not reuse d8488ea9, cfd96830, 93683d56, 794df1a5, or 5e16cdd2.
5. Record implementationSha256 and environmentSha256 of this characterization identity.
6. STOP. Do not train. Do not mint a campaign UUID. Do not seal.

A later session, after this PR5 is COMPLETE, may authorize the 196608 D2 characterization train.

Verdict language for that later train is CHARACTERIZATION, never QUALIFIED.
A successful 196608 result does not turn v3 131072 into PASS.
'''
