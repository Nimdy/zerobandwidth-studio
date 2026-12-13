"""Opt-in retained research scene. No training, paths or execution authority from callers.

This separate contract does not relax the historical SH0 state readers. The
canonical service still owns its normal cgroup, candidate sandbox and one GPU
scope. A deployment must supply a fresh, source/host-bound admission explicitly.
"""
import hashlib
import io
import json
import math
import os
import pathlib
import re
import stat
import zipfile

from protocol import Refusal, canonical, GPU_PROFILE

ACTION = 'research-scene-render'
VERSION = 'research-scene-render/v1'
WORKLOAD_SCHEMA = 'forensic-research-scene-workload/v1'
SCENE_ID = 'lego-30k'
ENABLE_VALUE = 'lego-30k/v1'
ARCHIVE = pathlib.Path('/home/user/.local/share/zerobandwidth/forensics-f5-reference-reconstruction-20261004')
CHECKPOINT_SHA = 'ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30'
CHECKPOINT_BYTES = 67567109
CONFIG_SHA = '0c006f10b0b849d74120fa991b312b8dba8500a9265d05cac612aafb1b76c0f6'
RENDERER_SHA = '08d4196cd860586d9505c4a603051f7f90e1e3cc02f3752c8ed51bcb66926801'
CAMERA_SHAS = {
    'train': '82d46cfbd405d7da8562b6fa75b6fb0631a3f941adf66f0c023acb8bf9ea273a',
    'validation': '7100ba06021772ff6a0637246666ebe4dc15175a3d092de628486489d459dde1',
    'test': 'b03adb05593756fdeaacc6c82fc2596270e91fe296e79c9a588df098e4758a64',
}
SOURCE_NAMES = ('protocol.py', 'research_scene.py', 'research_gpu_child.py',
                'reference_reconstruction/cameras.py', 'reference_reconstruction/config.py',
                'reference_reconstruction/datasets.py', 'reference_reconstruction/gaussian_model.py')
GAUSSIANS = 286285
SH_DEGREE = 3
SHAPES = {'means': (GAUSSIANS, 3), 'scales': (GAUSSIANS, 3),
          'quats': (GAUSSIANS, 4), 'opacities': (GAUSSIANS,),
          'sh0': (GAUSSIANS, 1, 3), 'shN': (GAUSSIANS, 15, 3)}
OUTPUTS = ('research-view.png', 'research-view.json')
LIMITATIONS = [
    'Synthetic-source research reconstruction; EXPERIMENTAL / UNQUALIFIED. AC5 and AC6 remain open.',
    'Conditional appearance under supplied synthetic cameras does not verify physical surfaces, dimensions, authenticity or defect detection.',
    'This is a NEW SYNTHESIZED VIEW, not a historical prediction or source observation.',
    'Uncertainty is UNKNOWN. Model expected depth is alpha-composited, not measured physical first-hit depth.',
    'Existing historical depth/residual/alpha PNGs are display normalizations, not calibrated measurements.',
    'No training, model fitting or checkpoint mutation is permitted by this admission.',
]


def require(ok, message):
    if not ok:
        raise Refusal('research-scene-refused', message)


def enabled():
    return os.environ.get('FORENSICS_RESEARCH_SCENES') == ENABLE_VALUE


def closed(value, keys, what):
    require(type(value) is dict and set(value) == set(keys), what + ' has missing or unknown fields')


def numbers(values, size, what):
    require(type(values) is list and len(values) == size and
            all(type(x) in (int, float) and math.isfinite(x) and abs(x) <= 1e6 for x in values),
            what + ' is not a bounded finite numeric array')
    return values


