"""Closed policy for the governed photographic reconstruction job (#18). Standard library only.

The service (system Python), the protocol and the GPU child all load this one file, so the frozen
configuration registry, the input closure and the run guards have exactly one definition.
No request can name a path, a script, a hyperparameter or a resource; it names a registered
configuration and criteria record by id and SHA-256, and anything else is refused.
"""
import hashlib
import json
import math
import pathlib
import re

from protocol import Refusal, canonical, GPU_PROFILE

ACTION = 'gaussian-reconstruction'
LOCALIZE = 'scene-geometry-localize'
LOCALIZE_METHOD = 'scene-geometry-localize/v1'
# Held-back registration against a frozen DA3-BASE learned-geometry run (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md).
LOCALIZE_METHOD_DA3 = 'scene-geometry-localize-da3/v1'
LOCALIZE_METHODS = (LOCALIZE_METHOD, LOCALIZE_METHOD_DA3)
LOCALIZATION_SCHEMA = 'forensic-localization/v1'
RECIPE_GAUSSIAN = 'gaussian-reconstruction/v1'
RECIPE_DA3 = 'learned-geometry-da3-base/v1'
# The same Gaussian training, initialized from DA3-BASE's own dense geometry and cameras instead of a sparse model.
RECIPE_GAUSSIAN_DA3INIT = 'gaussian-reconstruction-da3-init/v1'
RECIPES = (RECIPE_GAUSSIAN, RECIPE_DA3, RECIPE_GAUSSIAN_DA3INIT)
GAUSSIAN_RECIPES = (RECIPE_GAUSSIAN, RECIPE_GAUSSIAN_DA3INIT)
# Each training recipe has exactly one initialization kind and one criteria record.
INIT_KINDS = {RECIPE_GAUSSIAN: 'sparse-points', RECIPE_GAUSSIAN_DA3INIT: 'learned-dense'}
RECIPE_CRITERIA = {RECIPE_GAUSSIAN: 'reconstruction-evaluation/v1', RECIPE_GAUSSIAN_DA3INIT: 'reconstruction-evaluation-da3init/v1'}
LEARNED_SCHEMA = 'recon-eval-reconstruction/v1'
LEARNED_SOURCE_SCHEMA = 'da3-base-provider/v1'
LEARNED_MANIFEST_SCHEMA = 'da3-base-artifacts/v1'
LEARNED_MANIFEST = 'artifacts.json'
WORKLOAD_SCHEMA = 'forensic-reconstruction-workload/v1'
REPORT_SCHEMA = 'forensic-reconstruction-report/v1'
GEOMETRY_SCHEMA = 'forensic-geometry-incremental/v1'
REGISTRY_PATH = pathlib.Path(__file__).absolute().parent / 'reconstruction-configs.json'
SHA = re.compile(r'^[0-9a-f]{64}$')

# Input roles, in this exact canonical order: one model, one localization record, the training
# photographs (the primary model's registered frames, in the record's frame order), then the
# held-back photographs (the localization record's registered frames, in its order).
ROLE_GEOMETRY = 'reconstruction-geometry'
ROLE_LOCALIZATION = 'reconstruction-localization'
ROLE_TRAIN = 'reconstruction-train-frame'
ROLE_HELDOUT = 'reconstruction-heldout-frame'
LOCALIZE_ROLE_MODEL = 'localize-model'
LOCALIZE_ROLE_MODEL_FRAME = 'localize-model-frame'
LOCALIZE_ROLE_QUERY = 'localize-query-frame'
# The learned (DA3-BASE) variant replaces the one model input with the run's three sealed outputs, in this order:
# its reconstruction document, its artifact manifest and its array archive. The rest of the order is unchanged.
ROLE_LEARNED = 'reconstruction-learned-geometry'
ROLE_LEARNED_MANIFEST = 'reconstruction-learned-manifest'
ROLE_LEARNED_ARRAYS = 'reconstruction-learned-arrays'
LOCALIZE_ROLE_LEARNED = 'localize-learned-geometry'
LOCALIZE_ROLE_LEARNED_MANIFEST = 'localize-learned-manifest'
LOCALIZE_ROLE_LEARNED_ARRAYS = 'localize-learned-arrays'
MAX_INPUTS = 160

# scene-geometry-localize-da3/v1 extracts and matches exactly as the incremental mapper's default policy does
# (incremental_policy.DEFAULT_POLICY; a test holds the two equal), so registration runs under the same COLMAP 3.13
# thresholds as scene-geometry-localize/v1. Frozen here because no DA3 run carries a mapper policy of its own.
DA3_LOCALIZE_POLICY = {
    'version': 'incremental-geometry-policy/v1', 'cameraModel': 'PINHOLE', 'intrinsicsMode': 'estimated', 'calibrationEvidenceId': None,
    'focalLengthFactor': 1.2, 'maxFeatures': 2048, 'maxImageSize': 1024, 'maxFrames': 64,
    'matchRatio': 0.8, 'ransacMaxError': 4, 'randomSeed': 7, 'threads': 4, 'thresholds': 'colmap-3.13-default/v1',
    'guardMinSharedPoints': 30, 'guardMaxViewAngleDegrees': 60,
}

# Fixed output basenames. The PLY is the lossless exported state; nothing resumes from it.
OUTPUTS = ('reconstruction-report.json', 'gaussians.ply', 'heldout-renders.npz', 'evaluation.json')
LOCALIZE_OUTPUTS = ('localization.json',)
PLY_BYTES_PER_GAUSSIAN = 62 * 4
DERIVED_ARTIFACT_LIMIT = 512 * 1024 ** 2

# One 3-hour execution. Kept separate from every existing GPU tuple; the guardian admits it only
# under its own named requirement and never widens the existing one.
GPU_RESOURCES = {'ramBytes': 17179869184, 'scratchBytes': 1073741824, 'threads': 2, 'timeoutSeconds': 10800,
                 'gpu': True, 'gpuProfile': dict(GPU_PROFILE)}
LOCALIZE_RESOURCES = {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 4, 'timeoutSeconds': 1800, 'gpu': False}

LABELS = {
    'appearance': 'appearance at estimated poses — not camera accuracy',
    'registration': 'camera registration against the frozen incremental model; accuracy is not established by this job',
    'depth': 'rendered expected camera-z depth, not measured geometry; relative scale',
    'model': 'RESEARCH_RECONSTRUCTION',
    'qualification': 'UNQUALIFIED',
    'scale': 'relative (incremental model gauge); no metric claim',
}
LABELS_DA3 = dict(LABELS, registration='camera registration against the frozen DA3-BASE geometry (its input photographs\' SIFT keypoints lifted through its own '
                  'dense geometry); accuracy is not established by this job', scale='relative (DA3-BASE run unit); no metric claim')
TERMINATIONS = ('completed', 'time-cap', 'non-finite', 'device-memory-cap', 'gaussian-count-bound')

