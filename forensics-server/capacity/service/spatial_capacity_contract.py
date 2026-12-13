"""Closed capacity-only execution authority. Metadata admission is not camera qualification.

This module is installed only in the separately pinned capacity service tree. Old
D1c generation files and their reader remain untouched.
"""
import copy
import hashlib
import json
import os
import pathlib
import stat

from protocol import Refusal, SHA, UUID, canonical, closed, digest, resources

PURPOSE = 'spatial-capacity-scene/v1'
STAGES = {'gaussian-train': 'train', 'spatial-render': 'render',
          'spatial-evaluate': 'evaluate', 'scene-consistency': 'consistency'}
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'initialGaussians': 4096, 'maxGaussians': 4096, 'checkpointEvery': 500,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
FREEZE_KEYS = ('schema', 'experimentId', 'caseId', 'cameraAuthority', 'training',
               'renderPolicies', 'renderViews', 'evaluationTargets',
               'evaluationPolicy', 'consistencyPolicy', 'criteria', 'science', 'buildManifest', 'sourcePins', 'capacityLevels', 'trainingAttempts')
CAPACITY_LEVELS = [4096, 8192, 16384]
TRAINING_ATTEMPTS = [{'gaussianCount':n,'repeatIndex':r} for n,r in ((4096,0),(8192,0),(8192,1),(16384,0),(16384,1))]
RECORD_KEYS = ('path', 'sha256', 'byteLength')
TRAIN_OUTPUTS = ('capacity-observations.json', 'capacity-training.json')
RENDER_OUTPUTS = ('capacity-render.json',)


def require(ok, message):
    if not ok: raise Refusal('capacity-authority-refused', message)


def record(value, maximum=32*1024**2):
    closed(value, RECORD_KEYS, 'Capacity file record')
    require(isinstance(value['path'], str) and pathlib.Path(value['path']).is_absolute()
            and '\x00' not in value['path'], 'Capacity source path differs')
    require(isinstance(value['sha256'], str) and SHA.fullmatch(value['sha256'])
            and type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'Capacity source identity differs')
    return value


def read_record(value, maximum=32*1024**2):
    record(value, maximum)
    from runtime import hash_file, read_json
    require(hash_file(value['path'], maximum) == (value['sha256'], value['byteLength']),
            'Capacity source bytes changed')
    return read_json(value['path'], maximum)


def descriptor(tool, verify=False):
    require(tool.get('probePurpose') == PURPOSE, 'Capacity capsule purpose differs')
    d = closed(tool.get('capacity'), ('schema','oracle','bootstrap','freeze','trainingProjection','diagnosticExtension','inputs'), 'Capacity capsule')
    require(d['schema'] == 'forensic-spatial-capacity-capsule/v1', 'Capacity descriptor schema differs')
    rows = [record(d[k], 1024**2) for k in ('oracle','bootstrap','freeze','trainingProjection')]
    rows.append(record(d['diagnosticExtension']))
    require(isinstance(d['inputs'], list) and len(d['inputs']) <= 32, 'Capacity helper source bound differs')
    rows += [record(r) for r in d['inputs']]
    require(len({r['path'] for r in rows}) == len(rows), 'Capacity source paths overlap')
    available = {r['path']: r for r in tool.get('readFiles', [])}
    require(all(available.get(r['path']) == r for r in rows), 'Capacity sources exceed capsule read grants')
    require(d['bootstrap'] == tool['script'], 'Capacity bootstrap differs from frozen numerical child')
    require(d['diagnosticExtension']['sha256'] != tool['prebuiltExtension']['sha256'], 'Capacity diagnostic overwrote production extension')
    if verify:
        from runtime import hash_file
        for r in rows:
            require(hash_file(r['path'], 32*1024**2) == (r['sha256'], r['byteLength']), 'Capacity capsule source changed')
        f = read_freeze(d)
        require(f['science']['capacityDiagnosticSha256'] == d['diagnosticExtension']['sha256'] == f['buildManifest']['diagnosticExtension']['sha256'], 'Capacity diagnostic binary identity differs')
        require(f['buildManifest']['productionExtensionSha256'] == tool['prebuiltExtension']['sha256'], 'Capacity production binary identity differs')
        training = read_record(d['trainingProjection'], 1024**2)
        require(d['trainingProjection']['sha256'] == f['training']['parameters']['trainingSha256'], 'Capacity training projection differs')
        require(training['datasetSha256'] == f['cameraAuthority']['datasetSha256']
                and training['scope'] == 'generator-ground-truth-camera-conditional-appearance-holdout'
                and len(training['frames']) == 7, 'Capacity train-only camera projection differs')
        require([r['displaySha256'] for r in training['frames']] == [r['sha256'] for r in f['training']['inputs']], 'Capacity training image order differs')
        forbidden = {r['targetSha256'] for rows in f['evaluationTargets'].values() for r in rows}
        require(not forbidden & {r['sha256'] for r in tool.get('readFiles', [])}, 'Capacity capsule grants withheld image pixels')
    return d


