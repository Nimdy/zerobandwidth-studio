"""Closed oracle_orient-only execution authority. Metadata admission is not camera qualification.

This module is installed only in the separately pinned oracle_orient service tree. Old
D1c generation files and their reader remain untouched.
"""
import copy
import hashlib
import json
import os
import pathlib
import stat

from protocol import Refusal, SHA, UUID, canonical, closed, digest, resources

PURPOSE = 'spatial-oracle-orient-scene/v1'
EXPERIMENT_ID = 'a4108f97-8309-459f-8d55-7940306f9b68'
GENERATION_IDS = frozenset(('2975fe0d-80c5-4bee-bce4-b6d7162edd0f',
                           'dd78049e-9100-452b-b3c6-dbebffd7e95d',
                           '0b9c1631-4614-4be9-b272-12a77332eca8'))
STAGES = {'oracle-orient-validate':'preflight','gaussian-train': 'train', 'spatial-render': 'render',
          'spatial-evaluate': 'evaluate', 'scene-consistency': 'consistency'}
POLICY = {'version': 'gaussian-train-policy/v1', 'seed': 7, 'iterations': 1000,
          'initialGaussians': 4096, 'maxGaussians': 4096, 'checkpointEvery': 500,
          'learningRate': .005, 'shDegree': 0, 'densification': 'disabled-v1'}
FREEZE_KEYS = ('schema', 'experimentId', 'executionGenerationId', 'caseId', 'cameraAuthority', 'geometryAuthority', 'preflightAttempts', 'training',
               'renderPolicies', 'renderViews', 'evaluationTargets',
               'evaluationPolicy', 'consistencyPolicy', 'criteria', 'science', 'buildManifest', 'sourcePins', 'design', 'trainingAttempts')
TRAINING_ATTEMPTS = [{'arm':a,'repeatIndex':r} for a,r in (('control',0),('orient',0),('orient',1))]
RECORD_KEYS = ('path', 'sha256', 'byteLength')
PREFLIGHT_ATTEMPTS = [{'arm': 'orient','repeatIndex':i} for i in range(2)]
AUTHORITY='ORACLE_SYNTHETIC_DIAGNOSTIC'
LABEL='ORACLE / PRIVILEGED DIAGNOSTIC'
WITNESS_OUTPUTS=('oracle-orient-witness.json','oracle-orient-arrays.npz')
PREFLIGHT_OUTPUTS=(*WITNESS_OUTPUTS,'oracle-orient-preflight.json')
TRAIN_OUTPUTS=(*('oracle-orient-observations-%02d.json'%i for i in range(10)),*WITNESS_OUTPUTS,'oracle-orient-training.json')
RENDER_OUTPUTS=('oracle-orient-render.json',)
ENVELOPE_KEYS=('oracleOrientDescriptor','oracleOrientFreeze','oracleOrientAdmission','oracleOrientBinding')
PROJECTION_KEYS=('schema','experimentId','executionGenerationId','caseId','freezeSha256','design','cameraAuthority','geometryAuthority','training','science','buildManifest')


def output_limit(name):
    if name=='oracle-orient-witness.json':return 6*1024**2
    if name=='oracle-orient-arrays.npz':return 4*1024**2
    if name.startswith('oracle-orient-observations-'):return 2*1024**2
    return 1024**2


def require(ok, message):
    if not ok: raise Refusal('oracle_orient-authority-refused', message)


def generation_identity(f):
    """Explicit sibling identities; no latest-generation or path-based selection."""
    require(isinstance(f, dict) and f.get('experimentId') == EXPERIMENT_ID
            and isinstance(f.get('executionGenerationId'), str) and f['executionGenerationId'] in GENERATION_IDS,
            'Oracle initialization generation is outside the approved experiment')
    build = f.get('buildManifest')
    e = build.get('executionBinding') if isinstance(build, dict) else None
    require(isinstance(e, dict) and e.get('schema') == 'forensic-spatial-oracle-orient-execution-binding/v1'
            and e.get('scientificExperimentId') == f['experimentId']
            and e.get('executionGenerationId') == f['executionGenerationId']
            and isinstance(e.get('implementationSha256'), str) and SHA.fullmatch(e['implementationSha256']),
            'Oracle initialization build generation identity differs')
    return e


