"""Closed policy for the governed learned-geometry job (learned-geometry-da3-base/v1, #18). Standard library only.

The service (system Python), the protocol and the DA3 GPU child all load this one file, so the frozen configuration
registry, the GPU profile, the resource tuple, the input closure and the owner-approved caps have exactly one
definition. A request names a registered configuration by id and SHA-256 and nothing else: no path, script,
hyperparameter, resource, pose, depth or calibration. The inputs are photographs only.

Owner-approved caps (2026-12-11): at most 12 GiB of device memory, at most 10 minutes per subset, exactly one forward
pass per subset and no retries. Confidence is model output, not physical accuracy.
"""
import hashlib
import json
import pathlib
import re

from protocol import Refusal, canonical

HERE = pathlib.Path(__file__).absolute().parent
ACTION = 'learned-geometry'
RECIPE = 'learned-geometry-da3-base/v1'
WORKLOAD_SCHEMA = 'forensic-learned-geometry-workload/v1'
REPORT_SCHEMA = 'forensic-learned-geometry-report/v1'
REGISTRY_SCHEMA = 'forensic-learned-geometry-registry/v1'
CONFIG_SCHEMA = 'forensic-learned-geometry-config/v1'
REGISTRY_PATH = HERE / 'learned-geometry-configs.json'
LOCK_PATH = HERE / 'providers' / 'da3_base' / 'da3-base-lock.json'
SHA = re.compile(r'^[0-9a-f]{64}$')

ROLE_IMAGE = 'learned-geometry-image'
MIN_INPUTS, MAX_INPUTS = 2, 16

# Its own profile: the existing spatial-cuda/v1 profile (8 GiB) is never widened for this lane.
GPU_PROFILE = {'schema': 'forensic-gpu-profile/v1', 'id': 'da3-base-cuda/v1', 'addressSpaceBytes': 1099511627776,
               'maxTasks': 64, 'deviceMemoryBudgetBytes': 12884901888}
# Its own tuple: one subset in at most 600 s (the owner's 10-minute cap is the hard timeout).
GPU_RESOURCES = {'ramBytes': 17179869184, 'scratchBytes': 536870912, 'threads': 2, 'timeoutSeconds': 600,
                 'gpu': True, 'gpuProfile': dict(GPU_PROFILE)}
CAPS = {'deviceMemoryBytes': 12884901888, 'wallSeconds': 600, 'forwardPasses': 1, 'retries': 0}

REPORT = 'learned-geometry-report.json'
ARRAYS = 'learned-geometry-arrays.npz'
# The provider's own two documents keep their names and bytes; the arrays archive holds the provider's .npy files,
# byte for byte, under the relative names artifacts.json gives them. The report is written last.
OUTPUTS = (REPORT, 'reconstruction.json', 'artifacts.json', ARRAYS)
ARRAYS_LIMIT = 192 * 1024 ** 2
REPORT_LIMIT = 4 * 1024 ** 2
INPUT_LIMIT = 64 * 1024 ** 2

LABELS = {
    'confidence': 'model output, not physical accuracy',
    'method': 'learned estimate (DA3-BASE), not a measurement and not a solved geometry',
    'scale': 'relative (one arbitrary unit per run); no metric claim',
    'inputs': 'images only: no poses, depth or calibration reach the network',
    'model': 'RESEARCH_RECONSTRUCTION',
    'qualification': 'UNQUALIFIED',
}
TERMINATIONS = ('completed', 'device-memory-cap', 'provider-refused', 'forward-pass-cap', 'import-audit-refused')


def require(ok, message, code='learned-geometry-refused'):
    if not ok:
        raise Refusal(code, message)


def sha_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def entry_sha(entry):
    """The frozen identity of a configuration: SHA-256 of its canonical JSON."""
    return sha_bytes(canonical(entry).encode())


def _json(path, maximum):
    raw = pathlib.Path(path).read_bytes()
    require(len(raw) <= maximum, 'Learned-geometry record exceeds its bound')
    return json.loads(raw, parse_constant=lambda _: require(False, 'Non-finite learned-geometry value'))


def provider_identity(lock):
    """The DA3-BASE identity the lock pins: source commit, weights revision and both weight files."""
    files = lock['weights']['files']
    return {'sourceCommit': lock['source']['commit'], 'sourceArchiveSha256': lock['source']['archiveSha256'],
            'weightsRevision': lock['weights']['revision'],
            'modelSha256': files['model.safetensors']['sha256'], 'modelBytes': files['model.safetensors']['bytes'],
            'configSha256': files['config.json']['sha256'], 'configBytes': files['config.json']['bytes']}


