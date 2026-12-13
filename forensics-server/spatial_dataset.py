"""Freeze F5 membership without touching source pixels or F4 fitted points.

F4 poses can depend on all observations. This is deliberately an appearance
holdout conditional on those poses, never independent geometry validation.
"""
import copy
import hashlib
import json
import math

COORDINATES = {'handedness':'right','cameraAxes':'x-right-y-down-z-forward','poseConvention':'world-to-camera','scale':'relative'}
SCOPE = 'fixed-F4-camera-conditional-appearance-holdout'
GENERATOR_SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
GENERATOR_DATASET_SCHEMAS = {
    'forensic-spatial-generator-dataset/v1': 'forensic-generator-camera-admission/v1',
    'forensic-spatial-q2-generator-dataset/v1': 'forensic-q2-generator-camera-admission/v1',
}
GENERATOR_CAMERA_EXTRAS = {'intrinsicsSource': {'status': 'known', 'source': 'generator-pinhole-v1', 'uncertainty': 'exact generator parameters'}, 'trackCount': 0, 'reprojectionRmsPx': None}
GENERATOR_CAMERA_SUPPORT = {'connectedComponents': 1, 'rotationOnly': False, 'staticSceneSupport': 'supported', 'intrinsicsStable': True, 'degeneracies': [], 'medianTriangulationAngleDegrees': None}
LIMITATIONS = [
    'F4 cameras and intrinsics may have been fitted using all views, including held-out observations; only appearance pixels are withheld from F5 optimization.',
    'No full-view sparse coordinates, feature tracks, image statistics or held-out pixels are permitted training inputs.',
    'A good appearance fit does not establish correct geometry, authenticity or absence of synthesis.',
    'Masks are analyst declarations, not automatic detection of motion, reflections, transparency or lighting changes.',
    'Validation is report-only; the final iteration is fixed before training. Held-out results must not select a checkpoint.',
]
GENERATOR_LIMITATIONS = [
    'Generator cameras are sealed ground-truth poses for a controlled synthetic qualification fixture, not F4-solved production cameras.',
    'No full-view sparse coordinates, feature tracks, image statistics or held-out pixels are permitted training inputs.',
    'A good appearance fit does not establish correct geometry, authenticity or absence of synthesis.',
    'Masks are analyst declarations, not automatic detection of motion, reflections, transparency or lighting changes.',
    'Validation is report-only; the final iteration is fixed before training. Held-out results must not select a checkpoint.',
    'trainingAuthorized remains false on the generator dataset; qualification trains through the closed generator-scope path.',
]


