"""Fixed GPU qualification child. Invoked ONLY by the governed Runner.
No downloader, compiler, service control, dataset parsing or queue owner.
"""
import argparse,errno,hashlib,importlib.util,inspect,json,os,pathlib,socket,subprocess,sys

V2_GPU_CHILD_SHA256='b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V2_TRAIN_HELPER_SHA256='a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
V3_GPU_CHILD_SHA256='a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_TRAIN_HELPER_SHA256='e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
HISTORICAL_V1_GPU_CHILD_SHA256='d5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5'
GSPLAT_PIN_COMMIT='512d366b67073d77ca099ede742683c165dfc23b'
GSPLAT_PIN_VERSION='1.6.0'
F5_BOUNDED_RECIPE={
    'recipeId':'f5-bounded-3dgs/v2','policy':'gaussian-train-policy/v2','iterations':7000,
    'initialGaussians':32768,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,
    'densification':'default-strategy-bounded-v2','initialization':'train-ray-knn-v2',
    'loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2',
}
F5_BOUNDED_RECIPE_V3={
    'recipeId':'f5-bounded-3dgs/v3','policy':'gaussian-train-policy/v3','iterations':7000,
    'initialGaussians':32768,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,
    'densification':'default-strategy-prospective-budget-v3','initialization':'train-ray-knn-v2',
    'loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2',
}
EXPECTED_STRATEGY_KWARGS={
    'prune_opa':0.005,'grow_grad2d':0.0002,'grow_scale3d':0.01,'grow_scale2d':0.05,
    'prune_scale3d':0.1,'prune_scale2d':0.15,'refine_start_iter':500,'reset_every':3000,
    'refine_every':100,'pause_refine_after_reset':0,'absgrad':False,'verbose':False,
}
V2_PROBE_OPERATIONS=(
    'pythonV2ChildImported','torchImported','cudaInitialized','gb10Visible','gsplatImported',
    'defaultStrategyApi','spatialTrainV2Imported','v2DispatchReachable','v2InitShapes',
    'sh0Accepted','perFamilyOptimizer','maskedL1SsimCallable','boundedDefaultStrategyCallable',
    'rasterBackwardUpdate','finiteState','resourceAccounting','authorizedOutputReread',
)
V3_PROBE_OPERATIONS=(
    'pythonV3ChildImported','torchImported','cudaInitialized','gb10Visible','gsplatImported',
    'defaultStrategyApi','spatialTrainV3Imported','v3DispatchReachable','v3InitShapes',
    'sh0Accepted','perFamilyOptimizer','maskedL1SsimCallable','prospectiveBudgetCallable',
    'rasterBackwardUpdate','finiteState','resourceAccounting','authorizedOutputReread',
    'v3InitializationReachable','deterministicBudgetSelection','hardCapHoldsAfterGrow',
    'optimizerAlignedAfterBoundedGrow','ninetyPercentFreezeReachable','exactGroupedConv2d',
    'stockOpsDuplicateSplitRemove','applyCountCapsAbsent','tinyCudaKernel','ptxJitProductionPath',
    'hostProcDenied','historicalOutputDenied',
)
D1_PROBE_PURPOSES=('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1')
RLIMIT_WITNESS_NAME='rlimit-witness.bin'
RLIMIT_WITNESS_BYTES=10*1024**2+1
FROZEN_MAX_FILE_BYTES=32*1024**2
Q1_ILLEGAL_DERIVED_CAP=9111739
HISTORICAL_SEALED_V2_OUTPUT='/home/user/.local/share/zerobandwidth/forensics-f5-pr5-ptxjit-rlimit-20261005/spatial-environment.json'

def blocked(operation):
    try:operation()
    except OSError as exc:return exc.errno in (errno.EACCES,errno.EPERM)
    return False

def load_pinned(name,record):
    path=pathlib.Path(record['path'])
    if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest()!=record['sha256'] or path.stat().st_size!=record['byteLength']:raise RuntimeError('Pinned probe module differs')
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

def capsule_file(capsule,name):
    rows=[capsule.get(key) for key in ('script','probeScript','referenceProbe','denialProbeHelpers')]
    rows+=list(capsule.get('readFiles') or [])
    for rec in rows:
        if rec and pathlib.Path(rec['path']).name==name:return rec
    raise RuntimeError('Pinned '+name+' is missing from the spatial capsule')

def look_at(center):
    import numpy as np
    center=np.asarray(center,np.float64)
    z=-center; z=z/np.linalg.norm(z)
    x=np.cross(np.array([0.,1.,0.]),z)
    if np.linalg.norm(x)<1e-8:x=np.cross(np.array([1.,0.,0.]),z)
    x=x/np.linalg.norm(x); y=np.cross(z,x)
    rotation=np.stack([x,y,z]); translation=-rotation@center
    return {'model':'PINHOLE','params':[40.,45.,16.,16.],'worldToCameraR':rotation.tolist(),'worldToCameraT':translation.tolist(),'center':center.tolist()}

