"""Closed F5 stage dispatch. Ancestry is not a computational filesystem grant."""
from protocol import Refusal
from runtime import read_json


def checkpoints(policy):
    steps=list(range(policy['checkpointEvery'],policy['iterations']+1,policy['checkpointEvery']))
    if not steps or steps[-1]!=policy['iterations']:steps.append(policy['iterations'])
    if len(steps)>4:raise Refusal('spatial-output-limit','At most four frozen checkpoints fit this profile')
    return steps


def analyze_spatial(runner,paths):
    name=runner.request['analyzer']['id'];params=runner.request['parameters']
    if name=='spatial-dataset':
        outputs=['dataset.json','training.json','coverage.json'];main='dataset.json'
        if 'geometrySha256' in params and 'geometryReceiptId' in params and 'datasetSha256' not in params:
            required={params['geometrySha256']}
        elif 'datasetSha256' in params and 'admissionId' in params and 'geometrySha256' not in params:
            required={params['datasetSha256']}
        else:raise Refusal('spatial-lineage','Dataset parameters mixed F4 geometry and generator admission keys')
    elif name=='gaussian-train':
        training=read_json(paths[params['trainingSha256']],4*1024**2)
        required={params['trainingSha256'],*(frame['displaySha256'] for frame in training['frames'])}
        if training['datasetSha256']!=params['datasetSha256']:raise Refusal('spatial-lineage','Training dataset identity differs')
        policy=params['policy'];scope=training.get('scope')
        has_admission='qualificationAdmissionSha256' in params
        if policy.get('version')=='gaussian-train-policy/v1':
            if has_admission:raise Refusal('spatial-lineage','v1 training cannot carry a qualification admission digest')
        elif policy.get('version')=='gaussian-train-policy/v2':
            generator=scope=='generator-ground-truth-camera-conditional-appearance-holdout'
            if generator!=has_admission:raise Refusal('spatial-lineage','v2 generator training requires qualificationAdmissionSha256 iff generator scope')
            if generator and scope!='generator-ground-truth-camera-conditional-appearance-holdout':raise Refusal('spatial-lineage','v2 generator training requires generator claim scope')
            if not generator and scope!='fixed-F4-camera-conditional-appearance-holdout':raise Refusal('spatial-lineage','v2 F4 training requires F4 claim scope')
        elif policy.get('version')=='gaussian-train-policy/v3':
            generator=scope=='generator-ground-truth-camera-conditional-appearance-holdout'
            if generator!=has_admission:raise Refusal('spatial-lineage','v3 generator training requires qualificationAdmissionSha256 iff generator scope')
            if generator and scope!='generator-ground-truth-camera-conditional-appearance-holdout':raise Refusal('spatial-lineage','v3 generator training requires generator claim scope')
            if not generator and scope!='fixed-F4-camera-conditional-appearance-holdout':raise Refusal('spatial-lineage','v3 F4 training requires F4 claim scope')
        else:raise Refusal('spatial-parameter','Unsupported training policy')
        outputs=['initial.npz','training-history.json','state.json'];main='state.json'
        for step in checkpoints(params['policy']):
            outputs.extend([f'state-{step:06d}.json',f'gaussians-{step:06d}.npz',f'preview-{step:06d}.json',f'optimizer-{step:06d}.npz',f'rng-{step:06d}.npz',f'checkpoint-{step:06d}.json'])
    elif name=='spatial-render':
        state=read_json(paths[params['stateSha256']],4*1024**2)
        required={params['stateSha256'],state['tensors']['sha256']}
        outputs=['render.json'];main='render.json'
        for i in range(len(params['views'])):outputs.extend([f'view-{i:03d}.png',f'view-{i:03d}-layers.npz'])
    elif name=='spatial-evaluate':
        render=read_json(paths[params['renderSha256']],4*1024**2)
        required={params['renderSha256'],*(v['rgb']['sha256'] for v in render['views']),*(v['layers']['sha256'] for v in render['views']),*(t['targetSha256'] for t in params['targets'])}
        if params['policy'].get('version')=='spatial-evaluation-policy/v2':
            state_sha=render.get('stateSha256')
            if not isinstance(state_sha,str) or state_sha not in paths:raise Refusal('spatial-lineage','v2 evaluation requires the parent-train Gaussian state')
            state=read_json(paths[state_sha],4*1024**2)
            required.add(state_sha);required.add(state['tensors']['sha256'])
            if 'coverageSha256' not in params or params['coverageSha256'] not in paths:raise Refusal('spatial-lineage','v2 evaluation requires the frozen coverage.json grant')
            if 'trainingSha256' not in params or params['trainingSha256'] not in paths:raise Refusal('spatial-lineage','v2 evaluation requires the frozen training.json grant')
            required.add(params['coverageSha256']);required.add(params['trainingSha256'])
        outputs=['evaluation.json'];main='evaluation.json'
        for i in range(len(render['views'])):outputs.extend([f'view-{i:03d}-residual.png',f'view-{i:03d}-mask.png',f'view-{i:03d}-residual.npz',f'view-{i:03d}-localization.json'])
    elif name=='scene-consistency':
        reports=[read_json(paths[sha],4*1024**2) for sha in params['evaluationSha256s']]
        required={*params['evaluationSha256s'],*(v['localization']['sha256'] for report in reports for v in report['views'])}
        outputs=['consistency.json','persistent-residuals.json']
        if params['policy'].get('version')=='scene-consistency-policy/v2':outputs.append('instrument-finding.json')
        main='consistency.json'
    else:raise Refusal('unsupported-analyzer','Unsupported fixed spatial action')
    if set(paths)!=required:raise Refusal('spatial-input-grant','Spatial child inputs must exactly equal required stage bytes; ancestry does not authorize extra files')
    child_request={'action':name,'parameters':params}
    if name in ('gaussian-train','spatial-render'):child_request['gpuBudgetBytes']=runner.request['resources']['gpuProfile']['deviceMemoryBudgetBytes']
    request=runner.json_report('spatial-request.json',child_request)
    args=[str(request),str(runner.directory)]
    for sha in sorted(required):args.extend([sha,str(paths[sha])])
    gpu=name in ('gaussian-train','spatial-render')
    runner.run('spatial_gpu' if gpu else 'spatial_cpu',args,str(request),outputs,max_file_bytes=32*1024**2,additional_inputs=[str(paths[sha]) for sha in sorted(required)])
    for output in outputs:runner.output_roles[output]='display-proxy' if output.endswith('.png') else 'analysis-report'
    result=read_json(runner.directory/main,32*1024**2)
    if name=='spatial-dataset':value=len(result['frames']);label='Frozen spatial views';unit='count'
    elif name=='gaussian-train':value=result['count'];label='Final Gaussian count';unit='count'
    elif name in ('spatial-render','spatial-evaluate'):value=len(result['views']);label='Reconstructed views' if name=='spatial-render' else 'Evaluated observed views';unit='count'
    else:value=result['appearance']['status'];label='Conditional appearance evidence';unit=None
    claim='Fixed-F4-camera conditional appearance only; not geometric or authenticity proof'
    findings=[{'id':name,'kind':'measurement' if unit else 'inference','name':label,'value':value,'unit':unit,'method':result['schema'],'scope':{'report':main,'claim':claim,'assumptions':['Exact fixed F4 cameras and display conversion; recorded training exclusions and static, view-independent reference representation.']},'supportingEvidence':[],'contradictingEvidence':[],'limitations':result['limitations']}]
    if name=='scene-consistency' and params['policy'].get('version')=='scene-consistency-policy/v2':
        instrument=read_json(runner.directory/'instrument-finding.json',32*1024**2)
        coverage=instrument['coverage'] if isinstance(instrument.get('coverage'),dict) else {}
        sentence='Coverage is a measured support condition: TRAIN '+str(coverage.get('trainSupport','unknown'))+', in-hull '+str(coverage.get('inHullCount',0))+', near-hull '+str(coverage.get('nearHullCount',0))+', extra-arc '+str(coverage.get('extraArcCount',0))+'; extra-arc photometry abstains.'
        findings.append({'id':'spatial-instrument-finding','kind':'inference','name':'Spatial instrument finding','value':instrument['geometryValidity']['field'],'unit':None,'method':instrument['schema'],'scope':{'report':'instrument-finding.json','claim':claim+'. '+sentence,'assumptions':['Frozen coverage.json and TRAIN cameras; F5 does not classify authenticity.']},'supportingEvidence':[],'contradictingEvidence':[],'limitations':instrument['limitations']})
    return findings,result['limitations']
