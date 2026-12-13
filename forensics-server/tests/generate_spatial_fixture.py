"""Controlled F5 static-scene corpus, qualification truth never analyzer input.

Adds room/object/outdoor/illumination fixtures to the already qualified F4 corpus.
Opaque textured quads are a limited geometric oracle, not real-world coverage.
"""
import argparse
import hashlib
import importlib.util
import json
import math
import pathlib
import numpy as np
from PIL import Image, __version__ as pillow_version

HERE=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('f4_fixture',HERE/'generate_geometry_fixture.py');f4=importlib.util.module_from_spec(spec);spec.loader.exec_module(f4)
CASES=('textured-room','textured-object-orbit','outdoor-static','illumination-change')


def render(quads,center,rotation,focal,width=512,height=384):
    """Ray/quad visibility with explicit boundary-origin half-pixel centers.
    This is source-fixture rendering, not an owned Gaussian rasterizer.
    """
    rgb=np.full((height,width,3),18,np.uint8);depth=np.full((height,width),np.inf)
    yy,xx=np.mgrid[:height,:width];rays=np.stack([(xx+.5-width/2)/focal,(yy+.5-height/2)/focal,np.ones_like(xx)],axis=-1)@rotation
    for origin,u,v,texture in quads:
        normal=np.cross(u,v);denom=rays@normal;distance=np.divide((origin-center)@normal,denom,out=np.zeros_like(denom),where=abs(denom)>1e-12)
        point=center+rays*distance[:,:,None]-origin;a=point@u/(u@u);b=point@v/(v@v)
        valid=(a>=0)&(a<=1)&(b>=0)&(b<=1)&(distance>.05)&(distance<depth)
        tx=np.clip(np.nan_to_num(a)*(texture.shape[1]-1),0,texture.shape[1]-1).astype(int);ty=np.clip(np.nan_to_num(b)*(texture.shape[0]-1),0,texture.shape[0]-1).astype(int)
        rgb[valid]=texture[ty[valid],tx[valid]];depth[valid]=distance[valid]
    return rgb,depth


def box(origin,size,seed):
    x,y,z=origin;w,h,d=size
    faces=[([x,y,z],[w,0,0],[0,h,0]),([x,y,z+d],[w,0,0],[0,h,0]),([x,y,z],[0,0,d],[0,h,0]),([x+w,y,z],[0,0,d],[0,h,0]),([x,y,z],[w,0,0],[0,0,d]),([x,y+h,z],[w,0,0],[0,0,d])]
    return [(np.asarray(o,float),np.asarray(u,float),np.asarray(v,float),f4.texture(seed+i)) for i,(o,u,v) in enumerate(faces)]


def scene(name):
    if name in ('textured-room','illumination-change'):return f4.scene()
    if name=='textured-object-orbit':
        return box((-1,-1,4),(2,2,2),120)+box((-.6,-1.6,4.5),(1.1,.6,1),130)+[(np.array([-8,1,0.]),np.array([16.,0,0]),np.array([0,0,16.]),f4.texture(140))]
    # Outdoor is an idealized courtyard/facade, not sensor or vegetation physics.
    quads=[(np.array([-12,2.,0]),np.array([24.,0,0]),np.array([0,0,24.]),f4.texture(150)),(np.array([-10.,-6,13]),np.array([20.,0,0]),np.array([0,8.,0]),f4.texture(151))]
    for i,(x,z) in enumerate(((-3,6),(1,8),(4,10))):quads+=box((x,-1,z),(1.5,3,1.5),160+10*i)
    return quads


def generate(out):
    out=pathlib.Path(out);out.mkdir(parents=True,exist_ok=False)
    manifest={'schema':'forensic-spatial-corpus/v1','qualificationOnly':True,'generatorSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),'f4PrimitiveSha256':hashlib.sha256((HERE/'generate_geometry_fixture.py').read_bytes()).hexdigest(),'numpy':np.__version__,'pillow':pillow_version,'pixelConvention':'boundary-origin sample centers at column+.5,row+.5','coordinateConvention':'right-handed x-right y-down z-forward; Xc=R Xw+t','futureTransformGrouping':'all derivatives of a source frame retain one split group; transformation studies are not yet run','cases':[],'limitations':['Ideal opaque textured quads; no real-world sensor or arbitrary outdoor-scene generalization.','Illumination fixture applies a declared synthetic exposure modulation in encoded RGB; not physically based light transport.','F4 retained legacy fixtures have their own exact sampling convention; their bytes are not regenerated or adjusted here.']}
    for name in CASES:
        folder=out/name;folder.mkdir();quads=scene(name);frames=[]
        for i in range(12):
            p=i/11
            if name=='textured-object-orbit':
                angle=math.radians(-45+90*p);center=np.array([5*math.sin(angle),0.,5-5*math.cos(angle)]);rotation=f4.look_at(center,np.array([0.,0.,5]))
            elif name=='outdoor-static':center=np.array([-1.5+3*p,0.,-.3+.6*p]);rotation=f4.look_at(center,np.array([0.,0.,9.]))
            else:center=np.array([-1.1+2.2*p,0.,-.4+.8*p]);rotation=np.eye(3)
            pixels,depth=render(quads,center,rotation,430.)
            exposure=1.
            if name=='illumination-change':exposure=.7+.6*p;pixels=np.rint(np.clip(pixels.astype(float)*exposure,0,255)).astype(np.uint8)
            file=folder/f'frame-{i:03d}.png';Image.fromarray(pixels).save(file)
            frames.append({'ordinal':i,'file':file.relative_to(out).as_posix(),'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'byteLength':file.stat().st_size,'center':center.tolist(),'worldToCameraR':rotation.tolist(),'worldToCameraT':(-rotation@center).tolist(),'intrinsics':{'model':'PINHOLE','width':512,'height':384,'params':[430.,430.,256.,192.]},'encodedExposureMultiplier':exposure,'finiteSurfacePixelFraction':float(np.isfinite(depth).mean())})
        manifest['cases'].append({'id':name,'sceneStatic':True,'constantAppearance':name!='illumination-change','frames':frames,'splitOrdinalPolicy':{'train':[0,1,3,4,6,7,9],'validation':[10],'heldOut':[2,5,8,11]},'masks':[]})
    (out/'ground-truth-qualification-only.json').write_text(json.dumps(manifest,sort_keys=True,indent=2,allow_nan=False)+'\n')
    return manifest


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--out',required=True);args=parser.parse_args();result=generate(args.out);print(json.dumps({'cases':len(result['cases']),'directory':str(pathlib.Path(args.out).resolve())}))
