"""Bounded pinned gsplat reference training/render, never a general executable.

Only the existing forensic GPU worker may launch this child after qualification.
F4 cameras are fixed. No all-view sparse points or held-out pixels are loaded.
"""
import hashlib
import importlib.util
import json
import math
import pathlib
import sys
import time

HERE=pathlib.Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'));loaded=importlib.util.module_from_spec(spec);sys.modules[name]=loaded;spec.loader.exec_module(loaded);return loaded

io=module('spatial_io');science=module('spatial_math');dataset_tools=module('spatial_dataset');v2=module('spatial_train_v2');v3=module('spatial_train_v3')
import numpy as np
from PIL import Image

REFERENCE_COMMIT='512d366b67073d77ca099ede742683c165dfc23b'
REFERENCE_ARCHIVE='fdb8a86753104479e41fbcc8eba8085fbf079eb8ba720a017fb0e16b5b987dea'
GROUPS=('positions','logScales','rotations','opacityLogits','colorLogits')
LIMITATIONS=list(dataset_tools.LIMITATIONS)+[
    'Fixed-count, SH0, masked display-RGB L1 reference fit; no cloning, splitting, pruning, camera optimization, exposure compensation or view-dependent color.',
    'Random train-camera-frustum initialization can converge to floating or incorrect geometry; appearance metrics are not geometry validation.',
    'GPU accumulation can be nondeterministic; matching seeds do not promise byte-identical scenes.',
    'Allocator budget and measured peaks do not establish a kernel-enforced GPU memory cap. The shared guardian and fixed workload bounds remain authoritative.',
]
default_strategy_bounded_v2_step_post_backward=v2.default_strategy_bounded_v2_step_post_backward
LIMITATIONS_V2=list(dataset_tools.LIMITATIONS)+[
    'Bounded DefaultStrategy densification; growth freezes at first of C2 or step 4000; prune and opacity reset continue.',
    'SH0 only; view-dependent color is not represented.',
    'Random train-ray-knn initialization can converge to floating or incorrect geometry; appearance metrics are not geometry validation.',
    'GPU accumulation can be nondeterministic; matching seeds do not promise byte-identical scenes.',
    'Allocator budget and measured peaks do not establish a kernel-enforced GPU memory cap. The shared guardian and fixed workload bounds remain authoritative.',
]
LIMITATIONS_V3=list(dataset_tools.LIMITATIONS)+[
    'Bounded DefaultStrategy densification with prospective budget; growth freezes at first of 90% occupancy or step 4000; prune and opacity reset continue.',
    'SH0 only; view-dependent color is not represented.',
    'Random train-ray-knn initialization can converge to floating or incorrect geometry; appearance metrics are not geometry validation.',
    'GPU accumulation can be nondeterministic; matching seeds do not promise byte-identical scenes.',
    'Allocator budget and measured peaks do not establish a kernel-enforced GPU memory cap. The shared guardian and fixed workload bounds remain authoritative.',
]
default_strategy_prospective_budget_v3_step_post_backward=v3.default_strategy_prospective_budget_v3_step_post_backward


def reference(torch,gsplat):
    import gsplat.csrc as extension
    return {'name':'gsplat','version':gsplat.__version__,'sourceCommit':REFERENCE_COMMIT,'sourceArchiveSha256':REFERENCE_ARCHIVE,'implementationSha256':hashlib.sha256(pathlib.Path(extension.__file__).read_bytes()).hexdigest(),'torchVersion':torch.__version__,'torchCudaVersion':torch.version.cuda,'gpuName':torch.cuda.get_device_name(0),'gpuCapability':list(torch.cuda.get_device_capability(0)),'pythonVersion':sys.version.split()[0]}


def setup(request):
    import torch
    budget=request['gpuBudgetBytes']
    if type(budget) is not int or budget!=8*1024**3:raise ValueError('Unknown frozen GPU workload budget')
    torch.set_num_threads(2);torch.set_num_interop_threads(1)
    total=torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1.,budget/total),0)
    # Prebuilt-only even if a packaging mistake removes the extension. The
    # sandbox also has no compiler/source-cache write grant and no network.
    import torch.utils.cpp_extension as cpp
    def no_jit(*args,**kwargs):raise RuntimeError('Runtime extension compilation is forbidden')
    cpp.load=no_jit;cpp.load_inline=no_jit
    import gsplat
    import gsplat.csrc
    torch.cuda.reset_peak_memory_stats()
    return torch,gsplat,reference(torch,gsplat)


def initialization(training,images,policy):
    frames=training['frames'];rng=np.random.default_rng(policy['seed']);count=policy['initialGaussians']
    if len(frames)<3 or not 16<=count<=16384 or policy['densification']!='disabled-v1' or policy['shDegree']!=0:
        raise ValueError('Unsupported bounded static reference recipe')
    centers=np.array([f['camera']['center'] for f in frames],np.float64);directions=np.array([np.asarray(f['camera']['worldToCameraR'])[2] for f in frames],np.float64)
    projectors=np.eye(3)[None]-directions[:,:,None]*directions[:,None,:]
    lhs=projectors.sum(0);rhs=np.einsum('nij,nj->i',projectors,centers)
    baseline=float(np.max(np.linalg.norm(centers[:,None]-centers[None,:],axis=2)))
    if not math.isfinite(baseline) or baseline<=1e-8:raise ValueError('Training cameras have no usable relative baseline')
    focus=np.linalg.lstsq(lhs,rhs,rcond=1e-8)[0]
    optical=np.einsum('ij,ij->i',focus-centers,directions)
    # This uses TRAIN camera rays only. Neither full-view sparse points nor
    # held-out camera bounds, images, colors or quality statistics are accessed.
    depths=np.where((optical>baseline*.1)&(optical<baseline*100),optical,baseline*2)
    assignments=rng.integers(0,len(frames),count);positions=np.empty((count,3),np.float32);colors=np.empty_like(positions);scales=np.empty_like(positions);bounds=[];excluded=[]
    for index,frame in enumerate(frames):
        science.camera_matrices(frame['camera']);image=images[index];h,w=image.shape[:2];mask=science.included_mask(w,h,frame['masks']);yy,xx=np.nonzero(mask)
        if not len(xx):raise ValueError('UNKNOWN: training view has no unmasked pixels')
        excluded.append({'frameId':frame['frameId'],'excludedPixels':int((~mask).sum())})
        chosen=np.flatnonzero(assignments==index);sample=rng.integers(0,len(xx),len(chosen));pixels=np.column_stack([xx[sample]+.5,yy[sample]+.5]);near,far=float(depths[index]*.5),float(depths[index]*1.5)
        depth=rng.uniform(near,far,len(chosen));positions[chosen]=science.unproject(frame['camera'],pixels,depth).astype(np.float32);colors[chosen]=image[yy[sample],xx[sample]].astype(np.float32)/255
        # Initial footprint about the area covered by one sample, in this camera.
        focal=math.sqrt(frame['camera']['params'][0]*frame['camera']['params'][1]);size=depth/focal*math.sqrt(w*h/count)*.8;scales[chosen]=size[:,None]
        bounds.append({'frameId':frame['frameId'],'nearCameraZ':near,'farCameraZ':far})
    quats=np.zeros((count,4),np.float32);quats[:,0]=1
    clip=lambda x:np.clip(x,1e-4,1-1e-4)
    arrays={'positions':positions,'logScales':np.log(scales).astype(np.float32),'rotations':quats,'opacityLogits':np.full(count,math.log(.1/.9),np.float32),'colorLogits':np.log(clip(colors)/(1-clip(colors))).astype(np.float32)}
    record={'method':'train-camera-frustum-v1','seed':policy['seed'],'frameOrder':[f['frameId'] for f in frames],'depthPolicy':'TRAIN optical-axis least-squares focus; positive depth in [.1,100] times train baseline accepted, otherwise2xbaseline; sampled uniformly .5..1.5xdepth','depthBoundsByFrame':bounds,'maskedPixelsExcluded':excluded}
    # Fixed train-derived cell scale; never adapt it after seeing residuals.
    return arrays,rng,record,baseline/20