# Synthetic intermediate views (research only). They enter a run only under a configuration carrying a syntheticViews
# block, bound by the SHA-256 of one synthetic-view-bundle/v1 manifest; every other configuration refuses a bundle. They are
# machine-generated, never evidence. The core is generator-independent: the bundle declares its generator (an id, a kind
# and the labels it must carry), and the core names no generator.
SYNTHETIC_PARAMETER = 'syntheticBundleSha256'
SYNTHETIC_BUNDLE_SCHEMA = 'synthetic-view-bundle/v1'
SYNTHETIC_LABEL_SCHEMA = 'zb-synthetic-view/v1'
SYNTHETIC_KEYS = {'bundleSchema', 'weight', 'densify', 'maxFrames', 'realStepShare', 'mask'}
SYNTHETIC_MAX_FRAMES = 64
SYNTHETIC_REAL_STEP_SHARE = '0.5'  # the one implemented allocation: real and synthetic views alternate
SYNTHETIC_SEGMENT_FRAMES = 65  # a segment's frames 0 and 64 are its two real views; only the frames between are synthetic
SYNTHETIC_MANIFEST_LIMIT = 4 * 1024 ** 2
SYNTHETIC_MAX_FILES = 1024
SYNTHETIC_ROTATION_TOLERANCE = 1e-5
SYNTHETIC_FRAME_PATH = re.compile(r'^frames/SYNTH_seg(\d{2})_(\d{4})\.png$')
SYNTHETIC_MASK_PATH = 'frames/MASK_seg%s_%s.png'
SYNTHETIC_FILE_PATH = re.compile(r'^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$')
SYNTHETIC_BUNDLE_KEYS = {'schema', 'label', 'generator', 'weight', 'densify', 'width', 'height', 'source', 'frames', 'files'}
SYNTHETIC_BUNDLE_OPTIONAL = {'provenance'}
SYNTHETIC_FRAME_KEYS = {'path', 'sha256', 'bytes', 'camera', 'worldToCameraR', 'worldToCameraT', 'cameraProvenance', 'poseGate', 'fromKey', 'toKey'}
SYNTHETIC_FRAME_OPTIONAL = {'mask'}
SYNTHETIC_SOURCE_KEYS = ('learnedDocumentSha256', 'learnedManifestSha256', 'learnedArraysSha256')
GENERATOR_ID = re.compile(r'^[a-z0-9][a-z0-9-]{1,47}$')
GENERATOR_KINDS = ('generative', 'reprojection')
GENERATOR_LABEL_KEY = re.compile(r'^[A-Za-z][A-Za-z0-9_-]{0,63}$')
GENERATOR_MAX_LABELS = 8
GENERATOR_LABEL_CHARS = 400
# Roles the GPU child reads a staged bundle under. input_roles() does not admit them: the service has no governed staging
# for a bundle yet (it is never case evidence, and no research root is readable by the service), so plan() refuses.
ROLE_SYNTHETIC_MANIFEST = 'reconstruction-synthetic-manifest'
ROLE_SYNTHETIC_FRAME = 'reconstruction-synthetic-frame'
ROLE_SYNTHETIC_MASK = 'reconstruction-synthetic-mask'
SYNTHETIC_RUN_LABEL = 'SYNTHETIC VIEWS (machine-generated, never evidence); RESEARCH_RECONSTRUCTION'

# The training seed. A configuration either fixes it ('seed', every v1 record) or declares a frozen set ('seeds'), from which
# the request names one ('seed' parameter, an integer). The named seed is part of the request parameters, hence of the spec
# hash, and the report records it. A fixed-seed configuration refuses a seed parameter, so its request shape is unchanged.
SEED_PARAMETER = 'seed'
SEED_MAX = 2 ** 32 - 1
SEEDS_MAX = 8

# A paired step schedule (stepSchedule). Optimizer step 2k-1 is the k-th PRIMARY step: a training photograph drawn from the
# real-view generator, weight 1, the densification strategy run at clock k (refinement, opacity reset and its statistics
# all counted in primary steps), and the means learning rate and SH degree read at clock k over primarySteps. Step 2k is
# its EXTRA step at the same clock: weight extraWeight, never in the densification statistics, never a refinement or a
# reset, drawn from the second generator. extraView 'synthetic-bundle' draws a view of the bound synthetic bundle;
# 'training-photograph' draws a training photograph (the compute-matched real-only control). Without stepSchedule a run
# trains exactly as before.
STEP_SCHEDULE_KEYS = {'kind', 'primarySteps', 'extraView', 'extraWeight', 'extraDensify'}
STEP_SCHEDULE_KIND = 'primary-clock-paired'
EXTRA_VIEWS = ('synthetic-bundle', 'training-photograph')


def require(ok, message, code='reconstruction-refused'):
    if not ok:
        raise Refusal(code, message)


def sha_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def entry_sha(entry):
    """The frozen identity of a configuration or criteria record: SHA-256 of its canonical JSON."""
    return sha_bytes(canonical(entry).encode())


def registry(path=None):
    raw = pathlib.Path(path or REGISTRY_PATH).read_bytes()
    require(len(raw) <= 262144, 'Reconstruction registry exceeds its bound')
    value = json.loads(raw, parse_constant=lambda _: require(False, 'Non-finite registry value'))
    require(isinstance(value, dict) and value.get('schema') == 'forensic-reconstruction-registry/v1'
            and set(value) == {'schema', 'configs', 'criteria'}, 'Unknown reconstruction registry')
    for key, entry in value['configs'].items():
        require(entry.get('id') == key and entry.get('schema') == 'forensic-reconstruction-config/v1'
                and entry.get('recipeId') in RECIPES, 'Malformed reconstruction configuration')
        canonical(entry)
        d = entry['densify']
        require(type(d['hardMaxGaussians']) is int and d['hardMaxGaussians'] * PLY_BYTES_PER_GAUSSIAN + 65536 <= DERIVED_ARTIFACT_LIMIT
                and 0 < d['freezeAtGaussians'] < d['hardMaxGaussians'], 'Gaussian bound cannot fit the derived artifact limit')
        require(0 < entry['softTimeCapSeconds'] < GPU_RESOURCES['timeoutSeconds'] - 300, 'Soft time cap must precede the hard timeout')
        init = entry['init']
        require(init.get('kind') == INIT_KINDS[entry['recipeId']], 'Configuration initialization differs from its recipe')
        if init['kind'] == 'learned-dense':
            require(set(init) == {'kind', 'source', 'stride', 'offset', 'colour', 'confidenceFilter', 'opacity', 'scale', 'knn'}
                    and init['source'] == 'da3-geometry-per-pixel' and init['colour'] == 'training-photograph-pixel' and init['confidenceFilter'] == 'none'
                    and type(init['stride']) is int and type(init['offset']) is int and 0 <= init['offset'] < init['stride'] <= 64,
                    'Learned initialization is not the frozen dense rule')
        synthetic_block(entry)
        seed_rule(entry)
        step_schedule(entry)
    for key, entry in value['criteria'].items():
        require(entry.get('id') == key and entry.get('schema') == 'forensic-reconstruction-criteria/v1', 'Malformed criteria record')
        canonical(entry)
    return value


