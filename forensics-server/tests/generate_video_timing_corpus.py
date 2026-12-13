"""One fixed eight-control construction with existing pinned native tools only.

Run only on isolated DGX after generator/truth SHA freeze. No measurement method
is imported. Numeric/duplicate truth is declared separately before construction.
"""
import argparse,hashlib,json,pathlib,subprocess,sys
from fractions import Fraction
FFMPEG_SHA='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88'
FFPROBE_SHA='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c'
def H(path):return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
def main():
 ap=argparse.ArgumentParser();ap.add_argument('--output',type=pathlib.Path,required=True);ap.add_argument('--truth',type=pathlib.Path,required=True);ap.add_argument('--ffmpeg',type=pathlib.Path,default=pathlib.Path('/usr/bin/ffmpeg'));ap.add_argument('--ffprobe',type=pathlib.Path,default=pathlib.Path('/usr/bin/ffprobe'));args=ap.parse_args()
 assert H(args.ffmpeg)==FFMPEG_SHA and H(args.ffprobe)==FFPROBE_SHA
 truth=json.loads(args.truth.read_text());assert truth['schema']=='forensics-video-timing-construction-truth/v1' and truth['declaredBeforeEncoding'] is True and len(truth['controls'])==8
 args.output.mkdir(mode=0o700,parents=True,exist_ok=False);sources=args.output/'construction';sources.mkdir();commands=[]
 def run(argv):
  result=subprocess.run([str(v) for v in argv],capture_output=True,check=False,timeout=45)
  commands.append({'argv':[str(v) for v in argv],'returnCode':result.returncode,'stdoutSha256':hashlib.sha256(result.stdout).hexdigest(),'stderrSha256':hashlib.sha256(result.stderr).hexdigest()})
  (sources/('command-%02d.stdout'%len(commands))).write_bytes(result.stdout);(sources/('command-%02d.stderr'%len(commands))).write_bytes(result.stderr)
  if result.returncode:raise RuntimeError('Frozen construction failed: '+str(argv)+' '+result.stderr.decode(errors='replace')[-2000:])
  return result.stdout
 raw=[]
 for label in range(8):raw.append(bytes((17+label*23+((x//8+y//8)%2)*7)%256 for y in range(48) for x in range(64)))
 source=sources/'unique-gray.raw';source.write_bytes(b''.join(raw));static=sources/'static-gray.raw';static.write_bytes(raw[0]*8)
 common=[args.ffmpeg,'-nostdin','-hide_banner','-y','-v','error','-threads','1','-filter_threads','1','-filter_complex_threads','1']
 inputraw=['-f','rawvideo','-pixel_format','gray','-video_size','64x48','-framerate','25','-i']
 lossless=['-an','-sn','-dn','-frames:v','8','-fps_mode','passthrough','-c:v','ffv1','-level','3','-threads:v','1','-pix_fmt','+gray','-fflags','+bitexact','-flags:v','+bitexact']
 run([*common,*inputraw,source,*lossless,args.output/'cfr.mkv'])
 run([*common,*inputraw,static,*lossless,args.output/'static.mkv'])
 def pts_filter(values):
  expr=str(values[-1])
  for i,value in reversed(list(enumerate(values[:-1]))):expr='if(eq(N\\,%d)\\,%d\\,%s)'%(i,value,expr)
  return 'settb=1/25,setpts='+expr
 for name in ('vfr.mkv','gap.mkv'):
  values=truth['controls'][name]['ptsBaseTicks']
  run([*common,'-i',args.output/'cfr.mkv','-vf',pts_filter(values),'-enc_time_base','1:25',*lossless,args.output/name])
 run([*common,'-i',args.output/'cfr.mkv','-vf','shuffleframes=0 1 1 2 3 3 4 5,setpts=N/(25*TB)','-enc_time_base','1:25',*lossless,args.output/'repeated.mkv'])
 run([*common,'-i',args.output/'cfr.mkv','-an','-sn','-dn','-frames:v','8','-fps_mode','passthrough','-c:v','libx264','-threads:v','1','-pix_fmt','yuv420p','-crf','18','-bf','2','-g','24','-x264-params','threads=1:scenecut=0:b-adapt=0:keyint=24:min-keyint=24','-fflags','+bitexact','-flags:v','+bitexact',args.output/'b-frames.mp4'])
 run([*common,'-i',args.output/'b-frames.mp4','-map','0:v:0','-c:v','copy','-bsf:v','h264_mp4toannexb','-f','h264',args.output/'no-pts.h264'])
 (args.output/'malformed.bin').write_bytes(b'F7.1 fixed non-video control\x00\xff\x01')
 readback={};lineage={};fixtures=[]
 for name,expected in truth['controls'].items():
  path=args.output/name;fixtures.append({'basename':name,'sha256':H(path),'byteLength':path.stat().st_size})
  lineage[name]={'constructionTruthSHA256':H(args.truth),'parentSHA256':H(args.output/expected['parent']) if 'parent'in expected else None,'operation':expected['kind']}
  if name=='malformed.bin':continue
  data=json.loads(run([args.ffprobe,'-v','error','-threads','1','-select_streams','v:0','-show_frames','-show_streams','-show_entries','frame=stream_index,pts,best_effort_timestamp,pict_type,width,height,pix_fmt:stream=index,time_base,codec_name,pix_fmt','-of','json',path]));frames=data['frames'];assert len(frames)==8
  tb=Fraction(data['streams'][0]['time_base']);primary=[None if 'pts' not in frame else str(frame['pts']) for frame in frames]
  if 'ptsBaseTicks'in expected:assert [Fraction(int(v))*tb if v is not None else None for v in primary]==[Fraction(v,25) for v in expected['ptsBaseTicks']],(name,'Emitted timestamps differ from frozen truth',primary,tb)
  else:assert name=='no-pts.h264' and all(v is None for v in primary),(name,'Timestamp-less control unexpectedly has raw PTS')
  if 'requiredPictureType'in expected:assert expected['requiredPictureType'] in [v['pict_type'] for v in frames]
  item={'timeBase':{'numerator':str(tb.numerator),'denominator':str(tb.denominator)},'rawPTS':primary,'pictureTypes':[v['pict_type'] for v in frames],'geometry':[[v['width'],v['height'],v['pix_fmt']]for v in frames]}
  if 'contentLabels'in expected:
   decoded=run([*common,'-i',path,'-map','0:v:0','-frames:v','8','-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+gray','-f','rawvideo','pipe:1']);assert len(decoded)==8*64*48
   pieces=[decoded[i*3072:(i+1)*3072]for i in range(8)];assert pieces==[raw[i]for i in expected['contentLabels']],(name,'Lossless bytes differ from independent raw construction')
   item['nativeFrameSHA256']=[hashlib.sha256(v).hexdigest()for v in pieces];item['independentRawConstructionBytesMatch']=True
  readback[name]=item
 manifest={'schema':'forensics-video-timing-fixture-manifest/v1','generatorSHA256':H(__file__),'constructionTruthSHA256':H(args.truth),'declaredBeforeEncoding':True,'fixtures':fixtures,'lineage':lineage,'toolIdentities':{'ffmpeg':{'sha256':FFMPEG_SHA,'byteLength':args.ffmpeg.stat().st_size},'ffprobe':{'sha256':FFPROBE_SHA,'byteLength':args.ffprobe.stat().st_size}},'commands':commands,'readback':readback,'readbackLimitation':'Pinned decoder readback checks emitted construction; arithmetic and original gray-plane byte expectations were frozen independently, not fitted to analysis results.'}
 # Portable argv has no task/host-specific source or output prefix.
 for command in manifest['commands']:
  command['argv']=[arg.replace(str(args.output),'$FIXTURES').replace(str(args.ffmpeg),'$PINNED_FFMPEG').replace(str(args.ffprobe),'$PINNED_FFPROBE')for arg in command['argv']]
 (args.output/'manifest.json').write_text(json.dumps(manifest,indent=2,sort_keys=True)+'\n');(args.output/'DECLARED_EXPECTATIONS.json').write_bytes(args.truth.read_bytes())
 print(json.dumps({'fixtures':8,'totalMediaBytes':sum(v['byteLength']for v in fixtures),'manifestSHA256':H(args.output/'manifest.json'),'measurementMethodImported':False,'GPUJobs':0,'installs':0}))
if __name__=='__main__':main()