def tensor_camera(torch,camera):
    k,v=science.camera_matrices(camera)
    return torch.tensor(v[None],dtype=torch.float32,device='cuda'),torch.tensor(k[None],dtype=torch.float32,device='cuda')


def raster(torch,gsplat,arrays,camera,width,height,background=(0,0,0),depth=False):
    view,k=tensor_camera(torch,camera)
    return gsplat.rasterization(arrays['positions'],arrays['rotations'],arrays['scales'],arrays['opacities'],arrays['colors'],view,k,width,height,near_plane=.0001,far_plane=1e8,eps2d=.3,packed=False,sh_degree=None,tile_size=16,backgrounds=torch.tensor([background],dtype=torch.float32,device='cuda'),render_mode='RGB+ED' if depth else 'RGB',rasterize_mode='classic',global_z_order=True)


def normalized(torch,parameters):
    return {'positions':parameters['positions'],'scales':parameters['logScales'].exp(),'rotations':torch.nn.functional.normalize(parameters['rotations'],dim=-1),'opacities':parameters['opacityLogits'].sigmoid(),'colors':parameters['colorLogits'].sigmoid()}


def snapshot(torch,parameters,optimizer,rng,step,training_sha,dataset_sha,policy,cell_size,destination,parent_checkpoint):
    state_arrays={k:v.detach().cpu().numpy().astype(np.float32) for k,v in normalized(torch,parameters).items()}
    if any(not np.isfinite(v).all() for v in state_arrays.values()):raise ValueError('Non-finite Gaussian state; no artifact adoption')
    count=len(state_arrays['positions']);tensors=destination/f'gaussians-{step:06d}.npz';np.savez_compressed(tensors,**state_arrays)
    # Diagnostic decimation is explicit; the authoritative normalized tensors
    # retain every Gaussian. No novel RGB evidence is synthesized by this preview.
    stride=max(1,math.ceil(count/4096));indices=np.arange(0,count,stride);preview=destination/f'preview-{step:06d}.json'
    io.write_json(preview,{'schema':'forensic-gaussian-preview/v1','label':'diagnostic Gaussian centers and ellipsoids; not a source image or reference rasterization','totalCount':count,'stride':stride,'indices':indices,'positions':state_arrays['positions'][indices],'scales':state_arrays['scales'][indices],'rotations':state_arrays['rotations'][indices],'opacities':state_arrays['opacities'][indices],'colors':state_arrays['colors'][indices]})
    state={'schema':'forensic-gaussian-state/v1','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'coordinateSystem':dataset_tools.COORDINATES,'count':count,'shDegree':0,'covariance':'R diag(scales^2) R^T','quaternionOrder':'wxyz','colorDomain':'display-rgb-unit-range','tensors':io.blob(tensors,'application/x-npz'),'arrays':[{'key':k,'dtype':'float32','shape':list(v.shape)} for k,v in state_arrays.items()],'preview':io.blob(preview,'application/json'),'localizationCellSize':cell_size,'limitations':LIMITATIONS}
    state_path=destination/f'state-{step:06d}.json';io.write_json(state_path,state);state_sha=io.blob(state_path,'application/json')['sha256']
    saved={}
    for name,parameter in parameters.items():
        saved[name]=parameter.detach().cpu().numpy().astype(np.float32);item=optimizer.state[parameter]
        for key in ('exp_avg','exp_avg_sq'):saved[name+'_'+key]=item[key].detach().cpu().numpy().astype(np.float32)
        saved[name+'_step']=np.asarray(int(item['step']),np.int64)
    optimizer_path=destination/f'optimizer-{step:06d}.npz';np.savez_compressed(optimizer_path,**saved)
    rng_path=destination/f'rng-{step:06d}.npz';np.savez_compressed(rng_path,torchCpu=torch.get_rng_state().cpu().numpy(),torchCuda=torch.cuda.get_rng_state().cpu().numpy(),numpyPcg64=np.frombuffer(io.encoded(rng.bit_generator.state),np.uint8),iteration=np.asarray(step,np.int64))
    checkpoint={'schema':'forensic-gaussian-checkpoint/v1','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'stateSha256':state_sha,'optimizer':'Adam','optimizerState':io.blob(optimizer_path,'application/x-npz'),'rngState':io.blob(rng_path,'application/x-npz'),'parentCheckpointSha256':parent_checkpoint,'policy':policy,'limitations':LIMITATIONS}
    checkpoint_path=destination/f'checkpoint-{step:06d}.json';io.write_json(checkpoint_path,checkpoint)
    return state,io.blob(checkpoint_path,'application/json')


def train(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];policy=params['policy'];training=io.read_json(paths[params['trainingSha256']]);started=time.monotonic()
    if training['schema']!='forensic-spatial-training/v1' or training['datasetSha256']!=params['datasetSha256'] or training['scope']!=dataset_tools.SCOPE:raise ValueError('Frozen training identity mismatch')
    if set(paths)!={params['trainingSha256'],*(f['displaySha256'] for f in training['frames'])}:raise ValueError('Unexpected file grant in training')
    steps=list(range(policy['checkpointEvery'],policy['iterations']+1,policy['checkpointEvery']))
    if not steps or steps[-1]!=policy['iterations']:steps.append(policy['iterations'])
    if not 1<=len(steps)<=4 or not 1<=policy['iterations']<=5000:raise ValueError('Training checkpoint/iteration bound exceeded')
    torch.manual_seed(policy['seed']);torch.cuda.manual_seed_all(policy['seed'])
    images=[io.image_rgb(paths[f['displaySha256']],f['width'],f['height']) for f in training['frames']]
    initial,rng,init_record,cell_size=initialization(training,images,policy);np.savez_compressed(destination/'initial.npz',**initial);init_record['initialStateSha256']=io.blob(destination/'initial.npz','application/x-npz')['sha256']
    parameters={k:torch.nn.Parameter(torch.tensor(v,device='cuda')) for k,v in initial.items()}
    optimizer=torch.optim.Adam([{'params':[parameters[k]],'name':k} for k in GROUPS],lr=policy['learningRate'],betas=(.9,.999),eps=1e-8,weight_decay=0,foreach=False,fused=False)
    image_tensors=[torch.tensor(image.astype(np.float32)/255,device='cuda') for image in images]
    masks=[torch.tensor(science.included_mask(f['width'],f['height'],f['masks']),device='cuda') for f in training['frames']]
    history=[];checkpoint_refs=[];parent=None;state=None
    for step in range(1,policy['iterations']+1):
        index=int(rng.integers(0,len(training['frames'])));frame=training['frames'][index];optimizer.zero_grad(set_to_none=True)
        prediction,alpha,_=raster(torch,gsplat,normalized(torch,parameters),frame['camera'],frame['width'],frame['height'])
        loss=(prediction[0]-image_tensors[index]).abs()[masks[index]].mean()
        if not bool(torch.isfinite(loss)):raise ValueError('Non-finite training loss; no convergence claim')
        loss.backward()
        if any(p.grad is None or not bool(torch.isfinite(p.grad).all()) for p in parameters.values()):raise ValueError('Non-finite or missing reference gradient')
        optimizer.step()
        with torch.no_grad():
            parameters['logScales'].clamp_(-12,8);parameters['opacityLogits'].clamp_(-12,12);parameters['colorLogits'].clamp_(-12,12)
            parameters['rotations'].copy_(torch.nn.functional.normalize(parameters['rotations'],dim=-1))
        history.append({'iteration':step,'frameId':frame['frameId'],'loss':float(loss.detach()),'gaussianCount':len(initial['positions']),'elapsedSeconds':time.monotonic()-started})
        if torch.cuda.max_memory_reserved()>request['gpuBudgetBytes']:raise ValueError('Measured Torch device allocation exceeds requested workload budget')
        if step in steps:
            state,checkpoint=snapshot(torch,parameters,optimizer,rng,step,params['trainingSha256'],params['datasetSha256'],policy,cell_size,destination,parent);checkpoint_refs.append(checkpoint);parent=checkpoint['sha256']
    torch.cuda.synchronize();io.write_json(destination/'state.json',state)
    report={'schema':'forensic-spatial-history/v1','datasetSha256':params['datasetSha256'],'trainingSha256':params['trainingSha256'],'policy':policy,'reference':identity,'initialization':init_record,
        'optimizer':{'name':'Adam','betas':[.9,.999],'eps':1e-8,'weightDecay':0,'learningRate':policy['learningRate'],'schedule':'constant','groups':list(GROUPS),'constraints':{'logScales':[-12,8],'opacityLogits':[-12,12],'colorLogits':[-12,12],'rotations':'unit-normalized wxyz after each update'},'foreach':False,'fused':False},
        'loss':{'name':'masked-rgb-l1/v1','domain':'display-rgb-unit-range','mask':'frozen train exclusion masks','regularization':'none','background':[0,0,0]},'iterations':history,'densityHistory':[{'iteration':0,'count':len(initial['positions']),'cloned':0,'split':0,'pruned':0,'reason':'disabled-v1'}],'checkpoints':checkpoint_refs,'finalStateSha256':io.blob(destination/'state.json','application/json')['sha256'],
        'determinism':{'seed':policy['seed'],'numpyGenerator':'PCG64','cameraOrder':'uniform seeded sampling with replacement over exact frozen training frame order','torchDeterministicAlgorithms':False,'gpuAtomics':'reference CUDA accumulation may vary; no bitwise reproducibility claim'},
        'resources':{'elapsedSeconds':time.monotonic()-started,'torchPeakAllocatedBytes':torch.cuda.max_memory_allocated(),'torchPeakReservedBytes':torch.cuda.max_memory_reserved(),'requestedDeviceBudgetBytes':request['gpuBudgetBytes'],'budgetEnforcement':'Torch caching allocator fraction only; not a device-wide kernel cap','wholeProcessResourceEvidence':'sealed worker/service receipt'},'limitations':LIMITATIONS}
    io.write_json(destination/'training-history.json',report)


def render(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];state=io.read_json(paths[params['stateSha256']]);policy=params['policy']
    if state['schema']!='forensic-gaussian-state/v1' or state['datasetSha256']!=params['datasetSha256'] or state['shDegree']!=0 or state['quaternionOrder']!='wxyz':raise ValueError('Unsupported normalized Gaussian state')
    if set(paths)!={params['stateSha256'],state['tensors']['sha256']}:raise ValueError('Prediction may read only normalized scene state; no source images')
    arrays=io.load_arrays(paths[state['tensors']['sha256']]);count=state['count'];shapes={'positions':(count,3),'scales':(count,3),'rotations':(count,4),'opacities':(count,),'colors':(count,3)}
    if not 16<=count<=16384 or set(arrays)!=set(shapes) or any(a.shape!=shapes[k] or a.dtype!=np.float32 for k,a in arrays.items()):raise ValueError('Normalized Gaussian tensor dimensions/types exceed profile')
    if np.any(arrays['scales']<=0) or np.any((arrays['opacities']<0)|(arrays['opacities']>1)) or np.any((arrays['colors']<0)|(arrays['colors']>1)) or not np.allclose(np.linalg.norm(arrays['rotations'],axis=1),1,atol=1e-4):raise ValueError('Invalid normalized Gaussian scales/rotation/opacity/color')
    tensors={k:torch.tensor(v,device='cuda') for k,v in arrays.items()};views=[]
    with torch.no_grad():
        for index,view in enumerate(params['views']):
            prediction,alpha,_=raster(torch,gsplat,tensors,view['camera'],view['width'],view['height'],policy['background'],True)
            if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise ValueError('Non-finite reference rasterization')
            rgb=np.rint(np.clip(prediction[0,:,:,:3].cpu().numpy(),0,1)*255).astype(np.uint8);png=destination/f'view-{index:03d}.png';Image.fromarray(rgb).save(png)
            layers=destination/f'view-{index:03d}-layers.npz';np.savez_compressed(layers,alpha=alpha[0,:,:,0].cpu().numpy().astype(np.float32),depth=prediction[0,:,:,3].cpu().numpy().astype(np.float32))
            views.append({**view,'rgb':io.blob(png,'image/png'),'layers':io.blob(layers,'application/x-npz')})
    output={'schema':'forensic-spatial-render/v1','datasetSha256':params['datasetSha256'],'stateSha256':params['stateSha256'],'scope':dataset_tools.SCOPE,'label':'reconstructed-synthesized-view','policy':policy,'renderer':{k:identity[k] for k in ('name','version','implementationSha256')},'gaussianCount':count,'localizationCellSize':state['localizationCellSize'],'views':views,'limitations':LIMITATIONS+['Every RGB image here is a synthesized analytical derivative, including renders from observed cameras.','Depth is alpha-weighted expected camera-Z from the tested model; unseen regions and transparency are not established observations.']}
    io.write_json(destination/'render.json',output)


def initialization_v2(training,images,policy):
    v2.require_v2_policy(policy)
    frames=training['frames'];rng=np.random.default_rng(policy['seed']);count=policy['initialGaussians']
    if len(frames)<3 or not 16<=count<=65536 or count>policy['maxGaussians'] or policy['densification']!='default-strategy-bounded-v2' or policy['shDegree']!=0:
        raise ValueError('Unsupported bounded v2 reference recipe')
    centers=np.array([f['camera']['center'] for f in frames],np.float64)
    directions=np.array([science.viewing_direction(f['camera']) for f in frames],np.float64)
    baseline=science.pairwise_baseline(centers)
    if not math.isfinite(baseline) or baseline<=1e-8:raise ValueError('Training cameras have no usable relative baseline')
    focus=science.optical_axis_focus(centers,directions);scene_s=science.scene_scale(centers,focus)
    optical=np.einsum('ij,ij->i',focus-centers,directions)
    depths=np.where((optical>baseline*.1)&(optical<baseline*100),optical,baseline*2)
    assignments=rng.integers(0,len(frames),count);positions=np.empty((count,3),np.float32);colors=np.empty_like(positions);bounds=[];excluded_total=0
    for index,frame in enumerate(frames):
        science.camera_matrices(frame['camera']);image=images[index];h,w=image.shape[:2];mask=science.included_mask(w,h,frame['masks']);yy,xx=np.nonzero(mask)
        if not len(xx):raise ValueError('UNKNOWN: training view has no unmasked pixels')
        excluded_total+=int((~mask).sum())
        chosen=np.flatnonzero(assignments==index);sample=rng.integers(0,len(xx),len(chosen));pixels=np.column_stack([xx[sample]+.5,yy[sample]+.5]);near,far=float(depths[index]*.5),float(depths[index]*1.5)
        depth=rng.uniform(near,far,len(chosen));positions[chosen]=science.unproject(frame['camera'],pixels,depth).astype(np.float32)
        colors[chosen]=np.clip(image[yy[sample],xx[sample]].astype(np.float32)/255,1e-4,1-1e-4)
        bounds.append({'frameId':frame['frameId'],'nearCameraZ':near,'farCameraZ':far})
    dist=v2.knn_mean_dist(positions);log_scales=np.log(dist).astype(np.float32)[:,None].repeat(3,1)
    quats=v2.random_unit_quats(rng,count);sh0=v2.rgb_to_sh(colors).astype(np.float32)[:,None,:];shN=np.zeros((count,0,3),np.float32)
    arrays={'means':positions,'scales':log_scales,'quats':quats,'opacities':np.full(count,math.log(.1/.9),np.float32),'sh0':sh0,'shN':shN}
    v2.require_v2_parameter_shapes(arrays,count);v2.require_finite_arrays(arrays)
    record={'method':'train-ray-knn-v2','seed':policy['seed'],'frameOrder':[f['frameId'] for f in frames],'depthPolicy':v2.DEPTH_POLICY,'depthBoundsByFrame':bounds,'maskedPixelsExcluded':excluded_total,'knnK':4,'sceneScale':float(scene_s),'focus':[float(x) for x in focus],'baseline':float(baseline)}
    return arrays,rng,record,baseline/20,scene_s


def raster_v2(torch,gsplat,means,quats,scales,opacities,colors,camera,width,height,background,sh_degree=0,depth=False):
    v2.require_sh_degree(sh_degree)
    if colors.ndim!=3 or colors.shape[-1]!=3 or colors.shape[-2]!=1:raise ValueError('v2 raster colors must be SH0 (N,1,3)')
    view,k=tensor_camera(torch,camera)
    return gsplat.rasterization(means,quats,scales,opacities,colors,view,k,width,height,near_plane=.01,far_plane=1e10,eps2d=.3,packed=False,sh_degree=0,tile_size=16,backgrounds=torch.tensor([list(background)],dtype=torch.float32,device='cuda'),render_mode='RGB+ED' if depth else 'RGB',rasterize_mode='classic',global_z_order=True)


def snapshot_v2(torch,splats,optimizers,rng,step,training_sha,dataset_sha,policy,cell_size,destination,parent_checkpoint,raster_contract):
    means=splats['means'].detach();scales=splats['scales'].detach().exp();quats=torch.nn.functional.normalize(splats['quats'].detach(),dim=-1)
    opacities=splats['opacities'].detach().flatten().sigmoid();rgb=(splats['sh0'].detach()[:,0,:]*v2.SH_C0+.5).clamp(0,1)
    state_arrays={'positions':means.cpu().numpy().astype(np.float32),'scales':scales.cpu().numpy().astype(np.float32),'rotations':quats.cpu().numpy().astype(np.float32),'opacities':opacities.cpu().numpy().astype(np.float32),'colors':rgb.cpu().numpy().astype(np.float32)}
    if any(not np.isfinite(value).all() for value in state_arrays.values()):raise ValueError('Non-finite Gaussian state; no artifact adoption')
    count=len(state_arrays['positions']);tensors=destination/f'gaussians-{step:06d}.npz';np.savez_compressed(tensors,**state_arrays)
    stride=max(1,math.ceil(count/4096));indices=np.arange(0,count,stride);preview=destination/f'preview-{step:06d}.json'
    io.write_json(preview,{'schema':'forensic-gaussian-preview/v1','label':'diagnostic Gaussian centers and ellipsoids; not a source image or reference rasterization','totalCount':count,'stride':stride,'indices':indices,'positions':state_arrays['positions'][indices],'scales':state_arrays['scales'][indices],'rotations':state_arrays['rotations'][indices],'opacities':state_arrays['opacities'][indices],'colors':state_arrays['colors'][indices]})
    state={'schema':'forensic-gaussian-state/v2','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'coordinateSystem':dataset_tools.COORDINATES,'count':count,'shDegree':0,'covariance':'R diag(scales^2) R^T','quaternionOrder':'wxyz','colorDomain':'display-rgb-unit-range','tensors':io.blob(tensors,'application/x-npz'),'arrays':[{'key':k,'dtype':'float32','shape':list(value.shape)} for k,value in state_arrays.items()],'preview':io.blob(preview,'application/json'),'localizationCellSize':cell_size,'rasterContract':raster_contract,'limitations':LIMITATIONS_V2}
    state_path=destination/f'state-{step:06d}.json';io.write_json(state_path,state);state_sha=io.blob(state_path,'application/json')['sha256']
    saved={}
    for name,parameter in splats.items():
        saved[name]=parameter.detach().cpu().numpy().astype(np.float32);item=optimizers[name].state.get(parameter)
        if item is None:
            if parameter.numel():raise ValueError('optimizer shape mismatch')
            zeros=np.zeros(saved[name].shape,np.float32);saved[name+'_exp_avg']=zeros;saved[name+'_exp_avg_sq']=zeros;saved[name+'_step']=np.asarray(0,np.int64)
        else:
            for key in ('exp_avg','exp_avg_sq'):saved[name+'_'+key]=item[key].detach().cpu().numpy().astype(np.float32)
            saved[name+'_step']=np.asarray(int(item['step']),np.int64)
    optimizer_path=destination/f'optimizer-{step:06d}.npz';np.savez_compressed(optimizer_path,**saved)
    rng_path=destination/f'rng-{step:06d}.npz';np.savez_compressed(rng_path,torchCpu=torch.get_rng_state().cpu().numpy(),torchCuda=torch.cuda.get_rng_state().cpu().numpy(),numpyPcg64=np.frombuffer(io.encoded(rng.bit_generator.state),np.uint8),iteration=np.asarray(step,np.int64))
    checkpoint={'schema':'forensic-gaussian-checkpoint/v1','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'stateSha256':state_sha,'optimizer':'Adam','optimizerState':io.blob(optimizer_path,'application/x-npz'),'rngState':io.blob(rng_path,'application/x-npz'),'parentCheckpointSha256':parent_checkpoint,'policy':policy,'limitations':LIMITATIONS_V2}
    checkpoint_path=destination/f'checkpoint-{step:06d}.json';io.write_json(checkpoint_path,checkpoint)
    return state,io.blob(checkpoint_path,'application/json')


def train_v2(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];policy=params['policy'];v2.require_v2_policy(policy);training=io.read_json(paths[params['trainingSha256']])
    if training['schema']!='forensic-spatial-training/v1' or training['datasetSha256']!=params['datasetSha256']:raise ValueError('Frozen training identity mismatch')
    v2.require_v2_scope(training,params)
    if set(paths)!={params['trainingSha256'],*(f['displaySha256'] for f in training['frames'])}:raise ValueError('Unexpected file grant in training')
    steps=v2.checkpoint_steps(policy['iterations'],policy['checkpointEvery'])
    torch.manual_seed(policy['seed']);torch.cuda.manual_seed_all(policy['seed'])
    images=[io.image_rgb(paths[f['displaySha256']],f['width'],f['height']) for f in training['frames']]
    initial,rng,init_record,cell_size,scene_s=initialization_v2(training,images,policy);np.savez_compressed(destination/'initial.npz',**initial);init_record['initialStateSha256']=io.blob(destination/'initial.npz','application/x-npz')['sha256']
    splats=torch.nn.ParameterDict({k:torch.nn.Parameter(torch.tensor(value,device='cuda')) for k,value in initial.items()})
    lrs=v2.family_learning_rates(scene_s)
    optimizers={name:torch.optim.Adam([splats[name]],lr=lrs[name],betas=v2.ADAM_BETAS,eps=v2.ADAM_EPS,weight_decay=0,foreach=False,fused=False) for name in v2.PARAMETER_KEYS}
    if 'refine_stop_iter' in v2.DEFAULT_STRATEGY_V2_KWARGS:raise ValueError('v2 DefaultStrategy refine_stop_iter must remain the stock 15000')
    strategy=gsplat.strategy.DefaultStrategy(**v2.DEFAULT_STRATEGY_V2_KWARGS)
    strategy.check_sanity(splats,optimizers);strat_state=strategy.initialize_state(scene_scale=scene_s)
    reset_opa=gsplat.strategy.ops.reset_opa
    image_tensors=[torch.tensor(image.astype(np.float32)/255,device='cuda') for image in images]
    masks=[torch.tensor(science.included_mask(f['width'],f['height'],f['masks']),device='cuda') for f in training['frames']]
    background=list(policy['background']);raster_contract={'near':0.01,'far':1e10,'shDegree':0,'background':background,'policyVersion':'gaussian-train-policy/v2'}
    history=[];checkpoint_refs=[];parent=None;state=None;density=[];grow_live=True;grow_frozen_at=None;started=time.monotonic()
    for step in range(1,policy['iterations']+1):
        grow_live,grow_frozen_at,just_froze=v2.scheduled_grow_freeze(step,grow_live,grow_frozen_at)
        index=int(rng.integers(0,len(training['frames'])));frame=training['frames'][index]
        for optimizer in optimizers.values():optimizer.zero_grad(set_to_none=True)
        colors=torch.cat([splats['sh0'],splats['shN']],dim=1)
        prediction,alpha,info=raster_v2(torch,gsplat,splats['means'],torch.nn.functional.normalize(splats['quats'],dim=-1),splats['scales'].exp(),splats['opacities'].flatten().sigmoid(),colors,frame['camera'],frame['width'],frame['height'],background,0,False)
        if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise ValueError('Non-finite reference rasterization')
        strategy.step_pre_backward(splats,optimizers,strat_state,step,info)
        loss=v2.photometric_loss_torch(torch,torch.nn.functional,prediction[0],image_tensors[index],masks[index])
        loss.backward()
        for name,parameter in splats.items():
            if parameter.numel()==0:continue
            if parameter.grad is None or not bool(torch.isfinite(parameter.grad).all()):raise ValueError('Non-finite or missing reference gradient')
        optimizers['means'].param_groups[0]['lr']=v2.means_lr_at(step,policy['iterations'],lrs['means'])
        for optimizer in optimizers.values():optimizer.step()
        with torch.no_grad():
            splats['quats'].copy_(torch.nn.functional.normalize(splats['quats'],dim=-1));splats['scales'].clamp_(-16,8)
        grew=grow_live
        event=v2.default_strategy_bounded_v2_step_post_backward(strategy,splats,optimizers,strat_state,step,info,False,grow_live,reset_opa)
        n=int(splats['means'].shape[0])
        grow_live,grow_frozen_at,c2_froze=v2.apply_count_caps(n,policy['maxGaussians'],event['cloned']+event['split'],grow_live,step,grow_frozen_at)
        v2.require_v2_parameter_shapes(splats,n);v2.require_optimizer_alignment(splats,optimizers,n)
        if strategy is None:raise ValueError('unknown topology state')
        density.extend(v2.density_rows_for_step(step,n,event,grew,just_froze or c2_froze,grow_frozen_at is not None))
        if len(density)>128:raise ValueError('v2 density history exceeds bound')
        history.append({'iteration':step,'frameId':frame['frameId'],'loss':float(loss.detach()),'gaussianCount':n,'elapsedSeconds':time.monotonic()-started})
        if torch.cuda.max_memory_reserved()>request['gpuBudgetBytes']:raise ValueError('Measured Torch device allocation exceeds requested workload budget')
        if step in steps:
            state,checkpoint=snapshot_v2(torch,splats,optimizers,rng,step,params['trainingSha256'],params['datasetSha256'],policy,cell_size,destination,parent,raster_contract);checkpoint_refs.append(checkpoint);parent=checkpoint['sha256']
    if not density:raise ValueError('v2 density history missing')
    torch.cuda.synchronize();io.write_json(destination/'state.json',state)
    report={'schema':'forensic-spatial-history/v2','datasetSha256':params['datasetSha256'],'trainingSha256':params['trainingSha256'],'policy':policy,'reference':identity,'initialization':init_record,
        'optimizer':{'name':'adam-per-family-v2','betas':[0.9,0.999],'eps':1e-15,'weightDecay':0,'foreach':False,'fused':False,'sceneScale':float(scene_s),'meansLearningRateInitial':lrs['means'],'meansLearningRateSchedule':'lr(t)=lr0*(0.01)^(t/T)','families':{name:{'lr':lrs[name],'schedule':'exponential-to-1-percent' if name=='means' else 'constant'} for name in v2.PARAMETER_KEYS},'constraints':{'quats':'unit-normalized wxyz after each update','logScalesSafety':[-16,8]}},
        'loss':{'name':'masked-l1-ssim-v2','domain':'display-rgb-unit-range','lambda':0.2,'formula':'0.8*L1+0.2*(1-SSIM)','mask':'frozen train exclusion masks','ssim':{'window':11,'sigma':1.5,'K1':0.01,'K2':0.03},'background':background,'regularization':'none'},
        'iterations':history,'densityHistory':density,'checkpoints':checkpoint_refs,'finalStateSha256':io.blob(destination/'state.json','application/json')['sha256'],
        'determinism':{'seed':policy['seed'],'numpyGenerator':'PCG64','cameraOrder':'uniform seeded sampling with replacement over exact frozen training frame order','torchDeterministicAlgorithms':False,'gpuAtomics':'reference CUDA accumulation may vary; no bitwise reproducibility claim','torchPeakAllocatedBytes':torch.cuda.max_memory_allocated(),'torchPeakReservedBytes':torch.cuda.max_memory_reserved(),'elapsedSeconds':time.monotonic()-started},
        'resources':dict(v2.RESOURCE_ENVELOPE),'growFrozenAt':grow_frozen_at,'pruneFrozenAt':None,'limitations':LIMITATIONS_V2}
    io.write_json(destination/'training-history.json',report)


def render_v2(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];state=io.read_json(paths[params['stateSha256']]);policy=params['policy']
    if state['schema']!='forensic-gaussian-state/v2' or state['datasetSha256']!=params['datasetSha256'] or state['shDegree']!=0 or state['quaternionOrder']!='wxyz':raise ValueError('Unsupported normalized Gaussian state')
    contract=state['rasterContract']
    if contract.get('near')!=0.01 or contract.get('far')!=1e10 or contract.get('shDegree')!=0 or contract.get('policyVersion')!='gaussian-train-policy/v2':raise ValueError('unsupported v2 raster contract')
    v2.require_background(policy['background'],contract['background'])
    if set(paths)!={params['stateSha256'],state['tensors']['sha256']}:raise ValueError('Prediction may read only normalized scene state; no source images')
    arrays=io.load_arrays(paths[state['tensors']['sha256']]);count=state['count'];shapes={'positions':(count,3),'scales':(count,3),'rotations':(count,4),'opacities':(count,),'colors':(count,3)}
    if not 16<=count<=131072 or set(arrays)!=set(shapes) or any(a.shape!=shapes[k] or a.dtype!=np.float32 for k,a in arrays.items()):raise ValueError('Normalized Gaussian tensor dimensions/types exceed profile')
    if np.any(arrays['scales']<=0) or np.any((arrays['opacities']<0)|(arrays['opacities']>1)) or np.any((arrays['colors']<0)|(arrays['colors']>1)) or not np.allclose(np.linalg.norm(arrays['rotations'],axis=1),1,atol=1e-4):raise ValueError('Invalid normalized Gaussian scales/rotation/opacity/color')
    tensors={k:torch.tensor(value,device='cuda') for k,value in arrays.items()};views=[]
    with torch.no_grad():
        sh0=((tensors['colors']-.5)/v2.SH_C0)[:,None,:];shN=torch.zeros((count,0,3),device='cuda',dtype=torch.float32);colors=torch.cat([sh0,shN],dim=1)
        for index,view in enumerate(params['views']):
            prediction,alpha,_=raster_v2(torch,gsplat,tensors['positions'],tensors['rotations'],tensors['scales'],tensors['opacities'],colors,view['camera'],view['width'],view['height'],policy['background'],0,True)
            if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise ValueError('Non-finite reference rasterization')
            rgb=np.rint(np.clip(prediction[0,:,:,:3].cpu().numpy(),0,1)*255).astype(np.uint8);png=destination/f'view-{index:03d}.png';Image.fromarray(rgb).save(png)
            layers=destination/f'view-{index:03d}-layers.npz';np.savez_compressed(layers,alpha=alpha[0,:,:,0].cpu().numpy().astype(np.float32),depth=prediction[0,:,:,3].cpu().numpy().astype(np.float32))
            views.append({**view,'rgb':io.blob(png,'image/png'),'layers':io.blob(layers,'application/x-npz')})
    output={'schema':'forensic-spatial-render/v2','datasetSha256':params['datasetSha256'],'stateSha256':params['stateSha256'],'scope':dataset_tools.SCOPE,'label':'reconstructed-synthesized-view','policy':policy,'renderer':{k:identity[k] for k in ('name','version','implementationSha256')},'gaussianCount':count,'localizationCellSize':state['localizationCellSize'],'views':views,'rasterContract':contract,'limitations':LIMITATIONS_V2+['Every RGB image here is a synthesized analytical derivative, including renders from observed cameras.','Depth is alpha-weighted expected camera-Z from the tested model; unseen regions and transparency are not established observations.']}
    io.write_json(destination/'render.json',output)


def initialization_v3(training,images,policy):
    v3.require_v3_policy(policy)
    frames=training['frames'];rng=np.random.default_rng(policy['seed']);count=policy['initialGaussians']
    if len(frames)<3 or not 16<=count<=65536 or count>policy['maxGaussians'] or policy['densification']!='default-strategy-prospective-budget-v3' or policy['shDegree']!=0:
        raise ValueError('Unsupported bounded v3 reference recipe')
    centers=np.array([f['camera']['center'] for f in frames],np.float64)
    directions=np.array([science.viewing_direction(f['camera']) for f in frames],np.float64)
    baseline=science.pairwise_baseline(centers)
    if not math.isfinite(baseline) or baseline<=1e-8:raise ValueError('Training cameras have no usable relative baseline')
    focus=science.optical_axis_focus(centers,directions);scene_s=science.scene_scale(centers,focus)
    optical=np.einsum('ij,ij->i',focus-centers,directions)
    depths=np.where((optical>baseline*.1)&(optical<baseline*100),optical,baseline*2)
    assignments=rng.integers(0,len(frames),count);positions=np.empty((count,3),np.float32);colors=np.empty_like(positions);bounds=[];excluded_total=0
    for index,frame in enumerate(frames):
        science.camera_matrices(frame['camera']);image=images[index];h,w=image.shape[:2];mask=science.included_mask(w,h,frame['masks']);yy,xx=np.nonzero(mask)
        if not len(xx):raise ValueError('UNKNOWN: training view has no unmasked pixels')
        excluded_total+=int((~mask).sum())
        chosen=np.flatnonzero(assignments==index);sample=rng.integers(0,len(xx),len(chosen));pixels=np.column_stack([xx[sample]+.5,yy[sample]+.5]);near,far=float(depths[index]*.5),float(depths[index]*1.5)
        depth=rng.uniform(near,far,len(chosen));positions[chosen]=science.unproject(frame['camera'],pixels,depth).astype(np.float32)
        colors[chosen]=np.clip(image[yy[sample],xx[sample]].astype(np.float32)/255,1e-4,1-1e-4)
        bounds.append({'frameId':frame['frameId'],'nearCameraZ':near,'farCameraZ':far})
    dist=v3.knn_mean_dist(positions);log_scales=np.log(dist).astype(np.float32)[:,None].repeat(3,1)
    quats=v3.random_unit_quats(rng,count);sh0=v3.rgb_to_sh(colors).astype(np.float32)[:,None,:];shN=np.zeros((count,0,3),np.float32)
    arrays={'means':positions,'scales':log_scales,'quats':quats,'opacities':np.full(count,math.log(.1/.9),np.float32),'sh0':sh0,'shN':shN}
    v3.require_v3_parameter_shapes(arrays,count);v3.require_finite_arrays(arrays)
    record={'method':'train-ray-knn-v2','seed':policy['seed'],'frameOrder':[f['frameId'] for f in frames],'depthPolicy':v3.DEPTH_POLICY,'depthBoundsByFrame':bounds,'maskedPixelsExcluded':excluded_total,'knnK':4,'sceneScale':float(scene_s),'focus':[float(x) for x in focus],'baseline':float(baseline)}
    return arrays,rng,record,baseline/20,scene_s


def snapshot_v3(torch,splats,optimizers,rng,step,training_sha,dataset_sha,policy,cell_size,destination,parent_checkpoint,raster_contract):
    means=splats['means'].detach();scales=splats['scales'].detach().exp();quats=torch.nn.functional.normalize(splats['quats'].detach(),dim=-1)
    opacities=splats['opacities'].detach().flatten().sigmoid();rgb=(splats['sh0'].detach()[:,0,:]*v3.SH_C0+.5).clamp(0,1)
    state_arrays={'positions':means.cpu().numpy().astype(np.float32),'scales':scales.cpu().numpy().astype(np.float32),'rotations':quats.cpu().numpy().astype(np.float32),'opacities':opacities.cpu().numpy().astype(np.float32),'colors':rgb.cpu().numpy().astype(np.float32)}
    if any(not np.isfinite(value).all() for value in state_arrays.values()):raise ValueError('Non-finite Gaussian state; no artifact adoption')
    count=len(state_arrays['positions']);tensors=destination/f'gaussians-{step:06d}.npz';np.savez_compressed(tensors,**state_arrays)
    stride=max(1,math.ceil(count/4096));indices=np.arange(0,count,stride);preview=destination/f'preview-{step:06d}.json'
    io.write_json(preview,{'schema':'forensic-gaussian-preview/v1','label':'diagnostic Gaussian centers and ellipsoids; not a source image or reference rasterization','totalCount':count,'stride':stride,'indices':indices,'positions':state_arrays['positions'][indices],'scales':state_arrays['scales'][indices],'rotations':state_arrays['rotations'][indices],'opacities':state_arrays['opacities'][indices],'colors':state_arrays['colors'][indices]})
    state={'schema':'forensic-gaussian-state/v2','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'coordinateSystem':dataset_tools.COORDINATES,'count':count,'shDegree':0,'covariance':'R diag(scales^2) R^T','quaternionOrder':'wxyz','colorDomain':'display-rgb-unit-range','tensors':io.blob(tensors,'application/x-npz'),'arrays':[{'key':k,'dtype':'float32','shape':list(value.shape)} for k,value in state_arrays.items()],'preview':io.blob(preview,'application/json'),'localizationCellSize':cell_size,'rasterContract':raster_contract,'limitations':LIMITATIONS_V3}
    state_path=destination/f'state-{step:06d}.json';io.write_json(state_path,state);state_sha=io.blob(state_path,'application/json')['sha256']
    saved={}
    for name,parameter in splats.items():
        saved[name]=parameter.detach().cpu().numpy().astype(np.float32);item=optimizers[name].state.get(parameter)
        if item is None:
            if parameter.numel():raise ValueError('optimizer shape mismatch')
            zeros=np.zeros(saved[name].shape,np.float32);saved[name+'_exp_avg']=zeros;saved[name+'_exp_avg_sq']=zeros;saved[name+'_step']=np.asarray(0,np.int64)
        else:
            for key in ('exp_avg','exp_avg_sq'):saved[name+'_'+key]=item[key].detach().cpu().numpy().astype(np.float32)
            saved[name+'_step']=np.asarray(int(item['step']),np.int64)
    optimizer_path=destination/f'optimizer-{step:06d}.npz';np.savez_compressed(optimizer_path,**saved)
    rng_path=destination/f'rng-{step:06d}.npz';np.savez_compressed(rng_path,torchCpu=torch.get_rng_state().cpu().numpy(),torchCuda=torch.cuda.get_rng_state().cpu().numpy(),numpyPcg64=np.frombuffer(io.encoded(rng.bit_generator.state),np.uint8),iteration=np.asarray(step,np.int64))
    checkpoint={'schema':'forensic-gaussian-checkpoint/v1','datasetSha256':dataset_sha,'trainingSha256':training_sha,'iteration':step,'stateSha256':state_sha,'optimizer':'Adam','optimizerState':io.blob(optimizer_path,'application/x-npz'),'rngState':io.blob(rng_path,'application/x-npz'),'parentCheckpointSha256':parent_checkpoint,'policy':policy,'limitations':LIMITATIONS_V3}
    checkpoint_path=destination/f'checkpoint-{step:06d}.json';io.write_json(checkpoint_path,checkpoint)
    return state,io.blob(checkpoint_path,'application/json')


def train_v3(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];policy=params['policy'];v3.require_v3_policy(policy);training=io.read_json(paths[params['trainingSha256']])
    if training['schema']!='forensic-spatial-training/v1' or training['datasetSha256']!=params['datasetSha256']:raise ValueError('Frozen training identity mismatch')
    v3.require_v3_scope(training,params)
    if set(paths)!={params['trainingSha256'],*(f['displaySha256'] for f in training['frames'])}:raise ValueError('Unexpected file grant in training')
    steps=v3.checkpoint_steps(policy['iterations'],policy['checkpointEvery'])
    torch.manual_seed(policy['seed']);torch.cuda.manual_seed_all(policy['seed'])
    images=[io.image_rgb(paths[f['displaySha256']],f['width'],f['height']) for f in training['frames']]
    initial,rng,init_record,cell_size,scene_s=initialization_v3(training,images,policy);np.savez_compressed(destination/'initial.npz',**initial);init_record['initialStateSha256']=io.blob(destination/'initial.npz','application/x-npz')['sha256']
    splats=torch.nn.ParameterDict({k:torch.nn.Parameter(torch.tensor(value,device='cuda')) for k,value in initial.items()})
    lrs=v3.family_learning_rates(scene_s)
    optimizers={name:torch.optim.Adam([splats[name]],lr=lrs[name],betas=v3.ADAM_BETAS,eps=v3.ADAM_EPS,weight_decay=0,foreach=False,fused=False) for name in v3.PARAMETER_KEYS}
    if 'refine_stop_iter' in v3.DEFAULT_STRATEGY_V3_KWARGS:raise ValueError('v3 DefaultStrategy refine_stop_iter must remain the stock 15000')
    strategy=gsplat.strategy.DefaultStrategy(**v3.DEFAULT_STRATEGY_V3_KWARGS)
    strategy.check_sanity(splats,optimizers);strat_state=strategy.initialize_state(scene_scale=scene_s)
    reset_opa=gsplat.strategy.ops.reset_opa
    image_tensors=[torch.tensor(image.astype(np.float32)/255,device='cuda') for image in images]
    masks=[torch.tensor(science.included_mask(f['width'],f['height'],f['masks']),device='cuda') for f in training['frames']]
    background=list(policy['background']);raster_contract={'near':0.01,'far':1e10,'shDegree':0,'background':background,'policyVersion':'gaussian-train-policy/v3'}
    history=[];checkpoint_refs=[];parent=None;state=None;density=[];grow_live=True;grow_frozen_at=None;started=time.monotonic()
    for step in range(1,policy['iterations']+1):
        grow_live,grow_frozen_at,just_froze=v3.scheduled_grow_freeze(step,grow_live,grow_frozen_at)
        index=int(rng.integers(0,len(training['frames'])));frame=training['frames'][index]
        for optimizer in optimizers.values():optimizer.zero_grad(set_to_none=True)
        colors=torch.cat([splats['sh0'],splats['shN']],dim=1)
        prediction,alpha,info=raster_v2(torch,gsplat,splats['means'],torch.nn.functional.normalize(splats['quats'],dim=-1),splats['scales'].exp(),splats['opacities'].flatten().sigmoid(),colors,frame['camera'],frame['width'],frame['height'],background,0,False)
        if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise ValueError('Non-finite reference rasterization')
        strategy.step_pre_backward(splats,optimizers,strat_state,step,info)
        loss=v3.photometric_loss_torch(torch,torch.nn.functional,prediction[0],image_tensors[index],masks[index])
        loss.backward()
        for name,parameter in splats.items():
            if parameter.numel()==0:continue
            if parameter.grad is None or not bool(torch.isfinite(parameter.grad).all()):raise ValueError('Non-finite or missing reference gradient')
        optimizers['means'].param_groups[0]['lr']=v3.means_lr_at(step,policy['iterations'],lrs['means'])
        for optimizer in optimizers.values():optimizer.step()
        with torch.no_grad():
            splats['quats'].copy_(torch.nn.functional.normalize(splats['quats'],dim=-1));splats['scales'].clamp_(-16,8)
        grew=grow_live
        event=v3.default_strategy_prospective_budget_v3_step_post_backward(strategy,splats,optimizers,strat_state,step,info,False,grow_live,reset_opa,policy['maxGaussians'])
        n=int(splats['means'].shape[0])
        grow_live,grow_frozen_at,c2_froze=v3.apply_post_event_freeze(n,policy['maxGaussians'],grow_live,step,grow_frozen_at)
        v3.require_v3_parameter_shapes(splats,n);v3.require_optimizer_alignment(splats,optimizers,n)
        if strategy is None:raise ValueError('unknown topology state')
        density.extend(v3.density_rows_for_step(step,n,event,grew,just_froze or c2_froze,grow_frozen_at is not None))
        if len(density)>128:raise ValueError('v3 density history exceeds bound')
        history.append({'iteration':step,'frameId':frame['frameId'],'loss':float(loss.detach()),'gaussianCount':n,'elapsedSeconds':time.monotonic()-started})
        if torch.cuda.max_memory_reserved()>request['gpuBudgetBytes']:raise ValueError('Measured Torch device allocation exceeds requested workload budget')
        if step in steps:
            state,checkpoint=snapshot_v3(torch,splats,optimizers,rng,step,params['trainingSha256'],params['datasetSha256'],policy,cell_size,destination,parent,raster_contract);checkpoint_refs.append(checkpoint);parent=checkpoint['sha256']
    if not density:raise ValueError('v3 density history missing')
    torch.cuda.synchronize();io.write_json(destination/'state.json',state)
    report={'schema':'forensic-spatial-history/v3','datasetSha256':params['datasetSha256'],'trainingSha256':params['trainingSha256'],'policy':policy,'reference':identity,'initialization':init_record,
        'optimizer':{'name':'adam-per-family-v2','betas':[0.9,0.999],'eps':1e-15,'weightDecay':0,'foreach':False,'fused':False,'sceneScale':float(scene_s),'meansLearningRateInitial':lrs['means'],'meansLearningRateSchedule':'lr(t)=lr0*(0.01)^(t/T)','families':{name:{'lr':lrs[name],'schedule':'exponential-to-1-percent' if name=='means' else 'constant'} for name in v3.PARAMETER_KEYS},'constraints':{'quats':'unit-normalized wxyz after each update','logScalesSafety':[-16,8]}},
        'loss':{'name':'masked-l1-ssim-v2','domain':'display-rgb-unit-range','lambda':0.2,'formula':'0.8*L1+0.2*(1-SSIM)','mask':'frozen train exclusion masks','ssim':{'window':11,'sigma':1.5,'K1':0.01,'K2':0.03},'background':background,'regularization':'none'},
        'iterations':history,'densityHistory':density,'checkpoints':checkpoint_refs,'finalStateSha256':io.blob(destination/'state.json','application/json')['sha256'],
        'determinism':{'seed':policy['seed'],'numpyGenerator':'PCG64','cameraOrder':'uniform seeded sampling with replacement over exact frozen training frame order','torchDeterministicAlgorithms':False,'gpuAtomics':'reference CUDA accumulation may vary; no bitwise reproducibility claim','torchPeakAllocatedBytes':torch.cuda.max_memory_allocated(),'torchPeakReservedBytes':torch.cuda.max_memory_reserved(),'elapsedSeconds':time.monotonic()-started},
        'resources':dict(v3.RESOURCE_ENVELOPE),'growFrozenAt':grow_frozen_at,'pruneFrozenAt':None,'limitations':LIMITATIONS_V3}
    io.write_json(destination/'training-history.json',report)


def render_v3(request,paths,destination,torch,gsplat,identity):
    params=request['parameters'];state=io.read_json(paths[params['stateSha256']]);policy=params['policy']
    if state['schema']!='forensic-gaussian-state/v2' or state['datasetSha256']!=params['datasetSha256'] or state['shDegree']!=0 or state['quaternionOrder']!='wxyz':raise ValueError('Unsupported normalized Gaussian state')
    contract=state['rasterContract']
    if contract.get('near')!=0.01 or contract.get('far')!=1e10 or contract.get('shDegree')!=0 or contract.get('policyVersion')!='gaussian-train-policy/v3':raise ValueError('unsupported v3 raster contract')
    v3.require_background(policy['background'],contract['background'])
    if set(paths)!={params['stateSha256'],state['tensors']['sha256']}:raise ValueError('Prediction may read only normalized scene state; no source images')
    arrays=io.load_arrays(paths[state['tensors']['sha256']]);count=state['count'];shapes={'positions':(count,3),'scales':(count,3),'rotations':(count,4),'opacities':(count,),'colors':(count,3)}
    if not 16<=count<=131072 or set(arrays)!=set(shapes) or any(a.shape!=shapes[k] or a.dtype!=np.float32 for k,a in arrays.items()):raise ValueError('Normalized Gaussian tensor dimensions/types exceed profile')
    if np.any(arrays['scales']<=0) or np.any((arrays['opacities']<0)|(arrays['opacities']>1)) or np.any((arrays['colors']<0)|(arrays['colors']>1)) or not np.allclose(np.linalg.norm(arrays['rotations'],axis=1),1,atol=1e-4):raise ValueError('Invalid normalized Gaussian scales/rotation/opacity/color')
    tensors={k:torch.tensor(value,device='cuda') for k,value in arrays.items()};views=[]
    with torch.no_grad():
        sh0=((tensors['colors']-.5)/v3.SH_C0)[:,None,:];shN=torch.zeros((count,0,3),device='cuda',dtype=torch.float32);colors=torch.cat([sh0,shN],dim=1)
        for index,view in enumerate(params['views']):
            prediction,alpha,_=raster_v2(torch,gsplat,tensors['positions'],tensors['rotations'],tensors['scales'],tensors['opacities'],colors,view['camera'],view['width'],view['height'],policy['background'],0,True)
            if not bool(torch.isfinite(prediction).all() and torch.isfinite(alpha).all()):raise ValueError('Non-finite reference rasterization')
            rgb=np.rint(np.clip(prediction[0,:,:,:3].cpu().numpy(),0,1)*255).astype(np.uint8);png=destination/f'view-{index:03d}.png';Image.fromarray(rgb).save(png)
            layers=destination/f'view-{index:03d}-layers.npz';np.savez_compressed(layers,alpha=alpha[0,:,:,0].cpu().numpy().astype(np.float32),depth=prediction[0,:,:,3].cpu().numpy().astype(np.float32))
            views.append({**view,'rgb':io.blob(png,'image/png'),'layers':io.blob(layers,'application/x-npz')})
    output={'schema':'forensic-spatial-render/v2','datasetSha256':params['datasetSha256'],'stateSha256':params['stateSha256'],'scope':dataset_tools.SCOPE,'label':'reconstructed-synthesized-view','policy':policy,'renderer':{k:identity[k] for k in ('name','version','implementationSha256')},'gaussianCount':count,'localizationCellSize':state['localizationCellSize'],'views':views,'rasterContract':contract,'limitations':LIMITATIONS_V3+['Every RGB image here is a synthesized analytical derivative, including renders from observed cameras.','Depth is alpha-weighted expected camera-Z from the tested model; unseen regions and transparency are not established observations.']}
    io.write_json(destination/'render.json',output)


def main():
    request=io.read_json(sys.argv[1],4*1024**2);destination=pathlib.Path(sys.argv[2]);pairs=sys.argv[3:]
    if len(pairs)%2:raise ValueError('Malformed closed input map')
    paths=dict(zip(pairs[::2],pairs[1::2]));torch,gsplat,identity=setup(request)
    if request['action']=='gaussian-train':
        version=request['parameters']['policy']['version']
        if version=='gaussian-train-policy/v3':train_v3(request,paths,destination,torch,gsplat,identity)
        elif version=='gaussian-train-policy/v2':train_v2(request,paths,destination,torch,gsplat,identity)
        elif version=='gaussian-train-policy/v1':train(request,paths,destination,torch,gsplat,identity)
        else:raise ValueError('Unsupported training policy')
    elif request['action']=='spatial-render':
        state=io.read_json(paths[request['parameters']['stateSha256']])
        if state['schema']=='forensic-gaussian-state/v2':
            contract=state.get('rasterContract') or {}
            if contract.get('policyVersion')=='gaussian-train-policy/v3':render_v3(request,paths,destination,torch,gsplat,identity)
            else:render_v2(request,paths,destination,torch,gsplat,identity)
        elif state['schema']=='forensic-gaussian-state/v1':render(request,paths,destination,torch,gsplat,identity)
        else:raise ValueError('Unsupported normalized Gaussian state')
    else:raise ValueError('Unregistered static GPU action')


if __name__=='__main__':main()
