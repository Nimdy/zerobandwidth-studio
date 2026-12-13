"""One frozen seven-control F7.2 construction; isolated DGX, pinned CPU tools.

The numbered gray-plane oracle is saved BEFORE encoding. No analysis module,
package installation, GPU, production path or model is used.
"""
import argparse,hashlib,json,os,pathlib,subprocess
from fractions import Fraction
FFMPEG_SHA='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88'
FFPROBE_SHA='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c'
GLYPHS={
 '0':('111','101','101','101','111'),'1':('010','110','010','010','111'),
 '2':('111','001','111','100','111'),'3':('111','001','111','001','111'),
 '4':('101','101','111','001','001'),'5':('111','100','111','001','111'),
 '6':('111','100','111','101','111'),'7':('111','001','010','010','010'),
 '8':('111','101','111','101','111'),'9':('111','101','111','001','111')}
def H(path):return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
def gray_frame(ordinal,derivative=False):
 """Independent owned pixels, including unique identities beyond byte value255."""
 width,height=96,64;plane=bytearray(48+12*((x//12+y//8)%2) for y in range(height) for x in range(width))
 def box(x0,y0,w,h,value):
  for y in range(y0,y0+h):plane[y*width+x0:y*width+x0+w]=bytes([value])*w
 box(4,2,88,18,20)
 for digit,char in enumerate(f'{ordinal:03d}'):
  for y,row in enumerate(GLYPHS[char]):
   for x,bit in enumerate(row):
    if bit=='1':box(8+digit*10+x*2,5+y*2,2,2,235)
 box(4,23,2,14,128);box(82,23,2,14,128)
 for bit in range(9):box(8+bit*8,24,6,12,235 if ordinal&(1<<(8-bit)) else 16)
 box(4+(ordinal*7)%84,44,6,8,200);box(4,56,88,4,32+ordinal%192)
 if derivative:
  for index in range(38*width,len(plane)):plane[index]+=12
 return bytes(plane)
def pts_ticks(formula,ordinal):
 if formula=='ordinal':return ordinal
 if formula=='ordinal+floor(ordinal/3)':return ordinal+ordinal//3
 if formula=='ordinal+50':return ordinal+50
 raise ValueError('Unfrozen timestamp formula')
def main():
 ap=argparse.ArgumentParser();ap.add_argument('--output',type=pathlib.Path,required=True);ap.add_argument('--truth',type=pathlib.Path,required=True);ap.add_argument('--ffmpeg',type=pathlib.Path,default=pathlib.Path('/usr/bin/ffmpeg'));ap.add_argument('--ffprobe',type=pathlib.Path,default=pathlib.Path('/usr/bin/ffprobe'));args=ap.parse_args()
 assert os.environ.get('ZB_CPU_DEVICE_FENCE')=='landlock-device-tools/v2'
 assert H(args.ffmpeg)==FFMPEG_SHA and H(args.ffprobe)==FFPROBE_SHA
 truth=json.loads(args.truth.read_text());assert truth['schema']=='forensics-video-inspection-construction-truth/v1' and truth['declaredBeforeEncoding'] is True and truth['dimensions']==[96,64] and truth['frameCount']==384 and len(truth['controls'])==7
 assert args.output.name=='corpus' and 'forensics-f7-2-investigator-timeline-20261026' in args.output.parts and args.output.parent.resolve(strict=True)==args.output.parent
 args.output.mkdir(mode=0o700,exist_ok=False);sources=args.output/'construction';sources.mkdir();commands=[]
 raw=[gray_frame(i) for i in range(384)];derivative=[gray_frame(i,True) for i in range(384)];assert len(set(raw))==384 and all(a!=b for a,b in zip(raw,derivative))
 oracle={'schema':'forensics-video-inspection-independent-gray-oracle/v1','recipe':truth['rawFrameRecipe'],'dimensions':[96,64],'nativePixelFormat':'gray','byteLengthPerFrame':6144,'frames':[{'ordinal':i,'label':f'{i:03d}','baseSHA256':hashlib.sha256(raw[i]).hexdigest(),'derivativeSHA256':hashlib.sha256(derivative[i]).hexdigest()}for i in range(384)]}
 # This oracle precedes every encoder/probe invocation and never uses method outputs.
 (sources/'DECLARED_FRAME_ORACLE.json').write_text(json.dumps(oracle,indent=2,sort_keys=True)+'\n');source=sources/'numbered-gray.raw';source.write_bytes(b''.join(raw));derived=sources/'derivative-gray.raw';derived.write_bytes(b''.join(derivative))
 def run(argv):
  result=subprocess.run([str(v) for v in argv],capture_output=True,check=False,timeout=60)
  commands.append({'argv':[str(v) for v in argv],'returnCode':result.returncode,'stdoutSha256':hashlib.sha256(result.stdout).hexdigest(),'stderrSha256':hashlib.sha256(result.stderr).hexdigest()});prefix=sources/('command-%02d'%len(commands));prefix.with_suffix('.stdout').write_bytes(result.stdout);prefix.with_suffix('.stderr').write_bytes(result.stderr)
  if result.returncode:raise RuntimeError('Frozen construction failed; no alternate encoder: '+result.stderr.decode(errors='replace')[-2000:])
  return result.stdout
 common=[args.ffmpeg,'-nostdin','-hide_banner','-y','-v','error','-threads','1','-filter_threads','1','-filter_complex_threads','1']
 inputraw=['-f','rawvideo','-pixel_format','gray','-video_size','96x64','-framerate','25','-i']
 lossless=['-an','-sn','-dn','-frames:v','384','-fps_mode','passthrough','-c:v','ffv1','-level','3','-g','32','-threads:v','1','-pix_fmt','+gray','-fflags','+bitexact','-flags:v','+bitexact']
 run([*common,*inputraw,source,*lossless,args.output/'long-cfr.mkv'])
 run([*common,*inputraw,derived,*lossless,args.output/'known-derivative.mkv'])
 for name,expression in [('long-vfr.mkv','N+floor(N/3)'),('offset-cfr.mkv','N+50')]:run([*common,'-i',args.output/'long-cfr.mkv','-vf','settb=1/25,setpts='+expression,'-enc_time_base','1:25',*lossless,args.output/name])
 run([*common,'-i',args.output/'long-cfr.mkv','-an','-sn','-dn','-frames:v','384','-fps_mode','passthrough','-c:v','libx264','-threads:v','1','-pix_fmt','yuv420p','-crf','18','-bf','2','-g','32','-x264-params','threads=1:scenecut=0:b-adapt=0:keyint=32:min-keyint=32','-fflags','+bitexact','-flags:v','+bitexact',args.output/'long-bframes.mp4'])
 run([*common,'-i',args.output/'long-bframes.mp4','-map','0:v:0','-c:v','copy','-bsf:v','h264_mp4toannexb','-f','h264',args.output/'long-no-pts.h264'])
 (args.output/'malformed.bin').write_bytes(b'F7.2 fixed non-video control\x00\xff\x01')
 fixtures=[];lineage={};readback={}
 for name,expected in truth['controls'].items():
  path=args.output/name;fixtures.append({'basename':name,'sha256':H(path),'byteLength':path.stat().st_size});assert path.stat().st_size<=truth['limits']['maximumOneEncodedFileBytes']
  lineage[name]={'constructionTruthSHA256':H(args.truth),'parentSHA256':H(args.output/expected['parent']) if 'parent'in expected else None,'operation':expected['kind']}
  if name=='malformed.bin':continue
  data=json.loads(run([args.ffprobe,'-v','error','-threads','1','-select_streams','v:0','-show_frames','-show_streams','-show_entries','frame=stream_index,pts,best_effort_timestamp,pkt_dts,pict_type,key_frame,width,height,pix_fmt:stream=index,time_base,codec_name,pix_fmt','-of','json',path]));frames=data['frames'];assert len(frames)==384 and all((v['width'],v['height'])==(96,64) for v in frames)
  tb=Fraction(data['streams'][0]['time_base']);primary=[None if 'pts'not in f else str(f['pts'])for f in frames]
  if 'ptsFormulaBaseTicks'in expected:assert [None if v is None else int(v)*tb for v in primary]==[Fraction(pts_ticks(expected['ptsFormulaBaseTicks'],i),25)for i in range(384)],(name,'Timestamp construction differs from frozen formula')
  else:assert all(v is None for v in primary),(name,'Raw PTS unexpectedly available')
  if 'requiredPictureType'in expected:assert expected['requiredPictureType']in[f['pict_type']for f in frames]
  if 'requiredKeyframeOrdinals'in expected:assert [i for i,f in enumerate(frames)if f['key_frame']]==expected['requiredKeyframeOrdinals']
  pixelFormat=frames[0]['pix_fmt'];assert pixelFormat in ('gray','yuv420p') and all(f['pix_fmt']==pixelFormat for f in frames);size=6144 if pixelFormat=='gray' else 9216
  native=run([*common,'-i',path,'-map','0:v:0','-frames:v','384','-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+pixelFormat,'-f','rawvideo','pipe:1']);assert len(native)==384*size;pieces=[native[i*size:(i+1)*size]for i in range(384)];hashes=[hashlib.sha256(v).hexdigest()for v in pieces]
  independent=expected['nativeOracle']in('base-gray-construction','gray-construction-plus12-below-row38')
  if independent:assert pieces==(derivative if name=='known-derivative.mkv' else raw),(name,'Native bytes differ from independent owned gray oracle')
  readback[name]={'timeBase':{'numerator':str(tb.numerator),'denominator':str(tb.denominator)},'rawPTS':primary,'pictureTypes':[f['pict_type']for f in frames],'keyframeOrdinals':[i for i,f in enumerate(frames)if f['key_frame']],'nativePixelFormat':pixelFormat,'nativeFrameSHA256':hashes,'nativeRawByteLength':size,'independentGrayOracleMatch':independent,'identityBasis':expected['nativeOracle']}
 assert readback['long-no-pts.h264']['nativeFrameSHA256']==readback['long-bframes.mp4']['nativeFrameSHA256']
 assert sum(v['byteLength']for v in fixtures)<=truth['limits']['maximumEncodedMediaBytes']
 manifest={'schema':'forensics-video-inspection-fixture-manifest/v1','generatorSHA256':H(__file__),'constructionTruthSHA256':H(args.truth),'declaredBeforeEncoding':True,'fixtures':fixtures,'lineage':lineage,'independentGrayOracle':oracle,'independentGrayOracleSHA256':H(sources/'DECLARED_FRAME_ORACLE.json'),'toolIdentities':{'ffmpeg':{'sha256':FFMPEG_SHA,'byteLength':args.ffmpeg.stat().st_size},'ffprobe':{'sha256':FFPROBE_SHA,'byteLength':args.ffprobe.stat().st_size}},'commands':commands,'readback':readback,'limitations':truth['limitations']}
 for command in manifest['commands']:command['argv']=[arg.replace(str(args.output),'$FIXTURES').replace(str(args.ffmpeg),'$PINNED_FFMPEG').replace(str(args.ffprobe),'$PINNED_FFPROBE')for arg in command['argv']]
 (args.output/'manifest.json').write_text(json.dumps(manifest,indent=2,sort_keys=True)+'\n');(args.output/'DECLARED_EXPECTATIONS.json').write_bytes(args.truth.read_bytes());print(json.dumps({'fixtures':7,'framesPerVideo':384,'totalMediaBytes':sum(v['byteLength']for v in fixtures),'manifestSHA256':H(args.output/'manifest.json'),'independentOracleSavedBeforeEncoders':True,'measurementMethodImported':False,'GPUJobs':0,'installs':0}))
if __name__=='__main__':main()
