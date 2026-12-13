#!/usr/bin/env python3
"""One owned 12-input corpus using already installed Pillow. Never imports science."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import sys
import PIL
from PIL import Image,features
import PIL.Image
import PIL._imaging

LUMA=[16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99]
Q90=[max(1,(v*20+50)//100) for v in LUMA]
def H(raw):return hashlib.sha256(raw).hexdigest()
def new_json(path,value):
 with path.open('x') as out:json.dump(value,out,sort_keys=True,indent=2);out.write('\n')
 path.chmod(0o600)
def main():
 parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--declarations',required=True);args=parser.parse_args()
 assert os.environ.get('ZB_CPU_DEVICE_FENCE')=='landlock-device-tools/v2'
 assert PIL.__version__=='10.2.0' and features.version('jpg')=='8.0','Existing frozen corpus encoder differs; do not install or silently replace it'
 output=Path(args.output).absolute();declarations=Path(args.declarations).read_bytes();truth=json.loads(declarations)
 assert output.name=='corpus' and 'forensics-f6-2-pixel-diagnostics-20261026' in output.parts and not output.exists()
 assert all(not p.is_symlink() for p in (output,*output.parents))
 assert truth['declaredBeforeEncoding'] is True and len(truth['fixtures'])==12
 output.mkdir(mode=0o700);(output/'DECLARED_EXPECTATIONS.json').write_bytes(declarations);(output/'DECLARED_EXPECTATIONS.json').chmod(0o600)
 pixels=bytes((13*x+7*y+73*((x//8+y//6)%2))%256 for y in range(96) for x in range(128));image=Image.frombytes('L',(128,96),pixels)
 def save(name,im,**settings):
  with (output/name).open('xb') as handle:im.save(handle,**settings)
  (output/name).chmod(0o600)
 png={'format':'PNG','optimize':False,'compress_level':9};save('source.png',image,**png)
 for label,filter_ in [('nearest',Image.Resampling.NEAREST),('bilinear',Image.Resampling.BILINEAR),('bicubic',Image.Resampling.BICUBIC)]:
  for direction,size in [('up',(256,192)),('down',(64,48))]:save(label+'-'+direction+'.png',image.resize(size,resample=filter_,reducing_gap=None),**png)
 translated=Image.new('L',(128,96),0);translated.paste(image.crop((11,9,107,73)),(3,5));save('crop-translated.png',translated,**png)
 settings={'format':'JPEG','qtables':[Q90],'optimize':False,'progressive':False};save('jpeg-initial.jpg',image,**settings)
 with Image.open(output/'jpeg-initial.jpg') as first:
  first.load();save('jpeg-recompressed.jpg',first,**{**settings,'qtables':[LUMA]})
 save('constant.png',Image.new('L',(128,96),117),**png)
 with (output/'malformed.png').open('xb') as out:out.write((output/'source.png').read_bytes()[:17])
 (output/'malformed.png').chmod(0o600)
 rows=[];lineage={};readback={}
 for name,expected in truth['fixtures'].items():
  raw=(output/name).read_bytes();rows.append({'basename':name,'sha256':H(raw),'byteLength':len(raw)})
  parent=expected['parent'];lineage[name]={'parentBasename':parent,'parentSHA256':H((output/parent).read_bytes()) if parent else None,'operation':expected['operation']}
  if name=='malformed.png':continue
  with Image.open(output/name) as decoded:
   decoded.load();assert decoded.size==(expected['width'],expected['height']) and decoded.mode=='L'
   plane=decoded.tobytes();readback[name]={'width':decoded.width,'height':decoded.height,'mode':decoded.mode,'planeSha256':H(plane),'byteLength':len(plane)}
   if name=='source.png':assert plane==pixels
   if name=='constant.png':assert plane==bytes([117])*(128*96)
   if name=='crop-translated.png':assert plane==translated.tobytes()
 tools=[]
 for name,path in [('PIL.Image',PIL.Image.__file__),('PIL._imaging',PIL._imaging.__file__)]:
  raw=Path(path).read_bytes();tools.append({'name':name,'sha256':H(raw),'byteLength':len(raw)})
 manifest={'schema':'forensics-pixel-corpus/v1','fixtures':rows,'lineage':lineage,'declaredBeforeEncoding':True,'declarationsSha256':H(declarations),'generatorSha256':H(Path(__file__).read_bytes()),'sourceRawPlaneSha256':H(pixels),'versions':{'python':platform.python_version(),'Pillow':PIL.__version__,'libjpeg':features.version('jpg')},'tools':tools,'readback':readback,'measurementImplementationImported':False,'GPUJobs':0,'fixtureConstructionOnly':True,'scientificLimit':truth['scientificLimit']}
 new_json(output/'manifest.json',manifest);print(json.dumps({'files':len(rows),'manifestSha256':H((output/'manifest.json').read_bytes()),'generatorSha256':manifest['generatorSha256'],'declarationsSha256':manifest['declarationsSha256']}))
if __name__=='__main__':main()
