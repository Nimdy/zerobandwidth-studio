"""Closed topology-only execution authority. Metadata admission is not camera qualification.

This module is installed only in the separately pinned topology service tree. Old
D1c generation files and their reader remain untouched.
"""
import copy
import hashlib
import json
import os
import pathlib
import stat

from protocol import Refusal, SHA, UUID, canonical, closed, digest, resources

PURPOSE = 'spatial-topology-scene/v1'
STAGES = {'gaussian-train': 'train', 'spatial-render': 'render',
          'spatial-evaluate': 'evaluate', 'scene-consistency': 'consistency'}
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'initialGaussians': 4096, 'maxGaussians': 4096, 'checkpointEvery': 500,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
FREEZE_KEYS = ('schema', 'experimentId', 'caseId', 'cameraAuthority', 'training',
               'renderPolicies', 'renderViews', 'evaluationTargets',
               'evaluationPolicy', 'consistencyPolicy', 'criteria', 'science', 'buildManifest', 'sourcePins', 'design', 'trainingAttempts')
TRAINING_ATTEMPTS = [{'arm':a,'repeatIndex':r} for a,r in (('fixed',0),('adaptive',0),('adaptive',1))]
RECORD_KEYS = ('path', 'sha256', 'byteLength')
TRAIN_OUTPUTS = (*('topology-window-%02d.npz' % i for i in range(10)),
                 *('topology-observations-%02d.json' % i for i in range(10)),
                 'topology-event-before.npz','topology-event-after.npz',
                 'topology-event.json','topology-training.json',
                 *('topology-probe-%d.npz' % i for i in range(7)))
RENDER_OUTPUTS = ('topology-render.json',)


def output_limit(name):
    if name.startswith('topology-probe-'): return 5*1024**2
    if name.startswith('topology-window-'): return 3*1024**2//2
    if name.startswith('topology-observations-'): return 2*1024**2
    if name in ('topology-event-before.npz','topology-event-after.npz'): return 3*1024**2
    return 1024**2


def require(ok, message):
    if not ok: raise Refusal('topology-authority-refused', message)


def record(value, maximum=32*1024**2):
    closed(value, RECORD_KEYS, 'Topology file record')
    require(isinstance(value['path'], str) and pathlib.Path(value['path']).is_absolute()
            and '\x00' not in value['path'], 'Topology source path differs')
    require(isinstance(value['sha256'], str) and SHA.fullmatch(value['sha256'])
            and type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'Topology source identity differs')
    return value


def read_record(value, maximum=32*1024**2):
    record(value, maximum)
    from runtime import hash_file, read_json
    require(hash_file(value['path'], maximum) == (value['sha256'], value['byteLength']),
            'Topology source bytes changed')
    return read_json(value['path'], maximum)


def descriptor(tool, verify=False):
    require(tool.get('probePurpose') == PURPOSE, 'Topology capsule purpose differs')
    d = closed(tool.get('topology'), ('schema','oracle','bootstrap','freeze','trainingProjection','diagnosticExtension','inputs'), 'Topology capsule')
    require(d['schema'] == 'forensic-spatial-topology-capsule/v1', 'Topology descriptor schema differs')
    rows = [record(d[k], 1024**2) for k in ('oracle','bootstrap','freeze','trainingProjection')]
    rows.append(record(d['diagnosticExtension']))
    require(isinstance(d['inputs'], list) and len(d['inputs']) <= 32, 'Topology helper source bound differs')
    rows += [record(r) for r in d['inputs']]
    require(len({r['path'] for r in rows}) == len(rows), 'Topology source paths overlap')
    available = {r['path']: r for r in tool.get('readFiles', [])}
    require(all(available.get(r['path']) == r for r in rows), 'Topology sources exceed capsule read grants')
    require(d['bootstrap'] == tool['script'], 'Topology bootstrap differs from frozen numerical child')
    require(d['diagnosticExtension']['sha256'] != tool['prebuiltExtension']['sha256'], 'Topology diagnostic overwrote production extension')
    if verify:
        from runtime import hash_file
        for r in rows:
            require(hash_file(r['path'], 32*1024**2) == (r['sha256'], r['byteLength']), 'Topology capsule source changed')
        f = read_freeze(d)
        require(f['science']['topologyDiagnosticSha256'] == d['diagnosticExtension']['sha256'] == f['buildManifest']['diagnosticExtension']['sha256'], 'Topology diagnostic binary identity differs')
        require(f['buildManifest']['productionExtensionSha256'] == tool['prebuiltExtension']['sha256'], 'Topology production binary identity differs')
        training = read_record(d['trainingProjection'], 1024**2)
        require(d['trainingProjection']['sha256'] == f['training']['parameters']['trainingSha256'], 'Topology training projection differs')
        require(training['datasetSha256'] == f['cameraAuthority']['datasetSha256']
                and training['scope'] == 'generator-ground-truth-camera-conditional-appearance-holdout'
                and len(training['frames']) == 7, 'Topology train-only camera projection differs')
        require([r['displaySha256'] for r in training['frames']] == [r['sha256'] for r in f['training']['inputs']], 'Topology training image order differs')
        forbidden = {r['targetSha256'] for rows in f['evaluationTargets'].values() for r in rows}
        require(not forbidden & {r['sha256'] for r in tool.get('readFiles', [])}, 'Topology capsule grants withheld image pixels')
    return d


