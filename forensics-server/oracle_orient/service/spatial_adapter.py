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
    oracle='oracleOrient' in params
    if oracle:
        from spatial_oracle_orient_contract import descriptor,read_freeze
        d=descriptor(runner.inventory.gpu.tool,verify=True);f=read_freeze(d)
        if name=='gaussian-train':paths={**paths,d['trainingProjection']['sha256']:d['trainingProjection']['path']}
    topology='topology' in params
    if topology:
        from spatial_topology_contract import descriptor,read_freeze
        d=descriptor(runner.inventory.gpu.tool,verify=True);f=read_freeze(d)
        if name=='gaussian-train':paths={**paths,d['trainingProjection']['sha256']:d['trainingProjection']['path']}
    capacity='capacity' in params
    if capacity:
        from spatial_capacity_contract import descriptor,read_freeze
        d=descriptor(runner.inventory.gpu.tool,verify=True);f=read_freeze(d)
        if name=='gaussian-train':paths={**paths,d['trainingProjection']['sha256']:d['trainingProjection']['path']}
    d3='d3' in params
    if d3:
        from spatial_d3_contract import descriptor,read_freeze
        d=descriptor(runner.inventory.gpu.tool,verify=True);f=read_freeze(d)
        if name=='gaussian-train':
            paths={**paths,d['trainingProjection']['sha256']:d['trainingProjection']['path']}
    if name=='spatial-dataset':
        outputs=['dataset.json','training.json'];main='dataset.json'
        required={params['geometrySha256']}
    elif name=='gaussian-train':
        training=read_json(paths[params['trainingSha256']],4*1024**2)
        required={params['trainingSha256'],*(frame['displaySha256'] for frame in training['frames'])}
        if training['datasetSha256']!=params['datasetSha256']:raise Refusal('spatial-lineage','Training dataset identity differs')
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
        outputs=['evaluation.json'];main='evaluation.json'
        for i in range(len(render['views'])):outputs.extend([f'view-{i:03d}-residual.png',f'view-{i:03d}-mask.png',f'view-{i:03d}-residual.npz',f'view-{i:03d}-localization.json'])
    elif name=='scene-consistency':
        reports=[read_json(paths[sha],4*1024**2) for sha in params['evaluationSha256s']]
        required={*params['evaluationSha256s'],*(v['localization']['sha256'] for report in reports for v in report['views'])}
        outputs=['consistency.json','persistent-residuals.json'];main='consistency.json'
    else:raise Refusal('unsupported-analyzer','Unsupported fixed spatial action')
    if set(paths)!=required:raise Refusal('spatial-input-grant','Spatial child inputs must exactly equal required stage bytes; ancestry does not authorize extra files')
    child_request={'action':name,'parameters':params}
    if oracle and name in ('spatial-evaluate','scene-consistency'):
        child_request['oracleOrientContext']={'experimentId':f['experimentId'],'cameraAuthority':f['cameraAuthority']}
    if d3 and name in ('spatial-evaluate','scene-consistency'):child_request['d3Freeze']=f
    if capacity and name in ('spatial-evaluate','scene-consistency'):child_request['capacityFreeze']=f
    if topology and name in ('spatial-evaluate','scene-consistency'):child_request['topologyFreeze']=f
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
    if d3 or capacity or topology or oracle:
        return [{'id':name,'kind':'measurement' if unit else 'inference','name':label,'value':value,'unit':unit,'method':result['schema'],'scope':{'report':main,'claim':'Generator-ground-truth-camera conditional appearance only; no independent geometry or authenticity proof','assumptions':['Exact admitted controlled-generator cameras and frozen observation split.']},'supportingEvidence':[],'contradictingEvidence':[],'limitations':result['limitations']}],result['limitations']
    findings=[{'id':name,'kind':'measurement' if unit else 'inference','name':label,'value':value,'unit':unit,'method':result['schema'],'scope':{'report':main,'claim':'Fixed-F4-camera conditional appearance only; not geometric or authenticity proof','assumptions':['Exact fixed F4 cameras and display conversion; recorded training exclusions and static, view-independent reference representation.']},'supportingEvidence':[],'contradictingEvidence':[],'limitations':result['limitations']}]
    return findings,result['limitations']
