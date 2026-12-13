"""Closed F5 request policies and per-stage computational file roles.

Full audit ancestry is never an implicit child filesystem grant.
"""
import math
import re
from protocol import Refusal, closed, integer, SHA, UUID

ANALYZERS=('spatial-dataset','gaussian-train','spatial-render','spatial-evaluate','scene-consistency')
ROLES={
 'spatial-dataset':('spatial-geometry','spatial-generator-dataset'),
 'gaussian-train':('spatial-training','spatial-train-image'),
 'spatial-render':('spatial-gaussian-state','spatial-gaussian-tensors'),
 'spatial-evaluate':('spatial-render','spatial-eval-target','spatial-prediction','spatial-render-layers','spatial-gaussian-state','spatial-gaussian-tensors','spatial-coverage','spatial-training'),
 'scene-consistency':('spatial-evaluation','spatial-localization'),
}
F4_SCOPE='fixed-F4-camera-conditional-appearance-holdout'
GENERATOR_SCOPE='generator-ground-truth-camera-conditional-appearance-holdout'
TRAIN_V1_KEYS=('version','seed','iterations','initialGaussians','maxGaussians','checkpointEvery','learningRate','shDegree','densification')
TRAIN_V2_KEYS=('version','seed','iterations','initialGaussians','maxGaussians','checkpointEvery','shDegree','densification','initialization','loss','optimizer','background')
TRAIN_V3_KEYS=TRAIN_V2_KEYS
DATASET_F4_KEYS=('policy','geometrySha256','geometryReceiptId')
DATASET_GENERATOR_KEYS=('policy','datasetSha256','admissionId')
TRAIN_V1_PARAM_KEYS=('policy','trainingSha256','datasetSha256')
TRAIN_V2_F4_PARAM_KEYS=('policy','trainingSha256','datasetSha256')
TRAIN_V2_GENERATOR_PARAM_KEYS=('policy','trainingSha256','datasetSha256','qualificationAdmissionSha256')
TRAIN_V3_F4_PARAM_KEYS=TRAIN_V2_F4_PARAM_KEYS
TRAIN_V3_GENERATOR_PARAM_KEYS=TRAIN_V2_GENERATOR_PARAM_KEYS
EVALUATE_V1_PARAM_KEYS=('policy','renderSha256','datasetSha256','targets','datasetCounts')
EVALUATE_V2_PARAM_KEYS=('policy','renderSha256','datasetSha256','targets','datasetCounts','coverageSha256','trainingSha256')
def input_roles(analyzer):
    if analyzer not in ROLES:raise Refusal('unknown-analyzer','Unknown spatial stage')
    return ROLES[analyzer]
def fail(message):raise Refusal('spatial-parameter',message)
def number(v,low=-1e15,high=1e15):
    if type(v) not in (int,float) or not math.isfinite(v) or not low<=v<=high or v==0 and math.copysign(1,v)<0:fail('Numeric spatial parameter outside finite bound')
def text(v,maximum=4096):
    if not isinstance(v,str) or not v.strip() or len(v)>maximum or any(ord(c)<32 or ord(c)==127 for c in v):fail('Invalid bounded text')
def sha(v):
    if not isinstance(v,str) or not SHA.fullmatch(v):fail('Invalid spatial source digest')
def frame_id(v):
    if not isinstance(v,str) or len(v)>40:fail('Invalid exact source frame identity')
    parts=v.split(':')
    if len(parts)!=2 or not UUID.fullmatch(parts[0]) or not re.fullmatch(r'0|[1-9][0-9]{0,2}',parts[1]) or int(parts[1])>255:fail('Invalid exact source frame identity')
def array(v,low,high):
    if not isinstance(v,list) or not low<=len(v)<=high:fail('Spatial array outside bounds')
    return v
def ids(v,low,high):
    array(v,low,high)
    for i in v:frame_id(i)
    if len(set(v))!=len(v):fail('Duplicate spatial frame identity')
def mask(v,with_frame=False):
    closed(v,(['frameId'] if with_frame else [])+['x','y','width','height','reason'],'Spatial mask')
    if with_frame:frame_id(v['frameId'])
    for k in ('x','y'):number(v[k],0,1)
    for k in ('width','height'):number(v[k],.0001,1)
    if v['x']+v['width']>1 or v['y']+v['height']>1:fail('Spatial mask exceeds image')
    text(v['reason'],300)
