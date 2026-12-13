"""Service side of the governed learned-geometry job (learned-geometry-da3-base/v1, #18).

It adds no scheduler, controller or GPU owner. The canonical service, its Runner and the existing candidate child
mechanism (one systemd scope, Landlock, seccomp, device grants, the host-memory floor, cancellation, the hard timeout
and exact settlement) execute it; the Studio's durable ledger, heavy-work lease and residency guardian admit it. What
is its own:

- the DA3-BASE capsule (FORENSICS_DA3_CAPSULE, written by provision_learned_geometry.py): the provider interpreter,
  every file it may read, the weights and the provider identity, each pinned by hash;
- its GPU profile and resource tuple (learned_geometry_policy: 12 GiB, 600 s, one forward pass, no retries);
- a fresh, service-constructed admission bound to this implementation, its sources, both capsules, the profile and
  the host (admit-learned-geometry), kept apart from every other admission;
- the candidate workload for its child, and the verification of what the child wrote before it is adopted.
"""
import json
import os
import pathlib
import re
import stat

from protocol import Refusal, digest
import learned_geometry_policy as policy
from reconstruction_job import file_record, read_json

HERE = pathlib.Path(__file__).absolute().parent
ADMISSION_SCHEMA = 'forensic-learned-geometry-admission/v1'
ENVIRONMENT_SCHEMA = 'forensics-da3-environment/v1'
CAPSULE_VARIABLE = 'FORENSICS_DA3_CAPSULE'
SOURCE_NAMES = ('protocol.py', 'learned_geometry_policy.py', 'learned_geometry_job.py', 'learned_geometry_gpu_child.py',
                'learned-geometry-configs.json', 'providers/da3_base/import_guard.py', 'providers/da3_base/allowlist.json',
                'providers/da3_base/da3_provider.py', 'providers/da3_base/da3_network.py', 'providers/da3_base/da3-base-lock.json')
CHILD = 'learned_geometry_gpu_child.py'
CANDIDATE_PURPOSES = ('cuda-bootstrap/v1', 'gsplat-bootstrap/v1')
OUTPUT_ROLES = {policy.REPORT: 'analysis-report', 'reconstruction.json': 'analysis-report', 'artifacts.json': 'analysis-report',
                policy.ARRAYS: 'other'}
TELEMETRY = 'spatial-observations.jsonl'
PROGRESS_TAIL_BYTES = 65536
LIMITATIONS = [
    'RESEARCH_RECONSTRUCTION, UNQUALIFIED: a learned estimate (DA3-BASE) of cameras and depth from photographs only; no metric scale is claimed.',
    'Confidence is model output, not physical accuracy.',
    'Depth and camera translation share one arbitrary unit per run (relative scale); the back-projected geometry inherits it.',
    'No pose, depth or calibration reached the network; nothing here is compared with ground truth (the evaluation harness owns that).',
]
ENVIRONMENT_KEYS = {'schema', 'executable', 'readFiles', 'readDirs', 'runtimeLibraryPath', 'runtimeCacheDirectory', 'runtimeEntropy',
                    'torchVersion', 'cudaVersion', 'da3Identity', 'weights', 'environmentWitness', 'driverFiles', 'limitations'}


def require(ok, message, code='learned-geometry-refused'):
    if not ok:
        raise Refusal(code, message)


def source_records(root=HERE):
    return {name: file_record(pathlib.Path(root) / name, 1024 * 1024) for name in SOURCE_NAMES}


