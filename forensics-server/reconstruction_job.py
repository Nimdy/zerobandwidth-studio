"""Service side of the governed photographic reconstruction job (gaussian-reconstruction/v1).

It adds no scheduler, controller or GPU owner. The canonical service, its Runner, the existing
candidate GSplat child mechanism (one systemd scope, Landlock, seccomp, device grants, the
host-memory floor, cancellation, the hard timeout and exact settlement) execute it; the Studio's
durable ledger, heavy-work lease and residency guardian admit it. This module only:

- validates the exact sealed input closure (no held-back photograph can be a training input);
- binds the frozen configuration and criteria records into the child request;
- builds the candidate workload for the reconstruction child; and
- verifies the outputs the child wrote before they are adopted.

Execution requires a fresh, service-constructed admission bound to this implementation, its
sources, the capsule environment, the GPU profile and the host (admit-reconstruction).
"""
import hashlib
import json
import os
import pathlib
import re
import stat

from protocol import Refusal, canonical, GPU_PROFILE
import reconstruction_policy as policy

HERE = pathlib.Path(__file__).absolute().parent
ADMISSION_SCHEMA = 'forensic-reconstruction-admission/v1'
SOURCE_NAMES = ('protocol.py', 'reconstruction_policy.py', 'reconstruction_job.py', 'reconstruction_gpu_child.py',
                'reconstruction-configs.json', 'reference_reconstruction/cameras.py', 'reference_reconstruction/config.py',
                'reference_reconstruction/datasets.py', 'reference_reconstruction/gaussian_model.py',
                'reference_reconstruction/loss.py', 'reference_reconstruction/incremental.py')
CHILD = 'reconstruction_gpu_child.py'
PLY_LIMIT = policy.DERIVED_ARTIFACT_LIMIT
REPORT_LIMIT = 4 * 1024 ** 2
OUTPUT_ROLES = {'reconstruction-report.json': 'analysis-report', 'evaluation.json': 'analysis-report',
                'gaussians.ply': 'other', 'heldout-renders.npz': 'other'}
TELEMETRY = 'spatial-observations.jsonl'
PROGRESS_TAIL_BYTES = 65536
LIMITATIONS = [
    'RESEARCH_RECONSTRUCTION, UNQUALIFIED: an appearance reconstruction in the incremental model\'s relative gauge; no metric scale is claimed.',
    'Held-back photographs were registered against the frozen incremental model; that registration is not independently established camera accuracy.',
    'PSNR and SSIM are appearance at estimated poses — not camera accuracy.',
    'Rendered depth is the alpha-composited expected camera-z of the Gaussians, not measured geometry.',
    'Metric-scale, similarity-aligned, appearance and physical-geometry evaluations are separate and are never combined here.',
]
LIMITATIONS_DA3 = [
    'RESEARCH_RECONSTRUCTION, UNQUALIFIED: an appearance reconstruction in the frozen DA3-BASE run\'s own relative unit and frame; no metric scale is claimed.',
    'Training cameras are DA3-BASE\'s own estimates and the initial Gaussians are its own dense geometry; neither is measured.',
    'Held-back photographs were registered against the frozen DA3-BASE geometry; that registration is not independently established camera accuracy.',
    'PSNR and SSIM are appearance at estimated poses — not camera accuracy.',
    'Rendered depth is the alpha-composited expected camera-z of the Gaussians, not measured geometry.',
    'Metric-scale, similarity-aligned, appearance and physical-geometry evaluations are separate and are never combined here.',
]
ARRAYS_LIMIT = 1024 ** 3


def require(ok, message, code='reconstruction-refused'):
    if not ok:
        raise Refusal(code, message)