def parameters(value):
    closed(value, ('version', 'sceneId', 'checkpointSha256', 'configSha256',
                   'sourceCameraId', 'cameraMetadataSha256', 'camera'), 'Research request')
    require(value['version'] == VERSION and value['sceneId'] == SCENE_ID and
            value['checkpointSha256'] == CHECKPOINT_SHA and value['configSha256'] == CONFIG_SHA,
            'Only the exact retained LEGO checkpoint and configuration are registered')
    match = re.fullmatch(r'(train|validation|test):r_(0|[1-9][0-9]{0,2})', value['sourceCameraId']) if isinstance(value['sourceCameraId'], str) else None
    require(match is not None, 'Unknown source camera')
    split, ordinal = match.group(1), int(match.group(2))
    require(ordinal < (200 if split == 'test' else 100) and value['cameraMetadataSha256'] == CAMERA_SHAS[split],
            'Source camera split or metadata identity differs')
    cam = value['camera']
    closed(cam, ('width', 'height', 'K', 'w2c'), 'Research camera')
    require(all(type(cam[k]) is int and 64 <= cam[k] <= 800 for k in ('width', 'height')),
            'Research render dimensions must be 64..800 pixels per axis')
    K = numbers(cam['K'], 9, 'K'); M = numbers(cam['w2c'], 16, 'w2c')
    require(K[1] == K[3] == K[6] == K[7] == 0 and K[8] == 1 and
            1 <= K[0] <= 1e5 and 1 <= K[4] <= 1e5 and K[2] == cam['width'] / 2 and K[5] == cam['height'] / 2,
            'Only centered pinhole source calibration is registered')
    require(M[12:] == [0, 0, 0, 1], 'Camera must be a rigid affine transform')
    R = [M[0:3], M[4:7], M[8:11]]
    require(all(abs(sum(R[i][k] * R[j][k] for k in range(3)) - (1 if i == j else 0)) <= 1e-5
                for i in range(3) for j in range(3)), 'Camera rotation is not orthonormal')
    det = sum(R[0][i] * (R[1][(i + 1) % 3] * R[2][(i + 2) % 3] -
                         R[1][(i + 2) % 3] * R[2][(i + 1) % 3]) for i in range(3))
    require(abs(det - 1) <= 1e-5, 'Camera rotation must preserve handedness')
    t = [M[3], M[7], M[11]]
    center = [-sum(R[j][i] * t[j] for j in range(3)) for i in range(3)]
    require(.5 <= math.sqrt(sum(x * x for x in center)) <= 20, 'Camera center is outside declared synthetic navigation limits')
    return value


def file_record(path, maximum, expected_sha=None, expected_size=None):
    path = pathlib.Path(path)
    require(path.is_absolute() and '..' not in path.parts, 'Unsafe research file path')
    # Refuse aliases in the complete ancestry, not only the final leaf.
    for ancestor in (path, *path.parents):
        require(not ancestor.is_symlink(), 'Research file ancestry contains a symlink')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= maximum,
                'Research file is not a bounded single-link regular leaf')
        digest = hashlib.sha256(); size = 0
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block: break
            size += len(block); require(size <= maximum, 'Research file grew beyond its bound'); digest.update(block)
        identity = lambda x: (x.st_dev, x.st_ino, x.st_size, x.st_mtime_ns, x.st_ctime_ns)
        require(identity(before) == identity(os.fstat(fd)) == identity(os.stat(path, follow_symlinks=False)) and size == before.st_size,
                'Research file changed during verification')
        require(expected_sha is None or digest.hexdigest() == expected_sha, 'Research file digest differs')
        require(expected_size is None or size == expected_size, 'Research file byte length differs')
        return {'path': str(path), 'sha256': digest.hexdigest(), 'byteLength': size}
    finally:
        os.close(fd)


def source_records():
    root = pathlib.Path(__file__).absolute().parent
    return {name: file_record(root / name, 1024 * 1024,
            RENDERER_SHA if name == 'reference_reconstruction/gaussian_model.py' else None) for name in SOURCE_NAMES}


def archive_records(params):
    parameters(params)
    split = params['sourceCameraId'].split(':')[0]
    return {
        'checkpoint': file_record(ARCHIVE / 'runs/lego-30k/ckpt-030000.pt', 80 * 1024 ** 2, CHECKPOINT_SHA, CHECKPOINT_BYTES),
        'configuration': file_record(ARCHIVE / 'runs/lego-30k/config.json', 65536, CONFIG_SHA),
        'cameras': file_record(ARCHIVE / ('public/nerf_synthetic/lego/transforms_' + ('val' if split == 'validation' else split) + '.json'), 1024 * 1024, CAMERA_SHAS[split]),
    }