class LearnedGeometryEnvironment:
    """Read-only startup inventory of the DA3-BASE capsule. No model import, no driver call, no probe."""

    def __init__(self, path, read_json_owner, hash_file):
        self.reason = 'DA3-BASE environment has not been explicitly provisioned'
        self.tool = None; self.environment = None; self.checked = []; self.admission = None
        if not path:
            return
        try:
            from spatial_gpu_runtime import verify_disabled_cache, verify_runtime_entropy
            data = read_json_owner(path)
            if not isinstance(data, dict) or data.get('schema') != ENVIRONMENT_SCHEMA or set(data) != ENVIRONMENT_KEYS:
                raise ValueError('Unknown DA3-BASE environment schema')
            weights = data['weights']
            if not isinstance(weights, dict) or set(weights) != {'model', 'config'}:
                raise ValueError('DA3-BASE weights record is malformed')
            granted = {row['path']: row for row in data['readFiles']}
            if len(granted) != len(data['readFiles']) or not all(granted.get(rec['path']) == rec for rec in weights.values()):
                raise ValueError('DA3-BASE weights are not exact read grants')
            for rec in [data['executable'], *data['readFiles']]:
                if hash_file(rec['path']) != (rec['sha256'], rec['byteLength']):
                    raise ValueError('DA3-BASE capsule file drift: ' + str(rec['path']))
                self.checked.append((rec['path'], os.stat(rec['path'], follow_symlinks=False)))
            if any(not pathlib.Path(p).is_absolute() or pathlib.Path(p).is_symlink() for p in data['readDirs']):
                raise ValueError('DA3-BASE read directory is not exact')
            if not isinstance(data['runtimeLibraryPath'], list) or not data['runtimeLibraryPath'] or any(p not in data['readDirs'] or ':' in p for p in data['runtimeLibraryPath']):
                raise ValueError('DA3-BASE runtime library path is outside the exact directory inventory')
            verify_disabled_cache(data)
            verify_runtime_entropy(data['runtimeEntropy'])
            lock = json.loads(policy.LOCK_PATH.read_bytes())
            identity = policy.provider_identity(lock)
            if data['da3Identity'] != identity:
                raise ValueError('DA3-BASE capsule identity differs from the provider lock')
            if (weights['model']['sha256'], weights['model']['byteLength']) != (identity['modelSha256'], identity['modelBytes']) \
                    or (weights['config']['sha256'], weights['config']['byteLength']) != (identity['configSha256'], identity['configBytes']):
                raise ValueError('DA3-BASE weights differ from the provider lock')
            if (data['torchVersion'], data['cudaVersion']) != ('2.11.0+cu130', '13.0'):
                raise ValueError('DA3-BASE capsule names another Torch runtime')
            self.tool = data; self.environment = digest(data); self.reason = None
        except (OSError, ValueError, KeyError, TypeError, Refusal) as exc:
            self.reason = str(exc)[:1000]

    def unchanged(self):
        if self.tool:
            from spatial_gpu_runtime import verify_disabled_cache, verify_runtime_entropy
            verify_disabled_cache(self.tool)
            verify_runtime_entropy(self.tool['runtimeEntropy'])
        for path, old in self.checked:
            now = os.stat(path, follow_symlinks=False)
            if (old.st_dev, old.st_ino, old.st_size, old.st_mtime_ns, old.st_ctime_ns) != (now.st_dev, now.st_ino, now.st_size, now.st_mtime_ns, now.st_ctime_ns):
                raise Refusal('tool-drift', 'DA3-BASE runtime changed; reprovision and restart explicitly')


def candidate_available(gpu):
    return gpu.reason is None and type(gpu.environment) is str and (gpu.tool or {}).get('probePurpose') in CANDIDATE_PURPOSES \
        and bool((gpu.tool or {}).get('candidateRuntime'))


# --- admission ------------------------------------------------------------------------------

def admission_document(gpu, learned, implementation, host):
    """The service's own declaration that this exact implementation may run the DA3-BASE child in the candidate."""
    code = 'learned-geometry-admission-refused'
    require(type(implementation) is str and re.fullmatch('[0-9a-f]{64}', implementation) is not None, 'Missing exact deployed implementation digest', code)
    require(candidate_available(gpu), 'The candidate runtime (its pinned bundle) is not available', code)
    require(learned is not None and learned.reason is None and type(learned.environment) is str and bool(learned.tool),
            'DA3-BASE capsule is not available: ' + str(getattr(learned, 'reason', 'missing')), code)
    gpu.unchanged(); learned.unchanged()
    policy.registry()
    return {'schema': ADMISSION_SCHEMA, 'action': policy.ACTION, 'recipes': [policy.RECIPE], 'implementationSha256': implementation,
            'environmentSha256': learned.environment, 'candidateEnvironmentSha256': gpu.environment,
            'da3Identity': dict(learned.tool['da3Identity']), 'profile': dict(policy.GPU_PROFILE),
            'resources': dict(policy.GPU_RESOURCES, gpuProfile=dict(policy.GPU_PROFILE)), 'caps': dict(policy.CAPS), 'host': host,
            'sources': source_records(), 'registrySha256': file_record(policy.REGISTRY_PATH, 262144)['sha256'],
            'scientificQualification': False}


def admission_valid(gpu, learned, implementation, host):
    try:
        q = getattr(learned, 'admission', None)
        require(isinstance(q, dict) and set(q) == {'schema', 'action', 'recipes', 'implementationSha256', 'environmentSha256',
                                                    'candidateEnvironmentSha256', 'da3Identity', 'profile', 'resources', 'caps', 'host',
                                                    'sources', 'registrySha256', 'scientificQualification'}, 'Admission shape')
        require(candidate_available(gpu) and learned.reason is None and bool(learned.tool), 'Learned geometry requires both capsules')
        require(q['schema'] == ADMISSION_SCHEMA and q['action'] == policy.ACTION and q['recipes'] == [policy.RECIPE]
                and q['implementationSha256'] == implementation and q['environmentSha256'] == learned.environment
                and q['candidateEnvironmentSha256'] == gpu.environment and q['da3Identity'] == learned.tool['da3Identity']
                and q['profile'] == policy.GPU_PROFILE and q['resources'] == dict(policy.GPU_RESOURCES, gpuProfile=dict(policy.GPU_PROFILE))
                and q['caps'] == policy.CAPS and q['host'] == host and q['sources'] == source_records()
                and q['registrySha256'] == file_record(policy.REGISTRY_PATH, 262144)['sha256'] and q['scientificQualification'] is False,
                'Admission no longer matches this implementation, host or environment')
        gpu.unchanged(); learned.unchanged()
        return True
    except (OSError, ValueError, KeyError, TypeError, AttributeError, Refusal):
        return False


