"""Prospective analyst-report verifier. Loaded only by a trusted checkout's
forensic-investigator-export/v1 dispatch; never executes bundled source/media.
Historical receipt and F14 report branches remain with their existing owner.
"""
import base64
import hashlib
import json
import re
from contextlib import ExitStack
from fractions import Fraction

MAX_PACKAGE=512*1024**2
MAX_PNG=64*1024**2
MAX_FIGURES=128*1024**2
MAX_HTML=192*1024**2
LIMITATIONS=[
 'This is analyst-authored documentation of explicitly selected questions and findings. Hashes preserve records, not the truth of an observation or interpretation.',
 'Anchor provenance identifies a governed visual or audio reference. It is separate from measurement citations and does not establish support for an analyst conclusion.',
 'Rectangles and intervals are analyst annotations, not new forensic measurements. Display time, provisional frame indexes, independently inspected native frames and occupied audio samples remain distinct.',
 'Coverage is limited to each exact cited receipt and finding scope. Uninspected media, acquisition authenticity, capture time, causation and whole-recording verification remain UNKNOWN.',
 'Review is an explicit analyst record, not independent scientific qualification. Correction history and exported status are limited to the frozen context retained here.',
]
def need(value,message):
 if not value:raise ValueError('investigator report integrity: '+message)
