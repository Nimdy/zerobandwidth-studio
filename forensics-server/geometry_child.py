"""Pinned CPU reference geometry child. Executes only within the forensic sandbox.

COLMAP owns SIFT, robust F/E/H estimators, incremental mapping and Ceres BA.
The explicitly recorded exact L2/ratio/mutual descriptor matcher is ours.
No source directories, output directories, downloads, or GPU are requested.
"""
import copy
import hashlib
import importlib.util
import json
import math
import pathlib
import sys

import numpy as np
import pycolmap as pc
from PIL import Image

VERSION = 'reference-geometry-policy/v1'
COORDINATES = {'handedness':'right','cameraAxes':'x-right-y-down-z-forward','poseConvention':'world-to-camera','scale':'relative'}
MAX_REPORT = 32 * 1024 ** 2
MAX_MATCHES = 200000
# The forensic geometry contract's measurement bound (number() in lib/forensics/geometry-types.ts).
MEASUREMENT_BOUND = 1e15
POINT_EXCLUSION_RULE = ('A stored COLMAP point error is exported unchanged when it is finite, nonnegative and at most 1e15 px. '
    'Otherwise the point is not exported: its observations, feature links, rays and every summary derived from them omit it. '
    'COLMAP 3.13 adds sqrt(DBL_MAX) for each observation it cannot project in front of its camera and averages over the track. '
    'The stored value is recorded here as text; no replacement error is computed, clamped or zero-filled.')


def clean(value):
    if isinstance(value, np.ndarray): return clean(value.tolist())
    if isinstance(value, np.generic): return clean(value.item())
    if isinstance(value, dict): return {str(k):clean(v) for k,v in value.items()}
    if isinstance(value, (list,tuple,set)): return [clean(v) for v in value]
    if isinstance(value,float):
        if not math.isfinite(value): raise ValueError('Non-finite reference result')
        return 0 if value == 0 else value
    if value is None or isinstance(value,(str,int,bool)): return value
    if hasattr(value,'todict'): return clean(value.todict())
    return str(value)