def real(text):
    """Registry reals are decimal strings so the canonical identity never depends on float rendering."""
    require(isinstance(text, str) and re.fullmatch(r'-?[0-9]+(\.[0-9]+)?(e-?[0-9]+)?', text) is not None, 'Registry real is not a decimal string')
    value = float(text)
    require(math.isfinite(value), 'Registry real is not finite')
    return value


def synthetic_block(config):
    """A configuration's syntheticViews block in its exact frozen shape, or None. Only the learned (DA3) recipe may carry one."""
    if 'syntheticViews' not in config:
        return None
    s = config['syntheticViews']
    require(config.get('recipeId') == RECIPE_GAUSSIAN_DA3INIT, 'Only the learned (DA3-BASE) recipe may train on synthetic views')
    require(isinstance(s, dict) and set(s) == SYNTHETIC_KEYS and s['bundleSchema'] == SYNTHETIC_BUNDLE_SCHEMA and s['densify'] == 'real-only'
            and type(s['maxFrames']) is int and 1 <= s['maxFrames'] <= SYNTHETIC_MAX_FRAMES and s['mask'] == 'optional-per-frame'
            and config.get('heldOut') == 'opened-only-after-final-step', 'Synthetic-view block is not the frozen shape')
    require(0 < real(s['weight']) < 1, 'A synthetic view must weigh less than a photograph')
    require(s['realStepShare'] == SYNTHETIC_REAL_STEP_SHARE, 'Only alternating real and synthetic steps (real share 0.5) are implemented')
    return s


def seed_rule(config):
    """('fixed', seed) for a configuration that fixes its seed, or ('request', seeds) for one that declares a frozen set the
    request names one of. Exactly one of the two keys; seeds a strictly increasing list of at most eight 32-bit integers."""
    fixed, declared = 'seed' in config, 'seeds' in config
    require(fixed != declared, 'A configuration either fixes its seed or declares the seeds a request may name, never both')
    if fixed:
        seed = config['seed']
        require(type(seed) is int and 0 <= seed <= SEED_MAX, 'A fixed seed is a 32-bit integer')
        return 'fixed', seed
    seeds = config['seeds']
    require(isinstance(seeds, list) and 1 <= len(seeds) <= SEEDS_MAX and all(type(s) is int and 0 <= s <= SEED_MAX for s in seeds)
            and all(a < b for a, b in zip(seeds, seeds[1:])), 'Declared seeds are a strictly increasing list of at most eight 32-bit integers')
    return 'request', tuple(seeds)


def run_seed(config, params):
    """The seed this run trains with: the configuration's own, or the one the (validated) request names from its set."""
    kind, value = seed_rule(config)
    if kind == 'fixed':
        require(SEED_PARAMETER not in params, 'This configuration fixes its seed; a request names none', 'seed-refused')
        return value
    seed = params.get(SEED_PARAMETER)
    require(type(seed) is int and seed in value, 'The seed is not one this configuration declares', 'seed-undeclared')
    return seed


def step_schedule(config):
    """A configuration's stepSchedule block in its exact frozen shape, or None (every existing configuration).

    The total steps are exactly twice the primary steps; the extra weight is below a photograph's; extras never densify.
    A synthetic-bundle extra needs the configuration's syntheticViews block at the same weight (and its real share of
    one half); a training-photograph extra is a photograph-only configuration and carries no syntheticViews block."""
    if 'stepSchedule' not in config:
        return None
    s = config['stepSchedule']
    require(isinstance(s, dict) and set(s) == STEP_SCHEDULE_KEYS and s['kind'] == STEP_SCHEDULE_KIND and s['extraView'] in EXTRA_VIEWS
            and s['extraDensify'] == 'none' and type(s['primarySteps']) is int and 1 <= s['primarySteps'] <= 1000000
            and config.get('steps') == 2 * s['primarySteps'], 'The step schedule is not the frozen paired shape')
    require(0 < real(s['extraWeight']) < 1, 'An extra step must weigh less than a primary photograph step')
    d = config['densify']
    require(0 <= d['start'] < d['stop'] <= s['primarySteps'], 'Densification must stop within the primary steps')
    synthetic = synthetic_block(config)
    if s['extraView'] == 'synthetic-bundle':
        require(synthetic is not None and synthetic['weight'] == s['extraWeight'], 'A synthetic extra view needs the syntheticViews block at the same weight')
    else:
        require(synthetic is None, 'A photograph extra view is a photograph-only configuration')
    return s


def schedule_horizon(config):
    """The step count the learning-rate schedule runs over: the primary steps of a paired schedule, else every step."""
    schedule = step_schedule(config)
    return schedule['primarySteps'] if schedule is not None else config['steps']


def schedule_record(config, steps_done, extra_steps):
    """What a report records about a paired schedule: the frozen block, and how many primary and extra steps ran. A completed
    run has primaryStepsDone == primarySteps (every training photograph update a photograph-only run gets) and as many
    extra steps."""
    schedule = step_schedule(config)
    require(schedule is not None, 'This configuration has no paired schedule')
    return dict(schedule, primaryStepsDone=steps_done - extra_steps, extraStepsDone=extra_steps)


def schedule_clock(config, step):
    """The schedule clock at optimizer step `step` (1-based): the step itself, or under a paired schedule the primary
    step it belongs to (steps 2k-1 and 2k are both at clock k)."""
    return step if step_schedule(config) is None else (step + 1) // 2


def synthetic_generator(value):
    """The generator a bundle declares, exactly: a lowercase id, its kind, and at most eight labels it must carry."""
    require(isinstance(value, dict) and set(value) == {'id', 'kind', 'labels'} and isinstance(value['id'], str) and GENERATOR_ID.fullmatch(value['id']) is not None
            and value['kind'] in GENERATOR_KINDS and isinstance(value['labels'], dict) and len(value['labels']) <= GENERATOR_MAX_LABELS
            and all(GENERATOR_LABEL_KEY.fullmatch(k) is not None and isinstance(v, str) and 0 < len(v) <= GENERATOR_LABEL_CHARS for k, v in value['labels'].items()),
            'The bundle\'s generator declaration is not an id, a kind and at most eight short labels', 'synthetic-bundle-invalid')
    require(not set(value['labels']) & (set(LABELS_DA3) | {'synthetic'}), 'A generator label may not replace a label of the core', 'synthetic-bundle-invalid')
    return value