def admitted(inventory):
    from spatial_gpu_runtime import host_fingerprint
    return admission_valid(inventory.gpu, getattr(inventory, 'learned', None), inventory.implementation, host_fingerprint())


# --- execution ------------------------------------------------------------------------------

def tool(inventory):
    """The candidate tool for this lane: the pinned candidate bundle from the spatial capsule, everything the child
    executes or reads from the DA3-BASE capsule. No gsplat file, probe or prebuilt extension is granted."""
    gpu, learned = inventory.gpu.tool, inventory.learned.tool
    require(bool(gpu) and bool(learned), 'Learned geometry requires both capsules')
    return {'candidateRuntime': gpu['candidateRuntime'], 'probePurpose': gpu['probePurpose'], 'denialProbeHelpers': gpu.get('denialProbeHelpers'),
            **{key: learned[key] for key in ('executable', 'readFiles', 'readDirs', 'runtimeLibraryPath', 'runtimeCacheDirectory',
                                              'runtimeEntropy', 'torchVersion', 'cudaVersion', 'da3Identity', 'weights')},
            'directoryFiles': []}


def plan(runner):
    """Exact closure from the sealed bytes the service already hashed into the attempt."""
    params = policy.parameters(runner.request['parameters'])
    config = policy.frozen(params)
    inputs = policy.input_roles(runner.request['inputs'], config)
    paths = {row['sha256']: pathlib.Path(p) for row, p in zip(inputs, runner.input_paths)}
    sizes = []
    for row in inputs:
        with open(paths[row['sha256']], 'rb') as source:
            sizes.append(policy.png_size(source.read(24)))
    policy.source_size(sizes, config)
    return params, config, inputs, paths, [row['sha256'] for row in inputs]


def child_request(params, config, frames):
    return policy.child_request(params, config, frames)


def analyze(runner):
    params, config, inputs, paths, frames = plan(runner)
    request = runner.json_report('learned-geometry-request.json', child_request(params, config, frames))
    args = [str(request), str(runner.directory)]
    for sha in sorted(paths):
        args.extend((sha, str(paths[sha])))
    try:
        runner.run('spatial_gpu', args, request, outputs=policy.OUTPUTS, max_file_bytes=policy.ARRAYS_LIMIT,
                   additional_inputs=[str(paths[sha]) for sha in sorted(paths)])
    finally:
        # A failed or cancelled run's partial evidence is still retained and adopted into a failed receipt.
        runner.output_roles.update(OUTPUT_ROLES)
    report, _ = read_json(runner.directory / policy.REPORT, policy.REPORT_LIMIT)
    records = {name: file_record(runner.directory / name, policy.ARRAYS_LIMIT) for name in policy.OUTPUTS[1:]}
    require(report.get('schema') == policy.REPORT_SCHEMA and report.get('parameters') == params and report.get('configSha256') == params['configSha256']
            and report.get('frames') == frames, 'Learned-geometry report is not bound to this request')
    require(report.get('termination') == 'completed', 'Learned geometry did not complete: ' + str(report.get('termination')))
    require((report.get('importAudit') or {}).get('verdict') == 'allowed', 'The DA3 import audit did not allow this run')
    require(report.get('runtime', {}).get('forwardPasses') == 1 and report['runtime'].get('retries') == 0, 'The run exceeded one forward pass')
    require(report.get('labels') == policy.LABELS, 'Learned-geometry labels differ')
    for name, rec in records.items():
        require(report.get('outputs', {}).get(name) == {'sha256': rec['sha256'], 'byteLength': rec['byteLength']}, 'Retained ' + name + ' differs from the report')
    scope = {'reportArtifact': policy.REPORT, 'reconstructionArtifact': 'reconstruction.json', 'arraysArtifact': policy.ARRAYS}

    def fact(name, label, value, unit):
        return {'id': name, 'kind': 'measurement', 'name': label, 'value': value, 'unit': unit, 'method': policy.RECIPE,
                'scope': dict(scope), 'supportingEvidence': [], 'contradictingEvidence': [], 'limitations': list(LIMITATIONS)}
    runtime = report['runtime']
    findings = [fact('learned-geometry-views', 'Photographs given to one forward pass', len(frames), 'count'),
                fact('learned-geometry-forward-passes', 'Forward passes', runtime['forwardPasses'], 'count'),
                fact('learned-geometry-device-peak-reserved', 'Peak device memory reserved by Torch', runtime['torchPeakReservedBytes'], 'bytes'),
                fact('learned-geometry-host-peak-rss', 'Peak host resident memory of the child', runtime['hostPeakRssBytes'], 'bytes'),
                fact('learned-geometry-wall-seconds', 'Child wall time', runtime['wallSeconds'], 'seconds')]
    return findings, list(LIMITATIONS)


