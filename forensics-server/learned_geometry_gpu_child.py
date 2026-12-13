"""learned-geometry-da3-base/v1 inside the existing candidate final image. Never invoked directly.

The canonical Runner grants exactly the sealed photographs, these verified sources, the DA3-BASE capsule's files
(interpreter, libraries, pinned source and weights) and the four precreated outputs; the candidate sandbox is active
before this module imports Torch. The DA3 import guard is installed from its verified bytes before anything from DA3
loads and audits the whole process at the end; the permissive-licence boundary is unchanged. Photographs are the only
input: no pose, depth or calibration exists in the request. Exactly one forward pass, under a 12 GiB allocator fraction;
nothing is retried. The provider's own artifacts (reconstruction.json, artifacts.json and every .npy, byte for byte)
are kept as it renders them; the report, written last, adds the import audit and the measured peaks and wall time.
"""
import contextlib
import hashlib
import io
import json
import os
import pathlib
import resource
import sys
import time
import types
import zipfile

BUDGET = 12 * 1024 ** 3
PROFILE_ID = 'da3-base-cuda/v1'
ARRAYS = 'learned-geometry-arrays.npz'
SOURCE_LIMIT = 1024 * 1024
ARRAY_MEMBER_LIMIT = 4096


def load_verified(name, record):
    raw = read_record(record, SOURCE_LIMIT)
    module = types.ModuleType(name); module.__file__ = record['path']; module.__package__ = ''
    sys.modules[name] = module
    exec(compile(raw, record['path'], 'exec'), module.__dict__)
    return module


def read_record(record, maximum):
    fd = os.open(record['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        chunks = []; size = 0
        while True:
            block = os.read(fd, 1 << 20)
            if not block:
                break
            size += len(block)
            if size > maximum:
                raise ValueError('Learned-geometry input exceeds bound')
            chunks.append(block)
    finally:
        os.close(fd)
    raw = b''.join(chunks)
    if len(raw) != record['byteLength'] or hashlib.sha256(raw).hexdigest() != record['sha256']:
        raise ValueError('Learned-geometry file identity differs: ' + pathlib.Path(record['path']).name)
    return raw


def stream_record(path):
    """sha256 and length of a file read once in blocks (the 541 MB weights are never held twice)."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        digest = hashlib.sha256(); size = 0
        while True:
            block = os.read(fd, 1 << 22)
            if not block:
                break
            size += len(block); digest.update(block)
    finally:
        os.close(fd)
    return {'sha256': digest.hexdigest(), 'byteLength': size}


def write_bytes(path, raw):
    fd = os.open(path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        offset = 0
        while offset < len(raw):
            offset += os.write(fd, raw[offset:])
        os.fsync(fd)
    finally:
        os.close(fd)
    return {'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def write_json(path, value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    if len(raw) > 4 * 1024 * 1024:
        raise ValueError('Learned-geometry report exceeds bound')
    return write_bytes(path, raw)


def archive_bytes(blobs):
    """A deterministic stored ZIP of the provider's .npy files under their artifacts.json names (np.load reads it)."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        for name in sorted(blobs):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED; info.create_system = 3; info.external_attr = 0o600 << 16
            archive.writestr(info, blobs[name])
    return buffer.getvalue()


def host_scope(sources):
    """The job's own code, classified 'host' by the import audit by FILE, never by name: the verified service sources
    and the per-attempt candidate copy (the final image's __main__ lives there). Nothing from DA3 or the deny-list."""
    root = pathlib.Path(sys.modules['__main__'].__file__).resolve().parent
    if not root.name.startswith('candidate-'):
        raise ValueError('Learned-geometry child is not running from a per-attempt candidate copy')
    return {'roots': [str(root)], 'files': sorted(r['path'] for r in sources.values() if r['path'].endswith('.py'))}


def setup(runtime):
    """Pinned runtime identity and the allocator request. Observed by the candidate's SceneObservation."""
    import torch
    profile = runtime['spec']['gpuProfile']
    if profile.get('id') != PROFILE_ID or profile['deviceMemoryBudgetBytes'] != BUDGET:
        raise ValueError('Unknown learned-geometry GPU profile')
    if torch.__version__ != '2.11.0+cu130' or torch.version.cuda != '13.0':
        raise ValueError('Learned geometry requires the pinned DA3-BASE runtime')
    if torch.cuda.get_device_name(0) != 'NVIDIA GB10' or list(torch.cuda.get_device_capability(0)) != [12, 1]:
        raise ValueError('Learned geometry is admitted only on DGX GB10')
    total = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1., BUDGET / total), 0)
    # Importing torch.utils.cpp_extension would load setuptools (outside the reviewed allow-list); DA3 never imports it.
    # If something already did, its compilers are disabled; the import audit reports the extra modules either way.
    cpp = sys.modules.get('torch.utils.cpp_extension')
    if cpp is not None:
        def no_jit(*args, **kwargs): raise RuntimeError('Runtime extension compilation is forbidden')
        cpp.load = no_jit; cpp.load_inline = no_jit
    torch.cuda.reset_peak_memory_stats()
    identity = runtime['capsule']['da3Identity']
    reference = {'name': 'da3-base', 'version': identity['weightsRevision'], 'sourceCommit': identity['sourceCommit'],
                 'weightsSha256': identity['modelSha256'], 'torchVersion': torch.__version__, 'torchCudaVersion': torch.version.cuda,
                 'gpuName': torch.cuda.get_device_name(0), 'gpuCapability': list(torch.cuda.get_device_capability(0)),
                 'deviceTotalBytes': int(total), 'pythonVersion': sys.version.split()[0]}
    return torch, None, reference