def parameters(value, *, path=None):
    keys = {'recipeId', 'configId', 'configSha256', 'criteriaId', 'criteriaSha256'}
    if not isinstance(value, dict) or set(value) - {SYNTHETIC_PARAMETER, SEED_PARAMETER} != keys or not all(isinstance(value[k], str) for k in value if k != SEED_PARAMETER):
        raise Refusal('invalid-request', 'Reconstruction parameters have missing or unknown keys')
    if SEED_PARAMETER in value and type(value[SEED_PARAMETER]) is not int:
        raise Refusal('invalid-request', 'A seed is named as an integer')
    bundle = value.get(SYNTHETIC_PARAMETER)
    if bundle is not None and SHA.fullmatch(bundle) is None:
        raise Refusal('invalid-request', 'A synthetic bundle is named by the SHA-256 of its manifest')
    if value['recipeId'] == RECIPE_DA3:
        raise Refusal('recipe-analyzer-mismatch', 'DA3-BASE runs through the learned-geometry analyzer, not gaussian-reconstruction; nothing was run')
    require(value['recipeId'] in GAUSSIAN_RECIPES, 'Unknown reconstruction recipe', 'invalid-request')
    if bundle is not None and value['recipeId'] != RECIPE_GAUSSIAN_DA3INIT:
        raise Refusal('synthetic-refused', 'Only the learned (DA3-BASE) recipe may train on synthetic views; nothing was run')
    reg = registry(path)
    config = reg['configs'].get(value['configId'])
    if config is None or config['recipeId'] != value['recipeId'] or entry_sha(config) != value['configSha256']:
        raise Refusal('config-undeclared', 'Training configuration is not the frozen registered record')
    criteria = reg['criteria'].get(value['criteriaId'])
    if criteria is None or entry_sha(criteria) != value['criteriaSha256'] or value['criteriaId'] != RECIPE_CRITERIA[value['recipeId']]:
        raise Refusal('criteria-undeclared', 'Evaluation criteria are not the frozen registered record of this recipe')
    synthetic = synthetic_block(config)
    if synthetic is None and bundle is not None:
        raise Refusal('synthetic-refused', 'This configuration trains on photographs only; a synthetic bundle is refused')
    if synthetic is not None and bundle is None:
        raise Refusal('synthetic-bundle-required', 'This research configuration runs only with its bound synthetic bundle')
    kind, seeds = seed_rule(config)
    if kind == 'fixed' and SEED_PARAMETER in value:
        raise Refusal('seed-refused', 'This configuration fixes its seed; a request names none')
    if kind == 'request' and SEED_PARAMETER not in value:
        raise Refusal('seed-required', 'This configuration trains only with a seed the request names from its declared set')
    if kind == 'request' and value[SEED_PARAMETER] not in seeds:
        raise Refusal('seed-undeclared', 'The seed is not one this configuration declares')
    return value


def labels(recipe, generator=None):
    """The run's labels; with a synthetic bundle, the core's synthetic label plus the generator's own labels verbatim."""
    out = dict(LABELS_DA3 if recipe in (RECIPE_GAUSSIAN_DA3INIT, LOCALIZE_METHOD_DA3) else LABELS)
    if generator is not None:
        require(recipe == RECIPE_GAUSSIAN_DA3INIT, 'Synthetic views belong to the learned recipe only', 'synthetic-refused')
        out['synthetic'] = SYNTHETIC_RUN_LABEL
        out.update(synthetic_generator(generator)['labels'])
    return out


def method_id(params, config, generator=None):
    """The method a run reports: the recipe, plus '+<generator id>-synthetic' for a synthetic bundle, so its results never
    share a table with photograph-only runs."""
    if generator is None:
        require(synthetic_block(config) is None, 'A synthetic configuration always declares its generator', 'synthetic-bundle-required')
        return params['recipeId']
    require(synthetic_block(config) is not None, 'This configuration trains on photographs only', 'synthetic-refused')
    return '%s+%s-synthetic' % (params['recipeId'], synthetic_generator(generator)['id'])


def frozen(value, *, path=None):
    """Registered (config, criteria) for already-validated parameters."""
    parameters(value, path=path)
    reg = registry(path)
    return reg['configs'][value['configId']], reg['criteria'][value['criteriaId']]


def localize_parameters(value):
    if not isinstance(value, dict) or set(value) != {'version'} or value['version'] not in LOCALIZE_METHODS:
        raise Refusal('invalid-request', 'Unknown localization method version')
    return value


def learned_variant(inputs):
    """True when the frozen model is a DA3-BASE learned-geometry run (its document is the first input)."""
    return bool(inputs) and inputs[0].get('role') in (ROLE_LEARNED, LOCALIZE_ROLE_LEARNED)


def bind_variant(method, inputs):
    """The recipe or localization method must match the kind of frozen model the inputs name."""
    learned = method in (RECIPE_GAUSSIAN_DA3INIT, LOCALIZE_METHOD_DA3)
    require(learned == learned_variant(inputs), 'The method and the frozen model differ in kind (incremental or learned)', 'invalid-request')


def input_roles(analyzer, inputs):
    """Structural order only; content closure needs the sealed bytes (see closure)."""
    roles = [row['role'] for row in inputs]
    require(1 <= len(inputs) <= MAX_INPUTS, 'Input count exceeds the reconstruction bound', 'invalid-request')
    learned = learned_variant(inputs)
    if analyzer == ACTION:
        head = [ROLE_LEARNED, ROLE_LEARNED_MANIFEST, ROLE_LEARNED_ARRAYS, ROLE_LOCALIZATION] if learned else [ROLE_GEOMETRY, ROLE_LOCALIZATION]
        require(roles[:len(head)] == head, 'Reconstruction needs its model then its localization record', 'invalid-request')
        rest = roles[len(head):]
        train = len([r for r in rest if r == ROLE_TRAIN])
        require(train >= 1 and rest == [ROLE_TRAIN] * train + [ROLE_HELDOUT] * (len(rest) - train), 'Training photographs precede held-back photographs', 'invalid-request')
    elif analyzer == LOCALIZE:
        head = [LOCALIZE_ROLE_LEARNED, LOCALIZE_ROLE_LEARNED_MANIFEST, LOCALIZE_ROLE_LEARNED_ARRAYS] if learned else [LOCALIZE_ROLE_MODEL]
        require(roles[:len(head)] == head, 'Localization needs the frozen model first', 'invalid-request')
        rest = roles[len(head):]
        model = len([r for r in rest if r == LOCALIZE_ROLE_MODEL_FRAME])
        require(model >= 1 and len(rest) > model and rest == [LOCALIZE_ROLE_MODEL_FRAME] * model + [LOCALIZE_ROLE_QUERY] * (len(rest) - model),
                'Model photographs precede query photographs', 'invalid-request')
    else:
        raise Refusal('invalid-request', 'Not a reconstruction analyzer')
    shas = [row['sha256'] for row in inputs]
    require(len(set(shas)) == len(shas), 'An input appears twice', 'invalid-request')
    return inputs


def primary_model(geometry):
    require(isinstance(geometry, dict) and geometry.get('schema') == GEOMETRY_SCHEMA, 'Model is not a scene-geometry-incremental record')
    index = geometry.get('primaryModelIndex')
    require(type(index) is int, 'The incremental record has no primary model')
    model = next((m for m in geometry['models'] if m['index'] == index), None)
    require(model is not None and model.get('primary') is True, 'Primary model is missing')
    return model


def mapper_frames(geometry):
    """Every photograph given to the mapper, registered or not. Each one shaped the frozen model."""
    return {f['displaySha256'] for f in geometry['frames']}