def read_freeze(d):
    f = closed(read_record(d['freeze'], 1024**2), FREEZE_KEYS, 'Capacity frozen experiment')
    require(f['schema'] == 'forensic-spatial-capacity-freeze/v1', 'Capacity freeze schema differs')
    require(f['capacityLevels'] == CAPACITY_LEVELS and f['trainingAttempts'] == TRAINING_ATTEMPTS, 'Capacity ladder or attempt budget differs')
    for key in ('experimentId','caseId'):
        require(isinstance(f[key], str) and UUID.fullmatch(f[key]), 'Capacity frozen identity differs')
    a = closed(f['cameraAuthority'], ('authorityType','admissionId','admissionSha256','datasetId','datasetSha256'), 'Capacity camera authority')
    require(a['authorityType'] == 'GENERATOR_GROUND_TRUTH', 'Capacity camera authority is not generator ground truth')
    require(all(isinstance(a[k], str) and UUID.fullmatch(a[k]) for k in ('admissionId','datasetId'))
            and all(isinstance(a[k], str) and SHA.fullmatch(a[k]) for k in ('admissionSha256','datasetSha256')), 'Capacity camera authority identity differs')
    t = closed(f['training'], ('inputs','parameters'), 'Capacity training')
    p = closed(t['parameters'], ('policy','trainingSha256','datasetSha256'), 'Capacity frozen training parameters')
    require(p['policy'] == POLICY and p['datasetSha256'] == a['datasetSha256']
            and isinstance(p['trainingSha256'], str) and SHA.fullmatch(p['trainingSha256']), 'Capacity fixed training recipe differs')
    require(isinstance(t['inputs'], list) and len(t['inputs']) == 7, 'Capacity requires exactly seven TRAIN image inputs')
    for i, r in enumerate(t['inputs']):
        closed(r, ('evidenceId','sha256','byteLength','role','ordinal','storage','artifactId'), 'Capacity frozen training image')
        require(r['ordinal'] == i and r['role'] == 'spatial-train-image' and r['storage'] == 'derived'
                and isinstance(r['sha256'], str) and SHA.fullmatch(r['sha256'])
                and type(r['byteLength']) is int and 0 < r['byteLength'] <= 1024**2
                and UUID.fullmatch(r['evidenceId']) and UUID.fullmatch(r['artifactId']), 'Capacity training image identity differs')
    require(len({r['artifactId'] for r in t['inputs']}) == 7 and len({r['sha256'] for r in t['inputs']}) == 7, 'Capacity TRAIN observations repeat')
    for key in ('renderViews','evaluationTargets'): closed(f[key], ('held-out','validation'), 'Capacity '+key)
    require(isinstance(f['renderPolicies'], list) and len(f['renderPolicies']) == 2, 'Capacity render policy closure differs')
    policies = {r['mode']: r for r in f['renderPolicies']}
    require(set(policies) == {'held-out','validation'}, 'Capacity render split differs')
    for mode, count in (('held-out',4),('validation',1)):
        views, targets = f['renderViews'][mode], f['evaluationTargets'][mode]
        require(len(views) == count and len(targets) == count
                and [v['frameId'] for v in views] == [v['frameId'] for v in targets] == policies[mode]['frameIds'], 'Capacity view/target membership differs')
        require(all(v['split'] == mode and v['width'] == 512 and v['height'] == 384 for v in views)
                and all(v['masks'] == [] for v in targets), 'Capacity target dimensions or masks differ')
    require(f['science']['experimentId'] == f['experimentId'] and f['science']['policy'] == POLICY
            and f['science']['cameraAuthority'] == a and f['science']['capacityLevels'] == CAPACITY_LEVELS, 'Capacity scientific criteria differ from authority')
    require(isinstance(f['sourcePins'], dict) and f['sourcePins'] and all(isinstance(v,str) and SHA.fullmatch(v) for v in f['sourcePins'].values()), 'Capacity source closure differs')
    return f