def file_record(path, maximum):
    path = pathlib.Path(path)
    require(path.is_absolute() and '..' not in path.parts, 'Unsafe reconstruction file path')
    for ancestor in (path, *path.parents):
        require(not ancestor.is_symlink(), 'Reconstruction file ancestry contains a symlink')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= maximum,
                'Reconstruction file is not a bounded single-link regular leaf')
        digest = hashlib.sha256(); size = 0
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block:
                break
            size += len(block); require(size <= maximum, 'Reconstruction file grew beyond its bound'); digest.update(block)
        identity = lambda x: (x.st_dev, x.st_ino, x.st_size, x.st_mtime_ns, x.st_ctime_ns)
        require(identity(before) == identity(os.fstat(fd)) == identity(os.stat(path, follow_symlinks=False)) and size == before.st_size,
                'Reconstruction file changed during verification')
        return {'path': str(path), 'sha256': digest.hexdigest(), 'byteLength': size}
    finally:
        os.close(fd)


def read_json(path, maximum):
    record = file_record(path, maximum)
    value = json.loads(pathlib.Path(path).read_bytes(), parse_constant=lambda _: require(False, 'Non-finite reconstruction JSON'))
    require(file_record(path, maximum) == record, 'Reconstruction JSON changed during parsing')
    return value, record


def source_records(root=HERE):
    return {name: file_record(pathlib.Path(root) / name, 1024 * 1024) for name in SOURCE_NAMES}


# --- admission ------------------------------------------------------------------------------

def admission_document(gpu, implementation, host):
    """The service's own declaration that this exact implementation may use the candidate GSplat runtime."""
    require(type(implementation) is str and re.fullmatch('[0-9a-f]{64}', implementation) is not None,
            'Missing exact deployed implementation digest', 'reconstruction-admission-refused')
    require(gpu.reason is None and type(gpu.environment) is str and (gpu.tool or {}).get('probePurpose') == 'gsplat-bootstrap/v1'
            and bool((gpu.tool or {}).get('candidateRuntime')), 'Candidate GSplat capsule is not available', 'reconstruction-admission-refused')
    gpu.unchanged()
    policy.registry()
    return {'schema': ADMISSION_SCHEMA, 'action': policy.ACTION, 'recipes': list(policy.GAUSSIAN_RECIPES),
            'implementationSha256': implementation, 'environmentSha256': gpu.environment, 'profile': dict(GPU_PROFILE),
            'resources': dict(policy.GPU_RESOURCES, gpuProfile=dict(GPU_PROFILE)), 'host': host,
            'sources': source_records(), 'registrySha256': file_record(policy.REGISTRY_PATH, 262144)['sha256'],
            'scientificQualification': False}


def admission_valid(gpu, implementation, host):
    try:
        q = getattr(gpu, 'reconstruction_admission', None)
        require(isinstance(q, dict) and set(q) == {'schema', 'action', 'recipes', 'implementationSha256', 'environmentSha256', 'profile',
                                                    'resources', 'host', 'sources', 'registrySha256', 'scientificQualification'}, 'Admission shape')
        require(q['schema'] == ADMISSION_SCHEMA and q['action'] == policy.ACTION and q['recipes'] == list(policy.GAUSSIAN_RECIPES)
                and q['implementationSha256'] == implementation
                and q['environmentSha256'] == gpu.environment and q['profile'] == GPU_PROFILE and q['host'] == host
                and q['resources'] == dict(policy.GPU_RESOURCES, gpuProfile=dict(GPU_PROFILE))
                and q['sources'] == source_records() and q['registrySha256'] == file_record(policy.REGISTRY_PATH, 262144)['sha256']
                and q['scientificQualification'] is False, 'Admission no longer matches this implementation, host or environment')
        require(gpu.reason is None and (gpu.tool or {}).get('probePurpose') == 'gsplat-bootstrap/v1' and bool((gpu.tool or {}).get('candidateRuntime')),
                'Reconstruction requires the candidate GSplat mechanism')
        gpu.unchanged()
        return True
    except (OSError, ValueError, KeyError, TypeError, AttributeError, Refusal):
        return False


# --- execution ------------------------------------------------------------------------------