def record(value, maximum=32*1024**2):
    closed(value, RECORD_KEYS, 'Oracle initialization file record')
    require(isinstance(value['path'], str) and pathlib.Path(value['path']).is_absolute()
            and '\x00' not in value['path'], 'Oracle initialization source path differs')
    require(isinstance(value['sha256'], str) and SHA.fullmatch(value['sha256'])
            and type(value['byteLength']) is int and 0 < value['byteLength'] <= maximum,
            'Oracle initialization source identity differs')
    return value


def read_record(value, maximum=32*1024**2):
    record(value, maximum)
    from runtime import hash_file, read_json
    require(hash_file(value['path'], maximum) == (value['sha256'], value['byteLength']),
            'Oracle initialization source bytes changed')
    return read_json(value['path'], maximum)


def stage_projection(d,f=None):
    f=read_freeze(d) if f is None else f
    p=closed(read_record(d['stageProjection'],1024**2),PROJECTION_KEYS,'Oracle TRAIN stage projection')
    expected={'schema':'forensic-spatial-oracle-orient-stage-projection/v1','freezeSha256':d['freeze']['sha256'],**{k:f[k] for k in PROJECTION_KEYS if k not in ('schema','freezeSha256')}}
    require(p==expected,'Oracle stage projection does not match controller freeze')
    forbidden={r['targetSha256'] for rs in f['evaluationTargets'].values() for r in rs}|{v['frameId'] for rs in f['renderViews'].values() for v in rs}
    def scan(v):
        if isinstance(v,dict):
            require(not set(v)&{'renderViews','evaluationTargets','renderPolicies','roi','heldOutViews','validationViews'},'TRAIN projection carries evaluation metadata')
            for x in v.values():scan(x)
        elif isinstance(v,list):
            for x in v:scan(x)
        elif isinstance(v,str):require(v not in forbidden,'TRAIN projection carries withheld identity')
    scan(p);return p


def deny_study_metadata(tool,d,f):
    """Inherited private JSON manifests are not source-code grants."""
    from runtime import read_json
    forbidden={d['freeze']['sha256'],d['geometryProjection']['sha256'],f['geometryAuthority']['sceneSha256']}
    forbidden|={r['targetSha256'] for rows in f['evaluationTargets'].values() for r in rows}
    for rec in tool.get('readFiles',[]):
        require(rec['sha256'] not in forbidden,'Candidate base grants contain study/geometry/withheld bytes')
        if pathlib.Path(rec['path']).suffix=='.json' and rec['path']!=d['stageProjection']['path'] and rec['byteLength']<=4*1024**2:
            value=read_json(rec['path'],4*1024**2)
            def scan(v):
                if isinstance(v,dict):
                    require(not set(v)&{'renderViews','evaluationTargets','heldOutViews','validationViews','orderedSurfaces'},'Inherited JSON study metadata entered candidate grants')
                    for child in v.values():scan(child)
                elif isinstance(v,list):
                    for child in v:scan(child)
            scan(value)


