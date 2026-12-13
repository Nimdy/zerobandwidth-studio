"""Bounded D1c transport; numerical gate success never qualifies production."""
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import stat


PURPOSE = 'spatial-d1c-gate/v1'
SCENE_PURPOSE = 'spatial-d1c-scene/v1'
SCHEMA = 'forensic-spatial-d1c-probe/v1'
DESCRIPTOR_SCHEMA = 'forensic-spatial-d1c-capsule/v1'
OUTPUTS = ('d1c-gate.json', 'd1c-gate-0.npz', 'd1c-gate-1.npz')
QUALIFICATION = {'diagnosticExecution': True, 'scientificQualification': False}
MAX_FILE = 32 * 1024**2


def require(condition, message):
    if not condition:
        raise ValueError(message)


def closed(value, keys, label):
    require(isinstance(value, dict) and set(value) == set(keys), label+' fields differ')
    return value


def record(value, maximum):
    closed(value, ('path', 'sha256', 'byteLength'), 'D1b source record')
    p = pathlib.Path(value['path'])
    require(p.is_absolute() and '..' not in p.parts, 'D1b source path is not exact')
    require(isinstance(value['sha256'], str) and len(value['sha256']) == 64
            and all(c in '0123456789abcdef' for c in value['sha256']), 'D1b source hash differs')
    require(type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'D1b source size exceeds bound')
    return value