def read_json_record(record, maximum):
    require(file_record(record['path'], maximum) == record, 'Research JSON identity changed')
    value = json.loads(pathlib.Path(record['path']).read_bytes(), parse_constant=lambda _: require(False, 'Non-finite research JSON'))
    require(file_record(record['path'], maximum) == record, 'Research JSON changed during parsing')
    return value


def archive_configuration(record):
    require(record['sha256'] == CONFIG_SHA, 'Research configuration grant differs')
    wrapper = read_json_record(record, 65536)
    require(type(wrapper) is dict and type(wrapper.get('config')) is dict,
            'Retained research configuration wrapper is missing')
    return wrapper['config']


def verify_source_camera(params, record):
    parameters(params)
    split, name = params['sourceCameraId'].split(':')
    require(record['sha256'] == CAMERA_SHAS[split], 'Wrong camera metadata grant')
    metadata = read_json_record(record, 1024 * 1024)
    frames = metadata.get('frames')
    require(type(frames) is list and len(frames) == (200 if split == 'test' else 100), 'Source split count differs')
    directory = 'val' if split == 'validation' else split
    matches = [f for f in frames if f.get('file_path') in ('./' + directory + '/' + name, directory + '/' + name)]
    require(len(matches) == 1, 'Source camera identity is missing or ambiguous')
    angle = metadata.get('camera_angle_x')
    require(type(angle) in (int, float) and 0 < angle < math.pi, 'Source calibration is unavailable')
    focal = 800 / (2 * math.tan(angle / 2))
    expected = [focal * params['camera']['width'] / 800, 0, params['camera']['width'] / 2,
                0, focal * params['camera']['height'] / 800, params['camera']['height'] / 2, 0, 0, 1]
    require(all(abs(a - b) <= 1e-7 * max(1, abs(b)) for a, b in zip(params['camera']['K'], expected)),
            'Requested calibration does not equal the selected source camera scaled to output resolution')
    return matches[0]


def validate_checkpoint(value, torch, config):
    require(type(value) is dict and set(value) == {'step', 'splats', 'config'} and
            type(value['step']) is int and value['step'] == 30000 and type(value['config']) is dict and
            canonical(value['config']) == canonical(config), 'Unexpected checkpoint structure, step or configuration')
    splats = value['splats']
    require(type(splats) is dict and set(splats) == set(SHAPES), 'Unexpected Gaussian tensor families')
    for key, shape in SHAPES.items():
        tensor = splats[key]
        require(type(tensor) is torch.Tensor and tensor.device.type == 'cpu' and tensor.dtype == torch.float32 and
                tuple(tensor.shape) == shape and tensor.layout == torch.strided and tensor.is_contiguous(),
                'Unexpected tensor dtype, device, layout or shape: ' + key)
        require(bool(torch.isfinite(tensor).all()), 'Non-finite Gaussian tensor: ' + key)
    require(bool((splats['quats'].square().sum(dim=1) > 1e-12).all()), 'Degenerate Gaussian quaternion')
    require(config.get('sh_degree') == 3 and config.get('max_steps') == 30000, 'Research configuration identity is incompatible')
    return splats