def plan(runner):
    """Exact closure from the sealed bytes the service already hashed into the attempt."""
    params = policy.parameters(runner.request['parameters'])
    config, criteria = policy.frozen(params)
    # A research synthetic-view splat (research_synthetic_views.py) sets this; nothing else does, so without it every
    # reconstruction runs exactly as it always has.
    staging = getattr(runner, 'synthetic_staging', None)
    if policy.synthetic_block(config) is not None and staging is None:
        # The bundle may not be case evidence and the service reads only its evidence store: a plain execute has no
        # governed way to stage it. Refused before any byte is read.
        raise Refusal('synthetic-staging-unavailable', 'Synthetic views have no governed staging in this service; nothing was run')
    inputs = policy.input_roles(policy.ACTION, runner.request['inputs'])
    policy.bind_variant(params['recipeId'], inputs)
    paths = {row['sha256']: pathlib.Path(p) for row, p in zip(inputs, runner.input_paths)}
    if policy.learned_variant(inputs):
        document, _ = read_json(paths[inputs[0]['sha256']], 64 * 1024 ** 2)
        manifest, _ = read_json(paths[inputs[1]['sha256']], 4 * 1024 ** 2)
        require(file_record(paths[inputs[2]['sha256']], ARRAYS_LIMIT)['sha256'] == inputs[2]['sha256'], 'Learned arrays differ from their sealed identity')
        localization, _ = read_json(paths[inputs[3]['sha256']], 16 * 1024 ** 2)
        closure = policy.learned_closure(document, inputs[0]['sha256'], manifest, inputs[1]['sha256'], inputs[2]['sha256'], localization, inputs)
    else:
        geometry, _ = read_json(paths[inputs[0]['sha256']], 64 * 1024 ** 2)
        localization, _ = read_json(paths[inputs[1]['sha256']], 16 * 1024 ** 2)
        closure = policy.closure(geometry, inputs[0]['sha256'], localization, inputs)
    for frame, _ in closure['train']:
        require((frame['width'], frame['height']) == (config['resolution']['width'], config['resolution']['height']),
                'Training photograph is not at the configuration\'s native resolution')
    if staging is not None:
        # The staged bundle, validated by the native bundle policy against this run's own closure, joins the input closure
        # under its own roles; the GPU child validates it again. bind() refuses a photograph-only configuration.
        extra = staging.bind(params=params, config=config, inputs=inputs, localization=localization, train=closure['train'])
        inputs = [*inputs, *(row for row, _ in extra)]
        paths.update({row['sha256']: pathlib.Path(path) for row, path in extra})
    return params, config, criteria, inputs, paths, closure


def child_request(params, config, criteria):
    return {'action': policy.ACTION, 'parameters': params, 'gpuBudgetBytes': GPU_PROFILE['deviceMemoryBudgetBytes'],
            'config': config, 'criteria': criteria}


