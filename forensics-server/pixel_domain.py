"""Owned bounded code-value diagnostics. Not a decoder or processing detector.

NIST centered/full-sum autocorrelation, extended to two non-wrapping image axes:
https://www.itl.nist.gov/div898/handbook/eda/section3/eda35c.htm
Exact conventions and public shape: docs/forensics/F6_2_PIXEL_METHOD.md.
Production measurement runs only as an existing Runner sandbox child.
"""
import copy
import hashlib
import json
import os
import pathlib
import re
import stat
import sys
import time

METHOD='pixel-domain/v1'
SCHEMA='forensic-pixel-domain/v1'
INPUT_SCHEMA='forensic-pixel-input/v1'
MAX_INPUT=32*1024**2
MAX_PIXELS=4194304
MAX_NATIVE=32*1024**2
MAX_REPORT=1024**2
MIN_DIMENSION=16
MAX_DIMENSION=4096
LAGS=(1,2,4,8)
COORDINATES='top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding'
NORMALIZATION='global-mean/full-plane-centered-sum/v1'
CONSTANT_REASON='Selected component has zero variance.'
LIMITS={'maxInputBytes':MAX_INPUT,'maxPixels':MAX_PIXELS,'minDimension':MIN_DIMENSION,
        'maxDimension':MAX_DIMENSION,'maxSelectedFrames':1,'maxDecodedOrdinal':255,
        'maxNativeBytes':MAX_NATIVE,'maxReportBytes':MAX_REPORT}
# Exact layouts already admitted by the native decoder. No decoder is imported.
FORMATS={'gray':(8,1,1,1),'gray16le':(16,1,1,2),'gray16be':(16,1,1,2),
 'rgb24':(8,3,1,1),'rgba':(8,4,1,1),'rgb48le':(16,3,1,2),'rgb48be':(16,3,1,2),
 'rgba64le':(16,4,1,2),'rgba64be':(16,4,1,2),'yuv420p':(8,1,2,1),
 'yuvj420p':(8,1,2,1),'yuv420p10le':(10,1,2,2),'yuv422p':(8,1,3,1),
 'yuvj422p':(8,1,3,1),'yuv422p10le':(10,1,3,2),'yuv444p':(8,1,4,1),
 'yuvj444p':(8,1,4,1),'yuv444p10le':(10,1,4,2)}
SUPPORTED=tuple(name for name,row in FORMATS.items() if row[0]==8)
COLOR_KEYS=('color_range','color_space','color_transfer','color_primaries','chroma_location')
ENCODING_KEYS=('formatName','codecName','codecLongName','pixelFormatDeclaration','bitsPerRawSampleDeclaration')
FRAME_KEYS=('sourceEvidenceId','streamIndex','decodedOrdinal','pts','timeBaseNumerator',
 'timeBaseDenominator','presentationTime','nativePixelFormat','bitDepth','width','height',
 'streamColorDeclarations','orientation','decoderBuild','conversionPath','outputSha256','rawByteLength','basename')
LIMITATIONS=[
 'Descriptive code-value observations only; resampling, interpolation kernel and manipulation remain UNKNOWN.',
 'Scene content, legitimate processing, framing and finite borders can change every measurement. No calibrated detector, confidence score or population rates.',
 'The selected native gray, Y or red component is measured without range expansion, transfer linearization, gamma correction or alpha compositing. Red is not luminance.',
 'Different component, native representation, dimensions, color range or transfer declarations are not interchangeable physical measurement domains; missing declarations stay unknown.',
 'Directional autocorrelation uses the global mean and full-plane centered sum; finite overlap is not pair-count compensated. No wrap, padding, detrending, window or confidence bands.',
 'A constant selected component has defined zero difference energy and undefined autocorrelation, reported NOT_APPLICABLE with null lag values.',
 'Only one explicitly selected native decoded ordinal is represented. Decode, encoding declarations and component extraction have separately recorded identities.',
]

class PixelError(ValueError):
 def __init__(self,code,message):super().__init__(message);self.code=code

def require(ok,message,code='pixel-input'):
 if not ok:raise PixelError(code,message)
def closed(value,keys,what):
 require(type(value)is dict and set(value)==set(keys),what+' has missing or unknown fields')
 return value
def integer(value,low,high):
 require(type(value)is int and low<=value<=high,'Integer exceeds the fixed pixel domain')
 return value
def sha(value):
 require(type(value)is str and re.fullmatch('[0-9a-f]{64}',value) is not None,'Missing exact SHA-256')
 return value
