"""Closed D3 duration authority. Metadata admission is not camera qualification.

This module is installed only in the separately pinned D3 service tree. Old
D1c generation files and their reader remain untouched.
"""
import copy
import hashlib
import json
import os
import pathlib
import stat

from protocol import Refusal, SHA, UUID, canonical, closed, digest, resources

PURPOSE = 'spatial-d3-scene/v1'
STAGES = {'gaussian-train': 'train', 'spatial-render': 'render',
          'spatial-evaluate': 'evaluate', 'scene-consistency': 'consistency'}
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 2000,
          'initialGaussians': 4096, 'maxGaussians': 4096, 'checkpointEvery': 500,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
FREEZE_KEYS = ('schema', 'experimentId', 'caseId', 'cameraAuthority', 'training',
               'renderPolicies', 'renderViews', 'evaluationTargets',
               'evaluationPolicy', 'consistencyPolicy', 'criteria', 'science', 'buildManifest', 'sourcePins')
RECORD_KEYS = ('path', 'sha256', 'byteLength')
TRAIN_OUTPUTS = ('d3-observations.json', 'd3-training.json')
RENDER_OUTPUTS = ('d3-render.json',)


def require(ok, message):
    if not ok: raise Refusal('d3-authority-refused', message)


def record(value, maximum=32*1024**2):
    closed(value, RECORD_KEYS, 'D3 file record')
    require(isinstance(value['path'], str) and pathlib.Path(value['path']).is_absolute()
            and '\x00' not in value['path'], 'D3 source path differs')
    require(isinstance(value['sha256'], str) and SHA.fullmatch(value['sha256'])
            and type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'D3 source identity differs')
    return value


def read_record(value, maximum=32*1024**2):
    record(value, maximum)
    from runtime import hash_file, read_json
    require(hash_file(value['path'], maximum) == (value['sha256'], value['byteLength']),
            'D3 source bytes changed')
    return read_json(value['path'], maximum)


def descriptor(tool, verify=False):
    require(tool.get('probePurpose') == PURPOSE, 'D3 capsule purpose differs')
    d = closed(tool.get('d3'), ('schema','oracle','bootstrap','freeze','trainingProjection','diagnosticExtension','inputs'), 'D3 capsule')
    require(d['schema'] == 'forensic-spatial-d3-capsule/v1', 'D3 descriptor schema differs')
    rows = [record(d[k], 1024**2) for k in ('oracle','bootstrap','freeze','trainingProjection')]
    rows.append(record(d['diagnosticExtension']))
    require(isinstance(d['inputs'], list) and len(d['inputs']) <= 32, 'D3 helper source bound differs')
    rows += [record(r) for r in d['inputs']]
    require(len({r['path'] for r in rows}) == len(rows), 'D3 source paths overlap')
    available = {r['path']: r for r in tool.get('readFiles', [])}
    require(all(available.get(r['path']) == r for r in rows), 'D3 sources exceed capsule read grants')
    require(d['bootstrap'] == tool['script'], 'D3 bootstrap differs from frozen numerical child')
    require(d['diagnosticExtension']['sha256'] != tool['prebuiltExtension']['sha256'], 'D3 diagnostic overwrote production extension')
    if verify:
        from runtime import hash_file
        for r in rows:
            require(hash_file(r['path'], 32*1024**2) == (r['sha256'], r['byteLength']), 'D3 capsule source changed')
        f = read_freeze(d)
        training = read_record(d['trainingProjection'], 1024**2)
        require(d['trainingProjection']['sha256'] == f['training']['parameters']['trainingSha256'], 'D3 training projection differs')
        require(training['datasetSha256'] == f['cameraAuthority']['datasetSha256']
                and training['scope'] == 'generator-ground-truth-camera-conditional-appearance-holdout'
                and len(training['frames']) == 7, 'D3 train-only camera projection differs')
        require([r['displaySha256'] for r in training['frames']] == [r['sha256'] for r in f['training']['inputs']], 'D3 training image order differs')
        forbidden = {r['targetSha256'] for rows in f['evaluationTargets'].values() for r in rows}
        require(not forbidden & {r['sha256'] for r in tool.get('readFiles', [])}, 'D3 capsule grants withheld image pixels')
    return d