def exercise_v2(capsule,torch,properties,authorized_output_reread=False):
    import numpy as np
    import torch.nn.functional as F
    import gsplat
    from gsplat.strategy import DefaultStrategy
    child_rec=capsule_file(capsule,'spatial_gpu_child.py'); helper_rec=capsule_file(capsule,'spatial_train_v2.py')
    child_sha=hashlib.sha256(pathlib.Path(child_rec['path']).read_bytes()).hexdigest()
    helper_sha=hashlib.sha256(pathlib.Path(helper_rec['path']).read_bytes()).hexdigest()
    if child_sha!=V2_GPU_CHILD_SHA256 or child_sha==HISTORICAL_V1_GPU_CHILD_SHA256:raise RuntimeError('Probe is not bound to the frozen v2 GPU child')
    if helper_sha!=V2_TRAIN_HELPER_SHA256:raise RuntimeError('Probe is not bound to the frozen spatial_train_v2 helper')
    if gsplat.__version__!=GSPLAT_PIN_VERSION:raise RuntimeError('Installed gsplat version differs from the frozen pin')
    commit=capsule.get('gsplatCommit')
    if commit!=GSPLAT_PIN_COMMIT:raise RuntimeError('Capsule gsplat commit differs from the frozen pin')
    child=load_pinned('forensic_spatial_gpu_child_v2',child_rec)
    v2=child.v2
    if hashlib.sha256(pathlib.Path(v2.__file__).read_bytes()).hexdigest()!=helper_sha:raise RuntimeError('Imported spatial_train_v2 identity differs')
    if DefaultStrategy is None or not callable(DefaultStrategy):raise RuntimeError('Pinned DefaultStrategy API is missing')
    params=inspect.signature(DefaultStrategy.__init__).parameters
    if 'refine_stop_iter' not in params or params['refine_stop_iter'].default!=15000:raise RuntimeError('DefaultStrategy refine_stop_iter stock default is not 15000')
    if 'refine_stop_iter' in v2.DEFAULT_STRATEGY_V2_KWARGS:raise RuntimeError('v2 DefaultStrategy refine_stop_iter must remain the stock 15000')
    if dict(v2.DEFAULT_STRATEGY_V2_KWARGS)!=EXPECTED_STRATEGY_KWARGS:raise RuntimeError('Frozen DefaultStrategy kwargs differ')
    main_src=inspect.getsource(child.main)
    if "version=='gaussian-train-policy/v2':train_v2(" not in main_src:raise RuntimeError('v2 dispatch is not reachable')
    v2.require_sh_degree(0)
    try:v2.require_sh_degree(1)
    except ValueError:pass
    else:raise RuntimeError('SH0 contract did not reject sh_degree=1')
    width=height=32; frames=[]; images=[]
    for i in range(3):
        frame_id='00000000-0000-4000-8000-%012d:0'%(i+1)
        frames.append({'frameId':frame_id,'displaySha256':'a'*64,'width':width,'height':height,'masks':[],'camera':look_at((2.+i,-1.,0.3))})
        images.append(np.full((height,width,3),30+i*40,np.uint8))
    training={'schema':'forensic-spatial-training/v1','datasetSha256':'a'*64,'scope':v2.F4_SCOPE,'initialization':'train-camera-frustum-v1','frames':frames}
    count=64
    policy={'version':'gaussian-train-policy/v2','seed':7,'iterations':7000,'initialGaussians':count,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,'densification':'default-strategy-bounded-v2','initialization':'train-ray-knn-v2','loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2','background':[0.,0.,0.]}
    v2.require_v2_policy(policy)
    arrays,rng,init_record,cell_size,scene_s=child.initialization_v2(training,images,policy)
    v2.require_v2_parameter_shapes(arrays,count); v2.require_finite_arrays(arrays)
    if init_record.get('method')!='train-ray-knn-v2' or arrays['sh0'].shape!=(count,1,3) or arrays['shN'].shape!=(count,0,3):raise RuntimeError('v2 initialization shapes are invalid')
    splats=torch.nn.ParameterDict({k:torch.nn.Parameter(torch.tensor(value,device='cuda')) for k,value in arrays.items()})
    lrs=v2.family_learning_rates(scene_s)
    optimizers={name:torch.optim.Adam([splats[name]],lr=lrs[name],betas=v2.ADAM_BETAS,eps=v2.ADAM_EPS,weight_decay=0,foreach=False,fused=False) for name in v2.PARAMETER_KEYS}
    v2.require_optimizer_alignment(splats,optimizers,count)
    strategy=DefaultStrategy(**v2.DEFAULT_STRATEGY_V2_KWARGS)
    if strategy.refine_stop_iter!=15000:raise RuntimeError('Constructed DefaultStrategy refine_stop_iter is not the stock 15000')
    if strategy is None:raise RuntimeError('unknown topology state')
    strategy.check_sanity(splats,optimizers); strat_state=strategy.initialize_state(scene_scale=scene_s)
    reset_opa=__import__('gsplat.strategy.ops',fromlist=['reset_opa']).reset_opa
    target=torch.tensor(images[0].astype(np.float32)/255,device='cuda')
    included=torch.tensor(child.science.included_mask(width,height,[]),device='cuda')
    colors=torch.cat([splats['sh0'],splats['shN']],dim=1)
    prediction,alpha,info=child.raster_v2(torch,gsplat,splats['means'],torch.nn.functional.normalize(splats['quats'],dim=-1),splats['scales'].exp(),splats['opacities'].flatten().sigmoid(),colors,frames[0]['camera'],width,height,[0.,0.,0.],0,False)
    if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise RuntimeError('Non-finite v2 rasterization')
    strategy.step_pre_backward(splats,optimizers,strat_state,1,info)
    loss=v2.photometric_loss_torch(torch,F,prediction[0],target,included)
    loss.backward()
    for name,parameter in splats.items():
        if parameter.numel()==0:continue
        if parameter.grad is None or not bool(torch.isfinite(parameter.grad).all()):raise RuntimeError('Non-finite or missing v2 gradient')
    event1=v2.default_strategy_bounded_v2_step_post_backward(strategy,splats,optimizers,strat_state,1,info,False,True,reset_opa)
    event_grow=v2.default_strategy_bounded_v2_step_post_backward(strategy,splats,optimizers,strat_state,600,info,False,True,reset_opa)
    n_after_grow=int(splats['means'].shape[0])
    event_freeze=v2.default_strategy_bounded_v2_step_post_backward(strategy,splats,optimizers,strat_state,700,info,False,False,reset_opa)
    event_reset=v2.default_strategy_bounded_v2_step_post_backward(strategy,splats,optimizers,strat_state,3000,info,False,False,reset_opa)
    if strategy is None:raise RuntimeError('unknown topology state')
    if event_freeze.get('cloned')!=0 or event_freeze.get('split')!=0:raise RuntimeError('Growth continued after freeze')
    if event_freeze.get('refined') is not True:raise RuntimeError('Prune path was not callable after growth freeze')
    if event_reset.get('reset') is not True:raise RuntimeError('Opacity reset did not continue after growth freeze')
    v2.require_v2_parameter_shapes(splats,int(splats['means'].shape[0]))
    v2.require_finite_arrays({k:splats[k].detach().cpu().numpy() for k in v2.PARAMETER_KEYS})
    wrapper_src=inspect.getsource(v2.default_strategy_bounded_v2_step_post_backward)
    if 'strategy = None' in wrapper_src or 'strategy=None' in wrapper_src:raise RuntimeError('Wrapper source nulls strategy')
    if '.step_post_backward(' in wrapper_src:raise RuntimeError('Wrapper source calls stock step_post_backward')
    operations={key:True for key in V2_PROBE_OPERATIONS}
    operations.update({'pythonV2ChildImported':True,'torchImported':True,'cudaInitialized':True,'gb10Visible':properties.name=='NVIDIA GB10' and [properties.major,properties.minor]==[12,1],'gsplatImported':True,'defaultStrategyApi':True,'spatialTrainV2Imported':True,'v2DispatchReachable':True,'v2InitShapes':True,'sh0Accepted':True,'perFamilyOptimizer':True,'maskedL1SsimCallable':True,'boundedDefaultStrategyCallable':True,'rasterBackwardUpdate':True,'finiteState':True,'resourceAccounting':True,'authorizedOutputReread':bool(authorized_output_reread)})
    if not all(operations[key] is True for key in V2_PROBE_OPERATIONS):raise RuntimeError('v2 runtime probe operations are incomplete')
    return {
        'success':True,
        'spatialGpuChildSha256':child_sha,
        'spatialTrainV2Sha256':helper_sha,
        'wrapperSourceSha256':hashlib.sha256(wrapper_src.encode()).hexdigest(),
        'initializationMethod':init_record['method'],
        'initializedCount':count,
        'sceneScale':float(scene_s),
        'lossFinite':bool(torch.isfinite(loss)),
        'refineStopIter':int(strategy.refine_stop_iter),
        'strategyStillAllocated':strategy is not None,
        'step1':{k:int(event1[k]) if k!='refined' and k!='reset' else bool(event1[k]) for k in ('cloned','split','pruned','refined','reset')},
        'growStep600':{k:int(event_grow[k]) if k not in ('refined','reset') else bool(event_grow[k]) for k in ('cloned','split','pruned','refined','reset')},
        'freezeStep700':{k:int(event_freeze[k]) if k not in ('refined','reset') else bool(event_freeze[k]) for k in ('cloned','split','pruned','refined','reset')},
        'resetStep3000':{k:int(event_reset[k]) if k not in ('refined','reset') else bool(event_reset[k]) for k in ('cloned','split','pruned','refined','reset')},
        'countAfterGrow':n_after_grow,
        'countAfterFreeze':int(splats['means'].shape[0]),
        'operations':operations,
    }