def encoded(value): return json.dumps(clean(value),sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
def digest(value): return hashlib.sha256(encoded(value)).hexdigest()
def write_json(path,value):
    data=encoded(value)
    if len(data)>MAX_REPORT: raise ValueError('Explicit geometry report exceeds 32MiB; reduce frames/features')
    with open(path,'wb') as stream: stream.write(data)


def descriptor_matches(a,b,ratio):
    """One nearest candidate per source descriptor; squared L2 ratio + mutual.
    Exact dense distances are bounded by 4096x4096 float32, never approximate.
    Ties resolve to the first descriptor index. Zero-distance ties are rejected.
    """
    if any(x.ndim!=2 or x.shape[1]!=128 or x.dtype!=np.float32 or len(x)>4096 or not np.isfinite(x).all() for x in (a,b)): raise ValueError('Descriptor shape, type or budget invalid')
    if len(a)==0 or len(b)<2:
        return np.empty((0,2),np.uint32),np.empty((0,),bool),np.empty((0,),bool),np.empty((0,2),np.float32)
    distances=np.maximum(np.float32(0),(a*a).sum(1)[:,None]+(b*b).sum(1)[None,:]-np.float32(2)*a@b.T)
    first=distances.argmin(1);best=distances[np.arange(len(a)),first].copy()
    reverse=distances.argmin(0);distances[np.arange(len(a)),first]=np.inf
    second=distances.min(1)
    candidates=np.column_stack([np.arange(len(a)),first]).astype(np.uint32)
    return candidates,best<ratio*ratio*second,reverse[first]==np.arange(len(a)),np.column_stack([best,second])


def residuals(kind,matrix,a,b,camera,camera2=None):
    if matrix is None: return np.empty((0,),float)
    if kind=='E':
        k=camera.calibration_matrix();k2=(camera2 or camera).calibration_matrix();matrix=np.linalg.inv(k2).T@matrix@np.linalg.inv(k)
    x=np.column_stack([a,np.ones(len(a))]);y=np.column_stack([b,np.ones(len(b))])
    if kind=='H':
        forward=x@matrix.T;backward=y@np.linalg.inv(matrix).T
        if np.any(np.abs(forward[:,2])<1e-12) or np.any(np.abs(backward[:,2])<1e-12):raise ValueError('Unbounded homography projection')
        return np.sqrt(((forward[:,:2]/forward[:,2,None]-b)**2).sum(1)+((backward[:,:2]/backward[:,2,None]-a)**2).sum(1))/math.sqrt(2)
    l2=x@matrix.T;l1=y@matrix
    denominator=(l2[:,:2]**2).sum(1)+(l1[:,:2]**2).sum(1)
    return np.abs((y*l2).sum(1))/np.sqrt(np.maximum(denominator,1e-30))


def camera_for(frame,policy,calibration,focal_factor=1,focal_delta=0):
    w,h=frame['width'],frame['height']
    if calibration is not None:
        if calibration.get('schema')!='camera-calibration/v1' or calibration.get('cameraModel')!='PINHOLE' or calibration.get('width')!=w or calibration.get('height')!=h: raise ValueError('Calibration does not match every source frame')
        params=list(calibration['params']);status='known';description='Analyst-provided calibration claim: '+calibration['source'];uncertainty=str(calibration['uncertaintyPixels'])+' pixels as supplied; not independently calibrated'
    else:
        focal=policy['focalLengthFactor']*max(w,h);params=[focal,focal,w/2,h/2]
        status='estimated' if policy['intrinsicsMode']=='estimated' else 'assumed';description='Initial focalLengthFactor times max image dimension; centered principal point';uncertainty='Unknown calibration uncertainty; lens distortion is not estimated in PINHOLE model'
    params[0]=params[0]*focal_factor+focal_delta;params[1]=params[1]*focal_factor+focal_delta
    camera=pc.Camera(model='PINHOLE',width=w,height=h,params=params)
    camera.has_prior_focal_length=True
    return camera,{'status':status,'source':description,'uncertainty':uncertainty}


def extraction(frames,paths,policy,arrays):
    options=pc.FeatureExtractionOptions();options.use_gpu=False;options.num_threads=1;options.max_image_size=1024
    options.sift.first_octave=0;options.sift.max_num_features=policy['maxFeatures'];options.sift.max_num_orientations=1
    sift=pc.Sift(options,pc.Device.cpu);features={};descriptors={}
    for i,frame in enumerate(frames,1):
        with Image.open(paths[frame['displaySha256']]) as im:
            if im.format!='PNG' or im.size!=(frame['width'],frame['height']) or max(im.size)>1024:raise ValueError('Exact display PNG dimensions exceed or disagree with selection')
            # Explicit display-proxy RGB to Pillow L conversion, no resize/rotation.
            pixels=np.asarray(im.convert('L')).copy()
        keypoints,desc=sift.extract(pixels)
        allowed=np.ones(len(keypoints),bool)
        for mask in frame.get('masks',[]):
            x,y,w,h=(mask[k] for k in ('x','y','width','height'));px=keypoints[:,0]/frame['width'];py=keypoints[:,1]/frame['height']
            allowed &= ~((px>=x)&(px<=x+w)&(py>=y)&(py<=y+h))
        if len(keypoints)>8192:raise ValueError('Raw reference extractor exceeds 8192-feature hard bound')
        raw_indices=np.flatnonzero(allowed)
        ranked=raw_indices[np.argsort(-keypoints[raw_indices,2],kind='stable')]
        retained=np.sort(ranked[:policy['maxFeatures']])
        arrays['frame_%d_raw_keypoints'%i]=keypoints;arrays['frame_%d_raw_descriptors'%i]=desc
        arrays['frame_%d_retained_indices'%i]=retained
        features[i]=keypoints[retained];descriptors[i]=desc[retained];arrays['frame_%d_keypoints'%i]=features[i];arrays['frame_%d_descriptors'%i]=descriptors[i];arrays['frame_%d_mask_retained'%i]=allowed
    recorded=clean(options.todict());recorded['ownedPostSelection']={'rule':'mask first; largest scale, original-index tie break; output original-index order','maxAcceptedFeatures':policy['maxFeatures'],'maxRawFeatures':8192,'rawAndRetainedIndices':'features.npz'}
    return features,descriptors,recorded


def ba_snapshot(rec,arrays,prefix,phase):
    """Freeze the exact explicit-BA state and unweighted pixel residuals.

    Raw finite residuals and observation identities live in the bounded NPZ;
    missing projections have separate identities/reason codes, never zero error.
    """
    cameras={};ids=sorted(rec.reg_image_ids())
    for i in ids:
        image=rec.images[i];pose=image.cam_from_world();camera=rec.cameras[image.camera_id]
        cameras[str(i)]=clean({'R':pose.rotation.matrix(),'t':pose.translation,'cameraId':int(image.camera_id),'model':str(camera.model),'width':int(camera.width),'height':int(camera.height),'params':camera.params})
    point_ids=sorted(rec.points3D);points=np.asarray([rec.points3D[i].xyz for i in point_ids],dtype=np.float64).reshape((-1,3)).copy()
    arrays[prefix+'_'+phase+'_point_ids']=np.asarray(point_ids,np.uint64)
    arrays[prefix+'_'+phase+'_points']=points
    identities=[];errors=[];projected_values=[];missing=[];missing_codes=[]
    reasons={'unregistered-image':1,'invalid-observation':2,'invalid-camera-coordinate':3,'nonpositive-depth':4,'projection-unavailable':5,'nonfinite-residual':6}
    for pid in point_ids:
        point=rec.points3D[pid]
        for element in point.track.elements:
            identity=[int(element.image_id),int(element.point2D_idx),int(pid)];reason=None;projection=None;error=None
            if element.image_id not in ids:reason='unregistered-image'
            else:
                image=rec.images[element.image_id];camera=rec.cameras[image.camera_id];observed=np.asarray(image.points2D[element.point2D_idx].xy,float);coordinate=np.asarray(image.cam_from_world()*point.xyz,float)
                if observed.shape!=(2,) or not np.isfinite(observed).all():reason='invalid-observation'
                elif coordinate.shape!=(3,) or not np.isfinite(coordinate).all():reason='invalid-camera-coordinate'
                elif coordinate[2]<=0:reason='nonpositive-depth'
                else:
                    projection=camera.img_from_cam(coordinate)
                    if projection is None or np.asarray(projection).shape!=(2,) or not np.isfinite(projection).all():reason='projection-unavailable'
                    else:
                        error=float(np.linalg.norm(np.asarray(projection)-observed))
                        if not math.isfinite(error):reason='nonfinite-residual'
            if reason is None:identities.append(identity);errors.append(error);projected_values.append(projection)
            else:missing.append(identity);missing_codes.append(reasons[reason])
    stem=prefix+'_'+phase+'_residual_';values=np.asarray(errors,dtype=np.float64)
    arrays[stem+'px']=values;arrays[stem+'observation_ids']=np.asarray(identities,dtype=np.uint64).reshape((-1,3));arrays[stem+'projected_xy']=np.asarray(projected_values,dtype=np.float64).reshape((-1,2))
    arrays[stem+'missing_ids']=np.asarray(missing,dtype=np.uint64).reshape((-1,3));arrays[stem+'missing_codes']=np.asarray(missing_codes,dtype=np.uint8)
    distribution={'count':len(errors),'missingCount':len(missing),'rmsPx':float(np.sqrt(np.mean(values*values))) if len(values) else None,'medianPx':float(np.median(values)) if len(values) else None,'p95Px':float(np.quantile(values,.95)) if len(values) else None,'maxPx':float(np.max(values)) if len(values) else None,'arrayPrefix':stem,'identityColumns':['imageId','point2DIndex','point3DId'],'missingReasonCodes':reasons,'missingReasons':{name:missing_codes.count(code) for name,code in reasons.items()},'measurement':'Unweighted Euclidean reprojection error in pixels; not robust-loss Ceres cost. Missing projections are separately indexed, never zero-filled measurements.'}
    solution_sha=digest({'cameras':cameras,'pointIds':point_ids,'points':points})
    return {'cameras':cameras,'solutionSha256':solution_sha,'residualDistribution':distribution}


def ba(rec,options,arrays,prefix):
    ids=list(rec.reg_image_ids());cfg=pc.BundleAdjustmentConfig()
    for i in ids:cfg.add_image(i)
    cfg.fix_gauge(pc.BundleAdjustmentGauge.TWO_CAMS_FROM_WORLD)
    point_ids=sorted(rec.points3D);arrays[prefix+'_ba_point_ids']=np.asarray(point_ids,np.uint64)
    initial=ba_snapshot(rec,arrays,prefix+'_ba','initial')
    summary=pc.create_default_bundle_adjuster(options,cfg,rec).solve()
    final=ba_snapshot(rec,arrays,prefix+'_ba','final')
    return {'scope':'Explicit final BA pass after incremental mapper adjustments; internal mapper passes are not represented as this before/after pair.','gauge':'TWO_CAMS_FROM_WORLD','loss':str(options.loss_function_type),'parameterGroups':{'focalLength':options.refine_focal_length,'principalPoint':options.refine_principal_point,'extraParams':options.refine_extra_params,'cameraPoses':options.refine_rig_from_world,'sensorFromRig':options.refine_sensor_from_rig},'options':options.todict(),'initialCameras':initial['cameras'],'finalCameras':final['cameras'],'initialSolutionSha256':initial['solutionSha256'],'finalSolutionSha256':final['solutionSha256'],'solutionHashMaterial':'Canonical JSON of cameras (R,t,model,dimensions,intrinsic params,cameraId), sorted pointIds and matching point coordinates.','initialResidualDistribution':initial['residualDistribution'],'finalResidualDistribution':final['residualDistribution'],'initialCost':summary.initial_cost,'finalCost':summary.final_cost,'termination':str(summary.termination_type),'summary':summary.todict(),'pointArraysPrefix':prefix+'_ba_'}


def mapper_ba_record(mapper,rec,mapper_options,ba_options,arrays,prefix):
    initial=ba_snapshot(rec,arrays,prefix,'initial')
    result=mapper.adjust_global_bundle(mapper_options,ba_options)
    final=ba_snapshot(rec,arrays,prefix,'final')
    return {'scope':'One existing IncrementalMapper.adjust_global_bundle call; snapshots surround that exact call.','initial':initial,'final':final,'arrayPrefix':prefix,'returnedSuccess':result if type(result) is bool else None,'returnedType':type(result).__name__,'options':ba_options.todict(),'mapperOptions':mapper_options.todict(),'internalDiagnostics':{'iterations':None,'convergence':None,'gauge':None,'reason':'This pycolmap call does not return its internal Ceres summary or gauge configuration; its pinned reference implementation owns those decisions.'}}


def stored_point_error(value):
    """COLMAP's stored point error when it is a valid measurement, else None and why it is not."""
    error=float(value)
    if not math.isfinite(error):return None,'non-finite'
    if error<0:return None,'negative'
    if error>MEASUREMENT_BOUND:return None,'exceeds-bound'
    return error,None


def sparse_points(rec,registered):
    """Exported points, their per-observation errors and pairwise ray angles.

    A point whose stored error is not a valid measurement is excluded before any
    observation, feature link or ray is recorded, so nothing exported refers to it.
    """
    observations={};angles=[];point_rows=[];excluded=[]
    for pid,point in rec.points3D.items():
        stored,reason=stored_point_error(point.error)
        if reason is not None:
            excluded.append({'id':str(pid),'reason':reason,'storedError':repr(float(point.error)),'trackLength':len(point.track.elements)});continue
        rays=[]
        for element in point.track.elements:
            if element.image_id not in registered:continue
            im=rec.images[element.image_id];pose=im.cam_from_world();camera=rec.cameras[im.camera_id];projected=camera.img_from_cam(pose*point.xyz)
            if projected is None:continue
            observed=im.points2D[element.point2D_idx].xy;error=float(np.linalg.norm(projected-observed));observations[(element.image_id,element.point2D_idx)]=(str(pid),error)
            ray=point.xyz-im.projection_center();length=np.linalg.norm(ray)
            if length>0:rays.append(ray/length)
        for a in range(len(rays)):
            for b in range(a+1,len(rays)):angles.append(float(np.degrees(np.arccos(np.clip(rays[a]@rays[b],-1,1)))))
        point_rows.append({'id':str(pid),'xyz':point.xyz,'rgb':None,'trackLength':len(point.track.elements),'reprojectionErrorPx':stored,'flags':[]})
    return observations,angles,point_rows,excluded


def record_point_exclusions(result,details,excluded):
    """Every solution records its exclusions, including none; a nonzero count is also a geometry diagnostic."""
    details['pointExclusions']={'rule':POINT_EXCLUSION_RULE,'boundPx':MEASUREMENT_BOUND,'count':len(excluded),'points':excluded}
    if excluded:result['diagnostics'].append('Excluded %d reconstructed point(s) whose stored COLMAP reprojection error is not a valid measurement (non-finite, negative or above 1e15 px); their observations, feature links and derived support are omitted, not clamped, zeroed or recomputed. solver-details.json pointExclusions records each.'%len(excluded))


def translation_pair_support(accepted, reference_inliers, essential_mask, homography_mask, array_prefix, arrays):
    """Keep the exact E / reference / H correspondence intersection auditable."""
    reference_mask=np.asarray([tuple(pair) in reference_inliers for pair in accepted],bool)
    available=essential_mask is not None and homography_mask is not None
    if available:
        essential_mask=np.asarray(essential_mask,bool);homography_mask=np.asarray(homography_mask,bool)
        if essential_mask.shape!=reference_mask.shape or homography_mask.shape!=reference_mask.shape:raise ValueError('Competing model masks differ from accepted correspondence order')
        outside=essential_mask&reference_mask&~homography_mask
    else:outside=np.empty((0,),bool)
    arrays[array_prefix+'_translation_discriminating']=outside
    return {'available':available,'essentialReferenceOutsideHomographyCount':int(outside.sum()) if available else None,'maskArray':array_prefix+'_translation_discriminating','acceptedCorrespondenceArrayPrefix':array_prefix,'reason':None if available else 'Essential or homography model unavailable; an untested homography alternative is not empty support'}


def translation_discrimination(frame_ids, pair_records, minimum_inliers, calibration, intrinsics_mode):
    """A fixed/estimated K fit is not independent evidence against a homography."""
    vertices=list(frame_ids);adjacency={key:set() for key in vertices};edges=[]
    for record in pair_records:
        a,b=record['frameA'],record['frameB'];support=record['translationSupport']
        if a not in adjacency or b not in adjacency:continue
        count=support['essentialReferenceOutsideHomographyCount']
        if support['available'] and count is not None and count>=minimum_inliers:
            adjacency[a].add(b);adjacency[b].add(a);edges.append({'frameA':a,'frameB':b,'supportCount':count,'maskArray':support['maskArray']})
    unseen=set(vertices);components=[]
    for start in vertices:
        if start not in unseen:continue
        todo=[start];seen=set()
        while todo:
            current=todo.pop()
            if current not in seen:seen.add(current);todo.extend(adjacency[current]-seen)
        unseen-=seen;components.append([key for key in vertices if key in seen])
    connected=len(vertices)>=2 and len(components)==1
    conditional_calibration=calibration is not None
    return {'version':'reference-off-homography-support/v1','intrinsicsMode':intrinsics_mode,'calibrationClaim':{'source':calibration['source'],'uncertaintyPixels':calibration['uncertaintyPixels'],'interpretation':'Acquired analyst-provided calibration claim, not independently verified'} if conditional_calibration else None,'minimumInliers':minimum_inliers,'minimumSource':'Existing TwoViewGeometryOptions.min_num_inliers','maskDefinition':'Independent essential inlier AND actual reference two-view inlier AND NOT independent homography inlier, in recorded accepted-correspondence order','registeredFrameIds':vertices,'edges':edges,'components':components,'connected':connected,'required':not conditional_calibration,'status':'conditional-on-acquired-calibration' if conditional_calibration else 'supported-outside-homography' if connected else 'unresolved-calibration-homography-alternative','ambiguous':not conditional_calibration and not connected,'limitations':['This tests translation-discriminating support, not physical scene truth.','Missing/failed H is untested, not proof of non-homographic motion.','Connected support does not independently calibrate a lens or rule out every scene/model mismatch.']}


def solve(frames,features,descriptors,policy,calibration,arrays,prefix='baseline',subset=None,ratio_factor=1,focal_factor=1,focal_delta=0,ba_iterations=40):
    selected=list(features) if subset is None else list(subset)
    db=pc.Database.open(':memory:');cameras={};intrinsics={};pairs=[];models_evidence=[];configs=[];match_total=0;edges=[];rotation_edges=[]
    for i in selected:
        camera,source=camera_for(frames[i-1],policy,calibration,focal_factor,focal_delta);camera.camera_id=i;db.write_camera(camera,True);cameras[i]=camera;intrinsics[i]=source
        sensor=pc.sensor_t(type=pc.SensorType.CAMERA,id=i);rig=pc.Rig(rig_id=i);rig.add_ref_sensor(sensor);db.write_rig(rig,True)
        frame=pc.Frame(frame_id=i,rig_id=i);frame.add_data_id(pc.data_t(sensor_id=sensor,id=i));db.write_frame(frame,True)
        image=pc.Image(name=str(i),camera_id=i,image_id=i);image.frame_id=i;db.write_image(image,True);db.write_keypoints(i,features[i])
    ransac=pc.RANSACOptions();ransac.random_seed=policy['randomSeed'];ransac.max_error=policy['ransacMaxError'];ransac.max_num_trials=10000
    geometry_options=pc.TwoViewGeometryOptions();geometry_options.ransac=ransac;geometry_options.min_num_inliers=15;geometry_options.compute_relative_pose=True
    for a_index,i in enumerate(selected):
        for j in selected[a_index+1:]:
            candidate,ratio_ok,mutual_ok,distances=descriptor_matches(descriptors[i],descriptors[j],policy['matchRatio']*ratio_factor)
            match_total+=len(candidate)
            if match_total>MAX_MATCHES:raise ValueError('Explicit correspondence budget exceeded; reduce frame/feature count')
            accepted_mask=ratio_ok&mutual_ok;accepted=candidate[accepted_mask];tag=prefix+'_pair_%d_%d'%(i,j)
            arrays[tag+'_candidate']=candidate;arrays[tag+'_ratio']=ratio_ok;arrays[tag+'_mutual']=mutual_ok;arrays[tag+'_distances_squared']=distances
            db.write_matches(i,j,accepted)
            g=pc.estimate_two_view_geometry(cameras[i],features[i][:,:2],cameras[j],features[j][:,:2],accepted,geometry_options)
            db.write_two_view_geometry(i,j,g);configs.append(int(g.config));inliers={tuple(x) for x in g.inlier_matches.tolist()};arrays[tag+'_geometric_inliers']=g.inlier_matches
            if len(inliers)>=15:edges.append((i,j))
            x=features[i][accepted[:,0],:2].astype(float);y=features[j][accepted[:,1],:2].astype(float);models=[];raw_models=[]
            for kind,minimum in [('F',8),('E',5),('H',4)]:
                result=None;reason=[];matrix=None;rr=np.empty((0,))
                if len(accepted)>=minimum:
                    if kind=='F':result=pc.estimate_fundamental_matrix(x,y,ransac)
                    elif kind=='E':result=pc.estimate_essential_matrix(x,y,cameras[i],cameras[j],ransac)
                    else:result=pc.estimate_homography_matrix(x,y,ransac)
                if result is not None:
                    matrix=np.asarray(result[kind]);mask=np.asarray(result['inlier_mask'],bool)
                    try:rr=residuals(kind,matrix,x,y,cameras[i],cameras[j])
                    except (ValueError,np.linalg.LinAlgError):matrix=None;reason.append('Residual projection unbounded; model unavailable')
                    arrays[tag+'_'+kind+'_inliers']=mask
                    if kind=='H' and matrix is not None and int(mask.sum())>=30 and int(g.config) in (4,5,6) and 0<=g.tri_angle<=math.radians(1):
                        projected=rotation_from_homography(matrix,cameras[i].calibration_matrix(),cameras[j].calibration_matrix())
                        if projected is not None:
                            rotation,projection=projected
                            projection['referenceRelativeRotation']=g.cam2_from_cam1.rotation.matrix()
                            projection['referenceTriangulationAngleDegrees']=math.degrees(g.tri_angle)
                            projection['supportArray']=tag+'_H_inliers'
                            rotation_edges.append((i,j,rotation,x[mask],y[mask],accepted[mask],projection))
                    support_points=x[mask]
                    occupied=np.unique(np.minimum((support_points/np.array([frames[i-1]['width'],frames[i-1]['height']])*4).astype(int),3),axis=0) if len(support_points) else np.empty((0,2))
                    singular=np.linalg.svd(np.asarray(result[kind]),compute_uv=False)
                    raw_models.append({'kind':kind,'raw':result,'supportArray':tag+'_'+kind+'_inliers','spatialSupport':{'grid':'4x4 source-image cells','occupiedCells':len(occupied),'totalCells':16,'boundingBox':np.concatenate([support_points.min(0),support_points.max(0)]) if len(support_points) else None},'matrixSingularValues':singular,'matrixConditionNumber':float(singular[0]/singular[-1]) if singular[-1]>1e-15 and singular[0]/singular[-1]<1e15 else None,'conditioningLimitation':'F/E are rank deficient by construction; matrix condition is not a calibrated pose uncertainty.'})
                if matrix is None:reason.append('Robust model unavailable at recorded bound or too few accepted matches')
                models.append({'kind':kind,'matrix':matrix,'inlierCount':int(result['num_inliers']) if result else 0,'residualsPx':rr,'limitations':reason+(['Sampson approximation in pixel coordinates'] if kind!='H' else ['Symmetric transfer RMS in pixels'])})
            geometry_residual={tuple(pair):float(error) for pair,error in zip(accepted,residuals('F',g.F, x,y,cameras[i]))} if len(accepted) and np.isfinite(g.F).all() and np.linalg.norm(g.F)>0 else {}
            matches=[]
            for k,pair in enumerate(candidate):
                key=tuple(pair);state='inlier' if key in inliers else 'accepted' if accepted_mask[k] else 'rejected'
                reason=None if state!='rejected' else 'ratio-rejected' if not ratio_ok[k] else 'mutual-rejected'
                matches.append({'featureA':str(int(pair[0])),'featureB':str(int(pair[1])),'state':state,'residualPx':geometry_residual.get(key),'reason':reason})
            pairs.append({'frameA':frames[i-1]['id'],'frameB':frames[j-1]['id'],'counts':{'candidate':len(candidate),'accepted':len(accepted),'inliers':len(inliers),'rejected':int((~accepted_mask).sum())},'models':models,'matches':matches})
            model_masks={model['kind']:next((raw['raw']['inlier_mask'] for raw in raw_models if raw['kind']==model['kind']),None) if model['matrix'] is not None else None for model in models}
            translation_support=translation_pair_support(accepted,inliers,model_masks['E'],model_masks['H'],tag,arrays)
            models_evidence.append({'frameA':frames[i-1]['id'],'frameB':frames[j-1]['id'],'config':str(pc.TwoViewGeometryConfiguration(g.config)),'configurationValue':int(g.config),'rawModels':raw_models,'acceptedArrayPrefix':tag,'translationSupport':translation_support})
    adjacency={i:set() for i in selected}
    for i,j in edges:adjacency[i].add(j);adjacency[j].add(i)
    seen=set();components=0
    for i in selected:
        if i in seen:continue
        components+=1;todo=[i]
        while todo:
            j=todo.pop()
            if j not in seen:seen.add(j);todo.extend(adjacency[j]-seen)
    rec=pc.Reconstruction();mapper=None;ba_record=None;initial_pair=None;mapper_ba_records=[]
    opts=pc.IncrementalMapperOptions();opts.num_threads=1;opts.random_seed=policy['randomSeed'];opts.init_min_num_inliers=30;opts.init_min_tri_angle=4;opts.init_max_error=policy['ransacMaxError'];opts.abs_pose_max_error=policy['ransacMaxError']*2;opts.abs_pose_min_num_inliers=20;opts.abs_pose_refine_focal_length=policy['intrinsicsMode']=='estimated';opts.abs_pose_refine_extra_params=False
    triangulation=pc.IncrementalTriangulatorOptions();triangulation.random_seed=policy['randomSeed'];triangulation.ignore_two_view_tracks=False
    ba_options=pc.BundleAdjustmentOptions();ba_options.use_gpu=False;ba_options.refine_focal_length=policy['intrinsicsMode']=='estimated';ba_options.refine_principal_point=False;ba_options.refine_extra_params=False;ba_options.refine_sensor_from_rig=False;ba_options.print_summary=False;ba_options.loss_function_type=pc.LossFunctionType.SOFT_L1;ba_options.loss_function_scale=1;ba_options.solver_options.num_threads=1;ba_options.solver_options.max_num_iterations=ba_iterations;ba_options.solver_options.max_solver_time_in_seconds=60
    if edges:
        cache=pc.DatabaseCache.create(db,15,False,set());mapper=pc.IncrementalMapper(cache);mapper.begin_reconstruction(rec)
        initial_pair=mapper.find_initial_image_pair(opts,-1,-1)
        if initial_pair is not None:
            pair,pose=initial_pair;mapper.register_initial_image_pair(opts,*pair,pose)
            for i in pair:mapper.triangulate_image(triangulation,i)
            if rec.num_points3D():mapper_ba_records.append(mapper_ba_record(mapper,rec,opts,ba_options,arrays,prefix+'_mapper_ba_0'))
            for _ in range(len(selected)):
                progress=False
                for i in mapper.find_next_images(opts):
                    if mapper.register_next_image(opts,i):mapper.triangulate_image(triangulation,i);progress=True
                if not progress:break
                mapper_ba_records.append(mapper_ba_record(mapper,rec,opts,ba_options,arrays,prefix+'_mapper_ba_'+str(len(mapper_ba_records))))
            if rec.num_points3D():ba_record=ba(rec,ba_options,arrays,prefix)
            rec.update_point_3d_errors()
        mapper.end_reconstruction(False)
    db.close()
    registered=set(rec.reg_image_ids());observations,angles,point_rows,excluded_points=sparse_points(rec,registered)
    output_frames=[];all_errors=[];focal_drifts=[]
    for i,frame in enumerate(frames,1):
        selected_i=i in selected;is_registered=i in registered;camera=None
        errors=[error for (image_id,_),(pid,error) in observations.items() if image_id==i];all_errors.extend(errors)
        if is_registered:
            im=rec.images[i];pose=im.cam_from_world();c=rec.cameras[im.camera_id];initial=cameras[i].params
            focal_drifts.append(float(max(abs(c.params[0]/initial[0]-1),abs(c.params[1]/initial[1]-1))))
            camera={'model':'PINHOLE','params':c.params,'intrinsicsSource':intrinsics[i],'worldToCameraR':pose.rotation.matrix(),'worldToCameraT':pose.translation,'center':im.projection_center(),'trackCount':len(errors),'reprojectionRmsPx':float(np.sqrt(np.mean(np.square(errors)))) if errors else None}
        src=source_identity(frame)
        output_frames.append({'id':frame['id'],'sourceEvidenceId':frame['sourceEvidenceId'],'streamIndex':frame['streamIndex'],'decodedOrdinal':frame['decodedOrdinal'],'pts':frame['pts'],'timeBaseNumerator':frame['timeBaseNumerator'],'timeBaseDenominator':frame['timeBaseDenominator'],'nativeSha256':frame['nativeSha256'],'displayProxySha256':frame['displaySha256'],'width':frame['width'],'height':frame['height'],'ordering':i-1,'sourceIdentity':src,'state':'registered' if is_registered else 'unregistered' if selected_i else 'rejected','reasons':[] if is_registered else ['Not selected by this sensitivity axis' if not selected_i else 'No reference pose registered; translation and depth unresolved'],'camera':camera,'features':[{'id':str(k),'xy':key[:2],'scale':float(key[2]),'orientation':float(key[3]),'pointId':observations.get((i,k),(None,None))[0],'reprojectionErrorPx':observations.get((i,k),(None,None))[1]} for k,key in enumerate(features[i])]})
    rotation_observation=None;rotation_attempt=None
    if len(registered)<3:
        rotation_attempt=observe_rotations(selected,rotation_edges,cameras,frames,output_frames,policy)
        rotation_observation=rotation_attempt if rotation_attempt['accepted'] else None
        if rotation_observation:
            for i in selected:output_frames[i-1]['camera']['intrinsicsSource']=intrinsics[i]
            point_rows=[]
            for row in output_frames:
                for feature in row['features']:feature['pointId']=None;feature['reprojectionErrorPx']=None
    median_angle=float(np.median(angles)) if angles else None;mean_error=float(np.sqrt(np.mean(np.square(all_errors)))) if all_errors else None
    degenerate=[]
    if components!=1:degenerate.append('disconnected-match-graph')
    if median_angle is None or median_angle<1:degenerate.append('insufficient-triangulation-parallax')
    if not registered:degenerate.append('no-registered-reconstruction')
    if len(point_rows)>=8:
        xyz=np.asarray([p['xyz'] for p in point_rows]);singular=np.linalg.svd(xyz-xyz.mean(0),compute_uv=False)
        if singular[0]>0 and singular[-1]/singular[0]<.001:degenerate.append('near-planar-reconstructed-support')
    translation_evidence=translation_discrimination([frames[i-1]['id'] for i in selected if i in registered],models_evidence,geometry_options.min_num_inliers,calibration,policy['intrinsicsMode'])
    if registered and not rotation_observation and translation_evidence['ambiguous']:degenerate.append('calibration-homography-ambiguity')
    if rotation_observation:degenerate=['translation-and-depth-unobservable']
    support={'connectedComponents':components,'medianTriangulationAngleDegrees':median_angle,'rotationOnly':rotation_observation is not None,'staticSceneSupport':'supported' if rotation_observation or len(registered)>=3 and mean_error is not None and mean_error<=3 and components==1 else 'insufficient','intrinsicsStable':True if rotation_observation else max(focal_drifts)<=.05 if focal_drifts else None,'degeneracies':degenerate}
    result={'schema':'forensic-geometry/v1','coordinateSystem':COORDINATES,'chronology':'timed','frames':output_frames,'points':point_rows,'pairs':pairs,'support':support,'diagnostics':['Recovered %d/%d cameras, %d sparse tracks'%(len(registered),len(selected),len(point_rows)), '%d/%d pairs support homography/rotation alternatives; pair classification alone is not scene degeneracy'%(sum(x in (4,5,6) for x in configs),len(configs)), 'Translation discrimination: '+translation_evidence['status']],'limitations':['Relative scale and arbitrary global coordinate gauge; no metric units.','Static-scene support means consistency of selected matched observations, not proof the entire scene is static.','SIFT runs on exact PNG display proxies converted to grayscale by Pillow; native source bytes remain unchanged.','No calibrated overall confidence or authenticity inference.','Homography support can coexist with translation; it does not alone establish pure rotation.','intrinsicsStable records solver-parameter stability only; fixed focal lengths do not demonstrate absence of zoom or correctness of calibration.','An acquired analyst calibration permits reconstruction conditional on that stated calibration and uncertainty; it is not independently verified.','When calibration/homography ambiguity is recorded, retained poses, points and descriptive fits are candidate model outputs, not established physical translation.']}
    details={'engine':'pycolmap','version':pc.__version__,'hasCuda':pc.has_cuda,'matcher':{'implementation':'owned-exact-l2-ratio-mutual/v1','distance':'squared L2 on COLMAP float32 RootSIFT descriptors','ratio':policy['matchRatio']*ratio_factor,'mutual':True,'tiePolicy':'first nearest index; equal zero first/second rejected'},'mapperOptions':opts.todict(),'triangulationOptions':triangulation.todict(),'robustOptions':ransac.todict(),'twoViewOptions':geometry_options.todict(),'bundleAdjustment':ba_record,'mapperBundleAdjustments':mapper_ba_records,'bundleAdjustmentLimitations':['Mapper internal iteration, convergence and gauge diagnostics are not exposed by this binding; before/after snapshots and returned status are recorded for each call. The explicit final BA pass has its own separate Ceres summary and gauge.'],'initialPair':list(initial_pair[0]) if initial_pair else None,'pairModels':models_evidence,'featureCounts':{str(i):len(features[i]) for i in selected},'candidateCount':match_total,'baselineFeaturesReused':prefix!='baseline','rotationObservation':rotation_observation,'rotationAttempt':rotation_attempt,'registeredCount':sum(row['camera'] is not None for row in output_frames),'pointCount':len(point_rows),'reprojectionRmsPx':mean_error}
    details['translationDiscrimination']=translation_evidence
    record_point_exclusions(result,details,excluded_points)
    details['intrinsicsStability']={'meaning':'Solver-parameter stability, not independent calibration or absence-of-zoom evidence','focalRefinementEnabled':policy['intrinsicsMode']=='estimated','maximumRelativeFocalChangeFromInitial':max(focal_drifts) if focal_drifts else None,'relativeChangeBound':.05,'rotationCompatibleModel':rotation_observation is not None,'fixedByPolicy':policy['intrinsicsMode']!='estimated'}
    return clean(result),clean(details)


def rotation_from_homography(h,k1,k2):
    """Closest proper SO(3) to calibrated reference H; not a depth estimator."""
    h=np.asarray(h,float)
    if h.shape!=(3,3) or not np.isfinite(h).all():return None
    calibrated=np.linalg.inv(k2)@h@k1
    determinant=float(np.linalg.det(calibrated))
    if abs(determinant)<1e-15:return None
    # A homography's scalar sign is arbitrary. Positive determinant fixes it.
    if determinant<0:calibrated=-calibrated
    u,s,vt=np.linalg.svd(calibrated)
    if s[-1]<=1e-12 or s[0]/s[-1]>1e6:return None
    correction=np.eye(3);correction[2,2]=np.linalg.det(u@vt)
    rotation=u@correction@vt
    return rotation,{'method':'calibrated-reference-H-nearest-proper-SO3/v1','normalizedSingularValues':s/np.mean(s),'rawHomography':h,'limitations':['Polar projection is a rotation model candidate, not proof of pure rotation; all-pair image residuals must pass.']}


def observe_rotations(selected,edges,cameras,frames,output_frames,policy):
    """Orientations from calibrated reference H polar projection, never fake centers.
    The observed model is rotation-compatible. Subpixel translation is unresolved.
    Its pixel fit is checked on all supported edge observations, not assumed from H.
    """
    attempt={'accepted':False,'method':'calibrated-reference-H-nearest-proper-SO3/v1','reason':None,'edges':[],'rmsPx':None,'p95Px':None}
    if len(selected)<2 or not edges:
        attempt['reason']='Too few supported calibrated homography edges';return attempt
    adjacency={i:[] for i in selected}
    for i,j,r,a,b,matches,projection in edges:
        adjacency[i].append((j,r));adjacency[j].append((i,r.T))
    origin=max(selected,key=lambda i:len(adjacency[i]));rotations={origin:np.eye(3)};todo=[origin]
    while todo:
        i=todo.pop(0)
        for j,r in adjacency[i]:
            if j not in rotations:rotations[j]=r@rotations[i];todo.append(j)
    if len(rotations)!=len(selected):
        attempt['reason']='Rotation-compatible edge graph is disconnected';return attempt
    # Fixed-budget chordal SO(3) averaging uses every reference-H edge. It is
    # an explicit orientation-only numerical fit, not COLMAP BA or 3D recovery.
    averaging_iterations=0
    for iteration in range(32):
        updated={origin:np.eye(3)};maximum_change=0.
        for i in selected:
            if i==origin:continue
            aggregate=sum((r.T@rotations[j] for j,r in adjacency[i]),np.zeros((3,3)))
            u,_,vt=np.linalg.svd(aggregate);correction=np.eye(3);correction[2,2]=np.linalg.det(u@vt)
            updated[i]=u@correction@vt;maximum_change=max(maximum_change,float(np.linalg.norm(updated[i]-rotations[i])))
        rotations=updated;averaging_iterations=iteration+1
        if maximum_change<1e-10:break
    errors={i:[] for i in selected};feature_ids={i:set() for i in selected};edge_reports=[]
    for i,j,_,a,b,matches,projection in edges:
        relative=rotations[j]@rotations[i].T
        h=cameras[j].calibration_matrix()@relative@np.linalg.inv(cameras[i].calibration_matrix())
        rr=residuals('H',h,a,b,cameras[i]);rms=float(np.sqrt(np.mean(rr*rr)))
        edge_reports.append({'frameA':frames[i-1]['id'],'frameB':frames[j-1]['id'],'symmetricTransferRmsPx':rms,'count':len(rr),'projection':projection})
        errors[i].extend(rr.tolist());errors[j].extend(rr.tolist());feature_ids[i].update(matches[:,0].tolist());feature_ids[j].update(matches[:,1].tolist())
    all_errors=np.asarray([x for values in errors.values() for x in values]);rms=float(np.sqrt(np.mean(all_errors**2)));p95=float(np.quantile(all_errors,.95))
    attempt.update({'rmsPx':rms,'p95Px':p95,'edges':edge_reports})
    if rms>policy['ransacMaxError'] or p95>policy['ransacMaxError']*2:
        attempt['reason']='All-edge rotation pixel fit exceeds explicit residual bounds';return attempt
    for i in selected:
        frame=output_frames[i-1];c=cameras[i]
        _,intrinsics=camera_for(frames[i-1],policy,None)
        # Caller replaces this with exact provided-calibration provenance.
        frame['camera']={'model':'PINHOLE','params':c.params,'intrinsicsSource':intrinsics,'worldToCameraR':rotations[i],'worldToCameraT':None,'center':None,'trackCount':len(feature_ids[i]),'reprojectionRmsPx':float(np.sqrt(np.mean(np.square(errors[i]))))}
        frame['state']='registered';frame['reasons']=[]
    return {'accepted':True,'reason':None,'method':'calibrated-reference-H-nearest-proper-SO3/v1','originFrame':frames[origin-1]['id'],'rmsPx':rms,'p95Px':p95,'thresholdRmsPx':policy['ransacMaxError'],'thresholdP95Px':policy['ransacMaxError']*2,'maximumReferenceTriangulationAngleDegrees':1,'orientationFit':{'method':'owned-chordal-SO3-all-reference-H-edges/v1','iterations':averaging_iterations,'maximumIterations':32,'convergenceFrobenius':1e-10,'edgeWeights':'equal per supported reference H edge'},'edges':edge_reports,'translation':'unobservable; null, not asserted zero','limitations':['Rotation-compatible pixel transfer does not prove zero translation, scene depth or an absence of planar ambiguity.','The orientations share an arbitrary anchor; no camera centers or 3D structure are inferred.']}


SOURCE_KEYS=('id','sourceEvidenceId','receiptId','streamIndex','decodedOrdinal','pts','timeBaseNumerator','timeBaseDenominator','nativeSha256','displaySha256','nativeArtifactId','displayArtifactId','width','height','bitDepth','nativePixelFormat','decoderBuild','conversionPath','displayConversion','statistics','inputOrder')
def source_identity(frame): return {k:copy.deepcopy(frame[k]) for k in SOURCE_KEYS}
def restore_rejected(result,selection):
    existing={f['id']:f for f in result['frames']};rows=[]
    for index,frame in enumerate(selection['frames']):
        if frame['id'] in existing: row=existing[frame['id']]
        else:
            row={k:copy.deepcopy(frame[k]) for k in ('id','sourceEvidenceId','streamIndex','decodedOrdinal','pts','timeBaseNumerator','timeBaseDenominator','nativeSha256','width','height')}
            row.update({'displayProxySha256':frame['displaySha256'],'sourceIdentity':source_identity(frame),'state':'rejected','reasons':list(frame['rejectionReasons']),'camera':None,'features':[]})
        row['ordering']=index;rows.append(row)
    result['frames']=rows


def main():
    if pc.__version__!='3.13.0' or pc.has_cuda:raise RuntimeError('Pinned CPU reference identity mismatch')
    pc.logging.logtostderr=True;pc.logging.minloglevel=pc.logging.WARNING
    request_path=pathlib.Path(sys.argv[1]);destination=pathlib.Path(sys.argv[2]);raw=request_path.read_bytes()
    if len(raw)>4*1024**2:raise ValueError('Geometry request exceeds bound')
    request=json.loads(raw);paths=dict(zip(sys.argv[3::2],sys.argv[4::2]))
    if len(sys.argv[3:])%2:raise ValueError('Malformed fixed artifact arguments')
    if request['action']=='arc':
        # The capsule grants this exact file, not discovery of its directory.
        module_spec=importlib.util.spec_from_file_location('_forensic_geometry_math',pathlib.Path(__file__).resolve().with_name('geometry_math.py'))
        math_module=importlib.util.module_from_spec(module_spec)
        module_spec.loader.exec_module(math_module)
        analyze_trajectory,to_trajectory=math_module.analyze_trajectory,math_module.to_trajectory
        geometry=json.loads(pathlib.Path(paths[request['geometrySha256']]).read_bytes());sensitivity=json.loads(pathlib.Path(paths[request['sensitivitySha256']]).read_bytes())
        analysis=analyze_trajectory(geometry,request['geometrySha256'],sensitivity['runs']);write_json(destination/'path-analysis.json',analysis);write_json(destination/'trajectory.json',to_trajectory(geometry,analysis));return
    selection=request['selection'];policy=request['policy'];calibration=request.get('calibration')
    if policy['version']!=VERSION:raise ValueError('Unsupported geometry policy')
    frames=[f for f in selection['frames'] if f['selected']]
    if len(frames)>16:raise ValueError('At most sixteen selected frames supported')
    arrays={};features,descriptors,extraction_options=extraction(frames,paths,policy,arrays)
    result,details=solve(frames,features,descriptors,policy,calibration,arrays)
    chronology={'video':'timed','ordered-images':'ordered','unordered-images':'unordered'}[selection['sourceMode']]
    def chronology_of(solution):
        solution['chronology']=chronology
        if chronology!='timed':
            for frame in solution['frames']:frame['pts']=frame['timeBaseNumerator']=frame['timeBaseDenominator']=None
    restore_rejected(result,selection);chronology_of(result);details['extractionOptions']=extraction_options;details['requestedPolicy']=policy
    ids=list(features);weak=min(ids,key=lambda i:len(features[i])) if ids else None;sub=ids[::2]
    intrinsics_change={'focal_delta':calibration['uncertaintyPixels']} if calibration is not None else {'focal_factor':1.05}
    details['intrinsicsSensitivity']={'rule':'Add the analyst-declared uncertainty in pixels to both focal lengths; calibration claim is not independently verified' if calibration is not None else 'Multiply assumed/estimated initial focal lengths by1.05','changes':intrinsics_change}
    variants=[('frame-subsampling',{'subset':sub if len(sub)>=2 else ids}),('feature-match-threshold',{'ratio_factor':.9}),('intrinsics-assumption',intrinsics_change),('weak-frame-removal',{'subset':[i for i in ids if i!=weak] if len(ids)>2 else ids}),('bundle-adjustment',{'ba_iterations':20})]
    if len(frames)<2:variants=[]
    sensitivity=[];variant_details=[]
    for index,(axis,changes) in enumerate(variants):
        prefix='variant_%d'%index;other,extra=solve(frames,features,descriptors,policy,calibration,arrays,prefix=prefix,**changes);restore_rejected(other,selection);chronology_of(other)
        # Full raw features/match masks retained by prefix; compact sensitivity
        # solutions expose poses/support for the independent path analysis.
        for f in other['frames']:f['features']=[]
        other['points']=[];other['pairs']=[]
        other['limitations'].append('Compact sensitivity pose projection; descriptor and matching arrays retained in archive, full baseline geometry separate.')
        sensitivity.append({'axis':axis,'geometrySha256':digest(other),'parametersSha256':digest({'basePolicy':policy,'changes':changes}),'solution':other});variant_details.append({'axis':axis,'changes':changes,'details':extra})
    details['variants']=variant_details
    write_json(destination/'geometry.json',result);write_json(destination/'solver-details.json',details);write_json(destination/'sensitivity.json',{'schema':'forensic-geometry-sensitivity/v1','runs':sensitivity})
    with open(destination/'features.npz','wb') as stream:np.savez_compressed(stream,**{k:v for k,v in arrays.items() if k.startswith('frame_')})
    with open(destination/'matches.npz','wb') as stream:np.savez_compressed(stream,**{k:v for k,v in arrays.items() if not k.startswith('frame_')})
    print(json.dumps({'registeredFrames':sum(f['camera'] is not None for f in result['frames']),'points':len(result['points']),'relativeScale':True}))

if __name__=='__main__':main()
