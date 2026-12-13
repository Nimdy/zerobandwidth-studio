"""Fixed F4 child invocation through the existing bounded Runner owner."""
import json
import math
import pathlib
from protocol import Refusal,canonical
from runtime import read_json


def validate_calibration(value):
    if not isinstance(value,dict) or set(value)!={'schema','cameraModel','width','height','params','source','uncertaintyPixels'} or value['schema']!='camera-calibration/v1' or value['cameraModel']!='PINHOLE':raise Refusal('calibration-refused','Unsupported explicit calibration artifact')
    if any(type(value[k]) is not int or not 32<=value[k]<=1024 for k in ('width','height')):raise Refusal('calibration-refused','Calibration dimensions must be integers32..1024')
    params=value['params']
    if not isinstance(params,list) or len(params)!=4 or any(type(x) not in (int,float) or not math.isfinite(x) or abs(x)>1e6 for x in params) or any(x<=0 for x in params[:2]):raise Refusal('calibration-refused','Calibration PINHOLE parameters invalid')
    if not isinstance(value['source'],str) or not value['source'].strip() or len(value['source'])>2048:raise Refusal('calibration-refused','Calibration source must be a nonempty bounded claim')
    uncertainty=value['uncertaintyPixels']
    if type(uncertainty) not in (int,float) or not math.isfinite(uncertainty) or not 0<=uncertainty<=1e6:raise Refusal('calibration-refused','Calibration uncertainty must be finite nonnegative pixels')
    return value


def analyze_geometry(runner, paths_by_sha):
    params=runner.request['parameters'];action=runner.request['analyzer']['id']
    if action=='scene-geometry':
        selection=read_json(paths_by_sha[params['selectionSha256']],4*1024**2)
        calibration=read_json(paths_by_sha[params['calibrationSha256']],65536) if params.get('calibrationSha256') else None
        request={'action':'geometry','policy':params['policy'],'selection':selection,'calibration':calibration}
        outputs=('geometry.json','solver-details.json','sensitivity.json','features.npz','matches.npz')
        if calibration is not None:validate_calibration(calibration)
    elif action=='arc-analysis':
        request={'action':'arc','policy':params['policy'],'geometrySha256':params['geometrySha256'],'sensitivitySha256':params['sensitivitySha256']}
        outputs=('path-analysis.json','trajectory.json')
    else:raise Refusal('unsupported-analyzer','Unregistered geometry action')
    input_file=runner.json_report('geometry-request.json',request)
    args=[str(input_file),str(runner.directory)]
    for sha,path in sorted(paths_by_sha.items()):args += [sha,str(path)]
    runner.run('geometry',args,str(input_file),outputs,max_file_bytes=32*1024**2,additional_inputs=[str(p) for p in paths_by_sha.values()])
    for name in outputs:runner.output_roles[name]='analysis-report'
    result=read_json(runner.directory/outputs[0],32*1024**2)
    if action=='scene-geometry':
        value=sum(frame['camera'] is not None for frame in result['frames']);findings=[{'id':'registered-cameras','kind':'measurement','name':'Registered reference cameras','value':value,'unit':'count','method':'pycolmap3.13-cpu/v1','scope':{'geometryArtifact':'geometry.json'},'supportingEvidence':[],'contradictingEvidence':[],'limitations':result['limitations']}]
    else:
        label=result['classification']['label'];findings=[{'id':'path-classification','kind':'inference','name':'Camera path candidate','value':label,'unit':None,'method':'trajectory-thresholds/v1','scope':{'assumptions':['Selected static-scene multiview correspondences, recorded intrinsics and relative coordinate gauge.']},'supportingEvidence':[],'contradictingEvidence':[],'limitations':result['limitations']+result['classification']['reasons']}]
    return findings,result['limitations']