def binding(value, analyzer):
    require(analyzer in STAGES, 'Analyzer is outside Capacity')
    keys = ('experimentId','freezeSha256','stage','gaussianCount','repeatIndex') + (() if analyzer == 'gaussian-train' else ('checkpoint',))
    b = closed(value, keys, 'Capacity execution binding')
    require(isinstance(b['experimentId'], str) and UUID.fullmatch(b['experimentId'])
            and isinstance(b['freezeSha256'], str) and SHA.fullmatch(b['freezeSha256'])
            and b['stage'] == STAGES[analyzer] and type(b['repeatIndex']) is int
            and b['repeatIndex'] in ((0,1) if analyzer == 'gaussian-train' else (0,)), 'Capacity binding identity or stage differs')
    require(type(b['gaussianCount']) is int and b['gaussianCount'] in CAPACITY_LEVELS and (b['gaussianCount'] != 4096 or b['repeatIndex'] == 0), 'Capacity count or repeat differs')
    if analyzer != 'gaussian-train': require(type(b['checkpoint']) is int and b['checkpoint'] == 1000, 'Capacity checkpoint differs')
    return b


def authority(inventory, host):
    d = descriptor(inventory.gpu.tool); f = read_freeze(d)
    from protocol import GPU_PROFILE
    return {'schema':'forensic-spatial-capacity-admission/v1','experimentId':f['experimentId'],
            'freezeSha256':d['freeze']['sha256'],'implementationSha256':inventory.implementation,
            'environmentSha256':inventory.gpu.environment,'cpuEnvironmentSha256':inventory.environment,
            'host':copy.deepcopy(host),'profile':dict(GPU_PROFILE),'scientificQualification':False}


def public_status(inventory):
    from spatial_gpu_runtime import host_fingerprint
    d = descriptor(inventory.gpu.tool)
    return {'descriptor':copy.deepcopy(d),'freeze':read_freeze(d),'admission':authority(inventory, host_fingerprint())}


def stage_key(request):
    b = request['parameters']['capacity']; stage = b['stage']
    if stage == 'train': return (stage, b['gaussianCount'], b['repeatIndex'])
    p = request['parameters']
    mode = p['policy']['mode'] if stage == 'render' else ('held-out' if len(p['targets']) == 4 else 'validation') if stage == 'evaluate' else 'held-out'
    return (stage, b['gaussianCount'], b['checkpoint'], mode)