def training_frames(geometry):
    """Primary-model registered frames in the record's frame order: (frame record, camera record)."""
    model = primary_model(geometry)
    cameras = {c['frameId']: c for c in model['cameras']}
    rows = [(f, cameras[f['id']]) for f in geometry['frames'] if f['id'] in cameras]
    require(len(rows) == model['registeredCount'] == len(cameras), 'Primary model cameras differ from its frames')
    return rows


def validate_localization(record, geometry_sha, method=LOCALIZE_METHOD):
    require(method in LOCALIZE_METHODS and isinstance(record, dict) and record.get('schema') == LOCALIZATION_SCHEMA and record.get('method') == method,
            'Localization record schema differs')
    require(record.get('model', {}).get('sha256') == geometry_sha, 'Localization was not made against this frozen model')
    require(record.get('modelMutated') is False and record['model'].get('sha256After') == geometry_sha, 'Localization does not prove the model unchanged')
    frames = record.get('frames')
    require(isinstance(frames, list) and frames, 'Localization has no frames')
    for f in frames:
        require(f.get('status') in ('registered', 'failed') and SHA.fullmatch(str(f.get('displaySha256'))) is not None, 'Localization frame malformed')
        if f['status'] == 'registered':
            require(f.get('reason') is None and len(f.get('params', [])) == 4 and len(f.get('worldToCameraR', [])) == 3
                    and len(f.get('worldToCameraT', [])) == 3, 'Registered frame has no pose')
        else:
            require(isinstance(f.get('reason'), str) and f['reason'], 'A failed registration must carry its reason')
    return record


def closure(geometry, geometry_sha, localization, inputs):
    """The exact content closure of one reconstruction request.

    Training photographs are exactly the primary model's registered frames; held-back photographs are
    exactly the localization record's registered frames. No held-back photograph may be any photograph
    the mapper saw, so nothing held back can have influenced the model or the training.
    """
    validate_localization(localization, geometry_sha)
    train = training_frames(geometry)
    seen = mapper_frames(geometry)
    held = [f for f in localization['frames'] if f['status'] == 'registered']
    queried = {f['displaySha256'] for f in localization['frames']}
    if queried & seen:
        raise Refusal('heldout-in-training', 'A held-back photograph was an input to the frozen model')
    by_role = {}
    for row in inputs:
        by_role.setdefault(row['role'], []).append(row['sha256'])
    require(by_role.get(ROLE_GEOMETRY) == [geometry_sha], 'Model input differs')
    require(by_role.get(ROLE_TRAIN) == [f['displaySha256'] for f, _ in train], 'Training photographs differ from the primary model registered frames')
    heldout = by_role.get(ROLE_HELDOUT, [])
    if set(heldout) & seen:
        raise Refusal('heldout-in-training', 'A held-back photograph is also a training photograph')
    require(heldout == [f['displaySha256'] for f in held], 'Held-back photographs differ from the registered localization frames')
    return {'train': train, 'heldout': held, 'failed': [f for f in localization['frames'] if f['status'] == 'failed']}


def localize_closure(geometry, geometry_sha, inputs):
    """Model photographs are exactly the primary registered frames; queries are disjoint from every mapper input."""
    train = training_frames(geometry)
    by_role = {}
    for row in inputs:
        by_role.setdefault(row['role'], []).append(row['sha256'])
    require(by_role.get(LOCALIZE_ROLE_MODEL) == [geometry_sha], 'Model input differs')
    require(by_role.get(LOCALIZE_ROLE_MODEL_FRAME) == [f['displaySha256'] for f, _ in train], 'Model photographs differ from the primary model registered frames')
    queries = by_role.get(LOCALIZE_ROLE_QUERY, [])
    if set(queries) & mapper_frames(geometry):
        raise Refusal('heldout-in-training', 'A query photograph was an input to the frozen model')
    return {'train': train, 'queries': queries}


# --- the learned (DA3-BASE) frozen model --------------------------------------------------------

def _finite(values, n):
    return isinstance(values, list) and len(values) == n and all(type(v) in (int, float) and math.isfinite(v) for v in values)


def learned_training_frames(document):
    """A DA3-BASE run's input photographs in its own order, as (frame, camera) with gsplat/COLMAP pixel centres.

    The provider writes each view's PINHOLE parameters in source pixels with integer pixel centres (its processing
    record: 'principal point shifted by -0.5'). gsplat, like COLMAP, puts the centre of the top-left pixel at (0.5, 0.5),
    so the principal point is shifted back by +0.5; focal lengths, rotation and translation are DA3's own, unchanged.
    """
    require(isinstance(document, dict) and document.get('schema') == LEARNED_SCHEMA and document.get('sourceSchema') == LEARNED_SOURCE_SCHEMA
            and document.get('methodKind') == 'learned-estimate', 'Model is not a DA3-BASE learned-geometry record')
    mapping = (document.get('processing') or {}).get('intrinsicsMapping', '')
    require(isinstance(mapping, str) and 'shifted by -0.5' in mapping, 'The learned record does not declare its pixel-centre convention')
    order = document.get('inputFrames')
    models = document.get('models')
    require(isinstance(order, list) and order and all(isinstance(s, str) and SHA.fullmatch(s) for s in order) and len(set(order)) == len(order)
            and isinstance(models, list) and len(models) == 1 and models[0].get('index') == 0 and models[0].get('primary') is True,
            'The learned record has no single primary model over its inputs')
    frames = models[0].get('frames')
    require(isinstance(frames, list) and [f.get('key') for f in frames] == order and all(f.get('role') == 'input' for f in frames),
            'The learned model frames differ from its input photographs')
    rows = []
    for f in frames:
        camera = f.get('camera') or {}
        R, t = f.get('worldToCameraR'), f.get('worldToCameraT')
        require(camera.get('model') == 'PINHOLE' and _finite(camera.get('params'), 4) and type(camera.get('width')) is int and type(camera.get('height')) is int
                and isinstance(R, list) and len(R) == 3 and all(_finite(row, 3) for row in R) and _finite(t, 3), 'A learned camera is malformed')
        fx, fy, cx, cy = camera['params']
        rows.append(({'id': f['key'], 'displaySha256': f['key'], 'width': camera['width'], 'height': camera['height']},
                     {'frameId': f['key'], 'params': [fx, fy, cx + 0.5, cy + 0.5], 'worldToCameraR': R, 'worldToCameraT': t}))
    return rows