def camera(v,dimensions=False):
    closed(v,['model','params','worldToCameraR','worldToCameraT','center']+(['width','height'] if dimensions else []),'Spatial camera')
    if v['model']!='PINHOLE':fail('Only qualified PINHOLE projection is supported')
    p=array(v['params'],4,4)
    for x in p:number(x)
    if min(p[:2])<=0:fail('Focal lengths must be positive')
    r=array(v['worldToCameraR'],3,3);t=array(v['worldToCameraT'],3,3);c=array(v['center'],3,3)
    for row in r:
        for x in array(row,3,3):number(x)
    for x in t+c:number(x)
    for i in range(3):
        for j in range(3):
            if abs(sum(r[i][k]*r[j][k] for k in range(3))-int(i==j))>1e-4:fail('Rotation is not orthonormal')
    det=r[0][0]*(r[1][1]*r[2][2]-r[1][2]*r[2][1])-r[0][1]*(r[1][0]*r[2][2]-r[1][2]*r[2][0])+r[0][2]*(r[1][0]*r[2][1]-r[1][1]*r[2][0])
    if abs(det-1)>1e-4:fail('Rotation changes handedness')
    expected=[-sum(r[j][i]*t[j] for j in range(3)) for i in range(3)]
    if math.dist(c,expected)>1e-5*max(1,math.sqrt(sum(x*x for x in expected))):fail('Camera center disagrees with -R^Tt')
    if dimensions:integer(v['width'],16,1024);integer(v['height'],16,1024)