def assert_request(inventory, request, records, host):
    d = descriptor(inventory.gpu.tool, verify=True); f = read_freeze(d)
    action = request['analyzer']['id']; p = request['parameters']; b = binding(p.get('capacity'), action)
    require(b['experimentId'] == f['experimentId'] and b['freezeSha256'] == d['freeze']['sha256'], 'Capacity execution changed its frozen experiment')
    a = authority(inventory, host)
    expected_environment = a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256']
    require(request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == expected_environment
            and request['resources'] == resources(action), 'Capacity execution revision or resource contract changed')
    previous = [r for r in records.values() if r.get('capacityContext',{}).get('capacityAdmission',{}).get('experimentId') == f['experimentId']]
    require(all(r.get('status') == 'succeeded' and r.get('manifest',{}).get('completion') == 'complete' for r in previous), 'A Capacity attempt is incomplete or stopped')
    require(not any(stage_key(r['request']) == stage_key(request) for r in previous), 'Capacity stage was already attempted')
    base = {k:v for k,v in p.items() if k != 'capacity'}
    if action == 'gaussian-train':
        trains = [r for r in previous if r['request']['analyzer']['id'] == action]
        require(len(trains) < len(TRAINING_ATTEMPTS) and TRAINING_ATTEMPTS[len(trains)] == {k:b[k] for k in ('gaussianCount','repeatIndex')}, 'Capacity training repetition order differs')
        expected = copy.deepcopy(f['training']['parameters'])
        expected['policy'].update(initialGaussians=b['gaussianCount'], maxGaussians=b['gaussianCount'])
        require(request['inputs'] == f['training']['inputs'] and base == expected, 'Capacity training changed fixed inputs or capacity recipe')
    else:
        require(base['datasetSha256'] == f['cameraAuthority']['datasetSha256'], 'Capacity dataset changed')
        parents = [r for r in previous if r['request']['parameters']['capacity']['repeatIndex'] == 0 and r['request']['parameters']['capacity']['gaussianCount'] == b['gaussianCount']]
        if action == 'spatial-render':
            mode = base['policy']['mode']
            require(base['policy'] in f['renderPolicies'] and base['views'] == f['renderViews'].get(mode), 'Capacity render changed cameras or membership')
            candidates = [r for r in parents if r['request']['analyzer']['id'] == 'gaussian-train']
            require(len(candidates) == 1, 'Capacity renderer lacks its original trajectory')
            output = next((o for o in candidates[0]['manifest']['outputs'] if o['basename'] == 'state-%06d.json' % b['checkpoint']), None)
            require(output is not None and output['sha256'] == base['stateSha256'], 'Capacity renderer changed checkpoint identity')
            require(len(request['inputs']) == 2 and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in candidates[0]['manifest']['outputs']) for i in request['inputs']), 'Capacity renderer received foreign state bytes')
        elif action == 'spatial-evaluate':
            mode = stage_key(request)[3]
            require(base['policy'] == f['evaluationPolicy'] and base['targets'] == f['evaluationTargets'][mode]
                    and base['datasetCounts'] == {'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}, 'Capacity evaluation changed metrics or targets')
            candidates = [r for r in parents if stage_key(r['request']) == ('render', b['gaussianCount'], b['checkpoint'], mode)]
            require(len(candidates) == 1 and any(o['basename'] == 'render.json' and o['sha256'] == base['renderSha256'] for o in candidates[0]['manifest']['outputs']), 'Capacity evaluation changed render parent')
            allowed = {(o['sha256'], o['byteLength']) for o in candidates[0]['manifest']['outputs']}
            targets = {r['targetSha256'] for r in base['targets']}
            require(all((i['sha256'],i['byteLength']) in allowed or i['role'] == 'spatial-eval-target' and i['sha256'] in targets for i in request['inputs']), 'Capacity evaluator received foreign bytes')
        else:
            require(base['policy'] == f['consistencyPolicy'], 'Capacity consistency policy changed')
            candidates = [r for r in parents if stage_key(r['request']) == ('evaluate',b['gaussianCount'],b['checkpoint'],'held-out')]
            require(len(candidates) == 1, 'Capacity consistency lacks exact held-out evaluation')
            outputs = candidates[0]['manifest']['outputs']; reports = [o['sha256'] for o in outputs if o['basename'] == 'evaluation.json']
            require(base['evaluationSha256s'] == reports and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in outputs) for i in request['inputs']), 'Capacity consistency mixed checkpoint or validation evidence')
    return {'capacityDescriptor':copy.deepcopy(d),'capacityFreeze':f,'capacityAdmission':a,'capacityBinding':copy.deepcopy(b)}