def learned_manifest(document, manifest, manifest_sha):
    """The run's artifact manifest, bound to its document by SHA-256, listing each input's dense geometry."""
    artifacts = document.get('artifacts') or {}
    require(artifacts.get('manifest') == LEARNED_MANIFEST and artifacts.get('sha256') == manifest_sha, 'The artifact manifest is not the one the learned record names')
    require(isinstance(manifest, dict) and manifest.get('schema') == LEARNED_MANIFEST_SCHEMA and manifest.get('frameOrder') == document['inputFrames']
            and manifest.get('rawOutputSha256') == document.get('sourceSha256') and isinstance(manifest.get('files'), dict), 'The artifact manifest differs from its learned record')
    for f, _ in learned_training_frames(document):
        row = manifest['files'].get('geometry/%s.npy' % f['id'])
        require(isinstance(row, dict) and row.get('shape') == [f['height'], f['width'], 3] and row.get('dtype') == '<f4'
                and SHA.fullmatch(str(row.get('sha256'))) is not None and type(row.get('bytes')) is int, 'A learned view has no dense geometry')
    return manifest['files']


def _by_role(inputs):
    by_role = {}
    for row in inputs:
        by_role.setdefault(row['role'], []).append(row['sha256'])
    return by_role


def learned_closure(document, document_sha, manifest, manifest_sha, arrays_sha, localization, inputs):
    """closure() for a DA3-BASE frozen model. Training photographs are exactly the run's input photographs, in its
    order; every photograph the run was given shaped its depth and cameras, so none may be held back."""
    validate_localization(localization, document_sha, LOCALIZE_METHOD_DA3)
    model = localization['model']
    require(model.get('manifestSha256') == manifest_sha and model.get('arraysSha256') == arrays_sha, 'Localization was not made against these learned artifacts')
    learned_manifest(document, manifest, manifest_sha)
    train = learned_training_frames(document)
    seen = set(document['inputFrames'])
    held = [f for f in localization['frames'] if f['status'] == 'registered']
    if {f['displaySha256'] for f in localization['frames']} & seen:
        raise Refusal('heldout-in-training', 'A held-back photograph was an input to the frozen learned geometry')
    by_role = _by_role(inputs)
    require(by_role.get(ROLE_LEARNED) == [document_sha] and by_role.get(ROLE_LEARNED_MANIFEST) == [manifest_sha]
            and by_role.get(ROLE_LEARNED_ARRAYS) == [arrays_sha], 'Learned model inputs differ')
    require(by_role.get(ROLE_TRAIN) == [f['displaySha256'] for f, _ in train], 'Training photographs differ from the learned run\'s input photographs')
    heldout = by_role.get(ROLE_HELDOUT, [])
    if set(heldout) & seen:
        raise Refusal('heldout-in-training', 'A held-back photograph is also a training photograph')
    require(heldout == [f['displaySha256'] for f in held], 'Held-back photographs differ from the registered localization frames')
    return {'train': train, 'heldout': held, 'failed': [f for f in localization['frames'] if f['status'] == 'failed']}


def learned_localize_closure(document, document_sha, manifest, manifest_sha, inputs):
    """Model photographs are exactly the DA3 run's input photographs; queries are disjoint from every one of them."""
    learned_manifest(document, manifest, manifest_sha)
    train = learned_training_frames(document)
    by_role = _by_role(inputs)
    queries = by_role.get(LOCALIZE_ROLE_QUERY, [])
    if set(queries) & set(document['inputFrames']):
        raise Refusal('heldout-in-training', 'A query photograph was an input to the frozen learned geometry')
    require(by_role.get(LOCALIZE_ROLE_LEARNED) == [document_sha] and by_role.get(LOCALIZE_ROLE_LEARNED_MANIFEST) == [manifest_sha]
            and len(by_role.get(LOCALIZE_ROLE_LEARNED_ARRAYS, [])) == 1, 'Learned model inputs differ')
    require(by_role.get(LOCALIZE_ROLE_MODEL_FRAME) == [f['displaySha256'] for f, _ in train], 'Model photographs differ from the learned run\'s input photographs')
    return {'train': train, 'queries': queries, 'arraysSha256': by_role[LOCALIZE_ROLE_LEARNED_ARRAYS][0]}


def dense_grid(width, height, stride, offset):
    """The frozen per-view sampling rule: pixel (x, y) for x = offset, offset + stride, ... < width (same for y)."""
    return len(range(offset, width, stride)) * len(range(offset, height, stride))


# --- synthetic views (research only; never evidence) --------------------------------------------

def _strings(value):
    """Every string anywhere in a parsed JSON value, object keys included."""
    out, stack = [], [value]
    while stack:
        v = stack.pop()
        if isinstance(v, str):
            out.append(v)
        elif isinstance(v, dict):
            out.extend(v.keys()); stack.extend(v.values())
        elif isinstance(v, list):
            stack.extend(v)
    return out


def _proper_rotation(R):
    if not (isinstance(R, list) and len(R) == 3 and all(_finite(row, 3) for row in R)):
        return False
    for i in range(3):
        for j in range(3):
            if abs(sum(R[i][k] * R[j][k] for k in range(3)) - (1.0 if i == j else 0.0)) > SYNTHETIC_ROTATION_TOLERANCE:
                return False
    det = (R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) - R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0])
           + R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]))
    return abs(det - 1.0) <= SYNTHETIC_ROTATION_TOLERANCE


def synthetic_closure_facts(document_sha, manifest_sha, arrays_sha, localization_sha, train, localization, heldout_inputs=()):
    """What a bundle is checked against: the DA3 run it was rendered from, its training photographs in run order, and
    every held-back photograph (each one the localization record queried, and each held-back input of the request)."""
    return {'learnedDocumentSha256': document_sha, 'learnedManifestSha256': manifest_sha, 'learnedArraysSha256': arrays_sha,
            'localizationSha256': localization_sha, 'trainOrder': [f['displaySha256'] for f, _ in train],
            'heldBack': sorted({f['displaySha256'] for f in localization['frames']} | set(heldout_inputs))}


