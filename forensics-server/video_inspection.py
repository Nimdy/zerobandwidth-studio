"""Bounded exact presentation/cadence and native-byte equality observations.

No decoder, timestamp repair, detector, threshold or capture-clock inference.
Contract: docs/forensics/F7_2_VIDEO_INSPECTION_METHOD.md.
FFmpeg n6.1.1 fftools/ffmpeg_dec.c uses best-effort/extrapolated filter PTS;
ffprobe frame.pts is therefore retained separately and never filled by fallback.
Production measurement runs only in the existing Runner Python sandbox child.
"""
import copy,hashlib,json,os,pathlib,re,stat,sys,time
from fractions import Fraction
METHOD='video-inspection/v1'
SCHEMA='forensic-video-inspection/v1'
INPUT_SCHEMA='forensic-video-inspection-input/v1'
MAX_INPUT=128*1024**2
MAX_NATIVE=128*1024**2
MAX_PROBE=16*1024**2
MAX_PREVIEW=1024**2
MAX_PREVIEW_SIDE=512
MAX_REPORT=1024**2
LIMITS={'maxInputBytes':MAX_INPUT,'maxPixels':4194304,'minDimension':16,'maxDimension':4096,
 'maxSelectedFrames':16,'maxDecodedOrdinal':8191,'maxNativeBytes':MAX_NATIVE,'maxProbePackets':16384,
 'maxProbeFrameRecords':16384,'maxProbeBytes':MAX_PROBE,'maxReportBytes':MAX_REPORT,'maxPreviewBytes':MAX_PREVIEW,'maxPreviewLongSide':MAX_PREVIEW_SIDE}
FORMATS={'gray':(8,1,1,1),'gray16le':(16,1,1,2),'gray16be':(16,1,1,2),
 'rgb24':(8,3,1,1),'rgba':(8,4,1,1),'rgb48le':(16,3,1,2),'rgb48be':(16,3,1,2),
 'rgba64le':(16,4,1,2),'rgba64be':(16,4,1,2),'yuv420p':(8,1,2,1),'yuvj420p':(8,1,2,1),
 'yuv420p10le':(10,1,2,2),'yuv422p':(8,1,3,1),'yuvj422p':(8,1,3,1),'yuv422p10le':(10,1,3,2),
 'yuv444p':(8,1,4,1),'yuvj444p':(8,1,4,1),'yuv444p10le':(10,1,4,2)}
PICTURES=('I','P','B','S','SI','SP','BI','?')
MISSING_PTS='FFprobe frame.pts is unavailable; no fallback timestamp is substituted.'
CONVERSION=['software decode','full native raw planes; no autorotation/no resize/no color conversion']
META_KEYS=('schema','input','policy','sourceEncoding','decoder','nativeLayout','retained','coverage','frames','selection','previews')
FRAME_KEYS=('outputOrdinal','selectedIndex','rawPts','bestEffortTimestamp','pktDts','filterPts','pictureType','keyFrame','basename','outputSha256','rawByteLength')
LIMITATIONS=[
 'Only the selected contiguous interval is measured; a bounded prefix is decoded sequentially from source start solely to establish absolute output ordinals and timestamp context. Other frames are not represented as selected evidence.',
 'Source-relative presentation time subtracts source frame zero raw PTS only when both raw PTS exist. It is not capture time; missing timestamps never receive an inferred clock.',
 'PNG previews are separate RGB24 display derivatives: fit within512 pixels with bilinear downscaling, no upscaling, square pixels, no autorotation. Colour/range defaults and alpha dropping can differ from source display. Measurements use full native bytes only.',
 'Batch preview raw-image input uses an artificial one-frame-per-second sequence solely to enumerate files. That artificial display clock is never used as source timestamp evidence.',
 'Output ordinals are decoder/filter output order, not observed bitstream decode order. Rows are never sorted to conceal repeated or decreasing PTS.',
 'Primary timing uses only retained FFprobe frame.pts. Best-effort, packet-DTS and FFmpeg filter timestamps are separate observations and never substitute for unavailable primary PTS.',
 'Decoder/demuxer timestamps are not authenticated physical capture times or proof of unmodified container timing. Legitimate variable frame rate and codec reordering are possible.',
 'Large, zero or decreasing intervals do not identify missing, deleted, inserted or manipulated frames. All such interpretations remain UNKNOWN.',
 'Equal full native decoded bytes can describe a legitimate static image or frozen scene. They do not prove insertion or duplicated evidence; encoded bytes and perceptual equivalence are different domains.',
 'No confidence score, calibrated detection threshold, authenticity conclusion or population rate is produced.',
]
class TimingError(ValueError):
 def __init__(self,code,message):super().__init__(message);self.code=code