def analyze(runner):
    params, config, criteria, inputs, paths, closure = plan(runner)
    request = runner.json_report('reconstruction-request.json', child_request(params, config, criteria))
    args = [str(request), str(runner.directory)]
    for sha in sorted(paths):
        args.extend((sha, str(paths[sha])))
    try:
        runner.run('spatial_gpu', args, request, outputs=policy.OUTPUTS, max_file_bytes=PLY_LIMIT,
                   additional_inputs=[str(paths[sha]) for sha in sorted(paths)])
    finally:
        # Partial state (a failed or cancelled run) is still retained and adopted into a failed receipt.
        runner.output_roles.update(OUTPUT_ROLES)
    report, _ = read_json(runner.directory / 'reconstruction-report.json', REPORT_LIMIT)
    evaluation, _ = read_json(runner.directory / 'evaluation.json', REPORT_LIMIT)
    ply = file_record(runner.directory / 'gaussians.ply', PLY_LIMIT)
    require(report.get('schema') == policy.REPORT_SCHEMA and report.get('parameters') == params
            and report.get('configSha256') == params['configSha256'] and report.get('criteriaSha256') == params['criteriaSha256'],
            'Reconstruction report is not bound to this request')
    require(report.get('termination') == 'completed', 'Reconstruction did not complete: ' + str(report.get('termination')))
    require(report.get('ply', {}).get('sha256') == ply['sha256'] and report['ply'].get('byteLength') == ply['byteLength'],
            'Exported Gaussian bytes differ from the report')
    require(report.get('heldOut', {}).get('openedAfterStep') == config['steps'], 'Held-back photographs were not opened only after the final step')
    if 'seeds' in config:
        # A requested seed is recorded where the report says what trained (fixed-seed configurations are unchanged).
        require(type(report.get('seed')) is int and report['seed'] == policy.run_seed(config, params), 'The report does not record the requested seed')
    schedule = policy.step_schedule(config)
    if schedule is not None:
        primary = schedule['primarySteps']
        require(report.get('stepSchedule') == policy.schedule_record(config, config['steps'], config['steps'] - primary),
                'The report does not record exactly %d primary and %d extra steps' % (primary, config['steps'] - primary))
    require(evaluation.get('labels', {}).get('appearance') == policy.LABELS['appearance'], 'Evaluation labels differ')
    require([f['displaySha256'] for f in evaluation.get('registrationFailures', [])] == [f['displaySha256'] for f in closure['failed']],
            'Registration failures are not all reported')
    scope = {'gaussiansArtifact': 'gaussians.ply', 'reportArtifact': 'reconstruction-report.json'}
    limitations = LIMITATIONS_DA3 if params['recipeId'] == policy.RECIPE_GAUSSIAN_DA3INIT else LIMITATIONS
    if getattr(runner, 'synthetic_staging', None) is not None:
        synthetic = report.get('syntheticViews') or {}
        require(synthetic.get('manifestSha256') == params[policy.SYNTHETIC_PARAMETER] and isinstance(report.get('methodId'), str)
                and report['methodId'].startswith(params['recipeId'] + '+') and report['methodId'].endswith('-synthetic'),
                'The report does not name the staged synthetic bundle', 'synthetic-bundle-unbound')
        limitations = [*limitations, policy.SYNTHETIC_RUN_LABEL + ': a research artefact trained with synthetic views; never evidence.']

    def fact(name, label, value, unit):
        return {'id': name, 'kind': 'measurement', 'name': label, 'value': value, 'unit': unit, 'method': params['recipeId'],
                'scope': dict(scope), 'supportingEvidence': [], 'contradictingEvidence': [], 'limitations': list(limitations)}
    findings = [fact('reconstruction-gaussians', 'Exported Gaussians', report['gaussians'], 'count'),
                fact('reconstruction-steps', 'Optimizer steps completed', report['steps'], 'count'),
                fact('reconstruction-heldout-registered', 'Held-back photographs registered against the frozen model', len(closure['heldout']), 'count'),
                fact('reconstruction-heldout-failed', 'Held-back photographs that failed registration', len(closure['failed']), 'count')]
    if params['recipeId'] == policy.RECIPE_GAUSSIAN_DA3INIT:
        require((report.get('init') or {}).get('kind') == 'learned-dense' and report['init'].get('points') == sum(
            policy.dense_grid(f['width'], f['height'], config['init']['stride'], config['init']['offset']) for f, _ in closure['train']),
            'The learned initialization differs from the frozen dense rule')
        findings.append(fact('reconstruction-init-points', 'Initial Gaussians from DA3-BASE dense geometry', report['init']['points'], 'count'))
    return findings, list(limitations)


