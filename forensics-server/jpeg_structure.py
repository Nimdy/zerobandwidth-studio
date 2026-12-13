"""Bounded JPEG marker observations, not a decoder or an authenticity test.

Syntax authority: ITU-T T.81 (1992), Annex B (markers, frame/scan headers,
DQT/DHT/DRI), https://www.w3.org/Graphics/JPEG/itu-t81.pdf . Quantization
values are read in wire zigzag order; no encoder quality setting is inferred.
This file is the owned stdlib-only child tool, run through Runner's existing
Landlock/seccomp/cgroup/rlimit process path. Never parse evidence in Service.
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

METHOD = 'jpeg-structure/v1'
SCHEMA = 'forensic-jpeg-structure/v1'
MAX_INPUT = 32 * 1024 ** 2
MAX_SEGMENTS = 2048
MAX_SCANS = 256
MAX_TABLES = 64
MAX_REPORT = 1024 ** 2
MAX_RESTART_SAMPLE = 64
LIMITS = {'maxInputBytes': MAX_INPUT, 'maxSegments': MAX_SEGMENTS, 'maxScans': MAX_SCANS,
          'maxTableDefinitions': MAX_TABLES, 'maxReportBytes': MAX_REPORT,
          'restartPositionSample': MAX_RESTART_SAMPLE}
ZIGZAG = (0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,
          35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63)
SOF = {0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf}
NAMES = {0xc0:'SOF0',0xc1:'SOF1',0xc2:'SOF2',0xc3:'SOF3',0xc5:'SOF5',0xc6:'SOF6',0xc7:'SOF7',
         0xc9:'SOF9',0xca:'SOF10',0xcb:'SOF11',0xcd:'SOF13',0xce:'SOF14',0xcf:'SOF15',
         0xc4:'DHT',0xc8:'JPG',0xcc:'DAC',0xd8:'SOI',0xd9:'EOI',0xda:'SOS',0xdb:'DQT',
         0xdc:'DNL',0xdd:'DRI',0xde:'DHP',0xdf:'EXP',0xfe:'COM',0x01:'TEM'}
for _i in range(16): NAMES[0xe0+_i] = 'APP'+str(_i)
BASE_LIMITATIONS = [
 'Marker and coding-table observations only; no pixels or DCT coefficients were decoded.',
 'Entropy correctness, restart MCU spacing and complete JPEG conformance are UNKNOWN.',
 'Quantization tables do not reveal a unique encoder quality setting, compression history, or authenticity.',
 'Tampering and double compression remain UNKNOWN, including when tables differ or agree.',
 'Component IDs and sampling factors are declarations; color roles and a color transform are not established.',
 'The marker list covers segment headers and SOI/EOI; restart markers are summarized per scan.',
 'Trailing bytes after the first EOI are counted but not interpreted; their presence is not a tampering finding.',
]

class JpegError(ValueError):
 def __init__(self,code,message):super().__init__(message);self.code=code

def fail(message,code='jpeg-malformed'):raise JpegError(code,message)
def source_record():
 path=pathlib.Path(__file__).resolve();raw=path.read_bytes()
 return {'path':str(path),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}

def derive_tool(template,script_record):
 """Reuse the pinned interpreter/std-library recipe without C2PA code/library.
 The caller is source-owned Inventory or explicit private test provisioning;
 requests cannot provide this recipe, code or any filesystem path.
 """
 if script_record != source_record():raise ValueError('JPEG tool script differs from the owned source')
 if not isinstance(template,dict) or not all(k in template for k in ('executable','readFiles','readDirs')):raise ValueError('Missing pinned Python template')
 excluded={template[k]['path'] for k in ('script','library') if isinstance(template.get(k),dict)}
 tool={key:copy.deepcopy(template[key]) for key in ('executable','readDirs')}
 for key in ('readFiles','directoryFiles'):
  if key in template:tool[key]=[copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
 tool['script']=dict(script_record);tool['versionOutput']=METHOD+'; owned stdlib-only JPEG marker parser'
 return tool

def report_base(data,evidence_id,parser_sha):
 return {'schema':SCHEMA,'method':METHOD,'applicability':'APPLICABLE','reason':None,
 'input':{'evidenceId':evidence_id,'sha256':hashlib.sha256(data).hexdigest(),'byteLength':len(data)},
 'parserSourceSha256':parser_sha,'encoding':None,'frame':None,'markers':[],
 'quantizationTables':[],'huffmanTables':[],'restartIntervals':[],'scans':[],
 'endOfImageOffset':None,'trailingBytes':None,'parseComplete':False,
 'inference':{'tampering':'UNKNOWN','doubleCompression':'UNKNOWN','encoderQuality':'UNKNOWN','entropyValidation':'UNKNOWN'},
 'limits':dict(LIMITS),'limitations':list(BASE_LIMITATIONS)}

def parse_jpeg(data,evidence_id,parser_sha,check=lambda:None):
 """Pure bounded byte parser; callers outside tests must use the child CLI."""
 if not isinstance(data,bytes):fail('Input must be immutable bytes','jpeg-input')
 if len(data)>MAX_INPUT:fail('JPEG input exceeds 32 MiB','jpeg-input-limit')
 report=report_base(data,evidence_id,parser_sha)
 if not data.startswith(b'\xff\xd8'):
  report.update(applicability='NOT_APPLICABLE',reason='Input does not begin with the JPEG SOI marker.')
  return report
 n=len(data);position=0;frame=None;quant={};huffman={};restart_interval=0;baseline_components=set()
 def table_bound():
  if len(report['quantizationTables'])+len(report['huffmanTables'])>=MAX_TABLES:fail('Coding table definition bound exceeded','jpeg-table-limit')
 def marker():
  nonlocal position
  check()
  if position>=n or data[position]!=0xff:fail('Expected marker prefix at byte '+str(position))
  cursor=position
  while cursor<n and data[cursor]==0xff:cursor+=1
  if cursor>=n:fail('Truncated marker prefix')
  code=data[cursor];offset=cursor-1
  if code==0:fail('Stuffed entropy byte outside a scan')
  if code in (0xd8,0xd9,0x01) or 0xd0<=code<=0xd7:
   position=cursor+1;payload=b'';length=2
  else:
   if cursor+2>=n:fail('Truncated segment length')
   declared=int.from_bytes(data[cursor+1:cursor+3],'big')
   if declared<2:fail('Segment length is smaller than its length field')
   end=cursor+1+declared
   if end>n:fail('Segment extends beyond source bytes')
   payload=data[cursor+3:end];length=2+declared;position=end
  if len(report['markers'])>=MAX_SEGMENTS:fail('JPEG segment bound exceeded','jpeg-segment-limit')
  report['markers'].append({'name':NAMES.get(code,'UNSUPPORTED_'+format(code,'02X')),'code':code,'offset':offset,'byteLength':length})
  return code,offset,payload
 def entropy(start):
  nonlocal position
  cursor=start;stuffed=0;counts=[0]*8;sample=[];expected=0;discontinuities=0
  while True:
   check();prefix=data.find(b'\xff',cursor)
   if prefix<0:fail('Scan entropy ends without a following marker')
   code_at=prefix+1
   while code_at<n and data[code_at]==0xff:code_at+=1
   if code_at>=n:fail('Truncated entropy marker prefix')
   code=data[code_at]
   if code==0:
    if code_at!=prefix+1:fail('Repeated FF prefix before a stuffed zero')
    stuffed+=1;cursor=code_at+1;continue
   if 0xd0<=code<=0xd7:
    if restart_interval==0:fail('Restart marker occurs without a nonzero DRI declaration')
    number=code-0xd0;counts[number]+=1
    if number!=expected:discontinuities+=1
    expected=(number+1)%8
    if len(sample)<MAX_RESTART_SAMPLE:sample.append({'offset':code_at-1,'number':number})
    cursor=code_at+1;continue
   position=prefix
   return {'offset':start,'byteLength':prefix-start,'stuffedBytePairs':stuffed,
    'restartCounts':counts,'restartSequenceDiscontinuities':discontinuities,
    'restartPositionSample':sample,'restartPositionsTruncated':sum(counts)>len(sample)}
 while position<n:
  code,offset,payload=marker()
  if code==0xd8:
   if offset!=0 or len(report['markers'])!=1:fail('Unexpected second SOI marker')
  elif code==0xd9:
   if frame is None or not report['scans']:fail('EOI precedes a frame and scan')
   if report['encoding']=='BASELINE_DCT' and baseline_components!=set(x['id'] for x in frame['components']):fail('Sequential frame components have not all appeared in scans')
   report.update(endOfImageOffset=offset,trailingBytes=n-position,parseComplete=True);return report
  elif code in SOF:
   if frame is not None:fail('Multiple frames or hierarchical JPEG are unsupported','jpeg-unsupported')
   if len(payload)<6:fail('Truncated frame header')
   precision=payload[0];height=int.from_bytes(payload[1:3],'big');width=int.from_bytes(payload[3:5],'big');count=payload[5]
   if not 1<=count<=4 or len(payload)!=6+3*count:fail('Frame component count or length is invalid')
   components=[];seen=set()
   for i in range(count):
    ident,sampling,tq=payload[6+3*i:9+3*i];horizontal,vertical=sampling>>4,sampling&15
    if ident in seen or not 1<=horizontal<=4 or not 1<=vertical<=4 or tq>3:fail('Frame sampling, component ID or quantization selector is invalid')
    seen.add(ident);components.append({'id':ident,'hSampling':horizontal,'vSampling':vertical,'quantizationTableId':tq})
   frame={'marker':NAMES[code],'markerOffset':offset,'precision':precision,'width':width,'height':height,'components':components};report['frame']=frame
   if code not in (0xc0,0xc2) or precision!=8 or not width or not height:
    report.update(applicability='NOT_APPLICABLE',encoding='UNSUPPORTED',reason='Only self-contained non-hierarchical 8-bit SOF0/SOF2 with nonzero dimensions are supported.');return report
   report['encoding']='BASELINE_DCT' if code==0xc0 else 'PROGRESSIVE_DCT'
  elif code==0xdb:
   if not payload:fail('Empty DQT segment')
   cursor=0
   while cursor<len(payload):
    table_bound();header=payload[cursor];cursor+=1;precision,ident=header>>4,header&15
    if precision not in (0,1) or ident>3:fail('Invalid DQT precision or identifier')
    width=precision+1;length=64*width
    if cursor+length>len(payload):fail('Truncated quantization table')
    values=[int.from_bytes(payload[cursor+i*width:cursor+(i+1)*width],'big') for i in range(64)];cursor+=length
    if not all(values):fail('Quantization values must be nonzero')
    natural=[0]*64
    for i,where in enumerate(ZIGZAG):natural[where]=values[i]
    row={'definitionIndex':len(report['quantizationTables']),'markerOffset':offset,'id':ident,'precisionBits':8*width,'valuesZigZag':values,'valuesNaturalOrder':natural}
    report['quantizationTables'].append(row);quant[ident]=row
  elif code==0xc4:
   if not payload:fail('Empty DHT segment')
   cursor=0
   while cursor<len(payload):
    table_bound()
    if cursor+17>len(payload):fail('Truncated Huffman table header')
    header=payload[cursor];counts=list(payload[cursor+1:cursor+17]);cursor+=17;kind,ident=header>>4,header&15;size=sum(counts)
    if kind not in (0,1) or ident>3 or not 1<=size<=256 or cursor+size>len(payload):fail('Invalid Huffman table declaration')
    available=1
    for count in counts:
     available=2*available-count
     if available<0:fail('Oversubscribed Huffman code lengths')
    if available==0:fail('Huffman code declaration reserves no all-ones code')
    symbols=list(payload[cursor:cursor+size]);cursor+=size
    row={'definitionIndex':len(report['huffmanTables']),'markerOffset':offset,'tableClass':'DC' if kind==0 else 'AC','id':ident,'codeCounts':counts,'symbols':symbols}
    report['huffmanTables'].append(row);huffman[(kind,ident)]=row
  elif code==0xdd:
   if len(payload)!=2:fail('DRI length must encode one 16-bit interval')
   restart_interval=int.from_bytes(payload,'big');report['restartIntervals'].append({'markerOffset':offset,'intervalMCUs':restart_interval})
  elif code==0xda:
   if frame is None:fail('SOS precedes a supported frame')
   if len(report['scans'])>=MAX_SCANS:fail('JPEG scan bound exceeded','jpeg-scan-limit')
   if not payload:fail('Empty scan header')
   count=payload[0]
   if not 1<=count<=len(frame['components']) or len(payload)!=1+2*count+3:fail('Invalid scan component count or length')
   start,end,successive=payload[-3:];high,low=successive>>4,successive&15
   if start>63 or end>63 or start>end or high>13 or low>13:fail('Invalid scan spectral or successive approximation values')
   if report['encoding']=='BASELINE_DCT' and (start,end,high,low)!=(0,63,0,0):fail('Baseline scan has non-baseline scan parameters')
   if report['encoding']=='PROGRESSIVE_DCT' and ((start==0 and end!=0) or (start>0 and count!=1) or (high and high!=low+1)):fail('Invalid progressive scan declaration')
   selected=[];seen=set();frame_by_id={x['id']:x for x in frame['components']}
   for i in range(count):
    ident,selectors=payload[1+2*i:3+2*i];dc,ac=selectors>>4,selectors&15
    if ident in seen or ident not in frame_by_id or dc>3 or ac>3:fail('Scan component or Huffman selector is invalid')
    seen.add(ident);component=frame_by_id[ident];qt=quant.get(component['quantizationTableId'])
    if qt is None:fail('A selected component has no in-stream quantization table','jpeg-table-missing')
    if report['encoding']=='BASELINE_DCT' and qt['precisionBits']!=8:fail('Baseline component selects a 16-bit quantization table')
    need_dc=report['encoding']=='BASELINE_DCT' or start==0 and high==0;need_ac=report['encoding']=='BASELINE_DCT' or start>0
    dh=huffman.get((0,dc)) if need_dc else None;ah=huffman.get((1,ac)) if need_ac else None
    if need_dc and dh is None or need_ac and ah is None:fail('A scan has no selected in-stream Huffman table','jpeg-table-missing')
    selected.append({'id':ident,'dcTableId':dc,'acTableId':ac,'quantizationDefinitionIndex':qt['definitionIndex'],'dcHuffmanDefinitionIndex':dh['definitionIndex'] if dh else None,'acHuffmanDefinitionIndex':ah['definitionIndex'] if ah else None})
   if report['encoding']=='BASELINE_DCT':
    if seen & baseline_components:fail('Sequential component appears in more than one scan')
    baseline_components.update(seen)
   scan={'index':len(report['scans']),'markerOffset':offset,'components':selected,'spectralStart':start,'spectralEnd':end,'successiveHigh':high,'successiveLow':low}
   scan['entropy']=entropy(position)
   if scan['entropy']['byteLength']==0:fail('Scan entropy region is empty')
   report['scans'].append(scan)
  elif 0xd0<=code<=0xd7:fail('Restart marker outside an entropy-coded scan')
  elif code==0xfe or 0xe0<=code<=0xef:pass
  else:
   report.update(applicability='NOT_APPLICABLE',encoding='UNSUPPORTED',reason='Unsupported JPEG marker '+NAMES.get(code,format(code,'02X'))+'.');return report
 fail('JPEG stream has no EOI marker')

def read_source(path,check):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  before=os.fstat(fd)
  if not stat.S_ISREG(before.st_mode) or before.st_nlink!=1:fail('Source must be an independent regular file','jpeg-input')
  if before.st_size>MAX_INPUT:fail('JPEG input exceeds 32 MiB','jpeg-input-limit')
  chunks=[];size=0
  while True:
   check();block=os.read(fd,min(65536,MAX_INPUT+1-size))
   if not block:break
   chunks.append(block);size+=len(block)
   if size>MAX_INPUT:fail('JPEG input exceeds 32 MiB','jpeg-input-limit')
  after=os.fstat(fd);current=os.stat(path,follow_symlinks=False)
  identity=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
  if identity(before)!=identity(after) or identity(after)!=identity(current) or size!=before.st_size:fail('Source changed during the bounded read','jpeg-input-changed')
  return b''.join(chunks)
 finally:os.close(fd)

def encoded_report(value):
 raw=json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
 if len(raw)+1>MAX_REPORT:fail('JPEG report exceeds 1 MiB','jpeg-report-limit')
 return raw

def main():
 if len(sys.argv)!=3 or not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',sys.argv[2]):fail('Owned JPEG tool expects exactly one source and its evidence UUID','jpeg-input')
 deadline=time.monotonic()+120
 def check():
  if time.monotonic()>deadline:fail('JPEG parser wall budget exhausted','jpeg-timeout')
 data=read_source(sys.argv[1],check);report=parse_jpeg(data,sys.argv[2],source_record()['sha256'],check)
 sys.stdout.buffer.write(encoded_report(report)+b'\n')
if __name__=='__main__':
 try:main()
 except (JpegError,OSError,ValueError) as error:
  sys.stderr.write(json.dumps({'code':getattr(error,'code','jpeg-input'),'message':str(error)[:1000]},sort_keys=True)+'\n');sys.exit(2)