def read_freeze(d):
    f = closed(read_record(d['freeze'], 1024**2), FREEZE_KEYS, 'D3 frozen experiment')
    require(f['schema'] == 'forensic-spatial-d3-freeze/v1', 'D3 freeze schema differs')
    for key in ('experimentId','caseId'):
        require(isinstance(f[key], str) and UUID.fullmatch(f[key]), 'D3 frozen identity differs')
    a = closed(f['cameraAuthority'], ('authorityType','admissionId','admissionSha256','datasetId','datasetSha256'), 'D3 camera authority')
    require(a['authorityType'] == 'GENERATOR_GROUND_TRUTH', 'D3 camera authority is not generator ground truth')
    require(all(isinstance(a[k], str) and UUID.fullmatch(a[k]) for k in ('admissionId','datasetId'))
            and all(isinstance(a[k], str) and SHA.fullmatch(a[k]) for k in ('admissionSha256','datasetSha256')), 'D3 camera authority identity differs')
    t = closed(f['training'], ('inputs','parameters'), 'D3 training')
    p = closed(t['parameters'], ('policy','trainingSha256','datasetSha256'), 'D3 frozen training parameters')
    require(p['policy'] == POLICY and p['datasetSha256'] == a['datasetSha256']
            and isinstance(p['trainingSha256'], str) and SHA.fullmatch(p['trainingSha256']), 'D3 fixed training recipe differs')
    require(isinstance(t['inputs'], list) and len(t['inputs']) == 7, 'D3 requires exactly seven TRAIN image inputs')
    for i, r in enumerate(t['inputs']):
        closed(r, ('evidenceId','sha256','byteLength','role','ordinal','storage','artifactId'), 'D3 frozen training image')
        require(r['ordinal'] == i and r['role'] == 'spatial-train-image' and r['storage'] == 'derived'
                and isinstance(r['sha256'], str) and SHA.fullmatch(r['sha256'])
                and type(r['byteLength']) is int and 0 < r['byteLength'] <= 1024**2
                and UUID.fullmatch(r['evidenceId']) and UUID.fullmatch(r['artifactId']), 'D3 training image identity differs')
    require(len({r['artifactId'] for r in t['inputs']}) == 7 and len({r['sha256'] for r in t['inputs']}) == 7, 'D3 TRAIN observations repeat')
    for key in ('renderViews','evaluationTargets'): closed(f[key], ('held-out','validation'), 'D3 '+key)
    require(isinstance(f['renderPolicies'], list) and len(f['renderPolicies']) == 2, 'D3 render policy closure differs')
    policies = {r['mode']: r for r in f['renderPolicies']}
    require(set(policies) == {'held-out','validation'}, 'D3 render split differs')
    for mode, count in (('held-out',4),('validation',1)):
        views, targets = f['renderViews'][mode], f['evaluationTargets'][mode]
        require(len(views) == count and len(targets) == count
                and [v['frameId'] for v in views] == [v['frameId'] for v in targets] == policies[mode]['frameIds'], 'D3 view/target membership differs')
        require(all(v['split'] == mode and v['width'] == 512 and v['height'] == 384 for v in views)
                and all(v['masks'] == [] for v in targets), 'D3 target dimensions or masks differ')
    require(f['science']['experimentId'] == f['experimentId'] and f['science']['policy'] == POLICY
            and f['science']['cameraAuthority'] == a, 'D3 scientific criteria differ from authority')
    require(isinstance(f['sourcePins'], dict) and f['sourcePins'] and all(isinstance(v,str) and SHA.fullmatch(v) for v in f['sourcePins'].values()), 'D3 source closure differs')
    return f


def binding(value, analyzer):
    require(analyzer in STAGES, 'Analyzer is outside D3')
    keys = ('experimentId','freezeSha256','stage','repeatIndex') + (() if analyzer == 'gaussian-train' else ('checkpoint',))
    b = closed(value, keys, 'D3 execution binding')
    require(isinstance(b['experimentId'], str) and UUID.fullmatch(b['experimentId'])
            and isinstance(b['freezeSha256'], str) and SHA.fullmatch(b['freezeSha256'])
            and b['stage'] == STAGES[analyzer] and type(b['repeatIndex']) is int
            and b['repeatIndex'] in ((0,1) if analyzer == 'gaussian-train' else (0,)), 'D3 binding identity or stage differs')
    if analyzer != 'gaussian-train': require(type(b['checkpoint']) is int and b['checkpoint'] in (1000,2000), 'D3 checkpoint differs')
    return b