def build_workload(runner, spec, tool, argv, input_path, additional_inputs, write, telemetry):
    require(runner.request['analyzer']['id'] == policy.ACTION, 'Wrong reconstruction action')
    params, config, criteria, inputs, paths, closure = plan(runner)
    sources = source_records()
    script = sources[CHILD]
    require(tool['script'] == script and argv[:6] == [tool['executable']['path'], '-I', '-B', script['path'], str(input_path), str(runner.directory)],
            'Reconstruction child invocation differs')
    expected = [file_record(paths[sha], 1024 ** 3) for sha in sorted(paths)]
    require([r['sha256'] for r in expected] == sorted(paths) and argv[6:] == [x for rec in expected for x in (rec['sha256'], rec['path'])]
            and set(map(str, additional_inputs)) == {r['path'] for r in expected}, 'Reconstruction computational input closure differs')
    request = file_record(input_path, REPORT_LIMIT)
    value, _ = read_json(input_path, REPORT_LIMIT)
    require(value == child_request(params, config, criteria), 'Reconstruction child request changed')
    require([p.name for p in write] == list(policy.OUTPUTS) and all(p.parent == runner.directory for p in [*write, telemetry]),
            'Reconstruction output closure differs')
    for p in [*write, telemetry]:
        require(file_record(p, 0)['byteLength'] == 0, 'Reconstruction output was not precreated empty')
    require(str(telemetry) not in spec['readFiles'], 'Reconstruction telemetry must remain write-only')
    spec['readFiles'] = sorted(set(spec['readFiles']) | {r['path'] for r in sources.values()} | set(map(str, write)))
    spec['writeFiles'] = [*map(str, write), str(telemetry)]
    # Training needs cuBLAS gemm and cuDNN engines, which GB10 (sm_121) loads through the driver's
    # PTX JIT. The grant is the qualified spatial sandbox's own: one exact READ_FILE of the driver's
    # compiler, never a directory, symlink, writable scope or device right. CUDA_CACHE_DISABLE stays.
    from spatial_gpu_runtime import apply_gpu_ptxjit_compiler
    ptxjit = apply_gpu_ptxjit_compiler(spec)
    roles = {row['sha256']: row['role'] for row in inputs}
    return {'schema': policy.WORKLOAD_SCHEMA, 'action': policy.ACTION, 'script': script, 'request': request,
            'inputs': expected, 'outputs': [{'path': str(p), 'basename': p.name} for p in write],
            'telemetry': {'path': str(telemetry), 'basename': telemetry.name},
            'reconstruction': {'sources': sources, 'roles': {r['sha256']: roles[r['sha256']] for r in expected},
                               'ptxJit': ptxjit}}


def progress(directory):
    """Latest durable progress row of a running attempt, read from the child's fsynced telemetry tail."""
    path = pathlib.Path(directory) / TELEMETRY
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None
        start = max(0, st.st_size - PROGRESS_TAIL_BYTES)
        os.lseek(fd, start, os.SEEK_SET)
        raw = os.read(fd, PROGRESS_TAIL_BYTES)
    finally:
        os.close(fd)
    for line in reversed(raw.split(b'\n')):
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get('kind') == 'progress' and row.get('action') == policy.ACTION:
            keep = ('step', 'steps', 'loss', 'gaussians', 'elapsedSeconds', 'torchPeakAllocatedBytes', 'torchPeakReservedBytes', 'phase')
            return {k: row.get(k) for k in keep}
    return None


def admission_request():
    """The only thing an operator sends: the installed registry's hash. The service builds the admission itself."""
    return {'version': 1, 'action': 'admit-reconstruction',
            'registrySha256': file_record(policy.REGISTRY_PATH, 262144)['sha256']}


def admit(socket_path=None):
    """Activation step: ask the running canonical service (idle) to construct and store its admission."""
    import socket
    location = pathlib.Path(socket_path or os.environ.get('FORENSICS_SOCKET') or
                            pathlib.Path.home() / '.local/state/zerobandwidth/forensics/service.sock')
    metadata = location.lstat()
    require(location.is_absolute() and len(os.fsencode(location)) <= 103 and stat.S_ISSOCK(metadata.st_mode)
            and metadata.st_uid == os.getuid() and not metadata.st_mode & 0o077, 'Canonical service socket is not an owned private UDS')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(30)
        client.connect(str(location))
        client.sendall((json.dumps(admission_request(), separators=(',', ':')) + '\n').encode())
        client.shutdown(socket.SHUT_WR)
        chunks, size = [], 0
        while True:
            block = client.recv(65536)
            if not block:
                break
            size += len(block)
            require(size <= 8 * 1024 ** 2, 'Canonical admission response exceeds bound')
            chunks.append(block)
    raw = b''.join(chunks)
    require(raw.endswith(b'\n') and b'\n' not in raw[:-1], 'Canonical admission response framing differs')
    envelope = json.loads(raw)
    require(envelope.get('version') == 1 and envelope.get('ok') is True,
            'Canonical service refused reconstruction admission: ' + str((envelope.get('error') or {}).get('code', 'invalid-response')))
    return envelope['result']


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Request the canonical service\'s reconstruction admission (activation step).')
    parser.add_argument('--admit', action='store_true', required=True)
    parser.add_argument('--socket')
    print(json.dumps(admit(parser.parse_args().socket), sort_keys=True, indent=2))