def audit_output(path, basename, maximum):
    """Bounded finite reader for the four fixed outputs (called by the candidate after main returns)."""
    import numpy as np
    if basename.endswith('.json'):
        raw = pathlib.Path(path).read_bytes()
        if len(raw) > min(maximum, 4 * 1024 * 1024):
            raise ValueError('JSON output exceeds bound')
        json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('non-finite JSON')))
    elif basename == ARRAYS:
        manifest = json.loads(pathlib.Path(path).with_name('artifacts.json').read_bytes())
        files = manifest['files']
        with zipfile.ZipFile(path) as archive:
            members = archive.infolist()
            if [m.filename for m in members] != sorted(files) or len(members) > ARRAY_MEMBER_LIMIT \
                    or sum(m.file_size for m in members) > maximum:
                raise ValueError('Array archive members differ from the provider manifest')
            for m in members:
                if m.compress_type != zipfile.ZIP_STORED or m.flag_bits & 1 or m.filename.startswith('/') or '..' in m.filename.split('/'):
                    raise ValueError('Array archive member is not a stored relative file')
                raw = archive.read(m)
                if hashlib.sha256(raw).hexdigest() != files[m.filename]['sha256'] or len(raw) != files[m.filename]['bytes']:
                    raise ValueError('Array archive member differs from the provider manifest')
                a = np.load(io.BytesIO(raw), allow_pickle=False)
                if list(a.shape) != files[m.filename]['shape'] or a.dtype.str != files[m.filename]['dtype'] or a.dtype.kind not in 'fiu' \
                        or not np.isfinite(a).all():
                    raise ValueError('Provider array is not finite or differs from its manifest')
    else:
        raise ValueError('Unexpected learned-geometry output')


def main(runtime, emit):
    """The candidate reads its bootstrap stdout as JSON lines; DA3 logs with print() to sys.stdout (resolved per call),
    so everything the child and DA3 print goes to stderr (retained, bounded) and stdout stays the candidate's channel."""
    with contextlib.redirect_stdout(sys.stderr):
        return _main(runtime, emit)


