"""D1 observation adapter inside the existing governed candidate boundary.

The historical gsplat bootstrap proof is retained unchanged. D1 completion
records measurements; disagreement is an observation, never a failed runtime
qualification or permission to activate scene training.
"""
import copy
import hashlib
import json
import os
import pathlib
import stat

PURPOSE = 'spatial-d1-oracle/v1'
SCHEMA = 'forensic-spatial-d1-probe/v1'
DESCRIPTOR_SCHEMA = 'forensic-spatial-d1-capsule/v1'
OUTPUTS = ('d1-oracle.json', 'd1-tensors.npz')
QUALIFICATION = {'diagnosticExecution': True, 'scientificQualification': False}
MAX_FILE = 32 * 1024**2


def require(condition, message):
    if not condition:
        raise ValueError(message)


def closed(value, keys, label):
    require(isinstance(value, dict) and set(value) == set(keys), label+' fields differ')
    return value


def record(value, maximum):
    closed(value, ('path', 'sha256', 'byteLength'), 'D1 source record')
    p = pathlib.Path(value['path'])
    require(p.is_absolute() and '..' not in p.parts, 'D1 source path is not exact')
    require(isinstance(value['sha256'], str) and len(value['sha256']) == 64
            and all(c in '0123456789abcdef' for c in value['sha256']), 'D1 source hash differs')
    require(type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'D1 source size exceeds bound')
    return value


def read_record(value, maximum):
    record(value, maximum)
    fd = os.open(value['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
                and before.st_size == value['byteLength'], 'D1 source is not a bounded regular leaf')
        chunks = []; size = 0
        while True:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            size += len(chunk); require(size <= maximum, 'D1 source grew beyond bound'); chunks.append(chunk)
        raw = b''.join(chunks)
        stable = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(stable(before) == stable(os.fstat(fd)) == stable(os.stat(value['path'], follow_symlinks=False))
                and len(raw) == value['byteLength'] and hashlib.sha256(raw).hexdigest() == value['sha256'],
                'D1 source bytes changed')
        return raw
    finally:
        os.close(fd)


def descriptor(capsule, *, verify=False):
    require(capsule.get('probePurpose') == PURPOSE, 'Capsule does not authorize D1')
    d = closed(capsule.get('d1'), ('schema', 'oracle', 'bootstrap', 'request', 'inputs'), 'D1 capsule')
    require(d['schema'] == DESCRIPTOR_SCHEMA, 'Unknown D1 capsule version')
    for key in ('oracle', 'bootstrap', 'request'):
        record(d[key], 1024**2)
    require(pathlib.Path(d['oracle']['path']).name == 'spatial_d1_oracle.py'
            and pathlib.Path(d['bootstrap']['path']).name == 'spatial_gsplat_probe.py', 'D1 source module differs')
    require(isinstance(d['inputs'], list) and len(d['inputs']) == 10, 'D1 requires exactly ten frozen inputs')
    for row in d['inputs']:
        record(row, MAX_FILE)
    require(sum(row['byteLength'] for row in d['inputs']) <= 128*1024**2, 'D1 input aggregate exceeds bound')
    hashes = [r['sha256'] for r in d['inputs']]
    rows = [d['oracle'], d['bootstrap'], d['request'], *d['inputs']]
    require(hashes == sorted(set(hashes)) and len({r['path'] for r in rows}) == len(rows),
            'D1 inputs are duplicated or not hash ordered')
    if 'readFiles' in capsule:
        available = {r['path']: r for r in capsule['readFiles']}
        require(all(available.get(row['path']) == row for row in rows), 'D1 source is outside exact capsule grants')
    if verify:
        for row in rows:
            read_record(row, MAX_FILE if row in d['inputs'] else 1024**2)
    return d


def output_record(path):
    path = pathlib.Path(path)
    data = path.read_bytes()
    require(0 < len(data) <= (1024**2 if path.name.endswith('.json') else MAX_FILE),
            'D1 output exceeds its declared bound')
    return {'basename': path.name, 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data)}