def closed(v,keys):need(type(v)is dict and set(v)==set(keys),'closed fields differ');return v
def rows(v,n):need(type(v)is list and len(v)<=n,'array bound');return v
def uid(v):need(type(v)is str and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',v),'UUID');return v
def sha(v):need(type(v)is str and re.fullmatch('[a-f0-9]{64}',v),'SHA-256');return v
def count(v,n,low=0):need(type(v)is int and low<=v<=n,'integer bound');return v
def text(v,n,empty=False):need(type(v)is str and len(v.encode('utf-16-le'))//2<=n and (empty or v.strip())and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]',v),'text bound');return v
def canonical(v):return json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False)
def digest(v):return hashlib.sha256(canonical(v).encode()).hexdigest()
def unique(v):need(len(v)==len(set(v)),'duplicate identities')
def artifact(v):
 closed(v,('id','sha256','byteLength','role','storage','objectKey'));uid(v['id']);sha(v['sha256']);count(v['byteLength'],MAX_PACKAGE)
 need(v['objectKey']==v['sha256']and v['storage']in('originals','derived')and v['role']in('encoded-original','native-decoded','display-proxy','analysis-report','other')and(v['storage']=='originals')==(v['role']=='encoded-original'),'artifact role/storage');return v
def source(v):closed(v,('evidenceId','artifact'));uid(v['evidenceId']);artifact(v['artifact']);need(v['artifact']['role']=='encoded-original','source is original');return v
def revision(v):closed(v,('entityId','eventId','eventSha256'));uid(v['entityId']);uid(v['eventId']);sha(v['eventSha256']);return v
def receipt_ref(v):closed(v,('receiptId','receiptSha256'));uid(v['receiptId']);sha(v['receiptSha256']);return v
def rat(v):
 closed(v,('numerator','denominator'));need(all(type(x)is str and re.fullmatch(r'(0|[1-9][0-9]{0,30})',x)for x in v.values()),'rational strings');n,d=map(int,(v['numerator'],v['denominator']));need(d>0,'positive denominator');f=Fraction(n,d);need(str(f.numerator)==v['numerator']and str(f.denominator)==v['denominator'],'reduced rational');return f
def anchor(v):
 need(type(v)is dict,'anchor object');k=v.get('kind')
 if k=='image-region':
  closed(v,('kind','receipt','streamIndex','nativeOrdinal','nativeArtifact','displayArtifact','nativeWidth','nativeHeight','coordinate','rectangle'));receipt_ref(v['receipt']);need(v['streamIndex']==v['nativeOrdinal']==0 and v['coordinate']=='native-stored-raster-pixel-edges;half-open','native image domain');artifact(v['nativeArtifact']);artifact(v['displayArtifact']);need(v['nativeArtifact']['role']=='native-decoded'and v['displayArtifact']['role']=='display-proxy','image native/display distinction');w=count(v['nativeWidth'],16384,1);h=count(v['nativeHeight'],16384,1);r=closed(v['rectangle'],('x','y','width','height'));x=count(r['x'],w-1);y=count(r['y'],h-1);need(x+count(r['width'],w,1)<=w and y+count(r['height'],h,1)<=h,'native rectangle bounds')
 elif k=='video-interval':
  closed(v,('kind','receipt','streamIndex','displayArtifact','sourceIndexSha256','displayIndexSha256','basis','start','endExclusive','startIndexOrdinal','endIndexOrdinal'));receipt_ref(v['receipt']);count(v['streamIndex'],31);artifact(v['displayArtifact']);sha(v['sourceIndexSha256']);sha(v['displayIndexSha256']);need(v['displayArtifact']['role']=='display-proxy'and v['basis']=='display-relative-only'and rat(v['start'])<rat(v['endExclusive'])<=600,'display interval domain');
  for n in('startIndexOrdinal','endIndexOrdinal'):
   if v[n]is not None:count(v[n],16383)
 elif k=='audio-interval':
  closed(v,('kind','receipt','streamIndex','waveArtifact','basis','sampleRate','startSample','sampleCount'));receipt_ref(v['receipt']);count(v['streamIndex'],31);artifact(v['waveArtifact']);need(v['waveArtifact']['role']=='native-decoded'and v['basis']=='occupied-decoder-output-sample-frames','occupied sample domain');rate=count(v['sampleRate'],192000,1);need(count(v['startSample'],57600000)+count(v['sampleCount'],57600000,1)<=rate*300,'occupied sample bound')
 else:need(False,'unsupported anchor')
 return v
def record(v):
 if v.get('kind')=='question':
  closed(v,('kind','entityId','title','description','evidence','status'));uid(v['entityId']);text(v['title'],200);text(v['description'],1200,True);items=rows(v['evidence'],8);need(items,'question sources');[source(x)for x in items];unique([x['evidenceId']for x in items]);need(v['status']in('open','unresolved','closed'),'question state')
 else:
  closed(v,('kind','entityId','source','question','anchor','observation','interpretation','hypothesis','limitations','review','citations'));need(v['kind']=='finding','finding kind');uid(v['entityId']);source(v['source']);revision(v['question']);text(v['observation'],1200)
  if v['anchor']is not None:anchor(v['anchor'])
  for k in('interpretation','hypothesis'):
   if v[k]is not None:text(v[k],1200)
  [text(x,500)for x in rows(v['limitations'],8)];review=closed(v['review'],('status','note'));need(review['status']in('draft','reviewed'),'analyst review');text(review['note'],500,True)
  for c in rows(v['citations'],4):
   closed(c,('receiptId','receiptSha256','findingIds','relation','coverage'));receipt_ref({k:c[k]for k in('receiptId','receiptSha256')});need(c['relation']in('supports','contradicts','context'),'citation relation');ids=rows(c['findingIds'],8);need(ids,'citation names findings');[text(x,200)for x in ids];unique(ids);scope=c['coverage'];
   if scope.get('kind')=='native-frames':closed(scope,('kind','ordinals'));ns=rows(scope['ordinals'],16);need(ns and all(type(n)is int and 0<=n<=8191 and(i==0 or n==ns[i-1]+1)for i,n in enumerate(ns)),'adjacent native ordinal claim')
   else:closed(scope,('kind',));need(scope['kind']in('recorded-scope','anchor'),'citation coverage')
  unique([x['receiptId']for x in v['citations']])
 return v
def view(v,case_id,same,parse):
 closed(v,('event','eventSha256','record','payload','status','supersededBy'));event=closed(v['event'],('id','caseId','kind','actor','at','subjectId','details'));uid(event['id']);uid(event['subjectId']);sha(v['eventSha256']);need(event['caseId']==case_id and event['actor']=='local-analyst'and digest(event)==v['eventSha256'],'case-bound analyst event hash');details=closed(event['details'],('note','supersedes'));text(details['note'],8000);p=closed(parse(details['note'].encode(),32768),('schema','requestId','previous','requestSha256','record'));need(p['schema']=='forensic-investigator-record/v1'and p['requestId']==event['id']and canonical(p)==details['note']and same(p,v['payload'])and same(p['record'],v['record']),'canonical typed analyst event');record(p['record']);prev=p['previous'];
 if prev is not None:revision(prev)
 need(p['record']['entityId']==(prev['entityId']if prev else event['id'])and p['requestSha256']==digest(dict(caseId=case_id,requestId=p['requestId'],previous=prev,record=p['record']))and details['supersedes']==(prev['eventId']if prev else None)and event['kind']==('supersession'if prev else'human-note')and event['subjectId']==(prev['eventId']if prev else case_id),'request/supersession event binding');need(v['status']in('CURRENT','SUPERSEDED'),'exported revision status');[uid(x)for x in rows(v['supersededBy'],64)];unique(v['supersededBy']);return v
def ref(v):return dict(entityId=v['record']['entityId'],eventId=v['event']['id'],eventSha256=v['eventSha256'])
def audio_svg(envelope,a):
 width,panel=1200,160;height=60+panel*envelope['channelCount'];scale=int(envelope['scaleDenominator']);frames=envelope['sampleFrames'];x=lambda n:n*width//frames
 def trunc(n,d):return (abs(n)//d)*(1 if n>=0 else-1)
 def y(q,mid):return mid-trunc(int(q)*65,scale)
 body=f'<rect width="{width}" height="{height}" fill="white"/><text x="10" y="18" font-size="14">Existing native-order binned envelope; analyst annotation, not a new measurement</text><rect x="{x(a["startSample"])}" y="30" width="{max(1,x(a["startSample"]+a["sampleCount"])-x(a["startSample"]))}" height="{height-60}" fill="#ffdf88"/>'
 for channel in range(envelope['channelCount']):
  mid=105+panel*channel;body+=f'<text x="10" y="{mid-58}" font-size="12">Channel {channel} · {envelope["binCount"]} retained bins</text><path d="M0 {mid}H{width}" stroke="#bbc5cc"/>'
  for b in envelope['bins']:
   r=next(r for r in b['channels']if r['channelIndex']==channel);body+=f'<path d="M{x(b["startSample"])} {y(r["minQ"],mid)}V{y(r["maxQ"],mid)}" stroke="#204e6a"/>'
 body+=f'<text x="10" y="{height-12}" font-size="12">Occupied native sample frames [{a["startSample"]}, {a["startSample"]+a["sampleCount"]}) at {a["sampleRate"]} Hz; whole envelope {envelope["sampleFrames"]} frames. Capture time UNKNOWN.</text>'
 return f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">{body}</svg>'.encode()

def validate(archive,members,data,manifest_raw,manifest,budget,core):
 same,parse=core['case_json_equal'],core['case_json'];closed(manifest,('schema','id','caseId','anchorReceiptId','createdAt','selectionSha256','reportSha256','htmlSha256','includeOriginals','nestedExports','files','integrityScope'));need(manifest['schema']=='forensic-investigator-export/v1'and manifest['integrityScope']=='ANALYST_DOCUMENTATION_AND_RETAINED_EVIDENCE_INTEGRITY;NO_TRUTH_OR_AUTHENTICITY_CLAIM'and archive.size<=MAX_PACKAGE,'outer version/scope/bound');uid(manifest['id']);uid(manifest['caseId']);need(data('manifest.sha256')==hashlib.sha256(manifest_raw).hexdigest().encode()+b'\n','manifest digest wire')
 def blob(name,maximum):
  m=members.get(name);need(m is not None and m.size<=maximum,'missing/oversized '+name)
  with archive.extractfile(m)as stream:raw=stream.read(maximum+1)
  need(len(raw)==m.size,'member byte count');return raw
 expected={'manifest.json','manifest.sha256'}
 for row in rows(manifest['files'],64):
  closed(row,('path','sha256','byteLength'));sha(row['sha256']);count(row['byteLength'],MAX_PACKAGE);name=row['path'];need(name not in expected and name in members and members[name].size==row['byteLength'],'manifest file identity');expected.add(name);h=hashlib.sha256()
  with archive.extractfile(members[name])as stream:
   while chunk:=stream.read(1048576):h.update(chunk)
  need(h.hexdigest()==row['sha256'],'outer member hash')
 need(expected==set(members),'unmanifested member');raw=blob('report.json',4*1024**2);need(hashlib.sha256(raw).hexdigest()==manifest['reportSha256'],'report hash');r=closed(parse(raw,4*1024**2),('schema','id','createdAt','case','selection','selectionSha256','statusScope','questions','findings','context','sources','receipts','technicalReport','figures','figureUnavailable','limitations'));need(r['schema']=='forensic-investigator-report/v1'and r['statusScope']=='EXPORTED_CONTEXT_ONLY'and r['id']==manifest['id']and r['case']['id']==manifest['caseId']and r['createdAt']==manifest['createdAt']and r['limitations']==LIMITATIONS,'report version/context/limits')
 s=closed(r['selection'],('schema','requestId','caseId','title','questions','findings','includeOriginals','supportingExports'));need(s['schema']=='forensic-investigator-report-selection/v1'and s['requestId']==r['id']and s['caseId']==manifest['caseId']and s['includeOriginals']is manifest['includeOriginals']and digest(s)==r['selectionSha256']==manifest['selectionSha256'],'frozen selection hash');text(s['title'],200);[revision(x)for x in rows(s['questions'],8)];[revision(x)for x in rows(s['findings'],8)];need(s['findings'],'at least one finding');unique([x['eventId']for x in s['questions']]);unique([x['eventId']for x in s['findings']])
 qs=[view(x,s['caseId'],same,parse)for x in rows(r['questions'],16)];fs=[view(x,s['caseId'],same,parse)for x in rows(r['findings'],8)];context=[view(x,s['caseId'],same,parse)for x in rows(r['context'],64)];all_views=qs+fs+context;need(len(all_views)<=64 and all(q['record']['kind']=='question'for q in qs)and all(f['record']['kind']=='finding'for f in fs)and same([ref(f)for f in fs],s['findings']),'selected record kinds/order');unique([v['event']['id']for v in all_views]);by_id={v['event']['id']:v for v in all_views};required_q=list(s['questions'])
 for f in fs:
  q=f['record']['question']
  if not any(same(q,x)for x in required_q):required_q.append(q)
 need(same([ref(q)for q in qs],required_q),'finding-linked exact question revisions');entities={v['record']['entityId']for v in qs+fs}
 for v in all_views:
  need(v['record']['entityId']in entities,'unrelated history');p=v['payload']['previous'];
  if p is not None:need(p['eventId']in by_id and same(ref(by_id[p['eventId']]),p)and by_id[p['eventId']]['record']['kind']==v['record']['kind'],'missing correction ancestor')
  children=[x['event']['id']for x in all_views if x['payload']['previous']is not None and x['payload']['previous']['eventId']==v['event']['id']];need(sorted(children)==sorted(v['supersededBy'])and v['status']==('SUPERSEDED'if children else'CURRENT'),'exported correction status')
 source_refs={}
 for v in qs+fs:
  for item in(v['record']['evidence']if v['record']['kind']=='question'else[v['record']['source']]):
   need(item['evidenceId']not in source_refs or same(source_refs[item['evidenceId']],item['artifact']),'conflicting original');source_refs[item['evidenceId']]=item['artifact']
 need(len(rows(r['sources'],16))==len(source_refs),'source count');unique([x['id']for x in r['sources']])
 for item in r['sources']:need(item['caseId']==s['caseId']and same(source_refs.get(item['id']),item['original']),'same-case acquired source closure')
 expected_receipts={}
 for f in fs:
  rec=f['record'];q=next(x for x in qs if same(ref(x),rec['question']));need(any(same(x,rec['source'])for x in q['record']['evidence']),'question/source relationship')
  entries=([(rec['anchor']['receipt'],'ANCHOR_PROVENANCE',[])]if rec['anchor']else[])+[(c,'MEASUREMENT_CITATION',c['findingIds'])for c in rec['citations']]
  for pin,role,ids in entries:
   old=expected_receipts.setdefault(pin['receiptId'],dict(sha=pin['receiptSha256'],roles=[],ids=[]));need(old['sha']==pin['receiptSha256'],'conflicting receipt seal')
   if role not in old['roles']:old['roles'].append(role)
   for ident in ids:
    if ident not in old['ids']:old['ids'].append(ident)
 need(expected_receipts and len(rows(r['receipts'],8))==len(expected_receipts),'real provenance/measurement receipt required');pins=rows(s['supportingExports'],8);need(len(pins)==len(expected_receipts),'explicit reused package count')
 for row,pin,(ident,info)in zip(r['receipts'],pins,expected_receipts.items()):
  closed(row,('receipt','specification','roles'));closed(pin,('exportId','receiptId','receiptSha256','sha256','byteLength','includeOriginals'));uid(pin['exportId']);sha(pin['sha256']);need(pin['receiptId']==ident and pin['receiptSha256']==info['sha']and pin['includeOriginals']is s['includeOriginals']and row['receipt']['id']==ident and row['receipt']['receiptSha256']==info['sha']and row['roles']==info['roles'],'exact receipt/package/order/roles')
 tech_raw=blob('technical-report.json',2*1024**2);technical=parse(tech_raw);need(same(technical,r['technicalReport'])and technical['id']==r['id']and technical['case']==r['case']and technical['createdAt']==r['createdAt']and[dict(receiptId=k,receiptSha256=v['sha'],findingIds=v['ids'])for k,v in expected_receipts.items()]==technical['selection']['receipts']and same([x['receipt']for x in r['receipts']],[x['receipt']for x in technical['receipts']]),'unchanged technical receipt snapshot')
 nested=[dict(**pin,path='receipts/'+pin['receiptId']+'.tar')for pin in pins];need(same(manifest['nestedExports'],nested),'explicit reused nested packages')
 # Reuse the complete historical F14/receipt validator through a read-only
 # metadata projection, as the existing printable-v2 reader does. No byte or
 # native-evidence check is relaxed; the actual old technical HTML is normative.
 old_rows=[dict(path=x['path'],exportId=x['exportId'],receiptId=x['receiptId'],receiptSha256=x['receiptSha256'],sha256=x['sha256'],byteLength=x['byteLength'],includeOriginals=x['includeOriginals'],knownTransformationIds=[])for x in nested]
 aliases={'report.json':'technical-report.json','report.html':'technical-report.html','verify-forensic-bundle.py':'verify-forensic-bundle.py','VERIFY.txt':'VERIFY.txt',**{x['path']:x['path']for x in nested}}
 old_files=[dict(path=name,sha256=hashlib.sha256(blob(actual,MAX_HTML if actual.endswith('.html')else MAX_PACKAGE)).hexdigest(),byteLength=members[actual].size)for name,actual in aliases.items()if not name.startswith('receipts/')]+[dict(path=x['path'],sha256=x['sha256'],byteLength=x['byteLength'])for x in nested]
 old_manifest=dict(schema='forensic-case-export/v1',id=r['id'],caseId=s['caseId'],anchorReceiptId=manifest['anchorReceiptId'],createdAt=r['createdAt'],reportSha256=hashlib.sha256(tech_raw).hexdigest(),selectionSha256=technical['selectionSha256'],includeOriginals=s['includeOriginals'],nestedExports=old_rows,files=old_files,integrityScope='SELECTED_RECORDS_ONLY; INTEGRITY_RELATIVE_TO_PACKAGE; NO_AUTHENTICITY_OR_WHOLE_CASE_CLAIM');old_raw=canonical(old_manifest).encode();old_members={name:members[actual]for name,actual in aliases.items()};old_members.update({'manifest.json':members['manifest.json'],'manifest.sha256':members['manifest.sha256']})
 def old_data(name):
  if name=='manifest.json':return old_raw
  if name=='manifest.sha256':return hashlib.sha256(old_raw).hexdigest().encode()+b'\n'
  return blob(aliases[name],16*1024**2)
 result=core['validate_case_export'](archive,old_members,old_data,old_raw,old_manifest,budget)
 with ExitStack()as stack:
  nested_cache={}
  def inner(ident):
   if ident not in nested_cache:
    entry=next(x for x in nested if x['receiptId']==ident);member=members[entry['path']];ar=stack.enter_context(core['StrictArchive'](None,None,(archive.source,member.offset,member.size)));ms={x.name:x for x in ar}
    def read(name,maximum=16*1024**2):
     m=ms.get(name);need(m is not None and m.size<=maximum,'nested metadata/artifact bound')
     with ar.extractfile(m)as stream:raw=stream.read(maximum+1)
     need(len(raw)==m.size,'nested retained byte count');return raw
    arts=parse(read('artifacts.json'));ds=parse(read('derivations.json'));nested_cache[ident]=(read,arts,ds)
   return nested_cache[ident]
  def retained(ident,a,maximum=16*1024**2):
   read,arts,_=inner(ident);row=next((x for x in arts if same(x['artifact'],a)),None);need(row is not None and row['file']is not None,'retained artifact unavailable');raw=read(row['file'],maximum);need(hashlib.sha256(raw).hexdigest()==a['sha256']and len(raw)==a['byteLength'],'retained artifact seal');return raw
  def report_for(ident):
   _,_,ds=inner(ident);receipt=next(x['receipt']for x in r['receipts']if x['receipt']['id']==ident)
   names={'native-frames':'report.json','video-inspection':'report.json','video-window-inspection':'report.json','audio-inspection':'report.json','video-navigation':'navigation-report.json','audio-navigation':'audio-navigation-report.json'}
   need(receipt['analyzer']['id']in names,'instrument has no supported retained-report lookup')
   name=names[receipt['analyzer']['id']];d=[x for x in ds if x['attemptId']==receipt['attemptId']and x['outputName']==name]
   need(len(d)==1,'unique exact named retained instrument report');return parse(retained(ident,d[0]['output'],16*1024**2))
  # Anchor/citation checks preserve provenance separately from support.
  for item in fs:
   f=item['record'];a=f['anchor'];source_a=f['source']['artifact']
   for pin in([a['receipt']]if a else[])+f['citations']:
    row=next(x for x in r['receipts']if x['receipt']['id']==pin['receiptId']);spec=row['specification'];need(row['receipt']['caseId']==s['caseId'],'cross-case receipt')
    if spec['analyzer']['id']!='visual-continuity':need(len(spec['inputs'])==1 and spec['inputs'][0]['evidenceId']==f['source']['evidenceId']and same(spec['inputs'][0]['artifact'],source_a),'cross-source citation/provenance')
   if a and a['kind']=='audio-interval':
    nr=report_for(a['receipt']['receiptId']);need(nr['method']=='audio-navigation/v1'and nr['native']['sampleRate']==a['sampleRate']and nr['policy']['streamIndex']==a['streamIndex']and a['startSample']+a['sampleCount']<=nr['coverage']['decodedSampleFrames'],'occupied anchor domain');wave=nr['artifacts']['wave'];need(a['waveArtifact']['sha256']==wave['sha256']and a['waveArtifact']['byteLength']==wave['byteLength'],'occupied WAVE pin')
   for c in f['citations']:
    rr=next(x['receipt']for x in r['receipts']if x['receipt']['id']==c['receiptId']);need(all(any(x['id']==ident for x in rr['findings'])for ident in c['findingIds']),'missing measurement finding')
    if c['coverage']['kind']=='recorded-scope':continue
    need(a is not None,'coverage needs anchor');nr=report_for(c['receiptId'])
    if a['kind']=='audio-interval':
     need(rr['analyzer']['id']in('audio-navigation','audio-inspection'),'audio coverage method');start,n=nr['policy']['startSample'],nr['policy']['sampleCount'];need(nr['native']['sampleRate']==a['sampleRate']and nr['policy']['streamIndex']==a['streamIndex']and start<=a['startSample']and a['startSample']+a['sampleCount']<=start+n,'audio actual inspected window does not cover anchor')
    elif a['kind']=='video-interval':
     need(rr['analyzer']['id']in('video-inspection','video-window-inspection'),'native video citation version');nr=native_video(nr);ordinals=c['coverage'].get('ordinals',[x['outputOrdinal']for x in nr['frames']]);verify_video(a,nr,report_for(a['receipt']['receiptId']),ordinals,c['coverage']['kind']=='anchor',retained,inner,parse,same)
    else:need(a['kind']=='image-region'and c['coverage']['kind']=='anchor','image coverage discriminant')
  figures=rows(r['figures'],16);need(sum(x['byteLength']for x in figures)<=MAX_FIGURES,'figure aggregate');fig_bytes={};seen=set();figure_keys=set();figure_counts={};video_frames={}
  for fig in figures:
   closed(fig,('findingEventId','kind','path','sha256','byteLength','mime','receiptId','receiptSha256','artifact','supportArtifacts','recipe','width','height','caption','annotation'))
   if fig['artifact']is not None:artifact(fig['artifact'])
   key=(fig['findingEventId'],fig['artifact']['id']if fig['artifact']is not None else None,fig['recipe'])
   need(key not in figure_keys,'duplicate semantic figure reference');figure_keys.add(key)
   figure_counts[fig['findingEventId']]=figure_counts.get(fig['findingEventId'],0)+1
   need(figure_counts[fig['findingEventId']]<=(2 if fig['kind']=='VIDEO_NATIVE_FRAME'else 1),'bounded visuals per finding');seen.add(fig['findingEventId']);owner=next((f for f in fs if f['event']['id']==fig['findingEventId']),None);need(owner is not None and same(owner['record']['anchor'],fig['annotation']),'figure annotation owner');a=owner['record']['anchor'];need(a is not None,'figure requires anchor');count(fig['byteLength'],MAX_PNG,1);sha(fig['sha256']);extension='png'if fig['mime']=='image/png'else'svg'if fig['mime']=='image/svg+xml'else None;need(extension and fig['path']=='figures/'+fig['sha256']+'.'+extension,'governed figure path');raw=blob(fig['path'],MAX_PNG);need(len(raw)==fig['byteLength']and hashlib.sha256(raw).hexdigest()==fig['sha256'],'figure seal');fig_bytes[fig['path']]=raw
   if fig['kind']=='IMAGE_REGION':
    need(a['kind']=='image-region'and fig['recipe']=='retained-png-native-rectangle-overlay/v1'and fig['mime']=='image/png'and same(fig['artifact'],a['displayArtifact'])and same(fig['supportArtifacts'],[a['nativeArtifact']])and fig['receiptId']==a['receipt']['receiptId']and fig['receiptSha256']==a['receipt']['receiptSha256'],'native rectangle figure');nr=report_for(fig['receiptId']);need(len(nr['frames'])==1,'single native photo frame');frame=nr['frames'][0];need(frame['sourceEvidenceId']==owner['record']['source']['evidenceId']and frame['width']==a['nativeWidth']==fig['width']and frame['height']==a['nativeHeight']==fig['height']and frame['outputSha256']==a['nativeArtifact']['sha256']and frame['decodedOrdinal']==0,'native photo geometry/identity');need(retained(fig['receiptId'],fig['artifact'],MAX_PNG)==raw,'exact retained PNG');need(raw[:16]==b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'and int.from_bytes(raw[16:20],'big')==fig['width']and int.from_bytes(raw[20:24],'big')==fig['height'],'retained photo PNG dimensions')
   elif fig['kind']=='AUDIO_ENVELOPE':
    need(a['kind']=='audio-interval'and fig['recipe']=='retained-audio-envelope-svg/v1'and fig['mime']=='image/svg+xml'and fig['artifact']is None and len(fig['supportArtifacts'])==1 and fig['receiptId']==a['receipt']['receiptId'],'audio display figure');art=fig['supportArtifacts'][0];nr=report_for(fig['receiptId']);need(art['sha256']==nr['artifacts']['envelope']['sha256']and art['byteLength']==nr['artifacts']['envelope']['byteLength'],'retained envelope pin');env=parse(retained(fig['receiptId'],art),8*1024**2);need(raw==audio_svg(env,a)and fig['width']==1200 and fig['height']==60+160*env['channelCount'],'deterministic existing-bin SVG')
   elif fig['kind']=='VIDEO_NATIVE_FRAME':
    need(a['kind']=='video-interval'and fig['recipe']in('retained-f72-png/v1','retained-f74-png/v1')and fig['mime']=='image/png'and fig['supportArtifacts']==[]and fig['artifact']is not None and fig['artifact']['role']=='display-proxy','video figure requires actual cited F7.2 or F7.4')
    cited=next((c for c in owner['record']['citations']if c['receiptId']==fig['receiptId']and c['coverage']['kind']=='native-frames'),None)
    need(cited is not None and cited['receiptSha256']==fig['receiptSha256'],'native preview requires its exact explicit native-frame citation')
    nr=report_for(fig['receiptId']);need((nr['method'],fig['recipe'])in(('video-inspection/v1','retained-f72-png/v1'),('video-window-inspection/v1','retained-f74-png/v1')),'native video figure method')
    _,_,derivations=inner(fig['receiptId']);derived=[d for d in derivations if same(d['output'],fig['artifact'])]
    need(len(derived)==1,'native preview must have one exact artifact-ID derivation')
    preview=next((x for x in nr['previews']if x['basename']==derived[0]['outputName']and x['sha256']==fig['artifact']['sha256']),None)
    need(preview is not None and preview['outputOrdinal']in cited['coverage']['ordinals']and preview['width']==fig['width']and preview['height']==fig['height']and retained(fig['receiptId'],fig['artifact'],MAX_PNG)==raw,'exact retained explicitly cited native preview')
    selected=video_frames.setdefault(fig['findingEventId'],[]);selected.append((fig['receiptId'],preview['outputOrdinal']))
    need(len(selected)<=2 and(len(selected)==1 or selected[1][0]==selected[0][0]and selected[1][1]==selected[0][1]+1),'video visuals require at most two adjacent ordered frames from one exact cited receipt')
    verify_video(a,native_video(nr),report_for(a['receipt']['receiptId']),[preview['outputOrdinal']],False,retained,inner,parse,same)
   else:need(False,'unsupported figure kind')
  unavailable=rows(r['figureUnavailable'],8)
  for item in unavailable:closed(item,('findingEventId','reason'));text(item['reason'],4096);need(item['findingEventId']not in seen,'figure/unavailable overlap');seen.add(item['findingEventId'])
  need(seen=={f['event']['id']for f in fs},'finding figure coverage');allowed={'manifest.json','manifest.sha256','report.json','report.html','technical-report.json','technical-report.html','verify-forensic-bundle.py','verify-investigator-report.py','VERIFY.txt'}|{x['path']for x in nested}|set(fig_bytes)
  for item in r['sources']:
   a=item['original'];outer='originals/'+a['sha256'];included=any(any(same(x['artifact'],a)and x['file']is not None for x in inner(n['receiptId'])[1])for n in nested)
   if outer in members:need(s['includeOriginals']and members[outer].size==a['byteLength']and hashlib.sha256(blob(outer,MAX_PACKAGE)).hexdigest()==a['sha256'],'extra acquired original');allowed.add(outer);included=True
   need(not s['includeOriginals']or included,'selected original omitted without declaration')
  need(set(members)==allowed,'arbitrary investigator archive file');html=blob('report.html',MAX_HTML);need(hashlib.sha256(html).hexdigest()==manifest['htmlSha256'],'HTML seal');need(html==render_report(r,fig_bytes),'prospective HTML rendering differs')
 return dict(status='verified',schema='forensic-investigator-export/v1',caseId=s['caseId'],reportSha256=manifest['reportSha256'],selectionSha256=r['selectionSha256'],analystFindings=len(fs),questions=len(qs),figuresVerified=len(figures),reusedReceiptPackages=len(nested),filesVerified=len(manifest['files']),nestedReceipts=result['nestedReceipts'],scope='EXPLICIT_SELECTED_ANALYST_DOCUMENTATION;NO_AUTHENTICITY_OR_SCIENTIFIC_QUALIFICATION')

def native_video(nr):
 """An F7.4 report in the shape F7.2's anchor association reads: the same exact primary PTS, origin and time base."""
 if nr.get('method')!='video-window-inspection/v1':return nr
 return {'policy':{'streamIndex':nr['policy']['streamIndex']},'selection':{'sourceFirstRawPts':nr['timing']['sourceFirstRawPts']},'sourceEncoding':{'timeBase':nr['timing']['streamTimeBase']},
         'frames':[{'outputOrdinal':f['outputOrdinal'],'rawPts':f['rawPts'],'sourceRelativeTime':f['sourceRelativeTime']}for f in nr['frames']],'previews':nr['previews'],'method':nr['method']}
def verify_video(a,inspection,navigation,ordinals,whole,retained,inner,parse,same):
 need(inspection['policy']['streamIndex']==a['streamIndex']and inspection['selection']['sourceFirstRawPts']==navigation['clockMapping']['sourceOriginPts']and same(inspection['sourceEncoding']['timeBase'],navigation['clockMapping']['sourceTimeBase']),'independent native/source clock origin')
 _,arts,_=inner(a['receipt']['receiptId']);desc=navigation['indexes']['source'];art=next(x['artifact']for x in arts if x['artifact']['sha256']==desc['sha256']);index=parse(retained(a['receipt']['receiptId'],art),8*1024**2);need(art['sha256']==a['sourceIndexSha256'],'source index pin');selected=[]
 for n in ordinals:
  f=next((x for x in inspection['frames']if x['outputOrdinal']==n),None);need(f is not None and f['rawPts']is not None and f['sourceRelativeTime']is not None,'native selected-frame coverage');matches=[x for x in index['frames']if x['rawPts']==f['rawPts']];need(len(matches)==1 and same(matches[0]['relativeTime'],f['sourceRelativeTime']),'ambiguous primary-PTS association');t=rat(f['sourceRelativeTime']);need(whole or rat(a['start'])<=t<rat(a['endExclusive']),'native figure/frame outside anchored interval');selected.append(t)
 need(not whole or selected[0]<=rat(a['start'])and selected[-1]>=rat(a['endExclusive']),'whole native interval claim exceeds actual coverage')

# Fixed prospective renderer mirror is defined below; historical HTML renderers
# are neither replaced nor reinterpreted by this module.
def escape(v):return str(v).replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace('"','&quot;').replace("'",'&#39;')
def anchor_label(f):
 a=f['anchor']
 if a is None:return 'No media location recorded; source-level human observation.'
 if a['kind']=='image-region':
  r=a['rectangle'];return f'Native stored-raster rectangle x={r["x"]}, y={r["y"]}, width={r["width"]}, height={r["height"]}; half-open pixel edges.'
 if a['kind']=='video-interval':return f'Display-relative interval [{a["start"]["numerator"]}/{a["start"]["denominator"]}, {a["endExclusive"]["numerator"]}/{a["endExclusive"]["denominator"]}) seconds. Provisional index rows {a["startIndexOrdinal"] if a["startIndexOrdinal"]is not None else "unavailable"} → {a["endIndexOrdinal"] if a["endIndexOrdinal"]is not None else "unavailable"}; these are not native frame identities.'
 return f'Occupied native sample-frame interval [{a["startSample"]}, {a["startSample"]+a["sampleCount"]}) at {a["sampleRate"]} Hz, stream {a["streamIndex"]}; capture/source PTS correspondence remains separate.'
def render_report(r,figure_bytes):
 e=escape;p=lambda x:'<p>'+e(x)+'</p>';lis=lambda xs:''.join('<li>'+e(x)+'</li>'for x in xs);question=lambda ident:next(q for q in r['questions']if q['event']['id']==ident)
 def figure(f):
  uri='data:'+f['mime']+';base64,'+base64.b64encode(figure_bytes[f['path']]).decode('ascii');image=f'<img src="{uri}" alt="{e(f["caption"])}"/>'
  if f['kind']=='IMAGE_REGION'and f['annotation']['kind']=='image-region':
   a=f['annotation'];z=a['rectangle'];image=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {a["nativeWidth"]} {a["nativeHeight"]}" role="img" aria-label="{e(f["caption"])}"><image href="{uri}" width="{a["nativeWidth"]}" height="{a["nativeHeight"]}"/><rect x="{z["x"]}" y="{z["y"]}" width="{z["width"]}" height="{z["height"]}" fill="none" stroke="#ff5a18" stroke-width="3" vector-effect="non-scaling-stroke"/></svg>'
  return '<figure>'+image+'<figcaption>'+e(f['caption'])+p(f'Figure SHA-256 {f["sha256"]}; {f["byteLength"]} bytes; receipt {f["receiptId"]}; recipe {f["recipe"]}.')+'</figcaption></figure>'
 selected=[q for q in r['questions']if any(s['eventId']==q['event']['id']for s in r['selection']['questions'])]
 question_html=''
 for q in selected or r['questions']:
  x=q['record'];question_html+='<article><h3>'+e(x['title'])+' <span>'+e(x['status'])+' · '+e(q['status'])+'</span></h3></article>'
 source_html=''.join('<li>'+e(s['originalFilename'])+' · '+str(s['original']['byteLength'])+' bytes · '+e(s['declaredMime']if s['declaredMime']is not None else'no declared MIME')+'</li>'for s in r['sources'])
 summary=''
 for f in r['findings']:
  x=f['record'];summary+='<article><h3>'+e(question(x['question']['eventId'])['record']['title'])+'</h3><p><strong>Analyst observation:</strong> '+e(x['observation'])+'</p><p><strong>Interpretation:</strong> '+e(x['interpretation']if x['interpretation']is not None else'UNKNOWN / no analyst interpretation recorded')+'</p><p><strong>Review:</strong> '+e(x['review']['status'])+' · '+e(f['status'])+'</p></article>'
 unresolved=''.join('<li>Unresolved question: '+e(q['record']['title'])+' ('+e(q['record']['status'])+').</li>'for q in r['questions']if q['record']['status']!='closed')
 intro='<header><p class="eyebrow">ZeroBandwidth Forensics · investigator report</p><h1>'+e(r['selection']['title'])+'</h1><h2>'+e(r['case']['title'])+'</h2>'+p(f'Case {r["case"]["id"]} · report {r["id"]} · recorded {r["createdAt"]}')+'<p class="scope">Analyst-authored observations and interpretations. Explicit selected evidence only. This report does not establish authenticity, manipulation, device attribution or scientific qualification.</p></header><section><h2>Questions investigated</h2>'+question_html+'<h2>Evidence considered</h2><ul>'+source_html+'</ul><h2>Investigation summary</h2>'+summary+'<h2>Major limitations and unresolved questions</h2><ul>'+lis(r['limitations'])+unresolved+'</ul></section>'
 findings=''
 for number,f in enumerate(r['findings'],1):
  x=f['record'];citations=''
  for c in x['citations']:
   rr=next(row['receipt']for row in r['receipts']if row['receipt']['id']==c['receiptId']);citations+='<article class="citation"><strong>'+e(c['relation'])+' · '+e(rr['analyzer']['id'])+' v'+e(rr['analyzer']['version'])+' · '+e(rr['completion'])+'</strong>'+p(f'Receipt {rr["id"]}; seal {rr["receiptSha256"]}; coverage choice {c["coverage"]["kind"]}.')
   for ident in c['findingIds']:
    value=next(v for v in rr['findings']if v['id']==ident);material=next(v for row in r['technicalReport']['receipts']if row['receipt']['id']==rr['id']for v in row['findingMaterials']if v['findingId']==ident);length=len(material['valueJson'].encode('utf-16-le'))//2;printed=material['valueJson']if length<=1600 else f'Structured value retained in full technical report; finding {ident}; {length} UTF-16 code units.'
    citations+='<p><strong>'+e(value['name'])+' ('+e(value['kind'])+')</strong></p><pre>'+e(printed)+'</pre>'+p('Recorded method '+value['method']+'; actual scope '+material['scopeJson'])+'<ul>'+lis(value['limitations'])+'</ul>'
   citations+='<details><summary>Exact receipt limitations</summary><ul>'+lis(rr['limitations'])+'</ul></details></article>'
  if not x['citations']:citations=p('Human observation only. No analyzer measurement is cited as support. Display provenance is not a measurement citation.')
  visuals=''.join(figure(v)for v in r['figures']if v['findingEventId']==f['event']['id']);missing=''.join(p('Visual reference unavailable: '+v['reason'])for v in r['figureUnavailable']if v['findingEventId']==f['event']['id']);source_name=next(s['originalFilename']for s in r['sources']if s['id']==x['source']['evidenceId'])
  findings+='<section class="support"><p class="eyebrow">Supporting finding '+str(number)+'</p><h2>'+e(question(x['question']['eventId'])['record']['title'])+'</h2>'+p(f'Finding revision {f["event"]["id"]}; {f["status"]}; analyst review {x["review"]["status"]}.')+'<h3>What the investigator observed</h3>'+p(x['observation'])+'<h3>Location and source</h3>'+p(source_name)+p(anchor_label(x))+visuals+missing+'<h3>Analyst interpretation</h3>'+p(x['interpretation']if x['interpretation']is not None else'UNKNOWN / no interpretation recorded')+'<h3>Analyst hypothesis</h3>'+p(x['hypothesis']if x['hypothesis']is not None else'No hypothesis recorded.')+'<h3>Supporting, contradicting and contextual instrument references</h3>'+citations+'<h3>Uncertainty, limitations and review</h3><ul>'+lis(x['limitations'])+'</ul>'+p(x['review']['note']or'No analyst review note recorded.')+'</section>'
 sources=''.join(p(f'{s["originalFilename"]} · evidence {s["id"]} · original {s["original"]["id"]} · SHA-256 {s["original"]["sha256"]} · {s["original"]["byteLength"]} bytes.')for s in r['sources'])
 receipt_refs=''.join(p(f'{x["receipt"]["id"]} · {" / ".join(x["roles"])} · {x["receipt"]["analyzer"]["id"]} v{x["receipt"]["analyzer"]["version"]} · {x["receipt"]["receiptSha256"]}')for x in r['receipts']);event_refs=''
 for x in r['questions']+r['findings']+r['context']:event_refs+=p(f'{x["record"]["kind"]} {x["record"]["entityId"]} · event {x["event"]["id"]} · SHA-256 {x["eventSha256"]} · {x["status"]}; supersedes {x["payload"]["previous"]["eventId"]if x["payload"]["previous"]else"none"}; superseded by {", ".join(x["supersededBy"])or"none"}.')
 appendix='<section class="appendix"><h2>Technical references and preserved corrections</h2>'+p('The archive retains the canonical investigator snapshot, unchanged F14 technical-report JSON/HTML and exact pre-existing receipt packages. Offline integrity verification does not independently verify an analyst statement.')+'<h3>Source identities</h3>'+sources+'<h3>Receipt roles</h3>'+receipt_refs+'<h3>Analyst revision references</h3>'+event_refs+p('Explicit original inclusion: '+('true'if r['selection']['includeOriginals']else'false')+'. Omitted originals cannot be rehashed offline.')+'</section>'
 return REPORT_TEMPLATE.replace('@@title@@',e(r['selection']['title'])).replace('@@intro@@',intro).replace('@@findings@@',findings).replace('@@appendix@@',appendix).encode()

REPORT_TEMPLATE='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>@@title@@</title><style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{font:13px/1.5 system-ui,sans-serif;color:#162b3a;background:white;max-width:1050px;margin:30px auto;padding:0 24px}h1{font-size:30px;line-height:1.2}h2{font-size:21px;border-bottom:1px solid #afbdc7;padding-bottom:5px;margin-top:24px}h3{font-size:15px;margin:16px 0 5px}h3 span{font-size:11px;color:#435766}p{margin:6px 0;overflow-wrap:anywhere}.eyebrow{text-transform:uppercase;letter-spacing:.08em;font-size:11px;font-weight:bold}.scope{border-left:4px solid #23495d;padding:12px;background:#edf2f5}article{margin:12px 0}li{margin:5px 0}figure{margin:16px 0;border:1px solid #bcc8ce;padding:10px;break-inside:avoid}figure img,figure svg{display:block;width:100%;max-height:115mm;object-fit:contain}figcaption{font-size:11px;color:#405363;overflow-wrap:anywhere}pre{font:11px/1.4 monospace;white-space:pre-wrap;overflow-wrap:anywhere;border-left:2px solid #d0d9df;padding:8px;max-height:none}.citation{padding:10px;background:#f4f7f9;border:1px solid #dae2e7}.appendix{font-size:10px}.appendix p{margin:5px 0}details{margin:10px 0}@media print{body{font-size:10pt;margin:0;padding:0;max-width:none}h1{font-size:24pt}h2{font-size:16pt}h3{font-size:12pt}.support,.appendix{break-before:page}h2,h3{break-after:avoid}pre{font-size:8pt}figcaption{font-size:8pt}.appendix{font-size:7.5pt}details{display:block}details>summary{display:none}details>*{display:block}header{break-after:avoid}}</style></head><body>@@intro@@@@findings@@@@appendix@@<footer>forensic-investigator-report/v1 · analyst documentation; no new native measurement</footer></body></html>'