def read_freeze(d):
    f = closed(read_record(d['freeze'], 1024**2), FREEZE_KEYS, 'Topology frozen experiment')
    require(f['schema'] == 'forensic-spatial-topology-freeze/v1', 'Topology freeze schema differs')
    require(f['trainingAttempts'] == TRAINING_ATTEMPTS, 'Topology attempt budget differs')
    design = closed(f['design'], ('designId','designSha256','reportSha256'), 'Topology design')
    require(design == {'designId':'f5-topology-fixed4096-one128-event500-20261003',
            'designSha256':'7183180745ad628e548e49c81bf95ee39a604e3868d017a9e346dba6fc49490a',
            'reportSha256':'72585741b63474ff4eb28c074b41fd383ca3dfb6e4db1e3d37d39728d2112a74'}, 'Topology approved design differs')
    for key in ('experimentId','caseId'):
        require(isinstance(f[key], str) and UUID.fullmatch(f[key]), 'Topology frozen identity differs')
    a = closed(f['cameraAuthority'], ('authorityType','admissionId','admissionSha256','datasetId','datasetSha256'), 'Topology camera authority')
    require(a['authorityType'] == 'GENERATOR_GROUND_TRUTH', 'Topology camera authority is not generator ground truth')
    require(all(isinstance(a[k], str) and UUID.fullmatch(a[k]) for k in ('admissionId','datasetId'))
            and all(isinstance(a[k], str) and SHA.fullmatch(a[k]) for k in ('admissionSha256','datasetSha256')), 'Topology camera authority identity differs')
    t = closed(f['training'], ('inputs','parameters'), 'Topology training')
    p = closed(t['parameters'], ('policy','trainingSha256','datasetSha256'), 'Topology frozen training parameters')
    require(p['policy'] == POLICY and p['datasetSha256'] == a['datasetSha256']
            and isinstance(p['trainingSha256'], str) and SHA.fullmatch(p['trainingSha256']), 'Topology fixed training recipe differs')
    require(isinstance(t['inputs'], list) and len(t['inputs']) == 7, 'Topology requires exactly seven TRAIN image inputs')
    for i, r in enumerate(t['inputs']):
        closed(r, ('evidenceId','sha256','byteLength','role','ordinal','storage','artifactId'), 'Topology frozen training image')
        require(r['ordinal'] == i and r['role'] == 'spatial-train-image' and r['storage'] == 'derived'
                and isinstance(r['sha256'], str) and SHA.fullmatch(r['sha256'])
                and type(r['byteLength']) is int and 0 < r['byteLength'] <= 1024**2
                and UUID.fullmatch(r['evidenceId']) and UUID.fullmatch(r['artifactId']), 'Topology training image identity differs')
    require(len({r['artifactId'] for r in t['inputs']}) == 7 and len({r['sha256'] for r in t['inputs']}) == 7, 'Topology TRAIN observations repeat')
    for key in ('renderViews','evaluationTargets'): closed(f[key], ('held-out','validation'), 'Topology '+key)
    require(isinstance(f['renderPolicies'], list) and len(f['renderPolicies']) == 2, 'Topology render policy closure differs')
    policies = {r['mode']: r for r in f['renderPolicies']}
    require(set(policies) == {'held-out','validation'}, 'Topology render split differs')
    for mode, count in (('held-out',4),('validation',1)):
        views, targets = f['renderViews'][mode], f['evaluationTargets'][mode]
        require(len(views) == count and len(targets) == count
                and [v['frameId'] for v in views] == [v['frameId'] for v in targets] == policies[mode]['frameIds'], 'Topology view/target membership differs')
        require(all(v['split'] == mode and v['width'] == 512 and v['height'] == 384 for v in views)
                and all(v['masks'] == [] for v in targets), 'Topology target dimensions or masks differ')
    require(f['science']['experimentId'] == f['experimentId'] and f['science']['policy'] == POLICY
            and f['science']['cameraAuthority'] == a and f['science']['schema'] == 'forensic-spatial-topology-science/v1', 'Topology scientific criteria differ from authority')
    require(isinstance(f['sourcePins'], dict) and f['sourcePins'] and all(isinstance(v,str) and SHA.fullmatch(v) for v in f['sourcePins'].values()), 'Topology source closure differs')
    return f


