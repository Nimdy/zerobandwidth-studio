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

io=module('spatial_io');science=module('spatial_math');dataset_tools=module('spatial_dataset')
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


def main():
    request=io.read_json(sys.argv[1],4*1024**2);destination=pathlib.Path(sys.argv[2]);pairs=sys.argv[3:]
    if len(pairs)%2:raise ValueError('Malformed closed input map')
    paths=dict(zip(pairs[::2],pairs[1::2]));torch,gsplat,identity=setup(request)
    if request['action']=='gaussian-train':train(request,paths,destination,torch,gsplat,identity)
    elif request['action']=='spatial-render':render(request,paths,destination,torch,gsplat,identity)
    else:raise ValueError('Unregistered static GPU action')


if __name__=='__main__':main()
