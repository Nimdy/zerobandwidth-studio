"""ORACLE / PRIVILEGED DIAGNOSTIC; oracle centers plus optional surface-normal orientation.

No launch, admission or resource control lives here. The governed controller
supplies exact grants and the pinned numerical child. Geometry queries are used
once at initialization, never as an optimization objective. initialize_centers
is the sealed center-only owner; orientation is an isolated post-step.
"""
import copy
import hashlib
import importlib.util
import inspect
import io as memory_io
import json
import math
import pathlib
import time
import types

import numpy as np

HERE = pathlib.Path(__file__).resolve().parent
geometry_path = HERE/('spatial_oracle_geometry.py' if (HERE/'spatial_oracle_geometry.py').exists() else 'oracle_geometry.py')
_spec = importlib.util.spec_from_file_location('oracle_orient_exact_geometry', geometry_path)
geometry = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(geometry)

EXPERIMENT_ID = 'a4108f97-8309-459f-8d55-7940306f9b68'
DESIGN = {'designId':'f5-oracle-orient-surface-normal-20261004',
          'designSha256':'6bd4cbe93f23f811604083970fdba6ba86df0dcc93af0c6a3ac8fec3b7eb64cc',
          'reportSha256':'34dae6077a243b2babeb25654c86f27da6cf76898df7b36097e320c9bb033c1c'}
GEOMETRY_SHA = '04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e'
# Unpatched frozen-campaign pin. Toy tests may patch GEOMETRY_SHA; they must not
# trip this require, because their geometry digest is not the sealed O0 witness.
CONTROL_BRIDGE_GEOMETRY_SHA = '04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e'
CONTROL_BRIDGE_SCIENTIFIC_SHA256 = 'f1f370bbb96aa13bf4db2b3a3bc08b375ac42aacb360a4c91abbcc8e2bc843ca'
TANGENT_DEGENERATE = 1e-12
SO3_TOLERANCE = 1e-9
GROUPS = ('positions','logScales','rotations','opacityLogits','colorLogits')
COUNT = 4096
SHAPES = {'positions':(COUNT,3),'logScales':(COUNT,3),'rotations':(COUNT,4),'opacityLogits':(COUNT,),'colorLogits':(COUNT,3)}
POLICY = {'version':'gaussian-train-policy/v1','seed':7,'iterations':1000,'checkpointEvery':500,
          'initialGaussians':4096,'maxGaussians':4096,'learningRate':.005,'shDegree':0,'densification':'disabled-v1'}
SCOPE = 'generator-ground-truth-camera-conditional-appearance-holdout'
AUTHORITY = 'ORACLE_SYNTHETIC_DIAGNOSTIC'
LABEL = 'ORACLE / PRIVILEGED DIAGNOSTIC'
COORDINATES = {'cameraAxes':'x-right-y-down-z-forward','handedness':'right','poseConvention':'world-to-camera','scale':'relative'}
CHECKPOINTS = (500,1000)
OBSERVATION_STEPS = (1,2,5,10,25,50,*range(100,1001,100))
MAX_JSON = 1024**2


def require(value, message):
    if not value: raise ValueError('Oracle initialization: '+message)