def authority(inventory, host):
    d = descriptor(inventory.gpu.tool); f = read_freeze(d)
    from protocol import GPU_PROFILE
    return {'schema':'forensic-spatial-d3-admission/v1','experimentId':f['experimentId'],
            'freezeSha256':d['freeze']['sha256'],'implementationSha256':inventory.implementation,
            'environmentSha256':inventory.gpu.environment,'cpuEnvironmentSha256':inventory.environment,
            'host':copy.deepcopy(host),'profile':dict(GPU_PROFILE),'scientificQualification':False}


def public_status(inventory):
    from spatial_gpu_runtime import host_fingerprint
    d = descriptor(inventory.gpu.tool)
    return {'descriptor':copy.deepcopy(d),'freeze':read_freeze(d),'admission':authority(inventory, host_fingerprint())}


def stage_key(request):
    b = request['parameters']['d3']; stage = b['stage']
    if stage == 'train': return (stage, b['repeatIndex'])
    p = request['parameters']
    mode = p['policy']['mode'] if stage == 'render' else ('held-out' if len(p['targets']) == 4 else 'validation') if stage == 'evaluate' else 'held-out'
    return (stage, b['checkpoint'], mode)


def assert_request(inventory, request, records, host):
    d = descriptor(inventory.gpu.tool, verify=True); f = read_freeze(d)
    action = request['analyzer']['id']; p = request['parameters']; b = binding(p.get('d3'), action)
    require(b['experimentId'] == f['experimentId'] and b['freezeSha256'] == d['freeze']['sha256'], 'D3 execution changed its frozen experiment')
    a = authority(inventory, host)
    expected_environment = a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256']
    require(request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == expected_environment
            and request['resources'] == resources(action), 'D3 execution revision or resource contract changed')
    previous = [r for r in records.values() if r.get('d3Context',{}).get('d3Admission',{}).get('experimentId') == f['experimentId']]
    require(all(r.get('status') == 'succeeded' and r.get('manifest',{}).get('completion') == 'complete' for r in previous), 'A D3 attempt is incomplete or stopped')
    require(not any(stage_key(r['request']) == stage_key(request) for r in previous), 'D3 stage was already attempted')
    base = {k:v for k,v in p.items() if k != 'd3'}
    if action == 'gaussian-train':
        trains = [r for r in previous if r['request']['analyzer']['id'] == action]
        require(len(trains) == b['repeatIndex'] and len(trains) < 2, 'D3 training repetition order differs')
        require(request['inputs'] == f['training']['inputs'] and base == f['training']['parameters'], 'D3 training changed fixed inputs or duration recipe')
    else:
        require(base['datasetSha256'] == f['cameraAuthority']['datasetSha256'], 'D3 dataset changed')
        parents = [r for r in previous if r['request']['parameters']['d3']['repeatIndex'] == 0]
        if action == 'spatial-render':
            mode = base['policy']['mode']
            require(base['policy'] in f['renderPolicies'] and base['views'] == f['renderViews'].get(mode), 'D3 render changed cameras or membership')
            candidates = [r for r in parents if r['request']['analyzer']['id'] == 'gaussian-train']
            require(len(candidates) == 1, 'D3 renderer lacks its original trajectory')
            output = next((o for o in candidates[0]['manifest']['outputs'] if o['basename'] == 'state-%06d.json' % b['checkpoint']), None)
            require(output is not None and output['sha256'] == base['stateSha256'], 'D3 renderer changed checkpoint identity')
            require(len(request['inputs']) == 2 and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in candidates[0]['manifest']['outputs']) for i in request['inputs']), 'D3 renderer received foreign state bytes')
        elif action == 'spatial-evaluate':
            mode = stage_key(request)[2]
            require(base['policy'] == f['evaluationPolicy'] and base['targets'] == f['evaluationTargets'][mode]
                    and base['datasetCounts'] == {'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}, 'D3 evaluation changed metrics or targets')
            candidates = [r for r in parents if stage_key(r['request']) == ('render', b['checkpoint'], mode)]
            require(len(candidates) == 1 and any(o['basename'] == 'render.json' and o['sha256'] == base['renderSha256'] for o in candidates[0]['manifest']['outputs']), 'D3 evaluation changed render parent')
            allowed = {(o['sha256'], o['byteLength']) for o in candidates[0]['manifest']['outputs']}
            targets = {r['targetSha256'] for r in base['targets']}
            require(all((i['sha256'],i['byteLength']) in allowed or i['role'] == 'spatial-eval-target' and i['sha256'] in targets for i in request['inputs']), 'D3 evaluator received foreign bytes')
        else:
            require(base['policy'] == f['consistencyPolicy'], 'D3 consistency policy changed')
            candidates = [r for r in parents if stage_key(r['request']) == ('evaluate',b['checkpoint'],'held-out')]
            require(len(candidates) == 1, 'D3 consistency lacks exact held-out evaluation')
            outputs = candidates[0]['manifest']['outputs']; reports = [o['sha256'] for o in outputs if o['basename'] == 'evaluation.json']
            require(base['evaluationSha256s'] == reports and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in outputs) for i in request['inputs']), 'D3 consistency mixed checkpoint or validation evidence')
    return {'d3Descriptor':copy.deepcopy(d),'d3Freeze':f,'d3Admission':a,'d3Binding':copy.deepcopy(b)}