def _main(runtime, emit):
    started = time.monotonic()
    w = runtime['workload']; learned = w['learned']; sources = learned['sources']
    load_verified('protocol', sources['protocol.py'])
    policy = load_verified('learned_geometry_policy', sources['learned_geometry_policy.py'])
    # The guard goes first: nothing from DA3 (nor anything deny-listed) may load before it.
    guard_module = load_verified('import_guard', sources['providers/da3_base/import_guard.py'])
    allowlist = guard_module.load_allowlist(sources['providers/da3_base/allowlist.json']['path'])
    policy.require(allowlist == json.loads(read_record(sources['providers/da3_base/allowlist.json'], SOURCE_LIMIT)), 'Allow-list changed while loading')
    guard = guard_module.install(allowlist)
    registry_path = sources['learned-geometry-configs.json']['path']; lock_path = sources['providers/da3_base/da3-base-lock.json']['path']
    read_record(sources['learned-geometry-configs.json'], SOURCE_LIMIT); read_record(sources['providers/da3_base/da3-base-lock.json'], SOURCE_LIMIT)
    request = json.loads(read_record(w['request'], 4 * 1024 * 1024))
    params = policy.parameters(request['parameters'], path=registry_path, lock_path=lock_path)
    config = policy.frozen(params, path=registry_path, lock_path=lock_path)
    frames = request['frames']
    policy.require(request == policy.child_request(params, config, frames) and w['action'] == policy.ACTION and w['schema'] == policy.WORKLOAD_SCHEMA,
                   'Learned-geometry request differs from the frozen registry')
    identity = runtime['capsule']['da3Identity']; weights = runtime['capsule']['weights']
    policy.require(identity == config['provider'] == learned['identity'] and weights == learned['weights'], 'DA3-BASE identity differs from the registered configuration')
    records = {r['sha256']: r for r in w['inputs']}
    policy.require(sorted(frames) == sorted(records) and len(set(frames)) == len(frames)
                   and learned['roles'] == {sha: policy.ROLE_IMAGE for sha in frames}, 'Granted photographs differ from the request')
    emit('progress', phase='verified', views=len(frames))

    import numpy as np
    torch, _, reference = setup(runtime)
    torch.set_num_threads(2); torch.set_num_interop_threads(1)
    provider = load_verified('da3_provider', sources['providers/da3_base/da3_provider.py'])
    network = load_verified('da3_network', sources['providers/da3_base/da3_network.py'])
    weights_config_raw = read_record(weights['config'], 65536)
    policy.require(stream_record(weights['model']['path']) == {k: weights['model'][k] for k in ('sha256', 'byteLength')}, 'DA3-BASE weights differ from the lock')

    from PIL import Image
    views, sizes = [], []
    for sha in frames:
        raw = read_record(records[sha], policy.INPUT_LIMIT)
        sizes.append(policy.png_size(raw[:24]))
        policy.source_size(sizes, config)
        with Image.open(io.BytesIO(raw)) as picture:
            policy.require(picture.format == 'PNG' and picture.size == sizes[-1], 'Photograph decode differs from its header')
            views.append(({'key': sha}, np.asarray(picture.convert('RGB'), dtype=np.uint8).copy()))
    emit('progress', phase='inputs-decoded', views=len(views))

    termination = 'completed'; error = None; forward_calls = [0]; document = arrays = None
    load_seconds = forward_seconds = None; load_stats = None
    try:
        t = time.monotonic()
        model = network.build(json.loads(weights_config_raw)); model.eval()
        load_stats = network.load_weights(model, weights['model']['path'])
        model.to('cuda:0')
        torch.cuda.synchronize(); load_seconds = time.monotonic() - t

        def one_forward(module, args):
            forward_calls[0] += 1
            if forward_calls[0] > config['caps']['forwardPasses']:
                raise network.ForwardForbidden('the registered configuration allows exactly one forward pass')
        model.register_forward_pre_hook(one_forward)
        emit('progress', phase='weights-loaded', views=len(views), torchPeakAllocatedBytes=int(torch.cuda.max_memory_allocated()),
             torchPeakReservedBytes=int(torch.cuda.max_memory_reserved()))
        t = time.monotonic()
        document, arrays, raw_digest, geometry = provider.reconstruct(
            views, lambda batch: network.infer(model, batch, 'cuda:0'), revision=identity['weightsRevision'],
            condition=config['condition'], set_name=config['id'], repeat=1, process_res=config['processRes'])
        torch.cuda.synchronize(); forward_seconds = time.monotonic() - t
        if forward_calls[0] != 1:
            termination = 'forward-pass-cap'
    except torch.cuda.OutOfMemoryError as exc:
        termination = 'device-memory-cap'; error = str(exc)[:500]
    except network.ForwardForbidden as exc:
        termination = 'forward-pass-cap'; error = str(exc)[:500]
    except (provider.ProviderRefusal, network.NetworkRefusal) as exc:
        termination = 'provider-refused'; error = type(exc).__name__ + ': ' + str(exc)[:500]
    peak_allocated, peak_reserved = int(torch.cuda.max_memory_allocated()), int(torch.cuda.max_memory_reserved())
    if termination == 'completed' and peak_reserved > BUDGET:
        termination = 'device-memory-cap'; error = 'Torch reserved more than the 12 GiB budget'
    emit('progress', phase='forward-complete' if termination == 'completed' else 'terminated', views=len(views),
         torchPeakAllocatedBytes=peak_allocated, torchPeakReservedBytes=peak_reserved)

    audit = guard_module.audit(guard, host=host_scope(sources))
    if termination == 'completed' and audit['verdict'] != 'allowed':
        termination = 'import-audit-refused'; error = 'The import audit found modules outside the reviewed allow-list'

    destination = pathlib.Path(w['outputs'][0]['path']).parent
    outputs = {}; provider_result = None
    if termination == 'completed':
        run_record = {'schema': 'forensic-learned-geometry-run/v1', 'recipeId': params['recipeId'], 'configId': config['id'],
                      'configSha256': params['configSha256'], 'requestSha256': w['request']['sha256'],
                      'report': 'learned-geometry-report.json (import audit, peaks and wall time; written last)'}
        blobs, manifest_raw, document_raw, provider_result = provider.render_outputs(document, arrays, run_record)
        archive = archive_bytes(blobs)
        policy.require(len(archive) <= policy.ARRAYS_LIMIT, 'Provider arrays exceed the registered bound')
        # The provider's order: arrays, then the manifest, then the document that names it.
        outputs[ARRAYS] = write_bytes(destination / ARRAYS, archive)
        outputs['artifacts.json'] = write_bytes(destination / 'artifacts.json', manifest_raw)
        outputs['reconstruction.json'] = write_bytes(destination / 'reconstruction.json', document_raw)
        del blobs, archive
        emit('progress', phase='outputs-written', views=len(views))
    usage = resource.getrusage(resource.RUSAGE_SELF)
    report = {
        'schema': policy.REPORT_SCHEMA, 'recipeId': params['recipeId'], 'parameters': params, 'configSha256': params['configSha256'],
        'configId': config['id'], 'termination': termination, 'error': error, 'condition': config['condition'], 'frames': list(frames),
        'source': {'width': sizes[0][0], 'height': sizes[0][1]} if sizes else None,
        'provider': {'identity': identity, 'methodId': (document or {}).get('methodId'), 'rawOutputSha256': (document or {}).get('sourceSha256'),
                     'result': provider_result, 'network': load_stats, 'allowlistSha256': sources['providers/da3_base/allowlist.json']['sha256'],
                     'lockSha256': sources['providers/da3_base/da3-base-lock.json']['sha256']},
        'outputs': outputs, 'importAudit': audit,
        'runtime': {'wallSeconds': time.monotonic() - started, 'weightsLoadSeconds': load_seconds, 'forwardSeconds': forward_seconds,
                    'forwardPasses': forward_calls[0], 'retries': 0,
                    'torchPeakAllocatedBytes': peak_allocated, 'torchPeakReservedBytes': peak_reserved, 'deviceMemoryBudgetBytes': BUDGET,
                    'hostPeakRssBytes': int(usage.ru_maxrss) * 1024, 'cpuUserSeconds': usage.ru_utime, 'cpuSystemSeconds': usage.ru_stime,
                    'budgetEnforcement': 'Torch allocator fraction and the existing guardian; no kernel VRAM cap is claimed',
                    'hostMemoryNote': 'peak RSS of the child; on GB10 unified memory it includes the CUDA context mappings'},
        'caps': dict(config['caps']), 'reference': reference, 'labels': dict(policy.LABELS),
    }
    write_json(destination / policy.REPORT, report)
    if termination != 'completed':
        raise RuntimeError('learned geometry terminated: ' + termination)