def binding(value, analyzer):
    require(analyzer in STAGES, 'Analyzer is outside Topology')
    keys = ('experimentId','freezeSha256','stage','arm','repeatIndex','controlPrefixSha256') + (() if analyzer == 'gaussian-train' else ('checkpoint',))
    b = closed(value, keys, 'Topology execution binding')
    require(isinstance(b['experimentId'], str) and UUID.fullmatch(b['experimentId'])
            and isinstance(b['freezeSha256'], str) and SHA.fullmatch(b['freezeSha256'])
            and b['stage'] == STAGES[analyzer] and type(b['repeatIndex']) is int
            and b['repeatIndex'] in (0,1), 'Topology binding identity or stage differs')
    require({'arm':b['arm'],'repeatIndex':b['repeatIndex']} in TRAINING_ATTEMPTS, 'Topology arm or repeat differs')
    require(b['controlPrefixSha256'] is None if b['arm'] == 'fixed' else isinstance(b['controlPrefixSha256'],str) and SHA.fullmatch(b['controlPrefixSha256']), 'Topology control prefix differs')
    if analyzer != 'gaussian-train': require(type(b['checkpoint']) is int and b['checkpoint'] == 1000, 'Topology checkpoint differs')
    return b


def authority(inventory, host):
    d = descriptor(inventory.gpu.tool); f = read_freeze(d)
    from protocol import GPU_PROFILE
    return {'schema':'forensic-spatial-topology-admission/v1','experimentId':f['experimentId'],
            'freezeSha256':d['freeze']['sha256'],'implementationSha256':inventory.implementation,
            'environmentSha256':inventory.gpu.environment,'cpuEnvironmentSha256':inventory.environment,
            'host':copy.deepcopy(host),'profile':dict(GPU_PROFILE),'scientificQualification':False}


def public_status(inventory):
    from spatial_gpu_runtime import host_fingerprint
    d = descriptor(inventory.gpu.tool)
    return {'descriptor':copy.deepcopy(d),'freeze':read_freeze(d),'admission':authority(inventory, host_fingerprint())}


def stage_key(request):
    b = request['parameters']['topology']; stage = b['stage']
    if stage == 'train': return (stage, b['arm'], b['repeatIndex'])
    p = request['parameters']
    mode = p['policy']['mode'] if stage == 'render' else ('held-out' if len(p['targets']) == 4 else 'validation') if stage == 'evaluate' else 'held-out'
    return (stage, b['arm'], b['repeatIndex'], b['checkpoint'], mode)


def control_prefix(root, previous, freeze, descriptor):
    """Read the unique completed C0 bytes; a caller's digest is not authority."""
    candidates = [r for r in previous if stage_key(r['request']) == ('train','fixed',0)]
    require(root is not None and len(candidates) == 1, 'Topology lacks its sole completed fixed control')
    row = candidates[0]
    require(row['topologyContext']['topologyFreeze'] == freeze
            and row['topologyContext']['topologyDescriptor'] == descriptor,
            'Topology control belongs to another frozen authority')
    outputs = row['manifest']['outputs']
    def read_output(name, maximum):
        matches = [o for o in outputs if o['basename'] == name]
        require(len(matches) == 1, 'Topology control output is missing or repeated: '+name)
        rec = matches[0]
        return read_record({'path':str(pathlib.Path(root)/'scratch'/row['attemptId']/'outputs'/name),
                            'sha256':rec['sha256'],'byteLength':rec['byteLength']},maximum),rec
    report,_ = read_output('topology-training.json',1024**2)
    expected = {'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':row['request']['parameters']}
    require(report.get('schema') == 'forensic-spatial-topology-training/v1'
            and report.get('success') is True and report.get('scientificQualification') is False
            and report.get('request') == expected and report.get('requestCanonicalSha256') == digest(expected)
            and report.get('cameraAuthority') == freeze['cameraAuthority'], 'Topology fixed control report changed its request or camera authority')
    prefix = report.get('controlPrefixSha256')
    require(isinstance(prefix,str) and SHA.fullmatch(prefix), 'Topology fixed control prefix is missing')
    event, event_rec = read_output('topology-event.json',1024**2)
    event_ref = (report.get('event') or {}).get('report') or {}
    require(event_ref.get('basename') == 'topology-event.json' and event_ref.get('sha256') == event_rec['sha256']
            and event_ref.get('byteLength') == event_rec['byteLength'], 'Topology fixed control event bytes are not report-bound')
    material = event.get('controlPrefixMaterial')
    require(isinstance(material,dict) and material.get('schema') == 'forensic-spatial-topology-control-prefix/v1'
            and digest(material) == prefix, 'Topology fixed control prefix does not bind its event material')
    return prefix