def build_workload(runner, spec, tool_record, argv, input_path, additional_inputs, write, telemetry):
    require(runner.request['analyzer']['id'] == policy.ACTION, 'Wrong learned-geometry action')
    params, config, inputs, paths, frames = plan(runner)
    sources = source_records()
    script = sources[CHILD]
    learned = runner.inventory.learned.tool
    require(tool_record['script'] == script and tool_record['executable'] == learned['executable'] and spec['executable'] == learned['executable']['path']
            and argv[:6] == [learned['executable']['path'], '-I', '-B', script['path'], str(input_path), str(runner.directory)],
            'Learned-geometry child invocation differs')
    expected = [file_record(paths[sha], 1024 ** 3) for sha in sorted(paths)]
    require([r['sha256'] for r in expected] == sorted(paths) and argv[6:] == [x for rec in expected for x in (rec['sha256'], rec['path'])]
            and set(map(str, additional_inputs)) == {r['path'] for r in expected}, 'Learned-geometry input closure differs')
    request = file_record(input_path, policy.REPORT_LIMIT)
    value, _ = read_json(input_path, policy.REPORT_LIMIT)
    require(value == child_request(params, config, frames), 'Learned-geometry child request changed')
    require([p.name for p in write] == list(policy.OUTPUTS) and all(p.parent == runner.directory for p in [*write, telemetry]),
            'Learned-geometry output closure differs')
    for p in [*write, telemetry]:
        require(file_record(p, 0)['byteLength'] == 0, 'Learned-geometry output was not precreated empty')
    require(str(telemetry) not in spec['readFiles'], 'Learned-geometry telemetry must remain write-only')
    require(spec['gpuProfile'] == policy.GPU_PROFILE, 'Learned geometry runs only under its own GPU profile')
    spec['readFiles'] = sorted(set(spec['readFiles']) | {r['path'] for r in sources.values()} | set(map(str, write)))
    spec['writeFiles'] = [*map(str, write), str(telemetry)]
    # cuBLAS and cuDNN on GB10 (sm_121) load through the driver's PTX JIT: the same one exact READ_FILE grant the
    # reconstruction uses (apply_gpu_ptxjit_compiler), never a directory, symlink, writable scope or device right.
    from spatial_gpu_runtime import apply_gpu_ptxjit_compiler
    ptxjit = apply_gpu_ptxjit_compiler(spec)
    return {'schema': policy.WORKLOAD_SCHEMA, 'action': policy.ACTION, 'script': script, 'request': request,
            'inputs': expected, 'outputs': [{'path': str(p), 'basename': p.name} for p in write],
            'telemetry': {'path': str(telemetry), 'basename': telemetry.name},
            'learned': {'sources': sources, 'roles': {r['sha256']: policy.ROLE_IMAGE for r in expected}, 'ptxJit': ptxjit,
                        'identity': dict(learned['da3Identity']), 'weights': dict(learned['weights'])}}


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
        os.lseek(fd, max(0, st.st_size - PROGRESS_TAIL_BYTES), os.SEEK_SET)
        raw = os.read(fd, PROGRESS_TAIL_BYTES)
    finally:
        os.close(fd)
    for line in reversed(raw.split(b'\n')):
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get('kind') == 'progress' and row.get('action') == policy.ACTION:
            keep = ('phase', 'views', 'elapsedSeconds', 'torchPeakAllocatedBytes', 'torchPeakReservedBytes')
            return {k: row.get(k) for k in keep}
    return None


def admission_request():
    """The only thing an operator sends: the installed registry's hash. The service builds the admission itself."""
    return {'version': 1, 'action': 'admit-learned-geometry', 'registrySha256': file_record(policy.REGISTRY_PATH, 262144)['sha256']}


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
            'Canonical service refused learned-geometry admission: ' + str((envelope.get('error') or {}).get('code', 'invalid-response')))
    return envelope['result']


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Request the canonical service\'s learned-geometry admission (activation step).')
    parser.add_argument('--admit', action='store_true', required=True)
    parser.add_argument('--socket')
    print(json.dumps(admit(parser.parse_args().socket), sort_keys=True, indent=2))