def validate_synthetic_bundle(manifest_bytes, manifest_sha, config, closure_facts):
    """The exact synthetic-view-bundle/v1 manifest a synthetic configuration's request names (pure).

    Returns the bundle's frames as (frame, camera) rows, cameras shifted +0.5 px to gsplat pixel centres exactly as
    learned_training_frames shifts DA3's (each frame row carries its optional mask record), plus its declared generator,
    weight and counts. Refuses a manifest that is not the named one, not labelled synthetic and not evidence, without a
    valid generator declaration, not of this configuration's weight, densify rule or resolution, not rendered from this very
    DA3 run, or whose frames are not designed cameras between consecutive DA3 training views. Masks are validated as frames
    are. Leakage is refused three ways: a held-back photograph named anywhere in the manifest; a training photograph's
    bytes listed as a bundle file; and any input of the DA3 run or its localization listed as a bundle file.
    """
    block = synthetic_block(config)
    if block is None:
        raise Refusal('synthetic-refused', 'This configuration trains on photographs only; a synthetic bundle is refused')
    if not (isinstance(manifest_bytes, bytes) and len(manifest_bytes) <= SYNTHETIC_MANIFEST_LIMIT and isinstance(manifest_sha, str)
            and SHA.fullmatch(manifest_sha) is not None and sha_bytes(manifest_bytes) == manifest_sha):
        raise Refusal('synthetic-bundle-unbound', 'The synthetic bundle manifest is not the one the request names')

    def invalid(_):
        raise ValueError('non-finite value')
    try:
        manifest = json.loads(manifest_bytes, parse_constant=invalid)
    except ValueError:
        raise Refusal('synthetic-bundle-invalid', 'The synthetic bundle manifest is not finite JSON') from None
    train, held = list(closure_facts['trainOrder']), {s.lower() for s in closure_facts['heldBack']}
    if any(h in s.lower() for s in _strings(manifest) for h in held):
        raise Refusal('heldout-in-training', 'The synthetic bundle names a held-back photograph')

    def need(ok, message):
        if not ok:
            raise Refusal('synthetic-bundle-invalid', message)
    need(isinstance(manifest, dict) and SYNTHETIC_BUNDLE_KEYS <= set(manifest) <= SYNTHETIC_BUNDLE_KEYS | SYNTHETIC_BUNDLE_OPTIONAL,
         'The synthetic bundle manifest has missing or unknown keys')
    need(manifest['schema'] == block['bundleSchema'], 'Not a synthetic-view-bundle/v1 manifest')
    label = manifest['label']
    need(isinstance(label, dict) and label.get('schema') == SYNTHETIC_LABEL_SCHEMA and label.get('synthetic') is True and label.get('evidence') is False,
         'The bundle is not labelled synthetic and not evidence (zb-synthetic-view/v1)')
    generator = synthetic_generator(manifest['generator'])
    need(manifest['weight'] == block['weight'] and manifest['densify'] == block['densify'], 'The bundle\'s weight or densification rule differs from the configuration')
    width, height = config['resolution']['width'], config['resolution']['height']
    need(type(manifest['width']) is int and type(manifest['height']) is int and (manifest['width'], manifest['height']) == (width, height),
         'The bundle is not at the configuration\'s native resolution')
    source = manifest['source']
    need(isinstance(source, dict) and set(source) == set(SYNTHETIC_SOURCE_KEYS), 'The bundle does not name the DA3 run it was rendered from')
    if any(source[k] != closure_facts[k] for k in SYNTHETIC_SOURCE_KEYS):
        raise Refusal('synthetic-bundle-unbound', 'The bundle was rendered from another DA3 run than the one this request trains from')
    files = manifest['files']
    need(isinstance(files, dict) and 1 <= len(files) <= SYNTHETIC_MAX_FILES, 'The bundle\'s file table is empty or exceeds its bound')
    for name, row in files.items():
        need(SYNTHETIC_FILE_PATH.fullmatch(name) is not None and not {'.', '..', 'evaluation', 'recon-datasets'} & set(name.split('/'))
             and isinstance(row, dict) and set(row) == {'sha256', 'bytes'} and isinstance(row['sha256'], str) and SHA.fullmatch(row['sha256']) is not None
             and type(row['bytes']) is int and row['bytes'] > 0, 'A bundle file is not a relative path with its SHA-256 and size')
    frames = manifest['frames']
    need(isinstance(frames, list) and 1 <= len(frames) <= block['maxFrames'], 'The bundle\'s frame count is outside 1..maxFrames')
    rows, places = [], set()
    for f in frames:
        need(isinstance(f, dict) and SYNTHETIC_FRAME_KEYS <= set(f) <= SYNTHETIC_FRAME_KEYS | SYNTHETIC_FRAME_OPTIONAL, 'A synthetic frame has missing or unknown keys')
        match = SYNTHETIC_FRAME_PATH.fullmatch(f['path']) if isinstance(f['path'], str) else None
        need(match is not None and f['path'] not in places, 'A synthetic frame is not one SYNTH_segNN_FFFF.png under frames/')
        places.add(f['path'])
        segment, index = int(match.group(1)), int(match.group(2))
        mask = f.get('mask')
        if mask is not None:
            need(isinstance(mask, dict) and set(mask) == {'path', 'sha256', 'bytes'} and mask['path'] == SYNTHETIC_MASK_PATH % (match.group(1), match.group(2))
                 and isinstance(mask['sha256'], str) and SHA.fullmatch(mask['sha256']) is not None and type(mask['bytes']) is int
                 and files.get(mask['path']) == {'sha256': mask['sha256'], 'bytes': mask['bytes']},
                 'A mask is not its frame\'s MASK_segNN_FFFF.png, listed in the bundle\'s file table')
        need(0 < index < SYNTHETIC_SEGMENT_FRAMES - 1, 'A pinned endpoint frame reproduces a photograph and is never a synthetic view')
        need(segment + 1 < len(train) and f['fromKey'] == train[segment] and f['toKey'] == train[segment + 1],
             'A synthetic frame does not lie between two consecutive DA3 training views of this run')
        camera = f['camera']
        need(isinstance(camera, dict) and set(camera) == {'model', 'width', 'height', 'params'} and camera['model'] == 'PINHOLE'
             and type(camera['width']) is int and type(camera['height']) is int and (camera['width'], camera['height']) == (width, height)
             and _finite(camera['params'], 4), 'A synthetic camera is not a finite PINHOLE camera at native resolution')
        fx, fy, cx, cy = camera['params']
        need(fx > 0 and fy > 0 and 0 < cx + 0.5 < width and 0 < cy + 0.5 < height, 'A synthetic camera\'s intrinsics are outside the image')
        need(_proper_rotation(f['worldToCameraR']) and _finite(f['worldToCameraT'], 3), 'A synthetic camera\'s pose is not a finite proper rotation and translation')
        need(f['cameraProvenance'] == 'designed', 'A synthetic camera must be designed, never estimated')
        need(isinstance(f['poseGate'], dict) and f['poseGate'].get('passed') is True, 'A synthetic frame that did not pass the pose gate is refused')
        need(isinstance(f['sha256'], str) and SHA.fullmatch(f['sha256']) is not None and type(f['bytes']) is int
             and files.get(f['path']) == {'sha256': f['sha256'], 'bytes': f['bytes']}, 'A synthetic frame differs from the bundle\'s file table')
        rows.append(({'id': f['path'], 'displaySha256': f['sha256'], 'width': width, 'height': height, 'segment': segment, 'index': index,
                      'fromKey': f['fromKey'], 'toKey': f['toKey'], 'mask': dict(mask) if mask is not None else None},
                     {'frameId': f['path'], 'params': [fx, fy, cx + 0.5, cy + 0.5], 'worldToCameraR': f['worldToCameraR'], 'worldToCameraT': f['worldToCameraT']}))
    shas = [f['sha256'] for f in frames]
    need(len(set(shas)) == len(shas), 'A synthetic frame appears twice')
    listed = {row['sha256'] for row in files.values()}
    if listed & set(train):
        raise Refusal('synthetic-leakage', 'A bundle file is a training photograph; a photograph is never a synthetic view')
    if listed & {closure_facts[k] for k in (*SYNTHETIC_SOURCE_KEYS, 'localizationSha256')}:
        raise Refusal('synthetic-leakage', 'A bundle file is an input of the DA3 run or of its localization')
    return {'manifestSha256': manifest_sha, 'generator': {'id': generator['id'], 'kind': generator['kind'], 'labels': dict(generator['labels'])},
            'weight': real(block['weight']), 'densify': block['densify'], 'count': len(rows),
            'masked': sum(1 for frame, _ in rows if frame['mask'] is not None), 'frames': rows}