def assert_request(inventory, request, records, host, root=None):
    d = descriptor(inventory.gpu.tool, verify=True); f = read_freeze(d)
    action = request['analyzer']['id']; p = request['parameters']; b = binding(p.get('topology'), action)
    require(b['experimentId'] == f['experimentId'] and b['freezeSha256'] == d['freeze']['sha256'], 'Topology execution changed its frozen experiment')
    a = authority(inventory, host)
    expected_environment = a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256']
    require(request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == expected_environment
            and request['resources'] == resources(action), 'Topology execution revision or resource contract changed')
    previous = [r for r in records.values() if r.get('topologyContext',{}).get('topologyAdmission',{}).get('experimentId') == f['experimentId']]
    require(all(r.get('status') == 'succeeded' and r.get('manifest',{}).get('completion') == 'complete' for r in previous), 'A Topology attempt is incomplete or stopped')
    require(all(r['topologyContext']['topologyAdmission'] == a for r in previous), 'Topology attempt belongs to another execution generation')
    require(not any(stage_key(r['request']) == stage_key(request) for r in previous), 'Topology stage was already attempted')
    if b['arm'] == 'adaptive':
        require(b['controlPrefixSha256'] == control_prefix(root,previous,f,d), 'Topology request spoofed the completed control prefix')
    base = {k:v for k,v in p.items() if k != 'topology'}
    if action == 'gaussian-train':
        trains = [r for r in previous if r['request']['analyzer']['id'] == action]
        require(len(trains) < len(TRAINING_ATTEMPTS) and TRAINING_ATTEMPTS[len(trains)] == {k:b[k] for k in ('arm','repeatIndex')}, 'Topology training repetition order differs')
        expected = copy.deepcopy(f['training']['parameters'])
        require(request['inputs'] == f['training']['inputs'] and base == expected, 'Topology training changed fixed inputs or recipe')
    else:
        require(base['datasetSha256'] == f['cameraAuthority']['datasetSha256'], 'Topology dataset changed')
        parents = [r for r in previous if all(r['request']['parameters']['topology'][k] == b[k] for k in ('arm','repeatIndex','controlPrefixSha256'))]
        if action == 'spatial-render':
            mode = base['policy']['mode']
            require(base['policy'] in f['renderPolicies'] and base['views'] == f['renderViews'].get(mode), 'Topology render changed cameras or membership')
            candidates = [r for r in parents if r['request']['analyzer']['id'] == 'gaussian-train']
            require(len(candidates) == 1, 'Topology renderer lacks its original trajectory')
            output = next((o for o in candidates[0]['manifest']['outputs'] if o['basename'] == 'state-%06d.json' % b['checkpoint']), None)
            require(output is not None and output['sha256'] == base['stateSha256'], 'Topology renderer changed checkpoint identity')
            require(len(request['inputs']) == 2 and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in candidates[0]['manifest']['outputs']) for i in request['inputs']), 'Topology renderer received foreign state bytes')
        elif action == 'spatial-evaluate':
            mode = stage_key(request)[4]
            require(base['policy'] == f['evaluationPolicy'] and base['targets'] == f['evaluationTargets'][mode]
                    and base['datasetCounts'] == {'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}, 'Topology evaluation changed metrics or targets')
            candidates = [r for r in parents if stage_key(r['request']) == ('render', b['arm'], b['repeatIndex'], b['checkpoint'], mode)]
            require(len(candidates) == 1 and any(o['basename'] == 'render.json' and o['sha256'] == base['renderSha256'] for o in candidates[0]['manifest']['outputs']), 'Topology evaluation changed render parent')
            allowed = {(o['sha256'], o['byteLength']) for o in candidates[0]['manifest']['outputs']}
            targets = {r['targetSha256'] for r in base['targets']}
            require(all((i['sha256'],i['byteLength']) in allowed or i['role'] == 'spatial-eval-target' and i['sha256'] in targets for i in request['inputs']), 'Topology evaluator received foreign bytes')
        else:
            require(base['policy'] == f['consistencyPolicy'], 'Topology consistency policy changed')
            candidates = [r for r in parents if stage_key(r['request']) == ('evaluate',b['arm'],b['repeatIndex'],b['checkpoint'],'held-out')]
            require(len(candidates) == 1, 'Topology consistency lacks exact held-out evaluation')
            outputs = candidates[0]['manifest']['outputs']; reports = [o['sha256'] for o in outputs if o['basename'] == 'evaluation.json']
            require(base['evaluationSha256s'] == reports and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in outputs) for i in request['inputs']), 'Topology consistency mixed checkpoint or validation evidence')
    return {'topologyDescriptor':copy.deepcopy(d),'topologyFreeze':f,'topologyAdmission':a,'topologyBinding':copy.deepcopy(b)}