def checkpoint_bytes(record):
    require(record['sha256'] == CHECKPOINT_SHA and record['byteLength'] == CHECKPOINT_BYTES and
            file_record(record['path'], 80 * 1024 ** 2, CHECKPOINT_SHA, CHECKPOINT_BYTES) == record,
            'Checkpoint must be the exact retained research checkpoint')
    fd = os.open(record['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        parts = []; size = 0
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block: break
            size += len(block); require(size <= CHECKPOINT_BYTES, 'Checkpoint grew beyond its exact bound'); parts.append(block)
        raw = b''.join(parts)
    finally:
        os.close(fd)
    require(size == CHECKPOINT_BYTES and hashlib.sha256(raw).hexdigest() == CHECKPOINT_SHA,
            'Checkpoint bytes changed before deserialization')
    return raw


def verify_checkpoint_zip(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        members = archive.infolist()
        require(1 <= len(members) <= 64 and sum(x.file_size for x in members) <= 80 * 1024 ** 2 and
                len({x.filename for x in members}) == len(members) and
                all(not x.flag_bits & 1 and not x.filename.startswith('/') and '..' not in pathlib.PurePosixPath(x.filename).parts
                    and chr(92) not in x.filename for x in members), 'Checkpoint ZIP structure exceeds fixed bounds')
    return True


def verify_checkpoint_archive(record):
    verify_checkpoint_zip(checkpoint_bytes(record))
    return record


def load_checkpoint(record, config, torch):
    raw = checkpoint_bytes(record); verify_checkpoint_zip(raw)
    # No safe_globals extension, unsafe pickle fallback or CUDA deserialization.
    value = torch.load(io.BytesIO(raw), map_location='cpu', weights_only=True, mmap=False)
    splats = validate_checkpoint(value, torch, config)
    require(file_record(record['path'], 80 * 1024 ** 2, CHECKPOINT_SHA, CHECKPOINT_BYTES) == record, 'Checkpoint changed during loading')
    return splats


def admission_valid(gpu, implementation, host, *, opt_in=None):
    """Fresh deployment declaration, separate from historical scene qualification."""
    if not (enabled() if opt_in is None else opt_in): return False
    try:
        q = gpu.research_admission
        closed(q, ('schema', 'action', 'sceneId', 'implementationSha256', 'environmentSha256',
                   'profile', 'host', 'sources', 'checkpointSha256', 'configSha256', 'scientificQualification'), 'Research admission')
        require(q['schema'] == 'forensic-research-scene-admission/v1' and q['action'] == ACTION and q['sceneId'] == SCENE_ID and
                q['implementationSha256'] == implementation and q['environmentSha256'] == gpu.environment and
                q['profile'] == GPU_PROFILE and q['host'] == host and q['sources'] == source_records() and
                q['checkpointSha256'] == CHECKPOINT_SHA and q['configSha256'] == CONFIG_SHA and q['scientificQualification'] is False,
                'Research admission no longer matches its exact implementation, host or model')
        require(gpu.reason is None and (gpu.tool or {}).get('probePurpose') == 'gsplat-bootstrap/v1' and
                bool((gpu.tool or {}).get('candidateRuntime')), 'Research replay requires the existing candidate GSplat mechanism')
        gpu.unchanged()
        return True
    except (OSError, ValueError, KeyError, TypeError, AttributeError, Refusal):
        return False


def verify_admission_archive():
    """Bounded hashing/ZIP metadata only; controller never imports Torch."""
    checkpoint = file_record(ARCHIVE / 'runs/lego-30k/ckpt-030000.pt', 80 * 1024 ** 2, CHECKPOINT_SHA, CHECKPOINT_BYTES)
    verify_checkpoint_archive(checkpoint)
    archive_configuration(file_record(ARCHIVE / 'runs/lego-30k/config.json', 65536, CONFIG_SHA))
    for split, sha in CAMERA_SHAS.items():
        path = ARCHIVE / ('public/nerf_synthetic/lego/transforms_' + ('val' if split == 'validation' else split) + '.json')
        metadata = read_json_record(file_record(path, 1024 * 1024, sha), 1024 * 1024)
        require(type(metadata.get('frames')) is list and len(metadata['frames']) == (200 if split == 'test' else 100),
                'Registered research split is incomplete')


def admission_document(gpu, implementation, host):
    """Prepare a reviewable declaration; never enables, persists or deploys it."""
    require(type(implementation) is str and re.fullmatch('[0-9a-f]{64}', implementation) is not None,
            'Missing exact deployed implementation digest')
    require(gpu.reason is None and type(gpu.environment) is str and
            (gpu.tool or {}).get('probePurpose') == 'gsplat-bootstrap/v1' and
            bool((gpu.tool or {}).get('candidateRuntime')), 'Candidate GSplat capsule is not available')
    gpu.unchanged(); verify_admission_archive()
    return {'schema': 'forensic-research-scene-admission/v1', 'action': ACTION, 'sceneId': SCENE_ID,
            'implementationSha256': implementation, 'environmentSha256': gpu.environment,
            'profile': dict(GPU_PROFILE), 'host': host, 'sources': source_records(),
            'checkpointSha256': CHECKPOINT_SHA, 'configSha256': CONFIG_SHA, 'scientificQualification': False}


def analyze(runner):
    params = parameters(runner.request['parameters'])
    require(runner.request['inputs'] == [], 'Research inputs are fixed archive bindings, never caller paths')
    records = archive_records(params); verify_source_camera(params, records['cameras'])
    request = runner.json_report('research-request.json', {'action': ACTION, 'parameters': params,
                                'gpuBudgetBytes': GPU_PROFILE['deviceMemoryBudgetBytes']})
    paths = sorted(records.values(), key=lambda r: r['sha256'])
    args = [str(request), str(runner.directory)]
    for rec in paths: args.extend((rec['sha256'], rec['path']))
    runner.run('spatial_gpu', args, request, outputs=OUTPUTS, max_file_bytes=32 * 1024 ** 2,
               additional_inputs=[r['path'] for r in paths])
    for rec in records.values():
        require(file_record(rec['path'], 80 * 1024 ** 2) == rec, 'Historical input changed during replay')
    report = read_json_record(file_record(runner.directory / 'research-view.json', 1024 * 1024), 1024 * 1024)
    require(report['schema'] == 'forensic-research-view/v1' and report['checkpoint']['sha256'] == CHECKPOINT_SHA and
            report['role'] == 'SYNTHESIZED_VIEW' and report['qualification'] == 'UNQUALIFIED', 'Research report identity differs')
    rgb = file_record(runner.directory / 'research-view.png', 32 * 1024 ** 2)
    require(report['rgb'] == {**{k: v for k, v in rgb.items() if k != 'path'}, 'basename': 'research-view.png'}, 'Rendered image identity differs')
    runner.output_roles.update({'research-view.png': 'research-synthesized-view', 'research-view.json': 'research-view-report'})
    return [], list(LIMITATIONS)


def build_workload(runner, spec, tool, argv, input_path, additional_inputs, write, telemetry):
    require(runner.request['analyzer']['id'] == ACTION and runner.request['inputs'] == [], 'Wrong research action/input boundary')
    params = parameters(runner.request['parameters']); records = archive_records(params)
    verify_source_camera(params, records['cameras'])
    sources = source_records()
    script = sources['research_gpu_child.py']
    require(tool['script'] == script and argv[:6] == [tool['executable']['path'], '-I', '-B', script['path'], str(input_path), str(runner.directory)], 'Research child invocation differs')
    expected = sorted(records.values(), key=lambda r: r['sha256'])
    require(argv[6:] == [x for rec in expected for x in (rec['sha256'], rec['path'])] and
            set(map(str, additional_inputs)) == {r['path'] for r in expected}, 'Research computational input closure differs')
    request = file_record(input_path, 65536)
    require(read_json_record(request, 65536) == {'action': ACTION, 'parameters': params, 'gpuBudgetBytes': GPU_PROFILE['deviceMemoryBudgetBytes']}, 'Research child request changed')
    require([p.name for p in write] == list(OUTPUTS) and all(p.parent == runner.directory for p in [*write, telemetry]), 'Research output closure differs')
    for p in [*write, telemetry]: require(file_record(p, 0)['byteLength'] == 0, 'Research output was not precreated empty')
    require(str(telemetry) not in spec['readFiles'], 'Research telemetry must remain write-only')
    spec['readFiles'] = sorted(set(spec['readFiles']) | {r['path'] for r in sources.values()} | set(map(str, write)))
    spec['writeFiles'] = [*map(str, write), str(telemetry)]
    return {'schema': WORKLOAD_SCHEMA, 'action': ACTION, 'script': script, 'request': request,
            'inputs': expected, 'outputs': [{'path': str(p), 'basename': p.name} for p in write],
            'telemetry': {'path': str(telemetry), 'basename': telemetry.name}, 'research': {'sources': sources, 'archive': records}}