def registry(path=None, lock_path=None):
    value = _json(path or REGISTRY_PATH, 262144)
    lock = _json(lock_path or LOCK_PATH, 262144)
    require(lock.get('schema') == 'da3-base-env-lock/v1', 'Unknown DA3-BASE lock')
    identity = provider_identity(lock)
    require(isinstance(value, dict) and value.get('schema') == REGISTRY_SCHEMA and set(value) == {'schema', 'configs'},
            'Unknown learned-geometry registry')
    keys = {'id', 'schema', 'recipeId', 'condition', 'views', 'source', 'processRes', 'refViewStrategy', 'provider', 'caps', 'approval'}
    for key, entry in value['configs'].items():
        require(isinstance(entry, dict) and set(entry) == keys and entry['id'] == key and entry['schema'] == CONFIG_SCHEMA
                and entry['recipeId'] == RECIPE, 'Malformed learned-geometry configuration')
        canonical(entry)
        require(entry['condition'] == 'images-only', 'Learned geometry runs the images-only condition only')
        views, source = entry['views'], entry['source']
        require(set(views) == {'min', 'max'} and type(views['min']) is int and type(views['max']) is int
                and MIN_INPUTS <= views['min'] <= views['max'] <= MAX_INPUTS, 'View bounds exceed the learned-geometry closure')
        require(set(source) == {'maxWidth', 'maxHeight'} and all(type(source[k]) is int and 14 <= source[k] <= 4096 for k in source),
                'Source photograph bounds are malformed')
        require(entry['processRes'] == 504 and entry['refViewStrategy'] == 'first', 'Only the provider\'s documented processing is registered')
        require(entry['provider'] == identity, 'Configuration provider identity differs from the DA3-BASE lock')
        require(entry['caps'] == CAPS, 'Configuration caps differ from the owner-approved caps')
        require(isinstance(entry['approval'], str) and 0 < len(entry['approval']) <= 1000, 'Configuration names no approval')
    return value


def parameters(value, *, path=None, lock_path=None):
    keys = {'recipeId', 'configId', 'configSha256'}
    if not isinstance(value, dict) or set(value) != keys or not all(isinstance(value[k], str) for k in keys):
        raise Refusal('invalid-request', 'Learned-geometry parameters have missing or unknown keys')
    require(value['recipeId'] == RECIPE, 'Unknown learned-geometry recipe', 'invalid-request')
    config = registry(path, lock_path)['configs'].get(value['configId'])
    if config is None or entry_sha(config) != value['configSha256']:
        raise Refusal('config-undeclared', 'Learned-geometry configuration is not the frozen registered record')
    return value


def frozen(value, *, path=None, lock_path=None):
    parameters(value, path=path, lock_path=lock_path)
    return registry(path, lock_path)['configs'][value['configId']]


def input_roles(inputs, config=None):
    """Photographs only, each once, every one in the one image role, in the request's order."""
    require(isinstance(inputs, list) and MIN_INPUTS <= len(inputs) <= MAX_INPUTS, 'Input count exceeds the learned-geometry bound', 'invalid-request')
    if config is not None:
        require(config['views']['min'] <= len(inputs) <= config['views']['max'], 'Input count differs from the registered configuration', 'invalid-request')
    require(all(row['role'] == ROLE_IMAGE for row in inputs), 'Learned geometry consumes photographs only', 'invalid-request')
    shas = [row['sha256'] for row in inputs]
    require(len(set(shas)) == len(shas), 'A photograph appears twice', 'invalid-request')
    return inputs


def png_size(head):
    """(width, height) from a PNG signature and IHDR, or a refusal. Standard library, no decoder."""
    require(len(head) >= 24 and head[:8] == b'\x89PNG\r\n\x1a\n' and head[12:16] == b'IHDR', 'Input is not a PNG photograph', 'invalid-request')
    return int.from_bytes(head[16:20], 'big'), int.from_bytes(head[20:24], 'big')


def source_size(sizes, config):
    """One batch needs one source size, inside the registered bounds."""
    require(len(set(sizes)) == 1, 'The photographs differ in size; one batch needs one size', 'invalid-request')
    (width, height), = set(sizes)
    require(1 <= width <= config['source']['maxWidth'] and 1 <= height <= config['source']['maxHeight'],
            'Photograph size exceeds the registered configuration', 'invalid-request')
    return width, height


def child_request(params, config, frames):
    return {'action': ACTION, 'parameters': params, 'gpuBudgetBytes': GPU_PROFILE['deviceMemoryBudgetBytes'],
            'config': config, 'frames': list(frames)}