def _file_facts(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        s = os.fstat(fd); require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600 and s.st_nlink == 1 and s.st_size <= 1024**2, 'Topology authority file is not private regular storage')
        raw = os.read(fd, 1024**2 + 1); after = os.fstat(fd)
        require((s.st_dev,s.st_ino,s.st_ctime_ns,s.st_size) == (after.st_dev,after.st_ino,after.st_ctime_ns,after.st_size) and len(raw) == s.st_size, 'Topology authority file changed during read')
        return raw, {'device':s.st_dev,'inode':s.st_ino,'ctimeNs':str(s.st_ctime_ns),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    finally: os.close(fd)


def _authority_bytes(context):
    # Preserve the exact frozen authority inputs as well as its public contract;
    # per-stage binding belongs to the separately retained immutable launch row.
    return canonical({k:context[k] for k in ('topologyAdmission','topologyDescriptor','topologyFreeze')}).encode()


def _authority_directory(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'Topology authority directory changed')


def persist_authority(root, context, records):
    """First authorized execute publishes one immutable contract before launch."""
    from authority_store import sync_directory
    root = pathlib.Path(root); directory = root / 'topology-execution-admissions'
    a = context['topologyAdmission']; name = digest(a) + '.json'; path = directory / name
    if directory.exists() or directory.is_symlink(): _authority_directory(directory)
    if not path.exists():
        require(not any(r.get('topologyContext',{}).get('topologyAdmission') == a for r in records.values()), 'Retained Topology launch lost its authority file')
        if not directory.exists(): directory.mkdir(mode=0o700); sync_directory(root)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            remaining = memoryview(_authority_bytes(context))
            while remaining:
                written = os.write(fd, remaining)
                require(written > 0, 'Topology authority publication made no progress')
                remaining = remaining[written:]
            os.fsync(fd)
        finally: os.close(fd)
    raw, facts = _file_facts(path)
    require(raw == _authority_bytes(context), 'Topology durable authority changed')
    sync_directory(directory); sync_directory(root)
    return {'basename':name, **facts}


def verify_row(root, row):
    context = row.get('topologyContext'); execution = (row.get('manifest') or {}).get('execution', {})
    topology_keys = ('topologyDescriptor','topologyFreeze','topologyAdmission','topologyBinding')
    if context is None:
        require(not any(k in execution for k in topology_keys) and 'topologyAuthorityFile' not in row
                and 'topology' not in row.get('request',{}).get('parameters',{}), 'Topology launch lost its authority context')
        return
    closed(context, topology_keys, 'Topology durable launch context')
    require('d1cContext' not in row and 'd3Context' not in row and 'capacityContext' not in row and 'sceneExecutionAdmission' not in execution
            and not any(k.startswith(('d1c','d3','capacity')) for k in execution), 'Topology execution mixed historical authority')
    a = context['topologyAdmission']; request = row['request']; b = binding(request['parameters'].get('topology'),request['analyzer']['id'])
    require(b == context['topologyBinding'] and b['experimentId'] == a['experimentId'] and b['freezeSha256'] == a['freezeSha256']
            and request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256'], 'Topology launch binding changed')
    saved = row.get('topologyAuthorityFile'); require(isinstance(saved,dict) and saved.get('basename') == digest(a)+'.json', 'Topology durable authority reference missing')
    directory = pathlib.Path(root)/'topology-execution-admissions'; _authority_directory(directory)
    raw, facts = _file_facts(directory/saved['basename'])
    require(raw == _authority_bytes(context) and saved == {'basename':saved['basename'],**facts}, 'Topology authority lifetime changed')
    if row.get('manifest'):
        require(all(execution.get(k) == context[k] for k in topology_keys), 'Topology result changed frozen launch authority')