def _file_facts(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        s = os.fstat(fd); require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600 and s.st_nlink == 1 and s.st_size <= 1024**2, 'D3 authority file is not private regular storage')
        raw = os.read(fd, 1024**2 + 1); after = os.fstat(fd)
        require((s.st_dev,s.st_ino,s.st_ctime_ns,s.st_size) == (after.st_dev,after.st_ino,after.st_ctime_ns,after.st_size) and len(raw) == s.st_size, 'D3 authority file changed during read')
        return raw, {'device':s.st_dev,'inode':s.st_ino,'ctimeNs':str(s.st_ctime_ns),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    finally: os.close(fd)


def _authority_bytes(context):
    # Preserve the exact frozen authority inputs as well as its public contract;
    # per-stage binding belongs to the separately retained immutable launch row.
    return canonical({k:context[k] for k in ('d3Admission','d3Descriptor','d3Freeze')}).encode()


def _authority_directory(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'D3 authority directory changed')


def persist_authority(root, context, records):
    """First authorized execute publishes one immutable contract before launch."""
    from authority_store import sync_directory
    root = pathlib.Path(root); directory = root / 'd3-execution-admissions'
    a = context['d3Admission']; name = digest(a) + '.json'; path = directory / name
    if directory.exists() or directory.is_symlink(): _authority_directory(directory)
    if not path.exists():
        require(not any(r.get('d3Context',{}).get('d3Admission') == a for r in records.values()), 'Retained D3 launch lost its authority file')
        if not directory.exists(): directory.mkdir(mode=0o700); sync_directory(root)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            remaining = memoryview(_authority_bytes(context))
            while remaining:
                written = os.write(fd, remaining)
                require(written > 0, 'D3 authority publication made no progress')
                remaining = remaining[written:]
            os.fsync(fd)
        finally: os.close(fd)
    raw, facts = _file_facts(path)
    require(raw == _authority_bytes(context), 'D3 durable authority changed')
    sync_directory(directory); sync_directory(root)
    return {'basename':name, **facts}


def verify_row(root, row):
    context = row.get('d3Context'); execution = (row.get('manifest') or {}).get('execution', {})
    d3_keys = ('d3Descriptor','d3Freeze','d3Admission','d3Binding')
    if context is None:
        require(not any(k in execution for k in d3_keys) and 'd3AuthorityFile' not in row
                and 'd3' not in row.get('request',{}).get('parameters',{}), 'D3 launch lost its authority context')
        return
    closed(context, d3_keys, 'D3 durable launch context')
    require('d1cContext' not in row and execution.get('sceneExecutionAdmission') is None
            and not any(k.startswith('d1c') for k in execution), 'D3 execution mixed historical authority')
    a = context['d3Admission']; request = row['request']; b = binding(request['parameters'].get('d3'),request['analyzer']['id'])
    require(b == context['d3Binding'] and b['experimentId'] == a['experimentId'] and b['freezeSha256'] == a['freezeSha256']
            and request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256'], 'D3 launch binding changed')
    saved = row.get('d3AuthorityFile'); require(isinstance(saved,dict) and saved.get('basename') == digest(a)+'.json', 'D3 durable authority reference missing')
    directory = pathlib.Path(root)/'d3-execution-admissions'; _authority_directory(directory)
    raw, facts = _file_facts(directory/saved['basename'])
    require(raw == _authority_bytes(context) and saved == {'basename':saved['basename'],**facts}, 'D3 authority lifetime changed')
    if row.get('manifest'):
        require(all(execution.get(k) == context[k] for k in d3_keys), 'D3 result changed frozen launch authority')