def require(ok,message,code='timing-input'):
 if not ok:raise TimingError(code,message)
def closed(value,keys,what):
 require(type(value)is dict and set(value)==set(keys),what+' has missing or unknown fields');return value
def integer(value,low,high):
 require(type(value)is int and low<=value<=high,'Integer exceeds fixed timing bounds');return value
def sha(value):
 require(type(value)is str and re.fullmatch('[0-9a-f]{64}',value) is not None,'Missing exact SHA-256');return value
def declaration(value):
 if value is None or value=='':return None
 if type(value)is int:value=str(value)
 require(type(value)is str and len(value)<=4096 and not any(ord(x)<32 for x in value),'Invalid bounded declaration');return value
def tick(value):
 if value is None or value in ('N/A','NOPTS'):return None
 if type(value)is int:value=str(value)
 require(type(value)is str and re.fullmatch('-?(0|[1-9][0-9]{0,18})',value) is not None and value!='-0','Invalid integer timestamp')
 require(-(2**63)<=int(value)<2**63,'Timestamp outside signed 64-bit range');return value
def rational(value):return {'numerator':str(value.numerator),'denominator':str(value.denominator)}
def parse_rational(value,positive=False):
 closed(value,('numerator','denominator'),'Rational')
 for key in ('numerator','denominator'):
  require(type(value[key])is str and re.fullmatch('-?(0|[1-9][0-9]{0,95})',value[key]) is not None and value[key]!='-0','Invalid rational integer')
 require(int(value['denominator'])>0,'Nonpositive rational denominator')
 result=Fraction(int(value['numerator']),int(value['denominator']));require(rational(result)==value,'Rational is not reduced')
 if positive:require(0<result.numerator<=2147483647 and result.denominator<=2147483647,'Invalid stream time base')
 return result

def validate_policy(policy):
 closed(policy,('version','streamIndex','startOrdinal','frameCount'),'Timing policy');require(policy['version']==METHOD,'Unknown timing version')
 integer(policy['streamIndex'],0,31);integer(policy['startOrdinal'],0,8190);integer(policy['frameCount'],2,16)
 require(policy['startOrdinal']+policy['frameCount']<=8192,'Selected end exceeds decoded ordinal8191');return policy