def encoded(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def slim_camera(camera):
    keys=('model','params','worldToCameraR','worldToCameraT','center')
    if camera.get('model')!='PINHOLE' or camera.get('worldToCameraT') is None or camera.get('center') is None:
        raise ValueError('F5 requires observable PINHOLE translation; no distortion or rotation-only conversion is inferred')
    return {key:copy.deepcopy(camera[key]) for key in keys}


def freeze_dataset(geometry, geometry_sha, geometry_receipt_id, policy):
    if geometry.get('schema')!='forensic-geometry/v1' or geometry.get('coordinateSystem')!=COORDINATES:
        raise ValueError('Unsupported F4 spatial coordinate contract')
    support=geometry['support']
    if support['rotationOnly'] or support['staticSceneSupport']!='supported' or support['connectedComponents']!=1 or support['intrinsicsStable'] is False:
        raise ValueError('UNKNOWN: qualified static F4 camera support is insufficient for spatial reconstruction')
    if support['degeneracies']:
        raise ValueError('UNKNOWN: F4 records unresolved geometric degeneracy: '+', '.join(support['degeneracies']))
    keys={'version','trainFrameIds','validationFrameIds','heldOutFrameIds','seed','masks'}
    if set(policy)!=keys or policy['version']!='spatial-dataset-policy/v1':
        raise ValueError('Unsupported closed spatial dataset policy')
    if type(policy['seed']) is not int or not 0<=policy['seed']<=2147483647:
        raise ValueError('Dataset seed outside frozen bound')
    groups={'train':policy['trainFrameIds'],'validation':policy['validationFrameIds'],'held-out':policy['heldOutFrameIds']}
    if any(not isinstance(ids,list) or any(not isinstance(i,str) for i in ids) for ids in groups.values()):
        raise ValueError('Split membership must be explicit frame identities')
    if not 3<=len(groups['train'])<=15 or not 1<=len(groups['held-out'])<=6 or len(groups['validation'])>6:
        raise ValueError('Dataset requires >=3 training and 1..6 held-out cameras; validation <=6')
    assigned=[i for ids in groups.values() for i in ids]
    if len(assigned)>16 or len(set(assigned))!=len(assigned):
        raise ValueError('Duplicate, overlapping or over-budget split membership')
    eligible=[f for f in geometry['frames'] if f['state']=='registered' and f['camera'] is not None]
    if len({f['id'] for f in geometry['frames']})!=len(geometry['frames']) or set(assigned)!={f['id'] for f in eligible}:
        raise ValueError('Every registered F4 frame must belong to exactly one frozen split')
    split={i:group for group,ids in groups.items() for i in ids};seen={};rows=[];training=[]
    masks=policy['masks']
    if not isinstance(masks,list) or len(masks)>256:
        raise ValueError('Mask list exceeds fixed dataset bound')
    for mask in masks:
        if not isinstance(mask,dict) or set(mask)!={'frameId','x','y','width','height','reason'} or mask['frameId'] not in split:
            raise ValueError('Mask must refer to one frozen registered frame')
        x,y,w,h=(mask[k] for k in ('x','y','width','height'))
        if any(type(v) not in (int,float) or not math.isfinite(v) for v in (x,y,w,h)) or x<0 or y<0 or w<=0 or h<=0 or x+w>1 or y+h>1:
            raise ValueError('Mask rectangle must lie in normalized source coordinates')
        if not isinstance(mask['reason'],str) or not mask['reason'].strip() or len(mask['reason'])>2048:
            raise ValueError('Mask needs a bounded analyst reason')
    for frame in eligible:
        group=split[frame['id']];camera=slim_camera(frame['camera'])
        # Native and display duplicates both matter: conversion can conceal a
        # duplicate original, and distinct originals can yield identical proxies.
        for kind,key in (('native','nativeSha256'),('display','displayProxySha256')):
            identity=(kind,frame[key]);prior=seen.get(identity)
            if prior is not None and prior!=group:
                raise ValueError('Duplicate '+kind+' bytes cross frozen split boundary')
            seen[identity]=group
        excluded=[{k:copy.deepcopy(v) for k,v in m.items() if k!='frameId'} for m in masks if m['frameId']==frame['id']]
        rows.append({'frameId':frame['id'],'sourceIdentity':copy.deepcopy(frame['sourceIdentity']),'camera':copy.deepcopy(frame['camera']),'split':group,'masks':excluded})
        if group=='train':
            training.append({'frameId':frame['id'],'sourceEvidenceId':frame['sourceEvidenceId'],'nativeSha256':frame['nativeSha256'],'displaySha256':frame['displayProxySha256'],'width':frame['width'],'height':frame['height'],'pts':frame['pts'],'timeBaseNumerator':frame['timeBaseNumerator'],'timeBaseDenominator':frame['timeBaseDenominator'],'camera':camera,'masks':excluded})
    dataset={'schema':'forensic-spatial-dataset/v1','sourceGeometrySha256':geometry_sha,'sourceGeometryReceiptId':geometry_receipt_id,'coordinateSystem':COORDINATES,'scope':SCOPE,'policy':copy.deepcopy(policy),'frames':rows,'excluded':[{'frameId':f['id'],'reasons':list(f['reasons'])} for f in geometry['frames'] if f['id'] not in split],'cameraSupport':copy.deepcopy(support),'limitations':list(LIMITATIONS)}
    train={'schema':'forensic-spatial-training/v1','datasetSha256':digest(dataset),'sourceGeometrySha256':geometry_sha,'scope':SCOPE,'coordinateSystem':COORDINATES,'seed':policy['seed'],'initialization':'train-camera-frustum-v1','frames':training,'limitations':list(LIMITATIONS)}
    return dataset,train


def _closed_dataset_policy(policy):
    keys={'version','trainFrameIds','validationFrameIds','heldOutFrameIds','seed','masks'}
    if set(policy)!=keys or policy['version']!='spatial-dataset-policy/v1':
        raise ValueError('Unsupported closed spatial dataset policy')
    if type(policy['seed']) is not int or not 0<=policy['seed']<=2147483647:
        raise ValueError('Dataset seed outside frozen bound')
    groups={'train':policy['trainFrameIds'],'validation':policy['validationFrameIds'],'held-out':policy['heldOutFrameIds']}
    if any(not isinstance(ids,list) or any(not isinstance(i,str) for i in ids) for ids in groups.values()):
        raise ValueError('Split membership must be explicit frame identities')
    if not 3<=len(groups['train'])<=15 or not 1<=len(groups['held-out'])<=6 or len(groups['validation'])>6:
        raise ValueError('Dataset requires >=3 training and 1..6 held-out cameras; validation <=6')
    assigned=[i for ids in groups.values() for i in ids]
    if len(assigned)>16 or len(set(assigned))!=len(assigned):
        raise ValueError('Duplicate, overlapping or over-budget split membership')
    masks=policy['masks']
    if not isinstance(masks,list) or len(masks)>256:
        raise ValueError('Mask list exceeds fixed dataset bound')
    split={i:group for group,ids in groups.items() for i in ids}
    for mask in masks:
        if not isinstance(mask,dict) or set(mask)!={'frameId','x','y','width','height','reason'} or mask['frameId'] not in split:
            raise ValueError('Mask must refer to one frozen registered frame')
        x,y,w,h=(mask[k] for k in ('x','y','width','height'))
        if any(type(v) not in (int,float) or not math.isfinite(v) for v in (x,y,w,h)) or x<0 or y<0 or w<=0 or h<=0 or x+w>1 or y+h>1:
            raise ValueError('Mask rectangle must lie in normalized source coordinates')
        if not isinstance(mask['reason'],str) or not mask['reason'].strip() or len(mask['reason'])>2048:
            raise ValueError('Mask needs a bounded analyst reason')
    return groups,split,masks


def generator_camera(camera):
    slim=slim_camera(camera)
    extras=copy.deepcopy(GENERATOR_CAMERA_EXTRAS)
    return {**slim,**extras}


def freeze_generator_dataset(admission, generator_dataset, policy, dataset_sha=None):
    if not isinstance(admission,dict) or not isinstance(generator_dataset,dict):
        raise ValueError('Generator freeze requires admission and generator dataset objects')
    expected_admission=GENERATOR_DATASET_SCHEMAS.get(generator_dataset.get('schema'))
    if expected_admission is None:
        raise ValueError('Unsupported generator dataset schema')
    admission_schema=admission.get('schema')
    if admission_schema is not None and admission_schema!=expected_admission:
        raise ValueError('Generator admission schema does not match dataset')
    admission_id=admission.get('id')
    authority=generator_dataset.get('cameraAuthority') if isinstance(generator_dataset.get('cameraAuthority'),dict) else {}
    if not isinstance(admission_id,str) or authority.get('admissionId')!=admission_id:
        raise ValueError('Generator freeze admission identity differs')
    if generator_dataset.get('scope')!=GENERATOR_SCOPE or generator_dataset.get('coordinateSystem')!=COORDINATES:
        raise ValueError('Unsupported generator spatial coordinate contract')
    if generator_dataset.get('trainingAuthorized') is not False:
        raise ValueError('Generator dataset trainingAuthorized must remain false')
    if generator_dataset.get('excluded') not in (None, []):
        raise ValueError('Admitted generator fixture cannot omit views')
    groups,split,masks=_closed_dataset_policy(policy)
    if digest(policy)!=digest(generator_dataset.get('policy')):
        raise ValueError('Generator freeze policy differs from the sealed dataset policy')
    frames=generator_dataset.get('frames')
    if not isinstance(frames,list) or len(frames)!=12:
        raise ValueError('Generator freeze requires the sealed twelve-view fixture')
    assigned=[i for ids in groups.values() for i in ids]
    if len({f.get('frameId') for f in frames})!=len(frames) or set(assigned)!={f.get('frameId') for f in frames}:
        raise ValueError('Every generator frame must belong to exactly one frozen split')
    seen={};rows=[];training=[]
    for frame in frames:
        if not isinstance(frame,dict) or frame.get('frameId') not in split:
            raise ValueError('Generator frame is outside the frozen split')
        group=split[frame['frameId']]
        if frame.get('split')!=group:
            raise ValueError('Generator frame split differs from policy')
        identity=frame.get('sourceIdentity')
        if not isinstance(identity,dict) or identity.get('id')!=frame['frameId']:
            raise ValueError('Generator frame differs from its source identity')
        camera=generator_camera(frame['camera'])
        for kind,key in (('native','nativeSha256'),('display','displaySha256')):
            digest_key=identity.get(key)
            if not isinstance(digest_key,str): raise ValueError('Generator source identity is missing observation bytes')
            prior=seen.get((kind,digest_key))
            if prior is not None and prior!=group:
                raise ValueError('Duplicate '+kind+' bytes cross frozen split boundary')
            seen[(kind,digest_key)]=group
        excluded=[{k:copy.deepcopy(v) for k,v in m.items() if k!='frameId'} for m in masks if m['frameId']==frame['frameId']]
        if frame.get('masks') is not None and digest(frame.get('masks'))!=digest(excluded):
            raise ValueError('Generator frame masks differ from policy')
        width,height=identity.get('width'),identity.get('height')
        if type(width) is not int or type(height) is not int or not 16<=width<=1024 or not 16<=height<=1024:
            raise ValueError('Generator observations must be native 16..1024 RGB')
        rows.append({'frameId':frame['frameId'],'sourceIdentity':copy.deepcopy(identity),'camera':camera,'split':group,'masks':excluded})
        if group=='train':
            training.append({'frameId':frame['frameId'],'sourceEvidenceId':identity['sourceEvidenceId'],'nativeSha256':identity['nativeSha256'],'displaySha256':identity['displaySha256'],'width':width,'height':height,'pts':identity.get('pts'),'timeBaseNumerator':identity.get('timeBaseNumerator'),'timeBaseDenominator':identity.get('timeBaseDenominator'),'camera':slim_camera(frame['camera']),'masks':excluded})
    source_sha=dataset_sha if isinstance(dataset_sha,str) and len(dataset_sha)==64 else digest(generator_dataset)
    dataset={'schema':'forensic-spatial-dataset/v1','sourceGeometrySha256':source_sha,'sourceGeometryReceiptId':admission_id,'coordinateSystem':COORDINATES,'scope':GENERATOR_SCOPE,'policy':copy.deepcopy(policy),'frames':rows,'excluded':[],'cameraSupport':copy.deepcopy(GENERATOR_CAMERA_SUPPORT),'limitations':list(GENERATOR_LIMITATIONS)}
    train={'schema':'forensic-spatial-training/v1','datasetSha256':digest(dataset),'sourceGeometrySha256':source_sha,'scope':GENERATOR_SCOPE,'coordinateSystem':COORDINATES,'seed':policy['seed'],'initialization':'train-camera-frustum-v1','frames':training,'limitations':list(GENERATOR_LIMITATIONS)}
    from spatial_math import compute_coverage
    coverage=compute_coverage(rows)
    return dataset,train,coverage