def descriptor(tool,verify=False):
    require(tool.get('probePurpose')==PURPOSE,'Oracle capsule purpose differs')
    d=closed(tool.get('oracleOrient'),('schema','oracle','bootstrap','freeze','trainingProjection','stageProjection','geometryProjection','diagnosticExtension','inputs'),'Oracle controller descriptor')
    require(d['schema']=='forensic-spatial-oracle-orient-capsule/v1','Oracle descriptor schema differs')
    named=[record(d[k],1024**2) for k in ('oracle','bootstrap','freeze','trainingProjection','stageProjection','geometryProjection')]+[record(d['diagnosticExtension'])]
    require(isinstance(d['inputs'],list) and len(d['inputs'])<=32,'Oracle helper count differs')
    rows=named+[record(r) for r in d['inputs']]
    require(len({r['path'] for r in rows})==len(rows),'Oracle source paths overlap')
    available={r['path']:r for r in tool.get('readFiles',[])}
    require(all(available.get(r['path'])==r for r in [d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension')]+d['inputs']),'Oracle sources exceed base grants')
    for key in ('freeze','geometryProjection'):
        require(d[key]['path'] not in available,'Controller-only record entered base read grant')
        require(not any(pathlib.Path(p)==pathlib.Path(d[key]['path']) or pathlib.Path(p) in pathlib.Path(d[key]['path']).parents for p in tool.get('readDirs',[])),'Controller-only record entered directory grant')
    require(d['bootstrap']==tool['script'] and d['diagnosticExtension']['sha256']!=tool['prebuiltExtension']['sha256'],'Oracle bootstrap/native identities differ')
    if verify:
        from runtime import hash_file
        for r in rows:require(hash_file(r['path'],32*1024**2)==(r['sha256'],r['byteLength']),'Oracle capsule source changed')
        f=read_freeze(d);stage_projection(d,f);deny_study_metadata(tool,d,f)
        require(f['science']['oracleOrientDiagnosticSha256']==d['diagnosticExtension']['sha256']==f['buildManifest']['diagnosticExtension']['sha256'],'Oracle reducer identity differs')
        require(f['buildManifest']['productionExtensionSha256']==tool['prebuiltExtension']['sha256'],'Oracle production native identity differs')
        train=read_record(d['trainingProjection'],1024**2)
        require(train['datasetSha256']==f['cameraAuthority']['datasetSha256'] and train['scope']=='generator-ground-truth-camera-conditional-appearance-holdout' and len(train['frames'])==7 and [r['displaySha256'] for r in train['frames']]==[r['sha256'] for r in f['training']['inputs']],'Oracle TRAIN camera projection differs')
        forbidden={r['targetSha256'] for rs in f['evaluationTargets'].values() for r in rs}
        require(not forbidden&{r['sha256'] for r in tool.get('readFiles',[])},'Oracle capsule grants withheld pixels')
    return d


def privileged(b):return b['arm'] in ('control','orient') and b['stage'] in ('preflight','train')


def candidate_descriptor(d,b):
    return {'schema':'forensic-spatial-oracle-orient-candidate/v1','freezeSha256':d['freeze']['sha256'],**{k:copy.deepcopy(d[k]) for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension','inputs')},'geometryProjection':copy.deepcopy(d['geometryProjection']) if privileged(b) else None}


def scoped_tool(tool,b):
    d=descriptor(tool,verify=True);result=copy.deepcopy(tool)
    if privileged(b):result['readFiles'].append(copy.deepcopy(d['geometryProjection']))
    return result


def read_freeze(d):
    f = closed(read_record(d['freeze'], 1024**2), FREEZE_KEYS, 'Oracle initialization frozen experiment')
    require(f['schema'] == 'forensic-spatial-oracle-orient-freeze/v1', 'Oracle initialization freeze schema differs')
    require(f['trainingAttempts'] == TRAINING_ATTEMPTS and f['preflightAttempts']==PREFLIGHT_ATTEMPTS, 'Oracle initialization attempt budget differs')
    design = closed(f['design'], ('designId','designSha256','reportSha256'), 'Oracle initialization design')
    require(design == {'designId':'f5-oracle-orient-surface-normal-20261004',
            'designSha256':'6bd4cbe93f23f811604083970fdba6ba86df0dcc93af0c6a3ac8fec3b7eb64cc',
            'reportSha256':'34dae6077a243b2babeb25654c86f27da6cf76898df7b36097e320c9bb033c1c'}, 'Oracle initialization approved design differs')
    for key in ('experimentId','executionGenerationId','caseId'):
        require(isinstance(f[key], str) and UUID.fullmatch(f[key]), 'Oracle initialization frozen identity differs')
    generation_identity(f)
    a = closed(f['cameraAuthority'], ('authorityType','admissionId','admissionSha256','datasetId','datasetSha256'), 'Oracle initialization camera authority')
    require(a['authorityType'] == 'GENERATOR_GROUND_TRUTH', 'Oracle initialization camera authority is not generator ground truth')
    require(all(isinstance(a[k], str) and UUID.fullmatch(a[k]) for k in ('admissionId','datasetId'))
            and all(isinstance(a[k], str) and SHA.fullmatch(a[k]) for k in ('admissionSha256','datasetSha256')), 'Oracle initialization camera authority identity differs')
    g=closed(f['geometryAuthority'],('authorityType','qualificationId','fixtureId','sceneSha256','projectionSha256','projectionByteLength'),'Oracle geometry authority')
    require(g['authorityType']==AUTHORITY and g['qualificationId']=='controlled-arc-d2/20261002' and g['fixtureId']=='7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118' and g['sceneSha256']=='6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5' and (g['projectionSha256'],g['projectionByteLength'])==(d['geometryProjection']['sha256'],d['geometryProjection']['byteLength']),'Oracle geometry lineage differs')
    t = closed(f['training'], ('inputs','parameters'), 'Oracle initialization training')
    p = closed(t['parameters'], ('policy','trainingSha256','datasetSha256'), 'Oracle initialization frozen training parameters')
    require(p['policy'] == POLICY and p['datasetSha256'] == a['datasetSha256']
            and isinstance(p['trainingSha256'], str) and SHA.fullmatch(p['trainingSha256']), 'Oracle initialization fixed training recipe differs')
    require(isinstance(t['inputs'], list) and len(t['inputs']) == 7, 'Oracle initialization requires exactly seven TRAIN image inputs')
    for i, r in enumerate(t['inputs']):
        closed(r, ('evidenceId','sha256','byteLength','role','ordinal','storage','artifactId'), 'Oracle initialization frozen training image')
        require(r['ordinal'] == i and r['role'] == 'spatial-train-image' and r['storage'] == 'derived'
                and isinstance(r['sha256'], str) and SHA.fullmatch(r['sha256'])
                and type(r['byteLength']) is int and 0 < r['byteLength'] <= 1024**2
                and UUID.fullmatch(r['evidenceId']) and UUID.fullmatch(r['artifactId']), 'Oracle initialization training image identity differs')
    require(len({r['artifactId'] for r in t['inputs']}) == 7 and len({r['sha256'] for r in t['inputs']}) == 7, 'Oracle initialization TRAIN observations repeat')
    for key in ('renderViews','evaluationTargets'): closed(f[key], ('held-out','validation'), 'Oracle initialization '+key)
    require(isinstance(f['renderPolicies'], list) and len(f['renderPolicies']) == 2, 'Oracle initialization render policy closure differs')
    policies = {r['mode']: r for r in f['renderPolicies']}
    require(set(policies) == {'held-out','validation'}, 'Oracle initialization render split differs')
    for mode, count in (('held-out',4),('validation',1)):
        views, targets = f['renderViews'][mode], f['evaluationTargets'][mode]
        require(len(views) == count and len(targets) == count
                and [v['frameId'] for v in views] == [v['frameId'] for v in targets] == policies[mode]['frameIds'], 'Oracle initialization view/target membership differs')
        require(all(v['split'] == mode and v['width'] == 512 and v['height'] == 384 for v in views)
                and all(v['masks'] == [] for v in targets), 'Oracle initialization target dimensions or masks differ')
    require(f['science']['experimentId'] == f['experimentId'] and f['science']['policy'] == POLICY
            and f['science']['cameraAuthority'] == a and f['science']['schema'] == 'forensic-spatial-oracle-orient-science/v1', 'Oracle initialization scientific criteria differ from authority')
    require(isinstance(f['sourcePins'], dict) and f['sourcePins'] and all(isinstance(v,str) and SHA.fullmatch(v) for v in f['sourcePins'].values()), 'Oracle initialization source closure differs')
    return f


def binding(value,analyzer):
    require(analyzer in STAGES,'Analyzer outside oracle diagnostic')
    first=analyzer in ('oracle-orient-validate','gaussian-train')
    b=closed(value,('experimentId','freezeSha256','stage','arm','repeatIndex')+(() if first else ('checkpoint',)),'Oracle binding')
    require(isinstance(b['experimentId'],str) and UUID.fullmatch(b['experimentId']) and isinstance(b['freezeSha256'],str) and SHA.fullmatch(b['freezeSha256']) and b['stage']==STAGES[analyzer] and type(b['repeatIndex']) is int,'Oracle binding identity differs')
    require({'arm':b['arm'],'repeatIndex':b['repeatIndex']} in (PREFLIGHT_ATTEMPTS if analyzer=='oracle-orient-validate' else TRAINING_ATTEMPTS),'Oracle attempt tuple differs')
    if not first:require(type(b['checkpoint']) is int and b['checkpoint']==1000,'Oracle checkpoint differs')
    return b


def authority(inventory, host):
    d = descriptor(inventory.gpu.tool); f = read_freeze(d)
    require(generation_identity(f)['implementationSha256'] == inventory.implementation,
            'Oracle initialization generation implementation differs')
    from protocol import GPU_PROFILE
    return {'schema':'forensic-spatial-oracle-orient-admission/v1','experimentId':f['experimentId'],
            'executionGenerationId':f['executionGenerationId'],'freezeSha256':d['freeze']['sha256'],'implementationSha256':inventory.implementation,
            'environmentSha256':inventory.gpu.environment,'cpuEnvironmentSha256':inventory.environment,
            'host':copy.deepcopy(host),'profile':dict(GPU_PROFILE),'scientificQualification':False,'productionInitializationEligible':False,'oracleAuthority':AUTHORITY,'diagnosticLabel':LABEL}


def public_status(inventory):
    from spatial_gpu_runtime import host_fingerprint
    d = descriptor(inventory.gpu.tool)
    return {'descriptor':copy.deepcopy(d),'freeze':read_freeze(d),'admission':authority(inventory, host_fingerprint())}


def stage_key(request):
    b = request['parameters']['oracleOrient']; stage = b['stage']
    if stage in ('preflight','train'): return (stage, b['arm'], b['repeatIndex'])
    p = request['parameters']
    mode = p['policy']['mode'] if stage == 'render' else ('held-out' if len(p['targets']) == 4 else 'validation') if stage == 'evaluate' else 'held-out'
    return (stage, b['arm'], b['repeatIndex'], b['checkpoint'], mode)


def sequence():
    result=[('preflight','orient',i) for i in range(2)]
    for row in TRAINING_ATTEMPTS:
        arm,index=row['arm'],row['repeatIndex'];result.append(('train',arm,index))
        for mode in ('held-out','validation'):
            for stage in ('render','evaluate'):result.append((stage,arm,index,1000,mode))
        result.append(('consistency',arm,index,1000,'held-out'))
    return result


def assert_request(inventory, request, records, host, root=None):
    d = descriptor(inventory.gpu.tool, verify=True); f = read_freeze(d)
    action = request['analyzer']['id']; p = request['parameters']; b = binding(p.get('oracleOrient'), action)
    require(b['experimentId'] == f['experimentId'] and b['freezeSha256'] == d['freeze']['sha256'], 'Oracle initialization execution changed its frozen experiment')
    a = authority(inventory, host)
    expected_environment = a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256']
    require(request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == expected_environment
            and request['resources'] == resources(action), 'Oracle initialization execution revision or resource contract changed')
    previous = [r for r in records.values()
                if r.get('oracleOrientContext',{}).get('oracleOrientAdmission',{}).get('experimentId') == f['experimentId']
                and r.get('oracleOrientContext',{}).get('oracleOrientAdmission',{}).get('executionGenerationId') == f['executionGenerationId']]
    require(all(r.get('status') == 'succeeded' and (r.get('manifest') or {}).get('completion') == 'complete' for r in previous), 'A Oracle initialization attempt is incomplete or stopped')
    require(all(r['oracleOrientContext']['oracleOrientAdmission'] == a for r in previous), 'Oracle initialization attempt belongs to another execution generation')
    expected=sequence();keys=[stage_key(r['request']) for r in previous]
    require(len(keys)==len(set(keys)) and set(keys)==set(expected[:len(keys)]) and len(keys)<len(expected) and stage_key(request)==expected[len(keys)],'Oracle stage duplicated, exhausted or out of order')
    base = {k:v for k,v in p.items() if k != 'oracleOrient'}
    if action in ('oracle-orient-validate','gaussian-train'):
        expected = copy.deepcopy(f['training']['parameters'])
        require(request['inputs'] == f['training']['inputs'] and base == expected, 'Oracle initialization training changed fixed inputs or recipe')
    else:
        require(base['datasetSha256'] == f['cameraAuthority']['datasetSha256'], 'Oracle initialization dataset changed')
        parents = [r for r in previous if all(r['request']['parameters']['oracleOrient'][k] == b[k] for k in ('arm','repeatIndex'))]
        if action == 'spatial-render':
            mode = base['policy']['mode']
            require(base['policy'] in f['renderPolicies'] and base['views'] == f['renderViews'].get(mode), 'Oracle initialization render changed cameras or membership')
            candidates = [r for r in parents if r['request']['analyzer']['id'] == 'gaussian-train']
            require(len(candidates) == 1, 'Oracle initialization renderer lacks its original trajectory')
            output = next((o for o in candidates[0]['manifest']['outputs'] if o['basename'] == 'state-%06d.json' % b['checkpoint']), None)
            require(output is not None and output['sha256'] == base['stateSha256'], 'Oracle initialization renderer changed checkpoint identity')
            require(len(request['inputs']) == 2 and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in candidates[0]['manifest']['outputs']) for i in request['inputs']), 'Oracle initialization renderer received foreign state bytes')
        elif action == 'spatial-evaluate':
            mode = stage_key(request)[4]
            require(base['policy'] == f['evaluationPolicy'] and base['targets'] == f['evaluationTargets'][mode]
                    and base['datasetCounts'] == {'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}, 'Oracle initialization evaluation changed metrics or targets')
            candidates = [r for r in parents if stage_key(r['request']) == ('render', b['arm'], b['repeatIndex'], b['checkpoint'], mode)]
            require(len(candidates) == 1 and any(o['basename'] == 'render.json' and o['sha256'] == base['renderSha256'] for o in candidates[0]['manifest']['outputs']), 'Oracle initialization evaluation changed render parent')
            allowed = {(o['sha256'], o['byteLength']) for o in candidates[0]['manifest']['outputs']}
            targets = {r['targetSha256'] for r in base['targets']}
            require(all((i['sha256'],i['byteLength']) in allowed or i['role'] == 'spatial-eval-target' and i['sha256'] in targets for i in request['inputs']), 'Oracle initialization evaluator received foreign bytes')
        else:
            require(base['policy'] == f['consistencyPolicy'], 'Oracle initialization consistency policy changed')
            candidates = [r for r in parents if stage_key(r['request']) == ('evaluate',b['arm'],b['repeatIndex'],b['checkpoint'],'held-out')]
            require(len(candidates) == 1, 'Oracle initialization consistency lacks exact held-out evaluation')
            outputs = candidates[0]['manifest']['outputs']; reports = [o['sha256'] for o in outputs if o['basename'] == 'evaluation.json']
            require(base['evaluationSha256s'] == reports and all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in outputs) for i in request['inputs']), 'Oracle initialization consistency mixed checkpoint or validation evidence')
    return {'oracleOrientDescriptor':copy.deepcopy(d),'oracleOrientFreeze':f,'oracleOrientAdmission':a,'oracleOrientBinding':copy.deepcopy(b)}


def preflight_evidence(root,context):
    """Derive a dependency from both complete retained CPU results, never callers."""
    from runtime import read_json,hash_file
    root=pathlib.Path(root);admission=context['oracleOrientAdmission'];candidates=[]
    for path in (root/'service-state').glob('*.json'):
        row=read_json(path)
        if row.get('oracleOrientContext',{}).get('oracleOrientAdmission')==admission and row.get('request',{}).get('analyzer',{}).get('id')=='oracle-orient-validate':candidates.append(row)
    require(len(candidates)==2,'Oracle training requires exactly two CPU preflights')
    candidates.sort(key=lambda r:r['request']['parameters']['oracleOrient']['repeatIndex'])
    require([stage_key(r['request']) for r in candidates]==[('preflight','orient',0),('preflight','orient',1)],'Oracle preflight tuples differ')
    refs=[];fingerprints=[]
    for row in candidates:
        require(row.get('status')=='succeeded' and (row.get('manifest') or {}).get('completion')=='complete','Oracle preflight is incomplete')
        require(row['oracleOrientContext']['oracleOrientDescriptor']==context['oracleOrientDescriptor'] and row['oracleOrientContext']['oracleOrientFreeze']==context['oracleOrientFreeze'],'Oracle preflight source authority differs')
        verify_row(root,row)
        directory=root/'scratch'/row['attemptId']/'outputs';output={r['basename']:r for r in row['manifest']['outputs']}
        require(all(n in output for n in PREFLIGHT_OUTPUTS),'Oracle preflight evidence missing')
        for name in PREFLIGHT_OUTPUTS:
            o=output[name];require(hash_file(directory/name,output_limit(name))==(o['sha256'],o['byteLength']),'Oracle preflight output bytes changed')
        report=read_json(directory/'oracle-orient-preflight.json',1024**2)
        expected={'action':'oracle-orient-validate','parameters':row['request']['parameters']}
        require(report.get('schema')=='forensic-spatial-oracle-orient-preflight/v1' and report.get('success') is True and report.get('trainingPerformed') is False
                and report.get('request')==expected and report.get('oracleAuthority')==AUTHORITY,'Oracle preflight scientific report changed authority')
        initial=report.get('initialization',{});fingerprint=report.get('initializationScientificSha256')
        require(isinstance(fingerprint,str) and SHA.fullmatch(fingerprint) and fingerprint==initial.get('scientificSha256')==output['oracle-orient-witness.json']['sha256'],'Oracle preflight fingerprint does not bind full witness')
        for kind,name in (('witness','oracle-orient-witness.json'),('arrays','oracle-orient-arrays.npz')):
            require(initial.get(kind)=={k:output[name][k] for k in ('basename','sha256','byteLength')},'Oracle preflight initializer file join differs')
        refs.append({'attemptId':row['attemptId'],**{k:output['oracle-orient-preflight.json'][k] for k in ('basename','sha256','byteLength')}});fingerprints.append(fingerprint)
    require(fingerprints[0]==fingerprints[1],'Independent CPU oracle initializers differ')
    return {'scientificSha256':fingerprints[0],'reports':refs}


def _file_facts(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        s = os.fstat(fd); require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o600 and s.st_nlink == 1 and s.st_size <= 1024**2, 'Oracle initialization authority file is not private regular storage')
        raw = os.read(fd, 1024**2 + 1); after = os.fstat(fd)
        require((s.st_dev,s.st_ino,s.st_ctime_ns,s.st_size) == (after.st_dev,after.st_ino,after.st_ctime_ns,after.st_size) and len(raw) == s.st_size, 'Oracle initialization authority file changed during read')
        return raw, {'device':s.st_dev,'inode':s.st_ino,'ctimeNs':str(s.st_ctime_ns),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    finally: os.close(fd)


def _authority_bytes(context):
    # Preserve the exact frozen authority inputs as well as its public contract;
    # per-stage binding belongs to the separately retained immutable launch row.
    return canonical({k:context[k] for k in ('oracleOrientAdmission','oracleOrientDescriptor','oracleOrientFreeze')}).encode()


def _authority_directory(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'Oracle initialization authority directory changed')


def persist_authority(root, context, records):
    """First authorized execute publishes one immutable contract before launch."""
    from authority_store import sync_directory
    root = pathlib.Path(root); directory = root / 'oracle-orient-execution-admissions'
    a = context['oracleOrientAdmission']; name = digest(a) + '.json'; path = directory / name
    if directory.exists() or directory.is_symlink(): _authority_directory(directory)
    if not path.exists():
        require(not any(r.get('oracleOrientContext',{}).get('oracleOrientAdmission') == a for r in records.values()), 'Retained Oracle initialization launch lost its authority file')
        if not directory.exists(): directory.mkdir(mode=0o700); sync_directory(root)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            remaining = memoryview(_authority_bytes(context))
            while remaining:
                written = os.write(fd, remaining)
                require(written > 0, 'Oracle initialization authority publication made no progress')
                remaining = remaining[written:]
            os.fsync(fd)
        finally: os.close(fd)
    raw, facts = _file_facts(path)
    require(raw == _authority_bytes(context), 'Oracle initialization durable authority changed')
    sync_directory(directory); sync_directory(root)
    return {'basename':name, **facts}


def verify_row(root, row):
    context = row.get('oracleOrientContext'); execution = (row.get('manifest') or {}).get('execution', {})
    oracle_orient_keys = ('oracleOrientDescriptor','oracleOrientFreeze','oracleOrientAdmission','oracleOrientBinding')
    if context is None:
        require(not any(k in execution for k in oracle_orient_keys) and 'oracleOrientAuthorityFile' not in row
                and row.get('oracleOrientPreflight') is None and 'oracleOrient' not in row.get('request',{}).get('parameters',{}), 'Oracle initialization launch lost its authority context')
        return
    closed(context, oracle_orient_keys, 'Oracle initialization durable launch context')
    require('d1cContext' not in row and 'd3Context' not in row and 'capacityContext' not in row and 'topologyContext' not in row and 'oracleInitContext' not in row and 'oracleScaleContext' not in row and 'sceneExecutionAdmission' not in execution
            and not any(k.startswith(('d1c','d3','capacity','topology','oracleInit','oracleScale')) for k in execution), 'Oracle initialization execution mixed historical authority')
    a = context['oracleOrientAdmission']; request = row['request']; b = binding(request['parameters'].get('oracleOrient'),request['analyzer']['id'])
    f = context['oracleOrientFreeze']; e = generation_identity(f)
    require(a.get('experimentId') == f['experimentId']
            and a.get('executionGenerationId') == f['executionGenerationId']
            and a.get('implementationSha256') == e['implementationSha256']
            and a.get('freezeSha256') == context['oracleOrientDescriptor']['freeze']['sha256'],
            'Oracle initialization retained generation authority differs')
    require(b == context['oracleOrientBinding'] and b['experimentId'] == a['experimentId'] and b['freezeSha256'] == a['freezeSha256']
            and request['analyzer']['implementationSha256'] == a['implementationSha256']
            and request['analyzer']['environmentSha256'] == a['environmentSha256' if request['resources']['gpu'] else 'cpuEnvironmentSha256'] and request['resources']==resources(request['analyzer']['id']), 'Oracle initialization launch binding changed')
    saved = row.get('oracleOrientAuthorityFile'); require(isinstance(saved,dict) and saved.get('basename') == digest(a)+'.json', 'Oracle initialization durable authority reference missing')
    directory = pathlib.Path(root)/'oracle-orient-execution-admissions'; _authority_directory(directory)
    raw, facts = _file_facts(directory/saved['basename'])
    require(raw == _authority_bytes(context) and saved == {'basename':saved['basename'],**facts}, 'Oracle initialization authority lifetime changed')
    if b['stage']=='train' and b['arm']=='orient':
        require(row.get('oracleOrientPreflight')==preflight_evidence(root,context),'Oracle launch preflight dependency changed')
    else:require(row.get('oracleOrientPreflight') is None,'Unexpected oracle preflight dependency')
    if row.get('manifest'):
        require(all(execution.get(k) == context[k] for k in oracle_orient_keys), 'Oracle initialization result changed frozen launch authority')