def _file_facts(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        s = os.fstat(fd); require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600 and s.st_nlink == 1 and s.st_size <= 1024**2, 'Capacity authority file is not private regular storage')
        raw = os.read(fd, 1024**2 + 1); after = os.fstat(fd)
        require((s.st_dev,s.st_ino,s.st_ctime_ns,s.st_size) == (after.st_dev,after.st_ino,after.st_ctime_ns,after.st_size) and len(raw) == s.st_size, 'Capacity authority file changed during read')
        return raw, {'device':s.st_dev,'inode':s.st_ino,'ctimeNs':str(s.st_ctime_ns),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    finally: os.close(fd)


def _authority_bytes(context):
    # Preserve the exact frozen authority inputs as well as its public contract;
    # per-stage binding belongs to the separately retained immutable launch row.
    return canonical({k:context[k] for k in ('capacityAdmission','capacityDescriptor','capacityFreeze')}).encode()


def _authority_directory(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'Capacity authority directory changed')


def persist_authority(root, context, records):
    """First authorized execute publishes one immutable contract before launch."""
    from authority_store import sync_directory
    root = pathlib.Path(root); directory = root / 'capacity-execution-admissions'
    a = context['capacityAdmission']; name = digest(a) + '.json'; path = directory / name
    if directory.exists() or directory.is_symlink(): _authority_directory(directory)
    if not path.exists():
        require(not any(r.get('capacityContext',{}).get('capacityAdmission') == a for r in records.values()), 'Retained Capacity launch lost its authority file')
        if not directory.exists(): directory.mkdir(mode=0o700); sync_directory(root)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            remaining = memoryview(_authority_bytes(context))
            while remaining:
                written = os.write(fd, remaining)
                require(written > 0, 'Capacity authority publication made no progress')
                remaining = remaining[written:]
            os.fsync(fd)
        finally: os.close(fd)
    raw, facts = _file_facts(path)
    require(raw == _authority_bytes(context), 'Capacity durable authority changed')
    sync_directory(directory); sync_directory(root)
    return {'basename':name, **facts}


def verify_row(root, row):
    context = row.get('capacityContext'); execution = (row.get('manifest') or {}).get('execution', {})
    capacity_keys = ('capacityDescriptor','capacityFreeze','capacityAdmission','capacityBinding')
    if context is None:
        require(not any(k in execution for k in capacity_keys) and 'capacityAuthorityFile' not in row
                and 'capacity' not in row.get('request',{}).get('parameters',{}), 'Capacity launch lost its authority context')
        return
    closed(context, capacity_keys, 'Capacity durable launch context')
    require('d1cContext' not in row and 'd3Context' not in row and execution.get('sceneExecutionAdmission') is None
            and not any(k.startswith(('d1c','d3')) for k in execution), 'Capacity execution mixed historical authority')
    a = context['capacityAdmission']; request = row['request']; b = binding(request['parameters'].get('capacity'),request['analyzer']['id'])
    require(b == context['capacityBinding'] and b['experimentId'] == a['experimentId'] and b['freezeSha256'] == a['freezeSha256']
            and request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256'], 'Capacity launch binding changed')
    saved = row.get('capacityAuthorityFile'); require(isinstance(saved,dict) and saved.get('basename') == digest(a)+'.json', 'Capacity durable authority reference missing')
    directory = pathlib.Path(root)/'capacity-execution-admissions'; _authority_directory(directory)
    raw, facts = _file_facts(directory/saved['basename'])
    require(raw == _authority_bytes(context) and saved == {'basename':saved['basename'],**facts}, 'Capacity authority lifetime changed')
    if row.get('manifest'):
        require(all(execution.get(k) == context[k] for k in capacity_keys), 'Capacity result changed frozen launch authority')