def encoded(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()


def digest(value): return hashlib.sha256(encoded(value)).hexdigest()
def file_sha(path): return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
def sha(value): return isinstance(value,str) and len(value)==64 and all(c in '0123456789abcdef' for c in value)
def raw_equal(a,b): return a.dtype==b.dtype and a.shape==b.shape and a.tobytes(order='C')==b.tobytes(order='C')


def write_bytes(path, raw, limit):
    require(len(raw)<=limit,'bounded output exceeded; no truncation')
    pathlib.Path(path).write_bytes(raw)
    return {'basename':pathlib.Path(path).name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}


def write_json(path,value,limit=MAX_JSON): return write_bytes(path,encoded(value),limit)


def write_npz(path,arrays,limit=4*1024**2):
    stream=memory_io.BytesIO();np.savez_compressed(stream,**arrays)
    return write_bytes(path,stream.getvalue(),limit)


def array_descriptor(a):
    a=np.array(a,copy=True,order='C');f=a.astype(np.float64)
    require(a.dtype.kind in 'fiu' and np.isfinite(a).all(),'invalid retained array')
    return {'sha256':hashlib.sha256(a.tobytes()).hexdigest(),'dtype':a.dtype.str,'shape':list(a.shape),
            'l2':float(np.sqrt(np.sum(f*f))),'maxAbs':float(np.abs(f).max(initial=0)),'finite':True}


def transported_rng(state):
    state=copy.deepcopy(state);state['state']={k:str(v) for k,v in state['state'].items()};return state


def paired_rng(criteria):
    state=copy.deepcopy(criteria['pairedViewRngState'])
    require(state['bit_generator']=='PCG64' and set(state['state'])=={'state','inc'},'PCG64 schema differs')
    for key,value in state['state'].items():
        require(isinstance(value,str) and value.isdecimal(),'128-bit RNG transport must be decimal strings')
        state['state'][key]=int(value)
    return state


def validate_geometry(pack):
    require(set(pack)=={'schema','provenance','coordinateConvention','orderedSurfaces'}
            and pack['schema']=='forensic-oracle-init-geometry/v1' and pack['coordinateConvention']==COORDINATES,
            'geometry pack schema/convention differs')
    require(pack['provenance']=={'fixtureId':'controlled-arc-d2/20261002',
            'sceneArtifactId':'88db3f70-8525-4ce7-9d66-a5e0d0819946',
            'sceneDefinitionSha256':'6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5'},
            'geometry authority differs')
    surfaces=pack['orderedSurfaces'];require(len(surfaces)==16,'geometry sheet count differs')
    for i,s in enumerate(surfaces):
        require(set(s)=={'surfaceId','origin','u','v'} and type(s['surfaceId']) is int and s['surfaceId']==i,
                'geometry surface fields/order differ')
        o,u,v=(geometry.vector(s[k]) for k in ('origin','u','v'))
        require(sum(x!=0 for x in u)==sum(x!=0 for x in v)==1 and not geometry.dot(u,v),
                'pinned sheets must remain axis-aligned orthogonal nonzero rectangles')
    return surfaces


def shadow_initialization(child,training,images,policy):
    """Replay every original RNG call and scalar/array operation, independently."""
    science=child.science;frames=training['frames'];rng=np.random.default_rng(policy['seed']);count=policy['initialGaussians']
    centers=np.array([f['camera']['center'] for f in frames],np.float64);directions=np.array([np.asarray(f['camera']['worldToCameraR'])[2] for f in frames],np.float64)
    projectors=np.eye(3)[None]-directions[:,:,None]*directions[:,None,:]
    lhs=projectors.sum(0);rhs=np.einsum('nij,nj->i',projectors,centers)
    baseline=float(np.max(np.linalg.norm(centers[:,None]-centers[None,:],axis=2)))
    require(math.isfinite(baseline) and baseline>1e-8,'TRAIN baseline invalid')
    focus=np.linalg.lstsq(lhs,rhs,rcond=1e-8)[0]
    optical=np.einsum('ij,ij->i',focus-centers,directions)
    depths=np.where((optical>baseline*.1)&(optical<baseline*100),optical,baseline*2)
    assignments=rng.integers(0,len(frames),count);positions=np.empty((count,3),np.float32);colors=np.empty_like(positions);scales=np.empty_like(positions)
    groups=[]
    for index,frame in enumerate(frames):
        science.camera_matrices(frame['camera']);image=images[index];h,w=image.shape[:2];mask=science.included_mask(w,h,frame['masks']);yy,xx=np.nonzero(mask)
        require(len(xx)>0,'no included TRAIN pixels')
        chosen=np.flatnonzero(assignments==index);sample=rng.integers(0,len(xx),len(chosen));pixels=np.column_stack([xx[sample]+.5,yy[sample]+.5]);near,far=float(depths[index]*.5),float(depths[index]*1.5)
        depth=rng.uniform(near,far,len(chosen));positions[chosen]=science.unproject(frame['camera'],pixels,depth).astype(np.float32);colors[chosen]=image[yy[sample],xx[sample]].astype(np.float32)/255
        focal=math.sqrt(frame['camera']['params'][0]*frame['camera']['params'][1]);size=depth/focal*math.sqrt(w*h/count)*.8;scales[chosen]=size[:,None]
        groups.append({'index':index,'rows':chosen,'pixels':pixels,'depths':depth})
    quats=np.zeros((count,4),np.float32);quats[:,0]=1
    clip=lambda x:np.clip(x,1e-4,1-1e-4)
    arrays={'positions':positions,'logScales':np.log(scales).astype(np.float32),'rotations':quats,'opacityLogits':np.full(count,math.log(.1/.9),np.float32),'colorLogits':np.log(clip(colors)/(1-clip(colors))).astype(np.float32)}
    return arrays,rng,groups,baseline/20


def distribution(values):
    values=np.asarray(values,np.float64)
    if not len(values):return {'count':0,'min':None,'median':None,'mean':None,'p95':None,'max':None}
    require(np.isfinite(values).all(),'nonfinite displacement')
    return {'count':len(values),'min':float(values.min()),'median':float(np.median(values)),
            'mean':float(values.mean()),'p95':float(np.percentile(values,95,method='linear')),'max':float(values.max())}


def initialize_centers(child,training,images,policy,*,surfaces=None,original=None,geometry_sha256=None):
    """Return original RNG, unchanged non-centers, and an exhaustive row witness.

    Generic toy inputs are permitted for engineering tests; governed callers
    separately enforce the frozen4096/seven-view recipe and geometry SHA.
    """
    original=original or child.initialization
    baseline,rng,record,cell=original(training,images,policy)
    baseline={k:np.array(v,copy=True,order='C') for k,v in baseline.items()}
    original_rng=copy.deepcopy(rng.bit_generator.state)
    shadow,shadow_rng,groups,shadow_cell=shadow_initialization(child,training,images,policy)
    require(set(baseline)==set(GROUPS) and all(raw_equal(baseline[k],shadow[k]) for k in GROUPS)
            and original_rng==shadow_rng.bit_generator.state and cell==shadow_cell,'shadow initialization/RNG differs')
    actual={k:v.copy() for k,v in baseline.items()};count=len(actual['positions']);rows=[None]*count
    arrays={'rowIds':np.arange(count,dtype=np.int64),'viewIndices':np.zeros(count,np.int64),
            'pixels':np.zeros((count,2),np.float64),'originalDepths':np.zeros(count,np.float64),
            'emissionDepths':np.zeros(count,np.float64),'surfaceIds':np.full(count,-1,np.int64),
            'rayOrigins':np.zeros((count,3),np.float64),'rayDirections':np.zeros((count,3),np.float64),
            'roundingDisplacement':np.zeros((count,3),np.float64)}
    for group in groups:
        index,chosen,pixels,depths=(group[k] for k in ('index','rows','pixels','depths'))
        frame=training['frames'][index];camera=frame['camera'];k,v=child.science.camera_matrices(camera)
        q=np.column_stack([pixels,np.ones(len(pixels))])@np.linalg.inv(k).T
        center=(-v[:3,3])@v[:3,:3];directions=q@v[:3,:3];new_depths=depths.copy();hits=[];exact_points={}
        for local,row in enumerate(chosen):
            arrays['viewIndices'][row]=index;arrays['pixels'][row]=pixels[local];arrays['originalDepths'][row]=depths[local]
            arrays['rayOrigins'][row]=center;arrays['rayDirections'][row]=directions[local]
            hit=None
            if surfaces is not None:
                hit=geometry.first_hit(center.tolist(),directions[local].tolist(),surfaces)
                independent=geometry.axis_first_hit(center.tolist(),directions[local].tolist(),surfaces)
                require(all(hit[key]==independent[key] for key in ('surfaceId','depth','point','ties')),
                        'independent rational first-hit checker differs')
                if hit['depth'] is not None:
                    new_depths[local]=float(hit['depth']);arrays['surfaceIds'][row]=hit['surfaceId'];hits.append(local);exact_points[local]=hit['point']
                    require(math.isfinite(new_depths[local]) and new_depths[local]>0,'rounded oracle depth invalid')
            rows[row]={'rowId':int(row),'viewIndex':index,'frameId':frame['frameId'],'pixel':pixels[local].tolist(),
                'rayOriginFloat64Hex':center.astype('<f8').tobytes().hex(),
                'rayDirectionFloat64Hex':directions[local].astype('<f8').tobytes().hex(),
                'queryPerformed':surfaces is not None,'surfaceId':None if hit is None or hit['depth'] is None else hit['surfaceId'],
                'exactDepth':None if hit is None or hit['depth'] is None else {'numerator':str(hit['depth'].numerator),'denominator':str(hit['depth'].denominator)},
                'ties':[] if hit is None else hit['ties'],'rejections':None if hit is None else hit['rejections'],
                'originalDepth':float(depths[local]),'emissionDepth':float(new_depths[local])}
        # Keep the entire original grouped shape, including misses.
        emitted=child.science.unproject(camera,pixels,new_depths).astype(np.float32)
        independent_emitted=child.science.unproject(camera,pixels.copy(),new_depths.copy()).astype(np.float32)
        require(raw_equal(emitted,independent_emitted),'independent grouped emission differs')
        for local in hits:
            row=chosen[local];actual['positions'][row]=emitted[local]
            exact=exact_points[local]
            arrays['roundingDisplacement'][row]=[float(geometry.rational(float(emitted[local,j]))-exact[j]) for j in range(3)]
        arrays['emissionDepths'][chosen]=new_depths
    require(all(v.dtype==np.float32 and np.isfinite(v).all() for v in actual.values()),'invalid initializer output')
    require(all(raw_equal(actual[k],baseline[k]) for k in GROUPS if k!='positions') and rng.bit_generator.state==original_rng,
            'non-position state or live RNG mutated')
    hit=arrays['surfaceIds']>=0;moved=np.any(actual['positions'].view(np.uint32)!=baseline['positions'].view(np.uint32),axis=1)
    require(not np.any(moved&~hit),'miss position changed')
    require(surfaces is None or np.any(moved),'UNRESOLVED: oracle center intervention is a no-op')
    displacement=actual['positions'].astype(np.float64)-baseline['positions'].astype(np.float64)
    magnitudes=np.linalg.norm(displacement,axis=1);arrays['displacements']=displacement;arrays['displacementMagnitudes']=magnitudes
    arrays.update({prefix+k:v for prefix,values in (('baseline_',baseline),('actual_',actual)) for k,v in values.items()})
    for i,row in enumerate(rows):
        row.update(originalCenter=baseline['positions'][i].tolist(),actualCenter=actual['positions'][i].tolist(),
                   originalCenterFloat32Hex=baseline['positions'][i].astype('<f4').tobytes().hex(),
                   actualCenterFloat32Hex=actual['positions'][i].astype('<f4').tobytes().hex(),
                   displacement=displacement[i].tolist(),displacementMagnitude=float(magnitudes[i]),
                   roundingDisplacement=arrays['roundingDisplacement'][i].tolist(),moved=bool(moved[i]))
    def summary(mask):
        return {'rows':int(mask.sum()),'hits':int((hit&mask).sum()) if surfaces is not None else None,
                'misses':int((~hit&mask).sum()) if surfaces is not None else None,'moved':int((moved&mask).sum()),
                'displacement':distribution(magnitudes[mask])}
    witness={'schema':'forensic-spatial-oracle-init-witness/v1','label':LABEL,'oracleAuthority':AUTHORITY,
             'productionInitializationEligible':False,'privilegedGeometryUsed':surfaces is not None,'geometrySha256':geometry_sha256 if surfaces is not None else None,'count':count,'rows':rows,
             'checks':{'shadowInitializationExact':True,'independentHitExact':True if surfaces is not None else None,'emissionExact':True,
                       'nonPositionExact':True,'missPositionsExact':True,'rngExact':True,'rowIdentityExact':True},
             'baselineInitial':{k:array_descriptor(v) for k,v in baseline.items()},
             'actualInitial':{k:array_descriptor(v) for k,v in actual.items()},
             'numpyRngAfterInitialization':transported_rng(original_rng),
             'summary':{**summary(np.ones(count,bool)),'hitPercentage':float(hit.mean()*100) if surfaces is not None else None,
               'byView':[{**summary(arrays['viewIndices']==i),'viewIndex':i,'frameId':f['frameId']} for i,f in enumerate(training['frames'])],
               'bySurface':[] if surfaces is None else [{**summary(arrays['surfaceIds']==s['surfaceId']),'surfaceId':s['surfaceId']} for s in surfaces],
               'originalBounds':{'min':baseline['positions'].min(0).tolist(),'max':baseline['positions'].max(0).tolist()},
               'actualBounds':{'min':actual['positions'].min(0).tolist(),'max':actual['positions'].max(0).tolist()},
               'uniqueCenters':len(np.unique(actual['positions'],axis=0)),'duplicateRows':count-len(np.unique(actual['positions'],axis=0)),
               'roundingDisplacementMagnitude':distribution(np.linalg.norm(arrays['roundingDisplacement'][hit],axis=1))},
             'arrays':{k:array_descriptor(v) for k,v in arrays.items()}}
    # JSON is a display/transport projection; raw signed bits remain in NPZ,
    # tensor digests and explicit per-row hex strings. Never normalize arrays.
    def display(value):
        if isinstance(value,float) and value==0:return 0.0
        if isinstance(value,list):return [display(x) for x in value]
        if isinstance(value,dict):return {k:display(v) for k,v in value.items()}
        return value
    return actual,rng,record,cell,display(witness),arrays


def control_bridge_required(criteria):
    return criteria.get('geometrySha256') == CONTROL_BRIDGE_GEOMETRY_SHA and COUNT == 4096


def hypot3(x, y, z):
    return math.sqrt(x * x + y * y + z * z)


def hypot4(w, x, y, z):
    return math.sqrt(w * w + x * x + y * y + z * z)


def canonicalize_sign(q):
    for c in q:
        if c > 0:
            return q
        if c < 0:
            return tuple(-v for v in q)
    raise ValueError('Oracle initialization: all-zero quaternion')


def surface_unit_normal(surface):
    u = geometry.vector(surface['u'])
    v = geometry.vector(surface['v'])
    n_rational = geometry.cross(u, v)
    n_f64 = (float(n_rational[0]), float(n_rational[1]), float(n_rational[2]))
    length = hypot3(*n_f64)
    require(math.isfinite(length) and length != 0, 'vanished or nonfinite surface normal')
    return tuple(c / length for c in n_f64)


def rotation_matrix_from_normal(n_hat):
    abs_n = (abs(n_hat[0]), abs(n_hat[1]), abs(n_hat[2]))
    k = min(range(3), key=lambda j: (abs_n[j], j))
    ref = [0.0, 0.0, 0.0]
    ref[k] = 1.0
    dot_nr = n_hat[0] * ref[0] + n_hat[1] * ref[1] + n_hat[2] * ref[2]
    t_raw = (ref[0] - n_hat[0] * dot_nr, ref[1] - n_hat[1] * dot_nr, ref[2] - n_hat[2] * dot_nr)
    t_len = hypot3(*t_raw)
    require(t_len >= TANGENT_DEGENERATE, 'degenerate tangent basis')
    t = (t_raw[0] / t_len, t_raw[1] / t_len, t_raw[2] / t_len)
    b_raw = (n_hat[1] * t[2] - n_hat[2] * t[1],
             n_hat[2] * t[0] - n_hat[0] * t[2],
             n_hat[0] * t[1] - n_hat[1] * t[0])
    b_len = hypot3(*b_raw)
    require(b_len >= TANGENT_DEGENERATE, 'degenerate binormal')
    b = (b_raw[0] / b_len, b_raw[1] / b_len, b_raw[2] / b_len)
    R = np.array(((t[0], b[0], n_hat[0]),
                  (t[1], b[1], n_hat[1]),
                  (t[2], b[2], n_hat[2])), np.float64)
    det = float(np.linalg.det(R))
    require(math.isfinite(det) and abs(det - 1.0) < SO3_TOLERANCE, 'rotation matrix is not special orthogonal')
    for col in range(3):
        require(abs(hypot3(float(R[0, col]), float(R[1, col]), float(R[2, col])) - 1.0) < SO3_TOLERANCE,
                'rotation column not unit')
    return R, k


def shepperd_wxyz(R):
    m00, m01, m02 = float(R[0, 0]), float(R[0, 1]), float(R[0, 2])
    m10, m11, m12 = float(R[1, 0]), float(R[1, 1]), float(R[1, 2])
    m20, m21, m22 = float(R[2, 0]), float(R[2, 1]), float(R[2, 2])
    trace = m00 + m11 + m22
    if trace > 0:
        s = 2.0 * math.sqrt(trace + 1.0)
        w, x, y, z = 0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s
    elif m00 > m11 and m00 > m22:
        s = 2.0 * math.sqrt(1.0 + m00 - m11 - m22)
        w, x, y, z = (m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s
    elif m11 > m22:
        s = 2.0 * math.sqrt(1.0 + m11 - m00 - m22)
        w, x, y, z = (m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s
    else:
        s = 2.0 * math.sqrt(1.0 + m22 - m00 - m11)
        w, x, y, z = (m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s
    require(math.isfinite(s) and s != 0, 'Shepperd scale vanished')
    return w, x, y, z


def quaternion_from_normal(n_hat):
    R, k = rotation_matrix_from_normal(n_hat)
    w, x, y, z = shepperd_wxyz(R)
    n = hypot4(w, x, y, z)
    require(math.isfinite(n) and n >= TANGENT_DEGENERATE, 'vanished quaternion')
    q_before = (w / n, x / n, y / n, z / n)
    q64 = canonicalize_sign(q_before)
    sign_flip = 0 if q64 == q_before else 1
    q32 = tuple(np.float32(c) for c in q64)
    n32 = hypot4(float(q32[0]), float(q32[1]), float(q32[2]), float(q32[3]))
    require(math.isfinite(n32) and n32 >= TANGENT_DEGENERATE, 'vanished float32 quaternion')
    q32n = tuple(np.float32(float(c) / n32) for c in q32)
    q32c = canonicalize_sign(tuple(float(c) for c in q32n))
    q_out = tuple(np.float32(c) for c in q32c)
    require(all(math.isfinite(float(c)) for c in q_out), 'nonfinite quaternion')
    return np.array(q_out, np.float32), k, sign_flip


def local_plus_z_from_quat(q):
    w, x, y, z = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    return (2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y))


def apply_orientation(actual, arrays, witness, surfaces, *, control_bridge_scientific_sha256):
    """s=1 post-step: align hit-row local +Z with the generator surface normal.

    Frozen rotation law. Misses copy every rotation byte. logScales, opacity,
    color, centers and RNG stay C0. Fail closed.
    """
    actual = {k: np.array(v, copy=True, order='C') for k, v in actual.items()}
    arrays = {k: (np.array(v, copy=True, order='C') if isinstance(v, np.ndarray) else v) for k, v in arrays.items()}
    require(surfaces is not None and len(surfaces) >= 1, 'orientation requires ordered surfaces')
    hit = arrays['surfaceIds'] >= 0
    old = arrays['actual_rotations']
    require(raw_equal(old, actual['rotations']), 'orientation input rotations disagree')
    new = old.copy()
    unit_normals = np.zeros((len(old), 3), np.float64)
    applied = np.zeros(len(old), np.int64)
    angular = np.zeros(len(old), np.float64)
    ref_axis = np.full(len(old), -1, np.int64)
    sign_flips = np.zeros(len(old), np.int64)
    normals_by_sid = {}
    for surface in surfaces:
        sid = surface['surfaceId']
        require(sid not in normals_by_sid, 'duplicate surface identity')
        normals_by_sid[sid] = surface_unit_normal(surface)
    n_changed = 0
    for i in np.flatnonzero(hit):
        sid = int(arrays['surfaceIds'][i])
        require(sid in normals_by_sid, 'hit surface identity missing from ordered surfaces')
        n_hat = normals_by_sid[sid]
        q, k, flip = quaternion_from_normal(n_hat)
        new[i] = q
        unit_normals[i] = n_hat
        applied[i] = 1
        ref_axis[i] = k
        sign_flips[i] = flip
        old_z = local_plus_z_from_quat(old[i])
        dot = old_z[0] * n_hat[0] + old_z[1] * n_hat[1] + old_z[2] * n_hat[2]
        angular[i] = math.degrees(math.acos(min(1.0, max(-1.0, dot))))
        if not raw_equal(new[i], old[i]):
            n_changed += 1
    require(raw_equal(new[~hit], old[~hit]), 'miss rotations mutated')
    actual['rotations'] = new
    arrays['actual_rotations'] = new.copy()
    arrays['orientationApplied'] = applied
    arrays['unitNormals'] = unit_normals
    arrays['angularCorrectionDegrees'] = angular
    arrays['referenceAxisIndex'] = ref_axis
    arrays['quaternionSignFlips'] = sign_flips
    require(all(raw_equal(arrays['baseline_' + k], arrays['actual_' + k]) for k in GROUPS if k not in ('positions', 'rotations')),
            'orientation mutated a forbidden family')
    require(raw_equal(arrays['baseline_rotations'][~hit], arrays['actual_rotations'][~hit]), 'miss rotations mutated')
    require(raw_equal(arrays['baseline_logScales'], arrays['actual_logScales']), 'orientation mutated logScales')
    if control_bridge_required({'geometrySha256': witness.get('geometrySha256')}):
        require(n_changed > 0, 'UNRESOLVED: orientation treatment is a no-op')

    def display(value):
        if isinstance(value, float) and value == 0: return 0.0
        if isinstance(value, list): return [display(x) for x in value]
        if isinstance(value, dict): return {k: display(v) for k, v in value.items()}
        return value

    witness = copy.deepcopy(witness)
    witness['schema'] = 'forensic-spatial-oracle-orient-witness/v1'
    witness['actualInitial'] = {k: array_descriptor(actual[k]) for k in GROUPS}
    witness['arrays'] = {k: array_descriptor(v) for k, v in arrays.items()}
    witness['controlBridgeScientificSha256'] = control_bridge_scientific_sha256
    witness['checks'] = {
        'shadowInitializationExact': True, 'independentHitExact': True, 'emissionExact': True,
        'nonPositionExact': False, 'nonPositionExceptRotationsExact': True,
        'missPositionsExact': True, 'missRotationsExact': True, 'missScalesExact': True,
        'orientationExact': True,
        'controlBridgeExact': True if control_bridge_scientific_sha256 == CONTROL_BRIDGE_SCIENTIFIC_SHA256 else None,
        'rngExact': True, 'rowIdentityExact': True,
    }
    by_surface = []
    for surface in surfaces:
        sid = surface['surfaceId']
        mask = arrays['surfaceIds'] == sid
        n = normals_by_sid[sid]
        by_surface.append({
            'surfaceId': sid, 'unitNormal': [float(n[0]), float(n[1]), float(n[2])],
            'hits': int(mask.sum()), 'changedRotations': int(np.sum(applied[mask])),
            'angularCorrectionDegrees': distribution(angular[mask]),
        })
    witness['orientation'] = {
        'rule': 'surface-normal-local-plus-z/v1',
        'normalAxis': 'local+Z',
        'tangentRule': 'smallest-abs-normal-component-world-axis-lowest-index-tiebreak',
        'handedness': 'right',
        'quaternion': 'shepperd-wxyz-canonical-nonnegative-first-nonzero',
        'hitRows': int(hit.sum()), 'missRows': int((~hit).sum()),
        'changedRotations': n_changed,
        'unchangedRotations': int(len(old) - n_changed),
        'degenerateTangentBasis': 0,
        'near180Count': int(np.sum((applied == 1) & (angular >= 179.0))),
        'canonicalSignFlips': int(sign_flips.sum()),
        'angularCorrectionDegrees': distribution(angular[hit]),
        'bySurface': by_surface,
    }
    return actual, display(witness), arrays


PRODUCTION_SHA = 'ef2be3ff02d827cf0b8e36393b360487d028f8245a162e62d2ecb384ac30c1a3'


SOURCE_PINS = {
    'spatial_gpu_child.py': 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5',
    'spatial_d1c.py': 'f2a76549af0ac2671c6f54ed60e15dff51904e1b834bfa0cff8a7f6febc5e791',
    'spatial_d1b_oracle.py': '4cf44ef9811b52eff107518d079893b7451d1f4c3748c35e72430126cde6025d',
    'spatial_d1_oracle.py': 'd35507c1a06f8cc8af3d05c2e7781555cd5e26b64d5e9ba7b8c43be34c2dd07d',
    'spatial_math.py': 'd5f22ee925c8a823ba4b8fd7833ed1ba753af4c10d2a1ca211817f6c824bebf7',
    'spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
    'spatial_dataset.py': 'c11504160e9e518ddde2e9c709f149038a5b89918a0cd9c6bf532b25bb9bd773',
}


WRAPPER_PINS = {
    'gsplat.cuda._wrapper': '940fb323a12e71ec4263f3e33cc4ce5aaa7b2e1b901efc8261eb9650273abadd',
    'gsplat.rendering': 'c6318ba036938d9391c1733caa14ad3fb394223a06a0b4a6af98782e54596a9f',
}


FUNCTIONS = ('train', 'render', 'initialization', 'snapshot', 'raster', 'normalized', 'tensor_camera')


CAPACITY_LEVELS = (4096, 8192, 16384)


DIAGNOSTIC_SHA = '46aba6ecbbf45dcea4aea119bde48b11036f9438bb348f4e39dfe4c84fec3629'

LIMITATIONS = [
    LABEL+': geometry privilege applies only to the exact admitted synthetic fixture; never a real-world forensic initializer.',
    'C0 copies sealed oracle centers and original C0 logScales with identity rotations. R0/R1 align hit-row local +Z to the generator surface normal; logScales stay C0.',
    'Misses remain exact including rotations; duplicate locations are retained; no topology or scale/color/opacity correction is performed.',
    'Generator camera authority is not an F4 solve; appearance fit and predicted-depth residual localization are not independent physical truth.',
    'Exact repetition is checked separately from reconstruction quality; no production initialization qualification is asserted.',
]
BACKWARD_DESCRIPTION = 'Unchanged capacity-compatible D1c collector and serial deterministic reducer at4096; original native projection backward. ORACLE / PRIVILEGED DIAGNOSTIC; repetition and quality evaluated separately.'

def verify_sources(child):
    root = pathlib.Path(child.__file__).resolve().parent
    require(all(file_sha(root/name) == pin for name, pin in SOURCE_PINS.items()), 'frozen numerical source drift')
    require(pathlib.Path(child.__file__).name == 'spatial_gpu_child.py', 'unrecognized numerical child')
    return {name: hashlib.sha256(inspect.getsource(getattr(child, name)).encode()).hexdigest() for name in FUNCTIONS}



def helpers(child):
    path = pathlib.Path(child.__file__).with_name('spatial_d1c.py')
    spec = importlib.util.spec_from_file_location('oracle_orient_frozen_d1c_helpers', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module



def verify_runtime(child, torch, gsplat, reference, diagnostic, criteria, build_manifest):
    require(torch.get_num_threads() == 2 and torch.get_num_interop_threads() == 1
            and not torch.are_deterministic_algorithms_enabled(), 'original runtime flags/threads differ')
    require(reference == child.reference(torch, gsplat) == criteria['reference']
            and reference['implementationSha256'] == PRODUCTION_SHA, 'pinned native runtime differs')
    require(build_manifest['productionExtensionSha256'] == PRODUCTION_SHA
            and build_manifest['diagnosticExtension']['sha256'] == criteria['oracleOrientDiagnosticSha256'],
            'frozen native build identity differs')
    if diagnostic is not None:
        require(file_sha(diagnostic.__file__) == criteria['oracleOrientDiagnosticSha256'], 'frozen topology extension drift')
        require(diagnostic.build_info() == {
            'schema': 'forensic-spatial-capacity-native/v1',
            'capacityLevels': CAPACITY_LEVELS,
            'parentSourceSha256': 'a8dc4336adfd4120d347ae03c2fd28ba66cdfbec0686185f36f53cf89c54dd6d',
            'componentOrder': 'means2d:2,conics:3,colors:3,opacities:1',
            'originalSourceSha256': '00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e',
            'accumulation': 'original active writes only; intersection ascending, then warp ascending; explicit binary32 RN and signed-zero FTZ'},
            'native diagnostic ABI differs')
    wrapper = None
    for name, pin in WRAPPER_PINS.items():
        module = importlib.import_module(name)
        require(file_sha(module.__file__) == pin, 'gsplat wrapper source drift')
        if name == 'gsplat.cuda._wrapper': wrapper = module
    return wrapper



def verify_paths(paths, expected):
    require(set(paths) == set(expected) and all(file_sha(path) == key for key, path in paths.items()),
            'exact scientific read closure or bytes differ')



def topology(args, helper, count):
    ids = args[7].detach().cpu().numpy().copy()
    offsets = args[6].detach().cpu().numpy().reshape(-1).copy()
    require(len(offsets) == 768 and offsets.dtype == np.int64 and offsets[0] == 0
            and np.all(np.diff(offsets) >= 0) and offsets[-1] <= len(ids), 'invalid native tile ranges')
    csr_offsets, order = helper.d1b.csr(ids, gaussians=count)
    ends = np.r_[offsets[1:], len(ids)]
    for start, end in zip(offsets, ends):
        require(len(np.unique(ids[start:end])) == end-start, 'Gaussian appears twice in one tile')
    return ids, offsets, np.asarray(ends-offsets, np.int64), csr_offsets, order



def validate_measurements(value):
    if isinstance(value, dict):
        if 'finite' in value:
            require(set(value) == {'sha256','dtype','shape','l2','maxAbs','finite'}
                    and value['finite'] is True and sha(value['sha256'])
                    and value['dtype'] in ('<f4','<f8','<i4','<i8','|u1','<u2','<u4','<u8')
                    and isinstance(value['shape'],list) and len(value['shape']) <= 5
                    and all(type(n) is int and 0 <= n <= 16384*768 for n in value['shape'])
                    and all(type(value[k]) in (int,float) and np.isfinite(value[k]) and value[k] >= 0 for k in ('l2','maxAbs')),
                    'defined measurement is invalid')
        else:
            for item in value.values(): validate_measurements(item)
    elif isinstance(value, list):
        for item in value: validate_measurements(item)



class Metadata:
    """Private-module metadata adapter; no numerical function replacement."""
    def __init__(self, child, request, criteria):
        self.child, self.request, self.criteria = child, request, criteria

    def __enter__(self):
        self.original = self.child.dataset_tools, self.child.LIMITATIONS, self.child.io
        self.functions = {name: getattr(self.child, name) for name in FUNCTIONS}
        self.child.dataset_tools = types.SimpleNamespace(SCOPE=SCOPE, COORDINATES=self.original[0].COORDINATES,
                                                        LIMITATIONS=list(LIMITATIONS))
        self.child.LIMITATIONS = list(LIMITATIONS)
        original_io = self.original[2]
        def write(path, value, *args, **kwargs):
            if pathlib.Path(path).name == 'training-history.json':
                value = copy.deepcopy(value)
                value['determinism']['gpuAtomics'] = BACKWARD_DESCRIPTION
                value.update(schema='forensic-spatial-oracle-orient-history/v1', cameraAuthority=self.criteria['cameraAuthority'],
                             oracleOrient=self.request['parameters']['oracleOrient'],oracleAuthority=AUTHORITY,
                             diagnosticLabel=LABEL,scientificQualification=False,productionInitializationEligible=False,
                             privilegedGeometryUsed=True,
                             geometryReadThisStage=self.request['parameters']['oracleOrient']['stage']=='train')
            elif pathlib.Path(path).name == 'render.json':
                value = copy.deepcopy(value)
                value.update(schema='forensic-spatial-oracle-orient-render/v1',
                             cameraAuthority=self.criteria['cameraAuthority'], oracleOrient=self.request['parameters']['oracleOrient'],oracleAuthority=AUTHORITY,
                             diagnosticLabel=LABEL,scientificQualification=False,productionInitializationEligible=False,
                             privilegedGeometryUsed=True, geometryReadThisStage=False)
            return original_io.write_json(path, value, *args, **kwargs)
        self.child.io = types.SimpleNamespace(**{**vars(original_io), 'write_json': write})
        return self

    def __exit__(self, *_):
        self.child.dataset_tools, self.child.LIMITATIONS, self.child.io = self.original
        require(all(getattr(self.child, name) is function for name, function in self.functions.items()),
                'scientific function identity was not restored')



class Observer:
    def __init__(self, child, torch, gsplat, wrapper, diagnostic, helper, criteria, request, paths, destination):
        self.child,self.torch,self.gsplat = child,torch,gsplat
        self.wrapper,self.diagnostic,self.helper = wrapper,diagnostic,helper
        self.criteria,self.request,self.paths,self.destination = criteria,request,paths,pathlib.Path(destination)
        self.rows,self.checkpoints,self.native_gates = [],[],[]
        self.current = None; self.step = 0; self.rng = None
        self.parameters = None; self.optimizer = None; self.ids = np.arange(COUNT,dtype=np.uint64)
        self.native_counts = {name:0 for name in helper.d1.NATIVE}
        self.started = time.monotonic(); self.observation_seconds = 0.

    def capture(self, value):
        if self.torch.is_tensor(value): value = value.detach().cpu().contiguous().numpy()
        if isinstance(value,np.ndarray):
            a = np.array(value,copy=True,order='C')
            require(a.dtype.kind in 'fiu' and np.isfinite(a).all(),'nonfinite observed scientific tensor')
            f = a.astype(np.float64)
            return {'sha256':hashlib.sha256(a.tobytes()).hexdigest(),'dtype':a.dtype.str,'shape':list(a.shape),
                    'l2':float(np.sqrt(np.sum(f*f))),'maxAbs':float(np.abs(f).max(initial=0)),'finite':True}
        if isinstance(value,dict): return {str(k):self.capture(v) for k,v in value.items()}
        if isinstance(value,(tuple,list)): return [self.capture(v) for v in value]
        require(value is None,'unexpected scientific structure'); return None

    def array(self, value): return np.array(value.detach().cpu().contiguous().numpy(),copy=True,order='C')

    def rng_arrays(self):
        return {'numpyPcg64':np.frombuffer(encoded(self.rng.bit_generator.state),np.uint8).copy(),
                'torchCpu':self.array(self.torch.get_rng_state()),'torchCuda':self.array(self.torch.cuda.get_rng_state())}

    def rng_hashes(self):
        return {'numpy':digest(self.rng.bit_generator.state),'torchCpu':self.capture(self.torch.get_rng_state()),
                'torchCuda':self.capture(self.torch.cuda.get_rng_state())}

    def finish_step(self):
        if self.current is not None and 'afterConstraints' not in self.current:
            self.current['afterConstraints'] = self.capture(self.parameters)

    def optimizer_factory(self, groups, **kwargs):
        require(kwargs == {'lr':.005,'betas':(.9,.999),'eps':1e-8,'weight_decay':0,'foreach':False,'fused':False},'Adam recipe differs')
        require([g['name'] for g in groups] == list(GROUPS),'Adam family order differs')
        self.optimizer = optimizer = self.torch.optim.Adam(groups,**kwargs)
        self.parameters = {g['name']:g['params'][0] for g in optimizer.param_groups}
        require(not optimizer.state,'Adam must begin lazy-empty'); original_step = optimizer.step
        def observed_step(*args,**kw):
            began = time.monotonic(); caller = inspect.currentframe().f_back
            require(caller.f_code is self.child.train.__code__,'optimizer called outside frozen train')
            frame = caller.f_locals['frame']; index = caller.f_locals['index']; loss = caller.f_locals['loss']
            require(frame['frameId'] == self.expected_views[self.step-1] and index == self.expected_indices[self.step-1], 'view sequence differs')
            self.current.update(frameId=frame['frameId'],loss=float(loss.detach()),gaussianCount=COUNT)
            self.current['gradients'] = self.capture({k:p.grad for k,p in self.parameters.items()})
            self.current['adamBefore'] = self.capture(self.helper.d1.adam_state(self.parameters,optimizer))
            self.observation_seconds += time.monotonic()-began
            result = original_step(*args,**kw); began = time.monotonic()
            self.current['afterAdamBeforeConstraints'] = self.capture({'parameters':self.parameters,'adam':self.helper.d1.adam_state(self.parameters,optimizer)})
            self.current['rngAfter'] = self.rng_hashes()
            self.observation_seconds += time.monotonic()-began
            return result
        optimizer.step = observed_step
        return optimizer

    def __enter__(self):
        child = self.child
        self.original = child.initialization,child.raster,child.snapshot,self.wrapper._make_lazy_cuda_func
        def initialize(training,images,policy):
            began=time.monotonic()
            initial,rng,record,cell,witness,arrays=initialize_centers(child,training,images,policy,
                surfaces=self.surfaces,original=self.original[0],geometry_sha256=self.criteria['geometrySha256'])
            center_digest=digest(witness)
            if control_bridge_required(self.criteria):
                require(center_digest==CONTROL_BRIDGE_SCIENTIFIC_SHA256,'control-bridge center witness differs')
            orient=self.request['parameters']['oracleOrient']['arm']=='orient'
            if orient:
                initial,witness,arrays=apply_orientation(initial,arrays,witness,self.surfaces,
                    control_bridge_scientific_sha256=center_digest)
            require(set(initial)==set(GROUPS) and all(v.dtype==np.float32 and v.shape==SHAPES[k]
                    and np.isfinite(v).all() for k,v in initial.items()),'TRAIN initialization dimensions differ')
            self.training,self.images=training,images
            self.natural_rng_initial=copy.deepcopy(rng.bit_generator.state)
            require(self.natural_rng_initial==paired_rng(self.criteria),'natural baseline RNG differs')
            self.rng=rng;self.initial=self.capture(initial);self.rng_initial=copy.deepcopy(rng.bit_generator.state)
            replay=np.random.Generator(np.random.PCG64());replay.bit_generator.state=copy.deepcopy(self.rng_initial)
            self.expected_indices=[int(replay.integers(0,7)) for _ in range(1000)]
            self.expected_views=[training['frames'][i]['frameId'] for i in self.expected_indices]
            require(self.expected_views==self.criteria['pairedViewSequence'],'retained TRAIN-view sequence differs')
            self.witness,self.initial_arrays=witness,arrays
            require(digest(witness)==self.preflight_scientific_sha256,'preflight initializer witness differs BEFORE Parameter creation')
            self.initialization_records=save_initialization(self.destination,witness,arrays)
            self.initialization_seconds=time.monotonic()-began
            record=copy.deepcopy(record)
            record['method']=('oracle-train-ray-first-hit-centers-surface-normal-orient/v1' if orient
                              else 'oracle-train-ray-first-hit-centers-only/v1')
            record.update(oracleAuthority=AUTHORITY,diagnosticLabel=LABEL,productionInitializationEligible=False,
                          baselineMethod='train-camera-frustum-v1',privilegedGeometryUsed=True)
            return initial,rng,record,cell
        def raster(*args,**kwargs):
            began=time.monotonic();self.finish_step();self.step+=1
            require(self.step<=1000,'extra training forward')
            self.current={'iteration':self.step,'before':self.capture(self.parameters),
                          'rngAfterViewSelection':self.rng_hashes(),'nativeBackward':[]}
            self.rows.append(self.current);self.observation_seconds+=time.monotonic()-began
            result=self.original[1](*args,**kwargs);began=time.monotonic()
            self.current['forward']=self.capture({'prediction':result[0],'alpha':result[1]})
            self.observation_seconds+=time.monotonic()-began
            return result
        def snapshot(*args,**kwargs):
            self.finish_step();self.torch.cuda.synchronize();began=time.monotonic()-self.started
            result=self.original[2](*args,**kwargs)
            self.checkpoints.append({'iteration':args[4],'beforeSerializationSeconds':began,
                'afterSerializationSeconds':time.monotonic()-self.started,'checkpoint':result[1],
                'torchPeakAllocatedBytes':self.torch.cuda.max_memory_allocated(),
                'torchPeakReservedBytes':self.torch.cuda.max_memory_reserved()})
            return result
        def factory(name):
            native=self.original[3](name)
            if name not in self.helper.d1.NATIVE:return native
            def backward(*args,**kwargs):
                require(not kwargs,'native backward keyword ABI differs');self.native_counts[name]+=1;extra={}
                if name==self.helper.d1.NATIVE[0]:
                    ids,tile_offsets,populations,offsets,order=topology(args,self.helper,COUNT)
                    gate=self.step in (1,501)
                    raw_inputs=lambda:[{'sha256':hashlib.sha256(a.detach().cpu().contiguous().numpy().tobytes()).hexdigest(),
                        'dtype':str(a.dtype),'shape':list(a.shape)} for a in args if self.torch.is_tensor(a)]
                    before=raw_inputs() if gate else None
                    partials,writes=self.diagnostic.collect_partials(*args)
                    off=self.torch.tensor(offsets,device='cuda');order_t=self.torch.tensor(order,device='cuda')
                    reduced=self.diagnostic.deterministic_reduce(partials,writes,off,order_t)
                    if gate:
                        again_p,again_w=self.diagnostic.collect_partials(*args)
                        again_r=self.diagnostic.deterministic_reduce(again_p,again_w,off,order_t)
                        require(all(raw_equal(self.array(x),self.array(y)) for x,y in ((partials,again_p),(writes,again_w),(reduced,again_r))),
                                'native gate repeat differs')
                        cpu=self.helper.cpu_reduce(self.array(partials),self.array(writes),offsets,order)
                        require(raw_equal(self.array(reduced),cpu),'native serial CPU parity differs')
                        require(before==raw_inputs(),'native replay mutated inputs')
                        self.native_gates.append({'iteration':self.step,'gaussianCount':COUNT,'collectorCalls':2,
                            'collectorRepeatExact':True,'reducerRepeatExact':True,'cpuSerialExact':True,'inputBytesUnchanged':True,
                            'partials':self.capture(partials),'writes':self.capture(writes),
                            'reduced':self.capture(reduced),'cpuSerial':self.capture(cpu)})
                    result=self.helper.d1b.native_outputs(reduced)
                    extra={'intersectionCount':len(ids),'maxTilePopulation':int(populations.max(initial=0)),
                           'gaussianIds':self.capture(ids),'tileOffsets':self.capture(tile_offsets)}
                else:result=native(*args)
                self.current['nativeBackward'].append({'op':name,'outputs':self.capture(result),**extra})
                return result
            return backward
        child.initialization,child.raster,child.snapshot=initialize,raster,snapshot
        self.wrapper._make_lazy_cuda_func=factory;owner=self
        class TorchFacade:
            optim=types.SimpleNamespace(Adam=owner.optimizer_factory)
            def __getattr__(self,name):return getattr(owner.torch,name)
        return TorchFacade()

    def __exit__(self,*_):
        self.child.initialization,self.child.raster,self.child.snapshot,self.wrapper._make_lazy_cuda_func=self.original


def validate_criteria(criteria):
    fields={'schema','experimentId','policy','observationSteps','historicalObservationSteps','sourcePins',
        'oracleOrientDiagnosticSha256','geometryImplementationSha256','design','cameraAuthority','datasetSha256',
        'trainingSha256','trainFrameIds','pairedViewRngState','pairedViewSequence','reference','geometrySha256'}
    require(set(criteria) in (fields,fields|{'allowedViews'}),'closed TRAIN-stage science projection differs')
    require(criteria['schema']=='forensic-spatial-oracle-orient-science/v1' and criteria['experimentId']==EXPERIMENT_ID
            and criteria['policy']==POLICY and criteria['observationSteps']==list(range(1,1001))
            and criteria['historicalObservationSteps']==list(OBSERVATION_STEPS) and criteria['sourcePins']==SOURCE_PINS
            and criteria['oracleOrientDiagnosticSha256']==DIAGNOSTIC_SHA and criteria['design']==DESIGN
            and criteria['geometrySha256']==GEOMETRY_SHA
            and criteria['geometryImplementationSha256']==file_sha(geometry.__file__),'frozen scientific recipe differs')
    require(criteria['cameraAuthority']=={'authorityType':'GENERATOR_GROUND_TRUTH',
            'admissionId':'543f5fff-0f88-4cee-a19d-52333e1272b3',
            'admissionSha256':'88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde',
            'datasetId':'3f7e6c25-f007-4dec-a0b4-9f8e5139c32b',
            'datasetSha256':'cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d'}
            and criteria['datasetSha256']==criteria['cameraAuthority']['datasetSha256'], 'generator camera authority differs')
    require(sha(criteria['trainingSha256']) and len(criteria['trainFrameIds'])==len(set(criteria['trainFrameIds']))==7,
            'TRAIN projection identity differs')
    require(not any(k in criteria for k in ('renderViews','evaluationTargets','heldOut','validation')),
            'full evaluation catalogue is forbidden in scientific grants')
    return criteria


def validate_request(request,criteria,action):
    validate_criteria(criteria);preflight=action=='oracle-orient-validate';render=action=='spatial-render'
    require(set(request)==({'action','parameters'} if preflight else {'action','parameters','gpuBudgetBytes'})
            and request['action']==action and (preflight or request['gpuBudgetBytes']==8589934592),'request envelope differs')
    p=request['parameters'];b=p['oracleOrient']
    require(set(b)=={'experimentId','freezeSha256','stage','arm','repeatIndex'}|({'checkpoint'} if render else set())
            and b['experimentId']==EXPERIMENT_ID and sha(b['freezeSha256']) and type(b['repeatIndex']) is int
            and (b['arm'],b['repeatIndex']) in (('control',0),('orient',0),('orient',1))
            and b['stage']==('preflight' if preflight else 'render' if render else 'train')
            and (not preflight or b['arm']=='orient'),'execution binding differs')
    require(p['datasetSha256']==criteria['datasetSha256'],'dataset identity differs')
    if render:
        require(set(p)=={'policy','stateSha256','datasetSha256','views','oracleOrient'} and b['checkpoint']==1000
                and sha(p['stateSha256']) and p['views']==criteria['allowedViews'],'render input identity differs')
        policy=p['policy'];require(policy=={'version':'spatial-render-policy/v1','mode':policy['mode'],
                'frameIds':[v['frameId'] for v in p['views']],'camera':None,'background':[0,0,0]}
                and policy['mode'] in ('held-out','validation') and len(p['views'])==(4 if policy['mode']=='held-out' else 1)
                and all(v['split']==policy['mode'] and (v['width'],v['height'])==(512,384) for v in p['views']),
                'render policy or membership differs')
    else:
        require('allowedViews' not in criteria and set(p)=={'policy','trainingSha256','datasetSha256','oracleOrient'}
                and p['policy']==POLICY and p['trainingSha256']==criteria['trainingSha256'], 'TRAIN-only frozen parameters differ')
    numerical=copy.deepcopy(request);del numerical['parameters']['oracleOrient'];return numerical


def training_inputs(paths,criteria,child,privileged):
    training=child.io.read_json(paths[criteria['trainingSha256']])
    expected={criteria['trainingSha256'],*(f['displaySha256'] for f in training['frames'])}
    verify_paths(paths,expected|({criteria['geometrySha256']} if privileged else set()))
    require(set(training)=={'schema','datasetSha256','cameraAuthority','scope','coordinateSystem','seed','initialization','frames','limitations'}
            and training['schema']=='forensic-spatial-training/v1' and training['scope']==SCOPE
            and training['cameraAuthority']==criteria['cameraAuthority'] and training['coordinateSystem']==COORDINATES
            and training['seed']==7 and training['initialization']=='train-camera-frustum-v1'
            and training['datasetSha256']==criteria['datasetSha256']
            and [f['frameId'] for f in training['frames']]==criteria['trainFrameIds']
            and all(set(f)=={'frameId','sourceEvidenceId','nativeSha256','displaySha256','width','height','pts',
                'timeBaseNumerator','timeBaseDenominator','camera','masks'} and (f['width'],f['height'])==(512,384)
                and f['masks']==[] for f in training['frames']), 'TRAIN-only projection differs')
    surfaces=validate_geometry(child.io.read_json(paths[criteria['geometrySha256']])) if privileged else None
    return training,{k:paths[k] for k in expected},surfaces


def save_initialization(destination,witness,arrays):
    destination=pathlib.Path(destination)
    return {'witness':write_json(destination/'oracle-orient-witness.json',witness,6*1024**2),
            'arrays':write_npz(destination/'oracle-orient-arrays.npz',arrays), 'scientificSha256':digest(witness)}


def common_report(request,criteria,source_codes):
    b=request['parameters']['oracleOrient']
    return {'success':True,'scientificQualification':False,'scope':SCOPE,'oracleAuthority':AUTHORITY,'diagnosticLabel':LABEL,
            'productionInitializationEligible':False,'privilegedGeometryUsed':True,
            'geometryReadThisStage':b['stage'] in ('preflight','train'),'request':request,'requestCanonicalSha256':digest(request),
            'cameraAuthority':criteria['cameraAuthority'],'criteriaCanonicalSha256':digest(criteria),'design':DESIGN,
            'sourcePins':{**SOURCE_PINS,'oracle':file_sha(__file__),'geometryImplementation':file_sha(geometry.__file__),
                          'diagnosticExtension':criteria['oracleOrientDiagnosticSha256'],'productionExtension':PRODUCTION_SHA},
            'numericalFunctionSourceSha256':source_codes,'limitations':LIMITATIONS}


def run_preflight(request,paths,destination,*,criteria,child):
    validate_request(request,criteria,'oracle-orient-validate');source_codes=verify_sources(child)
    training,_,surfaces=training_inputs(paths,criteria,child,True)
    images=[child.io.image_rgb(paths[f['displaySha256']],f['width'],f['height']) for f in training['frames']]
    began=time.monotonic()
    initial,rng,record,cell,witness,arrays=initialize_centers(child,training,images,POLICY,
        surfaces=surfaces,geometry_sha256=criteria['geometrySha256'])
    center_digest=digest(witness)
    if control_bridge_required(criteria):
        require(center_digest==CONTROL_BRIDGE_SCIENTIFIC_SHA256,'control-bridge center witness differs')
    initial,witness,arrays=apply_orientation(initial,arrays,witness,surfaces,
        control_bridge_scientific_sha256=center_digest)
    require(len(initial['positions'])==COUNT and rng.bit_generator.state==paired_rng(criteria),'preflight count/RNG differs')
    replay=np.random.Generator(np.random.PCG64());replay.bit_generator.state=copy.deepcopy(rng.bit_generator.state)
    views=[training['frames'][int(replay.integers(0,7))]['frameId'] for _ in range(1000)]
    require(views==criteria['pairedViewSequence'],'preflight TRAIN-view sequence differs')
    evidence=save_initialization(destination,witness,arrays)
    report={**common_report(request,criteria,source_codes),'schema':'forensic-spatial-oracle-orient-preflight/v1',
            'trainingPerformed':False,'completeIterations':0,'initialization':evidence,
            'initializationScientificSha256':evidence['scientificSha256'],'initial':witness['actualInitial'],
            'baselineInitial':witness['baselineInitial'],'nonPositionExact':False,
            'nonPositionExceptRotationsExact':True,'controlBridgeScientificSha256':center_digest,
            'numpyRngAfterInitialization':transported_rng(rng.bit_generator.state),
            'viewSequenceCanonicalSha256':digest(views),'geometrySha256':criteria['geometrySha256'],
            'localizationCellSize':cell,'resources':{'initializationSeconds':time.monotonic()-began,'numpy':np.__version__}}
    require(verify_sources(child)==source_codes,'preflight numerical functions changed')
    validate_preflight_outputs(request,report,witness,arrays)
    result=write_json(pathlib.Path(destination)/'oracle-orient-preflight.json',report)
    return {'schema':report['schema'],'success':True,'outputs':[evidence['witness'],evidence['arrays'],result]}


def run_training(request,paths,destination,*,diagnostic,criteria,build_manifest,child,torch,gsplat,reference,
                 preflight_scientific_sha256=None):
    numerical=validate_request(request,criteria,'gaussian-train');source_codes=verify_sources(child)
    privileged=True
    require(sha(preflight_scientific_sha256),'preflight identity required for privileged training')
    wrapper=verify_runtime(child,torch,gsplat,reference,diagnostic,criteria,build_manifest)
    training,child_paths,surfaces=training_inputs(paths,criteria,child,privileged)
    destination=pathlib.Path(destination);helper=helpers(child)
    observer=Observer(child,torch,gsplat,wrapper,diagnostic,helper,criteria,request,paths,destination)
    observer.surfaces=surfaces;observer.preflight_scientific_sha256=preflight_scientific_sha256
    began=time.monotonic()
    with Metadata(child,request,criteria):
        with observer as facade: child.train(numerical,child_paths,destination,facade,gsplat,reference)
    require(verify_sources(child)==source_codes,'numerical source or restoration differs')
    history=child.io.read_json(destination/'training-history.json')
    require(history['policy']==POLICY and len(history['iterations'])==observer.step==len(observer.rows)==1000
            and [r['frameId'] for r in history['iterations']]==observer.expected_views
            and observer.native_counts=={name:1000 for name in helper.d1.NATIVE},'complete trajectory differs')
    for row,actual in zip(observer.rows,history['iterations']):
        require(all(row[k]==actual[k] for k in ('iteration','frameId','loss','gaussianCount')),'history/observer differ')
    observations=[write_json(destination/f'oracle-orient-observations-{i:02d}.json',observer.rows[i*100:(i+1)*100],2*1024**2) for i in range(10)]
    report={**common_report(request,criteria,source_codes),'schema':'forensic-spatial-oracle-orient-training/v1',
        'trainingPerformed':True,'policy':dict(POLICY),'completeIterations':1000,'checkpointSteps':list(CHECKPOINTS),
        'observationSteps':list(range(1,1001)),'historicalObservationSteps':list(OBSERVATION_STEPS),
        'observations':observations,'initialization':observer.initialization_records,
        'initializationScientificSha256':observer.initialization_records['scientificSha256'],
        'preflightScientificSha256':preflight_scientific_sha256,'initial':observer.initial,'baselineInitial':observer.witness['baselineInitial'],
        'nonPositionExact':request['parameters']['oracleOrient']['arm']!='orient',
        'nonPositionExceptRotationsExact':True,
        'controlBridgeScientificSha256':observer.witness.get('controlBridgeScientificSha256'),
        'numpyRngAfterInitialization':transported_rng(observer.rng_initial),
        'naturalNumpyRngAfterInitialization':transported_rng(observer.natural_rng_initial),'pairedViewRngApplied':False,
        'nativeGates':observer.native_gates,'viewSequenceCanonicalSha256':digest(observer.expected_views),
        'nativeBackwardCounts':observer.native_counts,'checkpoints':observer.checkpoints,'reference':reference,
        'buildManifestCanonicalSha256':digest(build_manifest),
        'originalHistory':child.io.blob(destination/'training-history.json','application/json'),
        'initialArtifact':child.io.blob(destination/'initial.npz','application/x-npz'),
        'finalState':child.io.blob(destination/'state.json','application/json'),
        'resources':{'elapsedSeconds':time.monotonic()-began,'selectedObservationSeconds':observer.observation_seconds,
            'initializationSeconds':observer.initialization_seconds,'torchPeakAllocatedBytes':torch.cuda.max_memory_allocated(),
            'torchPeakReservedBytes':torch.cuda.max_memory_reserved(),
            'timingDefinition':'initialization and observations included in elapsed; checkpoints after update/clamps; whole-process evidence in governed receipt'}}
    validate_training_outputs(request,report,observer.rows,observer.witness,observer.initial_arrays)
    result=write_json(destination/'oracle-orient-training.json',report)
    return {'schema':report['schema'],'success':True,'outputs':[observer.initialization_records['witness'],
            observer.initialization_records['arrays'],*observations,result]}


def validate_initialization(request,report,witness,arrays):
    privileged=True
    orient=request['parameters']['oracleOrient']['arm']=='orient'
    expected_schema='forensic-spatial-oracle-orient-witness/v1' if orient else 'forensic-spatial-oracle-init-witness/v1'
    require(witness['schema']==expected_schema and witness['label']==LABEL
            and witness['oracleAuthority']==AUTHORITY and witness['productionInitializationEligible'] is False
            and witness['privilegedGeometryUsed'] is True
            and witness['count']==COUNT and len(witness['rows'])==COUNT
            and sha(witness['geometrySha256']),'initializer witness scope differs')
    names={'rowIds','viewIndices','pixels','originalDepths','emissionDepths','surfaceIds','rayOrigins','rayDirections',
           'roundingDisplacement','displacements','displacementMagnitudes'}|{p+k for p in ('baseline_','actual_') for k in GROUPS}
    if orient: names |= {'orientationApplied','unitNormals','angularCorrectionDegrees','referenceAxisIndex','quaternionSignFlips'}
    require(set(arrays)==names and all(np.isfinite(arrays[k]).all() for k in arrays),'initializer array closure/finite check differs')
    require(witness['arrays']=={k:array_descriptor(v) for k,v in arrays.items()},'initializer descriptors differ')
    shapes={'rowIds':(COUNT,),'viewIndices':(COUNT,),'surfaceIds':(COUNT,),'pixels':(COUNT,2),
        'originalDepths':(COUNT,),'emissionDepths':(COUNT,),'displacementMagnitudes':(COUNT,),
        'rayOrigins':(COUNT,3),'rayDirections':(COUNT,3),'roundingDisplacement':(COUNT,3),'displacements':(COUNT,3)}
    if orient: shapes.update(orientationApplied=(COUNT,),unitNormals=(COUNT,3),angularCorrectionDegrees=(COUNT,),
                             referenceAxisIndex=(COUNT,),quaternionSignFlips=(COUNT,))
    int64_keys=('rowIds','viewIndices','surfaceIds','orientationApplied','referenceAxisIndex','quaternionSignFlips')
    require(all(arrays[k].shape==shape and arrays[k].dtype==np.dtype(np.int64 if k in int64_keys else np.float64)
                for k,shape in shapes.items()),'initializer diagnostic array shape/dtype differs')
    require(np.all((arrays['surfaceIds']>=-1)&(arrays['surfaceIds']<16)),'surface identity range differs')
    for prefix,key in (('baseline_','baselineInitial'),('actual_','actualInitial')):
        require(witness[key]=={k:array_descriptor(arrays[prefix+k]) for k in GROUPS}
                and all(arrays[prefix+k].dtype==np.float32 and arrays[prefix+k].shape==SHAPES[k] for k in GROUPS),
                'initial family identity differs')
    require(raw_equal(arrays['rowIds'],np.arange(COUNT,dtype=np.int64)),'row identities differ')
    forbidden=set(GROUPS)-{'positions'}-({'rotations'} if orient else set())
    require(all(raw_equal(arrays['baseline_'+k],arrays['actual_'+k]) for k in forbidden),'non-center family changed')
    hit=arrays['surfaceIds']>=0;before=arrays['baseline_positions'];after=arrays['actual_positions']
    moved=np.any(before.view(np.uint32)!=after.view(np.uint32),axis=1)
    require(raw_equal(before[~hit],after[~hit]) and np.any(moved),'miss/no-op/control differs')
    if orient:
        require(raw_equal(arrays['baseline_rotations'][~hit],arrays['actual_rotations'][~hit]),'miss rotations mutated')
        require(raw_equal(arrays['baseline_logScales'],arrays['actual_logScales']),'orientation mutated logScales')
        require(np.all(arrays['orientationApplied'][hit]==1) and np.all(arrays['orientationApplied'][~hit]==0),'orientationApplied identity differs')
        require(np.all(arrays['unitNormals'][~hit]==0) and np.all(arrays['angularCorrectionDegrees'][~hit]==0),'miss orientation recorded')
        require(np.all(arrays['referenceAxisIndex'][~hit]==-1) and np.all(arrays['quaternionSignFlips'][~hit]==0),'miss orientation metadata recorded')
        n_changed=0
        for i in np.flatnonzero(hit):
            n_hat=tuple(float(arrays['unitNormals'][i,j]) for j in range(3))
            n_len=hypot3(*n_hat)
            require(math.isfinite(n_len) and abs(n_len-1.0)<1e-9,'recorded unit normal is not unit')
            expected,k,flip=quaternion_from_normal(n_hat)
            require(raw_equal(arrays['actual_rotations'][i],expected),'orientation formula differs')
            require(int(arrays['referenceAxisIndex'][i])==k,'recorded tangent reference axis differs')
            require(int(arrays['quaternionSignFlips'][i])==flip,'recorded quaternion sign flip differs')
            if not raw_equal(arrays['actual_rotations'][i],arrays['baseline_rotations'][i]):
                n_changed+=1
        if control_bridge_required({'geometrySha256':witness['geometrySha256']}):
            require(n_changed>0,'UNRESOLVED: orientation treatment is a no-op')
        expected_checks={'shadowInitializationExact':True,'independentHitExact':True,'emissionExact':True,
            'nonPositionExact':False,'nonPositionExceptRotationsExact':True,'missPositionsExact':True,
            'missRotationsExact':True,'missScalesExact':True,'orientationExact':True,
            'controlBridgeExact':True if witness.get('controlBridgeScientificSha256')==CONTROL_BRIDGE_SCIENTIFIC_SHA256 else None,
            'rngExact':True,'rowIdentityExact':True}
        require(witness['checks']==expected_checks,'initializer checks differ')
        require(sha(witness.get('controlBridgeScientificSha256')),'orientation witness omitted control-bridge digest')
        if control_bridge_required({'geometrySha256':witness['geometrySha256']}):
            require(witness['controlBridgeScientificSha256']==CONTROL_BRIDGE_SCIENTIFIC_SHA256,'control-bridge digest differs')
    else:
        require(all(raw_equal(arrays['baseline_'+k],arrays['actual_'+k]) for k in GROUPS if k!='positions'),'C0 non-center family changed')
        require(witness['checks']=={'shadowInitializationExact':True,'independentHitExact':True,
            'emissionExact':True,'nonPositionExact':True,'missPositionsExact':True,'rngExact':True,'rowIdentityExact':True},'initializer checks differ')
        if control_bridge_required({'geometrySha256':witness['geometrySha256']}):
            require(digest(witness)==CONTROL_BRIDGE_SCIENTIFIC_SHA256,'C0 control-bridge witness differs')
    for i,row in enumerate(witness['rows']):
        require(row['rowId']==i and row['queryPerformed']==privileged and row['moved']==bool(moved[i])
                and row['surfaceId']==(int(arrays['surfaceIds'][i]) if hit[i] else None)
                and row['viewIndex']==int(arrays['viewIndices'][i]) and 0<=row['viewIndex']<7
                and row['pixel']==arrays['pixels'][i].tolist()
                and row['originalDepth']==float(arrays['originalDepths'][i]) and row['emissionDepth']==float(arrays['emissionDepths'][i])
                and row['originalCenter']==before[i].tolist() and row['actualCenter']==after[i].tolist()
                and row['displacement']==arrays['displacements'][i].tolist()
                and row['displacementMagnitude']==float(arrays['displacementMagnitudes'][i])
                and row['roundingDisplacement']==arrays['roundingDisplacement'][i].tolist()
                and row['originalCenterFloat32Hex']==before[i].astype('<f4').tobytes().hex()
                and row['actualCenterFloat32Hex']==after[i].astype('<f4').tobytes().hex()
                and row['rayOriginFloat64Hex']==arrays['rayOrigins'][i].astype('<f8').tobytes().hex()
                and row['rayDirectionFloat64Hex']==arrays['rayDirections'][i].astype('<f8').tobytes().hex(), 'row evidence differs')
        if hit[i]:
            q=row['exactDepth'];require(set(q)=={'numerator','denominator'} and all(isinstance(v,str) for v in q.values())
                and int(q['denominator'])>0 and float(geometry.Fraction(int(q['numerator']),int(q['denominator'])))==row['emissionDepth'],
                'exact rational depth transport differs')
        else:require(row['exactDepth'] is None and row['emissionDepth']==row['originalDepth']
                    and row['ties']==[] and np.all(arrays['roundingDisplacement'][i]==0),'miss carries a hit depth')
        require(set(row['rejections'])=={'parallelOrCoplanar','near','outsideBounds'}
                and all(type(v) is int and 0<=v<=16 for v in row['rejections'].values()),'query rejection counts differ')
        require(row['ties']==sorted(set(row['ties'])) and (row['ties'][0]==row['surfaceId'] if hit[i] else not row['ties']),
                'tie selection differs')
    require(raw_equal(arrays['displacements'],after.astype(np.float64)-before.astype(np.float64))
            and raw_equal(arrays['displacementMagnitudes'],np.linalg.norm(arrays['displacements'],axis=1)), 'displacement differs')
    summary=witness['summary'];views=summary['byView'];surfaces=summary['bySurface']
    require([v['viewIndex'] for v in views]==list(range(len(views))) and len({v['frameId'] for v in views})==len(views)
            and np.all((arrays['viewIndices']>=0)&(arrays['viewIndices']<len(views))), 'view summary identity differs')
    def expected(mask):
        return {'rows':int(mask.sum()),'hits':int((hit&mask).sum()) if privileged else None,
                'misses':int((~hit&mask).sum()) if privileged else None,'moved':int((moved&mask).sum()),
                'displacement':distribution(arrays['displacementMagnitudes'][mask])}
    for view in views:
        mask=arrays['viewIndices']==view['viewIndex']
        require(view=={**expected(mask),'viewIndex':view['viewIndex'],'frameId':view['frameId']}
                and all(witness['rows'][i]['frameId']==view['frameId'] for i in np.flatnonzero(mask)), 'view summary differs')
    require([v['surfaceId'] for v in surfaces]==list(range(len(surfaces))) if privileged else not surfaces,
            'surface summary identity differs')
    if privileged:
        require(np.all(arrays['surfaceIds']<len(surfaces)),'surface summary omitted a hit')
        for surface in surfaces:
            require(surface=={**expected(arrays['surfaceIds']==surface['surfaceId']),'surfaceId':surface['surfaceId']}, 'surface summary differs')
    unique=len(np.unique(after,axis=0))
    require(summary=={**expected(np.ones(COUNT,bool)),
        'hitPercentage':float(hit.mean()*100) if privileged else None,'byView':views,'bySurface':surfaces,
        'originalBounds':{'min':before.min(0).tolist(),'max':before.max(0).tolist()},
        'actualBounds':{'min':after.min(0).tolist(),'max':after.max(0).tolist()},'uniqueCenters':unique,'duplicateRows':COUNT-unique,
        'roundingDisplacementMagnitude':distribution(np.linalg.norm(arrays['roundingDisplacement'][hit],axis=1))},'initializer summary differs')
    evidence=report['initialization'];raw=encoded(witness)
    require(evidence['witness']=={'basename':'oracle-orient-witness.json','sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
            and len(raw)<=6*1024**2 and evidence['arrays']['basename']=='oracle-orient-arrays.npz'
            and evidence['arrays']['byteLength']<=4*1024**2 and sha(evidence['arrays']['sha256'])
            and report['initializationScientificSha256']==evidence['scientificSha256']==digest(witness), 'initializer artifact join differs')
    require(report['initial']==witness['actualInitial'] and report['baselineInitial']==witness['baselineInitial']
            and report['nonPositionExact'] is (not orient)
            and (not orient or report.get('nonPositionExceptRotationsExact') is True)
            and report['numpyRngAfterInitialization']==witness['numpyRngAfterInitialization'],
            'initializer report join differs')


def validate_report(request,report):
    require(report['success'] is True and report['scientificQualification'] is False and report['scope']==SCOPE
            and report['request']==request and report['requestCanonicalSha256']==digest(request)
            and report['oracleAuthority']==AUTHORITY and report['diagnosticLabel']==LABEL
            and report['productionInitializationEligible'] is False
            and report['geometryReadThisStage']==(request['parameters']['oracleOrient']['stage'] in ('preflight','train'))
            and report['privilegedGeometryUsed'] is True, 'report authority differs')


def validate_preflight_outputs(request,report,witness,arrays):
    validate_report(request,report)
    require(report['schema']=='forensic-spatial-oracle-orient-preflight/v1' and report['trainingPerformed'] is False
            and report['completeIterations']==0,'preflight performed training')
    validate_initialization(request,report,witness,arrays);encoded(report)
    return {'complete':True,'initializationScientificSha256':report['initializationScientificSha256']}


def validate_training_outputs(request,report,rows,witness,arrays):
    validate_report(request,report);validate_initialization(request,report,witness,arrays)
    require(report['schema']=='forensic-spatial-oracle-orient-training/v1' and report['trainingPerformed'] is True
            and report['policy']==POLICY and report['completeIterations']==1000 and report['checkpointSteps']==list(CHECKPOINTS)
            and report['observationSteps']==list(range(1,1001)) and report['historicalObservationSteps']==list(OBSERVATION_STEPS)
            and [r['iteration'] for r in rows]==list(range(1,1001))
            and [r['iteration'] for r in report['checkpoints']]==list(CHECKPOINTS), 'training coverage differs')
    for row in rows:
        require(set(row['gradients'])==set(row['afterConstraints'])==set(GROUPS) and row['gaussianCount']==COUNT
                and row['rngAfterViewSelection']==row['rngAfter'] and np.isfinite(row['loss'])
                and [r['op'] for r in row['nativeBackward']]==['rasterize_to_pixels_3dgs_bwd','projection_ewa_3dgs_fused_bwd'],
                'controlled observation incomplete')
    require(report['nativeBackwardCounts']=={'rasterize_to_pixels_3dgs_bwd':1000,'projection_ewa_3dgs_fused_bwd':1000}
            and [g['iteration'] for g in report['nativeGates']]==[1,501],'native coverage differs')
    for g in report['nativeGates']:
        require(g['gaussianCount']==COUNT and g['collectorCalls']==2 and g['reduced']==g['cpuSerial']
                and all(g[k] is True for k in ('collectorRepeatExact','reducerRepeatExact','cpuSerialExact','inputBytesUnchanged')),
                'native gate differs')
    require(len(report['observations'])==10,'observation shard count differs')
    for i,record in enumerate(report['observations']):
        raw=encoded(rows[i*100:(i+1)*100]);require(record=={'basename':f'oracle-orient-observations-{i:02d}.json',
                'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)} and len(raw)<=2*1024**2,'observation shard differs')
    require(report['pairedViewRngApplied'] is False and report['numpyRngAfterInitialization']==report['naturalNumpyRngAfterInitialization']
            and report['viewSequenceCanonicalSha256']==digest([r['frameId'] for r in rows]),'natural RNG/sequence differs')
    require(report['preflightScientificSha256']==report['initializationScientificSha256'] if report['privilegedGeometryUsed']
            else report['preflightScientificSha256'] is None,'preflight training join differs')
    if request['parameters']['oracleOrient']['arm']=='orient':
        require(sha(report.get('controlBridgeScientificSha256')) and report.get('controlBridgeScientificSha256')==witness.get('controlBridgeScientificSha256'),
                'training report omitted or mismatched control-bridge digest')
    validate_measurements(rows);validate_measurements(report['nativeGates']);encoded(report)
    return {'complete':True,'iterations':1000,'observations':1000}


def run_render(request,paths,destination,*,criteria,build_manifest,child,torch,gsplat,reference,diagnostic=None):
    numerical=validate_request(request,criteria,'spatial-render');source_codes=verify_sources(child)
    verify_runtime(child,torch,gsplat,reference,diagnostic,criteria,build_manifest)
    p=request['parameters'];state=child.io.read_json(paths[p['stateSha256']])
    verify_paths(paths,{p['stateSha256'],state['tensors']['sha256']})
    require(state['iteration']==1000 and state['count']==COUNT and state['trainingSha256']==criteria['trainingSha256'],
            'render parent training/checkpoint differs')
    destination=pathlib.Path(destination)
    with Metadata(child,request,criteria):child.render(numerical,paths,destination,torch,gsplat,reference)
    require(verify_sources(child)==source_codes,'render source restoration differs')
    output=child.io.read_json(destination/'render.json')
    report={**common_report(request,criteria,source_codes),'schema':'forensic-spatial-oracle-orient-render-report/v1',
            'trainingPerformed':False,'checkpoint':1000,'reference':reference,'buildManifestCanonicalSha256':digest(build_manifest),
            'render':child.io.blob(destination/'render.json','application/json')}
    validate_render_outputs(request,report,output)
    result=write_json(destination/'oracle-orient-render.json',report)
    return {'schema':report['schema'],'success':True,'outputs':[result]}


def validate_render_outputs(request,report,output):
    validate_report(request,report)
    require(report['schema']=='forensic-spatial-oracle-orient-render-report/v1' and report['trainingPerformed'] is False
            and report['checkpoint']==1000 and output['schema']=='forensic-spatial-oracle-orient-render/v1'
            and output['cameraAuthority']==report['cameraAuthority'] and output['oracleOrient']==request['parameters']['oracleOrient']
            and output['oracleAuthority']==AUTHORITY and output['diagnosticLabel']==LABEL
            and output['scientificQualification'] is False and output['productionInitializationEligible'] is False and output['geometryReadThisStage'] is False
            and output['privilegedGeometryUsed']==report['privilegedGeometryUsed'] and output['scope']==SCOPE
            and output['gaussianCount']==COUNT,'render authority/scope differs')
    encoded(report);return {'complete':True,'checkpoint':1000}