def source_record():
 path=pathlib.Path(__file__).resolve();raw=path.read_bytes();return {'path':str(path),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
def derive_tool(template,script_record):
 require(script_record==source_record(),'Timing tool source differs from owned implementation')
 require(type(template)is dict and all(k in template for k in ('executable','readFiles','readDirs')),'Missing pinned Python template')
 excluded={template[k]['path'] for k in ('script','library') if isinstance(template.get(k),dict)}
 tool={key:copy.deepcopy(template[key]) for key in ('executable','readDirs')}
 for key in ('readFiles','directoryFiles'):
  if key in template:tool[key]=[copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
 tool['script']=dict(script_record);tool['versionOutput']=METHOD+'; owned stdlib-only timing/native-byte observations';return tool

def native_size(fmt,w,h):
 require(fmt in FORMATS,'Unsupported native byte layout','timing-format');_,channels,layout,width=FORMATS[fmt]
 if layout==1:return w*h*channels*width
 chroma=((w+1)//2)*((h+1)//2) if layout==2 else ((w+1)//2)*h if layout==3 else w*h
 return (w*h+2*chroma)*width

def retained_record(path,raw):return {'basename':pathlib.Path(path).name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
def json_value(raw):
 require(len(raw)<=MAX_PROBE,'Retained parser output exceeds16MiB','timing-probe-limit')
 return json.loads(raw.decode('utf8'),parse_int=lambda s:int(s) if abs(int(s))<=9007199254740991 else s,parse_constant=lambda _:require(False,'Non-finite parser output'))

def preview_dimensions(w,h):
 integer(w,16,4096);integer(h,16,4096);side=max(w,h);scale=min(side,MAX_PREVIEW_SIDE)
 return max(1,w*scale//side),max(1,h*scale//side)

def inspect_png(data):
 require(type(data)is bytes and 45<=len(data)<=MAX_PREVIEW,'Preview is not a bounded PNG','inspection-preview')
 require(data[:8]==b'\x89PNG\r\n\x1a\n' and data[8:16]==b'\0\0\0\rIHDR','Preview PNG signature/IHDR differ','inspection-preview')
 w=int.from_bytes(data[16:20],'big');h=int.from_bytes(data[20:24],'big')
 require(1<=w<=MAX_PREVIEW_SIDE and 1<=h<=MAX_PREVIEW_SIDE and data[24:29]==bytes([8,2,0,0,0]),'Preview must be noninterlaced RGB8 PNG within512','inspection-preview')
 require(data[-12:]==b'\0\0\0\0IEND\xaeB`\x82','Preview PNG end marker differs','inspection-preview')
 return {'width':w,'height':h}

def make_previews(policy,w,h,raw_hashes,preview_hashes,ffmpeg_sha):
 require(len(preview_hashes)==len(raw_hashes)==policy['frameCount'],'Preview coverage must match every selected native frame','inspection-preview')
 target=preview_dimensions(w,h);result=[]
 for i,(native,png) in enumerate(zip(raw_hashes,preview_hashes)):
  closed(png,('basename','sha256','byteLength','width','height'),'Preview output')
  require(png['basename']=='preview-%03d.png'%i and (png['width'],png['height'])==target,'Preview ordinal/geometry differs from fixed conversion','inspection-preview')
  sha(png['sha256']);integer(png['byteLength'],45,MAX_PREVIEW)
  result.append({'outputOrdinal':policy['startOrdinal']+i,'selectedIndex':i,'nativeSha256':native['sha256'],'basename':png['basename'],'sha256':png['sha256'],'byteLength':png['byteLength'],'width':target[0],'height':target[1],'conversion':'ffmpeg-native-to-rgb24-png/v1','ffmpegSha256':ffmpeg_sha,'displayOnly':True})
 return result

def metadata_from_observations(source,policy,header,probe,log,decoder,retained,raw_hashes,preview_hashes):
 """Exact F3-style joins; source streams and frame observations remain distinct."""
 validate_policy(policy);closed(source,('evidenceId','sha256','byteLength'),'Source');sha(source['sha256']);integer(source['byteLength'],0,MAX_INPUT)
 require(type(source['evidenceId'])is str and re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',source['evidenceId']) is not None,'Invalid source evidence UUID')
 require(type(header)is dict and type(header.get('streams'))is list,'Missing stream metadata')
 streams=[s for s in header['streams'] if type(s)is dict and s.get('index')==policy['streamIndex'] and s.get('codec_type')=='video'];require(len(streams)==1,'Actual absolute selected stream is not one video stream','timing-stream')
 stream=streams[0];w=integer(stream.get('width'),16,4096);h=integer(stream.get('height'),16,4096);require(w*h<=LIMITS['maxPixels'],'Native image exceeds four megapixels','timing-pixel-limit')
 fmt=stream.get('pix_fmt');size=native_size(fmt,w,h);require(size*policy['frameCount']<=MAX_NATIVE,'Selected native frames exceed128MiB','timing-native-limit')
 tb=Fraction(stream.get('time_base','0'));parse_rational(rational(tb),True)
 closed(decoder,('ffmpegSha256','ffprobeSha256','order','decodeOrder','conversionPath'),'Decoder identity');sha(decoder['ffmpegSha256']);sha(decoder['ffprobeSha256'])
 require(decoder['order']=='decoder-output-frame-order' and decoder['decodeOrder']=='UNKNOWN' and decoder['conversionPath']==CONVERSION,'Decoder convention changed')
 closed(retained,('header','frameProbe','decoderLog'),'Retained observations')
 for record in retained.values():
  closed(record,('basename','sha256','byteLength'),'Retained file');sha(record['sha256']);integer(record['byteLength'],0,MAX_PROBE)
  require(type(record['basename'])is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,180}',record['basename']) is not None and '..' not in record['basename'],'Unsafe retained filename')
 require(type(probe)is dict and type(probe.get('frames'))is list and len(probe['frames'])<=16384,'Frame probe exceeds16384 records','timing-probe-limit')
 records=probe['frames'];require(all(type(v)is dict and v.get('media_type')=='video' and v.get('stream_index')==policy['streamIndex'] for v in records),'Frame probe contains another stream')
 require(type(log)is str and len(log.encode('utf8'))<=MAX_PROBE,'Decoder log exceeds16MiB')
 match=re.search(r'config in time_base:\s*(\d+)/(\d+)',log);require(match is not None and Fraction(int(match[1]),int(match[2]))==tb,'Filter and stream time bases differ','timing-timebase')
 observed={}
 for line in log.splitlines():
  match=re.search(r'\bn:\s*(\d+)\s+pts:\s*(NOPTS|N/A|-?\d+).*?\bfmt:(\S+).*?\bs:(\d+)x(\d+).*?\biskey:(\d)\s+type:(\S+)',line)
  if not match:continue
  n,pts,pf,fw,fh,key,picture=match.groups();n=int(n);require(n not in observed and n<16384,'Duplicate or excessive filter output ordinal','timing-frame-limit')
  observed[n]=(tick(pts),pf,int(fw),int(fh),key,picture)
 first=policy['startOrdinal'];end=first+policy['frameCount']
 require(set(observed)==set(range(end)),'Decoder capture prefix must end exactly at the requested last ordinal','inspection-prefix-bound')
 require(len(records)>max(observed),'Probe cannot join the complete observed decoding prefix','inspection-prefix-join')
 for n,(filter_pts,pf,fw,fh,key,picture) in observed.items():
  require((pf,fw,fh)==(fmt,w,h),'Fixed native layout changed inside the absolute decoding prefix','inspection-prefix-layout')
  row=records[n];best=tick(row.get('best_effort_timestamp'))
  require((row.get('pix_fmt'),row.get('width'),row.get('height'),row.get('pict_type','?'),str(row.get('key_frame')))==(pf,fw,fh,picture,key),'Probe/filter signatures differ in the absolute decoding prefix','inspection-prefix-join')
  require(best is None or filter_pts==best,'Probe/filter best-effort timing differs in the absolute decoding prefix','inspection-prefix-join')
 require(len(records)>=end and len(raw_hashes)==policy['frameCount'],'Requested contiguous interval is unavailable','timing-incomplete-window')
 frames=[]
 for i,n in enumerate(range(first,end)):
  require(n in observed,'Requested filter ordinal is unavailable','timing-incomplete-window');row=records[n];fpts,pf,fw,fh,key,picture=observed[n]
  require((pf,fw,fh)==(fmt,w,h) and (row.get('pix_fmt'),row.get('width'),row.get('height'))==(fmt,w,h),'Native geometry/format changed or probe join differs','timing-native-join')
  require(row.get('pict_type','?')==picture and row.get('key_frame') in (0,1) and str(row['key_frame'])==key and picture in PICTURES,'Probe/filter picture metadata differs','timing-frame-join')
  pts=tick(row.get('pts'));best=tick(row.get('best_effort_timestamp'));dts=tick(row.get('pkt_dts'))
  require(best is None or fpts==best,'Probe best-effort and filter PTS differ','timing-frame-join')
  record=raw_hashes[i];require(record['basename']=='frame-%03d.raw'%i and record['byteLength']==size,'Native raw output identity differs','timing-native-join');sha(record['sha256'])
  frames.append({'outputOrdinal':n,'selectedIndex':i,'rawPts':pts,'bestEffortTimestamp':best,'pktDts':dts,'filterPts':fpts,'pictureType':picture,'keyFrame':key=='1','basename':record['basename'],'outputSha256':record['sha256'],'rawByteLength':size})
 encoding={key:declaration(value) for key,value in (('formatName',header.get('format',{}).get('format_name')),('codecName',stream.get('codec_name')),('codecLongName',stream.get('codec_long_name')),('pixelFormatDeclaration',fmt),('rFrameRate',stream.get('r_frame_rate')),('avgFrameRate',stream.get('avg_frame_rate')),('startPts',stream.get('start_pts')),('durationTs',stream.get('duration_ts')),('nbFrames',stream.get('nb_frames')))};encoding['timeBase']=rational(tb)
 return {'schema':INPUT_SCHEMA,'input':dict(source),'policy':dict(policy),'sourceEncoding':encoding,'decoder':copy.deepcopy(decoder),'nativeLayout':{'nativePixelFormat':fmt,'bitDepth':FORMATS[fmt][0],'width':w,'height':h,'rawByteLengthPerFrame':size},'retained':copy.deepcopy(retained),'coverage':{'requestedStartOrdinal':first,'requestedFrameCount':policy['frameCount'],'observedFrameCount':len(frames),'firstOrdinal':first,'lastOrdinal':end-1,'contiguous':True,'selectionComplete':True,'probePacketLimit':16384,'probeFrameRecords':len(records),'decodedPrefixLastOrdinal':max(observed),'outsideInterval':'uninspected','sourceEndOfStream':'UNKNOWN','stopReason':'requested-count'},'frames':frames,'selection':{'coordinate':'absolute-decoder-output-ordinal','strategy':'sequential-from-source-start-no-seek','requestedStartOrdinal':first,'requestedFrameCount':policy['frameCount'],'actualFirstOrdinal':first,'actualLastOrdinal':end-1,'decodedPrefixFirstOrdinal':0,'absoluteOrdinalBasis':'continuous-decoder-output-from-source-start','sourceFirstRawPts':tick(records[0].get('pts')),'captureTime':'UNKNOWN','timestampOrder':'preserved-not-sorted'},'previews':make_previews(policy,w,h,raw_hashes,preview_hashes,decoder['ffmpegSha256'])}

def summarize(frames,timebase):
 intervals=[];counts={};missing=[];pts_groups={};decreasing=[];values=[]
 for frame in frames:
  pts=frame['rawPts'];n=frame['outputOrdinal']
  if pts is None:missing.append(n)
  else:pts_groups.setdefault(pts,[]).append(n)
 for left,right in zip(frames,frames[1:]):
  a=left['rawPts'];b=right['rawPts'];delta=None if a is None or b is None else (int(b)-int(a))*timebase
  cls='UNKNOWN' if delta is None else 'POSITIVE' if delta>0 else 'ZERO' if delta==0 else 'NEGATIVE'
  pair={'fromOrdinal':left['outputOrdinal'],'toOrdinal':right['outputOrdinal'],'deltaSeconds':None if delta is None else rational(delta),'classification':cls,'sameNativeBytes':left['outputSha256']==right['outputSha256'],'samePrimaryPTS':None if delta is None else a==b};intervals.append(pair)
  if delta is not None:counts[delta]=counts.get(delta,0)+1;values.append(delta)
  if cls=='NEGATIVE':decreasing.append([left['outputOrdinal'],right['outputOrdinal']])
 mean=sum(values,Fraction(0))/len(values) if values else None
 summary={'status':'COMPLETE' if len(values)==len(intervals) else 'PARTIAL' if values else 'NOT_APPLICABLE','eligiblePairs':len(values),'unavailablePairs':len(intervals)-len(values),'histogram':[{'deltaSeconds':rational(key),'count':count} for key,count in sorted(counts.items())],'minimumSeconds':rational(min(values)) if values else None,'maximumSeconds':rational(max(values)) if values else None,'meanSeconds':rational(mean) if mean is not None else None,'populationVarianceSecondsSquared':rational(sum((v-mean)**2 for v in values)/len(values)) if values else None,'missingPTSOrdinals':missing,'repeatedPTSGroups':[v for v in pts_groups.values() if len(v)>1],'decreasingPairs':decreasing}
 return intervals,summary

def build_report(metadata,raws,method_sha,check=lambda:None):
 closed(metadata,META_KEYS,'Timing metadata');require(metadata['schema']==INPUT_SCHEMA,'Unknown timing input');validate_policy(metadata['policy']);sha(method_sha)
 frames=copy.deepcopy(metadata['frames']);require(len(frames)==metadata['policy']['frameCount']==len(raws),'Selected raw frame count differs')
 tb=parse_rational(metadata['sourceEncoding']['timeBase'],True);groups={}
 for i,(frame,data) in enumerate(zip(frames,raws)):
  check();closed(frame,FRAME_KEYS,'Native observation');require(type(data)is bytes and len(data)==frame['rawByteLength'] and hashlib.sha256(data).hexdigest()==frame['outputSha256'],'Native raw SHA/length mismatch','timing-native-identity')
  require(frame['selectedIndex']==i and frame['outputOrdinal']==metadata['policy']['startOrdinal']+i,'Selected ordinal mismatch');pts=tick(frame['rawPts'])
  group=groups.setdefault(frame['outputSha256'],[])
  if group:require(data==raws[group[0]],'SHA collision is not full-byte equality','timing-native-identity')
  origin=tick(metadata['selection']['sourceFirstRawPts'])
  frame['sourceRelativeTime']=rational((int(pts)-int(origin))*tb) if pts is not None and origin is not None else None
  group.append(i);frame.update(presentationTime=rational(int(pts)*tb) if pts is not None else None,timestampStatus='AVAILABLE' if pts is not None else 'UNKNOWN',timestampReason=None if pts is not None else MISSING_PTS)
 intervals,summary=summarize(frames,tb)
 report={key:copy.deepcopy(metadata[key]) for key in META_KEYS if key!='schema'}
 report.update(schema=SCHEMA,method=METHOD,methodSourceSha256=method_sha,frames=frames,adjacentIntervals=intervals,cadenceSummary=summary,duplicateGroups=[{'nativeSha256':key,'ordinals':[frames[i]['outputOrdinal'] for i in indices]} for key,indices in groups.items() if len(indices)>1],inferences={k:'UNKNOWN' for k in ('deletedFrames','insertedFrames','tampering','captureTime','decodeOrder')},limits=dict(LIMITS),limitations=list(LIMITATIONS))
 return report

def read_unchanged(path,maximum,check):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
 try:
  before=os.fstat(fd);require(stat.S_ISREG(before.st_mode) and 0<=before.st_size<=maximum,'Input is not a bounded regular file')
  chunks=[];count=0
  while True:
   check();block=os.read(fd,min(1024*1024,maximum+1-count))
   if not block:break
   chunks.append(block);count+=len(block);require(count<=maximum,'Input grew beyond bound')
  after=os.fstat(fd);require((before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns) and count==before.st_size,'Input changed during read')
  return b''.join(chunks)
 finally:os.close(fd)

def encoded_report(value):
 raw=(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)+'\n').encode();require(len(raw)<=MAX_REPORT,'Timing report exceeds1MiB','timing-report-limit');return raw

def main():
 try:
  require(len(sys.argv)>=9,'Expected metadata, three retained observations and selected native files')
  deadline=time.monotonic()+120
  def check():require(time.monotonic()<=deadline,'Timing child exceeded wall budget','timing-timeout')
  metadata=json_value(read_unchanged(sys.argv[1],MAX_REPORT,check));closed(metadata,META_KEYS,'Timing input')
  retained_raw=[read_unchanged(path,MAX_PROBE,check) for path in sys.argv[2:5]]
  names=('header','frameProbe','decoderLog');actual={name:retained_record(path,raw) for name,path,raw in zip(names,sys.argv[2:5],retained_raw)}
  require(actual==metadata['retained'],'Retained parser/log identity differs','timing-retained-identity')
  count=metadata['policy']['frameCount'];require(len(sys.argv)==5+2*count,'Wrong exact selected native/preview inputs');integer(count,2,16)
  per_frame=integer(metadata['nativeLayout']['rawByteLengthPerFrame'],1,MAX_NATIVE);require(per_frame*count<=MAX_NATIVE,'Aggregate declared native inputs exceed128MiB')
  raws=[read_unchanged(path,per_frame,check) for path in sys.argv[5:5+count]];require(sum(map(len,raws))<=MAX_NATIVE,'Aggregate native inputs exceed128MiB')
  hashes=[retained_record(path,raw) for path,raw in zip(sys.argv[5:5+count],raws)]
  pngs=[read_unchanged(path,MAX_PREVIEW,check) for path in sys.argv[5+count:]]
  preview_hashes=[{**retained_record(path,raw),**inspect_png(raw)} for path,raw in zip(sys.argv[5+count:],pngs)]
  observed=metadata_from_observations(metadata['input'],metadata['policy'],json_value(retained_raw[0]),json_value(retained_raw[1]),retained_raw[2].decode('utf8',errors='replace'),metadata['decoder'],actual,hashes,preview_hashes)
  require(observed==metadata,'Metadata differs from retained exact probe/filter/native observations','timing-observation-identity')
  report=build_report(metadata,raws,source_record()['sha256'],check);check();sys.stdout.buffer.write(encoded_report(report))
 except (TimingError,OSError,ValueError,KeyError,TypeError,ZeroDivisionError) as error:
  print(json.dumps({'code':getattr(error,'code','timing-child-failed'),'message':str(error)[:1000]},sort_keys=True),file=sys.stderr);raise SystemExit(2)
if __name__=='__main__':main()