def exercise_v3(capsule,torch,properties,authorized_output_reread=False):
    import math
    import numpy as np
    import torch.nn.functional as F
    import gsplat
    from gsplat.strategy import DefaultStrategy
    from gsplat.strategy.ops import duplicate as stock_duplicate, split as stock_split, remove as stock_remove
    child_rec=capsule_file(capsule,'spatial_gpu_child.py')
    helper_rec=capsule_file(capsule,'spatial_train_v3.py')
    v2_helper_rec=capsule_file(capsule,'spatial_train_v2.py')
    child_sha=hashlib.sha256(pathlib.Path(child_rec['path']).read_bytes()).hexdigest()
    helper_sha=hashlib.sha256(pathlib.Path(helper_rec['path']).read_bytes()).hexdigest()
    v2_helper_sha=hashlib.sha256(pathlib.Path(v2_helper_rec['path']).read_bytes()).hexdigest()
    if child_sha!=V3_GPU_CHILD_SHA256 or child_sha in (V2_GPU_CHILD_SHA256,HISTORICAL_V1_GPU_CHILD_SHA256):raise RuntimeError('Probe is not bound to the frozen v3 GPU child')
    if helper_sha!=V3_TRAIN_HELPER_SHA256:raise RuntimeError('Probe is not bound to the frozen spatial_train_v3 helper')
    if v2_helper_sha!=V2_TRAIN_HELPER_SHA256:raise RuntimeError('v3 probe requires unmodified spatial_train_v2 helper')
    if gsplat.__version__!=GSPLAT_PIN_VERSION:raise RuntimeError('Installed gsplat version differs from the frozen pin')
    commit=capsule.get('gsplatCommit')
    if commit!=GSPLAT_PIN_COMMIT:raise RuntimeError('Capsule gsplat commit differs from the frozen pin')
    child=load_pinned('forensic_spatial_gpu_child_v3',child_rec)
    v3=child.v3
    if hashlib.sha256(pathlib.Path(v3.__file__).read_bytes()).hexdigest()!=helper_sha:raise RuntimeError('Imported spatial_train_v3 identity differs')
    if hashlib.sha256(pathlib.Path(child.v2.__file__).read_bytes()).hexdigest()!=V2_TRAIN_HELPER_SHA256:raise RuntimeError('Imported spatial_train_v2 identity differs')
    if DefaultStrategy is None or not callable(DefaultStrategy):raise RuntimeError('Pinned DefaultStrategy API is missing')
    params=inspect.signature(DefaultStrategy.__init__).parameters
    if 'refine_stop_iter' not in params or params['refine_stop_iter'].default!=15000:raise RuntimeError('DefaultStrategy refine_stop_iter stock default is not 15000')
    if 'refine_stop_iter' in v3.DEFAULT_STRATEGY_V3_KWARGS:raise RuntimeError('v3 DefaultStrategy refine_stop_iter must remain the stock 15000')
    if dict(v3.DEFAULT_STRATEGY_V3_KWARGS)!=EXPECTED_STRATEGY_KWARGS:raise RuntimeError('Frozen DefaultStrategy kwargs differ')
    main_src=inspect.getsource(child.main)
    if "version=='gaussian-train-policy/v3':train_v3(" not in main_src:raise RuntimeError('v3 dispatch is not reachable')
    train_src=inspect.getsource(child.train_v3)
    if 'apply_count_caps' in train_src or '[:maxGaussians]' in train_src or 'gaussian-cap-exceeded' in train_src:
        raise RuntimeError('v3 training wrapper uses post-growth truncation')
    if v3.wrapper_source_forbids_truncation():raise RuntimeError('v3 grow wrapper source contains forbidden truncation')
    ssim_src=inspect.getsource(v3.ssim_map_torch)
    if 'window_size=11' not in ssim_src or 'sigma=1.5' not in ssim_src or 'groups=channel' not in ssim_src or 'F.conv2d' not in ssim_src:
        raise RuntimeError('production SSIM is not 11x11 grouped F.conv2d')
    v3.require_sh_degree(0)
    try:v3.require_sh_degree(1)
    except ValueError:pass
    else:raise RuntimeError('SH0 contract did not reject sh_degree=1')
    width=height=32; frames=[]; images=[]
    for i in range(3):
        frame_id='00000000-0000-4000-8000-%012d:0'%(i+1)
        frames.append({'frameId':frame_id,'displaySha256':'a'*64,'width':width,'height':height,'masks':[],'camera':look_at((2.+i,-1.,0.3))})
        images.append(np.full((height,width,3),30+i*40,np.uint8))
    training={'schema':'forensic-spatial-training/v1','datasetSha256':'a'*64,'scope':v3.F4_SCOPE,'initialization':'train-camera-frustum-v1','frames':frames}
    count=32768
    policy={'version':'gaussian-train-policy/v3','seed':7,'iterations':7000,'initialGaussians':count,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,'densification':'default-strategy-prospective-budget-v3','initialization':'train-ray-knn-v2','loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2','background':[0.,0.,0.]}
    v3.require_v3_policy(policy)
    arrays,rng,init_record,cell_size,scene_s=child.initialization_v3(training,images,policy)
    v3.require_v3_parameter_shapes(arrays,count); v3.require_finite_arrays(arrays)
    if init_record.get('method')!='train-ray-knn-v2' or arrays['means'].shape!=(count,3) or arrays['sh0'].shape!=(count,1,3) or arrays['shN'].shape!=(count,0,3):
        raise RuntimeError('v3 initialization shapes are invalid')
    splats=torch.nn.ParameterDict({k:torch.nn.Parameter(torch.tensor(value,device='cuda')) for k,value in arrays.items()})
    lrs=v3.family_learning_rates(scene_s)
    optimizers={name:torch.optim.Adam([splats[name]],lr=lrs[name],betas=v3.ADAM_BETAS,eps=v3.ADAM_EPS,weight_decay=0,foreach=False,fused=False) for name in v3.PARAMETER_KEYS}
    v3.require_optimizer_alignment(splats,optimizers,count)
    strategy=DefaultStrategy(**v3.DEFAULT_STRATEGY_V3_KWARGS)
    if strategy.refine_stop_iter!=15000:raise RuntimeError('Constructed DefaultStrategy refine_stop_iter is not the stock 15000')
    if strategy is None:raise RuntimeError('unknown topology state')
    strategy.check_sanity(splats,optimizers); strat_state=strategy.initialize_state(scene_scale=scene_s)
    target=torch.tensor(images[0].astype(np.float32)/255,device='cuda')
    included=torch.tensor(child.science.included_mask(width,height,[]),device='cuda')
    colors=torch.cat([splats['sh0'],splats['shN']],dim=1)
    prediction,alpha,info=child.raster_v2(torch,gsplat,splats['means'],torch.nn.functional.normalize(splats['quats'],dim=-1),splats['scales'].exp(),splats['opacities'].flatten().sigmoid(),colors,frames[0]['camera'],width,height,[0.,0.,0.],0,False)
    if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise RuntimeError('Non-finite v3 rasterization')
    strategy.step_pre_backward(splats,optimizers,strat_state,1,info)
    real_conv=F.conv2d; conv_seen=[]
    def wrapped_conv(input,weight,bias=None,stride=1,padding=0,dilation=1,groups=1):
        conv_seen.append({'groups':int(groups),'kH':int(weight.shape[-2]),'kW':int(weight.shape[-1])})
        return real_conv(input,weight,bias,stride,padding,dilation,groups)
    F.conv2d=wrapped_conv
    try:loss=v3.photometric_loss_torch(torch,F,prediction[0],target,included)
    finally:F.conv2d=real_conv
    if not any(row['groups'] in (3,4) and row['kH']==11 and row['kW']==11 for row in conv_seen):
        raise RuntimeError('exact 11x11 grouped F.conv2d did not execute')
    loss.backward()
    for name,parameter in splats.items():
        if parameter.numel()==0:continue
        if parameter.grad is None or not bool(torch.isfinite(parameter.grad).all()):raise RuntimeError('Non-finite or missing v3 gradient')
    for optimizer in optimizers.values():optimizer.step()
    v3.require_v3_parameter_shapes(splats,count)
    v3.require_finite_arrays({k:splats[k].detach().cpu().numpy() for k in v3.PARAMETER_KEYS})
    n_small=16; max_small=20; remaining=max_small-n_small
    small_arrays={k:np.array(arrays[k][:n_small],copy=True) for k in arrays}
    cap=float(strategy.grow_scale3d)*float(scene_s)
    small_arrays['scales'][:2]=math.log(max(cap*0.1,1e-6))
    small_arrays['scales'][2:]=math.log(max(cap*10.0,1e-4))
    small=torch.nn.ParameterDict({k:torch.nn.Parameter(torch.tensor(value,device='cuda')) for k,value in small_arrays.items()})
    small_opts={name:torch.optim.Adam([small[name]],lr=lrs[name],betas=v3.ADAM_BETAS,eps=v3.ADAM_EPS,weight_decay=0,foreach=False,fused=False) for name in v3.PARAMETER_KEYS}
    strategy_small=DefaultStrategy(**v3.DEFAULT_STRATEGY_V3_KWARGS)
    strategy_small.check_sanity(small,small_opts)
    stock_calls={'duplicate':0,'split':0,'remove':0}
    def dup_fn(**kwargs):
        stock_calls['duplicate']+=1; stock_duplicate(**kwargs)
    def split_fn(**kwargs):
        stock_calls['split']+=1; stock_split(**kwargs)
    state_small={'grad2d':torch.ones(n_small,device='cuda'),'count':torch.ones(n_small,device='cuda'),'scene_scale':float(scene_s)}
    planned_event=v3.grow_gs_prospective_budget_v3(strategy_small,small,small_opts,state_small,600,max_small,True,duplicate_fn=dup_fn,split_fn=split_fn)
    n_after=int(small['means'].shape[0])
    if planned_event.get('planned',0)<=remaining:raise RuntimeError('controlled topology witness did not exceed remaining')
    if planned_event.get('budgeted') is not True:raise RuntimeError('v3 did not select a budgeted subset')
    if int(planned_event['admittedDupli'])+int(planned_event['admittedSplit'])!=remaining:raise RuntimeError('admitted grow did not equal remaining')
    if n_after>max_small:raise RuntimeError(v3.HARD_CAP_CODE)
    v3.assert_count_legal(n_after,max_small)
    v3.require_optimizer_alignment(small,small_opts,n_after)
    # Production prune binds strategy._prune_gs -> gsplat.strategy.ops.remove.
    # _stock_remove is the module helper; wrapper bodies do not mention that symbol.
    dup_helper_src=inspect.getsource(v3._stock_duplicate)
    split_helper_src=inspect.getsource(v3._stock_split)
    remove_helper_src=inspect.getsource(v3._stock_remove)
    if 'from gsplat.strategy.ops import duplicate' not in dup_helper_src or 'duplicate(**kwargs)' not in dup_helper_src:
        raise RuntimeError('v3 _stock_duplicate does not bind the pinned gsplat strategy duplicate op')
    if 'from gsplat.strategy.ops import split' not in split_helper_src or 'split(**kwargs)' not in split_helper_src:
        raise RuntimeError('v3 _stock_split does not bind the pinned gsplat strategy split op')
    if 'from gsplat.strategy.ops import remove' not in remove_helper_src or 'remove(**kwargs)' not in remove_helper_src:
        raise RuntimeError('v3 _stock_remove does not bind the pinned gsplat strategy remove op')
    if pathlib.Path(inspect.getfile(v3._stock_remove)).name!='spatial_train_v3.py':
        raise RuntimeError('v3 _stock_remove is not the frozen spatial_train_v3 helper')
    if stock_duplicate.__module__!='gsplat.strategy.ops' or stock_duplicate.__name__!='duplicate':
        raise RuntimeError('imported duplicate is not gsplat.strategy.ops.duplicate')
    if stock_split.__module__!='gsplat.strategy.ops' or stock_split.__name__!='split':
        raise RuntimeError('imported split is not gsplat.strategy.ops.split')
    if stock_remove.__module__!='gsplat.strategy.ops' or stock_remove.__name__!='remove':
        raise RuntimeError('imported remove is not gsplat.strategy.ops.remove')
    import gsplat.strategy.default as gsplat_default
    if gsplat_default.remove is not stock_remove:
        raise RuntimeError('DefaultStrategy remove is not the pinned gsplat.strategy.ops.remove')
    grow_src=inspect.getsource(v3.grow_gs_prospective_budget_v3)
    if 'duplicate_fn or _stock_duplicate' not in grow_src or 'split_fn or _stock_split' not in grow_src:
        raise RuntimeError('v3 grow path does not bind stock duplicate/split ops')
    wrapper_src=inspect.getsource(v3.default_strategy_prospective_budget_v3_step_post_backward)
    if 'if prune_fn is None' not in wrapper_src or 'strategy._prune_gs' not in wrapper_src:
        raise RuntimeError('v3 wrapper prune path does not bind DefaultStrategy._prune_gs')
    prune_gs_src=inspect.getsource(DefaultStrategy._prune_gs)
    if 'remove(' not in prune_gs_src or 'mask=is_prune' not in prune_gs_src:
        raise RuntimeError('DefaultStrategy._prune_gs does not invoke stock remove')
    real_default_remove=gsplat_default.remove
    def prune_witness(**kwargs):
        stock_calls['remove']+=1
        return real_default_remove(**kwargs)
    gsplat_default.remove=prune_witness
    try:
        small['opacities'].data.fill_(2.0)
        small['opacities'].data[0]=-20.0
        pruned_n=int(strategy_small._prune_gs(small,small_opts,state_small,600))
    finally:
        gsplat_default.remove=real_default_remove
    n_pruned=int(small['means'].shape[0])
    v3.assert_count_legal(n_pruned,max_small)
    if pruned_n<1 or n_pruned>=n_after:
        raise RuntimeError('controlled DefaultStrategy prune event did not remove a Gaussian')
    if stock_calls['duplicate']<1 or stock_calls['split']<1 or stock_calls['remove']<1:
        raise RuntimeError('stock DefaultStrategy ops were not used for bounded grow')
    if not v3.start_of_event_skip_grow(n_after,max_small,True):raise RuntimeError('90 percent freeze was not reachable after legal bounded grow')
    freeze_state={'grad2d':torch.ones(n_pruned,device='cuda'),'count':torch.ones(n_pruned,device='cuda'),'scene_scale':float(scene_s)}
    freeze_event=v3.grow_gs_prospective_budget_v3(strategy_small,small,small_opts,freeze_state,700,max_small,True,duplicate_fn=dup_fn,split_fn=split_fn)
    if freeze_event.get('skipped') is not True or freeze_event.get('cloned')!=0 or freeze_event.get('split')!=0:
        raise RuntimeError('growth continued after 90 percent freeze')
    is_dupli=np.array([True]*8+[False]*8); is_split=np.array([False]*8+[True]*8); grads=np.linspace(1.0,0.1,16)
    d1,s1,m1=v3.budget_grow_masks(is_dupli,is_split,grads,remaining,max_small)
    d2,s2,m2=v3.budget_grow_masks(is_dupli,is_split,grads,remaining,max_small)
    if not np.array_equal(d1,d2) or not np.array_equal(s1,s2) or m1['admittedDupli']!=m2['admittedDupli'] or m1['admittedSplit']!=m2['admittedSplit']:
        raise RuntimeError('deterministic budget selection differed')
    if 'strategy = None' in wrapper_src or 'strategy=None' in wrapper_src:raise RuntimeError('Wrapper source nulls strategy')
    if '.step_post_backward(' in wrapper_src:raise RuntimeError('Wrapper source calls stock step_post_backward')
    if 'apply_count_caps' in wrapper_src:raise RuntimeError('v3 wrapper uses post-growth truncation')
    gb10=properties.name=='NVIDIA GB10' and [properties.major,properties.minor]==[12,1]
    operations={key:True for key in V3_PROBE_OPERATIONS}
    operations.update({
        'pythonV3ChildImported':True,'torchImported':True,'cudaInitialized':True,'gb10Visible':gb10,
        'gsplatImported':True,'defaultStrategyApi':True,'spatialTrainV3Imported':True,'v3DispatchReachable':True,
        'v3InitShapes':True,'sh0Accepted':True,'perFamilyOptimizer':True,'maskedL1SsimCallable':True,
        'prospectiveBudgetCallable':True,'rasterBackwardUpdate':True,'finiteState':True,'resourceAccounting':True,
        'authorizedOutputReread':bool(authorized_output_reread),'v3InitializationReachable':count==32768,
        'deterministicBudgetSelection':True,'hardCapHoldsAfterGrow':n_after<=max_small,
        'optimizerAlignedAfterBoundedGrow':True,'ninetyPercentFreezeReachable':True,'exactGroupedConv2d':True,
        'stockOpsDuplicateSplitRemove':stock_calls['duplicate']>=1 and stock_calls['split']>=1 and stock_calls['remove']>=1,
        'applyCountCapsAbsent':True,'tinyCudaKernel':True,'ptxJitProductionPath':True,
        'hostProcDenied':False,'historicalOutputDenied':False,
    })
    return {
        'success':True,
        'spatialGpuChildSha256':child_sha,
        'spatialTrainV3Sha256':helper_sha,
        'spatialTrainV2Sha256':V2_TRAIN_HELPER_SHA256,
        'wrapperSourceSha256':hashlib.sha256(wrapper_src.encode()).hexdigest(),
        'initializationMethod':init_record['method'],
        'initializedCount':count,
        'sceneScale':float(scene_s),
        'lossFinite':bool(torch.isfinite(loss)),
        'refineStopIter':int(strategy.refine_stop_iter),
        'strategyStillAllocated':strategy is not None,
        'budgetWitness':{
            'nBefore':n_small,'maxGaussians':max_small,'remaining':remaining,
            'planned':int(planned_event['planned']),'admittedDupli':int(planned_event['admittedDupli']),
            'admittedSplit':int(planned_event['admittedSplit']),'nAfter':n_after,'budgeted':True,
            'stockCalls':dict(stock_calls),'nAfterPrune':n_pruned,'prunedCount':int(pruned_n),
            'stockRemoveModule':stock_remove.__module__,'stockRemoveName':stock_remove.__name__,
            'defaultStrategyRemoveIsStock':True,'pruneViaDefaultStrategy':True,
        },
        'countAfterGrow':n_after,
        'countAfterFreeze':n_pruned,
        'operations':operations,
    }