def run(capsule, controls, checkpoint=None, *, output_paths):
    d = descriptor(capsule, verify=True)
    paths = [pathlib.Path(p) for p in output_paths]
    require([p.name for p in paths] == list(OUTPUTS) and len({str(p.parent) for p in paths}) == 1,
            'D1 output declaration differs')
    for p in paths:
        s = p.stat(follow_symlinks=False)
        require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_size == 0
                and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600,
                'D1 output is not an empty precreated private leaf')
    import spatial_gpu_probe as helper
    bootstrap = helper.load_pinned('spatial_gsplat_probe', d['bootstrap'])
    bootstrap_capsule = {**capsule, 'probePurpose': 'gsplat-bootstrap/v1'}
    def progress(value):
        if checkpoint:
            checkpoint({'schema': SCHEMA, 'purpose': PURPOSE, 'stage': 'bootstrap-observation',
                        'success': False, 'bootstrap': value,
                        'qualification': {'diagnosticExecution': False, 'scientificQualification': False}})
    original = bootstrap.run(bootstrap_capsule, controls, progress)
    oracle = helper.load_pinned('spatial_d1_oracle', d['oracle'])
    request = json.loads(read_record(d['request'], 1024**2))
    oracle.run(request, {row['sha256']: row['path'] for row in d['inputs']}, paths[0].parent)
    import torch
    import numpy as np
    torch.cuda.synchronize()
    # The oracle report is retained verbatim; completion never asserts equality.
    report = json.loads(paths[0].read_bytes())
    json.dumps(report, allow_nan=False)
    with np.load(paths[1], allow_pickle=False) as arrays:
        require(bool(arrays.files), 'D1 omitted all tensor evidence')
        # Culled native projection storage is explicitly undefined. Preserve its
        # raw bytes; the oracle validates applicability masks, every retained
        # tensor reference and finiteness of all defined scientific outputs.
        oracle.validate_outputs(request, report, arrays)
    descriptor(capsule, verify=True)
    runtime = copy.deepcopy(original['runtime'])
    runtime.update(maxMemoryAllocatedBytes=torch.cuda.max_memory_allocated(0),
                   maxMemoryReservedBytes=torch.cuda.max_memory_reserved(0))
    require(max(runtime['maxMemoryAllocatedBytes'], runtime['maxMemoryReservedBytes']) <= 8589934592,
            'D1 exceeded existing allocator budget')
    return {'schema': SCHEMA, 'purpose': PURPOSE, 'stage': 'd1-observation-complete', 'success': True,
            'bootstrap': original, 'runtime': runtime, 'cuda': {'deviceCount': 1, 'synchronized': True},
            'qualification': dict(QUALIFICATION), 'd1': {'descriptor': copy.deepcopy(d),
                'outputs': [output_record(p) for p in paths], 'finiteOutputs': True},
            'limitations': ['D1 observes numerical variation; completion does not assert deterministic execution.',
                            'No training, reconstruction quality or full F5 qualification is conferred.',
                            'The original failed v1 campaign and its policy remain unchanged.']}


def validate(proof, capsule):
    d = descriptor(capsule)
    closed(proof, ('schema', 'purpose', 'stage', 'success', 'bootstrap', 'runtime', 'cuda',
                   'qualification', 'd1', 'limitations'), 'D1 proof')
    require(proof['schema'] == SCHEMA and proof['purpose'] == PURPOSE and proof['stage'] == 'd1-observation-complete'
            and proof['success'] is True and proof['qualification'] == QUALIFICATION,
            'D1 observation scope is incomplete or expanded')
    from spatial_gsplat_probe import validate as validate_bootstrap
    validate_bootstrap(proof['bootstrap'], {**capsule, 'probePurpose': 'gsplat-bootstrap/v1'})
    runtime = copy.deepcopy(proof['bootstrap']['runtime'])
    for key in ('maxMemoryAllocatedBytes', 'maxMemoryReservedBytes'):
        value = proof['runtime'].get(key)
        require(type(value) is int and runtime[key] <= value <= 8589934592, 'D1 allocator observation differs')
        runtime[key] = value
    require(proof['runtime'] == runtime and proof['cuda'] == {'deviceCount': 1, 'synchronized': True},
            'D1 runtime identity differs')
    measured = closed(proof['d1'], ('descriptor', 'outputs', 'finiteOutputs'), 'D1 retained measurements')
    require(measured['descriptor'] == d and measured['finiteOutputs'] is True, 'D1 fixture identity differs')
    require(isinstance(measured['outputs'], list) and len(measured['outputs']) == 2, 'D1 outputs are missing')
    for name, row in zip(OUTPUTS, measured['outputs']):
        closed(row, ('basename', 'sha256', 'byteLength'), 'D1 output')
        require(row['basename'] == name, 'D1 output name differs')
        record({'path': '/'+name, 'sha256': row['sha256'], 'byteLength': row['byteLength']},
               1024**2 if name.endswith('.json') else MAX_FILE)
    require(isinstance(proof['limitations'], list) and 1 <= len(proof['limitations']) <= 16
            and all(isinstance(x, str) and 0 < len(x) <= 1024 for x in proof['limitations']), 'D1 scope is missing')