def read_record(value, maximum):
    record(value, maximum)
    fd = os.open(value['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
                and before.st_size == value['byteLength'], 'D1b source is not a bounded regular leaf')
        chunks = []; size = 0
        while True:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            size += len(chunk); require(size <= maximum, 'D1b source grew beyond bound'); chunks.append(chunk)
        raw = b''.join(chunks)
        stable = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(stable(before) == stable(os.fstat(fd)) == stable(os.stat(value['path'], follow_symlinks=False))
                and len(raw) == value['byteLength'] and hashlib.sha256(raw).hexdigest() == value['sha256'],
                'D1b source bytes changed')
        return raw
    finally:
        os.close(fd)


def canonical_sha(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()


def descriptor(capsule, *, verify=False):
    require(capsule.get('probePurpose') in (PURPOSE, SCENE_PURPOSE), 'Capsule does not authorize D1c')
    d = closed(capsule.get('d1c'), ('schema', 'phase', 'oracle', 'bootstrap', 'criteria', 'buildManifest',
               'diagnosticExtension', 'catalog', 'scope', 'inputs', 'trainingCapsules'), 'D1c capsule')
    require(d['schema'] == DESCRIPTOR_SCHEMA and d['phase'] in ('gate', 'atomic', 'deterministic'), 'D1c phase differs')
    require((d['phase'] == 'gate') == (capsule['probePurpose'] == PURPOSE), 'D1c phase/purpose differs')
    names = ('oracle', 'bootstrap', 'criteria', 'buildManifest', 'catalog', 'scope')
    for key in names: record(d[key], 1024**2)
    record(d['diagnosticExtension'], MAX_FILE)
    require(pathlib.Path(d['oracle']['path']).name == 'spatial_d1c.py'
            and pathlib.Path(d['bootstrap']['path']).name == 'spatial_gsplat_probe.py', 'D1c source module differs')
    require(d['diagnosticExtension']['path'].endswith('.so')
            and all(d['diagnosticExtension'][key] != capsule['prebuiltExtension'][key] for key in ('path', 'sha256')),
            'D1c native extension must remain separate from production')
    require(isinstance(d['inputs'], list) and 1 <= len(d['inputs']) <= 32, 'D1c input count differs')
    for row in d['inputs']: record(row, MAX_FILE)
    require(sum(r['byteLength'] for r in d['inputs']) <= 128*1024**2, 'D1c input aggregate exceeds bound')
    hashes = [r['sha256'] for r in d['inputs']]
    require(hashes == sorted(set(hashes)), 'D1c inputs must be unique and hash ordered')
    require(isinstance(d['trainingCapsules'], list) and len(d['trainingCapsules']) == (2 if d['phase'] == 'gate' else 0),
            'D1c prospective training capsule closure differs')
    for row in d['trainingCapsules']: record(row, 16*1024**2)
    rows = [d[k] for k in names] + [d['diagnosticExtension']] + d['inputs'] + d['trainingCapsules']
    require(len({r['path'] for r in rows}) == len(rows), 'D1c source paths overlap')
    available = {r['path']: r for r in capsule.get('readFiles', [])}
    require(all(available.get(r['path']) == r for r in rows), 'D1c source is outside exact capsule grants')
    if verify:
        for row in rows: read_record(row, MAX_FILE)
        scope = read_scope(d)
        catalog = read_catalog(d)
        require(scope['initialSha256'] in hashes, 'D1c initial state is not capsule bound')
        if d['phase'] != 'gate':
            require(hashes == [scope['initialSha256']], 'Training may read only the original initialization fixture')
        else:
            for entry in catalog['cases']:
                p = entry['request']['parameters']
                require(all(p[k] in hashes for k in ('initialSha256', 'trainingSha256', 'historySha256', 'checkpoint500Sha256', 'checkpoint1000Sha256')),
                        'Gate request references an unbound fixture')
    return d


def read_scope(d):
    s = closed(json.loads(read_record(d['scope'], 1024**2)),
               ('schema','gateCaseId','trainingCaseId','campaigns','training','renderPolicies','initialSha256',
                'maximumTrainingAttemptsPerMode','maximumRenderAttemptsPerMode'), 'D1c scope')
    require(s['schema'] == 'forensic-spatial-d1c-scope/v1', 'Unknown D1c scope')
    import uuid
    for value in (s['gateCaseId'], s['trainingCaseId'], *closed(s['campaigns'], ('atomic','deterministic'), 'D1c campaigns').values()):
        require(str(uuid.UUID(value)) == value, 'D1c scope identifier differs')
    require(s['gateCaseId'] != s['trainingCaseId'] and len(set(s['campaigns'].values())) == 2, 'D1c scopes overlap')
    require(s['maximumTrainingAttemptsPerMode'] == 3 and s['maximumRenderAttemptsPerMode'] == 3, 'D1c run bound differs')
    t = closed(s['training'], ('inputs','parameters'), 'D1c training scope')
    require(isinstance(t['inputs'], list) and len(t['inputs']) == 8, 'D1c requires eight train-only wire inputs')
    require(isinstance(s['renderPolicies'], list) and len(s['renderPolicies']) == 1, 'D1c requires the frozen held-out render policy')
    parameters = closed(t['parameters'], ('policy','trainingSha256','datasetSha256'), 'D1c original training parameters')
    require(parameters['policy'].get('version') == 'gaussian-train-policy/v1', 'D1c original policy version differs')
    return s


def read_catalog(d):
    c = closed(json.loads(read_record(d['catalog'], 1024**2)), ('schema','cases'), 'D1c gate catalog')
    require(c['schema'] == 'forensic-spatial-d1c-gate-catalog/v1' and isinstance(c['cases'], list)
            and len(c['cases']) == 23, 'D1c gate must cover all 23 prospective cases')
    seen = set(); selectors = set()
    for entry in c['cases']:
        closed(entry, ('sourceSha256','request'), 'D1c gate case')
        record({'path':'/source','sha256':entry['sourceSha256'],'byteLength':1}, 1)
        require(entry['sourceSha256'] not in seen, 'Duplicate D1c acquired selector'); seen.add(entry['sourceSha256'])
        request = closed(entry['request'], ('action','parameters','gpuBudgetBytes'), 'D1c gate request')
        require(request['action'] == 'spatial-d1c-gate' and request['gpuBudgetBytes'] == 8589934592
                and request['parameters']['version'] == 'forensic-spatial-d1c-gate/v1', 'D1c gate request differs')
        selectors.add(request['parameters']['selector'])
    expected = {state+'-view-'+str(view) for state in ('initial','500','1000') for view in range(7)} | {'zero-visible','cluster-multi-batch'}
    require(selectors == expected, 'D1c catalog omitted or repeated a generalization case')
    return c


def selection(capsule, source_sha):
    d = descriptor(capsule)
    matches = [r for r in read_catalog(d)['cases'] if r['sourceSha256'] == source_sha]
    require(len(matches) == 1, 'Acquired D1c selector is not prospectively frozen')
    return copy.deepcopy(matches[0])


def load_diagnostic(source):
    read_record(source, MAX_FILE)
    spec = importlib.util.spec_from_file_location('spatial_d1c_native', source['path'])
    require(spec is not None and spec.loader is not None, 'D1c native loader unavailable')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    require(module.__file__ == source['path'], 'D1c native loader selected another file')
    read_record(source, MAX_FILE)
    return module


def output_record(path):
    path = pathlib.Path(path); raw = path.read_bytes()
    require(0 < len(raw) <= (1024**2 if path.suffix == '.json' else MAX_FILE), 'D1c output exceeds bound')
    return {'basename':path.name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}


def run(capsule, controls, checkpoint=None, *, output_paths):
    d = descriptor(capsule, verify=True); chosen = selection(capsule, controls['input']['sha256'])
    paths = [pathlib.Path(p) for p in output_paths]
    require([p.name for p in paths] == list(OUTPUTS) and len({str(p.parent) for p in paths}) == 1, 'D1c output declaration differs')
    for p in paths:
        st = p.stat(follow_symlinks=False)
        require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_size == 0
                and st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o600, 'D1c output is not a private empty leaf')
    import spatial_gpu_probe as helper
    bootstrap = helper.load_pinned('spatial_gsplat_probe', d['bootstrap'])
    def progress(value):
        if checkpoint: checkpoint({'schema':SCHEMA,'purpose':PURPOSE,'stage':'bootstrap-observation','success':False,
                'bootstrap':value,'qualification':{'diagnosticExecution':False,'scientificQualification':False}})
    original = bootstrap.run({**capsule,'probePurpose':'gsplat-bootstrap/v1'}, controls, progress)
    oracle = helper.load_pinned('spatial_d1c', d['oracle'])
    criteria = json.loads(read_record(d['criteria'], 1024**2)); build = json.loads(read_record(d['buildManifest'], 1024**2))
    diagnostic = load_diagnostic(d['diagnosticExtension'])
    oracle.run_gate(chosen['request'], {r['sha256']:r['path'] for r in d['inputs']}, paths[0].parent,
                    diagnostic=diagnostic, criteria=criteria, build_manifest=build)
    import torch
    import numpy as np
    from contextlib import ExitStack
    torch.cuda.synchronize(); report = json.loads(paths[0].read_bytes()); json.dumps(report, allow_nan=False)
    with ExitStack() as stack:
        archives = {p.name:stack.enter_context(np.load(p, allow_pickle=False)) for p in paths[1:]}
        oracle.validate_gate_outputs(chosen['request'], report, archives)
    descriptor(capsule, verify=True)
    runtime = copy.deepcopy(original['runtime'])
    runtime.update(maxMemoryAllocatedBytes=torch.cuda.max_memory_allocated(0), maxMemoryReservedBytes=torch.cuda.max_memory_reserved(0))
    require(max(runtime['maxMemoryAllocatedBytes'],runtime['maxMemoryReservedBytes']) <= 8589934592, 'D1c exceeded existing allocator budget')
    return {'schema':SCHEMA,'purpose':PURPOSE,'stage':'d1c-observation-complete','success':True,'bootstrap':original,
            'runtime':runtime,'cuda':{'deviceCount':1,'synchronized':True},'qualification':dict(QUALIFICATION),
            'd1c':{'descriptor':copy.deepcopy(d),'scope':read_scope(d),'selection':chosen,
                   'outputs':[output_record(p) for p in paths],'finiteOutputs':True,
                   'nativeDiagnostic':{'module':'spatial_d1c_native',**d['diagnosticExtension']},
                   'criteriaCanonicalSha256':canonical_sha(criteria),'buildManifestCanonicalSha256':canonical_sha(build),
                   'gatePassed':report['gate']['passed']},
            'limitations':['D1c gate completion records bounded observations only.',
                           'Full training requires every prospectively frozen generalization case to pass.',
                           'No production or scientific qualification is conferred.']}


def validate(proof, capsule):
    d = descriptor(capsule)
    closed(proof, ('schema','purpose','stage','success','bootstrap','runtime','cuda','qualification','d1c','limitations'), 'D1c proof')
    require(proof['schema'] == SCHEMA and proof['purpose'] == PURPOSE and proof['stage'] == 'd1c-observation-complete'
            and proof['success'] is True and proof['qualification'] == QUALIFICATION, 'D1c observation scope differs')
    from spatial_gsplat_probe import validate as validate_bootstrap
    validate_bootstrap(proof['bootstrap'], {**capsule,'probePurpose':'gsplat-bootstrap/v1'})
    runtime = copy.deepcopy(proof['bootstrap']['runtime'])
    for key in ('maxMemoryAllocatedBytes','maxMemoryReservedBytes'):
        value = proof['runtime'].get(key)
        require(type(value) is int and runtime[key] <= value <= 8589934592, 'D1c allocator evidence differs'); runtime[key] = value
    require(proof['runtime'] == runtime and proof['cuda'] == {'deviceCount':1,'synchronized':True}, 'D1c runtime differs')
    m = closed(proof['d1c'], ('descriptor','scope','selection','outputs','finiteOutputs','nativeDiagnostic',
               'criteriaCanonicalSha256','buildManifestCanonicalSha256','gatePassed'), 'D1c observations')
    require(m['descriptor'] == d and m['scope'] == read_scope(d) and m['finiteOutputs'] is True
            and type(m['gatePassed']) is bool, 'D1c measurement identity differs')
    require(m['selection'] == selection(capsule,m['selection']['sourceSha256']), 'D1c selection differs')
    require(m['nativeDiagnostic'] == {'module':'spatial_d1c_native',**d['diagnosticExtension']}, 'D1c native identity differs')
    for key in ('criteriaCanonicalSha256','buildManifestCanonicalSha256'):
        record({'path':'/'+key,'sha256':m[key],'byteLength':1}, 1)
    require(isinstance(m['outputs'],list) and len(m['outputs']) == 3, 'D1c outputs missing')
    for name,row in zip(OUTPUTS,m['outputs']):
        closed(row, ('basename','sha256','byteLength'), 'D1c output')
        require(row['basename'] == name, 'D1c output name differs')
        record({'path':'/'+name,'sha256':row['sha256'],'byteLength':row['byteLength']},1024**2 if name.endswith('.json') else MAX_FILE)