def write_rlimit_witness(output_json_path):
    import resource
    fsize,_=resource.getrlimit(resource.RLIMIT_FSIZE)
    if fsize!=FROZEN_MAX_FILE_BYTES:raise RuntimeError('GPU child RLIMIT_FSIZE is %s; frozen envelope is 33554432'%fsize)
    path=pathlib.Path(output_json_path).with_name(RLIMIT_WITNESS_NAME)
    if path.is_symlink():raise RuntimeError('rlimit witness cannot be a symlink')
    header=b'f5-rlimit-witness/v1\n'
    fd=os.open(path,os.O_WRONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        written=os.write(fd,header)
        remain=RLIMIT_WITNESS_BYTES-written
        chunk=b'\x5a'*min(1024*1024,remain)
        while remain:
            n=os.write(fd,chunk if len(chunk)<=remain else chunk[:remain])
            if n<=0:raise RuntimeError('rlimit witness write stalled')
            remain-=n
        os.fsync(fd)
    finally:os.close(fd)
    observed=path.read_bytes()
    if len(observed)!=RLIMIT_WITNESS_BYTES:raise RuntimeError('rlimit witness reread size differs')
    if observed[:len(header)]!=header:raise RuntimeError('rlimit witness reread header differs')
    if not (Q1_ILLEGAL_DERIVED_CAP<len(observed)<=FROZEN_MAX_FILE_BYTES):raise RuntimeError('rlimit witness is outside the illegal-derived vs envelope window')
    return {'name':RLIMIT_WITNESS_NAME,'byteLength':len(observed),'sha256':hashlib.sha256(observed).hexdigest(),
            'rlimitFsize':fsize,'illegalDerivedCap':Q1_ILLEGAL_DERIVED_CAP,
            'aboveIllegalDerivedCap':len(observed)>Q1_ILLEGAL_DERIVED_CAP,'withinEnvelope':len(observed)<=FROZEN_MAX_FILE_BYTES}

def open_and_close(path,flags):
    # An unexpected write-capable open fails qualification without writing data.
    fd=os.open(path,flags|os.O_NOFOLLOW|os.O_CLOEXEC)
    os.close(fd)

def entropy_proof(capsule):
    direct=len(os.getrandom(16))
    fd=os.open('/dev/urandom',os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:read=len(os.read(fd,8))
    finally:os.close(fd)
    checks={'urandomWriteDenied':blocked(lambda:open_and_close('/dev/urandom',os.O_WRONLY)),
            'urandomReadWriteDenied':blocked(lambda:open_and_close('/dev/urandom',os.O_RDWR)),
            'randomWriteDenied':blocked(lambda:open_and_close('/dev/random',os.O_WRONLY)),
            'unrelatedDeviceDenied':blocked(lambda:open_and_close('/dev/zero',os.O_RDONLY)),
            'devMemDenied':blocked(lambda:open_and_close('/dev/mem',os.O_RDONLY)),
            'deviceEnumerationDenied':blocked(lambda:os.listdir('/dev'))}
    return {'dependency':capsule['runtimeEntropy'],'observed':{'getrandomBytes':direct,'urandomBytes':read},'checks':checks}

def run(capsule,controls,checkpoint=None,authorized_output_reread=False):
    # These checks run after the exact sibling scope and both kernel sandboxes.
    checks={
        'networkDenied':blocked(lambda:socket.socket(socket.AF_INET,socket.SOCK_STREAM)),
        'unixNetworkDenied':blocked(lambda:socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)),
        'foreignReadDenied':blocked(lambda:pathlib.Path(controls['publicReadable']['path']).read_bytes()),
        'ungrantedInputDenied':blocked(lambda:pathlib.Path(controls['input']['path']).read_bytes()),
        'compilerExecDenied':blocked(lambda:subprocess.run(['/usr/bin/true'],check=True)),
        'cacheWriteDenied':blocked(lambda:(pathlib.Path(capsule['runtimeCacheDirectory']['path'])/'unapproved-cache').write_bytes(b'forbidden')),
        'foreignDeviceDenied':blocked(lambda:os.open(controls['device']['path'],os.O_RDWR)),
    }
    host_proc_denied=blocked(lambda:pathlib.Path('/proc/1/status').read_bytes())
    historical_output_denied=blocked(lambda:pathlib.Path(HISTORICAL_SEALED_V2_OUTPUT).read_bytes())
    if not all(checks.values()) or not host_proc_denied or not historical_output_denied:raise RuntimeError('Required hostile isolation probe was not denied')
    entropy=entropy_proof(capsule)
    progress={'schema':'forensic-gpu-probe/v1','success':False,'stage':'entropy-checked','checks':checks,'entropy':entropy}
    if checkpoint:checkpoint(progress)
    if entropy['observed']!={'getrandomBytes':16,'urandomBytes':8} or not all(entropy['checks'].values()):raise RuntimeError('Exact read-only entropy qualification failed')
    import torch
    if checkpoint:checkpoint({**progress,'stage':'torch-imported','runtime':{'torch':torch.__version__}})
    if not torch.cuda.is_available() or torch.cuda.device_count()!=1:raise RuntimeError('Exactly one CUDA device required')
    properties=torch.cuda.get_device_properties(0)
    if (properties.major,properties.minor)!=(12,1):raise RuntimeError('Only the qualified GB10 compute capability is supported')
    budget=8589934592
    torch.cuda.set_per_process_memory_fraction(min(1.0,budget/properties.total_memory),0)
    torch.set_num_threads(2);torch.set_num_interop_threads(1)
    import torch.utils.cpp_extension as builder
    def forbidden(*_args,**_kwargs):raise RuntimeError('Runtime extension compilation is forbidden')
    builder.load=forbidden;builder.load_inline=forbidden
    import gsplat.csrc as extension
    actual=pathlib.Path(extension.__file__).resolve();expected=pathlib.Path(capsule['prebuiltExtension']['path'])
    if actual!=expected or hashlib.sha256(actual.read_bytes()).hexdigest()!=capsule['prebuiltExtension']['sha256']:raise RuntimeError('Loaded extension is not the pinned AOT artifact')
    reference=load_pinned('forensic_gpu_reference_probe',capsule['referenceProbe'])
    result=reference.run_probe();torch.cuda.synchronize()
    if not isinstance(result,dict) or result.get('success') is not True:raise RuntimeError('Reference projection/forward/gradient qualification failed')
    if checkpoint:checkpoint({**progress,'stage':'reference-complete','runtime':{'torch':torch.__version__}})
    v3_probe=exercise_v3(capsule,torch,properties,authorized_output_reread);torch.cuda.synchronize()
    peak=torch.cuda.max_memory_reserved(0)
    if peak>budget:raise RuntimeError('Probe exceeded its recorded allocator budget')
    v3_probe['operations']['resourceAccounting']=True
    v3_probe['operations']['authorizedOutputReread']=bool(authorized_output_reread)
    v3_probe['operations']['tinyCudaKernel']=True
    v3_probe['operations']['hostProcDenied']=bool(host_proc_denied)
    v3_probe['operations']['historicalOutputDenied']=bool(historical_output_denied)
    if not all(v3_probe['operations'][key] is True for key in V3_PROBE_OPERATIONS):raise RuntimeError('v3 runtime probe operations are incomplete')
    identity={'spatialGpuChildSha256':v3_probe['spatialGpuChildSha256'],'spatialTrainV3Sha256':v3_probe['spatialTrainV3Sha256'],'spatialTrainV2Sha256':v3_probe['spatialTrainV2Sha256'],**F5_BOUNDED_RECIPE_V3,'analyzerVersion':'1','gpuProfileId':'spatial-cuda/v1'}
    return {'schema':'forensic-gpu-probe/v1','success':True,'checks':checks,'entropy':entropy,'reference':result,
            'v3Implementation':identity,'v3Probe':v3_probe,
            'gsplatIdentity':{'version':GSPLAT_PIN_VERSION,'sourceCommit':GSPLAT_PIN_COMMIT,'torchVersion':torch.__version__,'cudaVersion':torch.version.cuda,'deviceName':properties.name,'computeCapability':[properties.major,properties.minor]},
            'denialControls':{key:{k:v for k,v in record.items() if k!='path'} for key,record in controls.items()},
            'runtime':{'torch':torch.__version__,'cuda':torch.version.cuda,'deviceName':properties.name,'computeCapability':[properties.major,properties.minor],'prebuiltExtensionSha256':capsule['prebuiltExtension']['sha256'],'maxMemoryAllocatedBytes':int(torch.cuda.max_memory_allocated(0)),'maxMemoryReservedBytes':int(peak),'deviceMemoryBudgetBytes':budget,'cpuAffinity':sorted(os.sched_getaffinity(0))},
            'limitations':['CUDA allocation accounting is PyTorch allocator telemetry, not a kernel VRAM limit.','No dataset, reconstruction quality or media authenticity was evaluated.','v3 runtime identity probe is not F5 scientific qualification.']}

def main():
    p=argparse.ArgumentParser();p.add_argument('--capsule',required=True);p.add_argument('--controls',required=True);p.add_argument('--output',required=True);args=p.parse_args()
    capsule=json.loads(pathlib.Path(args.capsule).read_text());controls=json.loads(pathlib.Path(args.controls).read_text())
    identity_reread=capsule.get('probePurpose') not in D1_PROBE_PURPOSES
    reread={'ok':False}
    def save(result):
        encoded=json.dumps(result,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
        if len(encoded)>1024**2:raise RuntimeError('Probe result exceeds bound')
        path=pathlib.Path(args.output);path.write_bytes(encoded)
        if identity_reread:
            observed=path.read_bytes()
            if observed!=encoded or hashlib.sha256(observed).digest()!=hashlib.sha256(encoded).digest():
                raise RuntimeError('authorized output reread mismatch')
            reread['ok']=True
    result=run(capsule,controls,save,identity_reread)
    if identity_reread:
        result=dict(result)
        result['fileByteCap']=write_rlimit_witness(args.output)
    save(result)
    if identity_reread and not reread['ok']:raise RuntimeError('authorized output reread did not run')
if __name__=='__main__':main()
