"""Tiny pinned-reference proof; callable ONLY inside the governed GPU probe.

No CPU fallback, JIT compilation, download, guessed axis flip or resize. This
checks the actual gsplat forward/backward and F4 camera convention, not a future
independent Gaussian rasterization oracle.
"""


def run_probe():
    import math
    import torch
    from gsplat import rasterization
    errors=[];records=[]
    for angle,center in ((0.,[0.,0.,0.]),(.37,[1.2,-.4,.7])):
        c,s=math.cos(angle),math.sin(angle)
        rotation=torch.tensor([[c,0,s],[0,1,0],[-s,0,c]],dtype=torch.float64)
        center=torch.tensor(center,dtype=torch.float64);translation=-rotation@center
        local=torch.tensor([.1,-.05,2.],dtype=torch.float64);world=rotation.T@(local-translation)
        view=torch.eye(4,dtype=torch.float64);view[:3,:3]=rotation;view[:3,3]=translation
        intrinsic=torch.tensor([[32.,0,16.],[0,32.,16.],[0,0,1.]],dtype=torch.float64)
        expected=intrinsic@local;expected=expected[:2]/expected[2]
        means=world[None].to(device='cuda',dtype=torch.float32).requires_grad_()
        quats=torch.tensor([[1.,0,0,0]],device='cuda',requires_grad=True)
        scales=torch.full((1,3),.08,device='cuda',requires_grad=True)
        opacity=torch.tensor([.8],device='cuda',requires_grad=True)
        colors=torch.tensor([[.8,.2,.1]],device='cuda',requires_grad=True)
        rendered,alpha,info=rasterization(means,quats,scales,opacity,colors,view[None].to(device='cuda',dtype=torch.float32),intrinsic[None].to(device='cuda',dtype=torch.float32),32,32,near_plane=.01,far_plane=1000.,packed=False,sh_degree=None,render_mode='RGB+ED',rasterize_mode='classic',tile_size=16,eps2d=.3,global_z_order=True)
        projected=info['means2d'].detach().cpu().reshape(-1,2)[0]
        projection_error=float(torch.linalg.vector_norm(projected.double()-expected))
        rows,cols=torch.meshgrid(torch.arange(32,device='cuda')+.5,torch.arange(32,device='cuda')+.5,indexing='ij')
        weight=alpha[0,:,:,0];centroid=torch.stack([(weight*cols).sum(),(weight*rows).sum()])/weight.sum()
        centroid_error=float(torch.linalg.vector_norm(centroid.double().cpu()-expected))
        covered=weight>.05;depth_error=float((rendered[0,:,:,3][covered]-2.).abs().max())
        loss=(rendered[0,:,:,:3]*(cols[:,:,None]+.2*rows[:,:,None])).mean();loss.backward();torch.cuda.synchronize()
        gradients={name:{'finite':bool(tensor.grad is not None and torch.isfinite(tensor.grad).all()),'norm':float(tensor.grad.norm()) if tensor.grad is not None else None} for name,tensor in [('positions',means),('rotations',quats),('scales',scales),('opacities',opacity),('colors',colors)]}
        # Adam's actual first step exercises its Python/Dynamo/runtime imports,
        # which a renderer-only proof does not reach. No compiled optimizer.
        optimizer=torch.optim.Adam([{'params':[tensor],'name':name} for name,tensor in [('positions',means),('logScales',scales),('rotations',quats),('opacityLogits',opacity),('colorLogits',colors)]],lr=.001,betas=(.9,.999),eps=1e-8,weight_decay=0,foreach=False,fused=False)
        optimizer.step();torch.cuda.synchronize()
        adam_finite=all(bool(torch.isfinite(tensor).all()) and int(optimizer.state[tensor]['step'])==1 and bool(torch.isfinite(optimizer.state[tensor]['exp_avg']).all()) and bool(torch.isfinite(optimizer.state[tensor]['exp_avg_sq']).all()) for tensor in (means,quats,scales,opacity,colors))
        finite=bool(torch.isfinite(rendered).all() and torch.isfinite(alpha).all())
        if not finite or not adam_finite or projection_error>1e-4 or centroid_error>.03 or depth_error>1e-4 or not all(g['finite'] for g in gradients.values()) or any(gradients[k]['norm']<=0 for k in ('positions','colors','opacities')):
            errors.append('Reference projection, pixel-center, expected-depth or gradient proof failed at angle '+str(angle))
        records.append({'angleRadians':angle,'center':center.tolist(),'expectedPixel':expected.tolist(),'referenceMeanPixel':projected.tolist(),'alphaCentroidPixel':centroid.detach().cpu().tolist(),'projectionErrorPx':projection_error,'centroidErrorPx':centroid_error,'expectedDepthError':depth_error,'coveredPixels':int(covered.sum()),'finite':finite,'gradients':gradients,'adamFirstStepFinite':adam_finite})
    return {'schema':'forensic-spatial-reference-probe/v1','success':not errors,'errors':errors,'projectionTolerancePx':1e-4,'pixelCenterCentroidTolerancePx':.03,'expectedDepthTolerance':1e-4,'cameraConvention':'F4 right handed, x right y down z forward, Xc=R Xw+t, C=-R^Tt; matrices transferred unchanged','pixelConvention':'top-left image boundary origin; raster samples (x+.5,y+.5), PINHOLE projection carries no added half-pixel offset','quaternionOrder':'wxyz','depthConvention':'expected camera-Z depth under rendered alpha, not independently measured surface depth','cases':records,'limits':['Two tiny single-Gaussian controls prove this bounded interface only; no quality, large-workload resource or nondeterminism qualification.']}