def policy(analyzer,p):
    if analyzer=='spatial-dataset':
        closed(p,['version','trainFrameIds','validationFrameIds','heldOutFrameIds','seed','masks'],'Spatial split policy')
        if p['version']!='spatial-dataset-policy/v1':fail('Unsupported spatial split policy')
        ids(p['trainFrameIds'],3,15);ids(p['validationFrameIds'],0,6);ids(p['heldOutFrameIds'],1,6)
        all_ids=p['trainFrameIds']+p['validationFrameIds']+p['heldOutFrameIds']
        if len(all_ids)>16 or len(set(all_ids))!=len(all_ids):fail('Frozen splits overlap or exceed bound')
        integer(p['seed'],0,2147483647)
        for m in array(p['masks'],0,64):
            mask(m,True)
            if m['frameId'] not in all_ids:fail('Mask names an unassigned frame')
    elif analyzer=='gaussian-train':
        if not isinstance(p,dict) or p.get('version')=='gaussian-train-policy/v1':
            closed(p,list(TRAIN_V1_KEYS),'Gaussian training policy')
            if p['version']!='gaussian-train-policy/v1' or p['shDegree']!=0 or type(p['shDegree']) is not int or p['densification']!='disabled-v1':fail('Unsupported training policy')
            integer(p['seed'],0,2147483647);integer(p['iterations'],1,5000);integer(p['initialGaussians'],16,16384);integer(p['maxGaussians'],16,65536);integer(p['checkpointEvery'],1,p['iterations']);number(p['learningRate'],.000001,.1)
            if p['initialGaussians']>p['maxGaussians']:fail('Initial Gaussian count exceeds maximum')
            if math.ceil(p['iterations']/p['checkpointEvery'])>4:fail('At most four checkpoints fit the bounded evidence manifest')
        elif p.get('version')=='gaussian-train-policy/v2':
            closed(p,list(TRAIN_V2_KEYS),'Gaussian training policy')
            if p['shDegree']!=0 or type(p['shDegree']) is not int:fail('v2 training is SH0 only')
            if p['densification']!='default-strategy-bounded-v2':fail('Unknown topology policy')
            if p['initialization']!='train-ray-knn-v2':fail('Unknown initialization')
            if p['loss']!='masked-l1-ssim-v2':fail('Unknown loss')
            if p['optimizer']!='adam-per-family-v2':fail('Unknown optimizer')
            integer(p['seed'],0,2147483647);integer(p['iterations'],1,8000);integer(p['initialGaussians'],16,65536);integer(p['maxGaussians'],16,131072);integer(p['checkpointEvery'],1,p['iterations'])
            if p['initialGaussians']>p['maxGaussians']:fail('Initial Gaussian count exceeds maximum')
            if math.ceil(p['iterations']/p['checkpointEvery'])>4:fail('At most four checkpoints fit the bounded evidence manifest')
            for x in array(p['background'],3,3):number(x,0,1)
        elif p.get('version')=='gaussian-train-policy/v3':
            closed(p,list(TRAIN_V3_KEYS),'Gaussian training policy')
            if p['shDegree']!=0 or type(p['shDegree']) is not int:fail('v3 training is SH0 only')
            if p['densification']!='default-strategy-prospective-budget-v3':fail('Unknown topology policy')
            if p['initialization']!='train-ray-knn-v2':fail('Unknown initialization')
            if p['loss']!='masked-l1-ssim-v2':fail('Unknown loss')
            if p['optimizer']!='adam-per-family-v2':fail('Unknown optimizer')
            integer(p['seed'],0,2147483647);integer(p['iterations'],1,8000);integer(p['initialGaussians'],16,65536);integer(p['maxGaussians'],16,131072);integer(p['checkpointEvery'],1,p['iterations'])
            if p['initialGaussians']>p['maxGaussians']:fail('Initial Gaussian count exceeds maximum')
            if math.ceil(p['iterations']/p['checkpointEvery'])>4:fail('At most four checkpoints fit the bounded evidence manifest')
            for x in array(p['background'],3,3):number(x,0,1)
        else:fail('Unsupported training policy')
    elif analyzer=='spatial-render':
        closed(p,['version','mode','frameIds','camera','background'],'Spatial render policy')
        if p['version']!='spatial-render-policy/v1' or p['mode'] not in ('train','validation','held-out','counterfactual'):fail('Unsupported render policy')
        ids(p['frameIds'],0 if p['mode']=='counterfactual' else 1,6)
        for x in array(p['background'],3,3):number(x,0,1)
        if p['mode']=='counterfactual':
            if p['frameIds']:fail('Counterfactual cannot name an observed frame')
            camera(p['camera'],True)
        elif p['camera'] is not None:fail('Observed render must use frozen dataset camera')
    elif analyzer=='spatial-evaluate':
        closed(p,['version','metrics','regionGrid'],'Spatial metric policy')
        if p=={'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4}:pass
        elif p=={'version':'spatial-evaluation-policy/v2','metrics':'rgb-unit-range-v1+geometry-coverage-v2','regionGrid':4}:pass
        else:fail('Unsupported metric policy')
    elif analyzer=='scene-consistency':
        closed(p,['version','thresholds'],'Scene consistency policy')
        if p=={'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'}:pass
        elif p=={'version':'scene-consistency-policy/v2','thresholds':'hierarchy-v2'}:pass
        else:fail('Unsupported consistency policy')
    else:fail('Unsupported spatial analyzer')
    return p
def parameters(analyzer,value):
    fields={'spatial-dataset':['geometrySha256','geometryReceiptId'],'gaussian-train':['trainingSha256','datasetSha256'],'spatial-render':['stateSha256','datasetSha256','views'],'spatial-evaluate':['renderSha256','datasetSha256','targets','datasetCounts'],'scene-consistency':['datasetSha256','evaluationSha256s']}
    if analyzer not in fields:fail('Unsupported spatial stage')
    if analyzer=='spatial-dataset':
        if not isinstance(value,dict):fail('Unsupported spatial stage')
        keys=set(value)
        if keys==set(DATASET_F4_KEYS):
            closed(value,list(DATASET_F4_KEYS),'Spatial stage parameters');p=policy(analyzer,value['policy']);sha(value['geometrySha256'])
            if not isinstance(value['geometryReceiptId'],str) or not UUID.fullmatch(value['geometryReceiptId']):fail('Invalid geometry receipt identity')
        elif keys==set(DATASET_GENERATOR_KEYS):
            closed(value,list(DATASET_GENERATOR_KEYS),'Spatial stage parameters');p=policy(analyzer,value['policy']);sha(value['datasetSha256'])
            if not isinstance(value['admissionId'],str) or not UUID.fullmatch(value['admissionId']):fail('Invalid qualification admission identity')
        else:fail('Spatial stage parameters has missing or unknown keys')
        return value
    if analyzer=='gaussian-train':
        if not isinstance(value,dict) or not isinstance(value.get('policy'),dict):fail('Unsupported spatial stage')
        version=value['policy'].get('version')
        if version=='gaussian-train-policy/v1':
            closed(value,list(TRAIN_V1_PARAM_KEYS),'Spatial stage parameters')
            if 'qualificationAdmissionSha256' in value:fail('v1 training cannot carry a qualification admission digest')
        elif version=='gaussian-train-policy/v2':
            keys=set(value)
            if keys==set(TRAIN_V2_F4_PARAM_KEYS):
                closed(value,list(TRAIN_V2_F4_PARAM_KEYS),'Spatial stage parameters')
            elif keys==set(TRAIN_V2_GENERATOR_PARAM_KEYS):
                closed(value,list(TRAIN_V2_GENERATOR_PARAM_KEYS),'Spatial stage parameters');sha(value['qualificationAdmissionSha256'])
            else:fail('Spatial stage parameters has missing or unknown keys')
        elif version=='gaussian-train-policy/v3':
            if value.get('recipeId')=='f5-capacity-d2/v1':
                import spatial_capacity
                return spatial_capacity.admit_capacity_train_parameters(value)
            keys=set(value)
            if keys==set(TRAIN_V3_F4_PARAM_KEYS):
                closed(value,list(TRAIN_V3_F4_PARAM_KEYS),'Spatial stage parameters')
            elif keys==set(TRAIN_V3_GENERATOR_PARAM_KEYS):
                closed(value,list(TRAIN_V3_GENERATOR_PARAM_KEYS),'Spatial stage parameters');sha(value['qualificationAdmissionSha256'])
            else:fail('Spatial stage parameters has missing or unknown keys')
        else:fail('Unsupported training policy')
        p=policy(analyzer,value['policy']);sha(value['trainingSha256']);sha(value['datasetSha256'])
        return value
    if analyzer=='spatial-evaluate':
        if not isinstance(value,dict) or not isinstance(value.get('policy'),dict):fail('Unsupported spatial stage')
        version=value['policy'].get('version')
        if version=='spatial-evaluation-policy/v1':
            closed(value,list(EVALUATE_V1_PARAM_KEYS),'Spatial stage parameters')
        elif version=='spatial-evaluation-policy/v2':
            closed(value,list(EVALUATE_V2_PARAM_KEYS),'Spatial stage parameters');sha(value['coverageSha256']);sha(value['trainingSha256'])
        else:fail('Unsupported metric policy')
        p=policy(analyzer,value['policy']);sha(value['renderSha256']);sha(value['datasetSha256'])
        targets=array(value['targets'],1,6);seen=[]
        for t in targets:
            closed(t,['frameId','targetSha256','masks'],'Evaluation target');frame_id(t['frameId']);sha(t['targetSha256']);seen.append(t['frameId'])
            for m in array(t['masks'],0,64):mask(m)
        if len(set(seen))!=len(seen):fail('Repeated evaluation target')
        counts=value['datasetCounts'];closed(counts,['registered','train','validation','heldOut','rejected'],'Dataset counts')
        for n in counts.values():integer(n,0,16)
        if counts['registered']!=counts['train']+counts['validation']+counts['heldOut'] or counts['registered']+counts['rejected']>16:fail('Inconsistent dataset counts')
        return value
    closed(value,['policy']+fields[analyzer],'Spatial stage parameters');p=policy(analyzer,value['policy'])
    for key in fields[analyzer]:
        if key.endswith('Sha256'):sha(value[key])
    if analyzer=='spatial-render':
        views=array(value['views'],1,6);seen=[]
        for v in views:
            closed(v,['frameId','width','height','camera','split'],'Render source camera');integer(v['width'],16,1024);integer(v['height'],16,1024);camera(v['camera'])
            if v['split']!=p['mode']:fail('Render split contradicts requested mode')
            if v['frameId'] is not None:frame_id(v['frameId'])
            if (v['frameId'] is None)!=(p['mode']=='counterfactual'):fail('Counterfactual observation identity is contradictory')
            seen.append(v['frameId'])
        if seen!=([None] if p['mode']=='counterfactual' else p['frameIds']):fail('Render view ordering differs from policy')
        if p['mode']=='counterfactual':
            expected={k:v for k,v in p['camera'].items() if k not in ('width','height')}
            if views[0]['camera']!=expected or any(views[0][k]!=p['camera'][k] for k in ('width','height')):fail('Counterfactual camera changed')
    if analyzer=='scene-consistency':
        hashes=array(value['evaluationSha256s'],1,8)
        for v in hashes:sha(v)
        if len(set(hashes))!=len(hashes):fail('Duplicate evaluation source')
    return value