def uuid(value):
 require(type(value)is str and re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',value) is not None,'Invalid evidence UUID')
 return value
def text(value):
 require(value is None or type(value)is str and 0<len(value)<=4096 and not any(ord(c)<32 for c in value),'Invalid bounded declaration')
 return value
def source_record():
 path=pathlib.Path(__file__).resolve();raw=path.read_bytes()
 return {'path':str(path),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
def derive_tool(template,script_record):
 """Reuse the admitted Python/stdlib recipe, removing C2PA code and library."""
 require(script_record==source_record(),'Pixel tool script differs from owned source')
 require(type(template)is dict and all(k in template for k in ('executable','readFiles','readDirs')),'Missing pinned Python template')
 excluded={template[k]['path'] for k in ('script','library') if isinstance(template.get(k),dict)}
 tool={key:copy.deepcopy(template[key]) for key in ('executable','readDirs')}
 for key in ('readFiles','directoryFiles'):
  if key in template:tool[key]=[copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
 tool['script']=dict(script_record);tool['versionOutput']=METHOD+'; owned stdlib-only native-component diagnostics'
 return tool

def native_size(fmt,w,h):
 require(fmt in FORMATS,'Unknown native layout','pixel-format')
 _,channels,layout,byte_width=FORMATS[fmt]
 if layout==1:return w*h*channels*byte_width
 chroma=((w+1)//2)*((h+1)//2) if layout==2 else ((w+1)//2)*h if layout==3 else w*h
 return (w*h+2*chroma)*byte_width

def validate_metadata(value):
 closed(value,('schema','input','sourceEncoding','nativeFrame'),'Pixel child input')
 require(value['schema']==INPUT_SCHEMA,'Unknown pixel child input schema')
 source=closed(value['input'],('evidenceId','sha256','byteLength'),'Original input')
 uuid(source['evidenceId']);sha(source['sha256']);integer(source['byteLength'],0,MAX_INPUT)
 encoding=closed(value['sourceEncoding'],ENCODING_KEYS,'Source encoding')
 for item in encoding.values():text(item)
 frame=closed(value['nativeFrame'],FRAME_KEYS,'Native frame')
 require(frame['sourceEvidenceId']==source['evidenceId'],'Native frame belongs to another source')
 integer(frame['streamIndex'],0,31);integer(frame['decodedOrdinal'],0,255)
 for key in ('pts','timeBaseNumerator','timeBaseDenominator'):
  require(type(frame[key])is str and re.fullmatch('-?(0|[1-9][0-9]{0,39})',frame[key]) is not None and frame[key]!='-0','Invalid native rational identity')
 require(int(frame['timeBaseNumerator'])>0 and int(frame['timeBaseDenominator'])>0,'Native timebase must be positive')
 presentation=closed(frame['presentationTime'],('numerator','denominator'),'Presentation time')
 require(presentation=={'numerator':str(int(frame['pts'])*int(frame['timeBaseNumerator'])),'denominator':frame['timeBaseDenominator']},'Native presentation identity differs')
 w=integer(frame['width'],MIN_DIMENSION,MAX_DIMENSION);h=integer(frame['height'],MIN_DIMENSION,MAX_DIMENSION)
 require(w*h<=MAX_PIXELS,'Actual native plane exceeds four megapixels','pixel-limit')
 fmt=frame['nativePixelFormat'];require(type(fmt)is str and fmt in FORMATS,'Unsupported native layout','pixel-format')
 require(frame['bitDepth']==FORMATS[fmt][0] and type(frame['bitDepth'])is int,'Native bit depth differs from exact format')
 expected=native_size(fmt,w,h);require(frame['rawByteLength']==expected and type(frame['rawByteLength'])is int and expected<=MAX_NATIVE,'Native byte count differs from exact layout')
 color=closed(frame['streamColorDeclarations'],COLOR_KEYS,'Native color declarations')
 for item in color.values():text(item)
 orientation=closed(frame['orientation'],('autoRotation','streamSideDataDeclarations','perFrameOrientation'),'Native orientation')
 require(orientation['autoRotation'] is False and orientation['perFrameOrientation']=='unmeasured' and type(orientation['streamSideDataDeclarations'])is list,'Native orientation convention differs')
 require(frame['conversionPath']==['software decode','native '+fmt+' raw planes; no autorotation/no resize'],'Native conversion convention differs')
 sha(frame['decoderBuild']);sha(frame['outputSha256']);require(frame['basename']=='frame-000.raw','Native output basename differs')
 return value

def extract_plane(data,fmt,w,h):
 require(type(data)is bytes and len(data)==native_size(fmt,w,h),'Native bytes differ from the exact layout','pixel-native-identity')
 if FORMATS[fmt][0]!=8:return None,None
 channels=FORMATS[fmt][1]
 if channels>1:return data[::channels],'red'
 return data[:w*h],'Y' if fmt.startswith('yuv') else 'gray'

def measurements(plane,w,h,check=lambda:None):
 require(type(plane)is bytes and len(plane)==w*h and MIN_DIMENSION<=w<=MAX_DIMENSION and MIN_DIMENSION<=h<=MAX_DIMENSION and w*h<=MAX_PIXELS,'Invalid bounded unsigned analysis plane')
 n=len(plane);total=0;squares=0;minimum=255;maximum=0
 for i,p in enumerate(plane):
  if i%65536==0:check()
  total+=p;squares+=p*p;minimum=min(minimum,p);maximum=max(maximum,p)
 centered=n*squares-total*total;denominator=n*centered
 summary={'minimum':minimum,'maximum':maximum,'mean':total/n,'variance':centered/(n*n)}
 energies={};lags=[{'lag':lag} for lag in LAGS]
 for axis in ('horizontal','vertical'):
  for index,lag in enumerate(LAGS):
   check();columns=w-lag if axis=='horizontal' else w;rows=h if axis=='horizontal' else h-lag;stride=lag if axis=='horizontal' else lag*w
   pairs=rows*columns;products=0;left=0;right=0;difference=0
   if centered:
    for y in range(rows):
     if y%16==0:check()
     start=y*w
     for x in range(columns):
      a=plane[start+x];b=plane[start+x+stride];products+=a*b;left+=a;right+=b
      if lag==1:difference+=(b-a)*(b-a)
   if lag==1:
    energies[axis]={'pairCount':pairs,'sumSquaredDifference':str(difference),'meanSquaredDifference':difference/pairs,'normalizedMeanSquaredDifference':difference/(pairs*255*255)}
   numerator=n*n*products-n*total*(left+right)+pairs*total*total
   value=numerator/denominator if centered else None
   require(value is None or -1<=value<=1,'Autocorrelation arithmetic left its mathematical bound','pixel-arithmetic')
   lags[index][axis]={'pairCount':pairs,'value':value}
 return {'summary':summary,'energy':energies,'autocorrelation':{'status':'MEASUREMENT' if centered else 'NOT_APPLICABLE','reason':None if centered else CONSTANT_REASON,'normalization':NORMALIZATION,'lags':lags}}

def build_report(metadata,data,method_sha,check=lambda:None):
 validate_metadata(metadata);sha(method_sha);frame=metadata['nativeFrame'];w=frame['width'];h=frame['height'];fmt=frame['nativePixelFormat']
 require(len(data)==frame['rawByteLength'] and hashlib.sha256(data).hexdigest()==frame['outputSha256'],'Native frame bytes differ from its frozen identity','pixel-native-identity')
 result={'schema':SCHEMA,'method':METHOD,'applicability':'APPLICABLE','reason':None,
  'input':copy.deepcopy(metadata['input']),'methodSourceSha256':method_sha,'sourceEncoding':copy.deepcopy(metadata['sourceEncoding']),
  'nativeFrame':copy.deepcopy(frame),'analysisPlane':None,'metrics':None,
  'inference':{'resampling':'UNKNOWN','interpolationKernel':'UNKNOWN','manipulation':'UNKNOWN'},'limits':dict(LIMITS),'limitations':list(LIMITATIONS)}
 plane,component=extract_plane(data,fmt,w,h)
 if plane is None:
  result.update(applicability='NOT_APPLICABLE',reason='Native component bit depth '+str(frame['bitDepth'])+' is outside the 8-bit domain.')
  return result
 result['analysisPlane']={'component':component,'bitDepth':8,'width':w,'height':h,'sampleCount':w*h,
  'sha256':hashlib.sha256(plane).hexdigest(),'byteLength':len(plane),'sourceNativeSha256':frame['outputSha256'],
  'conversion':'native-component-extraction/v1','normalization':'unsigned-code-value/255','coordinates':COORDINATES}
 result['metrics']=measurements(plane,w,h,check)
 return result

def read_unchanged(path,maximum,check):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
 try:
  before=os.fstat(fd);require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=maximum,'Input is not a bounded independent regular leaf')
  parts=[];size=0
  while True:
   check();part=os.read(fd,min(1024**2,maximum+1-size))
   if not part:break
   parts.append(part);size+=len(part);require(size<=maximum,'Input grew beyond its byte budget')
  after=os.fstat(fd);current=os.stat(path,follow_symlinks=False);identity=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
  require(identity(before)==identity(after)==identity(current) and size==before.st_size,'Input changed during bounded read')
  return b''.join(parts)
 finally:os.close(fd)

def encoded_report(report):
 raw=(json.dumps(report,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n').encode()
 require(len(raw)<=MAX_REPORT,'Pixel report exceeds one MiB','pixel-report-limit')
 return raw

def main():
 try:
  require(len(sys.argv)==3,'Expected exact native raw and owned metadata inputs')
  deadline=time.monotonic()+120
  def check():require(time.monotonic()<=deadline,'Pixel child wall budget exceeded','pixel-timeout')
  raw_metadata=read_unchanged(sys.argv[2],MAX_REPORT,check)
  metadata=json.loads(raw_metadata.decode('utf8'),parse_constant=lambda _:require(False,'Non-finite child metadata'))
  validate_metadata(metadata);data=read_unchanged(sys.argv[1],MAX_NATIVE,check)
  result=build_report(metadata,data,source_record()['sha256'],check);check();sys.stdout.buffer.write(encoded_report(result))
 except (PixelError,OSError,ValueError,KeyError,TypeError) as error:
  print(json.dumps({'code':getattr(error,'code','pixel-child-failed'),'message':str(error)[:1000]},sort_keys=True),file=sys.stderr);raise SystemExit(2)
if __name__=='__main__':main()