# --- the trainer's synthetic-view decisions (pure; the GPU child calls exactly these) ---------------

def synthetic_draw_seed(config):
    """Entropy of the second seeded generator that draws synthetic views (NumPy SeedSequence input): distinct from the
    real-view generator, which stays seeded with config['seed'] alone."""
    require(synthetic_block(config) is not None, 'This configuration trains on photographs only', 'synthetic-refused')
    return [config['seed'], 1]


def step_view_kind(config, step):
    """Which kind of view optimizer step `step` (1-based, as the trainer counts) trains on. Without syntheticViews every
    step is a photograph. With it, real and synthetic views alternate at realStepShare 0.5: 0-based even steps (1-based
    odd) draw a photograph, 0-based odd steps a synthetic view, so every bundle gets the same allocation."""
    block = synthetic_block(config)
    if block is None:
        return 'real'
    require(block['realStepShare'] == SYNTHETIC_REAL_STEP_SHARE, 'Only alternating real and synthetic steps are implemented')
    return 'real' if (step - 1) % 2 == 0 else 'synthetic'


def next_view(config, step, real_count, synthetic_count, draw_real, draw_synthetic):
    """(kind, index) of the view step `step` trains on. draw_real(n) / draw_synthetic(n) draw an index below n from the
    real-view and synthetic-view generators. Without syntheticViews this is exactly the existing draw: draw_real(real
    count) on every step, and the synthetic generator is never touched."""
    if synthetic_block(config) is None:
        require(synthetic_count == 0, 'This configuration trains on photographs only', 'synthetic-refused')
    else:
        require(synthetic_count >= 1, 'This research configuration runs only with its bound synthetic bundle', 'synthetic-bundle-required')
    if step_view_kind(config, step) == 'real':
        return 'real', draw_real(real_count)
    return 'synthetic', draw_synthetic(synthetic_count)


def masked_target(pred, target, mask, detach):
    """The photometric target for a masked synthetic view: mask·target + (1 − mask)·detach(pred), mask in [0, 1]
    (255 = valid). Where the mask is 0 the target is the render itself, detached, so the L1 term has no gradient there,
    and the SSIM term none wherever its whole 11×11 window is masked out. Element-wise only (torch or NumPy)."""
    return mask * target + (1 - mask) * detach(pred)


def view_loss_weight(config, synthetic):
    """Photometric-loss weight of one training view: 1 for a photograph, the configuration's weight for a synthetic view."""
    if not synthetic:
        return 1.0
    block = synthetic_block(config)
    require(block is not None, 'This configuration trains on photographs only', 'synthetic-refused')
    return real(block['weight'])


def densify_accumulates(config, synthetic):
    """Whether one training view contributes to the densification statistics (the gradient accumulators that decide
    grow, split and prune). Photographs always do; under densify 'real-only' a synthetic view contributes nothing."""
    if not synthetic:
        return True
    block = synthetic_block(config)
    require(block is not None, 'This configuration trains on photographs only', 'synthetic-refused')
    require(block['densify'] == 'real-only', 'Unknown synthetic densification rule')
    return False


def extra_draw_seed(config, seed):
    """Entropy of the second generator (the synthetic views, or a paired schedule's extra views): [seed, 1] for the run's
    seed. For every fixed-seed synthetic configuration this is exactly synthetic_draw_seed(config)."""
    require(synthetic_block(config) is not None or step_schedule(config) is not None, 'This configuration draws no extra views', 'synthetic-refused')
    return [seed, 1]


def step_plan(config, step, real_count, synthetic_count, draw_real, draw_extra):
    """The one per-step decision the trainer acts on (step 1-based, as it counts):

      view       'real' (a training photograph) or 'synthetic' (a view of the bound bundle), and its index;
      extra      whether the step is an extra step (its loss is multiplied by weight);
      clock      the schedule clock the means learning rate, the SH degree and the densification strategy read;
      strategy   whether the densification strategy runs on this step at all;
      accumulate whether the view adds to the densification statistics.

    Without stepSchedule this is exactly the existing behaviour: next_view decides the view, the clock is the step, the
    strategy runs on every step and a synthetic view (weight view_loss_weight) does not accumulate. Under a paired schedule
    see STEP_SCHEDULE_KEYS: primary steps draw photographs from the real-view generator in the order a photograph-only run
    of the same seed draws them, and run the strategy at clock 1..primarySteps exactly once each."""
    schedule = step_schedule(config)
    if schedule is None:
        kind, index = next_view(config, step, real_count, synthetic_count, draw_real, draw_extra)
        synthetic = kind == 'synthetic'
        return {'view': kind, 'index': index, 'extra': synthetic, 'weight': view_loss_weight(config, synthetic), 'clock': step,
                'strategy': True, 'accumulate': densify_accumulates(config, synthetic)}
    require(type(step) is int and 1 <= step <= config['steps'], 'The step is outside the configuration')
    if schedule['extraView'] == 'synthetic-bundle':
        require(synthetic_count >= 1, 'This research configuration runs only with its bound synthetic bundle', 'synthetic-bundle-required')
    else:
        require(synthetic_count == 0, 'This configuration trains on photographs only; its extra steps are photographs too', 'synthetic-refused')
    clock = schedule_clock(config, step)
    if (step - 1) % 2 == 0:
        return {'view': 'real', 'index': draw_real(real_count), 'extra': False, 'weight': 1.0, 'clock': clock, 'strategy': True, 'accumulate': True}
    synthetic = schedule['extraView'] == 'synthetic-bundle'
    return {'view': 'synthetic' if synthetic else 'real', 'index': draw_extra(synthetic_count if synthetic else real_count), 'extra': True,
            'weight': real(schedule['extraWeight']), 'clock': clock, 'strategy': False, 'accumulate': False}


# --- run guards (pure; the GPU child calls exactly these) ---------------------------------------

def step_guard(config, *, elapsed, loss_finite, gaussians):
    """Typed termination for one completed optimizer step, or None to continue."""
    if not loss_finite:
        return 'non-finite'
    if gaussians > config['densify']['hardMaxGaussians']:
        return 'gaussian-count-bound'
    if elapsed > config['softTimeCapSeconds']:
        return 'time-cap'
    return None


def freeze_due(config, gaussians):
    return gaussians >= config['densify']['freezeAtGaussians']


def progress_due(config, step):
    return step == 1 or step % config['progressEvery'] == 0 or step == config['steps']


def means_lr(config, scene_scale, step):
    lr = config['learningRates']
    init = real(lr['means']) * scene_scale
    t = min(step / max(schedule_horizon(config), 1), 1.0)
    return init * real(lr['meansFinalRatio']) ** t


def ply_bytes(gaussians, header_bytes):
    return header_bytes + gaussians * PLY_BYTES_PER_GAUSSIAN
