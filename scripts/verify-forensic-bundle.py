#!/usr/bin/env python3
"""Offline integrity verifier. Python standard library only; never extracts or decodes media."""
import argparse
import hashlib
import json
import os
import re
import stat
import sys
from types import SimpleNamespace

MAX_MEMBERS = 20000
MAX_ARCHIVE_BYTES = 4 * 1024 ** 3
MAX_JSON_BYTES = 16 * 1024 ** 2
MAX_CASE_ARCHIVE_BYTES = 512 * 1024 ** 2
CASE_REPORT_LIMITATIONS = [
    "This report contains explicit selected records only. It is not whole-case, whole-video or whole-recording verification.",
    "Recorded observations, measurement scopes, requested parameters, failures and UNKNOWN are preserved. Selection and formatting do not create a new forensic measurement or qualification.",
    "Analyst notes and supplied transformation declarations are separate from measurements. Documentation, byte equality and matching metadata do not establish shared origin, transformation execution or authenticity.",
    "Hashes establish integrity relative to retained records and the exported package. Acquisition authenticity, trusted capture time and legal chain of custody remain unestablished.",
]


def known_json(raw, maximum=1048576, maximum_depth=16):
    """Strict data parser for the optional F13 member/manifest only.
    Historical bundle JSON behavior remains unchanged. No media is decoded.
    """
    import math
    def fail(message):raise ValueError('known transformation integrity: '+message)
    if not isinstance(raw,bytes) or not 0<len(raw)<=maximum:fail('JSON byte bound exceeded')
    def pairs(items):
        row={}
        for key,value in items:
            if key in row:fail('duplicate decoded JSON key')
            row[key]=value
        return row
    def integer(token):
        if token=='-0':fail('negative-zero JSON integer')
        value=int(token)
        if abs(value)>9007199254740991:fail('unsafe JSON integer')
        return value
    def floating(token):
        value=float(token)
        if not math.isfinite(value) or value==0 and token.startswith('-'):fail('nonfinite/negative-zero JSON')
        return int(value) if value.is_integer() and abs(value)<=9007199254740991 else value
    def constant(_):fail('nonfinite JSON token')
    # Match the existing UTF-8 TextDecoder: one leading UTF-8 BOM is consumed,
    # while the original artifact's complete bytes remain independently hashed.
    try:value=json.loads(raw.decode('utf-8-sig','strict'),object_pairs_hook=pairs,parse_int=integer,parse_float=floating,parse_constant=constant)
    except (UnicodeError,RecursionError) as error:fail('malformed UTF-8 or excessive JSON nesting: '+str(error))
    def walk(row,depth):
        if depth>maximum_depth:fail('JSON nesting exceeds bound')
        if isinstance(row,str):
            try:row.encode('utf-8','strict')
            except UnicodeError:fail('unpaired JSON surrogate')
        elif isinstance(row,dict):
            for key,item in row.items():walk(key,depth+1);walk(item,depth+1)
        elif isinstance(row,list):
            for item in row:walk(item,depth+1)
    walk(value,0)
    return value


def validate_known_transformations(raw, spec, receipt, by_id, by_output, by_original, read_manifest):
    """Known lineage is supplied declaration context, never execution proof.
    Extra artifacts are acquired originals only, with no new derived grant.
    Offline current status is scoped to the exported context, whose completeness
    relative to a live case is not independently established by this package.
    """
    from datetime import datetime
    def fail(message):raise ValueError('known transformation integrity: '+message)
    def need(condition,message):
        if not condition:fail(message)
    def closed(value,keys,name):need(type(value)is dict and set(value)==set(keys),name+' fields differ');return value
    def uid(value):need(type(value)is str and re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',value),'noncanonical UUID');return value
    def sha(value):need(type(value)is str and re.fullmatch('[0-9a-f]{64}',value),'invalid SHA-256');return value
    def text(value,maximum,empty=False,generic=False):
        need(type(value)is str,'invalid text')
        try:size=len(value.encode('utf-16-le','strict'))//2
        except UnicodeError:fail('malformed text')
        need(size<=maximum and (empty or value.strip()),'text bound exceeded')
        if not generic:need(re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]',value)is None,'unsupported text control')
        return value
    def number(value):need(type(value)is int and 0<=value<=9007199254740991,'unsafe byte length');return value
    def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False)
    def digest(value):return hashlib.sha256(canonical(value).encode('utf-8')).hexdigest()
    def identity(value):
        closed(value,('sha256','byteLength'),'manifest identity');sha(value['sha256']);number(value['byteLength']);return value
    def operation(value):
        closed(value,('name','tool','toolVersion','description'),'operation');text(value['name'],120);text(value['description'],1000,True)
        for key,maximum in [('tool',200),('toolVersion',100)]:
            if value[key]is not None:text(value[key],maximum)
        return value
    def endpoint(value,acquired=False):
        closed(value,('evidenceId','artifact'),'endpoint');uid(value['evidenceId']);artifact=value['artifact']
        closed(artifact,('id','sha256','byteLength','role','storage','objectKey'),'original artifact');uid(artifact['id']);sha(artifact['sha256']);number(artifact['byteLength'])
        need(artifact['role']=='encoded-original' and artifact['storage']=='originals' and artifact['objectKey']==artifact['sha256'],'endpoint is not an immutable original')
        if acquired:
            acquisition=by_original.get(artifact['id'])
            need(by_id.get(artifact['id'],{}).get('artifact')==artifact and acquisition and acquisition.get('id')==value['evidenceId'] and acquisition.get('caseId')==receipt['caseId'] and acquisition.get('original')==artifact,'endpoint acquisition/case/pin differs')
        return value
    def manifest(value):
        closed(value,('schema','source','target','operation','documentation'),'manifest');need(value['schema']=='forensic-known-transformation-manifest/v1','manifest schema differs')
        identity(value['source']);identity(value['target']);operation(value['operation']);text(value['documentation'],1500,True);return value
    def byte_relation(declaration):
        a,b=declaration['source']['artifact'],declaration['target']['artifact']
        return 'SAME_SHA256_AND_LENGTH' if (a['sha256'],a['byteLength'])==(b['sha256'],b['byteLength']) else 'DIFFERENT_SHA256_OR_LENGTH'
    def declaration(value):
        closed(value,('schema','caseId','source','target','operation','manifest','support','byteIdentity','inferences','note','supersedes'),'declaration')
        need(value['schema']=='forensic-known-transformation/v1' and value['caseId']==receipt['caseId'],'declaration schema/case differs');uid(value['caseId'])
        endpoint(value['source']);endpoint(value['target']);need(value['source']['evidenceId']!=value['target']['evidenceId'],'same acquired endpoint used twice')
        if value['operation']is not None:operation(value['operation'])
        material=value['manifest']
        if material is not None:
            closed(material,('endpoint','material'),'recorded manifest');endpoint(material['endpoint']);manifest(material['material'])
            need(value['operation']is not None and material['endpoint']['artifact']['byteLength']<=16384,'manifest requires bounded original and operation')
            need(material['material']['operation']==value['operation'],'manifest operation differs')
            for key in ('source','target'):need(material['material'][key]=={field:value[key]['artifact'][field] for field in ('sha256','byteLength')},'manifest ordered endpoint differs')
        support='DOCUMENTED_DECLARATION' if material is not None else 'ANALYST_DECLARATION' if value['operation']is not None else 'UNKNOWN'
        need(value['support']==support and value['byteIdentity']==byte_relation(value),'support or recorded byte relation differs')
        need(value['inferences']=={'sharedOrigin':'UNKNOWN','transformationExecuted':'UNKNOWN','authenticity':'UNKNOWN'},'unsupported causal/authenticity inference')
        text(value['note'],1500,True)
        if value['supersedes']is not None:uid(value['supersedes'])
        text(canonical(value),8000,True)
        return value
    def event(value):
        closed(value,('id','caseId','kind','actor','at','subjectId','details'),'audit event');uid(value['id']);uid(value['caseId']);uid(value['subjectId'])
        need(value['caseId']==receipt['caseId'] and value['actor']=='local-analyst' and value['kind']in ('human-note','supersession'),'foreign/unsupported audit context')
        text(value['at'],40)
        try:need(re.fullmatch(r'\d{4}-\d{2}-\d{2}T.*Z',value['at']) and datetime.fromisoformat(value['at'].replace('Z','+00:00')),'invalid audit UTC time')
        except ValueError:fail('invalid audit UTC time')
        details=closed(value['details'],('note','supersedes'),'audit details');text(details['note'],8000,generic=True)
        if details['supersedes']is not None:uid(details['supersedes'])
        need(value['kind']==('human-note' if details['supersedes']is None else 'supersession') and value['subjectId']==(details['supersedes'] or value['caseId']),'audit subject/supersession differs')
        typed=None
        try:candidate=json.loads(details['note'])
        except (ValueError,RecursionError):candidate=None
        if type(candidate)is dict and candidate.get('schema')=='forensic-known-transformation/v1':
            typed=declaration(known_json(details['note'].encode('utf-8'),32000,8))
            need(details['note']==canonical(typed) and typed['supersedes']==details['supersedes'],'canonical declaration/audit text differs')
        return typed
    doc=closed(known_json(raw),('schema','caseId','receiptId','statusScope','declarations','relatedAudit'),'export section')
    need(doc['schema']=='forensic-known-transformations-export/v1' and doc['caseId']==receipt['caseId'] and doc['receiptId']==receipt['id'] and doc['statusScope']=='EXPORTED_CONTEXT_ONLY','export receipt/case/status scope differs')
    need(type(doc['declarations'])is list and 1<=len(doc['declarations'])<=8 and type(doc['relatedAudit'])is list and len(doc['relatedAudit'])<=64,'selected declaration/context count exceeds bound')
    events,typed,selected={}, {},[]
    for row in doc['declarations']+doc['relatedAudit']:
        expected=('event','eventSha256','declaration','status','supersededBy','verification','recordedByteIdentity','currentByteIdentity','referenceRole') if 'declaration'in row else ('event','eventSha256')
        closed(row,expected,'selected/context row');item=row['event'];parsed=event(item);sha(row['eventSha256'])
        need(row['eventSha256']==digest(item) and item['id']not in events,'event hash differs or duplicate audit context')
        events[item['id']]=item;typed[item['id']]=parsed
        if 'declaration'in row:
            need(parsed is not None and row['declaration']==parsed,'selected event is not its exact typed declaration');selected.append(row)
    need(len(selected)==len(doc['declarations']),'context row substituted for selection')
    need(len(events)<=64,'combined selected/context event count exceeds 64')
    roots=set()
    for row in selected:
        cursor=row['event']['id'];seen=set();ordered=[row['declaration'][key] for key in ('source','target')]
        while cursor is not None:
            need(cursor not in seen and cursor in events and typed[cursor]is not None,'cyclic or missing typed ancestor')
            seen.add(cursor);roots.add(cursor)
            need([typed[cursor][key] for key in ('source','target')]==ordered,'typed correction changes ordered endpoint pins')
            cursor=typed[cursor]['supersedes']
    for key,item in events.items():
        need(key in roots or item['kind']=='supersession' and item['details']['supersedes']in roots,'unrelated audit context')
        if item['details']['supersedes']is not None:
            parent=events.get(item['details']['supersedes']);need(parent is not None,'missing supersession parent')
            need(datetime.fromisoformat(parent['at'].replace('Z','+00:00'))<=datetime.fromisoformat(item['at'].replace('Z','+00:00')),'audit correction predates its parent')
        if typed[key]is not None and key not in roots:
            parent=typed[item['details']['supersedes']]
            need([typed[key][k] for k in ('source','target')]==[parent[k] for k in ('source','target')],'context typed correction changes ordered endpoints')
    # Traverse only the actual sealed receipt closure. Added declared references
    # must not manufacture the anchor that authorizes their own inclusion.
    anchor=set();visiting=set();anchored=set()
    def original_closure(artifact):
        if artifact['id']in anchored:return
        need(artifact['id']not in visiting,'receipt closure cycle');visiting.add(artifact['id'])
        if artifact['storage']=='originals':anchor.add(artifact['id'])
        else:
            d=by_output.get(artifact['id']);need(d is not None,'receipt derived closure missing')
            for parent in d['parents']:original_closure(parent)
        visiting.remove(artifact['id'])
        anchored.add(artifact['id'])
    for artifact in receipt['inputs']+receipt['outputs']:original_closure(artifact)
    observations=[]
    for row in selected:
        d=row['declaration'];pair=[endpoint(d[key],True) for key in ('source','target')]
        need(any(e['artifact']['id']in anchor or any(i.get('evidenceId')==e['evidenceId'] for i in spec['inputs']) for e in pair),'selected declaration has no real receipt endpoint')
        relation=byte_relation(d)
        need(row['recordedByteIdentity']==row['currentByteIdentity']==relation and row['referenceRole']=='DECLARED_REFERENCE' and row['verification']=='SELECTED_ARTIFACTS_REVERIFIED','export host byte observation or declared-reference role differs')
        corrections=sorted(item['id'] for item in events.values() if item['kind']=='supersession' and item['details']['supersedes']==row['event']['id'])
        need(type(row['supersededBy'])is list and sorted(row['supersededBy'])==corrections and len(set(row['supersededBy']))==len(row['supersededBy']) and row['status']==('SUPERSEDED' if corrections else 'CURRENT'),'status differs within exported context')
        bytes_present=all(by_id[e['artifact']['id']]['file']is not None for e in pair)
        manifest_status='NOT_SUPPLIED'
        if d['manifest']is not None:
            endpoint(d['manifest']['endpoint'],True);a=d['manifest']['endpoint']['artifact']
            if by_id[a['id']]['file']is None:manifest_status='UNAVAILABLE_ORIGINALS_OMITTED'
            else:
                material=manifest(known_json(read_manifest(a,16384),16384,8));need(material==d['manifest']['material'],'retained manifest bytes differ from recorded material');manifest_status='VERIFIED_PACKAGE_BYTES'
        observations.append({'eventId':row['event']['id'],'recordedByteIdentity':row['recordedByteIdentity'],'exportHostByteIdentity':row['currentByteIdentity'],
            'offlineByteIdentity':relation if bytes_present else None,'offlineVerification':'VERIFIED_PACKAGE_BYTES' if bytes_present else 'UNAVAILABLE_ORIGINALS_OMITTED',
            'manifestVerification':manifest_status,'status':row['status'],'statusScope':'EXPORTED_CONTEXT_ONLY'})
    return {'schema':'forensic-known-transformations-verification/v1','statusScope':'EXPORTED_CONTEXT_ONLY','declarations':observations,
        'limits':'Supplied declarations and exported audit context only; no proof of full-case correction completeness, transformation execution, shared origin or authenticity. Unselected context artifact bytes are not verified.'}

def validate_execution_profile(spec):
    """Offline schema dispatch: historical CPU bytes remain v1; GPU is v2.
    Integrity does not establish that this runtime was qualified or performed.
    """
    schema=spec.get('schema');limits=spec.get('resources');analyzer=spec.get('analyzer',{}).get('id')
    gpu_ids=('gaussian-train','spatial-render','spatial-runtime-probe')
    if schema not in ('forensic-experiment/v1','forensic-experiment/v2') or not isinstance(limits,dict):raise ValueError('unsupported experiment resource schema')
    gpu=schema=='forensic-experiment/v2'
    if set(limits)!={'ramBytes','scratchBytes','threads','timeoutSeconds','gpu'}|({'gpuProfile'} if gpu else set()) or type(limits['gpu']) is not bool or limits['gpu']!=gpu or (analyzer in gpu_ids)!=gpu:raise ValueError('experiment GPU profile binding differs')
    for key,maximum in [('ramBytes',128*1024**3),('scratchBytes',64*1024**3),('threads',64),('timeoutSeconds',3600)]:
        if type(limits[key]) is not int or not 1<=limits[key]<=maximum:raise ValueError('experiment resource bound invalid')
    if gpu:
        profile={'schema':'forensic-gpu-profile/v1','id':'spatial-cuda/v1','addressSpaceBytes':1099511627776,'maxTasks':64,'deviceMemoryBudgetBytes':8589934592}
        if limits['gpuProfile']!=profile or any(type(limits['gpuProfile'].get(k)) is not type(v) for k,v in profile.items()):raise ValueError('unsupported GPU profile')
        expected={'ramBytes':17179869184,'scratchBytes':268435456,'threads':2,'timeoutSeconds':1800 if analyzer=='gaussian-train' else 300 if analyzer=='spatial-render' else 120,'gpu':True,'gpuProfile':profile}
        if limits!=expected:raise ValueError('GPU resource limits differ from the closed profile')

def inspection_display_parent(derivation, spec, by_output):
    """Only video-inspection/v1 PNGs may use their exact same-attempt native
    frame as parent. Historical/other outputs retain ordered input authority.
    This verifies lineage only; it never decodes or certifies image content.
    """
    if (spec.get('analyzer', {}).get('id') != 'video-inspection' or spec['analyzer'].get('version') != '1'
            or spec.get('resources', {}).get('gpu') is not False or derivation['output'].get('role') != 'display-proxy'
            or derivation['output'].get('storage') != 'derived' or len(spec.get('inputs', [])) != 1
            or len(derivation.get('parents', [])) != 1):
        return False
    policy = spec.get('parameters', {})
    if (set(policy) != {'version', 'streamIndex', 'startOrdinal', 'frameCount'} or policy['version'] != 'video-inspection/v1'
            or any(type(policy[k]) is not int for k in ('streamIndex', 'startOrdinal', 'frameCount'))
            or not 0 <= policy['streamIndex'] <= 31 or not 0 <= policy['startOrdinal'] <= 8190
            or not 2 <= policy['frameCount'] <= 16 or policy['startOrdinal'] + policy['frameCount'] > 8192):
        return False
    source, parent = spec['inputs'][0], derivation['parents'][0]
    match = re.fullmatch(r'preview-([0-9]{3})\.png', derivation.get('outputName', ''))
    if (not match or int(match[1]) >= policy['frameCount'] or source.get('role') != 'source'
            or source['artifact'].get('role') != 'encoded-original' or source['artifact'].get('storage') != 'originals'
            or derivation.get('evidenceId') != source['evidenceId'] or derivation.get('caseId') != spec['caseId']
            or derivation.get('experimentId') != spec['id'] or parent.get('role') != 'native-decoded'
            or parent.get('storage') != 'derived' or parent.get('byteLength', 0) < 1):
        return False
    native = by_output.get(parent['id'])
    return bool(native and native['output'] == parent and native.get('outputName') == 'frame-' + match[1] + '.raw'
                and native.get('attemptId') == derivation['attemptId'] and native.get('experimentId') == spec['id']
                and native.get('caseId') == spec['caseId'] and native.get('evidenceId') == source['evidenceId']
                and native.get('analyzer') == spec['analyzer'] and native.get('parametersSha256') == spec['parametersSha256']
                and native.get('parents') == [entry['artifact'] for entry in spec['inputs']])


def capture_residual_display_parent(derivation, spec, by_output):
    """Only this F8.1 display may parent its specifically selected retained raw.
    No new analyzer or other artifact receives generic derived-input authority.
    """
    try:
        if (spec.get('analyzer', {}).get('id') != 'capture-residual' or spec['analyzer'].get('version') != '1'
                or spec.get('resources', {}).get('gpu') is not False or derivation['output'].get('role') != 'display-proxy'
                or derivation['output'].get('storage') != 'derived' or len(derivation.get('parents', [])) != 1):
            return False
        policy = spec.get('parameters', {}).get('policy')
        sources = spec.get('parameters', {}).get('sources')
        match = re.fullmatch(r'preview-00([01])\.png', derivation.get('outputName', ''))
        if (policy != {'version':'capture-residual-repeatability/v1','inputKind':'CONTROLLED_DEMONSTRATION'}
                or type(sources) is not list or len(sources) != 2 or not match):
            return False
        source = sources[int(match[1])]
        parent = derivation['parents'][0]
        native = by_output.get(parent['id'])
        return bool(parent == source['nativeArtifact'] and parent.get('role') == 'native-decoded'
                    and parent.get('storage') == 'derived' and derivation.get('caseId') == spec['caseId']
                    and derivation.get('experimentId') == spec['id'] and derivation.get('evidenceId') == source['evidenceId']
                    and any(entry.get('evidenceId') == source['evidenceId'] and entry.get('role') == 'capture-native-frame'
                            and entry.get('artifact') == parent for entry in spec.get('inputs', []))
                    and native and native.get('caseId') == spec['caseId'] and native.get('evidenceId') == source['evidenceId']
                    and native.get('experimentId') == source['pixel']['specId'] and native.get('outputName') == 'frame-000.raw'
                    and native.get('analyzer', {}).get('id') == 'pixel-domain' and native.get('output') == parent)
    except (KeyError, TypeError, ValueError):
        return False


def audio_display_parent(derivation, spec, by_output):
    """Only F10.1's same-attempt selected PCM may parent its fixed WAV proxy."""
    try:
        if (spec['analyzer']['id'] != 'audio-inspection' or spec['analyzer']['version'] not in ('1','2')
                or spec['resources']['gpu'] is not False or len(spec['inputs']) != 1
                or derivation['outputName'] != 'audio-03-preview.wav'
                or derivation['output']['role'] != 'display-proxy' or derivation['output']['storage'] != 'derived'
                or len(derivation['parents']) != 1):return False
        parent = derivation['parents'][0]; raw = by_output.get(parent['id']); source = spec['inputs'][0]
        return bool(raw and parent['role'] == 'native-decoded' and parent['storage'] == 'derived'
                    and raw['output'] == parent and raw['outputName'] == 'audio-02-selected.raw'
                    and raw['attemptId'] == derivation['attemptId'] and raw['experimentId'] == derivation['experimentId'] == spec['id']
                    and raw['caseId'] == derivation['caseId'] == spec['caseId']
                    and raw['evidenceId'] == derivation['evidenceId'] == source['evidenceId']
                    and raw['analyzer'] == derivation['analyzer'] == spec['analyzer']
                    and raw['parametersSha256'] == derivation['parametersSha256'] == spec['parametersSha256']
                    and raw['parents'] == [source['artifact']])
    except (KeyError, TypeError, ValueError):return False


# Identical to FORENSIC_FAILURE_REASONS in lib/forensics/failure-reasons.ts.
WORKER_FAILURE_REASONS = {'metadata-parser-diagnostic': ('output-validation', 'A parser diagnostic prevents successful bounded metadata context coverage.')}
WORKER_FAILURE_CLASS_PREFIX = {'output-validation': 'Output validation refused the analyzer result'}


def worker_failure_notice(receipt):
    """(outcome, reason code or None) when a failed receipt's only finding is the worker's exact notice.

    Cockpit's worker seals that execution-status notice when it, not the analyzer, ends an attempt. It
    records why no result exists and is never an observation about the media, so it is recognized only
    whole: no service execution, a registered classification bound to its own sentence, and every finding
    and limitation equal to what the worker writes for that detail. Anything else returns None. The detail
    bound counts UTF-16 code units, exactly as the application's receipt parser and recognizer do.
    """
    try:
        execution=receipt['execution'];detail=execution['detail'];outcome=execution['outcome'];classified='failure' in execution
        if (receipt['completion']!='failed' or receipt['id']!=receipt['attemptId']
                or set(execution)!={'outcome','detail','launch','preparation','application'}|({'failure'}if classified else set())
                or outcome not in ('failed','refused','cancelled') or type(detail)is not str or not detail.strip() or len(detail.encode('utf-16-le','surrogatepass'))//2>4096
                or any(execution[key]is not None and type(execution[key])is not dict for key in ('launch','preparation','application'))):return None
        code=None
        if classified:
            failure=execution['failure'];code=failure.get('code')if type(failure)is dict else None
            known=WORKER_FAILURE_REASONS.get(code)if type(code)is str else None
            if (not known or outcome!='failed'
                    or not case_json_equal(failure,{'schema':'forensic-worker-failure/v1','class':known[0],'code':code})
                    or detail!=WORKER_FAILURE_CLASS_PREFIX[known[0]]+' ('+code+'): '+known[1]+" No observation was published; the analyzer's outputs are retained only as unverified material of this failed record."):return None
        notice={'id':'analysis-unavailable','kind':'unknown','name':'Analyzer result unavailable','value':detail,'unit':None,'method':'cockpit-forensic-worker/v1',
                'scope':{'attemptId':receipt['attemptId'],'outcome':outcome},'supportingEvidence':[],'contradictingEvidence':[],'limitations':[detail]}
        if not case_json_equal(receipt['findings'],[notice]) or not case_json_equal(receipt['limitations'],[detail,'No tool observation or media finding is inferred from this execution outcome.']):return None
        return outcome,code
    except (KeyError,TypeError,AttributeError):return None


def validate_audio_inspection(spec, receipt, by_output, read_artifact):
    """Independent stdlib verification of source-bound native samples and timing.

    No bundle code is imported, original media decoded, or executable launched.
    This recomputation establishes package consistency, never acquisition truth.
    """
    # Failed, refused and cancelled attempts retain ordinary package integrity
    # and lineage verification without inventing a successful measurement/WAV.
    if receipt.get('completion') != 'complete':
        if spec.get('analyzer',{}).get('id')=='audio-inspection'and spec['analyzer'].get('version')=='2'and receipt.get('findings')and not worker_failure_notice(receipt):
            raise ValueError('audio inspection integrity: failed revision2 receipt supplies public findings')
        return
    import math
    import struct
    import zlib
    from fractions import Fraction
    def fail(message):raise ValueError('audio inspection integrity: ' + message)
    def need(condition,message):
        if not condition:fail(message)
    def closed(value,keys,name):need(type(value) is dict and set(value)==set(keys),name+' fields differ');return value
    def integer(value,low,high):need(type(value) is int and low<=value<=high,'integer exceeds fixed audio domain');return value
    def parsed(raw):
        def pairs(items):
            result={}
            for key,value in items:need(key not in result,'duplicate JSON field');result[key]=value
            return result
        def floating(text):
            value=float(text);need(math.isfinite(value) and not(value==0 and text.startswith('-')),'nonfinite/negative-zero JSON');return value
        def integral(text):need(text!='-0','negative-zero JSON');return int(text)
        return json.loads(raw,object_pairs_hook=pairs,parse_float=floating,parse_int=integral,parse_constant=lambda _:fail('nonfinite JSON'))
    def ratio(value,denominator=None):
        value=Fraction(value,denominator) if denominator is not None else Fraction(value)
        need(max(len(str(value.numerator)),len(str(value.denominator)))<=256,'rational exceeds fixed digits')
        return {'numerator':str(value.numerator),'denominator':str(value.denominator)}
    def frac(value):
        if value is None:return None
        closed(value,('numerator','denominator'),'rational')
        need(all(type(value[k]) is str and len(value[k])<=256 and re.fullmatch(r'0|-?[1-9][0-9]*',value[k]) for k in value),'invalid exact rational strings')
        need(int(value['denominator'])>0,'nonpositive denominator');r=Fraction(int(value['numerator']),int(value['denominator']))
        need(ratio(r)==value,'nonreduced exact rational');return r
    def tick(value):
        if value is None or value in ('N/A','NOPTS','AV_NOPTS_VALUE'):return None
        need(type(value) in (str,int) and re.fullmatch(r'0|-?[1-9][0-9]{0,18}',str(value)),'invalid native timestamp')
        n=int(value);need(-(2**63)<n<=2**63-1,'timestamp outside signed native domain');return str(n)
    def tb(value):
        if value in (None,'N/A','0/0'):return None
        need(type(value) is str and re.fullmatch('[1-9][0-9]*/[1-9][0-9]*',value),'invalid timebase')
        f=Fraction(value);need(max(f.numerator,f.denominator)<=2147483647,'timebase exceeds native domain');return ratio(f)
    def observed_clock(value,base,**extras):
        value=tick(value)
        return {**extras,'rawPts':value,'timeBase':base,'presentationTime':ratio(int(value)*frac(base)) if value is not None and base is not None else None}
    def norm_layout(value):
        return None if value is None or value=='unknown' or re.fullmatch(r'[0-9]+ channels?',str(value)) else value
    revision=spec.get('analyzer',{}).get('version');need(spec.get('analyzer',{}).get('id')=='audio-inspection'and revision in('1','2'),'actual audio analyzer revision differs')
    policy=closed(spec['parameters'],('version','streamIndex','startSample','sampleCount','videoStreamIndex'),'policy')
    need(policy['version']=='audio-inspection/v1','method differs');integer(policy['streamIndex'],0,31)
    first=integer(policy['startSample'],0,2879998);n=integer(policy['sampleCount'],2,262144);need(first+n<=2880000,'selection end exceeds bound')
    if policy['videoStreamIndex'] is not None:integer(policy['videoStreamIndex'],0,31);need(policy['videoStreamIndex']!=policy['streamIndex'],'same audio/video stream')
    cpu={'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    need(spec['resources']==cpu and spec['resources']['gpu'] is False and receipt['completion']=='complete','incomplete or changed CPU profile')
    need(len(spec['inputs'])==1,'audio requires one original');source=spec['inputs'][0];original=source['artifact']
    need(source['role']=='source' and source['ordinal']==0 and original['role']=='encoded-original' and original['storage']=='originals'
         and receipt['inputs']==[original],'original source binding differs');integer(original['byteLength'],1,134217728)
    expected_source={key:source[key] if key=='evidenceId' else original[key] for key in ('evidenceId','sha256','byteLength')}
    names={}
    for artifact in receipt['outputs']:
        d=by_output.get(artifact['id']);need(d is not None and d['output']==artifact,'missing output lineage');name=d['outputName']
        need(name not in names,'duplicate output name');names[name]=artifact
        role='native-decoded' if name in ('audio-01-prefix.raw','audio-02-selected.raw') else 'display-proxy' if name=='audio-03-preview.wav' else 'analysis-report'
        need(artifact['role']==role and artifact['storage']=='derived' and d['evidenceId']==source['evidenceId'],'output role/source differs')
        if role=='display-proxy':need(audio_display_parent(d,spec,by_output),'WAV selected native parent differs')
        else:need(d['parents']==[original],'output original parent differs')
    expected_names={'audio-input.json','report.json','audio-01-prefix.raw','audio-02-selected.raw','audio-03-preview.wav'}|{'command-%02d.%s'%(i,e) for i in range(1,6) for e in ('stdout','stderr')}
    if revision=='2':expected_names|={'audio-encoding-endpoints.json','command-06.stdout','command-06.stderr'}
    need(set(names)==expected_names and len(receipt['outputs'])==len(expected_names),'fixed output closure differs')
    def read(name,maximum):return read_artifact(names[name],maximum)
    report=parsed(read('report.json',4194304));closed(report,('schema','method','methodSourceSha256','applicability','reason','scientificStatus','input','policy','decoder','declarations','native','retained','coverage','frames','selectionMap','channels','timing','packetAlignment','preview','commandRecipe','inferences','limits','limitations'),'report')
    need(report['schema']=='forensic-audio-inspection/v1' and report['method']=='audio-inspection/v1'
         and report['applicability']=='APPLICABLE' and report['reason'] is None
         and report['scientificStatus']=='DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT'
         and report['input']==expected_source and report['policy']==policy,'report source/policy/status differs')
    need(type(report['methodSourceSha256']) is str and re.fullmatch('[0-9a-f]{64}',report['methodSourceSha256']),'missing owned source pin')
    decoder={'ffmpegSha256':'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',
             'ffprobeSha256':'94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
             'ffmpegVersionFirstLine':'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
             'ffprobeVersionFirstLine':'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers','byteOrder':'little-endian'}
    need(report['decoder']==decoder,'pinned installed decoder differs')
    need(parsed(read('audio-input.json',131072))=={'schema':'forensic-audio-inspection-input/v1','input':expected_source,'policy':policy,'decoder':decoder,'methodSourceSha256':report['methodSourceSha256']},'retained config differs')
    need(parsed(read('command-05.stdout',4194304))==report,'owned measurement stdout differs from report')
    retained=report['retained'];closed(retained,('header','frameProbe','packetProbe','decoderLog','prefixRaw','selectedRaw'),'retained')
    blobs={}
    for key,name,cap in [('header','command-01.stdout',1048576),('frameProbe','command-02.stdout',8388608),('packetProbe','command-03.stdout',4194304),('decoderLog','command-04.stderr',4194304),('prefixRaw','audio-01-prefix.raw',92160000),('selectedRaw','audio-02-selected.raw',8388608)]:
        raw=read(name,cap);blobs[key]=raw
        need(retained[key]=={'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)},'retained artifact descriptor differs')
    header=parsed(blobs['header']);probe=parsed(blobs['frameProbe']);packet_probe=parsed(blobs['packetProbe'])
    streams=header.get('streams');need(type(streams) is list and len(streams)<=64,'unbounded streams')
    audios=[s for s in streams if s.get('index')==policy['streamIndex'] and s.get('codec_type')=='audio'];need(len(audios)==1,'wrong selected audio stream');audio=audios[0]
    videos=[s for s in streams if s.get('index')==policy['videoStreamIndex'] and s.get('codec_type')=='video'] if policy['videoStreamIndex'] is not None else []
    need(policy['videoStreamIndex'] is None or len(videos)==1,'wrong selected optional video');video=videos[0] if videos else None
    native=closed(report['native'],('nativeSampleFormat','storedSampleFormat','scalarBits','sampleRate','channelCount','channelLayout','channelLabels','channelOrder','byteOrder','scalarScaleDenominator','conversion'),'native domain')
    domains={'s16':('s16le','s16',16,32768),'s16p':('s16le','s16',16,32768),'s32':('s32le','s32',32,2147483648),'s32p':('s32le','s32',32,2147483648),'flt':('f32le','flt',32,2**149),'fltp':('f32le','flt',32,2**149)}
    fmt=native['nativeSampleFormat'];need(fmt in domains,'unsupported format');stored,packed,bits,scale=domains[fmt]
    c=integer(native['channelCount'],1,8);rate=integer(native['sampleRate'],1,192000);b=bits//8;stride=c*b
    need(native=={'nativeSampleFormat':fmt,'storedSampleFormat':stored,'scalarBits':bits,'sampleRate':rate,'channelCount':c,
                 'channelLayout':norm_layout(audio.get('channel_layout')),'channelLabels':[None]*c,'channelOrder':'native-decoder-order',
                 'byteOrder':'little-endian','scalarScaleDenominator':str(scale),'conversion':'same-width-native-to-packed-le/v1'}
         and audio.get('sample_fmt')==fmt and str(audio.get('sample_rate'))==str(rate) and audio.get('channels')==c,'native/declaration domain differs')
    def declared(stream,mapping):return {k:None if stream.get(v) is None else str(stream[v]) for k,v in mapping.items()}
    audio_decl=declared(audio,{'codecName':'codec_name','codecLongName':'codec_long_name','sampleFormat':'sample_fmt','sampleRate':'sample_rate','channelLayout':'channel_layout','bitsPerRawSample':'bits_per_raw_sample','timeBase':'time_base','startPts':'start_pts','startTime':'start_time','durationTs':'duration_ts','duration':'duration','nbFrames':'nb_frames'})
    audio_decl.update(streamIndex=policy['streamIndex'],channels=audio.get('channels'),bitsPerSample=audio.get('bits_per_sample'))
    video_decl=None if video is None else {'streamIndex':policy['videoStreamIndex'],**declared(video,{'codecName':'codec_name','timeBase':'time_base','startPts':'start_pts','startTime':'start_time','durationTs':'duration_ts','duration':'duration','nbFrames':'nb_frames'})}
    need(report['declarations']=={'container':declared(header.get('format',{}),{'formatName':'format_name','startTime':'start_time','duration':'duration','size':'size'}),'audio':audio_decl,'video':video_decl,'interpretation':'retained-tool-declarations;not-independent-duration-count-or-capture-verification'},'retained declarations differ')
    log=blobs['decoderLog'].decode('utf8');observations={'native':[],'packed':[]};bases=[]
    for line in log.splitlines():
        src=re.search(r'\[graph_[^\]]+\]\s+tb:([0-9]+/[0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)',line)
        if src:bases.append((tb(src[1]),src[2],int(src[3]),norm_layout(src[4])))
        row=re.search(r'\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]',line)
        if row:observations[row[1]].append(row.groups())
    need(len(bases)<=1,'ambiguous source-filter clock');source_base=bases[0][0] if bases else None
    if bases:need(bases[0][1:]==(fmt,rate,native['channelLayout']),'buffer source domain differs')
    frames=report['frames'];pf=probe.get('frames');need(type(frames) is list and 1<=len(frames)<=16384 and type(pf) is list and len(frames)<=len(pf)<=16384,'frame coverage differs')
    need(len(observations['native'])==len(observations['packed'])==len(frames),'observed encoded frame count differs')
    prefix=blobs['prefixRaw'];selected=blobs['selectedRaw'];total=0
    for i,frame in enumerate(frames):
        f=pf[i];count=integer(f.get('nb_samples'),1,65536)
        need(f.get('media_type')=='audio' and f.get('stream_index')==policy['streamIndex'] and f.get('sample_fmt')==fmt
             and f.get('channels')==c and norm_layout(f.get('channel_layout'))==native['channelLayout']
             and ('sample_rate' not in f or str(f['sample_rate'])==str(rate)),'probe/native frame domain differs')
        data=prefix[total*stride:(total+count)*stride];checks=[]
        for stage,wanted in [('native',fmt),('packed',packed)]:
            row=observations[stage][i]
            need(int(row[1])==i and row[3]==wanted and int(row[4])==c and norm_layout(row[5])==native['channelLayout'] and int(row[6])==rate and int(row[7])==count,'native log/frame identity differs')
            planes=[b''.join(data[offset:offset+b] for offset in range(ch*b,len(data),stride)) for ch in range(c)] if wanted.endswith('p') else [data]
            checksum=0;plane_sums=[]
            for plane in planes:checksum=zlib.adler32(plane,checksum);plane_sums.append('%08X'%(zlib.adler32(plane,0)&0xffffffff))
            combined='%08X'%(checksum&0xffffffff);need(row[8].upper()==combined and [v.upper() for v in row[9].split()]==plane_sums,'native retained plane checksums differ')
            checks.append((combined,plane_sums))
        expected={'frameOrdinal':i,'probeFrameOrdinal':i,'firstSampleOrdinal':total,'sampleCount':count,'nativeSampleFormat':fmt,'packedSampleFormat':packed,'sampleRate':rate,'channelCount':c,'channelLayout':native['channelLayout'],
                  'probeClock':observed_clock(f.get('pts'),tb(audio.get('time_base')),bestEffortTimestamp=tick(f.get('best_effort_timestamp')),packetDts=tick(f.get('pkt_dts'))),
                  'sourceFilterClock':observed_clock(observations['native'][i][2],source_base),'packedFilterClock':observed_clock(observations['packed'][i][2],None),
                  'nativeChecksum':checks[0][0],'nativePlaneChecksums':checks[0][1],'packedChecksum':checks[1][0],'packedPlaneChecksums':checks[1][1],'prefixByteOffset':total*stride,'prefixByteLength':count*stride}
        need(frame==expected,'reported complete native frame differs from retained observations');total+=count
        need(i==len(frames)-1 or total<first+n,'retained prefix extends beyond first complete covering frame')
    need(first+n<=total<=min(2880000,60*rate) and len(prefix)==total*stride,'complete prefix sample/byte bound differs')
    need(selected==prefix[first*stride:(first+n)*stride],'selected native bytes differ from exact prefix slice')
    coverage={'requestedStartSample':first,'requestedSampleCount':n,'actualStartSample':first,'actualSampleCount':n,'decodedPrefixStartSample':0,'decodedPrefixEndSampleExclusive':total,'decodedPrefixAVFrameCount':len(frames),'selectionComplete':True,'sourceEndOfStream':'UNKNOWN','outsideSelection':'uninspected','prefixObservation':'identity-and-timing-only;not-selected-sample-measurements'}
    need(report['coverage']==coverage,'coverage differs')
    parts=[];offset=0
    for f in frames:
        left=max(first,f['firstSampleOrdinal']);right=min(first+n,f['firstSampleOrdinal']+f['sampleCount'])
        if left<right:
            parts.append({'sourceFrameOrdinal':f['frameOrdinal'],'firstSelectedSampleOrdinal':left,'offsetInSourceFrame':left-f['firstSampleOrdinal'],'sampleCount':right-left,'prefixByteOffset':left*stride,'selectedByteOffset':offset,'byteLength':(right-left)*stride});offset+=(right-left)*stride
    need(report['selectionMap']==parts and offset==len(selected),'selected source-frame map differs')
    intervals=[]
    for i,(left,right) in enumerate(zip(frames,frames[1:])):
        item={'fromFrameOrdinal':i,'toFrameOrdinal':i+1};expected=Fraction(left['sampleCount'],rate)
        for key,clock_key in [('probe','probeClock'),('sourceFilter','sourceFilterClock')]:
            a,b_=frac(left[clock_key]['presentationTime']),frac(right[clock_key]['presentationTime'])
            delta=None if a is None or b_ is None else b_-a;residual=None if delta is None else delta-expected
            item[key]={'deltaSeconds':None if delta is None else ratio(delta),'expectedSeconds':ratio(expected),'residualSeconds':None if residual is None else ratio(residual),'classification':'UNKNOWN' if residual is None else 'AGREES' if residual==0 else 'GAP' if residual>0 else 'OVERLAP'}
        intervals.append(item)
    def at(part,key,end=False):
        value=frac(frames[part['sourceFrameOrdinal']][key]['presentationTime'])
        return None if value is None else value+Fraction(part['offsetInSourceFrame']+(part['sampleCount'] if end else 0),rate)
    pa,pb=at(parts[0],'probeClock'),at(parts[-1],'probeClock',True);fa,fb=at(parts[0],'sourceFilterClock'),at(parts[-1],'sourceFilterClock',True)
    po=frac(frames[0]['probeClock']['presentationTime']);fo=frac(frames[0]['sourceFilterClock']['presentationTime']);maybe=lambda value:None if value is None else ratio(value)
    need(report['timing']=={'primaryPts':'ffprobe-frame-pts;no-best-effort-or-dts-substitution','sourceFilterPts':'ffmpeg-source-filter-pts;observed-buffer-source-timebase','packedFilterPts':'separately-recorded;not-a-source-clock-substitute','sampleOrder':'continuous-decoder-output-sample-order-from-source-start','sourceProbeOrigin':maybe(po),'sourceFilterOrigin':maybe(fo),'frameIntervals':intervals,
                           'selected':{'probeStart':maybe(pa),'probeEndExclusive':maybe(pb),'filterStart':maybe(fa),'filterEndExclusive':maybe(fb),'sourceRelativeProbeStart':maybe(pa-po) if pa is not None and po is not None else None,'sourceRelativeFilterStart':maybe(fa-fo) if fa is not None and fo is not None else None,'occupiedDurationSeconds':ratio(n,rate),'captureTime':'UNKNOWN'}},'timing domains or exact sample interpolation differ')
    channels=report['channels'];need(type(channels) is list and len(channels)==c,'channel count differs');boundaries={f['firstSampleOrdinal']:i for i,f in enumerate(frames) if i}
    for channel in range(c):
        values=[];negative_zero=0
        for sample in range(n):
            pos=(sample*c+channel)*(bits//8)
            if fmt.startswith('flt'):
                word=int.from_bytes(selected[pos:pos+4],'little');exponent=(word>>23)&255;mantissa=word&0x7fffff;need(exponent!=255,'nonfinite selected sample')
                q=mantissa if exponent==0 else (0x800000+mantissa)*2**(exponent-1);q=-q if word>>31 else q;negative_zero+=word==0x80000000
            else:q=int.from_bytes(selected[pos:pos+bits//8],'little',signed=True)
            values.append(q)
        zeros=[i for i,v in enumerate(values) if v==0];runs=[]
        for position in zeros:
            if not runs or position!=runs[-1][0]+runs[-1][1]:runs.append([position,1])
            else:runs[-1][1]+=1
        zero_runs={'count':len(runs),'longestSampleCount':max((length for _,length in runs),default=0),'firstLocations':[{'startSampleOrdinal':first+start,'sampleCount':length,'openAtWindowStart':start==0,'openAtWindowEnd':start+length==n} for start,length in runs[:32]],'locationsTruncated':len(runs)>32}
        steps=[abs(values[i+1]-values[i]) for i in range(n-1)];maximum=max(steps);occurrences=[i for i,step in enumerate(steps) if step==maximum];locations=[]
        for i in occurrences[:32]:
            end=first+i+1;boundary=boundaries.get(end)
            locations.append({'fromSampleOrdinal':end-1,'toSampleOrdinal':end,'crossesAVFrameBoundary':boundary is not None,'timestampRelation':intervals[boundary-1]['sourceFilter']['classification'] if boundary is not None else 'SAME_NATIVE_FRAME'})
        floating=fmt.startswith('flt');square=sum(v*v for v in values);mean_square=Fraction(square,n*scale*scale)
        limits={'integerMinimumCodeCount':None if floating else values.count(-scale),'integerMaximumCodeCount':None if floating else values.count(scale-1),'floatMinusOneCount':values.count(-scale) if floating else None,'floatPlusOneCount':values.count(scale) if floating else None,'floatBeyondMinusOneCount':sum(v < -scale for v in values) if floating else None,'floatBeyondPlusOneCount':sum(v > scale for v in values) if floating else None,'interpretation':'digital-code-or-full-volume-observations;physical-clipping-UNKNOWN'}
        expected={'channelIndex':channel,'channelLabel':None,'sampleCount':n,'scaleDenominator':str(scale),'minimumQ':str(min(values)),'maximumQ':str(max(values)),'sumQ':str(sum(values)),'sumSquaresQ':str(square),'zeroCount':len(zeros),'negativeZeroCount':negative_zero,'zeroFraction':ratio(len(zeros),n),'zeroRuns':zero_runs,'digitalLimits':limits,'peakExact':ratio(max(abs(min(values)),abs(max(values))),scale),'meanExact':ratio(sum(values),n*scale),'meanSquareExact':ratio(mean_square),'rmsInterpretation':'approximate-sqrt-of-exact-mean-square;not-acoustic-level',
                  'maximumStep':{'pairCount':n-1,'maximumQ':str(maximum),'maximumExact':ratio(maximum,scale),'occurrenceCount':len(occurrences),'firstLocations':locations,'locationsTruncated':len(occurrences)>32,'interpretation':'adjacent-decoder-output-sample-difference;cause-UNKNOWN'}}
        actual=dict(channels[channel]);rms=actual.pop('rmsApprox',None);need(actual==expected,'independent per-channel integer/rational recomputation differs')
        target=math.sqrt(float(mean_square));need(type(rms) in (int,float) and math.isfinite(rms) and rms>=0 and (rms==0 if target==0 else abs(rms-target)<=1e-12*target),'approximate RMS differs')
    packets=packet_probe.get('packets');need(type(packets) is list and len(packets)<=16384,'packet cap differs')
    def first_packet(stream):
        if stream is None:return None
        base=tb(stream.get('time_base'))
        for ordinal,p in enumerate(packets):
            if p.get('stream_index')==stream['index']:
                pts=tick(p.get('pts'));dts=tick(p.get('dts'))
                return {'streamIndex':stream['index'],'demuxOrdinal':ordinal,'rawPts':pts,'rawDts':dts,'durationDeclaration':tick(p.get('duration')),'timeBase':base,'presentationTime':ratio(int(pts)*frac(base)) if pts is not None and base is not None else None,'decodeTime':ratio(int(dts)*frac(base)) if dts is not None and base is not None else None}
        return None
    ap,vp=first_packet(audio),first_packet(video);available=ap is not None and vp is not None and ap['presentationTime'] is not None and vp['presentationTime'] is not None
    need(report['packetAlignment']=={'status':'AVAILABLE' if available else 'UNAVAILABLE','reason':None if available else 'Explicit video selection or first-observed packet PTS/timebase unavailable within bounded initial sample','audioStreamIndex':policy['streamIndex'],'videoStreamIndex':policy['videoStreamIndex'],'firstAudioPacket':ap,'firstVideoPacket':vp,'deltaSeconds':ratio(frac(ap['presentationTime'])-frac(vp['presentationTime'])) if available else None,'observedPacketCount':len(packets),'completeSource':False,'basis':'first-observed-demuxed-packet-pts;not-audible-or-capture-synchronization'},'first-observed packet PTS observation differs')
    wav=read('audio-03-preview.wav',8388688);guid=bytes.fromhex('0300000000001000800000aa00389b71' if fmt.startswith('flt') else '0100000000001000800000aa00389b71')
    wav_header=b'RIFF'+struct.pack('<I',72+len(selected))+b'WAVEfmt '+struct.pack('<IHHIIHHHHI',40,65534,c,rate,rate*stride,stride,bits,22,bits,0)+guid+b'fact'+struct.pack('<II',4,n)+b'data'+struct.pack('<I',len(selected))
    need(len(wav_header)==80 and wav==wav_header+selected,'WAV header/data differs from selected native samples')
    sh=hashlib.sha256(selected).hexdigest()
    need(report['preview']=={'basename':'audio-03-preview.wav','sha256':hashlib.sha256(wav).hexdigest(),'byteLength':len(wav),'container':'RIFF/WAVE_FORMAT_EXTENSIBLE','scalarSubFormat':'IEEE_FLOAT' if fmt.startswith('flt') else 'PCM_INTEGER','sampleRate':rate,'channelCount':c,'scalarBits':bits,'channelMask':0,'dataOffset':80,'dataByteLength':len(selected),'dataSha256':sh,'sourceSelectedSha256':sh,'displayOnly':True,'conversion':'byte-identical-selected-pcm-wav-wrapper/v1','timing':'concatenated-decoder-output-samples;timestamp-gaps-not-filled'},'WAV descriptor differs')
    recipe={'version':'audio-inspection-command-recipe/v1','tools':['ffprobe','ffprobe','ffprobe','ffmpeg','audio_inspection'],'sourceDecode':'continuous-from-source-start;complete-bounded-prefix;no-seek','sourceTimestampPolicy':'copyts;no-start_at_zero;source-filter-clock-retained','implicitConversionFilters':False,'packing':'planar-to-packed-same-width-rate-channel-order' if fmt.endswith('p') else 'packed-native-no-scalar-conversion','padding':'none','sampleRateConversion':'none','precisionConversion':'none','channelRemapping':'none','decoderChecksum':'ashowinfo-adler32-seed-zero;whole-native-planes;not-cryptographic-acquisition-proof'}
    need(report['commandRecipe']==recipe and report['inferences']=={key:'UNKNOWN' for key in ('editedAudio','speakerIdentity','voiceCloning','authenticity','physicalClipping','captureTime','captureAvSynchronization','missingAudioCause','wholeRecordingVerification')},'frozen method or UNKNOWN limitations differ')
    limit_values={'maxInputBytes':134217728,'maxChannels':8,'maxSampleRate':192000,'maxSelectedSampleFrames':262144,'maxDecodedSampleFrames':2880000,'maxDecodedSeconds':60,'maxNativeFrameSamples':65536,'maxNativeFrameRecords':16384,'maxProbePackets':16384,'maxPrefixBytes':92160000,'maxSelectedBytes':8388608,'maxPreviewBytes':8388688,'maxHeaderBytes':1048576,'maxFrameProbeBytes':8388608,'maxPacketProbeBytes':4194304,'maxDecoderLogBytes':4194304,'maxReportBytes':4194304,'maxConfigBytes':131072,'maxIntegerDigits':256,'maxRunLocations':32,'maxStepLocations':32,'maxScratchBytes':268435456,'maxRamBytes':2147483648,'threads':1,'timeoutSeconds':120,'gpu':False}
    need(report['limits']==limit_values and type(report['limitations']) is list and 1<=len(report['limitations'])<=64 and all(type(v) is str and 0<len(v)<=4096 for v in report['limitations']),'resource or scientific limitations differ')
    service=receipt.get('execution',{}).get('service',{});commands=service.get('commands')
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1' and service.get('network')=='denied' and service.get('resources')==cpu and service.get('error') is None and type(commands) is list and len(commands)==(6 if revision=='2'else 5),'native execution closure differs')
    common=['-v','error','-threads','1','-max_alloc','67108864','-protocol_whitelist','file,pipe']
    arguments=[common+['-show_format','-show_streams','-of','json','{source}'],
               common+['-select_streams',str(policy['streamIndex']),'-read_intervals','%+#16384','-show_frames','-show_entries','frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout','-of','json','{source}'],
               common+['-read_intervals','%+#16384','-show_packets','-show_entries','packet=stream_index,pts,dts,duration','-of','json','{source}']]
    filter_='ashowinfo@native'+(',aresample=osf=%s:async=0:dither_method=0'%packed if fmt.endswith('p') else '')+',ashowinfo@packed'
    arguments.append(['-nostdin','-hide_banner','-y','-v','verbose','-xerror','-err_detect','explode','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noauto_conversion_filters','-guess_layout_max','0','-protocol_whitelist','file,pipe','-i','{source}','-map','0:'+str(policy['streamIndex']),'-vn','-sn','-dn','-af',filter_,'-frames:a',str(len(frames)),'-c:a',{'s16':'pcm_s16le','s32':'pcm_s32le','flt':'pcm_f32le'}[packed],'-threads:a','1','-sample_fmt',packed,'-f',stored,'{outputs}/audio-01-prefix.raw'])
    arguments.append(['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{source:4}','{outputs}'])
    for i,command in enumerate(commands[:5]):
        tool=recipe['tools'][i]
        need(command.get('tool')==tool and type(command.get('returnCode')) is int and command['returnCode']==0
             and command.get('stdout')=='command-%02d.stdout'%(i+1) and command.get('stderr')=='command-%02d.stderr'%(i+1)
             and command.get('arguments')==arguments[i],'exact governed command differs')
        if i<4:
            need(command.get('executableSha256')==decoder[tool+'Sha256'] and type(command.get('versionOutput')) is str
                 and command['versionOutput'].splitlines()[0]==decoder[tool+'VersionFirstLine'],'native decoder executable/version differs')
        else:need(command.get('scriptSha256')==report['methodSourceSha256'] and command.get('versionOutput')=='audio-inspection/v1; owned stdlib-only exact decoded-audio measurements'
                  and type(command.get('executableSha256')) is str and re.fullmatch('[0-9a-f]{64}',command['executableSha256']),'owned arithmetic child identity differs')

    if revision=='2':validate_audio_encoding_endpoints(spec,receipt,by_output,names,read,report,blobs)


def validate_audio_encoding_endpoints(spec, receipt, by_output, names, read, parent, blobs):
    """Independent sixth-child supplement under the ACTUAL revision2 authority.

    The first five commands/native math were verified above without fabricating
    a v1 specification or receipt. Only declared encoding endpoint observations
    are added; old carrier-code quantities keep their original meaning.
    """
    import struct
    def need(value,message):
        if not value:raise ValueError('audio encoding endpoints integrity: '+message)
    def same(left,right):return case_json_equal(left,right)
    def identity(name,raw):return dict(basename=name,sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))
    def declaration(value):
        if value is None:return None
        need(type(value)in(str,int)and len(str(value))<=4096,'invalid source declaration');return str(value)
    def depth(value):
        if type(value)is int:return value
        return int(value)if type(value)is str and re.fullmatch('[0-9]{1,3}',value)else None
    raw=read('audio-encoding-endpoints.json',1048576);report=case_json(raw,1048576)
    keys={'schema','method','methodSourceSha256','input','policy','parentComponent','retained','declarations','native','eligibility','encodedDomain','alignment','channels','coverage','inferences','limits','limitations'}
    need(type(report)is dict and set(report)==keys and report['schema']=='forensic-audio-encoding-endpoints/v1'and report['method']=='audio-encoding-endpoints/v1','closed supplement method/shape differs')
    need(type(report['methodSourceSha256'])is str and re.fullmatch('[0-9a-f]{64}',report['methodSourceSha256']),'owned endpoint source pin missing')
    need(parent['methodSourceSha256']=='4c83d2f64538d121fa82d862434d61a15bfb1800b3cd30aa366543ab5825ec56','frozen actual v1 component source differs')
    source=spec['inputs'][0];original=source['artifact']
    need({d['output']['id']for d in by_output.values()if d.get('attemptId')==receipt['attemptId']}=={a['id']for a in receipt['outputs']},'revision2 current-attempt closure differs')
    for a in receipt['outputs']:
        d=by_output[a['id']]
        need(d.get('caseId')==spec['caseId']and d.get('experimentId')==spec['id']and d.get('attemptId')==receipt['attemptId']and d.get('evidenceId')==source['evidenceId']and same(d.get('analyzer'),spec['analyzer'])and d.get('parametersSha256')==spec['parametersSha256'],'actual revision2 source/attempt authority differs')
    for name in ('audio-encoding-endpoints.json','command-06.stdout','command-06.stderr'):
        a=names[name];need(a['role']=='analysis-report'and a['storage']=='derived'and a['byteLength']<=1048576,'supplement artifact role/bound differs')
    first_commands=receipt['execution']['service']['commands'][:5]
    need(first_commands[4].get('executableSha256')=='c86f21d0da9290ece2d7d49a3f7ed52aed59cb029abdf0ea25c79634f6cbe960','frozen component Python pin differs')
    need([c.get('fileByteCap')for c in first_commands]==[1048576,8388608,4194304,max(len(blobs['prefixRaw']),4194304),8388688],'exact legacy component file bounds differ')
    command=receipt['execution']['service']['commands'][5]
    need(command.get('tool')=='audio_encoding_endpoints'and type(command.get('returnCode'))is int and command['returnCode']==0 and command.get('stdout')=='command-06.stdout'and command.get('stderr')=='command-06.stderr'and command.get('fileByteCap')==1048576 and command.get('arguments')==['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}']and command.get('executableSha256')=='c86f21d0da9290ece2d7d49a3f7ed52aed59cb029abdf0ea25c79634f6cbe960'and command.get('scriptSha256')==report['methodSourceSha256']and command.get('versionOutput')=='audio-encoding-endpoints/v1; owned stdlib-only declared-PCM endpoint counts','exact sixth command/Python/script/recipe differs')
    need(read('command-06.stderr',1048576)==b''and same(case_json(read('command-06.stdout',1048576),1048576),report),'sixth stdout/diagnostic differs')
    parent_raw=read('report.json',4194304);selected=blobs['selectedRaw'];header_raw=blobs['header'];header=case_json(header_raw,1048576);p=parent['policy'];n=parent['native']
    streams=[s for s in header['streams']if s.get('index')==p['streamIndex']and s.get('codec_type')=='audio'];need(len(streams)==1,'selected source stream differs');s=streams[0]
    declared=dict(codecName=declaration(s.get('codec_name')),bitsPerSample=s.get('bits_per_sample'),bitsPerRawSample=declaration(s.get('bits_per_raw_sample')))
    need(all(same(parent['declarations']['audio'].get(k),value)for k,value in declared.items()),'old declaration witness differs')
    fmt=n['nativeSampleFormat'];floating=fmt.startswith('flt');carrier=16 if fmt.startswith('s16')else 32
    domain_info={'pcm_s16le':(16,16),'pcm_s16be':(16,16),'pcm_s24le':(24,32),'pcm_s24be':(24,32),'pcm_s32le':(32,32),'pcm_s32be':(32,32)}.get(declared['codecName'])
    encoded_bits=domain_info[0]if domain_info else None;reason=None
    if domain_info is None:reason='Source codec is outside explicitly supported signed PCM16/24/32 declarations.'
    elif floating or carrier!=domain_info[1]:reason='Declared PCM codec and actual native integer carrier domain do not agree.'
    elif depth(declared['bitsPerSample'])!=encoded_bits or declared['bitsPerRawSample']is not None and depth(declared['bitsPerRawSample'])not in(0,encoded_bits):reason='Source PCM bit-depth declarations are missing, conflicting or unsupported.'
    elif encoded_bits==24 and depth(declared['bitsPerRawSample'])!=24:reason='PCM24 raw-depth declaration is unavailable; alignment alone does not establish source precision.'
    padding=carrier-encoded_bits if reason is None else None;minimum=-(2**(carrier-1));maximum=2**(carrier-1)-1
    domain=None if reason else dict(encodedBits=encoded_bits,carrierBits=carrier,leastSignificantZeroBits=padding,encodedMinimumCode=str(-(2**(encoded_bits-1))),encodedMaximumCode=str(2**(encoded_bits-1)-1),carrierMinimumQ=str(minimum),carrierMaximumQ=str((2**(encoded_bits-1)-1)*2**padding))
    rows=[];misaligned=0;stride=n['channelCount']*carrier//8
    for c in range(n['channelCount']):
        values=[]if floating else[struct.unpack_from('<h'if carrier==16 else'<i',selected,i*stride+c*(carrier//8))[0]for i in range(p['sampleCount'])]
        failures=sum(q%(2**padding)!=0 for q in values)if domain else None;misaligned+=failures or 0
        rows.append(dict(channelIndex=c,sampleCount=p['sampleCount'],nativeCarrierMinimumCodeCount=None if floating else values.count(minimum),nativeCarrierMaximumCodeCount=None if floating else values.count(maximum),misalignedScalarCount=failures,negativeEncodedEndpointCount=values.count(int(domain['carrierMinimumQ']))if domain else None,positiveEncodedEndpointCount=values.count(int(domain['carrierMaximumQ']))if domain else None))
    if domain and misaligned:
        reason='Selected native scalars do not match the declared PCM left-alignment; no rounding or truncation is permitted.'
        for row in rows:row['negativeEncodedEndpointCount']=row['positiveEncodedEndpointCount']=None
    limits={'maxParentReportBytes':4194304,'maxHeaderBytes':1048576,'maxSelectedBytes':8388608,'maxReportBytes':1048576,'maxInputBytes':134217728,'maxSelectedSampleFrames':262144,'maxDecodedSampleFrames':2880000,'maxChannels':8,'maxSampleRate':192000,'maxRamBytes':2147483648,'maxScratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    limitations=['Counts concern only the exact selected decoder-output samples bound to the unchanged audio-inspection/v1 component, not the whole recording.','Source codec and bit-depth fields are declarations. Compatible carrier alignment is observed separately and does not prove physical acquisition precision.','Declared-encoding endpoints and native carrier extrema are separate quantities. Historical v1 carrier counts are preserved, not relabeled or corrected in place.','Endpoint values do not establish physical microphone or analog clipping, editing, speaker identity, voice cloning or authenticity.','Unsupported, missing or conflicting codec/depth information and unmatched scalar alignment yield UNAVAILABLE endpoint counts; no rounding, truncation or inference repairs the domain.']
    expected=dict(schema='forensic-audio-encoding-endpoints/v1',method='audio-encoding-endpoints/v1',methodSourceSha256=report['methodSourceSha256'],input=parent['input'],policy=p,parentComponent=dict(schema='forensic-audio-inspection/v1',method='audio-inspection/v1',methodSourceSha256=parent['methodSourceSha256'],report=identity('report.json',parent_raw)),retained=dict(header=identity('command-01.stdout',header_raw),selectedRaw=identity('audio-02-selected.raw',selected)),declarations=dict(**declared,interpretation='source-codec/depth-declarations;not-physical-sensor-precision'),native={k:n[k]for k in('nativeSampleFormat','storedSampleFormat','scalarBits','scalarScaleDenominator','sampleRate','channelCount','byteOrder','channelOrder')},eligibility=dict(status='AVAILABLE'if reason is None else'UNAVAILABLE',reason=reason,basis='Pinned decoder component, retained source codec/depth declarations and exact selected scalar alignment; not physical sensor precision.'),encodedDomain=domain,alignment=dict(status='UNAVAILABLE'if domain is None else'NOT_ALIGNED'if misaligned else'ALIGNED',requiredZeroLowBits=padding,inspectedScalarCount=p['sampleCount']*n['channelCount']if domain else 0,misalignedScalarCount=misaligned if domain else None),channels=rows,coverage=dict(streamIndex=p['streamIndex'],startSample=p['startSample'],sampleCount=p['sampleCount'],selectionComplete=True,outsideSelection='uninspected'),inferences={k:'UNKNOWN'for k in('physicalClipping','physicalSensorPrecision','editedAudio','speakerIdentity','voiceCloning','authenticity','captureTime','wholeRecordingVerification')},limits=limits,limitations=limitations)
    need(same(report,expected),'endpoint report does not independently recompute from retained source declarations/scalars')
    scope=dict(sourceSha256=parent['input']['sha256'],streamIndex=p['streamIndex'],startSample=p['startSample'],sampleCount=p['sampleCount'])
    endpoint_finding=dict(id='audio-encoding-endpoints',name='audio-encoding-endpoints',kind='observation',value=report,unit=None,method='audio-encoding-endpoints/v1',scope=scope,supportingEvidence=[],contradictingEvidence=[],limitations=limitations)
    def fact(key,value,kind='observation',unit=None,notes=(),channel=None):
        return dict(id=key,name=key,value=value,kind=kind,unit=unit,method='audio-inspection/v1',scope=dict(**({'channelIndex':channel}if channel is not None else{}),**scope),supportingEvidence=[],contradictingEvidence=[],limitations=list(notes))
    old=[fact('audio-selected-sample-frames',p['sampleCount'],'measurement','sample-frames-per-channel'),fact('audio-channel-count',n['channelCount'],'measurement','count')]
    for channel in parent['channels']:
        c=channel['channelIndex'];prefix='audio-channel-%d-'%c
        old.extend([fact(prefix+'digital-zero-count',channel['zeroCount'],'measurement','count',('Digital zero code values do not establish physical silence or recording authenticity.',),c),fact(prefix+'peak-exact',channel['peakExact'],'observation','normalized-code-value',channel=c),fact(prefix+'mean-square',channel['meanSquareExact'],'observation','normalized-code-value-squared',channel=c),fact(prefix+'rms-approx',dict(value=channel['rmsApprox'],interpretation=channel['rmsInterpretation'],exactMeanSquare=channel['meanSquareExact']),'observation','normalized-code-value',channel=c),fact(prefix+'digital-limits',channel['digitalLimits'],channel=c),fact(prefix+'maximum-adjacent-step',channel['maximumStep'],'observation','normalized-code-value',channel=c),fact(prefix+'zero-runs',channel['zeroRuns'],channel=c)])
    old.extend(fact('audio-'+key,'UNKNOWN','unknown')for key in('editedAudio','speakerIdentity','voiceCloning','authenticity','physicalClipping','captureTime','captureAvSynchronization','missingAudioCause','wholeRecordingVerification'))
    need(same(receipt.get('findings'),old+[endpoint_finding]),'complete revision2 public findings differ from actual component and endpoint reports')
    need(same(receipt.get('limitations'),parent['limitations']+limitations),'composed receipt limitations differ')


def audio_window_display_parent(derivation, spec, by_output):
    """Only F10.2's same-attempt selected PCM may parent its fixed WAV proxy."""
    try:
        if (spec['analyzer']['id'] != 'audio-window-inspection' or spec['analyzer']['version'] != '1'
                or spec['resources']['gpu'] is not False or len(spec['inputs']) != 1
                or derivation['outputName'] != 'audio-04-preview.wav'
                or derivation['output']['role'] != 'display-proxy' or derivation['output']['storage'] != 'derived'
                or len(derivation['parents']) != 1):return False
        parent = derivation['parents'][0]; raw = by_output.get(parent['id']); source = spec['inputs'][0]
        return bool(raw and parent['role'] == 'native-decoded' and parent['storage'] == 'derived'
                    and raw['output'] == parent and raw['outputName'] == 'audio-03-selected.raw'
                    and raw['attemptId'] == derivation['attemptId'] and raw['experimentId'] == derivation['experimentId'] == spec['id']
                    and raw['caseId'] == derivation['caseId'] == spec['caseId']
                    and raw['evidenceId'] == derivation['evidenceId'] == source['evidenceId']
                    and raw['analyzer'] == derivation['analyzer'] == spec['analyzer']
                    and raw['parametersSha256'] == derivation['parametersSha256'] == spec['parametersSha256']
                    and raw['parents'] == [source['artifact']])
    except (KeyError, TypeError, ValueError):return False


def validate_audio_window(spec, receipt, by_output, read_artifact):
    """Independent stdlib recomputation of one F10.2 exact late decoded-audio window.

    The whole report, selected PCM, WAV and findings are rebuilt from the retained header, frame census, whole-stream
    digest, extraction log and covering frames. No bundle code is imported, media decoded or executable launched; this
    establishes package consistency, never acquisition truth.
    """
    import math
    import struct
    import zlib
    from fractions import Fraction
    def fail(message):raise ValueError('audio window integrity: ' + message)
    def need(condition,message):
        if not condition:fail(message)
    if receipt.get('completion') != 'complete':
        need(not receipt.get('findings') or worker_failure_notice(receipt),'failed receipt supplies public findings')
        return
    def parsed(raw,exact_ints=False):
        def pairs(items):
            result={}
            for key,value in items:need(key not in result,'duplicate JSON field');result[key]=value
            return result
        def floating(text):
            value=float(text);need(math.isfinite(value) and not(value==0 and text.startswith('-')),'nonfinite/negative-zero JSON');return value
        def integral(text):
            need(text!='-0','negative-zero JSON');value=int(text)
            return text if exact_ints and abs(value)>9007199254740991 else value
        try:return json.loads(raw.decode('utf8',errors='strict'),object_pairs_hook=pairs,parse_float=floating,parse_int=integral,parse_constant=lambda _:fail('nonfinite JSON'))
        except (UnicodeDecodeError,json.JSONDecodeError):fail('malformed retained JSON')
    def integer(value,low,high):need(type(value) is int and low<=value<=high,'integer exceeds fixed audio window domain');return value
    def ratio(n,d=1):f=Fraction(n,d);return {'numerator':str(f.numerator),'denominator':str(f.denominator)}
    def ident(name,raw):return {'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    def canon(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
    def layout(value):
        if value is None or value=='unknown' or re.fullmatch(r'[0-9]+ channels?',str(value)):return None
        need(type(value) is str and 0<len(value)<=256 and re.fullmatch(r'[A-Za-z0-9 ().+_-]+',value),'invalid channel layout');return value
    method='audio-window-inspection/v1'
    limits={'maxInputBytes':134217728,'maxChannels':8,'maxSampleRate':192000,'maxSelectedSampleFrames':262144,'maxDecodedSampleFrames':172800000,
            'maxNativeFrameSamples':65536,'maxCensusFrames':262144,'maxCoveringSampleFrames':393216,'maxHeaderBytes':1048576,'maxCensusLogBytes':67108864,
            'maxExtractLogBytes':4194304,'maxCoveringBytes':12582912,'maxSelectedBytes':8388608,'maxPreviewBytes':8388688,'maxReportBytes':4194304,
            'maxConfigBytes':131072,'maxRunLocations':32,'maxStepLocations':32,'maxScratchBytes':268435456,'maxRamBytes':2147483648,'threads':1,'timeoutSeconds':120,'gpu':False}
    decoder={'ffmpegSha256':'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88','ffprobeSha256':'94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
             'ffmpegVersionFirstLine':'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
             'ffprobeVersionFirstLine':'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers','byteOrder':'little-endian'}
    strategy={'coordinate':'continuous-decoder-output-sample-ordinal-from-source-start','seek':'none',
              'census':'whole-selected-stream-decode;ashowinfo-adler32-seed-zero-per-native-frame;sha256-of-all-decoded-pcm;no-samples-retained',
              'extraction':'second-decode-from-source-start;aselect-by-decoder-frame-ordinal;whole-covering-frames',
              'reconciliation':'extracted-frame-count-order-sample-counts-and-adler32-equal-census;window-offset-from-cumulative-census-sample-counts',
              'decoderDelay':'none-pcm','padding':'none-pcm'}
    inferences={k:'UNKNOWN' for k in ('editedAudio','speakerIdentity','voiceCloning','authenticity','physicalClipping','captureTime','missingAudioCause','wholeRecordingVerification')}
    limitations=['Measurements describe one bounded native decoder-output sample window, not the whole recording or physical capture samples.',
                 'Sample ordinals count decoder output continuously from source start. The census decodes the whole selected stream; only its frame sample counts, Adler-32 frame checksums and the SHA-256 of all decoded PCM are retained.',
                 'The window is cut from whole native frames selected by decoder frame ordinal and proven equal to census frames by count, order, sample count and checksum. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.',
                 'Only PCM RIFF/WAVE is accepted. Codecs with decoder delay, priming or padding are refused because their exact decoder-output coordinates are not established here.',
                 'Container declarations, channel names and stream timestamps are retained observations, not verified acquisition facts. Occupied sample time is not source PTS; capture time is UNKNOWN.',
                 'Digital zeros, endpoint code values and adjacent sample steps do not establish editing, analog clipping, speaker identity, voice cloning or authenticity.',
                 'The WAV is a display derivative byte-identical to the selected PCM; playback is not a measurement.']
    cpu={'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    need(spec.get('analyzer',{}).get('id')=='audio-window-inspection' and spec['analyzer'].get('version')=='1' and spec['resources']==cpu and spec['resources']['gpu'] is False,'analyzer revision or CPU profile differs')
    policy=spec['parameters'];need(type(policy) is dict and set(policy)=={'version','streamIndex','startSample','sampleCount'} and policy['version']==method,'policy differs')
    integer(policy['streamIndex'],0,31);start=integer(policy['startSample'],0,limits['maxDecodedSampleFrames']-2);count=integer(policy['sampleCount'],2,limits['maxSelectedSampleFrames'])
    end=start+count;need(end<=limits['maxDecodedSampleFrames'],'selection end exceeds bound')
    need(len(spec['inputs'])==1,'audio window requires one original');source=spec['inputs'][0];original=source['artifact']
    need(source['role']=='source' and source['ordinal']==0 and original['role']=='encoded-original' and original['storage']=='originals' and receipt['inputs']==[original],'original source binding differs')
    integer(original['byteLength'],1,limits['maxInputBytes'])
    expected_source={'evidenceId':source['evidenceId'],'sha256':original['sha256'],'byteLength':original['byteLength']}
    caps={'report.json':4194304,'audio-window-input.json':131072,'audio-01-census.sha256':128,'audio-02-covering.raw':12582912,'audio-03-selected.raw':8388608,'audio-04-preview.wav':8388688,
          'command-01.stdout':1048576,'command-02.stderr':67108864,'command-03.stderr':4194304,'command-04.stdout':4194304}
    expected_names=set(caps)|{'command-%02d.%s'%(i,e) for i in range(1,5) for e in ('stdout','stderr')}
    names={}
    for artifact in receipt['outputs']:
        d=by_output.get(artifact['id']);need(d is not None and d['output']==artifact,'missing output lineage');name=d['outputName']
        need(name not in names,'duplicate output name');names[name]=artifact
        role='native-decoded' if name in ('audio-02-covering.raw','audio-03-selected.raw') else 'display-proxy' if name=='audio-04-preview.wav' else 'analysis-report'
        need(artifact['role']==role and artifact['storage']=='derived' and d['evidenceId']==source['evidenceId'],'output role/source differs')
        if role=='display-proxy':need(audio_window_display_parent(d,spec,by_output),'WAV selected native parent differs')
        else:need(d['parents']==[original],'output original parent differs')
    need(set(names)==expected_names and len(receipt['outputs'])==len(expected_names),'fixed output closure differs')
    def read(name):return read_artifact(names[name],caps.get(name,4194304))
    report=parsed(read('report.json'));need(type(report) is dict and type(report.get('methodSourceSha256')) is str and re.fullmatch('[0-9a-f]{64}',report['methodSourceSha256']),'missing owned source pin')
    need(parsed(read('audio-window-input.json'))=={'schema':'forensic-audio-window-inspection-input/v1','input':expected_source,'policy':policy,'decoder':decoder,'methodSourceSha256':report['methodSourceSha256']},'retained config differs')
    need(parsed(read('command-04.stdout'))==report,'owned child stdout differs from report')
    header_raw,census_raw,digest_raw,extract_raw=read('command-01.stdout'),read('command-02.stderr'),read('audio-01-census.sha256'),read('command-03.stderr')
    covering,selected,wav=read('audio-02-covering.raw'),read('audio-03-selected.raw'),read('audio-04-preview.wav')
    header=parsed(header_raw,True);streams=header.get('streams') if type(header) is dict else None
    need(type(streams) is list and len(streams)<=64,'unbounded or missing stream inventory')
    audios=[s for s in streams if type(s) is dict and s.get('index')==policy['streamIndex'] and s.get('codec_type')=='audio'];need(len(audios)==1,'selected stream is not exactly one audio stream')
    a=audios[0];fmt=header.get('format') if type(header.get('format')) is dict else {}
    pcm={'pcm_s16le':('s16','s16le',16,32768,16),'pcm_s24le':('s32','s32le',32,2147483648,24),'pcm_s32le':('s32','s32le',32,2147483648,32)}
    need(a.get('codec_name') in pcm and fmt.get('format_name')=='wav','window was measured outside PCM RIFF/WAVE')
    native_fmt,stored,bits,scale,source_bits=pcm[a['codec_name']]
    need(a.get('sample_fmt')==native_fmt and type(a.get('sample_rate')) is str and re.fullmatch('[1-9][0-9]*',a['sample_rate']) and a.get('bits_per_sample')==source_bits,'declared PCM domain differs')
    rate=integer(int(a['sample_rate']),1,limits['maxSampleRate']);c=integer(a.get('channels'),1,limits['maxChannels']);chlayout=layout(a.get('channel_layout'))
    plan={'sourcePcmCodec':a['codec_name'],'nativeSampleFormat':native_fmt,'storedSampleFormat':stored,'scalarBits':bits,'scaleDenominator':str(scale),'sampleRate':rate,
          'channelCount':c,'channelLayout':chlayout,'channelOrder':'native-decoder-order','byteOrder':'little-endian'}
    row_pattern=re.compile(r'\[ashowinfo@(census|extract) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[ ?([0-9A-Fa-f ]*?) ?\]')
    source_pattern=re.compile(r'\[graph_[^\]]+\]\s+tb:([0-9]+)/([0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)')
    def frames_of(raw,label):
        try:text=raw.decode('utf8',errors='strict')
        except UnicodeDecodeError:fail('decoder observations are not UTF-8')
        rows,sources=[],[]
        for line in text.splitlines():
            found=source_pattern.search(line)
            if found:sources.append(found.groups())
            row=row_pattern.search(line)
            if row and row[1]==label:
                ordinal,pts,f,channels,lay,r,n,checksum,planes=row.groups()[1:]
                need(len(rows)<limits['maxCensusFrames'] and int(ordinal)==len(rows),'native frames exceed their bound or are not consecutive')
                need(f==native_fmt and int(channels)==c and int(r)==rate and layout(lay)==chlayout,'native frame domain changes')
                need(planes.split() in ([checksum.upper()],[checksum]),'packed frame has other than one plane checksum')
                rows.append({'count':integer(int(n),1,limits['maxNativeFrameSamples']),'checksum':checksum.upper(),'pts':pts if re.fullmatch(r'-?[0-9]+',pts) else None})
        need(rows and len(sources)==1,'missing frames or ambiguous decoder buffer source')
        num,den,f,r,lay=sources[0];need(f==native_fmt and int(r)==rate and layout(lay)==chlayout and int(den)>0,'decoder buffer source differs')
        return rows,ratio(int(num),int(den))
    rows,time_base=frames_of(census_raw,'census');total=sum(r['count'] for r in rows)
    need(total<=limits['maxDecodedSampleFrames'] and end<=total,'requested samples do not exist in the census')
    need(re.fullmatch(rb'SHA256=[0-9a-f]{64}\n',digest_raw),'whole-stream digest malformed')
    first=last=None;position=0;covering_first=None
    for i,r in enumerate(rows):
        if first is None and position+r['count']>start:first,covering_first=i,position
        if position+r['count']>=end:last=i;break
        position+=r['count']
    expected=rows[first:last+1];covering_count=sum(r['count'] for r in expected);stride=c*bits//8
    need(covering_count<=limits['maxCoveringSampleFrames'],'covering frames exceed their bound')
    extracted,extract_base=frames_of(extract_raw,'extract')
    need(extract_base==time_base and extracted==expected,'extracted frames are not the census frames that cover the window')
    need(len(covering)==covering_count*stride<=limits['maxCoveringBytes'],'covering PCM length differs from the census frames')
    frames,offset,sample=[],0,covering_first
    for i,r in enumerate(expected):
        length=r['count']*stride;need('%08X'%(zlib.adler32(covering[offset:offset+length],0)&0xffffffff)==r['checksum'],'covering PCM differs from its census checksum')
        frames.append({'frameOrdinal':first+i,'firstSampleOrdinal':sample,'sampleCount':r['count'],'nativeChecksum':r['checksum'],'pts':r['pts'],'coveringByteOffset':offset,'coveringByteLength':length})
        offset+=length;sample+=r['count']
    inner=start-covering_first;cut=covering[inner*stride:(inner+count)*stride]
    need(len(cut)==count*stride<=limits['maxSelectedBytes'] and selected==cut,'selected PCM is not the exact covering slice')
    parts,written=[],0
    for frame in frames:
        left,right=max(start,frame['firstSampleOrdinal']),min(end,frame['firstSampleOrdinal']+frame['sampleCount'])
        if left<right:
            parts.append({'sourceFrameOrdinal':frame['frameOrdinal'],'firstSelectedSampleOrdinal':left,'offsetInSourceFrame':left-frame['firstSampleOrdinal'],'sampleCount':right-left,'selectedByteOffset':written,'byteLength':(right-left)*stride})
            written+=(right-left)*stride
    values=struct.unpack('<%d%s'%(count*c,'h' if bits==16 else 'i'),selected);channels=[]
    for channel in range(c):
        q=values[channel::c];zeros=q.count(0);squares=sum(v*v for v in q);low,high=min(q),max(q)
        runs,run_count,longest,i=[],0,0,0
        while i<count:
            if q[i]!=0:i+=1;continue
            begin=i
            while i<count and q[i]==0:i+=1
            run_count+=1;longest=max(longest,i-begin)
            if len(runs)<32:runs.append({'startSampleOrdinal':start+begin,'sampleCount':i-begin,'openAtWindowStart':begin==0,'openAtWindowEnd':i==count})
        steps=[abs(y-x) for x,y in zip(q,q[1:])];step=max(steps);where=[k for k,s in enumerate(steps) if s==step];ms=Fraction(squares,count*scale*scale)
        channels.append({'channelIndex':channel,'sampleCount':count,'scaleDenominator':str(scale),'minimumQ':str(low),'maximumQ':str(high),'sumQ':str(sum(q)),'sumSquaresQ':str(squares),
                         'zeroCount':zeros,'zeroFraction':ratio(zeros,count),'peakExact':ratio(max(-low,high),scale),'meanExact':ratio(sum(q),count*scale),'meanSquareExact':ratio(squares,count*scale*scale),
                         'rmsApprox':math.sqrt(ms.numerator/ms.denominator),'rmsInterpretation':'square root of the exact normalized mean square; not an acoustic level',
                         'digitalLimits':{'integerMinimumCodeCount':q.count(-scale),'integerMaximumCodeCount':q.count(scale-1)},
                         'maximumStep':{'pairCount':count-1,'maximumQ':str(step),'maximumExact':ratio(step,scale),'occurrenceCount':len(where),
                                        'firstLocations':[{'fromSampleOrdinal':start+k,'toSampleOrdinal':start+k+1} for k in where[:32]],'locationsTruncated':len(where)>32},
                         'zeroRuns':{'count':run_count,'longestSampleCount':longest,'firstLocations':runs,'locationsTruncated':run_count>len(runs)}})
    block=c*bits//8
    fmt_chunk=struct.pack('<HHIIHHHHI16s',65534,c,rate,rate*block,block,bits,22,bits,0,bytes.fromhex('0100000000001000800000aa00389b71'))
    body=b'WAVE'+b'fmt '+struct.pack('<I',len(fmt_chunk))+fmt_chunk+b'fact'+struct.pack('<II',4,count)+b'data'+struct.pack('<I',len(selected))+selected
    need(wav==b'RIFF'+struct.pack('<I',len(body))+body,'WAV is not the fixed wrapper of the selected PCM')
    text=lambda v:v if type(v) is str and 0<len(v)<=256 else None
    declarations={'containerFormat':text(fmt.get('format_name')),'codecName':text(a.get('codec_name')),'sampleFormat':text(a.get('sample_fmt')),'sampleRate':text(a.get('sample_rate')),
                  'channels':a.get('channels') if type(a.get('channels')) is int else None,'channelLayout':text(a.get('channel_layout')),
                  'bitsPerSample':a.get('bits_per_sample') if type(a.get('bits_per_sample')) is int else None,'timeBase':text(a.get('time_base')),
                  'startPts':a.get('start_pts') if type(a.get('start_pts')) in (int,str) else None,'durationTs':a.get('duration_ts') if type(a.get('duration_ts')) in (int,str) else None,
                  'formatDuration':text(fmt.get('duration'))}
    rebuilt={'schema':'forensic-audio-window-inspection/v1','method':method,'methodSourceSha256':report['methodSourceSha256'],'applicability':'APPLICABLE',
             'scientificStatus':'DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT','input':expected_source,'policy':policy,'decoder':decoder,'declarations':declarations,
             'native':plan,'strategy':strategy,
             'census':{'decodedSampleFrames':total,'nativeFrameCount':len(rows),'decodedPcmSha256':digest_raw[7:71].decode(),'frameSampleCountsSha256':hashlib.sha256(canon([r['count'] for r in rows])).hexdigest(),
                       'frameChecksumsSha256':hashlib.sha256(canon([r['checksum'] for r in rows])).hexdigest(),'decoderTimeBase':time_base,'endOfStream':'OBSERVED_TOOL_COMPLETION'},
             'coverage':{'requestedStartSample':start,'requestedSampleCount':count,'actualStartSample':start,'actualSampleCount':count,'coveringFirstFrame':first,'coveringLastFrame':last,
                         'coveringFirstSample':covering_first,'coveringSampleCount':covering_count,'offsetInCovering':inner,'selectionComplete':True,'outsideSelection':'uninspected','sourceEndOfStream':'OBSERVED_TOOL_COMPLETION'},
             'frames':frames,'selectionMap':parts,'channels':channels,
             'timing':{'sampleOrder':strategy['coordinate'],'occupiedStartSeconds':ratio(start,rate),'occupiedDurationSeconds':ratio(count,rate),'firstCoveringFramePts':frames[0]['pts'],
                       'ptsRelation':'recorded-separately;not-substituted-for-sample-ordinals','captureTime':'UNKNOWN'},
             'retained':{'header':ident('command-01.stdout',header_raw),'censusLog':ident('command-02.stderr',census_raw),'censusHash':ident('audio-01-census.sha256',digest_raw),
                         'extractLog':ident('command-03.stderr',extract_raw),'coveringRaw':ident('audio-02-covering.raw',covering),'selectedRaw':ident('audio-03-selected.raw',selected)},
             'preview':{**ident('audio-04-preview.wav',wav),'container':'RIFF/WAVE_FORMAT_EXTENSIBLE','scalarSubFormat':'PCM_INTEGER','sampleRate':rate,'channelCount':c,'scalarBits':bits,
                        'dataOffset':80,'dataByteLength':len(selected),'dataSha256':hashlib.sha256(selected).hexdigest(),'displayOnly':True,'conversion':'byte-identical-selected-pcm-wav-wrapper/v1'},
             'inferences':inferences,'limits':limits,'limitations':limitations}
    need(report==rebuilt,'report does not recompute from the retained census, covering frames and observations')
    scope={'sourceSha256':original['sha256'],'streamIndex':policy['streamIndex'],'startSample':start,'sampleCount':count}
    def fact(key,value,kind='observation',unit=None,notes=(),channel=None):
        return dict(id=key,name=key,value=value,kind=kind,unit=unit,method=method,scope=dict(**({'channelIndex':channel} if channel is not None else {}),**scope),supportingEvidence=[],contradictingEvidence=[],limitations=list(notes))
    facts=[fact('audio-selected-sample-frames',count,'measurement','sample-frames-per-channel'),fact('audio-channel-count',c,'measurement','count'),
           fact('audio-window-decoded-sample-frames',total,'measurement','sample-frames-per-channel'),fact('audio-window-decoded-pcm-sha256',rebuilt['census']['decodedPcmSha256'])]
    for m in channels:
        k='audio-channel-%d-'%m['channelIndex'];i=m['channelIndex']
        facts+=[fact(k+'digital-zero-count',m['zeroCount'],'measurement','count',('Digital zero code values do not establish physical silence or recording authenticity.',),i),
                fact(k+'peak-exact',m['peakExact'],'observation','normalized-code-value',(),i),fact(k+'mean-square',m['meanSquareExact'],'observation','normalized-code-value-squared',(),i),
                fact(k+'rms-approx',{'value':m['rmsApprox'],'interpretation':m['rmsInterpretation'],'exactMeanSquare':m['meanSquareExact']},'observation','normalized-code-value',(),i),
                fact(k+'digital-limits',m['digitalLimits'],'observation',None,(),i),fact(k+'maximum-adjacent-step',m['maximumStep'],'observation','normalized-code-value',(),i),
                fact(k+'zero-runs',m['zeroRuns'],'observation',None,(),i)]
    facts+=[fact('audio-'+key,'UNKNOWN','unknown') for key in inferences]
    need(receipt.get('findings')==facts and receipt.get('limitations')==limitations,'published findings or limitations differ from the recomputed window')
    service=receipt.get('execution',{}).get('service',{});commands=service.get('commands')
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1' and service.get('network')=='denied' and service.get('resources')==cpu and service.get('error') is None and type(commands) is list and len(commands)==4,'native execution closure differs')
    codec='pcm_s16le' if native_fmt=='s16' else 'pcm_s32le'
    decode=['-nostdin','-hide_banner','-nostats','-y','-v','verbose','-xerror','-err_detect','explode','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1',
            '-copyts','-noauto_conversion_filters','-guess_layout_max','0','-protocol_whitelist','file,pipe','-i','{source}','-map','0:%d'%policy['streamIndex'],'-vn','-sn','-dn']
    arguments=[['-v','error','-threads','1','-max_alloc','67108864','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json','{source}'],
               decode+['-af','ashowinfo@census','-c:a',codec,'-threads:a','1','-sample_fmt',native_fmt,'-f','hash','-hash','sha256','{outputs}/audio-01-census.sha256'],
               decode+['-af','aselect=between(n\\,%d\\,%d),ashowinfo@extract'%(first,last),'-frames:a',str(last-first+1),'-c:a',codec,'-threads:a','1','-sample_fmt',native_fmt,'-f',stored,'{outputs}/audio-02-covering.raw'],
               ['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{source:4}','{outputs}']]
    file_caps=[1048576,67108864,max(len(covering),4194304),8388688]
    for i,command in enumerate(commands):
        tool=('ffprobe','ffmpeg','ffmpeg','audio_window')[i]
        need(type(command) is dict and command.get('tool')==tool and command.get('returnCode')==0 and type(command.get('returnCode')) is int
             and command.get('stdout')=='command-%02d.stdout'%(i+1) and command.get('stderr')=='command-%02d.stderr'%(i+1)
             and command.get('arguments')==arguments[i] and command.get('fileByteCap')==file_caps[i],'exact governed command differs')
        version=command.get('versionOutput');need(type(version) is str and version.splitlines(),'missing tool version')
        if i<3:need(command.get('executableSha256')==decoder[tool+'Sha256'] and version.splitlines()[0]==decoder[tool+'VersionFirstLine'],'native decoder executable/version differs')
        else:need(command.get('scriptSha256')==report['methodSourceSha256'] and version.splitlines()[0]=='audio-window-inspection/v1; owned stdlib-only exact late decoded-audio window measurements'
                  and type(command.get('executableSha256')) is str and re.fullmatch('[0-9a-f]{64}',command['executableSha256']),'owned arithmetic child identity differs')


def video_window_display_parent(derivation, spec, by_output):
    """Only F7.4's same-attempt native frame-NNN.raw may parent its preview-NNN.png, as F7.2."""
    try:
        match = re.fullmatch(r'preview-(\d{3})\.png', derivation['outputName'])
        if (spec['analyzer']['id'] != 'video-window-inspection' or spec['analyzer']['version'] != '1' or spec['resources']['gpu'] is not False
                or len(spec['inputs']) != 1 or not match or int(match.group(1)) >= spec['parameters']['frameCount']
                or derivation['output']['role'] != 'display-proxy' or derivation['output']['storage'] != 'derived' or len(derivation['parents']) != 1):return False
        parent = derivation['parents'][0]; raw = by_output.get(parent['id']); source = spec['inputs'][0]
        return bool(raw and parent['role'] == 'native-decoded' and parent['storage'] == 'derived' and raw['output'] == parent
                    and raw['outputName'] == 'frame-%s.raw' % match.group(1) and raw['attemptId'] == derivation['attemptId']
                    and raw['experimentId'] == derivation['experimentId'] == spec['id'] and raw['caseId'] == derivation['caseId'] == spec['caseId']
                    and raw['evidenceId'] == derivation['evidenceId'] == source['evidenceId'] and raw['analyzer'] == derivation['analyzer'] == spec['analyzer']
                    and raw['parametersSha256'] == derivation['parametersSha256'] == spec['parametersSha256'] and raw['parents'] == [source['artifact']])
    except (KeyError, TypeError, ValueError):return False


def validate_video_window(spec, receipt, by_output, read_artifact):
    """Independent stdlib recomputation of one F7.4 exact long-video window.

    The whole report and findings are rebuilt from the retained header, frame probe, census and extraction logs, native
    frames and stills: every frame's Adler-32 (whole and per plane) is recomputed from its bytes against its census ordinal.
    No bundle code is imported, media decoded or executable launched; this establishes package consistency relative to
    the pinned decoder's recorded output, never acquisition truth.
    """
    import math
    import zlib
    from fractions import Fraction
    def fail(message):raise ValueError('video window integrity: ' + message)
    def need(condition,message):
        if not condition:fail(message)
    if receipt.get('completion') != 'complete':
        need(not receipt.get('findings') or worker_failure_notice(receipt),'failed receipt supplies public findings')
        return
    def parsed(raw,exact_ints=False):
        def pairs(items):
            result={}
            for key,value in items:need(key not in result,'duplicate JSON field');result[key]=value
            return result
        def floating(text):
            value=float(text);need(math.isfinite(value) and not(value==0 and text.startswith('-')),'nonfinite/negative-zero JSON');return value
        def integral(text):
            need(text!='-0','negative-zero JSON');value=int(text)
            return text if exact_ints and abs(value)>9007199254740991 else value
        try:return json.loads(raw.decode('utf8',errors='strict'),object_pairs_hook=pairs,parse_float=floating,parse_int=integral,parse_constant=lambda _:fail('nonfinite JSON'))
        except (UnicodeDecodeError,json.JSONDecodeError):fail('malformed retained JSON')
    def integer(value,low,high):need(type(value) is int and low<=value<=high,'integer exceeds fixed video window domain');return value
    def ratio(value):f=Fraction(value);return {'numerator':str(f.numerator),'denominator':str(f.denominator)}
    def ident(name,raw):return {'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    def canon(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
    def tick(value):
        if value is None or value in ('N/A','NOPTS'):return None
        if type(value) is int:value=str(value)
        need(type(value) is str and re.fullmatch(r'-?(0|[1-9][0-9]{0,18})',value) is not None and value!='-0' and -(2**63)<=int(value)<2**63,'invalid timestamp')
        return value
    def adler(data):return '%08X'%(zlib.adler32(data,0)&0xffffffff)
    method='video-window-inspection/v1'
    limits={'maxInputBytes':134217728,'maxPixels':4194304,'minDimension':16,'maxDimension':4096,'minSelectedFrames':1,'maxSelectedFrames':16,'maxDecodedOrdinal':65535,
            'maxPrefixDecodedPixels':34359738368,'probePacketMargin':64,'maxHeaderBytes':1048576,'maxProbeBytes':33554432,'maxCensusLogBytes':50331648,
            'maxExtractLogBytes':50331648,'maxNativeBytes':134217728,'maxPreviewBytes':1048576,'maxPreviewLongSide':512,'maxReportBytes':4194304,'maxConfigBytes':131072,
            'maxTimingLocations':32,'maxScratchBytes':268435456,'maxRamBytes':2147483648,'threads':1,'timeoutSeconds':900,'gpu':False}
    decoder={'ffmpegSha256':'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88','ffprobeSha256':'94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
             'ffmpegVersionFirstLine':'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
             'ffprobeVersionFirstLine':'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers',
             'order':'decoder-output-frame-order','decodeOrder':'UNKNOWN','threads':1,
             'conversionPath':'software decode; full native raw planes; no seek, autorotation, resize or colour conversion'}
    formats={'gray':(8,1,None,1),'gray16le':(16,2,None,2),'gray16be':(16,2,None,2),'rgb24':(8,1,None,3),'rgba':(8,1,None,4),'rgb48le':(16,2,None,6),'rgb48be':(16,2,None,6),
             'rgba64le':(16,2,None,8),'rgba64be':(16,2,None,8),'yuv420p':(8,1,(1,1),1),'yuvj420p':(8,1,(1,1),1),'yuv420p10le':(10,2,(1,1),2),'yuv422p':(8,1,(1,0),1),
             'yuvj422p':(8,1,(1,0),1),'yuv422p10le':(10,2,(1,0),2),'yuv444p':(8,1,(0,0),1),'yuvj444p':(8,1,(0,0),1),'yuv444p10le':(10,2,(0,0),2)}
    strategy={'coordinate':'absolute-decoder-output-ordinal-from-source-start','seek':'none',
              'census':'decode-0..E-1;trim-end-frame-before-showinfo;seed-zero-adler32-whole-and-per-plane;no-frames-retained',
              'probe':'independent-ffprobe-frame-enumeration;first-E-records-joined-by-ordinal',
              'extraction':'second-decode-from-source-start;showinfo-rows-0..E-1-equal-census;select-S..E-1;full-native-planes',
              'reconciliation':'adler32-whole-and-per-plane-recomputed-from-retained-bytes-equal-census-at-declared-ordinal;sha256-identifies-retained-bytes'}
    inferences={k:'UNKNOWN' for k in ('deletedFrames','insertedFrames','editing','manipulation','aiGeneration','authenticity','provenance','captureTime','cameraIdentity','decodeOrder','physicalReconstruction')}
    missing_pts='FFprobe frame.pts is unavailable; no fallback timestamp is substituted.'
    limitations=['Only the selected contiguous window is measured. Frames 0..S-1 are decoded twice, and enumerated once more by FFprobe, solely to establish absolute decoder-output ordinals; they are not inspected and remain unexamined.',
                 'Ordinals are decoder/filter output order counted from source start through the pinned FFmpeg software decoder, not bitstream decode order or capture order. Identity is established relative to that decoder: independently known pixels exist only for constructed controls.',
                 'Each retained frame is tied to its ordinal by equality of its recomputed seed-zero Adler-32 (whole frame and each plane) with the census row of that ordinal, which a second decode reproduced exactly. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.',
                 'Primary timing uses only FFprobe frame.pts. Best-effort, packet-DTS, duration and FFmpeg filter timestamps are separate observations and never substitute for an unavailable primary PTS. Timestamp ambiguity over the decoded prefix is counted, not repaired.',
                 'Decoder/demuxer timestamps are not authenticated capture times. Variable frame rate, repeated or missing timestamps and codec reordering occur legitimately and do not establish missing, deleted, inserted or manipulated frames.',
                 'Equal native bytes can describe a legitimate static scene. A frame difference does not establish editing; a decoder refusal does not establish malicious content; a successful decode does not establish authenticity.',
                 'PNG previews are separate RGB24 display derivatives that fit within 512 pixels with bilinear downscaling, no upscaling, square pixels and no autorotation. Measurements use the full native bytes only.',
                 'Only the listed codecs, containers and fixed native layouts are accepted, with a bounded decoded-prefix pixel volume. A stream whose native geometry or pixel format changes before the window end is refused, as is any decoder error.']
    cpu={'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':900,'gpu':False}
    need(spec.get('analyzer',{}).get('id')=='video-window-inspection' and spec['analyzer'].get('version')=='1' and spec['resources']==cpu,'analyzer revision or CPU profile differs')
    policy=spec['parameters'];need(type(policy) is dict and set(policy)=={'version','streamIndex','startOrdinal','frameCount'} and policy['version']==method,'policy differs')
    stream=integer(policy['streamIndex'],0,31);first=integer(policy['startOrdinal'],0,limits['maxDecodedOrdinal']);count=integer(policy['frameCount'],1,16)
    end=first+count;need(end-1<=limits['maxDecodedOrdinal'],'window end exceeds bound')
    need(len(spec['inputs'])==1,'video window requires one original');source=spec['inputs'][0];original=source['artifact']
    need(source['role']=='source' and source['ordinal']==0 and original['role']=='encoded-original' and original['storage']=='originals' and receipt['inputs']==[original],'original source binding differs')
    integer(original['byteLength'],1,limits['maxInputBytes'])
    expected_source={'evidenceId':source['evidenceId'],'sha256':original['sha256'],'byteLength':original['byteLength']}
    frame_names=['frame-%03d.raw'%i for i in range(count)];preview_names=['preview-%03d.png'%i for i in range(count)]
    caps={'report.json':4194304,'video-window-input.json':131072,'command-01.stdout':1048576,'command-02.stdout':33554432,'command-03.stderr':50331648,'command-04.stderr':50331648,
          **{name:limits['maxNativeBytes'] for name in frame_names},**{name:limits['maxPreviewBytes'] for name in preview_names}}
    expected_names=set(caps)|{'command-%02d.%s'%(i,e) for i in range(1,7) for e in ('stdout','stderr')}
    names={}
    for artifact in receipt['outputs']:
        d=by_output.get(artifact['id']);need(d is not None and d['output']==artifact,'missing output lineage');name=d['outputName']
        need(name not in names,'duplicate output name');names[name]=artifact
        role='native-decoded' if name in frame_names else 'display-proxy' if name in preview_names else 'analysis-report'
        need(artifact['role']==role and artifact['storage']=='derived' and d['evidenceId']==source['evidenceId'],'output role/source differs')
        if role=='display-proxy':need(video_window_display_parent(d,spec,by_output),'still native-frame parent differs')
        else:need(d['parents']==[original],'output original parent differs')
    need(set(names)==expected_names and len(receipt['outputs'])==len(expected_names),'fixed output closure differs')
    def read(name):return read_artifact(names[name],caps.get(name,4194304))
    report=parsed(read('report.json'));need(type(report) is dict and type(report.get('methodSourceSha256')) is str and re.fullmatch('[0-9a-f]{64}',report['methodSourceSha256']),'missing owned source pin')
    need(parsed(read('video-window-input.json'))=={'schema':'forensic-video-window-inspection-input/v1','input':expected_source,'policy':policy,'decoder':decoder,'methodSourceSha256':report['methodSourceSha256']},'retained config differs')
    need(parsed(read('command-06.stdout'))==report,'owned child stdout differs from report')
    need(read('command-02.stderr')==b'','completed window carries FFprobe decoding errors')
    header_raw,probe_raw,census_raw,extract_raw=read('command-01.stdout'),read('command-02.stdout'),read('command-03.stderr'),read('command-04.stderr')
    raws=[read(name) for name in frame_names];pngs=[read(name) for name in preview_names]
    header=parsed(header_raw,True);streams=header.get('streams') if type(header) is dict else None
    need(type(streams) is list and len(streams)<=64,'unbounded or missing stream inventory')
    videos=[s for s in streams if type(s) is dict and s.get('index')==stream and s.get('codec_type')=='video'];need(len(videos)==1,'selected stream is not exactly one video stream')
    v=videos[0];fmt_info=header.get('format') if type(header.get('format')) is dict else {};disposition=v.get('disposition') if type(v.get('disposition')) is dict else {}
    fmt,width,height,base=v.get('pix_fmt'),v.get('width'),v.get('height'),v.get('time_base')
    need(disposition.get('attached_pic',0)==0 and v.get('codec_name') in ('h264','hevc','vp9','ffv1','mpeg4') and fmt_info.get('format_name') in ('mov,mp4,m4a,3gp,3g2,mj2','matroska,webm','avi')
         and fmt in formats and type(width) is int and type(height) is int and 16<=width<=4096 and 16<=height<=4096 and width*height<=limits['maxPixels']
         and type(base) is str and re.fullmatch(r'[1-9][0-9]{0,9}/[1-9][0-9]{0,9}',base),'window was measured outside the fixed F7.4 decoding domain')
    bits,scalar,chroma,packed=formats[fmt]
    planes=[(width*packed,height)] if chroma is None else [(width*scalar,height),(-(-width//(1<<chroma[0]))*scalar,-(-height//(1<<chroma[1]))),(-(-width//(1<<chroma[0]))*scalar,-(-height//(1<<chroma[1])))]
    size=sum(r*c for r,c in planes);tb=Fraction(*map(int,base.split('/')));volume=end*width*height
    need(volume<=limits['maxPrefixDecodedPixels'] and size*count<=limits['maxNativeBytes'],'decoded prefix or native bytes exceed bounds')
    plan={'codecName':v['codec_name'],'containerFormat':fmt_info['format_name'],'pixelFormat':fmt,'bitDepth':bits,'width':width,'height':height,
          'planes':[{'bytesPerRow':r,'rows':c} for r,c in planes],'rawByteLengthPerFrame':size,'streamTimeBase':ratio(tb),'endExclusive':end,'prefixDecodedPixels':volume}
    row_re=re.compile(r'\[showinfo@(census|extract) @ [^\]]+\] n:\s*([0-9]+)\s+pts:\s*(\S+)\s+pts_time:\S+\s+duration:\s*(\S+)\s+duration_time:\S+\s+fmt:(\S+)\s+'
                      r'(?:cl:\S+\s+)?sar:([0-9]+)/([0-9]+)\s+s:([0-9]+)x([0-9]+)\s+i:([PTB?])\s+iskey:([01])\s+type:(\S)\s+checksum:([0-9A-Fa-f]{8})\s+plane_checksum:\[([0-9A-Fa-f ]+)\]')
    config_re=re.compile(r'\[showinfo@(census|extract) @ [^\]]+\] config in time_base: ([0-9]+)/([0-9]+), frame_rate: ([0-9]+)/([0-9]+)')
    def rows(raw,which):
        try:text=raw.decode('utf8',errors='strict')
        except UnicodeDecodeError:fail('decoder observations are not UTF-8')
        out,configs=[],[]
        for line in text.splitlines():
            m=config_re.search(line)
            if m and m.group(1)==which:need(not configs,'decoder filter input reconfigured');configs.append(m.groups()[1:])
            m=row_re.search(line)
            if not m or m.group(1)!=which:continue
            n,pts,duration,pf,sn,sd,fw,fh,inter,key,picture,checksum,sums=m.groups()[1:]
            need((pf,int(fw),int(fh))==(fmt,width,height) and len(out)<=limits['maxDecodedOrdinal'] and int(n)==len(out) and picture in ('I','P','B','S','i','p','b','?'),'decoder rows are not consecutive in the fixed layout')
            sums=sums.split();need(len(sums)==len(planes),'plane checksum count differs')
            out.append({'pts':tick(pts),'duration':tick(duration),'sar':'%d/%d'%(int(sn),int(sd)),'interlace':inter,'keyFrame':key=='1','pictureType':picture,'checksum':checksum.upper(),'planeChecksums':[s.upper() for s in sums]})
        need(len(configs)==1,'ambiguous decoder filter input');num,den,rn,rd=map(int,configs[0])
        need(num>0 and den>0 and Fraction(num,den)==tb,'filter and stream time bases differ')
        return out,{'timeBase':ratio(Fraction(num,den)),'frameRate':'%d/%d'%(rn,rd)}
    census,cbase=rows(census_raw,'census');need(len(census)==end,'census does not cover ordinals 0 to the window end exactly')
    probe_value=parsed(probe_raw,True);need(type(probe_value) is dict and set(probe_value)<={'frames'},'frame probe differs')
    records=probe_value.get('frames',[]);need(type(records) is list and end<=len(records)<=end+128 and all(type(f) is dict and f.get('media_type')=='video' and f.get('stream_index')==stream for f in records),'frame probe does not enumerate the decoded prefix')
    probe=records[:end]
    for n,(c,p) in enumerate(zip(census,probe)):
        inter='P' if p.get('interlaced_frame')==0 else 'T' if p.get('top_field_first')==1 else 'B';best=tick(p.get('best_effort_timestamp'))
        need((p.get('pix_fmt'),p.get('width'),p.get('height'))==(fmt,width,height) and p.get('pict_type','?')==c['pictureType'] and p.get('key_frame') in (0,1)
             and (p['key_frame']==1)==c['keyFrame'] and inter==c['interlace'] and (best is None or best==c['pts']),'FFprobe and census ordinals describe different frames')
    extracted,xbase=rows(extract_raw,'extract');need(xbase==cbase and extracted==census,'extraction did not reproduce the census')
    origin=tick(probe[0].get('pts'));side=max(width,height);scale=min(side,512);pw,ph=max(1,width*scale//side),max(1,height*scale//side)
    frames,previews,groups=[],[],{}
    for i,(data,png) in enumerate(zip(raws,pngs)):
        n=first+i;r=census[n];p=probe[n];offset=0;plane_sums=[]
        for row,rc in planes:plane_sums.append(adler(data[offset:offset+row*rc]));offset+=row*rc
        need(len(data)==size and adler(data)==r['checksum'] and plane_sums==r['planeChecksums'],'retained frame %d is not its census ordinal'%n)
        digest=hashlib.sha256(data).hexdigest();group=groups.setdefault(digest,[])
        if group:need(data==raws[group[0]],'equal SHA-256 without equal bytes')
        group.append(i);pts=tick(p.get('pts'))
        frames.append({'outputOrdinal':n,'selectedIndex':i,'basename':frame_names[i],'sha256':digest,'byteLength':size,'adler32':r['checksum'],'planeAdler32':r['planeChecksums'],
                       'pictureType':r['pictureType'],'keyFrame':r['keyFrame'],'interlace':r['interlace'],'sampleAspectRatio':r['sar'],'rawPts':pts,'bestEffortTimestamp':tick(p.get('best_effort_timestamp')),
                       'pktDts':tick(p.get('pkt_dts')),'probeDuration':tick(p.get('duration')),'filterPts':r['pts'],'filterDuration':r['duration'],
                       'presentationTime':None if pts is None else ratio(int(pts)*tb),'sourceRelativeTime':None if pts is None or origin is None else ratio((int(pts)-int(origin))*tb),
                       'timestampStatus':'AVAILABLE' if pts is not None else 'UNKNOWN','timestampReason':None if pts is not None else missing_pts})
        need(45<=len(png)<=limits['maxPreviewBytes'] and png[:8]==b'\x89PNG\r\n\x1a\n' and png[8:16]==b'\0\0\0\rIHDR' and png[24:29]==bytes([8,2,0,0,0]) and png[-12:]==b'\0\0\0\0IEND\xaeB`\x82'
             and (int.from_bytes(png[16:20],'big'),int.from_bytes(png[20:24],'big'))==(pw,ph),'still is not the fixed RGB8 PNG conversion')
        previews.append({'outputOrdinal':n,'selectedIndex':i,'nativeSha256':digest,**ident(preview_names[i],png),'width':pw,'height':ph,'conversion':'ffmpeg-native-to-rgb24-png/v1','ffmpegSha256':decoder['ffmpegSha256'],'displayOnly':True})
    intervals,values,counts,missing,decreasing,ptsgroups=[],[],{},[],[],{}
    for f in frames:
        if f['rawPts'] is None:missing.append(f['outputOrdinal'])
        else:ptsgroups.setdefault(f['rawPts'],[]).append(f['outputOrdinal'])
    for left,right in zip(frames,frames[1:]):
        a,b=left['rawPts'],right['rawPts'];delta=None if a is None or b is None else (int(b)-int(a))*tb
        kind='UNKNOWN' if delta is None else 'POSITIVE' if delta>0 else 'ZERO' if delta==0 else 'NEGATIVE'
        intervals.append({'fromOrdinal':left['outputOrdinal'],'toOrdinal':right['outputOrdinal'],'deltaSeconds':None if delta is None else ratio(delta),'classification':kind,
                          'sameNativeBytes':left['sha256']==right['sha256'],'samePrimaryPts':None if delta is None else a==b})
        if delta is not None:
            values.append(delta);counts[delta]=counts.get(delta,0)+1
            if delta<0:decreasing.append([left['outputOrdinal'],right['outputOrdinal']])
    mean=sum(values,Fraction(0))/len(values) if values else None
    cadence={'status':'NOT_APPLICABLE' if not intervals or not values else 'COMPLETE' if len(values)==len(intervals) else 'PARTIAL','eligiblePairs':len(values),'unavailablePairs':len(intervals)-len(values),
             'histogram':[{'deltaSeconds':ratio(k),'count':c} for k,c in sorted(counts.items())],'minimumSeconds':ratio(min(values)) if values else None,'maximumSeconds':ratio(max(values)) if values else None,
             'meanSeconds':ratio(mean) if mean is not None else None,'populationVarianceSecondsSquared':ratio(sum((x-mean)**2 for x in values)/len(values)) if values else None,
             'missingPrimaryPtsOrdinals':missing,'repeatedPrimaryPtsGroups':[x for x in ptsgroups.values() if len(x)>1],'decreasingPairs':decreasing}
    def where(ordinals):return {'count':len(ordinals),'firstOrdinals':ordinals[:32],'truncated':len(ordinals)>32}
    praw=[tick(p.get('pts')) for p in probe];pg={}
    for n,x in enumerate(praw):
        if x is not None:pg.setdefault(x,[]).append(n)
    prefix={'frames':len(probe),'missingPrimaryPts':where([n for n,x in enumerate(praw) if x is None]),'missingPacketDts':where([n for n,p in enumerate(probe) if tick(p.get('pkt_dts')) is None]),
            'missingBestEffortTimestamp':where([n for n,p in enumerate(probe) if tick(p.get('best_effort_timestamp')) is None]),
            'repeatedPrimaryPts':where(sorted(n for o in pg.values() if len(o)>1 for n in o[1:])),
            'decreasingPrimaryPts':where([n+1 for n,(a,b) in enumerate(zip(praw,praw[1:])) if a is not None and b is not None and int(b)<int(a)]),'order':'decoder-output-order;not-sorted'}
    keys=[n for n,r in enumerate(census) if r['keyFrame']];types={}
    for r in census:types[r['pictureType']]=types.get(r['pictureType'],0)+1
    text=lambda x:x if type(x) is str and 0<len(x)<=256 and not any(ord(ch)<32 for ch in x) else None
    number=lambda x:str(x) if type(x) is int else text(x)
    declarations={'containerFormat':text(fmt_info.get('format_name')),'formatDuration':text(fmt_info.get('duration')),'codecName':text(v.get('codec_name')),'codecLongName':text(v.get('codec_long_name')),
                  'profile':text(v.get('profile')),'pixelFormat':text(v.get('pix_fmt')),'width':number(v.get('width')),'height':number(v.get('height')),'timeBase':text(v.get('time_base')),
                  'rFrameRate':text(v.get('r_frame_rate')),'avgFrameRate':text(v.get('avg_frame_rate')),'startPts':number(v.get('start_pts')),'durationTs':number(v.get('duration_ts')),
                  'nbFrames':number(v.get('nb_frames')),'hasBFrames':number(v.get('has_b_frames')),'fieldOrder':text(v.get('field_order')),'colorRange':text(v.get('color_range')),'colorSpace':text(v.get('color_space'))}
    rebuilt={'schema':'forensic-video-window-inspection/v1','method':method,'methodSourceSha256':report['methodSourceSha256'],'applicability':'APPLICABLE',
             'scientificStatus':'DESCRIPTIVE_ONLY — NOT AN EDITING, MANIPULATION OR AUTHENTICITY VERDICT','input':expected_source,'policy':policy,'decoder':decoder,'declarations':declarations,
             'native':{**plan,'filterTimeBase':cbase['timeBase'],'filterFrameRate':cbase['frameRate']},'strategy':strategy,
             'census':{'decodedPrefixFrames':len(census),'firstOrdinal':0,'lastOrdinal':len(census)-1,'frameChecksumsSha256':hashlib.sha256(canon([r['checksum'] for r in census])).hexdigest(),
                       'planeChecksumsSha256':hashlib.sha256(canon([r['planeChecksums'] for r in census])).hexdigest(),'filterPtsSha256':hashlib.sha256(canon([r['pts'] for r in census])).hexdigest(),
                       'pictureTypeCounts':dict(sorted(types.items())),'keyFrameCount':len(keys),'lastKeyFrameAtOrBeforeStart':max((n for n in keys if n<=first),default=None),
                       'extractionReproducedCensus':True,'endOfStream':'NOT_OBSERVED'},
             'probe':{'packetReadLimit':end+64,'frameRecords':len(records),'joinedFrames':len(probe),'join':'pict_type,key_frame,field-order,geometry,best-effort-equals-filter-pts-when-available'},
             'coverage':{'requestedStartOrdinal':first,'requestedFrameCount':count,'actualFirstOrdinal':first,'actualLastOrdinal':end-1,'actualFrameCount':count,'selectionComplete':True,'contiguous':True,
                         'decodedPrefixNotInspected':[0,first-1] if first else None,'outsideSelection':'uninspected','sourceEndOfStream':'UNKNOWN'},
             'frames':frames,'previews':previews,
             'timing':{'streamTimeBase':ratio(tb),'sourceFirstRawPts':origin,'primaryClock':'ffprobe-frame-pts','adjacentIntervals':intervals,'cadenceSummary':cadence,'prefix':prefix,'captureTime':'UNKNOWN'},
             'duplicateGroups':[{'nativeSha256':k,'ordinals':[first+i for i in g]} for k,g in groups.items() if len(g)>1],
             'retained':{'header':ident('command-01.stdout',header_raw),'frameProbe':ident('command-02.stdout',probe_raw),'censusLog':ident('command-03.stderr',census_raw),'extractLog':ident('command-04.stderr',extract_raw)},
             'inferences':inferences,'limits':limits,'limitations':limitations}
    need(report==rebuilt,'report does not recompute from the retained census, probe, extraction, frames and stills')
    scope={'sourceSha256':original['sha256'],'streamIndex':stream,'startOrdinal':first,'frameCount':count}
    def fact(key,value,kind='observation',unit=None,notes=()):
        return dict(id=key,name=key,value=value,kind=kind,unit=unit,method=method,scope=dict(scope),supportingEvidence=[],contradictingEvidence=[],limitations=list(notes))
    facts=[fact('video-window-selected-frame-count',count,'measurement','count'),fact('video-window-decoded-prefix-frames',len(census),'measurement','count'),
           fact('video-window-native-frames',[{'outputOrdinal':f['outputOrdinal'],'sha256':f['sha256'],'adler32':f['adler32']} for f in frames]),
           fact('video-window-eligible-adjacent-pairs',cadence['eligiblePairs'],'measurement','count'),fact('video-window-cadence-status',cadence['status']),
           fact('video-window-native-equal-groups',len(rebuilt['duplicateGroups']),'measurement','count'),
           fact('video-window-prefix-timestamp-ambiguity',{k:prefix[k]['count'] for k in ('missingPrimaryPts','missingPacketDts','missingBestEffortTimestamp','repeatedPrimaryPts','decreasingPrimaryPts')},'observation',None,
                ('Missing, repeated or decreasing timestamps occur legitimately and do not establish missing, deleted or inserted frames.',))]
    facts+=[fact('video-window-'+key,'UNKNOWN','unknown') for key in inferences]
    need(receipt.get('findings')==facts and receipt.get('limitations')==limitations,'published findings or limitations differ from the recomputed window')
    service=receipt.get('execution',{}).get('service',{});commands=service.get('commands')
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1' and service.get('network')=='denied' and service.get('resources')==cpu and service.get('error') is None and type(commands) is list and len(commands)==6,'native execution closure differs')
    probe_args=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe']
    decode=['-nostdin','-hide_banner','-nostats','-y','-v','info','-xerror','-err_detect','explode','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1',
            '-copyts','-noautorotate','-noauto_conversion_filters','-protocol_whitelist','file,pipe','-i','{source}','-map','0:%d'%stream,'-an','-sn','-dn']
    arguments=[probe_args+['-show_format','-show_streams','-of','json','{source}'],
               probe_args+['-select_streams',str(stream),'-read_intervals','%%+#%d'%(end+64),'-show_frames','-show_entries','frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,duration,pict_type,width,height,pix_fmt,interlaced_frame,top_field_first','-of','json=compact=1','{source}'],
               decode+['-vf','trim=end_frame=%d,showinfo@census'%end,'-fps_mode','passthrough','-f','null','-'],
               decode+['-vf','trim=end_frame=%d,showinfo@extract,select=between(n\\,%d\\,%d)'%(end,first,end-1),'-frames:v',str(count),'-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+fmt,'-f','image2','-start_number','0','{outputs}/frame-%03d.raw'],
               ['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-f','image2','-c:v','rawvideo','-pixel_format',fmt,'-video_size','%dx%d'%(width,height),
                '-framerate','1','-start_number','0','-start_number_range','1','-pattern_type','sequence','-i','{outputs}/frame-%03d.raw','-an','-sn','-dn','-vf','scale=%d:%d:flags=bilinear,setsar=1,format=rgb24'%(pw,ph),
                '-frames:v',str(count),'-fps_mode','passthrough','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','-start_number','0','{outputs}/preview-%03d.png'],
               ['-I','-B','-S','{tool-script}','{source:0}','{source:1}','{source:2}','{source:3}','{source:4}','{source}']+['{source:%d}'%(i+5) for i in range(2*count-1)]]
    file_caps=[1048576,33554432,50331648,max(size,50331648),1048576,4194304]
    for i,command in enumerate(commands):
        tool=('ffprobe','ffprobe','ffmpeg','ffmpeg','ffmpeg','video_window')[i]
        need(type(command) is dict and command.get('tool')==tool and command.get('returnCode')==0 and type(command.get('returnCode')) is int
             and command.get('stdout')=='command-%02d.stdout'%(i+1) and command.get('stderr')=='command-%02d.stderr'%(i+1)
             and command.get('arguments')==arguments[i] and command.get('fileByteCap')==file_caps[i],'exact governed command differs')
        version=command.get('versionOutput');need(type(version) is str and version.splitlines(),'missing tool version')
        if i<5:need(command.get('executableSha256')==decoder[tool+'Sha256'] and version.splitlines()[0]==decoder[tool+'VersionFirstLine'],'native decoder executable/version differs')
        else:need(command.get('scriptSha256')==report['methodSourceSha256'] and version.splitlines()[0]=='video-window-inspection/v1; owned stdlib-only exact long-video window identity and timing observations'
                  and type(command.get('executableSha256')) is str and re.fullmatch('[0-9a-f]{64}',command['executableSha256']),'owned arithmetic child identity differs')


def validate_video_navigation(spec, receipt, by_output, read_artifact):
    """Prospective navigation integrity, never a native-pixel or authenticity test.

    Rebuild both provisional indexes from retained parser observations without
    importing bundle code, decoding originals, or launching executables. All
    outputs remain children of the single acquired original; no derived-input
    permission is added. Historical analyzer verification is unchanged.
    """
    if receipt.get('completion') != 'complete':return
    from fractions import Fraction
    def need(condition,message):
        if not condition:raise ValueError('video navigation integrity: '+message)
    def closed(value,keys,label):need(type(value)is dict and set(value)==set(keys),label+' fields differ');return value
    def integer(value,low,high):need(type(value)is int and low<=value<=high,'integer exceeds navigation domain');return value
    def encoded(value):return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)+'\n').encode('utf-8')
    def parsed(raw,maximum=8388608):
        need(type(raw)is bytes and 0<len(raw)<=maximum,'retained JSON exceeds bound')
        # The existing strict data parser rejects duplicate keys, nonfinite
        # numbers, malformed UTF-8 and excessive nesting; media is never parsed.
        return case_json(raw,maximum)
    def identity(name,raw):return dict(basename=name,sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))
    def rational(value):return dict(numerator=str(value.numerator),denominator=str(value.denominator))
    def tick(value,required=False):
        if value is None or value in ('N/A','NOPTS',-9223372036854775808,'-9223372036854775808'):
            need(not required,'primary PTS missing; no fallback');return None
        if type(value)is int:value=str(value)
        need(type(value)is str and re.fullmatch(r'-?(0|[1-9][0-9]{0,18})',value)and value!='-0','invalid timestamp integer')
        need(-(2**63)<=int(value)<2**63,'timestamp exceeds signed64 domain');return value
    def declaration(value):
        if value is None or value=='':return None
        if type(value)is int:value=str(value)
        need(type(value)is str and len(value)<=4096 and not any(ord(c)<32 for c in value),'invalid bounded declaration');return value
    def dimensions(width,height):
        integer(width,16,4096);integer(height,16,4096)
        scale=min(Fraction(1),Fraction(640,width),Fraction(360,height))
        result=tuple(int(value*scale)//2*2 for value in (width,height))
        need(min(result)>=2,'unsupported display geometry');return result
    policy=closed(spec['parameters'],('version','streamIndex'),'policy')
    need(policy['version']=='video-navigation/v1','method differs');integer(policy['streamIndex'],0,31)
    cpu=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
    need(spec['analyzer']['id']=='video-navigation'and spec['analyzer']['version']=='1'and case_json_equal(spec['resources'],cpu),'analyzer or CPU profile differs')
    need(len(spec['inputs'])==1,'navigation requires one acquired original')
    source=spec['inputs'][0];original=source['artifact']
    need(source['role']=='source'and type(source['ordinal'])is int and source['ordinal']==0 and original['role']=='encoded-original'and original['storage']=='originals'
         and receipt['inputs']==[original],'source is not the exact single original')
    integer(original['byteLength'],1,134217728)
    need(type(original['sha256'])is str and re.fullmatch('[a-f0-9]{64}',original['sha256']),'original SHA differs')
    for identifier in (spec['id'],spec['caseId'],source['evidenceId'],original['id'],receipt['id'],receipt['attemptId']):
        need(type(identifier)is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',identifier),'noncanonical scoped identity')
    expected_source=dict(evidenceId=source['evidenceId'],sha256=original['sha256'],byteLength=original['byteLength'])
    names={}
    for artifact in receipt['outputs']:
        derivation=by_output.get(artifact['id'])
        need(derivation and derivation.get('output')==artifact and derivation.get('outputName')not in names,'missing/duplicate derived output')
        name=derivation['outputName'];names[name]=artifact
        integer(artifact['byteLength'],0,33554432 if name=='navigation-display.mp4'else 8388608)
        need(derivation.get('parents')==[original]and derivation.get('caseId')==receipt['caseId']==spec['caseId']
             and derivation.get('evidenceId')==source['evidenceId']and derivation.get('experimentId')==spec['id']
             and derivation.get('attemptId')==receipt['attemptId']and derivation.get('analyzer')==spec['analyzer']
             and derivation.get('parametersSha256')==spec['parametersSha256']and artifact['storage']=='derived','output escapes frozen source/case/attempt authority')
    fixed={'navigation-input.json','navigation-report.json','source-index.json','display-index.json','navigation-display.mp4'}
    fixed|={f'command-{i:02d}.{extension}'for i in range(1,5)for extension in ('stdout','stderr')}
    need(set(names)==fixed,'fixed output closure differs')
    for name,artifact in names.items():
        role='display-proxy'if name=='navigation-display.mp4'else 'analysis-report'if name in ('navigation-report.json','source-index.json','display-index.json')else 'other'
        need(artifact['role']==role,'fixed output role differs')
    def data(name,maximum=8388608):
        artifact=names[name];raw=read_artifact(artifact,maximum)
        need(type(raw)is bytes and len(raw)<=maximum and len(raw)==artifact['byteLength']and hashlib.sha256(raw).hexdigest()==artifact['sha256'],'retained artifact hash/length differs')
        return raw
    report=parsed(data('navigation-report.json'))
    closed(report,('schema','method','methodSourceSha256','input','policy','decoder','coverage','clockMapping','display','indexes','retained','commandRecipe','inferences','limits','limitations'),'report')
    need(report['schema']=='forensic-video-navigation/v1'and report['method']=='video-navigation/v1'
         and report['input']==expected_source and report['policy']==policy,'report source/policy differs')
    method_sha=report['methodSourceSha256'];need(type(method_sha)is str and re.fullmatch('[a-f0-9]{64}',method_sha),'owned method SHA differs')
    decoder=dict(ffmpegSha256='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',ffprobeSha256='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c')
    need(report['decoder']==decoder,'decoder pins differ')
    source_probe=data('command-01.stdout');encoder_log=data('command-02.stderr');display_probe=data('command-03.stdout')
    retained={key:identity(name,raw)for key,name,raw in [('sourceProbe','command-01.stdout',source_probe),('encoderLog','command-02.stderr',encoder_log),('displayProbe','command-03.stdout',display_probe)]}
    need(report['retained']==retained,'retained parser/log identity differs')
    display_bytes=data('navigation-display.mp4',33554432)
    need(len(display_bytes)>=12 and display_bytes[4:8]==b'ftyp','display is not bounded MP4')
    display_record=identity('navigation-display.mp4',display_bytes)
    config=parsed(data('navigation-input.json'))
    need(case_json_equal(config,dict(schema='forensic-video-navigation-input/v1',input=expected_source,policy=policy,decoder=decoder,methodSourceSha256=method_sha,retained=retained,display=display_record)),'retained input configuration differs')
    need(all(data(f'command-{i:02d}.stderr')==b''for i in range(1,4)),'successful complete parser/encoder execution retained an error')
    formats={'gray','gray16le','gray16be','rgb24','rgba','rgb48le','rgb48be','rgba64le','rgba64be','yuv420p','yuvj420p','yuv420p10le','yuv422p','yuvj422p','yuv422p10le','yuv444p','yuvj444p','yuv444p10le'}
    ordinal_basis='ffprobe-observed-frame-enumeration-from-source-start;provisional-not-native-frame-identity'
    def index(raw,role,stream_index):
        value=parsed(raw);need(type(value)is dict and type(value.get('streams'))is list and type(value.get('frames'))is list,'incomplete parser observation')
        streams=value['streams'];need(len(streams)==1 and type(streams[0])is dict and type(streams[0].get('index'))is int and streams[0]['index']==stream_index and streams[0].get('codec_type')=='video','selected stream differs')
        need(type(value.get('format',{}))is dict,'invalid container observation')
        stream=streams[0];w=integer(stream.get('width'),16 if role=='source'else 2,4096);h=integer(stream.get('height'),16 if role=='source'else 2,4096)
        need(w*h<=4194304 and stream.get('pix_fmt')in formats,'unsupported fixed raster layout')
        if role=='display':
            need(stream.get('codec_name')=='h264'and stream.get('pix_fmt')=='yuv420p'and w<=640 and h<=360 and not w%2 and not h%2
                 and value.get('format',{}).get('format_name')=='mov,mp4,m4a,3gp,3g2,mj2','display encoding/container differs')
        base=stream.get('time_base');need(type(base)is str and re.fullmatch('[1-9][0-9]*/[1-9][0-9]*',base),'missing exact source clock')
        tb=Fraction(base);need(max(tb.numerator,tb.denominator)<=2147483647,'unrepresentable source clock')
        frames=value['frames'];need(1<=len(frames)<=16384,'frame count exceeds fixed bound')
        rows=[];origin=None;previous=None
        for ordinal,frame in enumerate(frames):
            need(type(frame)is dict and frame.get('media_type')=='video'and type(frame.get('stream_index'))is int and frame['stream_index']==stream_index,'wrong-stream observed frame')
            need((frame.get('width'),frame.get('height'),frame.get('pix_fmt'))==(w,h,stream['pix_fmt']),'changed observed raster layout')
            pts=tick(frame.get('pts'),True);need(previous is None or int(pts)>previous,'repeated/decreasing primary PTS; no repair')
            if origin is None:origin=int(pts)
            previous=int(pts);picture=frame.get('pict_type','?')
            need(picture in ('I','P','B','S','SI','SP','BI','?')and type(frame.get('key_frame'))is int and frame['key_frame']in(0,1),'invalid keyframe/type observation')
            rows.append(dict(indexOrdinal=ordinal,rawPts=pts,bestEffortTimestamp=tick(frame.get('best_effort_timestamp')),pktDts=tick(frame.get('pkt_dts')),pictureType=picture,keyFrame=bool(frame['key_frame']),presentationTime=rational(int(pts)*tb),relativeTime=rational((int(pts)-origin)*tb)))
        need((int(rows[-1]['rawPts'])-origin)*tb<=600,'observed PTS span exceeds fixed600-second bound')
        encoding=dict(formatName=declaration(value.get('format',{}).get('format_name')),codecName=declaration(stream.get('codec_name')),pixelFormat=stream['pix_fmt'],width=w,height=h,timeBase=rational(tb),rFrameRate=declaration(stream.get('r_frame_rate')),avgFrameRate=declaration(stream.get('avg_frame_rate')),startPts=tick(stream.get('start_pts')),durationTs=declaration(stream.get('duration_ts')),nbFrames=declaration(stream.get('nb_frames')))
        return dict(schema='forensic-video-navigation-index/v1',role=role,ordinalBasis=ordinal_basis,streamIndex=stream_index,encoding=encoding,frameCount=len(rows),firstRawPts=rows[0]['rawPts'],observedPtsSpan=rows[-1]['relativeTime'],endOfStream='OBSERVED_TOOL_COMPLETION',frames=rows)
    source_index=index(source_probe,'source',policy['streamIndex']);display_index=index(display_probe,'display',0)
    for role,expected in [('source',source_index),('display',display_index)]:
        raw=data(role+'-index.json');need(raw==encoded(expected),'index differs from exact retained parser observations or canonical wire')
    expected_indexes={role:identity(role+'-index.json',data(role+'-index.json'))for role in ('source','display')}
    need(report['indexes']==expected_indexes,'report/index hash binding differs')
    count=source_index['frameCount'];need(display_index['frameCount']==count and display_index['firstRawPts']=='0','source/display frame count or zero-origin differs')
    need(all(a['relativeTime']==b['relativeTime']for a,b in zip(source_index['frames'],display_index['frames'])),'source/display relative clocks differ')
    width,height=dimensions(source_index['encoding']['width'],source_index['encoding']['height'])
    need((width,height)==(display_index['encoding']['width'],display_index['encoding']['height']),'display conversion geometry differs')
    need(report['coverage']==dict(sourceFrameCount=count,displayFrameCount=count,sourceIndexComplete=True,displayIndexComplete=True,sourceEndOfStream='OBSERVED_TOOL_COMPLETION',displayEndOfStream='OBSERVED_TOOL_COMPLETION',selectedStreamOnly=True,nativeMeasurements='NONE'),'coverage overclaims native/whole-source measurement')
    mapping=dict(status='EXACT_RELATIVE_CLOCK_ONLY',basis='equal-index-count-and-exact-relative-pts;not-pixel-join',sourceOriginPts=source_index['firstRawPts'],sourceTimeBase=source_index['encoding']['timeBase'],displayOriginPts=display_index['firstRawPts'],displayTimeBase=display_index['encoding']['timeBase'],frameCount=count,nativeFrameIdentity='UNVERIFIED_PROVISIONAL_INDEX_ONLY',htmlCurrentTime='DISPLAY_ONLY')
    need(report['clockMapping']==mapping,'source/display/HTML clock distinction differs')
    need(report['display']==dict(**display_record,width=width,height=height,container='mp4',codec='h264',pixelFormat='yuv420p',audio=False,conversion='video-navigation-h264-display/v1'),'display transformation differs')
    limits=dict(maxInputBytes=134217728,maxPixels=4194304,minDimension=16,maxDimension=4096,maxFrames=16384,maxIndexBytes=8388608,maxProbeBytes=8388608,maxReportBytes=8388608,maxDisplayBytes=33554432,maxDisplayWidth=640,maxDisplayHeight=360,maxEncoderLogBytes=8388608,maxObservedSpanSeconds=600,maxScratchBytes=268435456,maxRamBytes=2147483648,threads=1,timeoutSeconds=120,gpu=False)
    limitations=[
        'This is selected-stream navigation and a separately encoded display representation, not native pixel measurement or forensic qualification.',
        'Source index ordinals enumerate FFprobe-observed frames from source start. They are provisional until an explicit existing F7.2 native inspection independently verifies its requested window.',
        'Equal source/display frame counts and exact relative PTS establish clock correspondence only. They do not prove a decoded pixel/native-frame join, image equality, capture order or authenticity.',
        'HTML currentTime and browser playback describe only the display derivative. They never substitute for native source PTS, exact native ordinals or hashes.',
        'The display is software encoded H264/yuv420p, bilinear reduced to even dimensions within640x360 without upscaling, square pixels, no autorotation and no audio. Lossy encoding, color/range defaults, alpha removal and quantization are display transformations.',
        'PTS, best-effort timestamps and DTS remain separate. No nominal FPS, sorted timestamp order or best-effort fallback repairs missing/repeated/decreasing primary PTS.',
        'Natural successful tool completion concerns the selected decoded stream. It does not certify all other streams, every trailing byte, recording authenticity or physical capture time.',
        'Observed PTS span excludes an independently established final exposure duration. Declared duration/frame count/rates remain declarations.',
        'Playback/index coverage is not native forensic inspection coverage. Outside recorded F7.2 windows remains uninspected; its frozen limits remain unchanged.',
    ]
    # This exact retained method source froze the explicit 600-second observed
    # span statement. Earlier source contracts keep their historical wording.
    if method_sha=='0cf804c8d05f1ebe56fb03c3a4f769840ebfd5a3047fce99d26c7889a395ddd0':
        limitations[7]='Observed last-minus-first PTS span is at most600 seconds; it excludes an independently established final exposure duration. Declared duration/frame count/rates remain declarations.'
    need(report['limits']==limits and report['inferences']=={key:'UNKNOWN'for key in ('captureTime','authenticity','tampering','nativeFrameIdentity')}
         and report['limitations']==limitations and report['commandRecipe']=='video-navigation-command-recipe/v1','resource/scientific contract differs')
    expected_report=dict(schema='forensic-video-navigation/v1',method='video-navigation/v1',methodSourceSha256=method_sha,input=expected_source,policy=policy,decoder=decoder,
        coverage=dict(sourceFrameCount=count,displayFrameCount=count,sourceIndexComplete=True,displayIndexComplete=True,sourceEndOfStream='OBSERVED_TOOL_COMPLETION',displayEndOfStream='OBSERVED_TOOL_COMPLETION',selectedStreamOnly=True,nativeMeasurements='NONE'),
        clockMapping=mapping,display=dict(**display_record,width=width,height=height,container='mp4',codec='h264',pixelFormat='yuv420p',audio=False,conversion='video-navigation-h264-display/v1'),
        indexes=expected_indexes,retained=retained,commandRecipe='video-navigation-command-recipe/v1',inferences={key:'UNKNOWN'for key in ('captureTime','authenticity','tampering','nativeFrameIdentity')},limits=limits,limitations=limitations)
    need(case_json_equal(report,expected_report),'report differs from exact independently reconstructed observations and scientific contract')
    need(case_json_equal(parsed(data('command-04.stdout')),report),'owned report stdout differs from retained report')
    entries='format=format_name:stream=index,codec_type,codec_name,pix_fmt,width,height,time_base,r_frame_rate,avg_frame_rate,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type'
    def probe_arguments(stream):return ['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-select_streams',str(stream),'-show_format','-show_streams','-show_frames','-show_entries',entries,'-of','json=compact=1','{source}']
    tb=source_index['encoding']['timeBase']
    encode_arguments=['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i','{source}','-map','0:'+str(policy['streamIndex']),'-an','-sn','-dn','-map_metadata','-1','-map_chapters','-1','-vf',f'setpts=PTS-STARTPTS,scale={width}:{height}:flags=bilinear,setsar=1','-fps_mode','passthrough','-c:v','libx264','-preset','ultrafast','-crf','28','-bf','0','-threads:v','1','-pix_fmt','yuv420p','-enc_time_base',tb['numerator']+'/'+tb['denominator'],'-video_track_timescale',tb['denominator'],'-f','mp4','{outputs}/navigation-display.mp4']
    arguments=[probe_arguments(policy['streamIndex']),encode_arguments,probe_arguments(0),['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{outputs}/source-index.json','{outputs}/display-index.json']]
    service=receipt.get('execution',{}).get('service',{});commands=service.get('commands')
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1'and service.get('network')=='denied'and case_json_equal(service.get('resources'),cpu)and service.get('error')is None and type(commands)is list and len(commands)==4,'governed native execution closure differs')
    tools=['ffprobe','ffmpeg','ffprobe','video_navigation']
    for i,command in enumerate(commands):
        tool=tools[i]
        need(command.get('tool')==tool and type(command.get('returnCode'))is int and command['returnCode']==0
             and command.get('stdout')==f'command-{i+1:02d}.stdout'and command.get('stderr')==f'command-{i+1:02d}.stderr'
             and command.get('arguments')==arguments[i],'exact bounded command recipe differs')
        if i<3:
            version=f'{tool} version 6.1.1-3ubuntu5 Copyright (c) '+('2000-2023 the FFmpeg developers'if tool=='ffmpeg'else '2007-2023 the FFmpeg developers')
            need(command.get('executableSha256')==decoder[tool+'Sha256']and type(command.get('versionOutput'))is str and command['versionOutput'].splitlines()and command['versionOutput'].splitlines()[0]==version,'pinned decoder/version differs')
        else:
            need(command.get('scriptSha256')==method_sha and command.get('versionOutput')=='video-navigation/v1; owned stdlib-only provisional index/display-clock observations'
                 and type(command.get('executableSha256'))is str and re.fullmatch('[a-f0-9]{64}',command['executableSha256']),'owned child source identity differs')


def validate_metadata_context(spec, receipt, by_output, read_artifact):
    """Prospective v2 raw/report/public-finding closure; v1 remains untouched.

    The existing six-family comparison arithmetic is reproduced below so this
    standalone verifier imports no executable or caller-supplied helper.
    """
    """Narrow EXIF/XMP declaration disagreements, never an origin/authenticity test.

    Keys are ExifTool 13.59 family-1 group names, with PrintConv disabled (-G1 -n).
    Only explicitly equivalent properties within ONE parser record are paired.
    Thumbnail IFDs, host file dates, editing events and physical-camera identity
    must not be inferred from similarly named tags.
    """
    import datetime
    from fractions import Fraction
    import re


    PAIRS = (
        ('camera-make', 'IFD0:Make', 'XMP-tiff:Make', 'text'),
        ('camera-model', 'IFD0:Model', 'XMP-tiff:Model', 'text'),
        ('orientation', 'IFD0:Orientation', 'XMP-tiff:Orientation', 'orientation'),
        ('exif-pixel-width', 'ExifIFD:ExifImageWidth', 'XMP-exif:ExifImageWidth', 'dimension'),
        ('exif-pixel-height', 'ExifIFD:ExifImageHeight', 'XMP-exif:ExifImageHeight', 'dimension'),
        ('capture-time', 'ExifIFD:DateTimeOriginal', 'XMP-exif:DateTimeOriginal', 'timestamp'),
    )
    DATE = re.compile(r'^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})?$')
    OFFSET = re.compile(r'^([+-])(\d{2}):(\d{2})$')
    LIMITATIONS = (
        'Disagreements concern embedded declarations, not physical-camera identity, authenticity, synthesis, or whether an edit was legitimate.',
        'Only the listed EXIF/XMP property pairs within each parser record are compared; this is not an exhaustive metadata consistency check.',
        'Missing, ambiguous, invalid or unsupported values are not comparable and are not suspicious by themselves.',
        'No host file timestamps, capture-versus-edit dates, thumbnail dimensions, orientation-versus-display dimensions, or metadata chronology are compared.',
        'Timestamp comparison requires explicit numeric offsets and preserves up to nine fractional digits. Encoded precision is not clock accuracy or trusted acquisition time.',
    )


    def ratio(value):
        return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


    def text_value(value):
        if not isinstance(value, str):
            raise ValueError('Declaration is not one text value')
        result = value.strip(' \t\r\n\x00')
        if not result:
            raise ValueError('Declaration is empty')
        return result


    def integer_value(value, maximum):
        if isinstance(value, str) and re.fullmatch(r'[0-9]{1,10}', value):
            value = int(value)
        if type(value) is not int or not 1 <= value <= maximum:
            raise ValueError('Declaration is not a supported positive integer')
        return value


    def offset_seconds(value):
        if value == 'Z':
            return 0
        if value == '-00:00':
            raise ValueError('Negative zero offset does not establish a known local offset')
        match = OFFSET.fullmatch(value) if isinstance(value, str) else None
        if not match or int(match[2]) > 23 or int(match[3]) > 59:
            raise ValueError('Timestamp lacks a supported explicit numeric UTC offset')
        return (1 if match[1] == '+' else -1) * (int(match[2]) * 3600 + int(match[3]) * 60)


    def timestamp_value(value, supplemental):
        match = DATE.fullmatch(value) if isinstance(value, str) else None
        if not match:
            raise ValueError('Timestamp syntax or fractional precision is unsupported')
        year, month, day, hour, minute, second = (int(match[i]) for i in range(1, 7))
        # datetime validates calendar days and refuses leap seconds rather than guessing.
        date = datetime.datetime(year, month, day, hour, minute, second)
        fraction_text, inline_zone = match[7], match[8]
        zone = supplemental.get('offset')
        if inline_zone is not None:
            inline_offset = offset_seconds(inline_zone)
            if zone is not None and offset_seconds(zone) != inline_offset:
                raise ValueError('Timestamp has conflicting inline and supplemental offsets')
            offset = inline_offset
        else:
            offset = offset_seconds(zone)
        subsecond = supplemental.get('subsecond')
        if subsecond is not None:
            # ExifTool JSON emits bare integers for numeric-looking string tags;
            # leading-zero strings stay quoted, so no digit or precision is lost here.
            if type(subsecond) is int and 0 <= subsecond <= 999999999:
                subsecond = str(subsecond)
            if not isinstance(subsecond, str) or not re.fullmatch(r'\d{1,9}', subsecond):
                raise ValueError('Supplemental fractional seconds are unsupported')
            if fraction_text is not None and Fraction('0.' + fraction_text) != Fraction('0.' + subsecond):
                raise ValueError('Timestamp has conflicting inline and supplemental fractional seconds')
            # When both declare the same fraction, keep the less precise representation.
            if fraction_text is None or len(subsecond) < len(fraction_text):
                fraction_text = subsecond
        fraction = Fraction('0.' + fraction_text) if fraction_text else Fraction(0)
        precision = Fraction(1, 10 ** len(fraction_text)) if fraction_text else Fraction(1)
        seconds = Fraction((date.toordinal() - datetime.date(1970, 1, 1).toordinal()) * 86400 + hour * 3600 + minute * 60 + second - offset) + fraction
        return seconds, precision


    def field(record, key):
        return {'field': key, 'present': key in record, 'value': record.get(key)}


    def metadata_disagreements(normalized_records):
        """Return deterministic observations with exact field identities and coverage.

        ``agreement`` and ``disagreement`` describe these declarations only.
        ``not-comparable`` is an explicit unknown, never a clean-bill-of-health score.
        """
        if not isinstance(normalized_records, list) or any(not isinstance(r, dict) for r in normalized_records):
            raise ValueError('Expected the ExifTool array of metadata records')
        comparisons = []
        for index, record in enumerate(normalized_records):
            for property_name, left_key, right_key, kind in PAIRS:
                if left_key not in record and right_key not in record:
                    continue
                item = {'recordIndex': index, 'property': property_name,
                        'left': field(record, left_key), 'right': field(record, right_key),
                        'state': 'not-comparable',
                        'meaning': 'Comparison of embedded declarations of the same property; no origin or truth verdict.'}
                comparisons.append(item)
                if left_key not in record or right_key not in record:
                    item['reason'] = 'Missing corresponding declaration; missing metadata is not evidence of a contradiction.'
                    continue
                try:
                    if kind == 'timestamp':
                        supplement = {}
                        supplemental_fields = []
                        for role, key in (('offset', 'ExifIFD:OffsetTimeOriginal'), ('subsecond', 'ExifIFD:SubSecTimeOriginal')):
                            if key in record:
                                supplement[role] = record[key]
                                supplemental_fields.append(field(record, key))
                        item['left']['supplementalFields'] = supplemental_fields
                        left, left_precision = timestamp_value(record[left_key], supplement)
                        right, right_precision = timestamp_value(record[right_key], {})
                        difference = right - left
                        item['differenceSeconds'] = ratio(difference)
                        item['differenceDirection'] = 'right minus left'
                        item['left']['declaredPrecisionSeconds'] = ratio(left_precision)
                        item['right']['declaredPrecisionSeconds'] = ratio(right_precision)
                        item['normalization'] = 'Explicit offsets converted to UTC; exact rational fractional seconds.'
                        if difference == 0:
                            item['state'] = 'agreement'
                        elif abs(difference) < max(left_precision, right_precision):
                            item['reason'] = 'Declared difference is smaller than the coarser encoded precision; no contradiction is assigned.'
                        else:
                            item['state'] = 'disagreement'
                    else:
                        if kind == 'text':
                            left, right = text_value(record[left_key]), text_value(record[right_key])
                            item['normalization'] = 'Remove ASCII padding only; preserve case and Unicode; no manufacturer or model aliases.'
                        else:
                            maximum = 8 if kind == 'orientation' else 4294967295
                            left, right = integer_value(record[left_key], maximum), integer_value(record[right_key], maximum)
                            item['normalization'] = 'Compare numeric EXIF/XMP declarations of this exact property; no display rotation or resizing.'
                        item['state'] = 'agreement' if left == right else 'disagreement'
                except (ValueError, OverflowError) as error:
                    item['reason'] = str(error)
        return {'comparisons': comparisons, 'limitations': list(LIMITATIONS)}

    FORMAT_FIELDS = ['nb_streams', 'nb_programs', 'format_name', 'format_long_name', 'start_time', 'duration', 'size', 'bit_rate', 'probe_score']
    NORMALIZATION = 'System filesystem pseudo-tags excluded at extraction; SourceFile is a logical locator; embedded declarations, File/ExifTool parser properties and Composite-derived facts are separate.'
    COVERAGE = 'bounded initial packet sample; not an exhaustive structural validation'
    METADATA_LIMITATIONS = ['Missing metadata alone is not suspicious.', 'Embedded dates/GPS/software fields are untrusted declarations; no trust in acquisition time.', 'Only six explicit EXIF/XMP property families are compared; missing or incomparable declarations are not contradictions.', 'Host-context avoidance is not anonymization: embedded declarations can contain private names, paths, locations and dates.', 'SourceFile is the content-addressed logical filename supplied to the parser, not an original filename, acquisition time or capture fact.', 'File and ExifTool properties are parser observations; Composite values are derived facts, not independent embedded declarations.']
    CONTAINER_LIMITATIONS = ['Encoder/muxer strings are reported metadata, not proof of origin.', 'Trailing bytes and complete GOP behavior are not certified by this bounded sample.', 'Format filename is excluded at extraction; retained embedded tags are untrusted declarations and are not anonymized.', 'Reported stream counts, durations and frame counts are declarations or parser properties, not independently verified capture measurements.']
    def need(value,message):
        if not value:raise ValueError('metadata context integrity: '+message)
    def same(left,right):return case_json_equal(left,right)
    def parsed(raw):
        value=case_json(raw,4194304)
        def native(value):
            if type(value)is int and abs(value)>9007199254740991:return str(value)
            if type(value)is dict:return {k:native(v)for k,v in value.items()}
            if type(value)is list:return [native(v)for v in value]
            return value
        return native(value)
    analyzer=spec.get('analyzer',{});name=analyzer.get('id')
    if name not in ('metadata','container')or analyzer.get('version')!='2':return
    cpu=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
    need(spec.get('schema')=='forensic-experiment/v1'and same(spec.get('resources'),cpu),'exact CPU profile differs')
    inputs=spec.get('inputs');need(type(inputs)is list and len(inputs)==1,'single original required')
    entry=inputs[0];original=entry.get('artifact',{})
    need(entry.get('role')=='source'and type(entry.get('ordinal'))is int and entry['ordinal']==0 and original.get('storage')=='originals'and original.get('role')=='encoded-original','source authority differs')
    need(type(original.get('byteLength'))is int and 0<=original['byteLength']<=1073741824 and type(original.get('sha256'))is str and re.fullmatch('[a-f0-9]{64}',original['sha256']),'source identity exceeds fixed domain')
    need(receipt.get('caseId')==spec.get('caseId')and receipt.get('experimentId')==spec.get('id')and same(receipt.get('analyzer'),analyzer)and same(receipt.get('inputs'),[original]),'receipt/source binding differs')
    source={key:(entry['evidenceId']if key=='evidenceId'else original[key])for key in ('evidenceId','sha256','byteLength')}
    if receipt.get('completion')!='complete':
        # Its only permitted finding is the worker's exact execution-status notice, never an observation.
        need(not receipt.get('findings')or worker_failure_notice(receipt),'failed receipt supplies public observations');return
    params=spec.get('parameters');need(type(params)is dict,'parameters not a record')
    if name=='metadata':need(params=={},'metadata parameters differ')
    else:need(set(params)=={'maxPackets'}and type(params['maxPackets'])is int and 1<=params['maxPackets']<=1024,'packet policy differs')
    count=1 if name=='metadata'else 2
    names={'report.json',*[f'command-{i:02d}.{suffix}'for i in range(1,count+1)for suffix in ('stdout','stderr')]}
    ds=[d for d in by_output.values()if d.get('attemptId')==receipt.get('attemptId')]
    need(len(ds)==len(names)==len(receipt['outputs'])and len({a['id']for a in receipt['outputs']})==len(names)and {d.get('outputName')for d in ds}==names,'output closure differs')
    artifacts={}
    for d in ds:
        a=d['output'];need(d.get('caseId')==spec['caseId']and d.get('experimentId')==spec['id']and d.get('evidenceId')==entry['evidenceId']and same(d.get('analyzer'),analyzer)and d.get('parametersSha256')==spec['parametersSha256']and same(d.get('parents'),[original])and a.get('storage')=='derived'and a.get('role')=='analysis-report'and type(a.get('byteLength'))is int and 0<=a['byteLength']<=4194304 and any(same(a,o)for o in receipt['outputs']),'artifact authority differs')
        need(d['outputName']not in artifacts,'duplicate named output');artifacts[d['outputName']]=a
    need(sum(a['byteLength']for a in receipt['outputs'])<=268435456,'output scratch budget differs')
    def raw(name):
        a=artifacts[name];b=read_artifact(a,4194304);need(type(b)is bytes and len(b)==a['byteLength']and hashlib.sha256(b).hexdigest()==a['sha256'],'retained artifact hash differs');return b
    execution=receipt.get('execution',{}).get('service',{});commands=execution.get('commands')
    need(execution.get('isolation')=='landlock-seccomp-cgroup/v1'and execution.get('network')=='denied'and execution.get('error')is None and same(execution.get('resources'),cpu)and type(commands)is list and len(commands)==count,'settled CPU execution differs')
    invocation={'version':'source-relative/v1','argument':'{source}','workingDirectory':'{source-parent}'}
    prefix=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe']
    args=[['{tool-script}','-config','','-json','-G1','-struct','-n','-a','--System:all','{source}']]if name=='metadata'else [[*prefix,'-show_format','-show_streams','-show_programs','-show_chapters','-show_entries','format='+','.join(FORMAT_FIELDS)+':format_tags:stream:program:chapter','-of','json','{source}'],[*prefix,'-read_intervals','%+#'+str(params['maxPackets']),'-show_packets','-show_entries','packet','-of','json','{source}']]
    for i,c in enumerate(commands,1):
        metadata=name=='metadata';need(c.get('tool')==('exiftool'if metadata else'ffprobe')and type(c.get('returnCode'))is int and c['returnCode']==0 and c.get('stdout')==f'command-{i:02d}.stdout'and c.get('stderr')==f'command-{i:02d}.stderr'and c.get('fileByteCap')==4194304 and same(c.get('arguments'),args[i-1])and same(c.get('sourceInvocation'),invocation),'actual command recipe/source invocation differs')
        need(c.get('executableSha256')==('e134a46a291a0a503940c7ac26c58438b180fed8147d3b6cb8a3747627c99c37'if metadata else'94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c')and type(c.get('versionOutput'))is str and c['versionOutput'].split('\n')[0]==('13.59'if metadata else'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers')and(not metadata or c.get('scriptSha256')=='a6b8018093845ac93011307bac4ab630d6604b2365fc7f66bb88c88d7dedb5ed'),'parser executable/script/version pin differs')
        need(raw(f'command-{i:02d}.stderr')==b'','parser diagnostic prevents complete coverage')
    if name=='metadata':
        value=parsed(raw('command-01.stdout'));need(type(value)is list and len(value)==1 and type(value[0])is dict and value[0].get('SourceFile')=='./'+original['sha256'],'logical source echo differs')
        embedded=[];properties=[];derived=[]
        for row in value:
            e={};p={};c={}
            for key,item in row.items():
                if key=='SourceFile':continue
                group,separator,_=key.partition(':');need(group!='System'and separator,'host context or missing metadata group')
                (p if group in ('File','ExifTool')else c if group=='Composite'else e)[key]=item
            embedded.append(e);properties.append(p);derived.append(c)
        report=dict(schema='forensic-metadata/v2',method='metadata/v2',input=source,logicalSource=dict(kind='content-addressed-basename-echo',value=original['sha256']),raw=value,normalized=embedded,parserProperties=properties,compositeDerived=derived,metadataComparisons=metadata_disagreements(embedded),normalization=NORMALIZATION)
        observations=[('embedded-metadata',embedded,'observation',None),('metadata-parser-properties',properties,'observation',None),('metadata-composite-derived',derived,'observation',None)];limitations=METADATA_LIMITATIONS
    else:
        header=parsed(raw('command-01.stdout'));packets=parsed(raw('command-02.stdout'));need(type(header)is dict and type(packets)is dict and type(header.get('format',{}))is dict and not(set(header.get('format',{}))-set(FORMAT_FIELDS)-{'tags'}),'container format projection includes host context')
        values=packets.get('packets',[]);need(type(values)is list and len(values)<=params['maxPackets'],'packet coverage exceeds requested bound')
        report=dict(schema='forensic-container/v2',method='container/v2',input=source,container=header,packetSample=packets,packetSampleLimit=params['maxPackets'],coverage=COVERAGE)
        observations=[('container-reported',header,'observation',None),('packet-count',len(values),'measurement','count')];limitations=CONTAINER_LIMITATIONS
    need(same(parsed(raw('report.json')),report),'raw-bound report projection differs')
    scope=dict(**source,identityBasis='existing acquired original; acquisition information remains in its intake record')
    findings=[dict(id=key,name=key,value=value,kind=kind,unit=unit,method=name+'/v2',scope=scope,supportingEvidence=[],contradictingEvidence=[],limitations=[])for key,value,kind,unit in observations]
    need(same(receipt.get('findings'),findings)and same(receipt.get('limitations'),limitations),'public findings or limitations differ from raw-bound projection')


def validate_audio_navigation(spec, receipt, by_output, read_artifact):
    """Independent prospective packed-PCM navigation verification.

    RIFF payloads, native frame checksums/clocks, every envelope bin and the
    selected sample quantities are rebuilt from retained bytes. No original is
    decoded, bundle code imported, or executable started. The pinned spectrum
    remains a separately identified display, never a calibrated FFT result.
    """
    if receipt.get('completion') != 'complete':return
    import math
    import struct
    import zlib
    from fractions import Fraction
    def need(condition,message):
        if not condition:raise ValueError('audio navigation integrity: '+message)
    def integer(value,low,high):need(type(value)is int and low<=value<=high,'integer exceeds fixed domain');return value
    def closed(value,keys,label):need(type(value)is dict and set(value)==set(keys),label+' fields differ');return value
    def same(left,right):return case_json_equal(left,right)
    def parsed(raw,maximum):return case_json(raw,maximum)
    def encoded(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
    def identity(name,raw):return dict(basename=name,sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))
    def ratio(value,denominator=None):
        value=Fraction(value,denominator)if denominator is not None else Fraction(value)
        return dict(numerator=str(value.numerator),denominator=str(value.denominator))
    def fraction(value):return None if value is None else Fraction(int(value['numerator']),int(value['denominator']))
    def tick(value):
        if value is None or value in ('N/A','NOPTS','AV_NOPTS_VALUE',-9223372036854775808,'-9223372036854775808'):return None
        need(type(value)in(str,int)and re.fullmatch(r'0|-?[1-9][0-9]{0,18}',str(value)),'invalid native timestamp')
        need(-(2**63)<int(value)<2**63,'timestamp exceeds signed64 domain');return str(value)
    def timebase(value):
        if value in (None,'N/A','0/0'):return None
        need(type(value)is str and re.fullmatch('[1-9][0-9]*/[1-9][0-9]*',value),'invalid native timebase')
        value=Fraction(value);need(max(value.numerator,value.denominator)<=2147483647,'timebase exceeds native rational domain');return ratio(value)
    def clock(value,base,**extra):
        value=tick(value)
        return dict(**extra,rawPts=value,timeBase=base,presentationTime=ratio(int(value)*fraction(base))if value is not None and base is not None else None)
    def declaration(value):
        if value is None:return None
        need(type(value)in(str,int)and len(str(value))<=4096 and not any(ord(c)<32 for c in str(value)),'unbounded source declaration');return str(value)
    def layout(value):
        if value is None or value=='unknown'or re.fullmatch(r'[0-9]+ channels?',str(value)):return None
        need(type(value)is str and 0<len(value)<=4096 and not any(ord(c)<32 for c in value),'invalid channel layout');return value
    cpu=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
    need(spec['analyzer']['id']=='audio-navigation'and spec['analyzer']['version']=='1'and same(spec['resources'],cpu),'analyzer or CPU profile differs')
    policy=closed(spec['parameters'],('version','streamIndex','startSample','sampleCount'),'policy')
    need(policy['version']=='audio-navigation/v1','method differs');stream_index=integer(policy['streamIndex'],0,31)
    start=integer(policy['startSample'],0,57599998);count=integer(policy['sampleCount'],2,262144);end=start+count
    need(end<=57600000,'selected sample end exceeds fixed domain')
    need(type(spec['inputs'])is list and len(spec['inputs'])==1,'one acquired original is required')
    source=spec['inputs'][0];original=source['artifact']
    need(source['role']=='source'and type(source['ordinal'])is int and source['ordinal']==0 and original['role']=='encoded-original'
         and original['storage']=='originals'and receipt['inputs']==[original],'original source binding differs')
    integer(original['byteLength'],1,134217728)
    need(type(original['sha256'])is str and re.fullmatch('[a-f0-9]{64}',original['sha256']),'source SHA is not canonical')
    for value in (spec['id'],spec['caseId'],source['evidenceId'],original['id'],receipt['id'],receipt['attemptId']):
        need(type(value)is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',value),'scoped identity is not canonical')
    expected_source=dict(evidenceId=source['evidenceId'],sha256=original['sha256'],byteLength=original['byteLength'])
    caps={'audio-navigation.wav':83886080,'audio-selected.wav':4194304,'audio-envelope.json':4194304,'audio-frame-index.json':8388608,'audio-spectrogram.png':8388608,'audio-navigation-report.json':4194304,'audio-navigation-input.json':131072}
    caps.update({f'command-{i:02d}.{extension}':8388608 if i!=4 else 4194304 for i in range(1,5)for extension in ('stdout','stderr')})
    names={}
    for artifact in receipt['outputs']:
        d=by_output.get(artifact['id']);need(d and d.get('output')==artifact,'missing exact output derivation')
        name=d.get('outputName');need(name in caps and name not in names,'unexpected/duplicate named output')
        integer(artifact['byteLength'],0,caps[name]);names[name]=artifact
        role='native-decoded'if name=='audio-navigation.wav'else'display-proxy'if name in ('audio-selected.wav','audio-spectrogram.png')else'analysis-report'if name in ('audio-navigation-report.json','audio-frame-index.json','audio-envelope.json')else'other'
        need(artifact['role']==role and artifact['storage']=='derived'and d.get('parents')==[original]
             and d.get('caseId')==receipt['caseId']==spec['caseId']and d.get('evidenceId')==source['evidenceId']
             and d.get('experimentId')==spec['id']and d.get('attemptId')==receipt['attemptId']and same(d.get('analyzer'),spec['analyzer'])
             and d.get('parametersSha256')==spec['parametersSha256'],'output role/source/case/attempt authority differs')
    need(set(names)==set(caps),'closed output set differs')
    need(sum(a['byteLength']for a in names.values())<=268435456,'output closure exceeds scratch budget')
    def data(name):
        a=names[name];raw=read_artifact(a,caps[name])
        need(type(raw)is bytes and len(raw)<=caps[name]and len(raw)==a['byteLength']and hashlib.sha256(raw).hexdigest()==a['sha256'],'retained artifact hash/length differs')
        return raw
    report=parsed(data('audio-navigation-report.json'),4194304)
    closed(report,('schema','method','methodSourceSha256','input','policy','decoder','native','declarations','coverage','timing','selectionMap','wholeChannels','selectedChannels','artifacts','retained','commandRecipe','inferences','limits','limitations'),'report')
    need(report['schema']=='forensic-audio-navigation/v1'and report['method']=='audio-navigation/v1'and same(report['input'],expected_source)and same(report['policy'],policy),'report source/policy differs')
    method_sha=report['methodSourceSha256'];need(type(method_sha)is str and re.fullmatch('[a-f0-9]{64}',method_sha),'owned source SHA differs')
    decoder=dict(byteOrder='little-endian',ffmpegSha256='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',ffmpegVersionFirstLine='ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',ffprobeSha256='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',ffprobeVersionFirstLine='ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers')
    need(same(report['decoder'],decoder),'pinned decoder identity differs')
    probe_raw=data('command-01.stdout');log_raw=data('command-02.stderr');wave_raw=data('audio-navigation.wav');png_raw=data('audio-spectrogram.png')
    retained=dict(probe=identity('command-01.stdout',probe_raw),decoderLog=identity('command-02.stderr',log_raw))
    need(same(report['retained'],retained),'retained parser/log pins differ')
    need(data('command-01.stderr')==data('command-03.stderr')==b'','source probe or spectrogram retained an error')
    def wave(raw,name,maximum):
        need(12<=len(raw)<=maximum and raw[:4]==b'RIFF'and raw[8:12]==b'WAVE'and struct.unpack_from('<I',raw,4)[0]+8==len(raw),'invalid bounded RIFF/WAVE length')
        chunks=[];fmt=None;payload=None;offset=12
        while offset<len(raw):
            need(offset+8<=len(raw)and len(chunks)<1024,'truncated/excessive RIFF chunk header')
            ident=raw[offset:offset+4];length=struct.unpack_from('<I',raw,offset+4)[0];at=offset+8;padded=length+(length%2)
            need(all(32<=v<127 for v in ident)and at+padded<=len(raw),'invalid RIFF chunk identity/extent')
            chunks.append(dict(id=ident.decode('ascii'),offset=offset,dataOffset=at,byteLength=length,paddedByteLength=padded))
            if ident==b'fmt ':need(fmt is None and payload is None and length in(16,18,40),'ambiguous/reordered PCM format chunk');fmt=raw[at:at+length]
            elif ident==b'data':need(fmt is not None and payload is None and at<=65536,'ambiguous/oversized WAVE header');payload=(at,length)
            offset=at+padded
        need(offset==len(raw)and fmt is not None and payload is not None,'missing exact format/data chunk')
        tag,channels,rate,byte_rate,align,bits=struct.unpack_from('<HHIIHH',fmt)
        integer(channels,1,2);integer(rate,1,192000);need(bits in(16,32)and align==channels*(bits//8)and byte_rate==rate*align,'WAVE scalar/channel/rate layout differs')
        if tag==1:need(len(fmt)in(16,18)and(len(fmt)==16 or fmt[16:18]==b'\0\0'),'unsupported PCM format extension');valid=bits;mask=None
        else:
            need(tag==65534 and len(fmt)==40 and struct.unpack_from('<H',fmt,16)[0]==22 and fmt[24:40]==bytes.fromhex('0100000000001000800000aa00389b71'),'unsupported WAVE subformat')
            valid,mask=struct.unpack_from('<HI',fmt,18);integer(valid,1,bits)
        at,length=payload;need(length%align==0 and length>0,'nonintegral PCM data payload')
        n=length//align;need(n<=57600000 and Fraction(n,rate)<=300,'occupied PCM duration exceeds bound')
        desc=dict(**identity(name,raw),container='RIFF/WAVE',formatTag=tag,subFormat='PCM_INTEGER',channelCount=channels,sampleRate=rate,scalarBits=bits,validBits=valid,blockAlign=align,byteRate=byte_rate,channelMask=mask,dataOffset=at,dataByteLength=length,dataSha256=hashlib.sha256(memoryview(raw)[at:at+length]).hexdigest(),sampleFrames=n,chunks=chunks,timing='concatenated-decoder-output-samples;timestamp-gaps-not-filled')
        return desc,memoryview(raw)[at:at+length]
    wave_desc,payload=wave(wave_raw,'audio-navigation.wav',83886080)
    probe=parsed(probe_raw,8388608);need(type(probe)is dict and type(probe.get('format'))is dict and probe['format'].get('format_name')=='wav','unsupported source container')
    streams=probe.get('streams');need(type(streams)is list and len(streams)==1 and type(streams[0])is dict,'one selected source stream is required')
    audio=streams[0];need(type(audio.get('index'))is int and audio['index']==stream_index and audio.get('codec_type')=='audio','wrong selected stream')
    codecs={'pcm_s16le':('s16',16,16),'pcm_s24le':('s32',32,24),'pcm_s32le':('s32',32,32)}
    codec=audio.get('codec_name');need(codec in codecs,'unsupported PCM codec')
    fmt,bits,source_bits=codecs[codec];need(audio.get('sample_fmt')==fmt and type(audio.get('bits_per_sample'))is int and audio['bits_per_sample']==source_bits,'encoded/native PCM declaration differs')
    rate_text=audio.get('sample_rate');need(type(rate_text)is str and re.fullmatch('[1-9][0-9]*',rate_text),'invalid sample rate')
    rate=integer(int(rate_text),1,192000);channels=integer(audio.get('channels'),1,2);channel_layout=layout(audio.get('channel_layout'));stride=channels*(bits//8);scale=2**(bits-1)
    native=dict(sourcePcmCodec=codec,sourceBitsPerSample=source_bits,nativeSampleFormat=fmt,storedSampleFormat=fmt+'le',scalarBits=bits,scaleDenominator=str(scale),sampleRate=rate,channelCount=channels,channelLayout=channel_layout,channelOrder='native-decoder-order',byteOrder='little-endian')
    need(same(report['native'],native)and(wave_desc['channelCount'],wave_desc['sampleRate'],wave_desc['scalarBits'])==(channels,rate,bits),'retained WAVE differs from native source domain')
    observed=probe.get('frames');need(type(observed)is list and 1<=len(observed)<=16384,'missing/excessive complete native frame observations')
    total=0
    for row in observed:
        need(type(row)is dict and row.get('media_type')=='audio'and type(row.get('stream_index'))is int and row['stream_index']==stream_index,'wrong-stream audio frame')
        need(row.get('sample_fmt')==fmt and type(row.get('channels'))is int and row['channels']==channels and layout(row.get('channel_layout'))==channel_layout,'changed frame scalar/channel layout')
        if 'sample_rate'in row:need(str(row['sample_rate'])==str(rate),'changed native frame sample rate')
        total+=integer(row.get('nb_samples'),1,65536)
    need(total==wave_desc['sampleFrames']and total<=57600000 and Fraction(total,rate)<=300 and end<=total,'complete source/sample selection coverage differs')
    wave_upper=total*stride+65536
    need(wave_upper<=83886080,'complete WAVE cannot fit fixed80MiB allocation')
    scratch=original['byteLength']+len(probe_raw)+wave_upper+count*stride+68+8388608*3+4194304+2*4194304+131072+8388608
    need(scratch<=268435456,'complete source/output closure cannot fit fixed scratch budget')
    declarations=dict(containerFormat=declaration(probe['format'].get('format_name')),codecName=declaration(audio.get('codec_name')),sampleFormat=declaration(audio.get('sample_fmt')),sampleRate=declaration(audio.get('sample_rate')),channels=channels,channelLayout=declaration(audio.get('channel_layout')),bitsPerSample=audio.get('bits_per_sample'),bitsPerRawSample=declaration(audio.get('bits_per_raw_sample')),timeBase=declaration(audio.get('time_base')),startPts=tick(audio.get('start_pts')),durationTs=declaration(audio.get('duration_ts')),nbFrames=declaration(audio.get('nb_frames')),interpretation='retained-declarations;not-independent-capture-verification')
    need(same(report['declarations'],declarations),'source declarations differ from retained probe')
    rows={'native':[],'packed':[]};bases=[]
    graph=re.compile(r'\[graph_[^\]]+\]\s+tb:([0-9]+/[0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)')
    record=re.compile(r'\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]')
    log_text=log_raw.decode('utf8','strict')
    need(not re.search(r'Error while|Error (?:decoding|encoding)|Invalid data found|Conversion failed|Packet corrupt|corrupt input|Invalid PCM packet|non monotonically',log_text,re.I),'native decoder retained a failure')
    for line in log_text.splitlines():
        g=graph.search(line)
        if g:bases.append((timebase(g[1]),g[2],int(g[3]),layout(g[4])))
        match=record.search(line)
        if match:
            v=match.groups();planes=v[9].split();need(all(re.fullmatch('[a-fA-F0-9]{8}',p)for p in planes),'malformed native plane checksum')
            rows[v[0]].append(dict(ordinal=int(v[1]),pts=tick(v[2]),fmt=v[3],channels=int(v[4]),layout=layout(v[5]),rate=int(v[6]),count=int(v[7]),checksum=v[8].upper(),planes=[p.upper()for p in planes]))
    need(len(bases)<=1 and len(rows['native'])==len(rows['packed'])==len(observed),'decoder/probe complete-frame join differs')
    if bases:need(bases[0][1:]==(fmt,rate,channel_layout),'observed buffer source domain differs')
    base=timebase(audio.get('time_base'));frames=[];sample=0
    def interval(left,right,n):
        left,right=fraction(left['presentationTime']),fraction(right['presentationTime']);expected=Fraction(n,rate)
        delta=None if left is None or right is None else right-left;residual=None if delta is None else delta-expected
        return dict(deltaSeconds=None if delta is None else ratio(delta),expectedSeconds=ratio(expected),residualSeconds=None if residual is None else ratio(residual),classification='UNKNOWN'if residual is None else'AGREES'if residual==0 else'GAP'if residual>0 else'OVERLAP')
    counts={key:{kind:0 for kind in ('AGREES','GAP','OVERLAP','UNKNOWN')}for key in ('probe','sourceFilter')}
    for i,observation in enumerate(observed):
        n=observation['nb_samples'];raw=payload[sample*stride:(sample+n)*stride];checksum=f'{zlib.adler32(raw,0)&0xffffffff:08X}'
        for row in (rows['native'][i],rows['packed'][i]):
            need((row['ordinal'],row['fmt'],row['channels'],row['layout'],row['rate'],row['count'])==(i,fmt,channels,channel_layout,rate,n)
                 and row['checksum']==checksum and row['planes']==[checksum],'native checksum/scalar frame join differs')
        probe_clock=clock(observation.get('pts'),base,bestEffortTimestamp=tick(observation.get('best_effort_timestamp')),packetDts=tick(observation.get('pkt_dts')))
        source_clock=clock(rows['native'][i]['pts'],bases[0][0]if bases else None);packed_clock=clock(rows['packed'][i]['pts'],None)
        need(rows['native'][i]['pts']==rows['packed'][i]['pts'],'identity packed filter changed PTS')
        if probe_clock['presentationTime']is not None and source_clock['presentationTime']is not None:
            need(probe_clock['presentationTime']==source_clock['presentationTime'],'probe/source-filter PTS do not join exactly')
        previous=None if not frames else dict(probe=interval(frames[-1]['probeClock'],probe_clock,frames[-1]['sampleCount']),sourceFilter=interval(frames[-1]['sourceFilterClock'],source_clock,frames[-1]['sampleCount']))
        if previous:
            for key in counts:counts[key][previous[key]['classification']]+=1
        frames.append(dict(frameOrdinal=i,probeFrameOrdinal=i,firstSampleOrdinal=sample,sampleCount=n,nativeSampleFormat=fmt,packedSampleFormat=fmt,sampleRate=rate,channelCount=channels,channelLayout=channel_layout,probeClock=probe_clock,sourceFilterClock=source_clock,packedFilterClock=packed_clock,nativeChecksum=checksum,nativePlaneChecksums=[checksum],packedChecksum=checksum,packedPlaneChecksums=[checksum],payloadSha256=hashlib.sha256(raw).hexdigest(),waveByteOffset=wave_desc['dataOffset']+sample*stride,waveByteLength=n*stride,intervalFromPrevious=previous))
        sample+=n
    compact_rows=[dict({key:f[key]for key in ('frameOrdinal','probeFrameOrdinal','firstSampleOrdinal','sampleCount','nativeChecksum','nativePlaneChecksums','packedChecksum','packedPlaneChecksums','payloadSha256','waveByteOffset','waveByteLength')},
        rawPts=f['probeClock']['rawPts'],bestEffortTimestamp=f['probeClock']['bestEffortTimestamp'],packetDts=f['probeClock']['packetDts'],sourceFilterRawPts=f['sourceFilterClock']['rawPts'],packedFilterRawPts=f['packedFilterClock']['rawPts'])for f in frames]
    frame_index=dict(schema='forensic-audio-navigation-frame-index/v1',method='audio-navigation/v1',sourceSha256=original['sha256'],waveSha256=wave_desc['sha256'],sampleRate=rate,channelCount=channels,sampleFrames=total,frameCount=len(frames),nativeSampleFormat=fmt,packedSampleFormat=fmt,channelLayout=channel_layout,probeTimeBase=base,sourceFilterTimeBase=bases[0][0]if bases else None,packedFilterTimeBase=None,frames=compact_rows)
    frame_raw=data('audio-frame-index.json');need(same(parsed(frame_raw,8388608),frame_index)and frame_raw==encoded(frame_index),'retained frame index differs from independently joined observations')
    unpack='<'+('h'if bits==16 else'i')*channels
    def accumulated(first,n):
        acc=[[None,None,0,0,0]for _ in range(channels)]
        for values in struct.iter_unpack(unpack,payload[first*stride:(first+n)*stride]):
            for c,q in enumerate(values):
                a=acc[c];a[0]=q if a[0]is None else min(a[0],q);a[1]=q if a[1]is None else max(a[1],q);a[2]+=q;a[3]+=q*q;a[4]+=int(q==0)
        return acc
    def statistics(acc,n):
        result=[]
        for c,(lo,hi,summed,squared,zeros)in enumerate(acc):
            mean=Fraction(squared,n*scale*scale)
            result.append(dict(channelIndex=c,sampleCount=n,scaleDenominator=str(scale),minQ=str(lo),maxQ=str(hi),sumQ=str(summed),sumSquaresQ=str(squared),zeroCount=zeros,peakExact=ratio(max(abs(lo),abs(hi)),scale),meanSquareExact=ratio(mean),rmsApprox=math.sqrt(float(mean))))
        return result
    bin_count=min(2048,total);bins=[];whole=[[None,None,0,0,0]for _ in range(channels)]
    for i in range(bin_count):
        first=i*total//bin_count;stop=(i+1)*total//bin_count;n=stop-first;acc=accumulated(first,n)
        bins.append(dict(binIndex=i,startSample=first,endSampleExclusive=stop,sampleCount=n,channels=statistics(acc,n)))
        for c,a in enumerate(acc):
            w=whole[c];w[0]=a[0]if w[0]is None else min(w[0],a[0]);w[1]=a[1]if w[1]is None else max(w[1],a[1]);w[2]+=a[2];w[3]+=a[3];w[4]+=a[4]
    envelope=dict(schema='forensic-audio-navigation-envelope/v1',method='audio-navigation/v1',sourceSha256=original['sha256'],waveSha256=wave_desc['sha256'],sampleRate=rate,channelCount=channels,scalarBits=bits,scaleDenominator=str(scale),sampleFrames=total,binCount=bin_count,bins=bins)
    envelope_raw=data('audio-envelope.json');need(same(parsed(envelope_raw,4194304),envelope)and envelope_raw==encoded(envelope),'exact whole-envelope bins/measurements differ')
    whole_stats=statistics(whole,total);selected_stats=statistics(accumulated(start,count),count)
    need(same(report['wholeChannels'],whole_stats)and same(report['selectedChannels'],selected_stats),'retained PCM channel quantities do not recompute')
    selected_bytes=bytes(payload[start*stride:end*stride]);mask=wave_desc['channelMask']if wave_desc['channelMask']is not None else 0
    fmt_raw=struct.pack('<HHIIHHHHI',65534,channels,rate,rate*stride,stride,bits,22,wave_desc['validBits'],mask)+bytes.fromhex('0100000000001000800000aa00389b71')
    selected_expected=b'RIFF'+struct.pack('<I',60+len(selected_bytes))+b'WAVEfmt '+struct.pack('<I',40)+fmt_raw+b'data'+struct.pack('<I',len(selected_bytes))+selected_bytes
    selected_raw=data('audio-selected.wav');need(selected_raw==selected_expected,'selected WAVE is not the exact canonical native slice')
    selected_desc,_=wave(selected_raw,'audio-selected.wav',4194304)
    selection=[];selected_offset=0
    for f in frames:
        left=max(start,f['firstSampleOrdinal']);right=min(end,f['firstSampleOrdinal']+f['sampleCount'])
        if left<right:
            length=(right-left)*stride;selection.append(dict(sourceFrameOrdinal=f['frameOrdinal'],firstSelectedSampleOrdinal=left,offsetInSourceFrame=left-f['firstSampleOrdinal'],sampleCount=right-left,waveByteOffset=wave_desc['dataOffset']+left*stride,selectedByteOffset=selected_offset,byteLength=length));selected_offset+=length
    need(selected_offset==len(selected_bytes)and same(report['selectionMap'],selection),'selected frame/byte identity or coverage differs')
    def selected_time(part,which,finish=False):
        value=fraction(frames[part['sourceFrameOrdinal']][which]['presentationTime'])
        return None if value is None else ratio(value+Fraction(part['offsetInSourceFrame']+(part['sampleCount']if finish else 0),rate))
    timing=dict(sampleOrder='continuous-decoder-output-from-source-start',playback='occupied-sample-time;timestamp-gaps-not-filled',sourceProbeOrigin=frames[0]['probeClock']['presentationTime'],sourceFilterOrigin=frames[0]['sourceFilterClock']['presentationTime'],intervalCounts=counts,
        selected=dict(probeStart=selected_time(selection[0],'probeClock'),probeEndExclusive=selected_time(selection[-1],'probeClock',True),filterStart=selected_time(selection[0],'sourceFilterClock'),filterEndExclusive=selected_time(selection[-1],'sourceFilterClock',True),occupiedStartSeconds=ratio(start,rate),occupiedDurationSeconds=ratio(count,rate),captureTime='UNKNOWN'))
    coverage=dict(decodedSampleFrames=total,decodedAVFrames=len(frames),sourceEndOfStream='OBSERVED_TOOL_COMPLETION',actualStartSample=start,actualSampleCount=count,selectionComplete=True,occupiedDurationSeconds=ratio(total,rate),outsideSelection='overview-only;not-selected-inspection')
    need(same(report['timing'],timing)and same(report['coverage'],coverage),'source/occupied/capture clocks or coverage differ')
    filter_='[0:a:0]aresample=osf=fltp:async=0:dither_method=0,showspectrumpic=s=1280x512:mode=separate:color=intensity:scale=log:fscale=log:win_func=hann:orientation=vertical:gain=1:drange=120:limit=0:legend=disabled[spectrum]'
    spectrum=dict(color='intensity',dynamicRange='120',fftLength='UNSPECIFIED_FILTER_IMPLEMENTATION',filter=filter_,frequencyScale='log',gain='1',inputConversion='native integer to normalized planar float32; display FFT only; possible s32 precision loss; no rate or channel-order change',interpretation='display-only;not-calibrated-spectral-measurement',legend=False,limit='0',mode='separate',orientation='vertical',overlap='UNSPECIFIED_FILTER_IMPLEMENTATION',scale='log',size=dict(height=512,width=1280),version='audio-navigation-showspectrumpic/v1',window='hann')
    need(len(png_raw)>=33 and png_raw[:8]==b'\x89PNG\r\n\x1a\n'and png_raw[8:16]==b'\x00\x00\x00\rIHDR','invalid governed spectrum PNG')
    width,height,depth,color,compression,filtering,interlace=struct.unpack_from('>IIBBBBB',png_raw,16)
    need((width,height,depth,color,compression,filtering,interlace)==(1280,512,8,2,0,0,0),'fixed spectrum display layout differs')
    png_position=8;png_chunks=0;png_end=False;png_images=[]
    while png_position<len(png_raw):
        need(png_position+12<=len(png_raw)and png_chunks<4096,'invalid PNG chunk closure')
        n=struct.unpack_from('>I',png_raw,png_position)[0];stop=png_position+n+12
        need(stop<=len(png_raw),'truncated PNG chunk')
        kind=png_raw[png_position+4:png_position+8];chunk=png_raw[png_position+8:stop-4]
        need(zlib.crc32(kind+chunk)&0xffffffff==struct.unpack_from('>I',png_raw,stop-4)[0],'PNG chunk CRC differs')
        if kind==b'IHDR':need(png_position==8 and n==13,'duplicate/unexpected PNG header')
        if kind==b'IEND':need(n==0 and stop==len(png_raw),'PNG trailing data');png_end=True
        if kind==b'IDAT':need(not png_end,'PNG data follows end marker');png_images.append(chunk)
        png_position=stop;png_chunks+=1
    need(png_end and png_images,'PNG does not terminate or has no raster')
    image_size=512*(1280*3+1);inflater=zlib.decompressobj();raster=inflater.decompress(b''.join(png_images),image_size+1)
    need(len(raster)==image_size and inflater.eof and not inflater.unused_data and not inflater.unconsumed_tail,'bounded spectrum PNG raster differs')
    need(all(raster[i]<=4 for i in range(0,image_size,1280*3+1)),'unsupported spectrum PNG row filter')
    spectrum_desc=dict(**identity('audio-spectrogram.png',png_raw),width=width,height=height,bitDepth=depth,colorType=color,displayOnly=True,recipe=spectrum)
    artifacts=dict(wave=wave_desc,selectedWave=selected_desc,frameIndex=identity('audio-frame-index.json',frame_raw),envelope=identity('audio-envelope.json',envelope_raw),spectrogram=spectrum_desc)
    need(same(report['artifacts'],artifacts),'native/display/index artifact binding differs')
    config=dict(schema='forensic-audio-navigation-input/v1',input=expected_source,policy=policy,decoder=decoder,methodSourceSha256=method_sha,retained=retained,wave=identity('audio-navigation.wav',wave_raw),spectrogram=identity('audio-spectrogram.png',png_raw))
    need(same(parsed(data('audio-navigation-input.json'),131072),config),'owned input configuration differs')
    limits=dict(gpu=False,maxChannels=2,maxConfigBytes=131072,maxDecodedSampleFrames=57600000,maxDecoderLogBytes=8388608,maxEnvelopeBins=2048,maxEnvelopeBytes=4194304,maxFrameIndexBytes=8388608,maxFrameSamples=65536,maxInputBytes=134217728,maxNativeFrames=16384,maxOccupiedSeconds=300,maxProbeBytes=8388608,maxRamBytes=2147483648,maxReportBytes=4194304,maxSampleRate=192000,maxScratchBytes=268435456,maxSelectedSampleFrames=262144,maxSelectedWaveBytes=4194304,maxSpectrogramBytes=8388608,maxWaveBytes=83886080,maxWaveHeaderBytes=65536,threads=1,timeoutSeconds=120)
    recipe=dict(decoderChecksum='ashowinfo-adler32-seed-zero;whole-packed-native-frames',playbackClock='occupied-sample-time;no-gap-fill',sampleConversion='native-and-WAVE: none; packed-native-s16-or-s32',sourceClock='copyts;primary-PTS-besteffort-DTS-filter-clocks-separate',sourceDecode='natural-selected-stream-EOF-from-source-start;no-seek-or-trim',spectrogram=spectrum,tools=['ffprobe','ffmpeg','ffmpeg','audio_navigation'],version='audio-navigation-command-recipe/v1')
    inferences={key:'UNKNOWN'for key in ('authenticity','captureAvSynchronization','captureTime','editedAudio','missingAudioCause','physicalClipping','speakerIdentity','voiceCloning','wholeRecordingVerification')}
    limitations=[
        'Descriptive decoder-output PCM observations and a governed playback/navigation display; no editing, speaker, device or authenticity verdict.',
        'Only the selected supported PCM WAVE stream is decoded to natural completion. This does not certify every other stream, every trailing byte, physical capture or acquisition authenticity.',
        'Whole-envelope measurements cover the retained decoder-output samples; only the explicit selected window has selected-inspection coverage. No whole-recording forensic verification is claimed.',
        'Full WAVE playback concatenates native decoder-output samples. Its occupied-sample time is not source PTS when timestamps are missing, repeated, gapped or overlapping; no gap is filled.',
        'Source frame PTS, best-effort timestamps, DTS, source-filter PTS and packed-filter PTS remain separate. Capture time is UNKNOWN and no clock is borrowed to replace missing primary PTS.',
        'The full RIFF/WAVE stores the same packed native s16/s32 scalar bytes checked against native/packed frame checksums; PCM24 sources are measured in their decoder-output s32 domain.',
        'Selected WAVE is a separately identified byte-exact PCM slice and wrapper. No seeking, resampling, gain, remapping, scalar conversion, silence correction or timestamp repair is used.',
        'Envelope bins use exact integer sample boundaries and per-channel counts/sums. Approximate RMS is the square root of exact normalized mean square, not an acoustic level.',
        'Spectrogram explicitly converts native integer PCM to normalized planar float32 for the display FFT only; s32 precision can be lost. No sample-rate or channel-order change is requested. Recorded showspectrumpic settings are not calibrated spectral measurements; FFT length and overlap are not independently specified.',
        'Adler-32 joins retained complete native frame planes to PCM bytes; cryptographic artifact/payload/frame identities use SHA-256. Neither establishes source authenticity.',
    ]
    need(same(report['limits'],limits)and same(report['commandRecipe'],recipe)and same(report['inferences'],inferences)and same(report['limitations'],limitations),'scientific/resource contract differs')
    need(same(parsed(data('command-04.stdout'),4194304),report),'owned report stdout differs')
    entries='format=format_name:stream=index,codec_type,codec_name,sample_fmt,sample_rate,channels,channel_layout,time_base,bits_per_sample,bits_per_raw_sample,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout'
    args=[['-v','error','-threads','1','-max_alloc','67108864','-protocol_whitelist','file,pipe','-select_streams',str(stream_index),'-show_format','-show_streams','-show_frames','-show_entries',entries,'-of','json=compact=1','{source}'],
        ['-nostdin','-hide_banner','-y','-v','verbose','-xerror','-err_detect','explode','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noauto_conversion_filters','-guess_layout_max','0','-protocol_whitelist','file,pipe','-i','{source}','-map','0:'+str(stream_index),'-vn','-sn','-dn','-map_metadata','-1','-af','ashowinfo@native,ashowinfo@packed','-c:a','pcm_s16le'if fmt=='s16'else'pcm_s32le','-threads:a','1','-sample_fmt',fmt,'-fflags','+bitexact','-flags:a','+bitexact','-f','wav','{outputs}/audio-navigation.wav'],
        ['-nostdin','-hide_banner','-y','-v','error','-xerror','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-protocol_whitelist','file,pipe','-i','{source}','-filter_complex',filter_,'-map','[spectrum]','-frames:v','1','-an','-sn','-dn','-map_metadata','-1','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','{outputs}/audio-spectrogram.png'],
        ['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{outputs}']]
    service=receipt.get('execution',{}).get('service',{});commands=service.get('commands')
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1'and service.get('network')=='denied'and same(service.get('resources'),cpu)and service.get('error')is None and type(commands)is list and len(commands)==4,'governed execution closure differs')
    for i,command in enumerate(commands):
        tool=recipe['tools'][i]
        need(command.get('tool')==tool and type(command.get('returnCode'))is int and command['returnCode']==0 and command.get('stdout')==f'command-{i+1:02d}.stdout'and command.get('stderr')==f'command-{i+1:02d}.stderr'and command.get('arguments')==args[i],'exact governed command recipe differs')
        if i<3:need(command.get('executableSha256')==decoder[tool+'Sha256']and type(command.get('versionOutput'))is str and command['versionOutput'].splitlines()and command['versionOutput'].splitlines()[0]==decoder[tool+'VersionFirstLine'],'decoder executable/version differs')
        else:need(command.get('scriptSha256')==method_sha and command.get('versionOutput')=='audio-navigation/v1; owned stdlib-only packed PCM navigation'and type(command.get('executableSha256'))is str and re.fullmatch('[a-f0-9]{64}',command['executableSha256']),'owned PCM child source differs')


def capture_residual_measurements(left, right, width, height):
    """Independent fixed nine-sample definition, not imported analyzer code.
    Operates only on retained native component bytes, never encoded originals.
    """
    def ratio(numerator, denominator):
        a, b = abs(numerator), denominator
        while b:
            a, b = b, a % b
        return {'numerator':str(numerator // a), 'denominator':str(denominator // a)}
    sums = [0, 0, 0, 0, 0]
    for y in range(1, height - 1):
        for x in range(1, width - 1):
            a = 9 * left[y * width + x] - sum(left[(y + dy) * width + x + dx]
                                             for dy in (-1, 0, 1) for dx in (-1, 0, 1))
            b = 9 * right[y * width + x] - sum(right[(y + dy) * width + x + dx]
                                              for dy in (-1, 0, 1) for dx in (-1, 0, 1))
            sums[0] += a; sums[1] += b; sums[2] += a*a; sums[3] += b*b; sums[4] += a*b
    sa, sb, qa, qb, qab = sums
    n = (width - 2) * (height - 2)
    qd = qa + qb - 2*qab
    va, vb = n*qa-sa*sa, n*qb-sb*sb
    return {'N':n, 'SA':str(sa), 'SB':str(sb), 'QA':str(qa), 'QB':str(qb), 'QAB':str(qab), 'QD':str(qd),
            'varianceA':ratio(va, 81*n*n), 'varianceB':ratio(vb, 81*n*n),
            'covariance':ratio(n*qab-sa*sb, 81*n*n),
            'halfDifferenceEnergy':ratio(n*qd-(sa-sb)**2, 162*n*n),
            'endpointCountsA':{'zero':left.count(0),'max':left.count(255)},
            'endpointCountsB':{'zero':right.count(0),'max':right.count(255)},
            'repeatabilityInterpretation':'UNAVAILABLE — ZERO RESIDUAL VARIANCE' if va == 0 or vb == 0 else 'UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING'}


def validate_capture_residual(spec, receipt, lineage_specs, lineage_materials, by_id, by_output, by_original, read_artifact):
    """F8.1-only four-parent identity and independent retained-raw arithmetic.

    An archive seal proves package integrity, not independent camera captures or
    an authentic execution. No exported executable/source is imported or run.
    """
    def fail(message):
        raise ValueError('capture residual parent integrity: ' + message)
    def record(value, keys, name):
        if type(value) is not dict or set(value) != set(keys):fail(name + ' has missing or unknown fields')
        return value
    def integer(value, minimum, maximum):
        if type(value) is not int or not minimum <= value <= maximum:fail('integer exceeds the fixed domain')
        return value
    def sha(value):
        if type(value) is not str or re.fullmatch('[0-9a-f]{64}', value) is None:fail('missing exact SHA-256')
        return value
    def uuid(value):
        if type(value) is not str or re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', value) is None:fail('missing exact UUID')
        return value
    def parsed(raw):
        def pairs(items):
            result = {}
            for key, value in items:
                if key in result:fail('duplicate JSON field')
                result[key] = value
            return result
        return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: fail('non-finite JSON'))
    def material(value, expected, name):
        if type(value) is not str or not 0 < len(value.encode('utf-8')) <= 131072:fail(name + ' exceeds its byte bound')
        if hashlib.sha256(value.encode('utf-8')).hexdigest() != sha(expected):fail(name + ' exact material differs')
        return parsed(value)
    def artifact(value, role=None, storage='derived'):
        record(value, ('id','sha256','byteLength','role','storage','objectKey'), 'artifact')
        uuid(value['id']);sha(value['sha256']);integer(value['byteLength'], 0, 1073741824)
        if (value['objectKey'] != value['sha256'] or value['storage'] != storage
                or value['role'] not in ('encoded-original','native-decoded','display-proxy','analysis-report','other')
                or (value['role'] == 'encoded-original') != (storage == 'originals')
                or role is not None and value['role'] != role
                or by_id.get(value['id'], {}).get('artifact') != value):fail('artifact role or manifested identity differs')
        return value
    def adopted(value, parent_spec, parent_receipt, evidence_id, expected_name=None, expected_parents=None):
        d = by_output.get(value['id'])
        parents = [entry['artifact'] for entry in parent_spec['inputs']] if expected_parents is None else expected_parents
        if (not d or d.get('output') != value or d.get('caseId') != spec['caseId'] or d.get('evidenceId') != evidence_id
                or d.get('experimentId') != parent_spec['id'] or d.get('attemptId') != parent_receipt['attemptId']
                or d.get('analyzer') != parent_spec['analyzer'] or d.get('parametersSha256') != parent_spec['parametersSha256']
                or d.get('parents') != parents or expected_name is not None and d.get('outputName') != expected_name):
            fail('adopted source/report/native/output identity differs')
        return d

    if spec.get('analyzer', {}).get('id') != 'capture-residual':return
    cpu = {'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    if (spec.get('schema') != 'forensic-experiment/v1' or spec['analyzer'].get('version') != '1'
            or spec.get('resources') != cpu or spec['resources'].get('gpu') is not False):fail('instrument CPU profile differs')
    params = record(spec.get('parameters'), ('policy','sources'), 'resolved parameters')
    parameter_bytes = json.dumps(params, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    if len(parameter_bytes) > 196608:fail('parameter closure exceeds fixed byte budget')
    if hashlib.sha256(parameter_bytes).hexdigest() != spec.get('parametersSha256'):fail('main frozen parameter seal differs')
    if params['policy'] != {'version':'capture-residual-repeatability/v1','inputKind':'CONTROLLED_DEMONSTRATION'}:fail('policy or controlled-demonstration label differs')
    sources = params['sources']
    if type(sources) is not list or len(sources) != 2:fail('exactly two acquired source groups required')
    closures, expected_inputs, all_receipts, records, domains, planes, python_pins, method_pins = [], [], [], [], [], [], [], []
    parent_keys = ('receiptId','receiptSha256','receiptMaterialJson','specId','specSha256','specMaterialJson','reportArtifact','supportArtifacts')
    for source in sources:
        record(source, ('evidenceId','jpeg','pixel','nativeArtifact'), 'source group');uuid(source['evidenceId'])
        parents, reports, originals = {}, {}, []
        for kind, analyzer_id in (('jpeg','jpeg-structure'),('pixel','pixel-domain')):
            parent = record(source[kind], parent_keys, 'sealed parent')
            uuid(parent['receiptId']);uuid(parent['specId'])
            pr = material(parent['receiptMaterialJson'], parent['receiptSha256'], 'parent receipt')
            ps = material(parent['specMaterialJson'], parent['specSha256'], 'parent specification')
            record(pr, ('schema','id','caseId','experimentId','attemptId','specSha256','inputs','analyzer','environmentSha256','execution','outputs','findings','limitations','completion','sealedAt'), 'parent receipt material')
            record(ps, ('schema','id','caseId','inputs','analyzer','parameters','parametersSha256','resources','createdAt'), 'parent specification material')
            if (pr['schema'] != 'forensic-receipt/v1' or ps['schema'] != 'forensic-experiment/v1'
                    or pr['id'] != parent['receiptId'] or ps['id'] != parent['specId'] or pr['caseId'] != spec['caseId'] or ps['caseId'] != spec['caseId']
                    or pr['experimentId'] != ps['id'] or pr['specSha256'] != parent['specSha256'] or pr['completion'] != 'complete'
                    or ps['analyzer'].get('id') != analyzer_id or ps['analyzer'].get('version') != '1'
                    or pr['analyzer'] != ps['analyzer'] or pr['environmentSha256'] != ps['analyzer'].get('environmentSha256')
                    or ps['resources'] != cpu or ps['resources'].get('gpu') is not False):fail('parent case, complete receipt, method or CPU profile differs')
            uuid(pr['attemptId']);sha(ps['analyzer'].get('implementationSha256'));sha(ps['analyzer'].get('environmentSha256'))
            if lineage_specs.get(parent['specId']) != ps or lineage_materials.get(parent['specId']) != parent['specMaterialJson']:fail('exact parent specification lineage material differs')
            if type(ps['inputs']) is not list or len(ps['inputs']) != 1:fail('parent must bind one original')
            original_input = record(ps['inputs'][0], ('evidenceId','artifact','role','ordinal'), 'parent original input')
            original = artifact(original_input['artifact'], 'encoded-original', 'originals')
            integer(original['byteLength'], 1, 33554432)
            acquisition = by_original.get(original['id'])
            if (original_input['evidenceId'] != source['evidenceId'] or original_input['role'] != 'source'
                    or type(original_input['ordinal']) is not int or original_input['ordinal'] != 0 or pr['inputs'] != [original]
                    or not acquisition or acquisition.get('id') != source['evidenceId'] or acquisition.get('caseId') != spec['caseId']
                    or acquisition.get('original') != original):fail('original acquisition identity differs')
            policy = {'version':'jpeg-structure/v1'} if kind == 'jpeg' else {'version':'pixel-domain/v1','streamIndex':0,'frameOrdinals':[0]}
            if (ps['parameters'] != policy or hashlib.sha256(json.dumps(policy, sort_keys=True, separators=(',', ':')).encode()).hexdigest() != ps['parametersSha256']):fail('original parent selection or policy seal differs')
            report_artifact = artifact(parent['reportArtifact'], 'analysis-report');integer(report_artifact['byteLength'], 1, 1048576)
            if type(parent['supportArtifacts']) is not list or len(parent['supportArtifacts']) > 63:fail('parent support bound exceeded')
            support = [artifact(a) for a in parent['supportArtifacts']]
            closure = [report_artifact, *support]
            if (type(pr['outputs']) is not list or len(pr['outputs']) != len(closure)
                    or len({a['id'] for a in closure}) != len(closure) or len({a['id'] for a in pr['outputs']}) != len(closure)
                    or {a['id']:a for a in pr['outputs']} != {a['id']:a for a in closure}
                    or support != [a for a in pr['outputs'] if a['id'] != report_artifact['id']]):fail('parent exact output/support closure differs')
            adopted(report_artifact, ps, pr, source['evidenceId'], 'report.json')
            for item in support:adopted(item, ps, pr, source['evidenceId'])
            for item in closure:
                role = 'capture-' + kind + '-report' if item['id'] == report_artifact['id'] else 'capture-native-frame' if item['role'] == 'native-decoded' else 'capture-' + kind + '-support'
                expected_inputs.append({'artifact':item,'evidenceId':source['evidenceId'],'role':role,'ordinal':len(expected_inputs)})
            reports[kind] = parsed(read_artifact(report_artifact, 1048576))
            parents[kind] = (pr, ps)
            closures.extend(closure);all_receipts.append(pr['id']);originals.append(original)
        if originals[0] != originals[1]:fail('JPEG/native parents do not join the same original')
        original = originals[0]
        j, p = reports['jpeg'], reports['pixel']
        source_identity = {'evidenceId':source['evidenceId'],'sha256':original['sha256'],'byteLength':original['byteLength']}
        if (j.get('schema') != 'forensic-jpeg-structure/v1' or j.get('method') != 'jpeg-structure/v1'
                or p.get('schema') != 'forensic-pixel-domain/v1' or p.get('method') != 'pixel-domain/v1'
                or j.get('input') != source_identity or p.get('input') != source_identity or j.get('applicability') != 'APPLICABLE'
                or p.get('applicability') != 'APPLICABLE' or j.get('reason') is not None or p.get('reason') is not None
                or j.get('parseComplete') is not True or type(j.get('trailingBytes')) is not int or j['trailingBytes'] != 0
                or j.get('endOfImageOffset', -3) + 2 != original['byteLength']):fail('JPEG/pixel domain or original framing differs')
        jf, f, ap = j.get('frame', {}), p.get('nativeFrame', {}), p.get('analysisPlane', {})
        width, height = integer(f.get('width'), 16, 4096), integer(f.get('height'), 16, 4096)
        if width*height > 4194304:fail('native plane exceeds four megapixels')
        fmt = f.get('nativePixelFormat')
        if fmt not in ('gray','yuv420p','yuvj420p','yuv422p','yuvj422p','yuv444p','yuvj444p'):fail('unsupported native gray/Y domain')
        cw = width if '444' in fmt else (width+1)//2
        ch = (height+1)//2 if '420' in fmt else height
        raw_size = width*height if fmt == 'gray' else width*height + 2*cw*ch
        if (jf.get('marker') not in ('SOF0','SOF2') or type(jf.get('precision')) is not int or jf['precision'] != 8
                or j.get('encoding') != ('BASELINE_DCT' if jf.get('marker') == 'SOF0' else 'PROGRESSIVE_DCT')
                or jf.get('width') != width or jf.get('height') != height or f.get('sourceEvidenceId') != source['evidenceId']
                or type(f.get('streamIndex')) is not int or f['streamIndex'] != 0 or type(f.get('decodedOrdinal')) is not int or f['decodedOrdinal'] != 0
                or type(f.get('bitDepth')) is not int or f['bitDepth'] != 8 or f.get('rawByteLength') != raw_size
                or f.get('basename') != 'frame-000.raw' or raw_size > 33554432):fail('JPEG/native grid, depth or frame identity differs')
        sha(f.get('decoderBuild'));sha(f.get('outputSha256'));sha(j.get('parserSourceSha256'));sha(p.get('methodSourceSha256'))
        if (f.get('conversionPath') != ['software decode','native '+fmt+' raw planes; no autorotation/no resize']
                or p.get('inference') != {'resampling':'UNKNOWN','interpolationKernel':'UNKNOWN','manipulation':'UNKNOWN'}
                or type(f.get('orientation')) is not dict or f['orientation'].get('autoRotation') is not False
                or f['orientation'].get('perFrameOrientation') != 'unmeasured'
                or type(f['orientation'].get('streamSideDataDeclarations')) is not list
                or type(f.get('streamColorDeclarations')) is not dict
                or set(f['streamColorDeclarations']) != {'color_range','color_space','color_transfer','color_primaries','chroma_location'}
                or any(value is not None and (type(value) is not str or not 0 < len(value) <= 4096) for value in f['streamColorDeclarations'].values())):
            fail('native conversion, declarations or UNKNOWN context differs')
        native = artifact(source['nativeArtifact'], 'native-decoded')
        if (native not in source['pixel']['supportArtifacts'] or sum(a['role'] == 'native-decoded' for a in source['pixel']['supportArtifacts']) != 1
                or native['sha256'] != f['outputSha256'] or native['byteLength'] != raw_size):fail('exact native retained frame differs')
        adopted(native, parents['pixel'][1], parents['pixel'][0], source['evidenceId'], 'frame-000.raw')
        raw = read_artifact(native, 33554432)
        if len(raw) != raw_size or hashlib.sha256(raw).hexdigest() != f['outputSha256']:fail('retained raw bytes differ')
        plane = raw[:width*height]
        expected_plane = {'component':'gray' if fmt == 'gray' else 'Y','bitDepth':8,'width':width,'height':height,
                          'sampleCount':width*height,'sha256':hashlib.sha256(plane).hexdigest(),'byteLength':len(plane),
                          'sourceNativeSha256':f['outputSha256'],'conversion':'native-component-extraction/v1',
                          'normalization':'unsigned-code-value/255','coordinates':'top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding'}
        if ap != expected_plane:fail('native component extraction identity differs')
        domain = {'nativePixelFormat':fmt,'component':expected_plane['component'],'width':width,'height':height,'bitDepth':8,
                  'coordinates':expected_plane['coordinates'],'decoderBuild':f['decoderBuild'],
                  'colorDeclarations':f.get('streamColorDeclarations'),'orientation':f.get('orientation')}
        service = parents['pixel'][0].get('execution', {}).get('service', {})
        commands = service.get('commands')
        if (service.get('isolation') != 'landlock-seccomp-cgroup/v1' or service.get('network') != 'denied' or service.get('error') is not None
                or service.get('resources') != cpu or type(commands) is not list or len(commands) != 3
                or [command.get('tool') for command in commands] != ['ffprobe','ffmpeg','pixel_domain']
                or any(type(command.get('returnCode')) is not int or command['returnCode'] != 0 for command in commands)
                or commands[1].get('executableSha256') != f['decoderBuild']
                or commands[2].get('versionOutput') != 'pixel-domain/v1; owned stdlib-only native-component diagnostics'):fail('parent native execution/decode identity differs')
        python_pins.append(sha(commands[2].get('executableSha256')))
        domains.append(domain);planes.append(plane);method_pins.append((j['parserSourceSha256'],p['methodSourceSha256']))
        def summary(parent):return {key:parent[key] for key in ('receiptId','receiptSha256','specId','specSha256','reportArtifact')}
        records.append({'evidenceId':source['evidenceId'],'sourceArtifact':original,'jpeg':summary(source['jpeg']),
                        'pixel':summary(source['pixel']),'jpegReport':j,'pixelReport':p,'nativeArtifact':native})
    if (sources[0]['evidenceId'] == sources[1]['evidenceId'] or len(set(all_receipts)) != 4
            or len(closures) > 64 or len({a['id'] for a in closures}) != len(closures)
            or sum(a['byteLength'] for a in closures) > 201326592 or sum(s['nativeArtifact']['byteLength'] for s in sources) > 67108864
            or spec['inputs'] != expected_inputs or receipt['inputs'] != closures):fail('source count or exact ordered parent closure differs')
    if domains[0] != domains[1] or method_pins[0] != method_pins[1] or python_pins[0] != python_pins[1]:fail('source native domain, method or interpreter identities differ')
    if receipt.get('completion') != 'complete':return
    outputs = receipt.get('outputs')
    if type(outputs) is not list or len(outputs) != 10:fail('new output closure must have config, six logs, two PNGs and report')
    names = {}
    for item in outputs:
        artifact(item)
        d = by_output.get(item['id'])
        if not d or d.get('outputName') in names:fail('new output identity is ambiguous')
        name = d['outputName'];names[name] = item
        index = int(name[10]) if re.fullmatch(r'preview-00[01]\.png', name) else None
        if index is None:
            if item['role'] != 'analysis-report':fail('new report/config/log role differs')
            adopted(item, spec, receipt, sources[0]['evidenceId'])
        else:
            if item['role'] != 'display-proxy':fail('new display role differs')
            adopted(item, spec, receipt, sources[index]['evidenceId'], name, [sources[index]['nativeArtifact']])
    expected_names = {'capture-residual-input.json','report.json','preview-000.png','preview-001.png'} | {'command-%02d.%s' % (i, ext) for i in (1,2,3) for ext in ('stdout','stderr')}
    if set(names) != expected_names:fail('new output names differ from the fixed native recipe')
    if parsed(read_artifact(names['capture-residual-input.json'], 196736)) != {'schema':'forensic-capture-residual-input/v1','parameters':params}:fail('retained config differs from exact sealed parameters')
    report = parsed(read_artifact(names['report.json'], 8388608))
    record(report, ('schema','method','methodSourceSha256','applicability','reason','scientificStatus','inputKind','sources','domain','coverage','measurements','inferences','limits','limitations'), 'new report')
    sha(report['methodSourceSha256'])
    width, height = domains[0]['width'], domains[0]['height']
    n, full = (width-2)*(height-2), width*height
    limits = {'maxSources':2,'maxPixels':4194304,'minDimension':16,'maxDimension':4096,'maxNativeBytes':67108864,
              'maxReportBytes':8388608,'maxParentMaterialBytes':131072,'maxParameterBytes':196608,'maxInputClosureBytes':201326592}
    if (report['schema'] != 'forensic-capture-residual/v1' or report['method'] != 'capture-residual-repeatability/v1'
            or report['applicability'] != 'APPLICABLE' or report['reason'] is not None
            or report['scientificStatus'] != 'NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING'
            or report['inputKind'] != 'CONTROLLED_DEMONSTRATION' or report['sources'] != records or report['domain'] != domains[0]
            or report['coverage'] != {'fullSampleCount':full,'measuredSampleCount':n,'unavailableBorderSampleCount':full-n,
                                      'border':'unavailable-one-pixel;no-padding','outsideRaster':'uninspected'}
            or report['inferences'] != {key:'UNKNOWN' for key in ('sensorContribution','prnuIdentification','deviceAttribution','authenticity','manipulation')}
            or report['limits'] != limits):fail('new source-bound report, scientific status, domain, coverage or UNKNOWN inferences differ')
    if (type(report['limitations']) is not list or not 1 <= len(report['limitations']) <= 64
            or any(type(value) is not str or not 0 < len(value) <= 4096 for value in report['limitations'])):fail('bounded scientific limitations missing')
    if report['measurements'] != capture_residual_measurements(planes[0], planes[1], width, height):fail('fixed residual arithmetic does not recompute from retained native components')
    if parsed(read_artifact(names['command-01.stdout'], 8388608)) != report:fail('adopted report differs from native measurement stdout')
    execution = receipt.get('execution', {}).get('service', {})
    commands = execution.get('commands')
    if (execution.get('isolation') != 'landlock-seccomp-cgroup/v1' or execution.get('network') != 'denied'
            or execution.get('error') is not None or execution.get('resources') != cpu or type(commands) is not list or len(commands) != 3):fail('new execution must be one measurement and two governed displays')
    additional = [sources[0]['pixel']['reportArtifact'],sources[0]['nativeArtifact'],sources[1]['jpeg']['reportArtifact'],sources[1]['pixel']['reportArtifact'],sources[1]['nativeArtifact']]
    last = {a['sha256']:'{source:%d}' % (i+1) for i, a in enumerate(additional)}
    args = ['-I','-B','-S','{tool-script}','{source:0}','{source}', *['{source}' if a['sha256'] == sources[0]['jpeg']['reportArtifact']['sha256'] else last[a['sha256']] for a in additional]]
    command = commands[0]
    if (command.get('tool') != 'capture_residual' or type(command.get('returnCode')) is not int or command['returnCode'] != 0
            or command.get('executableSha256') != python_pins[0] or command.get('scriptSha256') != report['methodSourceSha256']
            or command.get('versionOutput') != 'capture-residual-repeatability/v1; owned stdlib-only fixed residual arithmetic'
            or command.get('stdout') != 'command-01.stdout' or command.get('stderr') != 'command-01.stderr'
            or command.get('arguments') != args):fail('owned measurement command/source-to-output identity differs')
    for index, source in enumerate(sources):
        f = records[index]['pixelReport']['nativeFrame']
        side = max(width, height);scale = min(side, 512)
        pw, ph = max(1,width*scale//side), max(1,height*scale//side)
        number = index+2;command = commands[number-1]
        args = ['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1',
                '-f','rawvideo','-pixel_format',f['nativePixelFormat'],'-video_size',str(width)+'x'+str(height),'-framerate','1','-i','{source}',
                '-an','-sn','-dn','-vf','scale=%d:%d:flags=bilinear,setsar=1,format=rgb24' % (pw,ph),'-frames:v','1','-fps_mode','passthrough',
                '-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','{outputs}/preview-%03d.png' % index]
        if (command.get('tool') != 'ffmpeg' or type(command.get('returnCode')) is not int or command['returnCode'] != 0
                or command.get('executableSha256') != f['decoderBuild'] or command.get('stdout') != 'command-%02d.stdout' % number
                or command.get('stderr') != 'command-%02d.stderr' % number or command.get('arguments') != args):fail('governed display command/source identity differs')
        png = read_artifact(names['preview-%03d.png' % index], 2097152)
        if (len(png) < 45 or png[:16] != b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR'
                or int.from_bytes(png[16:20], 'big') != pw or int.from_bytes(png[20:24], 'big') != ph
                or png[24:29] != b'\x08\x02\x00\x00\x00' or png[-12:] != b'\x00\x00\x00\x00IEND\xaeB\x60\x82'):fail('display PNG identity or declared RGB8 geometry differs')


def validate_visual_continuity(spec, receipt, lineage_specs, lineage_materials, by_id, by_output, by_original, read_artifact):
    """F7.3-only exact retained-parent closure checks, without decoding media
    or recomputing component measurements. Historical readers stay unchanged.
    """
    def fail(message):
        raise ValueError('visual continuity parent integrity: ' + message)
    def record(value, keys, name):
        if type(value) is not dict or set(value) != set(keys):fail(name + ' has missing or unknown fields')
        return value
    def sha(value):
        if type(value) is not str or re.fullmatch('[0-9a-f]{64}', value) is None:fail('missing exact SHA-256')
        return value
    def uuid(value):
        if type(value) is not str or re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', value) is None:fail('missing exact UUID')
        return value
    def integer(value, low, high):
        if type(value) is not int or not low <= value <= high:fail('integer outside the preserved domain')
        return value
    def parsed(raw):
        def pairs(items):
            result = {}
            for key, value in items:
                if key in result:fail('duplicate JSON field')
                result[key] = value
            return result
        return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: fail('non-finite JSON'))
    def material(value, identity, name):
        if type(value) is not str or not 0 < len(value.encode('utf-8')) <= 131072:fail(name + ' exceeds its fixed byte bound')
        if hashlib.sha256(value.encode('utf-8')).hexdigest() != sha(identity):fail(name + ' exact material hash differs')
        return parsed(value)
    def artifact(value, role=None, storage='derived'):
        record(value, ('id', 'sha256', 'byteLength', 'role', 'storage', 'objectKey'), 'artifact')
        uuid(value['id']);sha(value['sha256']);integer(value['byteLength'], 0, 9007199254740991)
        if (value['objectKey'] != value['sha256'] or value['storage'] != storage
                or value['role'] not in ('encoded-original', 'native-decoded', 'display-proxy', 'analysis-report', 'other')
                or (value['role'] == 'encoded-original') != (storage == 'originals')
                or role is not None and value['role'] != role):fail('artifact role/storage differs')
        if by_id.get(value['id'], {}).get('artifact') != value:fail('artifact is not the exact manifested identity')
        return value

    if spec.get('analyzer', {}).get('id') != 'visual-continuity':return
    cpu = {'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    if (spec.get('schema') != 'forensic-experiment/v1' or spec['analyzer'].get('version') != '1'
            or spec.get('resources') != cpu or spec['resources'].get('gpu') is not False):fail('new instrument is not its frozen CPU profile')
    parameters = record(spec.get('parameters'), ('policy', 'parent'), 'resolved parameters')
    if len(json.dumps(parameters, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')) > 196608:fail('resolved parameters exceed their byte bound')
    if record(parameters['policy'], ('version',), 'method policy')['version'] != 'visual-continuity/v1':fail('unknown method policy')
    parent = record(parameters['parent'], ('receiptId', 'receiptSha256', 'receiptMaterialJson', 'specId', 'specSha256',
                    'specMaterialJson', 'evidenceId', 'reportArtifact', 'nativeArtifacts', 'displayArtifacts', 'supportArtifacts'), 'sealed parent')
    for key in ('receiptId', 'specId', 'evidenceId'):uuid(parent[key])
    parent_receipt = material(parent['receiptMaterialJson'], parent['receiptSha256'], 'parent receipt')
    parent_spec = material(parent['specMaterialJson'], parent['specSha256'], 'parent specification')
    record(parent_receipt, ('schema', 'id', 'caseId', 'experimentId', 'attemptId', 'specSha256', 'inputs', 'analyzer',
                           'environmentSha256', 'execution', 'outputs', 'findings', 'limitations', 'completion', 'sealedAt'), 'parent receipt material')
    record(parent_spec, ('schema', 'id', 'caseId', 'inputs', 'analyzer', 'parameters', 'parametersSha256', 'resources', 'createdAt'), 'parent specification material')
    if (parent_receipt['schema'] != 'forensic-receipt/v1' or parent_spec['schema'] != 'forensic-experiment/v1'
            or parent_receipt['id'] != parent['receiptId'] or parent_spec['id'] != parent['specId']
            or parent_receipt['caseId'] != spec['caseId'] or parent_spec['caseId'] != spec['caseId']
            or parent_receipt['experimentId'] != parent_spec['id'] or parent_receipt['specSha256'] != parent['specSha256']
            or parent_receipt['completion'] != 'complete' or parent_spec['analyzer'].get('id') != 'video-inspection'
            or parent_spec['analyzer'].get('version') != '1' or parent_receipt['analyzer'] != parent_spec['analyzer']
            or parent_receipt['environmentSha256'] != parent_spec['analyzer'].get('environmentSha256')
            or parent_spec['resources'] != cpu or parent_spec['resources'].get('gpu') is not False):fail('receipt, case, CPU method or original specification differs')
    uuid(parent_receipt['attemptId'])
    if lineage_specs.get(parent['specId']) != parent_spec or lineage_materials.get(parent['specId']) != parent['specMaterialJson']:
        fail('parent specification is not its exact retained lineage material')
    if type(parent_spec['inputs']) is not list or len(parent_spec['inputs']) != 1:fail('parent must have one acquired source')
    source = record(parent_spec['inputs'][0], ('evidenceId', 'artifact', 'role', 'ordinal'), 'parent original input')
    source_artifact = artifact(source['artifact'], 'encoded-original', 'originals')
    if (source['evidenceId'] != parent['evidenceId'] or source['role'] != 'source' or type(source['ordinal']) is not int
            or source['ordinal'] != 0 or parent_receipt['inputs'] != [source_artifact]):fail('original evidence identity differs')
    acquisition = by_original.get(source_artifact['id'])
    if not acquisition or acquisition.get('id') != parent['evidenceId'] or acquisition.get('caseId') != spec['caseId'] or acquisition.get('original') != source_artifact:
        fail('original acquisition evidence identity differs')
    policy = record(parent_spec['parameters'], ('version', 'streamIndex', 'startOrdinal', 'frameCount'), 'original F7.2 policy')
    if policy['version'] != 'video-inspection/v1':fail('parent policy version differs')
    integer(policy['streamIndex'], 0, 31);first = integer(policy['startOrdinal'], 0, 8190);count = integer(policy['frameCount'], 2, 16)
    if first + count > 8192:fail('parent window exceeds its accepted ordinal bound')
    policy_bytes = json.dumps(policy, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    if hashlib.sha256(policy_bytes).hexdigest() != parent_spec['parametersSha256']:fail('original parent policy hash differs')
    report_artifact = artifact(parent['reportArtifact'], 'analysis-report')
    integer(report_artifact['byteLength'], 1, 1048576)
    for key in ('nativeArtifacts', 'displayArtifacts'):
        if type(parent[key]) is not list or len(parent[key]) != count:fail('ordered native/display coverage differs')
    if type(parent['supportArtifacts']) is not list or len(parent['supportArtifacts']) > 64:fail('support closure exceeds its bound')
    natives = [artifact(a, 'native-decoded') for a in parent['nativeArtifacts']]
    displays = [artifact(a, 'display-proxy') for a in parent['displayArtifacts']]
    supports = [artifact(a) for a in parent['supportArtifacts']]
    if any(a['byteLength'] < 1 for a in natives) or sum(a['byteLength'] for a in natives) > 134217728:fail('native aggregate exceeds 128 MiB')
    explicit = [report_artifact, *natives, *displays]
    closure = [*explicit, *supports]
    outputs = parent_receipt['outputs']
    if (type(outputs) is not list or not 1 <= len(outputs) <= 64 or len(outputs) != len(closure)
            or len({a['id'] for a in closure}) != len(closure) or len({a['id'] for a in outputs}) != len(outputs)
            or {a['id']:a for a in outputs} != {a['id']:a for a in closure}):fail('parent output closure was omitted, substituted or reused')
    if sum(a['byteLength'] for a in closure) > 268435456:fail('parent output closure exceeds the fixed 256 MiB scratch bound')
    explicit_ids = {a['id'] for a in explicit}
    if supports != [a for a in outputs if a['id'] not in explicit_ids]:fail('support output order differs')
    expected_inputs = []
    for group, role in (([report_artifact], 'inspection-report'), (natives, 'inspection-native-frame'),
                        (displays, 'inspection-display-frame'), (supports, 'inspection-support')):
        for item in group:expected_inputs.append({'artifact':item,'evidenceId':parent['evidenceId'],'role':role,'ordinal':len(expected_inputs)})
    if spec['inputs'] != expected_inputs or receipt['inputs'] != closure:fail('new ordered derived grants differ from the exact parent partition')

    inspection = parsed(read_artifact(report_artifact, 1048576))
    if (type(inspection) is not dict or inspection.get('schema') != 'forensic-video-inspection/v1' or inspection.get('method') != 'video-inspection/v1'
            or inspection.get('policy') != policy or inspection.get('input') != {'evidenceId':parent['evidenceId'],'sha256':source_artifact['sha256'],'byteLength':source_artifact['byteLength']}):
        fail('retained F7.2 report substituted the source or original selection')
    coverage = inspection.get('coverage', {})
    if (coverage.get('selectionComplete') is not True or coverage.get('contiguous') is not True
            or coverage.get('observedFrameCount') != count or coverage.get('firstOrdinal') != first or coverage.get('lastOrdinal') != first + count - 1
            or coverage.get('outsideInterval') != 'uninspected' or coverage.get('sourceEndOfStream') != 'UNKNOWN'):fail('retained F7.2 report does not describe the complete bounded interval')
    frames, previews = inspection.get('frames'), inspection.get('previews')
    if type(frames) is not list or len(frames) != count or type(previews) is not list or len(previews) != count:fail('retained frame/preview support differs')
    def adopted(item, name, native_parent=None):
        d = by_output.get(item['id'])
        expected_parents = [source_artifact] if native_parent is None else [native_parent]
        if (not d or d['output'] != item or d.get('outputName') != name or d.get('attemptId') != parent_receipt['attemptId']
                or d.get('experimentId') != parent_spec['id'] or d.get('caseId') != spec['caseId'] or d.get('evidenceId') != parent['evidenceId']
                or d.get('analyzer') != parent_spec['analyzer'] or d.get('parametersSha256') != parent_spec['parametersSha256']
                or d.get('parents') != expected_parents):fail('parent adopted output/frame identity differs')
    adopted(report_artifact, 'report.json')
    for i, (frame, preview, native, display) in enumerate(zip(frames, previews, natives, displays)):
        if (frame.get('outputOrdinal') != first + i or frame.get('selectedIndex') != i or frame.get('basename') != 'frame-%03d.raw' % i
                or frame.get('outputSha256') != native['sha256'] or frame.get('rawByteLength') != native['byteLength']
                or preview.get('outputOrdinal') != first + i or preview.get('selectedIndex') != i or preview.get('nativeSha256') != native['sha256']
                or preview.get('basename') != 'preview-%03d.png' % i or preview.get('sha256') != display['sha256'] or preview.get('byteLength') != display['byteLength']
                or preview.get('displayOnly') is not True or preview.get('conversion') != 'ffmpeg-native-to-rgb24-png/v1'):fail('native/display bindings differ from the retained parent report')
        adopted(native, frame['basename']);adopted(display, preview['basename'], native)
    for item in supports:
        d = by_output.get(item['id'])
        if not d:fail('parent support output lacks adoption')
        adopted(item, d.get('outputName'))

    # Failed/cancelled outcomes retain their own historical records; they are
    # not complete measurement reports and must never be reinterpreted as one.
    if receipt.get('completion') != 'complete':return
    new_outputs = receipt.get('outputs')
    if type(new_outputs) is not list or len(new_outputs) != 4:fail('new output closure is not config, command logs and report')
    names = {}
    for item in new_outputs:
        artifact(item, 'analysis-report')
        d = by_output.get(item['id'])
        if not d or d.get('outputName') in names:fail('new output identity is ambiguous')
        names[d['outputName']] = item
    if set(names) != {'continuity-input.json','command-01.stdout','command-01.stderr','report.json'}:fail('new output names differ from the owned child recipe')
    config = parsed(read_artifact(names['continuity-input.json'], 196736))
    if config != {'schema':'forensic-visual-continuity-input/v1','parameters':parameters}:fail('retained new child input differs from frozen parameters')
    report = parsed(read_artifact(names['report.json'], 1048576))
    record(report, ('schema','method','methodSourceSha256','applicability','reason','parent','inspection','pairCoverage','pairs','inferences','limits','limitations'), 'new report')
    expected_parent = {'caseId':spec['caseId'],'receiptId':parent['receiptId'],'receiptSha256':parent['receiptSha256'],
                       'specId':parent['specId'],'specSha256':parent['specSha256'],'evidenceId':parent['evidenceId'],
                       'sourceArtifact':source_artifact,'reportArtifact':report_artifact}
    if (report['schema'] != 'forensic-visual-continuity/v1' or report['method'] != 'visual-continuity/v1'
            or report['parent'] != expected_parent or report['inspection'] != inspection):fail('new report differs from the exact sealed parent/source/retained observations')
    applicable = inspection.get('nativeLayout', {}).get('bitDepth') == 8
    expected_pair_count = count - 1 if applicable else 0
    if (report['pairCoverage'] != {'selectedFrameCount':count,'adjacentPairCount':count - 1,'measuredPairCount':expected_pair_count,
                                  'outsideInterval':'uninspected','bridging':'none'}
            or type(report['pairs']) is not list or len(report['pairs']) != expected_pair_count
            or report['applicability'] != ('APPLICABLE' if applicable else 'NOT_APPLICABLE')
            or applicable and report['reason'] is not None
            or not applicable and (type(report['reason']) is not str or not report['reason'])):fail('new pair coverage/applicability differs from the retained interval')
    for i, pair in enumerate(report['pairs']):
        record(pair, ('fromOrdinal','toOrdinal','fromNativeSha256','toNativeSha256','sameNativeBytes','components'), 'new adjacent pair')
        if (pair['fromOrdinal'] != frames[i]['outputOrdinal'] or pair['toOrdinal'] != frames[i + 1]['outputOrdinal']
                or pair['fromNativeSha256'] != natives[i]['sha256'] or pair['toNativeSha256'] != natives[i + 1]['sha256']):fail('new pair native identities/order differ from the sealed retained frames')
    if parsed(read_artifact(names['command-01.stdout'], 1048576)) != report:fail('new report differs from native stdout')
    if report['inferences'] != {key:'UNKNOWN' for key in ('editing','deletedFrames','insertedFrames','aiGeneration','cameraMotionReconstruction','authenticity','tampering','captureTime','decodeOrder')}:
        fail('new report changes the bounded UNKNOWN inferences')
    execution = receipt.get('execution', {}).get('service', {})
    commands = execution.get('commands')
    parent_commands = parent_receipt.get('execution', {}).get('service', {}).get('commands')
    if (execution.get('isolation') != 'landlock-seccomp-cgroup/v1' or execution.get('network') != 'denied'
            or execution.get('error') is not None or execution.get('resources') != cpu
            or type(commands) is not list or len(commands) != 1 or type(parent_commands) is not list or len(parent_commands) != 5):fail('new native execution is not its one-command CPU recipe')
    command = commands[0]
    sha(parent_commands[4].get('executableSha256'))
    last = {a['sha256']:'{source:%d}' % (i + 1) for i, a in enumerate(natives)}
    arguments = ['-I','-B','-S','{tool-script}','{source:0}','{source}',
                 *['{source}' if a['sha256'] == report_artifact['sha256'] else last[a['sha256']] for a in natives]]
    if (command.get('tool') != 'visual_continuity' or command.get('returnCode') != 0
            or command.get('scriptSha256') != sha(report['methodSourceSha256']) or command.get('executableSha256') != parent_commands[4].get('executableSha256')
            or command.get('stdout') != 'command-01.stdout' or command.get('stderr') != 'command-01.stderr'
            or command.get('versionOutput') != 'visual-continuity/v1; owned stdlib-only adjacent native-component measurements'
            or command.get('arguments') != arguments):fail('new native method/source-to-output command identity differs')


def case_json(raw, maximum=2097152):
    """Versioned report data accepts finite native finding numbers. Exact native
    JSON literals/seals are retained, rather than reserialized through Python.
    """
    import math
    if not isinstance(raw,bytes)or not 0<len(raw)<=maximum:raise ValueError('case report JSON byte bound exceeded')
    def pairs(items):
        value={}
        for key,item in items:
            if key in value:raise ValueError('case report duplicate decoded JSON key')
            value[key]=item
        return value
    def integer(token):
        if token=='-0'or len(token)>310:raise ValueError('case report nonfinite/negative-zero integer')
        value=int(token)
        try:finite=math.isfinite(float(value))
        except OverflowError:finite=False
        if not finite:raise ValueError('case report nonfinite integer')
        return value
    def floating(token):
        value=float(token)
        if not math.isfinite(value)or value==0 and token.startswith('-'):raise ValueError('case report nonfinite/negative-zero number')
        return value
    def constant(_):raise ValueError('case report nonfinite JSON token')
    try:value=json.loads(raw.decode('utf-8','strict'),object_pairs_hook=pairs,parse_int=integer,parse_float=floating,parse_constant=constant)
    except (UnicodeError,RecursionError)as error:raise ValueError('case report malformed UTF8/JSON depth')from error
    def walk(value,depth):
        if depth>64:raise ValueError('case report JSON depth exceeded')
        if isinstance(value,str):value.encode('utf-8','strict')
        elif isinstance(value,dict):
            for key,item in value.items():walk(key,depth+1);walk(item,depth+1)
        elif isinstance(value,list):
            for item in value:walk(item,depth+1)
    walk(value,0);return value


def case_json_equal(left, right, depth=0):
    """Type-faithful JSON joins for the new outer report only. JS numbers share
    one category; booleans never become 0/1 through Python's equality rules.
    """
    if depth>64:raise ValueError('case report integrity: JSON join depth exceeded')
    if type(left)in(int,float)and type(right)in(int,float):return left==right
    if type(left)is not type(right):return False
    if type(left)is dict:return left.keys()==right.keys()and all(case_json_equal(left[key],right[key],depth+1)for key in left)
    if type(left)is list:return len(left)==len(right)and all(case_json_equal(a,b,depth+1)for a,b in zip(left,right))
    return left==right


def case_json_children(raw):
    """Retain literal child JSON spans; do not manufacture JS number/key wire.
    Input has already passed bounded strict JSON parsing and its sealed hash.
    """
    decoder=json.JSONDecoder();position=0
    def whitespace(at):
        while at<len(raw)and raw[at]in' \t\r\n':at+=1
        return at
    position=whitespace(position);kind=raw[position];position+=1;result={}if kind=='{'else[]
    if kind not in'{[':raise ValueError('case report retained literal must be object/array')
    while True:
        position=whitespace(position)
        if raw[position]in'}]':return result
        if kind=='{':
            key,position=decoder.raw_decode(raw,position);position=whitespace(position)
            if raw[position]!=':':raise ValueError('case report retained literal field separator')
            position=whitespace(position+1)
        start=position;_,position=decoder.raw_decode(raw,position);literal=raw[start:position]
        if kind=='{':result[key]=literal
        else:result.append(literal)
        position=whitespace(position)
        if raw[position]in'}]':return result
        if raw[position]!=',':raise ValueError('case report retained literal element separator')
        position+=1


def render_case_report(report, wire):
    """Mirror the fixed text-only renderer using retained literal native JSON.
    No Python float formatting or Unicode-key sorting changes native values.
    """
    def e(value):return value.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace('"','&quot;').replace("'",'&#39;')
    def p(value):return '<p>'+e(value)+'</p>'
    def pre(value):return '<pre>'+e(value)+'</pre>'
    def lis(values):return ''.join('<li>'+e(value)+'</li>'for value in values)
    def finding(row,ident):
        item=next(value for value in row['receipt']['findings']if value['id']==ident);material=next(value for value in row['findingMaterials']if value['findingId']==ident)
        limitations='<ul>'+lis(item['limitations'])+'</ul>'if item['limitations']else p('No per-finding limitation was supplied; receipt and case-report limitations still apply.')
        return '<article class="finding"><h4>'+e(item['kind'])+' · '+e(item['name'])+'</h4>'+p('Finding ID: '+item['id'])+p('Method: '+item['method'])+'<h5>Recorded value</h5>'+pre(material['valueJson'])+p('Unit: '+(item['unit']if item['unit']is not None else'not supplied'))+'<h5>Recorded scope / actual measurement coverage</h5>'+pre(material['scopeJson'])+'<h5>Recorded limitations</h5>'+limitations+'<h5>Supporting evidence identifiers</h5>'+(''.join(p(value)for value in item['supportingEvidence'])or p('None recorded.'))+'<h5>Contradicting evidence identifiers</h5>'+(''.join(p(value)for value in item['contradictingEvidence'])or p('None recorded.'))+'</article>'
    receipts=''
    for index,row in enumerate(report['receipts']):
        receipt=row['receipt'];chosen=report['selection']['receipts'][index];names=[next(source['evidence']['originalFilename']for source in report['sources']if source['evidence']['id']==ident)for ident in row['sourceEvidenceIds']];context=[ident for ident in row['contextFindingIds']if ident not in row['selectedFindingIds']]
        receipts+='<section class="receipt"><h2>'+str(index+1)+'. '+e(receipt['analyzer']['id'])+' · '+e(receipt['completion'])+'</h2>'+p('Sources: '+'; '.join(names))+p('Receipt: '+receipt['id'])+p('Receipt SHA-256: '+receipt['receiptSha256'])+p('Analyzer version: '+receipt['analyzer']['version'])+p('Implementation SHA-256: '+receipt['analyzer']['implementationSha256'])+p('Environment SHA-256: '+receipt['analyzer']['environmentSha256'])+p('Specification: '+row['specification']['id']+' · '+row['specification']['specSha256'])+'<h3>Selected recorded findings</h3>'+(''.join(finding(row,ident)for ident in chosen['findingIds'])if chosen['findingIds']else p('No finding selected. A failed or partial receipt does not supply fabricated values.'))+'<h3>Mandatory recorded UNKNOWN / inference / hypothesis context</h3>'+(''.join(finding(row,ident)for ident in context)if context else p('No additional unselected UNKNOWN, inference or hypothesis findings were recorded. Selected context remains in the findings above.'))+'<h3>Receipt limitations</h3><ul>'+lis(receipt['limitations'])+'</ul><h3>Coverage and requested parameters</h3>'+p('Only recorded finding scopes above describe the selected measurements. Requested parameters below are intent, not evidence that the whole source was verified. Independently verified whole-source coverage: UNKNOWN.')+'<details><summary>Exact original requested specification</summary>'+pre(row['specMaterialJson'])+'</details><details'+(''if receipt['completion']=='complete'else' open')+'><summary>Exact sealed receipt, execution and failure state</summary>'+pre(row['receiptMaterialJson'])+'</details></section>'
    notes=''.join('<article><h3>Analyst note · '+e(row['status'])+'</h3>'+p('Event: '+row['event']['id']+' · SHA-256: '+row['eventSha256'])+p('Recorded at: '+row['event']['at'])+pre(row['event']['details']['note'])+p('Supersedes: '+(row['event']['details']['supersedes']or'none'))+p('Superseded by: '+('; '.join(row['supersededBy'])or'none within the exported context'))+'</article>'for row in report['notes'])
    declarations=''
    for row in report['knownTransformations']:
        decl=row['declaration'];op=decl['operation'];manifest=decl['manifest']
        declarations+='<article><h3>Supplied transformation declaration · '+e(decl['support'])+' · '+e(row['status'])+'</h3>'+p('Event: '+row['event']['id']+' · SHA-256: '+row['eventSha256'])+p('Source evidence: '+decl['source']['evidenceId']+' · '+decl['source']['artifact']['sha256'])+p('Target evidence: '+decl['target']['evidenceId']+' · '+decl['target']['artifact']['sha256'])+p('Recorded byte identity: '+decl['byteIdentity'])+p('Declared operation: '+(op['name']if op else'UNKNOWN'))+p('Declared tool: '+(op['tool']if op and op['tool']is not None else'UNKNOWN')+'; version: '+(op['toolVersion']if op and op['toolVersion']is not None else'UNKNOWN'))+p(op['description']if op else'No operation was supplied.')+p('Manifest: '+(manifest['endpoint']['evidenceId']if manifest else'not supplied'))+(p(manifest['material']['documentation'])if manifest else'')+pre(decl['note'])+p('Shared origin: UNKNOWN. Transformation executed: UNKNOWN. Authenticity: UNKNOWN. A supplied manifest is matching documentation, not independently authenticated authorship or execution.')+'</article>'
    related=''.join('<article><h3>Correction context · '+e(row['category'])+'</h3>'+p('Event: '+row['event']['id']+' · SHA-256: '+row['eventSha256'])+p('Recorded at: '+row['event']['at'])+pre(row['event']['details']['note'])+p('Supersedes: '+(row['event']['details']['supersedes']or'none'))+'</article>'for row in report['relatedAudit'])
    sources=''.join('<tr><td>'+e(row['evidence']['originalFilename'])+'</td><td>'+e(row['evidence']['id'])+'</td><td>'+e(row['evidence']['original']['sha256'])+'</td><td>'+str(row['evidence']['original']['byteLength'])+'</td><td>'+e(', '.join(row['roles']))+'</td></tr>'for row in report['sources'])
    html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+e(report['selection']['title'])+'</title><style>body{font-family:system-ui,sans-serif;color:#172332;background:#fff;margin:32px auto;padding:0 28px;max-width:1100px;line-height:1.5}h1,h2,h3,h4,h5{line-height:1.25}h2{border-bottom:2px solid #47586b;padding-bottom:8px}h5{margin:14px 0 4px}p{overflow-wrap:anywhere}pre{font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;padding:12px;background:#f0f3f6;border:1px solid #cbd4df}article{border:1px solid #cbd4df;padding:14px;margin:14px 0}.receipt{margin-top:36px}table{width:100%;border-collapse:collapse;font-size:11px;table-layout:fixed}td,th{border:1px solid #cbd4df;padding:8px;overflow-wrap:anywhere;text-align:left}summary{cursor:pointer;font-weight:600}@media print{body{margin:0;max-width:none;padding:0;font-size:10pt}article,pre{break-inside:avoid}details>summary{display:none}details>*{display:block}h2{break-after:avoid}a{color:inherit}}</style></head><body><header><h1>'+e(report['selection']['title'])+'</h1>'+p('Case: '+report['case']['title']+' · '+report['case']['id'])+p('Report: '+report['id']+' · recorded creation time: '+report['createdAt'])+p('Selection SHA-256: '+report['selectionSha256'])+p('Scope: '+report['scope'])+p('Original media inclusion: '+('included explicitly'if report['selection']['includeOriginals']else'omitted explicitly; unavailable for offline original-byte verification'))+'</header><section><h2>Limits and interpretation</h2><ul>'+lis(report['limitations'])+'</ul></section><section><h2>Exact acquired source identities</h2><table><thead><tr><th>Filename</th><th>Evidence ID</th><th>SHA-256</th><th>Bytes</th><th>Role</th></tr></thead><tbody>'+sources+'</tbody></table></section>'+receipts+'<section><h2>Selected analyst notes — separate from measurements</h2>'+(notes or p('No ordinary analyst note selected.'))+'</section><section><h2>Selected supplied lineage — separate from measurements</h2>'+(declarations or p('No supplied transformation declaration selected.'))+'</section><section><h2>Retained supersession / correction context</h2>'+p('Status is limited to this explicit exported context. Unselected case history completeness is not established.')+(related or p('No additional correction context required.'))+'</section><details><summary>Exact canonical report JSON and full provenance</summary>'+pre(wire.decode('utf-8'))+'</details></body></html>'
    return html.encode('utf-8')


def validate_case_export(archive,members,data,manifest_bytes,manifest,budget):
    """One selected report and unchanged sealed receipt archives, never a new
    measurement or generic derived grant. Package status has exported scope.
    """
    from datetime import datetime
    def need(value,message):
        if not value:raise ValueError('case report integrity: '+message)
    def closed(value,keys,label):need(type(value)is dict and set(value)==set(keys),label+' fields differ');return value
    def uid(value):need(type(value)is str and re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',value),'noncanonical UUID');return value
    def sha(value):need(type(value)is str and re.fullmatch('[0-9a-f]{64}',value),'invalid SHA');return value
    def count(value,maximum):need(type(value)is int and 0<=value<=maximum,'integer/count bound');return value
    def text(value,maximum):
        need(type(value)is str and value.strip()and len(value.encode('utf-16-le','strict'))//2<=maximum and'\0'not in value,'text bound');return value
    def rows(value,maximum):need(type(value)is list and len(value)<=maximum,'array count bound');return value
    def unique(values):need(len(values)==len(set(values)),'duplicate selected/context identity')
    def canonical(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))
    def digest(value):return hashlib.sha256(canonical(value).encode()).hexdigest()
    def date(value):
        need(type(value)is str and re.fullmatch(r'\d{4}-\d{2}-\d{2}T.*Z',value),'recorded time format');return datetime.fromisoformat(value.replace('Z','+00:00'))
    need(archive.size<=MAX_CASE_ARCHIVE_BYTES and budget[0]<=MAX_MEMBERS,'512MiB/aggregate member bound')
    need(data('manifest.sha256')==hashlib.sha256(manifest_bytes).hexdigest().encode()+b'\n','exact manifest digest wire')
    manifest=closed(case_json(manifest_bytes),('schema','id','caseId','anchorReceiptId','createdAt','reportSha256','selectionSha256','includeOriginals','nestedExports','files','integrityScope'),'outer manifest')
    need(manifest['schema']=='forensic-case-export/v1'and manifest['integrityScope']=='SELECTED_RECORDS_ONLY; INTEGRITY_RELATIVE_TO_PACKAGE; NO_AUTHENTICITY_OR_WHOLE_CASE_CLAIM','outer schema/scope')
    uid(manifest['id']);uid(manifest['caseId']);uid(manifest['anchorReceiptId']);sha(manifest['reportSha256']);sha(manifest['selectionSha256']);date(manifest['createdAt']);need(type(manifest['includeOriginals'])is bool,'explicit originals choice')
    expected={'manifest.json','manifest.sha256'}
    for entry in rows(manifest['files'],12):
        closed(entry,('path','sha256','byteLength'),'manifest file');name=entry['path'];sha(entry['sha256']);count(entry['byteLength'],MAX_CASE_ARCHIVE_BYTES)
        need(type(name)is str and name not in expected and name in members and members[name].size==entry['byteLength'],'duplicate/missing manifest member');expected.add(name)
        hash_value=hashlib.sha256();read_count=0
        with archive.extractfile(members[name])as stream:
            while chunk:=stream.read(1048576):hash_value.update(chunk);read_count+=len(chunk)
        need(read_count==entry['byteLength']and hash_value.hexdigest()==entry['sha256'],'member byte hash differs')
    need(expected==set(members),'unmanifested outer member')
    report_raw=data('report.json');need(len(report_raw)<=2097152 and hashlib.sha256(report_raw).hexdigest()==manifest['reportSha256'],'report byte seal')
    report=closed(case_json(report_raw),('schema','id','createdAt','case','scope','statusScope','selection','selectionSha256','receipts','sources','notes','knownTransformations','relatedAudit','limitations'),'report')
    need(report['schema']=='forensic-case-report/v1'and report['scope']=='EXPLICIT_SELECTED_RECORDS_ONLY'and report['statusScope']=='EXPORTED_CONTEXT_ONLY','report/coverage/status scope')
    need(report['id']==manifest['id']and report['createdAt']==manifest['createdAt']and report['case']['id']==manifest['caseId']and case_json_equal(report['limitations'],CASE_REPORT_LIMITATIONS),'report identity/mandatory limitations')
    case_record=closed(report['case'],('schema','id','title','description','status','createdAt'),'case record');need(case_record['schema']=='forensic-case/v1'and case_record['status']in('open','closed','archived'),'case schema/state');text(case_record['title'],200);need(type(case_record['description'])is str and len(case_record['description'].encode('utf-16-le'))//2<=16000,'case description bound');date(case_record['createdAt'])
    selection=closed(report['selection'],('schema','caseId','title','receipts','notes','knownTransformations','includeOriginals'),'selection')
    need(selection['schema']=='forensic-case-report-selection/v1'and selection['caseId']==manifest['caseId']and selection['includeOriginals']is manifest['includeOriginals'],'selection case/inclusion')
    text(selection['title'],200);need(len(canonical(selection).encode())<=32768 and digest(selection)==report['selectionSha256']==manifest['selectionSha256'],'selection hash/byte bound')
    selected=rows(selection['receipts'],8);need(selected,'at least one receipt');unique([uid(row['receiptId'])for row in selected]);findings=0
    for row in selected:
        closed(row,('receiptId','receiptSha256','findingIds'),'receipt selection');sha(row['receiptSha256']);ids=rows(row['findingIds'],64);unique(ids)
        for ident in ids:text(ident,200)
        findings+=len(ids)
    need(findings<=64,'selected findings bound')
    for key,maximum in [('notes',16),('knownTransformations',8)]:
        for row in rows(selection[key],maximum):closed(row,('eventId','eventSha256'),'event selection');uid(row['eventId']);sha(row['eventSha256'])
    unique([row['eventId']for row in selection['notes']+selection['knownTransformations']])
    snapshots=rows(report['receipts'],8);nested=rows(manifest['nestedExports'],8);need(len(snapshots)==len(nested)==len(selected),'ordered receipt count')
    captures=[];results=[];known_assigned=[];all_acquisitions={};all_originals={};expected_sources={};source_originals={}
    for index,(snapshot,item,chosen)in enumerate(zip(snapshots,nested,selected)):
        closed(snapshot,('receipt','specification','receiptMaterialJson','specMaterialJson','findingMaterials','sourceEvidenceIds','selectedFindingIds','contextFindingIds','coverage'),'receipt snapshot')
        closed(item,('path','exportId','receiptId','receiptSha256','sha256','byteLength','includeOriginals','knownTransformationIds'),'nested export');uid(item['exportId']);sha(item['sha256']);count(item['byteLength'],MAX_CASE_ARCHIVE_BYTES)
        need(item['receiptId']==chosen['receiptId']and item['receiptSha256']==chosen['receiptSha256']and item['path']=='receipts/'+item['receiptId']+'.tar'and item['includeOriginals']is manifest['includeOriginals'],'nested receipt identity/inclusion')
        unique(rows(item['knownTransformationIds'],8));known_assigned+=item['knownTransformationIds']
        member=members.get(item['path']);need(member and member.size==item['byteLength'],'nested archive member length')
        capture={};result=verify(None,item['sha256'],_region=(archive.source,member.offset,member.size),_depth=1,_budget=budget,_capture=capture);captures.append(capture);results.append(result)
        need(capture['manifest']['id']==item['exportId']and capture['manifest']['includeOriginals']is manifest['includeOriginals']and case_json_equal(capture['receipt'],snapshot['receipt'])and case_json_equal(capture['specification'],snapshot['specification']),'retained receipt/spec snapshot substituted')
        need(capture['manifest']['caseId']==manifest['caseId']and result['receiptSha256']==item['receiptSha256'],'cross-case nested archive')
        # Literal source material bytes preserve JS canonical numbers/key order.
        # Python never manufactures a replacement native receipt/spec encoding.
        for key,member_name,sealed,seal_key in [('receiptMaterialJson','receipt.json',snapshot['receipt'],'receiptSha256'),('specMaterialJson','experiment.json',snapshot['specification'],'specSha256')]:
            literal=snapshot[key];need(type(literal)is str and len(literal.encode())<=2097152,'retained native material bound')
            need(hashlib.sha256(literal.encode()).hexdigest()==sealed[seal_key],'retained native literal hash')
            need(case_json_equal(case_json(literal.encode()),{k:v for k,v in sealed.items()if k!=seal_key}),'native literal decoded snapshot differs')
        receipt,spec=snapshot['receipt'],snapshot['specification'];need(receipt['id']==chosen['receiptId']and receipt['receiptSha256']==chosen['receiptSha256'],'receipt selection pin')
        materials=rows(snapshot['findingMaterials'],len(receipt['findings']));need(len(materials)==len(receipt['findings']),'complete retained finding literals')
        literal_findings=case_json_children(case_json_children(snapshot['receiptMaterialJson'])['findings']);need(len(literal_findings)==len(materials),'native literal finding count')
        for literal,finding,native_literal in zip(materials,receipt['findings'],literal_findings):
            closed(literal,('findingId','materialJson','valueJson','scopeJson'),'finding literal');need(literal['findingId']==finding['id'],'finding literal order')
            for key,value in [('materialJson',finding),('valueJson',finding['value']),('scopeJson',finding['scope'])]:need(type(literal[key])is str and case_json_equal(case_json(literal[key].encode()),value),'finding literal differs from sealed receipt')
            fields=case_json_children(native_literal);need(literal['materialJson']==native_literal and literal['valueJson']==fields['value']and literal['scopeJson']==fields['scope'],'native literal spelling differs from sealed receipt bytes')
        ids=[row['id']for row in receipt['findings']];unique(ids);need(snapshot['selectedFindingIds']==chosen['findingIds']and all(ident in ids for ident in chosen['findingIds']),'selected finding is outside receipt')
        need(snapshot['contextFindingIds']==[row['id']for row in receipt['findings']if row['kind']in('unknown','inference','hypothesis')],'unselected UNKNOWN/inference context omitted')
        source_ids=list(dict.fromkeys(row['evidenceId']for row in spec['inputs']));need(snapshot['sourceEvidenceIds']==source_ids,'native source order')
        coverage=closed(snapshot['coverage'],('status','requestedParameters','selectedFindingScopes','independentlyVerifiedWholeSourceCoverage'),'coverage')
        need(case_json_equal(coverage,dict(status='RECORDED_FINDING_SCOPES_ONLY',requestedParameters=spec['parameters'],selectedFindingScopes=[dict(findingId=ident,scope=next(row['scope']for row in receipt['findings']if row['id']==ident))for ident in chosen['findingIds']],independentlyVerifiedWholeSourceCoverage='UNKNOWN')),'recorded/requested/whole-source coverage differs')
        for evidence_id in source_ids:
            roles=expected_sources.setdefault(evidence_id,[])
            if'RECEIPT_SOURCE'not in roles:roles.append('RECEIPT_SOURCE')
        for acquired in capture['acquisitions']:
            old=all_acquisitions.get(acquired['id']);need(old is None or case_json_equal(old,acquired),'same acquisition substituted across receipts');all_acquisitions[acquired['id']]=acquired;all_originals[acquired['original']['id']]=acquired['original']
        known_doc=capture['knownTransformations'];need((known_doc is not None)==bool(item['knownTransformationIds']),'nested declared selections differ')
        if known_doc is not None:need([row['event']['id']for row in known_doc['declarations']]==item['knownTransformationIds'],'nested declaration ordering differs')
    need(manifest['anchorReceiptId']==selected[0]['receiptId'],'storage anchor is not first selected receipt')
    unique(known_assigned);need(set(known_assigned)=={row['eventId']for row in selection['knownTransformations']},'selected declaration has missing/duplicate receipt anchor')
    notes=rows(report['notes'],16);known=rows(report['knownTransformations'],8);related=rows(report['relatedAudit'],64)
    need(len(notes)==len(selection['notes'])and len(known)==len(selection['knownTransformations'])and len(notes)+len(known)+len(related)<=64,'documentation/context bound')
    events={};typed={}
    def event(row,expected_hash):
        closed(row,('id','caseId','kind','actor','at','subjectId','details'),'audit');uid(row['id']);uid(row['subjectId']);date(row['at']);sha(expected_hash)
        need(row['caseId']==manifest['caseId']and row['actor']=='local-analyst'and row['kind']in('human-note','supersession')and row['id']not in events and digest(row)==expected_hash,'audit case/hash/identity')
        details=closed(row['details'],('note','supersedes'),'audit details');text(details['note'],8000)
        if details['supersedes']is not None:uid(details['supersedes'])
        need(row['kind']==('human-note'if details['supersedes']is None else'supersession')and row['subjectId']==(details['supersedes']or row['caseId']),'audit subject/supersession')
        events[row['id']]=row
        try:decl=case_json(details['note'].encode(),32000)
        except (ValueError,UnicodeError):decl=None
        typed[row['id']]=decl if type(decl)is dict and decl.get('schema')=='forensic-known-transformation/v1'else None
        if typed[row['id']]is not None:
            closed(decl,('schema','caseId','source','target','operation','manifest','support','byteIdentity','inferences','note','supersedes'),'typed correction declaration')
            need(decl['caseId']==manifest['caseId']and decl['supersedes']==details['supersedes']and canonical(decl)==details['note'],'typed correction case/canonical material')
            def endpoint(value):
                closed(value,('evidenceId','artifact'),'typed endpoint');uid(value['evidenceId']);a=closed(value['artifact'],('id','sha256','byteLength','role','storage','objectKey'),'typed original');uid(a['id']);sha(a['sha256']);count(a['byteLength'],9007199254740991);need(a['storage']=='originals'and a['role']=='encoded-original'and a['objectKey']==a['sha256'],'typed endpoint original role');return a
            a,b=endpoint(decl['source']),endpoint(decl['target']);need(decl['source']['evidenceId']!=decl['target']['evidenceId'],'typed same evidence pair')
            def operation(value):
                closed(value,('name','tool','toolVersion','description'),'typed operation');text(value['name'],120)
                for key,maximum in [('tool',200),('toolVersion',100)]:
                    if value[key]is not None:text(value[key],maximum)
                need(type(value['description'])is str and len(value['description'].encode('utf-16-le'))//2<=1000,'typed operation description')
            if decl['operation']is not None:operation(decl['operation'])
            if decl['manifest']is not None:
                m=closed(decl['manifest'],('endpoint','material'),'typed manifest');endpoint(m['endpoint']);need(m['endpoint']['artifact']['byteLength']<=16384,'typed manifest byte bound');material=closed(m['material'],('schema','source','target','operation','documentation'),'typed manifest material')
                need(material['schema']=='forensic-known-transformation-manifest/v1'and case_json_equal(material['operation'],decl['operation'])and decl['operation']is not None,'typed manifest operation');operation(material['operation'])
                for key,artifact in [('source',a),('target',b)]:need(case_json_equal(material[key],{field:artifact[field]for field in('sha256','byteLength')}),'typed manifest endpoint pins')
                need(type(material['documentation'])is str and len(material['documentation'].encode('utf-16-le'))//2<=1500,'typed documentation bound')
            support='DOCUMENTED_DECLARATION'if decl['manifest']is not None else'ANALYST_DECLARATION'if decl['operation']is not None else'UNKNOWN'
            need(decl['support']==support and decl['byteIdentity']==('SAME_SHA256_AND_LENGTH'if(a['sha256'],a['byteLength'])==(b['sha256'],b['byteLength'])else'DIFFERENT_SHA256_OR_LENGTH')and decl['inferences']==dict(sharedOrigin='UNKNOWN',transformationExecuted='UNKNOWN',authenticity='UNKNOWN'),'typed unsupported support/inference')
            need(type(decl['note'])is str and len(decl['note'].encode('utf-16-le'))//2<=1500,'typed note bound')
        return row
    for row,chosen in zip(notes,selection['notes']):
        closed(row,('event','eventSha256','status','supersededBy'),'selected note');e=event(row['event'],row['eventSha256']);need(e['id']==chosen['eventId']and row['eventSha256']==chosen['eventSha256']and typed[e['id']]is None,'ordinary note/typed declaration conflation')
    for row,chosen in zip(known,selection['knownTransformations']):
        closed(row,('event','declaration','eventSha256','status','supersededBy','verification'),'selected declaration');e=event(row['event'],row['eventSha256']);need(e['id']==chosen['eventId']and row['eventSha256']==chosen['eventSha256']and row['verification']=='SELECTED_ARTIFACTS_REVERIFIED'and case_json_equal(typed[e['id']],row['declaration']),'selected typed documentation differs')
        matching=[view for capture in captures if capture['knownTransformations']for view in capture['knownTransformations']['declarations']if view['event']['id']==e['id']];need(len(matching)==1,'selected declaration lacks sealed receipt reference')
        original={key:value for key,value in matching[0].items()if key not in('recordedByteIdentity','currentByteIdentity','referenceRole')};need(case_json_equal(original,row),'selected declaration differs from verified nested context')
        for endpoint in [row['declaration']['source'],row['declaration']['target']]+([row['declaration']['manifest']['endpoint']]if row['declaration']['manifest']is not None else[]):
            evidence_id=endpoint['evidenceId'];roles=expected_sources.setdefault(evidence_id,[])
            if'DECLARED_REFERENCE'not in roles:roles.append('DECLARED_REFERENCE')
            need(case_json_equal(all_acquisitions.get(evidence_id,{}).get('original'),endpoint['artifact']),'declared original acquisition differs')
    for row in related:
        closed(row,('event','eventSha256','category'),'related audit');e=event(row['event'],row['eventSha256']);need(row['category']==('TYPED_DECLARATION'if typed[e['id']]is not None else'ANALYST_NOTE'),'typed context relabeled as note')
    roots=set(row['event']['id']for row in notes+known)
    for selected_id in list(roots):
        current=events[selected_id];seen=set()
        while True:
            need(current['id']not in seen,'audit ancestry cycle');seen.add(current['id']);roots.add(current['id']);parent_id=current['details']['supersedes']
            if parent_id is None:break
            need(parent_id in events and date(events[parent_id]['at'])<=date(current['at']),'missing/late correction ancestor');current=events[parent_id]
    for e in events.values():
        need(e['id']in roots or e['kind']=='supersession'and e['details']['supersedes']in roots,'unrelated audit context')
        parent_id=e['details']['supersedes']
        if parent_id is not None:
            need(parent_id in events and date(events[parent_id]['at'])<=date(e['at']),'context supersession parent missing/late')
            if typed[e['id']]is not None:
                need(typed[parent_id]is not None and all(case_json_equal(typed[e['id']][key],typed[parent_id][key])for key in('source','target')),'typed correction ordered endpoints differ')
    for row in notes+known:
        superseded=rows(row['supersededBy'],64);unique([uid(value)for value in superseded])
        superseders=[e['id']for e in events.values()if e['kind']=='supersession'and e['details']['supersedes']==row['event']['id']]
        need(row['status']==('SUPERSEDED'if superseders else'CURRENT')and sorted(row['supersededBy'])==sorted(superseders),'status differs within EXPORTED_CONTEXT_ONLY')
    sources=rows(report['sources'],2048);need(len(sources)==len(expected_sources),'extra/missing acquired source')
    for row,(evidence_id,roles)in zip(sources,expected_sources.items()):
        closed(row,('evidence','acquisition','roles'),'source');evidence=row['evidence'];need(evidence['id']==evidence_id and case_json_equal(all_acquisitions.get(evidence_id),evidence)and row['roles']==list(dict.fromkeys(roles)),'source evidence order/role/nested acquisition')
        acquired=closed(row['acquisition'],('id','caseId','receivedAt','state','complete','identity','error'),'acquisition journal')
        need(case_json_equal(acquired,dict(id=evidence_id,caseId=manifest['caseId'],receivedAt=evidence['receivedAt'],state='available',complete=True,identity={key:evidence['original'][key]for key in('sha256','byteLength')},error=None)),'acquisition identity/availability')
    expected_files={'report.json','report.html','verify-forensic-bundle.py','VERIFY.txt','manifest.json','manifest.sha256'}|{item['path']for item in nested};need(set(members)==expected_files,'arbitrary outer member/path')
    html=data('report.html');need(len(html)<=8388608 and html==render_case_report(report,report_raw),'fixed escaped HTML differs from report JSON')
    return dict(status='verified',schema='forensic-case-export/v1',reportSha256=manifest['reportSha256'],selectionSha256=manifest['selectionSha256'],caseId=manifest['caseId'],scope='EXPLICIT_SELECTED_RECORDS_ONLY',statusScope='EXPORTED_CONTEXT_ONLY',filesVerified=len(manifest['files']),aggregateMembersVerified=budget[0],nestedReceipts=results,limits='Selected recorded evidence only; no whole-case verification, acquisition authenticity, trusted capture time, inferred transformation execution or legal chain of custody.')


def case_print_text(fragment, aliases=None, maximum=1):
    """Display retained JSON tokens without float/key reserialization."""
    aliases=aliases or {};decoder=json.JSONDecoder()
    def read(at,depth):
        if depth>64:raise ValueError('case print integrity: retained JSON depth')
        if fragment[at]=='"':
            value,end=decoder.raw_decode(fragment,at)
            if value in aliases:return aliases[value],end
            if len(value.encode('utf-16-le'))//2>512 and maximum<9007199254740991:
                try:material=case_json(value.encode())
                except(ValueError,UnicodeError):material=None
                if type(material)is dict and type(material.get('schema'))is str and material['schema'].startswith('forensic-')and type(material.get('id'))is str:return 'Archival JSON material: '+material['schema']+'; ID '+material['id']+'; SHA-256 '+hashlib.sha256(value.encode()).hexdigest()+'; '+str(len(value.encode()))+' UTF-8 bytes. Full value retained in archival report.',end
            return value,end
        if fragment[at]=='{':
            at+=1;items=[]
            while fragment[at]!='}':
                key,at=decoder.raw_decode(fragment,at)
                if fragment[at]!=':':raise ValueError('case print integrity: retained object')
                value,at=read(at+1,depth+1);items.append((key,value))
                if fragment[at]!=',':break
                at+=1
            if fragment[at]!='}':raise ValueError('case print integrity: retained object ending')
            if len(items)==2 and [key for key,_ in items]==['denominator','numerator']:return items[1][1]+'/'+items[0][1],at+1
            return ('; '.join(key+': '+value for key,value in items)or'no recorded fields'),at+1
        if fragment[at]=='[':
            at+=1;items=[];count=0
            while fragment[at]!=']':
                value,at=read(at,depth+1);count+=1
                if count<=maximum:items.append(value)
                if fragment[at]!=',':break
                at+=1
            if fragment[at]!=']':raise ValueError('case print integrity: retained array ending')
            return (' | '.join(items)+(' | '+str(count-maximum)+' additional recorded entries in archival report'if count>maximum else'')if count else'none'),at+1
        match=re.match(r'(?:null|true|false|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)',fragment[at:])
        if not match:raise ValueError('case print integrity: retained scalar')
        token=match[0];return ('not recorded (null)'if token=='null'else token),at+len(token)
    value,end=read(0,0)
    if end!=len(fragment):raise ValueError('case print integrity: retained trailing JSON')
    return value


def render_case_print(report,presentation,visual_bytes):
    """Exact print-v1 renderer. Arbitrary numeric/key text comes from retained
    literal fragments; this presentation never measures or decodes media.
    """
    import base64
    def e(value):return value.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace('"','&quot;').replace("'",'&#39;')
    def p(value):return '<p>'+e(value)+'</p>'
    aliases={}
    for i,source in enumerate(report['sources']):aliases[source['evidence']['id']]='S'+str(i+1);aliases[source['evidence']['original']['sha256']]='S'+str(i+1)+' source SHA-256 (reference appendix)'
    for i,row in enumerate(report['receipts']):aliases[row['receipt']['id']]='R'+str(i+1);aliases[row['receipt']['receiptSha256']]='R'+str(i+1)+' receipt SHA-256 (appendix)';aliases[row['specification']['id']]='R'+str(i+1)+' specification (archival report)';aliases[row['specification']['specSha256']]='R'+str(i+1)+' specification SHA-256 (archival report)'
    def fmt(fragment,all=False):return case_print_text(fragment,aliases,9007199254740991 if all else 1)
    def source_label(ident):return aliases.get(ident,ident)
    def receipt_label(ident):return 'R'+str(next(i+1 for i,row in enumerate(report['receipts'])if row['receipt']['id']==ident))
    def finding_ref(row,ident):return receipt_label(row['receipt']['id'])+' / '+ident
    limits={}
    def limitation(text,ref):
        refs=limits.setdefault(text,[])
        if ref not in refs:refs.append(ref)
    for row in report['receipts']:
        for text in row['receipt']['limitations']:limitation(text,receipt_label(row['receipt']['id']))
        for ident in dict.fromkeys(row['selectedFindingIds']+row['contextFindingIds']):
            finding=next(f for f in row['receipt']['findings']if f['id']==ident)
            for text in finding['limitations']:limitation(text,finding_ref(row,ident))
    def limit_id(text):return 'L'+str(list(limits).index(text)+1)
    scopes={}
    def scope_ref(row,ident):
        f=next(f for f in row['receipt']['findings']if f['id']==ident);m=next(m for m in row['findingMaterials']if m['findingId']==ident);key=(row['receipt']['id'],m['scopeJson'],tuple(f['supportingEvidence']),tuple(f['contradictingEvidence']))
        scopes.setdefault(key,dict(row=row,material=m['scopeJson'],supporting=f['supportingEvidence'],contradicting=f['contradictingEvidence']))
        return 'Q'+str(list(scopes).index(key)+1)
    for row in report['receipts']:
        for ident in dict.fromkeys(row['selectedFindingIds']+row['contextFindingIds']):scope_ref(row,ident)
    def requested_intent(row):
        value=row['specification']['parameters'];wire=case_json_children(row['specMaterialJson'])['parameters'];length=lambda s:len(s.encode('utf-16-le'))//2
        if length(wire)<=1200:return fmt(wire)
        parts=[];fields=case_json_children(wire)
        for key,literal in fields.items():
            item=value[key]
            if item is None or type(item)in(int,float,bool)or type(item)is str and length(item)<=160 or key=='policy'and length(literal)<=512:parts.append(key+': '+fmt(literal))
        parent=value.get('parent')
        if type(parent)is dict:
            parent_fields=case_json_children(fields['parent']);pins=[key+': '+fmt(parent_fields[key])for key in('receiptId','receiptSha256','specId','specSha256')if type(parent.get(key))is str]
            if pins:parts.append('sealed parent '+'; '.join(pins))
        parts.append('Full original parameters and serialized parent materials: frozen specification '+row['specification']['id']+'; SHA-256 '+row['specification']['specSha256']+'; retained in the archival report. This is a request reference, not a new measurement.')
        return '; '.join(parts)
    def uniform_method(row):
        methods=list(dict.fromkeys(f['method']for f in row['receipt']['findings']));return methods[0]if len(methods)==1 else None
    def finding(row,ident):
        f=next(f for f in row['receipt']['findings']if f['id']==ident);m=next(m for m in row['findingMaterials']if m['findingId']==ident)
        return '<tr><td><strong>'+e(f['name'])+'</strong><span class="sub">'+e(f['kind'])+(''if f['id']==f['name']else' · '+e(ident))+'</span>'+('<span class="sub">Method: '+e(f['method'])+'</span>'if uniform_method(row)is None else'')+'</td><td class="value">'+e(fmt(m['valueJson']))+'<span class="sub">Unit: '+e(f['unit']if f['unit']is not None else'not supplied')+'</span></td><td>Scope '+scope_ref(row,ident)+'<span class="sub">Limits: '+e(', '.join(map(limit_id,f['limitations']))or'receipt / report limits')+'</span></td></tr>'
    observations=''
    for row in report['receipts']:
        r=row['receipt'];selected=[ident for ident in row['selectedFindingIds']if next(f['kind']for f in r['findings']if f['id']==ident)not in('unknown','inference','hypothesis')]
        receipt_parts=case_json_children(row['receiptMaterialJson']);execution_parts=case_json_children(receipt_parts['execution']);failure_fragments=[]
        if r['execution'].get('error')is not None:failure_fragments.append(execution_parts['error'])
        service=r['execution'].get('service')
        if type(service)is dict and service.get('error')is not None:failure_fragments.append(case_json_children(execution_parts['service'])['error'])
        observations+='<section class="receipt"><h3>'+e(receipt_label(r['id']))+' · '+e(r['analyzer']['id'])+' / '+e(r['analyzer']['version'])+' <span class="status">'+e(r['completion'])+'</span></h3>'+p('Source: '+', '.join(map(source_label,row['sourceEvidenceIds']))+'. Selected measurements cover their recorded scopes only; whole-source coverage UNKNOWN.')+(p('Recorded method for this receipt’s findings: '+uniform_method(row))if uniform_method(row)is not None else'')+('<table class="measurements"><thead><tr><th>Recorded finding</th><th>Recorded value</th><th>Scope / limits</th></tr></thead><tbody>'+''.join(finding(row,ident)for ident in selected)+'</tbody></table>'if selected else p('No observation or measurement selected. A failed or partial receipt supplies no fabricated values.'))+p('Requested parameters (intent, separate from actual scope): '+requested_intent(row))+''.join('<p class="failure">'+e('Recorded execution failure: '+fmt(f,True))+'</p>'for f in failure_fragments)+'</section>'
    contexts={}
    for row in report['receipts']:
        for ident in row['contextFindingIds']:
            f=next(f for f in row['receipt']['findings']if f['id']==ident);m=next(m for m in row['findingMaterials']if m['findingId']==ident);key=(f['kind'],f['method'],m['valueJson'],tuple(f['limitations']));contexts.setdefault(key,[]).append((row,ident))
    context_html=''
    for group in contexts.values():
        row,ident=group[0];f=next(f for f in row['receipt']['findings']if f['id']==ident);m=next(m for m in row['findingMaterials']if m['findingId']==ident)
        by_scope={};memberships={}
        for item_row,item_id in group:
            item=next(f for f in item_row['receipt']['findings']if f['id']==item_id);by_scope.setdefault(scope_ref(item_row,item_id),[]).append(item['name']if item['id']==item['name']else item['name']+' ['+item['id']+']')
        for q,names in by_scope.items():memberships.setdefault(tuple(names),[]).append(q)
        context_html+='<tr><td><strong>'+e(f['kind'])+'</strong><span class="sub">Method: '+e(f['method'])+'</span><span class="sub">Limits: '+e(', '.join(map(limit_id,f['limitations']))or'receipt / report limits')+'</span></td><td>'+e(fmt(m['valueJson'],True))+'</td><td>'+''.join('<p><strong>'+e(', '.join(qs))+'</strong> — '+e(', '.join(names))+'</p>'for names,qs in memberships.items())+'</td></tr>'
    scope_html=''.join('<tr><td><strong>Q'+str(i+1)+'</strong> · '+e(receipt_label(scope['row']['receipt']['id']))+'</td><td>'+e(fmt(scope['material'],True))+'<span class="sub">Supporting IDs: '+e(', '.join(map(source_label,scope['supporting']))or'none')+'; contradicting IDs: '+e(', '.join(map(source_label,scope['contradicting']))or'none')+'</span></td></tr>'for i,scope in enumerate(scopes.values()))
    def declaration(d):
        op=d['operation'];manifest=d['manifest']
        return p(source_label(d['source']['evidenceId'])+' → '+source_label(d['target']['evidenceId'])+'. Support: '+d['support']+'. Byte identity: '+d['byteIdentity']+'.')+p('Declared operation: '+(op['name']if op else'UNKNOWN')+'; tool: '+(op['tool']if op and op['tool']is not None else'UNKNOWN')+'; version: '+(op['toolVersion']if op and op['toolVersion']is not None else'UNKNOWN')+'.')+(p(op['description'])if op else'')+p(d['note'])+(p('Supplied manifest '+source_label(manifest['endpoint']['evidenceId'])+': '+manifest['material']['documentation'])if manifest else p('No matching acquired manifest supplied.'))+p('Shared origin UNKNOWN; transformation executed UNKNOWN; authenticity UNKNOWN. Supplied documentation is not independently authenticated authorship or execution.')
    notes=''.join('<article><h3>Analyst note · '+e(row['status'])+'</h3>'+p(row['event']['details']['note'])+p('Event '+row['event']['id']+'; at '+row['event']['at']+'; supersedes '+(row['event']['details']['supersedes']or'none')+'; superseded by '+(', '.join(row['supersededBy'])or'none in exported context')+'.')+'</article>'for row in report['notes'])
    declarations=''.join('<article><h3>Supplied lineage · '+e(row['status'])+'</h3>'+declaration(row['declaration'])+p('Event '+row['event']['id']+'; supersedes '+(row['declaration']['supersedes']or'none')+'; superseded by '+(', '.join(row['supersededBy'])or'none in exported context')+'.')+'</article>'for row in report['knownTransformations'])
    related=''
    for row in report['relatedAudit']:
        if row['category']=='TYPED_DECLARATION':
            d=case_json(row['event']['details']['note'].encode());historical=p(source_label(d['source']['evidenceId'])+' → '+source_label(d['target']['evidenceId'])+'. Historical supplied support: '+d['support']+'; operation: '+(d['operation']['name']if d['operation']else'UNKNOWN')+'; tool: '+(d['operation']['tool']if d['operation']and d['operation']['tool']is not None else'UNKNOWN')+'; version: '+(d['operation']['toolVersion']if d['operation']and d['operation']['toolVersion']is not None else'UNKNOWN')+'; byte identity: '+d['byteIdentity']+'.')+p('Full prior note, tool recipe and supplied documentation remain in this event’s archival record; event SHA-256 is in the appendix. This is preserved history, not a new execution.')+p('Shared origin UNKNOWN; transformation executed UNKNOWN; authenticity UNKNOWN.')
        else:historical=p(row['event']['details']['note'])
        related+='<article class="correction"><h3>Preserved correction context · '+e(row['category'])+'</h3>'+historical+p('Event '+row['event']['id']+'; at '+row['event']['at']+'; supersedes '+(row['event']['details']['supersedes']or'none')+'.')+'</article>'
    visual_html=''
    for i,v in enumerate(presentation['visuals']):
        f=case_json(v['frameMaterialJson'].encode(),131072);photo=v['kind']=='PHOTO';clock=v['timeBase'];timebase=clock['numerator']+'/'+clock['denominator'];kind='photo'if photo else'video'
        timing='PTS '+f['pts']+'; timebase '+timebase+'; capture time UNKNOWN.'if photo else'Primary PTS '+(f['rawPts']if f['rawPts']is not None else'UNKNOWN')+'; best effort '+(f['bestEffortTimestamp']if f['bestEffortTimestamp']is not None else'UNKNOWN')+'; DTS '+(f['pktDts']if f['pktDts']is not None else'UNKNOWN')+'; observed timebase '+timebase+'; source-relative seconds '+fmt(case_json_children(v['frameMaterialJson'])['sourceRelativeTime'])+'; capture time UNKNOWN.'
        visual_html+='<figure class="'+kind+'"><img alt="'+e(('Photo'if photo else'Video frame')+' '+str(v['outputOrdinal'])+'; display derivative only')+'" src="data:image/png;base64,'+base64.b64encode(visual_bytes[i]).decode('ascii')+'" width="'+str(v['width'])+'" height="'+str(v['height'])+'"><figcaption><strong>'+e(source_label(v['evidenceId'])+' · '+kind+' · stream '+str(v['streamIndex'])+' · native ordinal '+str(v['outputOrdinal']))+'</strong>'+p(receipt_label(v['receiptId'])+'; native '+str(v['nativeWidth'])+'×'+str(v['nativeHeight'])+' '+v['nativePixelFormat']+'; displayed '+str(v['width'])+'×'+str(v['height'])+' RGB24 PNG.')+p(timing)+p('Display and native frames are separate decodes of the same original / stream / ordinal. Display pixels never replace native measurements.'if photo else'Display PNG derives from the exact retained native frame. Only the selected interval was inspected.')+p('Visual V'+str(i+1)+'; full source / native / display hashes and receipt in reference appendix.')+'</figcaption></figure>'
    sources=''.join('<tr><td>S'+str(i+1)+'</td><td>'+e(s['evidence']['originalFilename'])+'<span class="sub">'+e(s['evidence']['id'])+'</span></td><td class="hash">'+e(s['evidence']['original']['sha256'])+'</td><td>'+str(s['evidence']['original']['byteLength'])+'</td></tr>'for i,s in enumerate(report['sources']))
    method_pins={}
    for row in report['receipts']:a=row['receipt']['analyzer'];method_pins[(a['implementationSha256'],a['environmentSha256'])]=a
    receipt_refs=''.join('<div class="reference"><strong>R'+str(i+1)+' · '+e(row['receipt']['analyzer']['id'])+' / '+e(row['receipt']['analyzer']['version'])+'</strong>'+p('Receipt '+row['receipt']['id'])+p('Receipt SHA-256 '+row['receipt']['receiptSha256'])+p('Exact original specification and its SHA-256: archival report, R'+str(i+1)+'.')+p('Frozen implementation / environment: P'+str(list(method_pins).index((row['receipt']['analyzer']['implementationSha256'],row['receipt']['analyzer']['environmentSha256']))+1))+'</div>'for i,row in enumerate(report['receipts']))
    method_pin_refs=''.join('<div class="reference"><strong>P'+str(i+1)+'</strong>'+p('Implementation SHA-256 '+a['implementationSha256'])+p('Environment SHA-256 '+a['environmentSha256'])+'</div>'for i,a in enumerate(method_pins.values()))
    visual_refs=''.join('<div class="reference"><strong>V'+str(i+1)+' · '+e(receipt_label(v['receiptId']))+' · '+e(source_label(v['evidenceId']))+' · native ordinal '+str(v['outputOrdinal'])+'</strong>'+p('Native artifact '+v['nativeArtifact']['id']+'; SHA-256 '+v['nativeArtifact']['sha256']+'; '+str(v['nativeArtifact']['byteLength'])+' bytes.')+p('Display artifact '+v['displayArtifact']['id']+'; SHA-256 '+v['displayArtifact']['sha256']+'; '+str(v['displayArtifact']['byteLength'])+' bytes.')+p('Native derivation '+v['nativeDerivation']['id']+'; display derivation '+v['displayDerivation']['id']+'; ancestry '+v['ancestry']+'.')+p('Retained report artifact '+v['reportArtifact']['id']+'; SHA-256 '+v['reportArtifact']['sha256']+'.')+p('Decoder executable SHA-256 '+v['decoderSha256']+'.')+'</div>'for i,v in enumerate(presentation['visuals']))
    audit_refs=''.join(p('Event '+row['event']['id']+'; SHA-256 '+row['eventSha256'])for row in report['notes']+report['knownTransformations']+report['relatedAudit'])
    values={'title':e(report['selection']['title']),'caseTitle':p('Case: '+report['case']['title']),'caseIdentity':p('Case ID '+report['case']['id']+' · report '+report['id']+' · recorded creation '+report['createdAt']),'receiptCount':str(len(report['receipts'])),'sourceCount':str(len(report['sources'])),'visualCount':str(len(presentation['visuals'])),'scopeBounded':p('Bounded descriptive observations, not whole-case verification, manipulation detection or authenticity qualification.'),'originals':p('Original media: '+('included in the package'if report['selection']['includeOriginals']else'omitted; offline original-byte verification unavailable')+'. Whole-source coverage UNKNOWN. Correction status is limited to exported context.'),'derivative':p('This concise print presentation is a derivative. Exact report JSON, full values and arrays, original specifications, command/execution records, receipts and provenance remain in the archival report and nested packages.'),'limits':''.join('<li>'+e(t)+'</li>'for t in report['limitations']),'aliases':p('Source aliases S1… and receipt aliases R1… refer to full immutable identities in the appendix. Requested parameters express intent; recorded finding scopes express actual measured coverage. Recorded arrays show their first entry with an explicit archival remainder. UNKNOWN and inference / hypothesis values and scopes are retained in full. Q references identify shared actual scope and supporting / contradicting identifiers once, without merging measurements.'),'visualHtml':visual_html,'photoOmitted':p('Photo visual unavailable in this print: '+presentation['omissions']['photo']+'.')if presentation['omissions']['photo']!='NONE'else'','videoOmitted':p('Video pair unavailable in this print: '+presentation['omissions']['video']+'.')if presentation['omissions']['video']!='NONE'else'','displayOnly':p('PNG conversions are display-only. They do not replace original bytes, native component measurements or recorded source timing. No browser decoding of original media is used.'),'observations':observations,'contexts':('<table class="contexts"><thead><tr><th>Kind / method / limits</th><th>Full recorded value</th><th>All recorded names / finding IDs and scope references</th></tr></thead><tbody>'+context_html+'</tbody></table>'if context_html else p('No UNKNOWN, inference or hypothesis findings were recorded in the selected receipts.')),'notes':notes or p('No ordinary analyst note selected.'),'declarations':declarations or p('No supplied transformation declaration selected.'),'statusScope':p('CURRENT / SUPERSEDED is scoped to the exported context; completeness of unselected case history is not established.'),'related':related or p('No additional correction context required.'),'consolidatedLimits':''.join('<li><strong>L'+str(i+1)+'</strong> '+e(t)+'<span class="sub">Applies to: '+e('; '.join(refs))+'</span></li>'for i,(t,refs)in enumerate(limits.items())),'reportSha':p('Report SHA-256 '+presentation['reportSha256']),'selectionSha':p('Selection SHA-256 '+presentation['selectionSha256']),'sources':sources,'receiptRefs':receipt_refs,'methodPinRefs':method_pin_refs,'scopeIntro':p('Q references preserve each receipt’s exact recorded scope and supporting / contradicting identifiers. Reusing a reference is presentation deduplication, not pooled coverage or new inference.'),'scopeTable':('<table class="scope-table"><thead><tr><th>Ref / receipt</th><th>Exact recorded scope and evidence identifiers</th></tr></thead><tbody>'+scope_html+'</tbody></table>'if scope_html else p('No recorded finding scope is present.')),'visualRefs':visual_refs or p('No visual derivative included.'),'auditRefs':audit_refs or p('None selected.')}
    template='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>@@title@@ — concise print</title><style>@page{size:A4;margin:13mm}*{box-sizing:border-box}body{font:10px/1.4 system-ui,sans-serif;color:#142333;background:#fff;max-width:1050px;margin:28px auto;padding:0 20px}h1{font-size:26px;line-height:1.15;margin:8px 0 14px}h2{font-size:17px;margin:22px 0 10px;border-bottom:2px solid #283e52;padding-bottom:5px}h3{font-size:12px;margin:11px 0 5px}p{margin:4px 0;overflow-wrap:anywhere}.eyebrow{font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#425c72}.lead{font-size:12px}.scope{border-left:4px solid #283e52;padding:8px 12px;background:#eef2f5}.status{font-weight:400;color:#425c72}.sub{display:block;font-size:9px;color:#354e61;margin-top:3px}table{border-collapse:collapse;width:100%;table-layout:fixed;margin:6px 0 10px}th,td{padding:4px;border-bottom:1px solid #cbd4dd;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f5;font-size:9px}.measurements th:nth-child(1){width:32%}.measurements th:nth-child(2){width:50%}.measurements th:nth-child(3){width:18%}.contexts th:nth-child(1){width:25%}.contexts th:nth-child(2){width:22%}.contexts th:nth-child(3){width:53%}.scope-table th:nth-child(1){width:14%}.value{font-weight:600}.receipt{margin:14px 0}.receipt>p{font-size:9px}.failure{border-left:3px solid #823a2b;padding:7px;background:#fff5ef}.visuals{display:grid;grid-template-columns:1fr 1fr;gap:14px}figure{margin:0;padding:8px;border:1px solid #cbd4dd;break-inside:avoid}figure.photo{grid-column:1/-1}figure.photo img{width:auto;height:48mm;max-width:100%;max-height:48mm;object-fit:contain}figure img{display:block;max-width:100%;width:auto;height:auto;max-height:48mm;margin:0 auto 8px;image-rendering:auto}figure.video img{width:100%;max-height:55mm;object-fit:contain}figcaption{font-size:9px}.context{padding:7px 0;border-bottom:1px solid #d8e0e6}.context ul{margin:4px 0;padding-left:16px}.limits ol{columns:2;column-gap:24px;padding-left:18px}.limits li{margin:5px 0;break-inside:avoid}.hash,.reference{font-family:ui-monospace,monospace;font-size:8px;overflow-wrap:anywhere}.reference{margin:7px 0;break-inside:avoid}.reference p{margin:1px 0}.references-grid{columns:2;column-gap:18px}.correction{border-left:2px solid #aab8c5;padding-left:9px}article{margin:10px 0}footer{font-size:8px;border-top:1px solid #cbd4dd;margin-top:18px;padding-top:7px}@media print{body{margin:0;max-width:none;padding:0;font-size:8.4pt}h1{font-size:23pt}h2{font-size:13pt}h3{font-size:10pt}.sub,figcaption,.receipt>p{font-size:7.3pt}th{font-size:7.4pt}table{font-size:8pt}tr,figure,.reference{break-inside:avoid}h2,h3{break-after:avoid}.reference{font-size:6.7pt}a{color:inherit}thead{display:table-header-group}}</style></head><body><header><div class="eyebrow">ZeroBandwidth Forensics · selected-record case report</div><h1>@@title@@</h1>@@caseTitle@@@@caseIdentity@@<p class="lead">@@receiptCount@@ selected receipts · @@sourceCount@@ acquired source references · @@visualCount@@ governed display derivatives</p></header><section class="scope"><strong>Explicit selected records only</strong>@@scopeBounded@@@@originals@@@@derivative@@</section><section><h2>Case scope and interpretation</h2><ul>@@limits@@</ul>@@aliases@@</section><section class="visual-section"><h2>Governed visual references</h2><div class="visuals">@@visualHtml@@</div>@@photoOmitted@@@@videoOmitted@@@@displayOnly@@</section><section><h2>Selected observations and measurements</h2>@@observations@@</section><section><h2>Required UNKNOWN, inference and hypothesis context</h2>@@contexts@@</section><section><h2>Actual scope and evidence references</h2>@@scopeIntro@@@@scopeTable@@</section><section><h2>Analyst notes — separate from measurements</h2>@@notes@@<h2>Supplied lineage — separate from measurements</h2>@@declarations@@<h3>Preserved correction context</h3>@@statusScope@@@@related@@</section><section class="limits"><h2>Consolidated exact recorded limitations</h2><ol>@@consolidatedLimits@@</ol></section><section class="references"><h2>Immutable identity appendix</h2>@@reportSha@@@@selectionSha@@<h3>Acquired sources</h3><table><thead><tr><th>Ref</th><th>Filename / evidence ID</th><th>SHA-256</th><th>Bytes</th></tr></thead><tbody>@@sources@@</tbody></table><h3>Selected receipts and frozen methods</h3><div class="references-grid">@@receiptRefs@@</div><h3>Shared frozen implementation / environment pins</h3><div class="references-grid">@@methodPinRefs@@</div><h3>Visual source / native / display identities</h3><div class="references-grid">@@visualRefs@@</div><h3>Selected notes and retained correction events</h3><div class="references-grid reference">@@auditRefs@@</div></section><footer>forensic-case-print/v1 · presentation of forensic-case-report/v1 · no new measurement or forensic qualification · complete archival materials retained in the package</footer></body></html>'
    # One substitution pass prevents hostile text containing a placeholder from
    # being interpreted as presentation markup or a second replacement token.
    return re.sub(r'@@([A-Za-z]+)@@',lambda match:values[match[1]],template).encode('utf8')


def validate_case_print_visual(visual,snapshot,report,nested,read,need):
    """Closed selected-native-frame display authority. No decoder executes.
    All reads use the already verified nested descriptor and sealed artifacts.
    """
    same=case_json_equal;receipt=snapshot['receipt'];spec=snapshot['specification'];source=spec['inputs'][0]['artifact']
    fields=('kind','path','receiptId','receiptSha256','evidenceId','sourceArtifact','nativeArtifact','displayArtifact','reportArtifact','frameMaterialJson','nativeDerivation','displayDerivation','streamIndex','outputOrdinal','timeBase','decoderSha256','nativeWidth','nativeHeight','nativePixelFormat','width','height','conversion','displayOnly','ancestry')
    need(type(visual)is dict and set(visual)==set(fields),'visual fields differ')
    need(receipt['completion']=='complete'and spec['resources']['gpu']is False and len(spec['inputs'])==1 and spec['inputs'][0]['role']=='source'and spec['inputs'][0]['ordinal']==0,'visual requires complete one-original CPU receipt')
    need(visual['receiptId']==receipt['id']and visual['receiptSha256']==receipt['receiptSha256']and visual['evidenceId']==spec['inputs'][0]['evidenceId']and same(visual['sourceArtifact'],source)and source['storage']=='originals'and source['role']=='encoded-original','visual source/receipt differs')
    need(visual['displayOnly']is True and re.fullmatch('[0-9a-f]{64}',visual['decoderSha256']or'')and type(visual['timeBase'])is dict and set(visual['timeBase'])=={'numerator','denominator'}and all(type(v)is str and re.fullmatch('[1-9][0-9]{0,39}',v)for v in visual['timeBase'].values()),'visual observed decoder/clock unavailable')
    for key in('nativeWidth','nativeHeight','width','height'):need(type(visual[key])is int and 1<=visual[key]<=16384,'visual geometry bound')
    need(visual['width']*visual['height']<=16777216 and visual['nativeWidth']*visual['nativeHeight']<=16777216 and type(visual['streamIndex'])is int and 0<=visual['streamIndex']<=31 and type(visual['outputOrdinal'])is int and 0<=visual['outputOrdinal']<=8191,'visual ordinal/pixel bound')
    derivations=nested['derivations'];artifacts=nested['artifacts']
    def output(artifact,name,role,parents):
        ds=[d for d in derivations if d['attemptId']==receipt['attemptId']and d['outputName']==name]
        need(len(ds)==1,'visual output has no unique native derivation');d=ds[0]
        need(same(d['output'],artifact)and artifact['role']==role and artifact['storage']=='derived'and any(same(a,artifact)for a in receipt['outputs'])and d['caseId']==report['case']['id']and d['evidenceId']==visual['evidenceId']and d['experimentId']==spec['id']and same(d['analyzer'],spec['analyzer'])and d['parametersSha256']==spec['parametersSha256']and same(d['parents'],parents),'visual derivation/source/spec substituted')
        return d
    retained=output(visual['reportArtifact'],'report.json','analysis-report',[source]);raw=read(visual['reportArtifact'],8388608);native_report=case_json(raw,8388608)
    frame=case_json(visual['frameMaterialJson'].encode(),131072)
    need(type(frame)is dict and type(native_report.get('frames'))is list,'visual retained frame material')
    kind=visual['kind'];index=0 if kind=='PHOTO'else visual['outputOrdinal']-spec['parameters'].get('startOrdinal',-10000)
    need(type(index)is int and 0<=index<len(native_report['frames'])and same(frame,native_report['frames'][index]),'visual frame/timing differs from sealed native report artifact')
    native=visual['nativeArtifact'];display=visual['displayArtifact']
    nd=output(native,frame['basename'],'native-decoded',[source]);dd=output(display,'frame-000.png'if kind=='PHOTO'else'preview-'+str(index).zfill(3)+'.png','display-proxy',[source]if kind=='PHOTO'else[native])
    need(same(nd,visual['nativeDerivation'])and same(dd,visual['displayDerivation'])and frame['outputSha256']==native['sha256'],'visual actual derivation/frame raw identity differs')
    need(visual['path']=='visuals/'+display['sha256']+'.png'and 45<=display['byteLength']<=1048576,'visual content-addressed PNG bound')
    png=read(display,1048576)
    need(png[:16]==b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'and int.from_bytes(png[16:20],'big')==visual['width']and int.from_bytes(png[20:24],'big')==visual['height']and png[24:29]==bytes([8,2,0,0,0])and png[-12:]==b'\0\0\0\0IEND\xaeB`\x82','visual PNG RGB24 geometry differs')
    service=receipt['execution'].get('service',{});commands=service.get('commands',[])
    need(service.get('isolation')=='landlock-seccomp-cgroup/v1'and service.get('network')=='denied'and service.get('error')is None and same(service.get('resources'),spec['resources']),'visual settled CPU boundary differs')
    def command(i,tool,args,pin,pinkey='executableSha256'):
        need(len(commands)>i and commands[i].get('tool')==tool and commands[i].get('returnCode')==0 and same(commands[i].get('arguments'),args)and commands[i].get(pinkey)==pin,'visual actual decoder command recipe/order/pin differs')
    if kind=='PHOTO':
        need(spec['analyzer']['id']=='native-frames'and spec['analyzer']['version']=='1'and same(spec['parameters'],{'streamIndex':0,'frameOrdinals':[0]})and len(commands)==3,'photo frozen native-frames policy')
        need(set(native_report)=={'frames','nativeDuplicateComparisons','selectedCadence','sceneChangeCues','stream'}and len(native_report['frames'])==1 and all(native_report[k]==[]for k in('nativeDuplicateComparisons','selectedCadence','sceneChangeCues'))and set(frame)=={'sourceEvidenceId','streamIndex','decodedOrdinal','pts','timeBaseNumerator','timeBaseDenominator','presentationTime','nativePixelFormat','bitDepth','width','height','streamColorDeclarations','orientation','decoderBuild','conversionPath','outputSha256','basename','displayProxy'},'photo report exact one-frame closure')
        need(visual['streamIndex']==0 and visual['outputOrdinal']==0 and frame['sourceEvidenceId']==visual['evidenceId']and frame['streamIndex']==0 and frame['decodedOrdinal']==0 and visual['ancestry']=='SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE'and visual['conversion']==['native decode','FFmpeg conversion to rgb24','PNG encoding'],'photo separate-decode ancestry differs')
        need(visual['nativeWidth']==frame['width']==visual['width']and visual['nativeHeight']==frame['height']==visual['height']and visual['nativePixelFormat']==frame['nativePixelFormat']and visual['decoderSha256']==frame['decoderBuild']and visual['timeBase']=={'numerator':frame['timeBaseNumerator'],'denominator':frame['timeBaseDenominator']},'photo native layout/clock/decoder differs')
        fmt=frame['nativePixelFormat'];w=frame['width'];h=frame['height'];packed={'gray':(8,1),'gray16le':(16,2),'gray16be':(16,2),'rgb24':(8,3),'rgba':(8,4),'rgb48le':(16,6),'rgb48be':(16,6),'rgba64le':(16,8),'rgba64be':(16,8)}
        if fmt in packed:bits,stride=packed[fmt];length=w*h*stride
        else:
            m=re.fullmatch(r'(?:yuvj?(420|422|444)p|yuv(420|422|444)p10le)',fmt);need(m is not None,'unsupported photo native layout');chroma=m[1]or m[2];stride=2 if m[2]else 1;bits=10 if stride==2 else 8;cs=((w+1)//2)*((h+1)//2)if chroma=='420'else((w+1)//2)*h if chroma=='422'else w*h;length=(w*h+2*cs)*stride
        need(native['byteLength']==length and frame['bitDepth']==bits and frame['conversionPath']==['software decode','native '+fmt+' raw planes; no autorotation/no resize']and frame['displayProxy']=={'basename':'frame-000.png','conversion':visual['conversion'],'analysisSource':False},'photo native byte domain/conversion differs')
        for value in(frame['pts'],frame['timeBaseNumerator'],frame['timeBaseDenominator']):need(type(value)is str and re.fullmatch(r'(?:0|-?[1-9][0-9]{0,39})',value),'photo exact timing text')
        tn=int(frame['timeBaseNumerator']);td=int(frame['timeBaseDenominator']);need(tn>0 and td>0 and frame['presentationTime']=={'numerator':str(int(frame['pts'])*tn),'denominator':str(td)},'photo exact presentation timing differs')
        probe=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe','-show_format','-show_streams','-show_programs','-show_chapters','-of','json','{source}']
        common=['-max_alloc','67108864','-max_pixels','16777216','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i','{source}','-map','0:0','-an','-sn','-dn']
        recipes=[probe,*[['-nostdin','-hide_banner','-y','-v','info'if i==1 else'error']+common+['-vf','showinfo,select=eq(n\\,0)'if i==1 else'select=eq(n\\,0)','-frames:v','1','-fps_mode','passthrough','-c:v','rawvideo'if i==1 else'png','-threads:v','1','-pix_fmt',fmt if i==1 else'rgb24','-f','image2','-start_number','0','{outputs}/frame-%03d.raw'if i==1 else'{outputs}/frame-%03d.png']for i in(1,2)]]
        names=['report.json','frame-000.raw','frame-000.png']+[f'command-0{i}.{suffix}'for i in(1,2,3)for suffix in('stdout','stderr')]
        own=[d for d in derivations if d['attemptId']==receipt['attemptId']];need(len(own)==len(receipt['outputs'])==9 and {d['outputName']for d in own}==set(names),'photo exact nine-output closure')
        for i,args in enumerate(recipes):
            command(i,'ffprobe'if i==0 else'ffmpeg',args,commands[i].get('executableSha256')if i==0 else frame['decoderBuild']);need(re.fullmatch('[0-9a-f]{64}',commands[i].get('executableSha256')or''),'photo probe pin missing')
            for suffix in('stdout','stderr'):
                name=f'command-0{i+1}.{suffix}';need(commands[i].get(suffix)==name,'photo command observation identity');d=next(d for d in own if d['outputName']==name);output(d['output'],name,'analysis-report',[source])
        def named(name):return read(next(d['output']for d in own if d['outputName']==name),1048576)
        header=case_json(named('command-01.stdout'));streams=[s for s in header.get('streams',[])if s.get('index')==0];need(len(streams)==1 and same(streams[0],native_report['stream']),'photo actual probe stream differs');stream=streams[0]
        need(stream.get('codec_type')=='video'and stream.get('codec_name')=='mjpeg'and stream.get('width')==w and stream.get('height')==h and stream.get('pix_fmt')==fmt,'photo JPEG/probe/native domain differs')
        tb=re.fullmatch(r'(\d+)/(\d+)',stream.get('time_base',''));need(tb and int(tb[1])>0 and int(tb[2])>0 and int(tb[1])*td==int(tb[2])*tn,'photo actual probe clock differs')
        need(frame['streamColorDeclarations']=={k:stream.get(k)for k in('color_range','color_space','color_transfer','color_primaries','chroma_location')}and frame['orientation']=={'autoRotation':False,'streamSideDataDeclarations':stream.get('side_data_list',[]),'perFrameOrientation':'unmeasured'},'photo declared color/orientation differs')
        log=named('command-02.stderr').decode('utf8','strict');observed=re.search(r'config in time_base:\s*(\d+)/(\d+)',log);rows=[m for m in re.finditer(r'n:\s*(\d+)\s+pts:\s*(-?\d+).*?fmt:(\S+).*?s:(\d+)x(\d+)',log)if m[1]=='0']
        need(observed and int(observed[1])>0 and int(observed[2])>0 and int(observed[1])*td==int(observed[2])*tn and len(rows)==1 and rows[0][2]==frame['pts']and rows[0][3]==fmt and int(rows[0][4])==w and int(rows[0][5])==h,'photo actual decoder frame/timing differs')
        original=next((a for a in artifacts if same(a['artifact'],source)),None)
        if original and original.get('file')is not None:need(read(source,33554432)[:3]==b'\xff\xd8\xff','photo original JPEG signature differs')
    else:
        need(kind=='VIDEO_FRAME'and spec['analyzer']['id']=='video-inspection'and spec['analyzer']['version']=='1'and native_report.get('schema')=='forensic-video-inspection/v1'and native_report.get('method')=='video-inspection/v1'and same(native_report.get('policy'),spec['parameters'])and index in(0,1)and len(commands)==5,'video retained first-pair policy differs')
        need(set(frame)=={'outputOrdinal','selectedIndex','rawPts','bestEffortTimestamp','pktDts','filterPts','presentationTime','sourceRelativeTime','timestampStatus','timestampReason','pictureType','keyFrame','basename','outputSha256','rawByteLength'}and len(native_report['frames'])==len(native_report['previews'])==spec['parameters']['frameCount']and 2<=spec['parameters']['frameCount']<=16 and native_report['coverage']['selectionComplete']is True,'video closed complete retained interval')
        need(same(native_report['input'],{'evidenceId':visual['evidenceId'],'sha256':source['sha256'],'byteLength':source['byteLength']})and visual['streamIndex']==spec['parameters']['streamIndex']and frame['selectedIndex']==index and frame['outputOrdinal']==visual['outputOrdinal']and frame['basename']=='frame-'+str(index).zfill(3)+'.raw','video source/ordinal selection differs')
        layout=native_report['nativeLayout'];clock=native_report['sourceEncoding']['timeBase'];decoder=native_report['decoder'];preview=native_report['previews'][index]
        need(same(visual['timeBase'],clock)and visual['decoderSha256']==decoder['ffmpegSha256']and visual['nativeWidth']==layout['width']and visual['nativeHeight']==layout['height']and visual['nativePixelFormat']==layout['nativePixelFormat']and native['byteLength']==frame['rawByteLength']==layout['rawByteLengthPerFrame'],'video retained layout/observed clock/decoder differs')
        need(visual['ancestry']=='EXACT_RETAINED_NATIVE_FRAME_PARENT'and visual['conversion']==['ffmpeg-native-to-rgb24-png/v1']and preview['nativeSha256']==native['sha256']and preview['sha256']==display['sha256']and preview['byteLength']==display['byteLength']and preview['width']==visual['width']and preview['height']==visual['height']and preview['outputOrdinal']==visual['outputOrdinal']and preview['selectedIndex']==index and preview['basename']==dd['outputName']and preview['displayOnly']is True and preview['conversion']==visual['conversion'][0]and preview['ffmpegSha256']==decoder['ffmpegSha256'],'video sealed display/frame ancestry differs')
        w=layout['width'];h=layout['height'];pw=max(1,w*512//max(w,h))if max(w,h)>512 else w;ph=max(1,h*512//max(w,h))if max(w,h)>512 else h;need((visual['width'],visual['height'])==(pw,ph),'video fixed display geometry differs')
        stream=spec['parameters']['streamIndex'];start=spec['parameters']['startOrdinal'];count=spec['parameters']['frameCount'];fmt=layout['nativePixelFormat'];probe=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe']
        recipes=[probe+['-show_format','-show_streams','-of','json','{source}'],probe+['-select_streams',str(stream),'-read_intervals','%+#16384','-show_frames','-show_entries','frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type','-of','json','{source}'],['-nostdin','-hide_banner','-y','-v','info','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i','{source}','-map','0:'+str(stream),'-an','-sn','-dn','-vf',f'trim=end_frame={start+count},showinfo,select=between(n\\,{start}\\,{start+count-1})','-frames:v',str(count),'-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+fmt,'-f','image2','-start_number','0','{outputs}/frame-%03d.raw'],['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-f','image2','-c:v','rawvideo','-pixel_format',fmt,'-video_size',f'{w}x{h}','-framerate','1','-start_number','0','-start_number_range','1','-pattern_type','sequence','-i','{outputs}/frame-%03d.raw','-an','-sn','-dn','-vf',f'scale={pw}:{ph}:flags=bilinear,setsar=1,format=rgb24','-frames:v',str(count),'-fps_mode','passthrough','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','-start_number','0','{outputs}/preview-%03d.png'],['-I','-B','-S','{tool-script}','{source:0}','{source:1}','{source:2}','{source:3}','{source}']+['{source:'+str(i+4)+'}'for i in range(count*2-1)]]
        for i,args in enumerate(recipes):command(i,['ffprobe','ffprobe','ffmpeg','ffmpeg','video_inspection'][i],args,decoder['ffprobeSha256']if i<2 else decoder['ffmpegSha256']if i<4 else native_report['methodSourceSha256'],'scriptSha256'if i==4 else'executableSha256')
        for key,command_index,stream_name in [('header',0,'stdout'),('frameProbe',1,'stdout'),('decoderLog',2,'stderr')]:need(commands[command_index].get(stream_name)==native_report['retained'][key]['basename'],'video retained observation pin differs')
    return png


def validate_printable_case_export(archive,members,data,manifest_bytes,manifest,budget):
    """V2 adds one deterministic presentation; unchanged v1 validation owns
    the canonical report, archival HTML and every nested sealed receipt.
    """
    def need(value,message):
        if not value:raise ValueError('case print integrity: '+message)
    manifest=case_json(manifest_bytes);need(type(manifest)is dict and manifest.get('schema')=='forensic-case-export/v2','outer v2 schema')
    need(len(members)<=19 and type(manifest.get('files'))is list and len(manifest['files'])<=17 and archive.size<=MAX_CASE_ARCHIVE_BYTES,'outer v2 member/byte bound')
    need(data('manifest.sha256')==hashlib.sha256(manifest_bytes).hexdigest().encode()+b'\n','outer v2 digest wire')
    metadata_raw=data('print-v1.json');need(len(metadata_raw)<=262144,'print metadata byte bound');presentation=case_json(metadata_raw,262144)
    need(type(presentation)is dict and set(presentation)=={'schema','policy','detailPolicy','caseId','reportId','reportSha256','selectionSha256','scope','statusScope','receiptRefs','sourceRefs','visuals','omissions'},'closed print presentation')
    need(presentation['schema']=='forensic-case-print/v1'and presentation['policy']=='first-supported-photo-and-first-complete-video-pair/v1'and presentation['detailPolicy']=='recorded-values-and-scopes-arrays-first-one-full-detail-in-archive/v1','print policy/version')
    visuals=presentation['visuals'];need(type(visuals)is list and len(visuals)<=3,'print visual count')
    paths={v.get('path')for v in visuals if type(v)is dict};need(all(type(p)is str and re.fullmatch(r'visuals/[0-9a-f]{64}\.png',p)for p in paths),'closed PNG member paths');extras={'print-v1.json','print-v1.html'}|paths
    expected=set();extra_rows=[]
    for row in manifest['files']:
        need(type(row)is dict and set(row)=={'path','sha256','byteLength'}and type(row['path'])is str and row['path']not in expected,'duplicate or malformed v2 manifest file');expected.add(row['path'])
        if row['path']in extras:
            member=members.get(row['path']);maximum=1048576 if row['path']in paths else 262144 if row['path']=='print-v1.json'else 8388608
            need(member and type(row['byteLength'])is int and row['byteLength']==member.size<=maximum,'print member byte bound')
            raw=data(row['path']);need(hashlib.sha256(raw).hexdigest()==row['sha256'],'print member hash differs');extra_rows.append(row)
    need({r['path']for r in extra_rows}==extras and set(members)==expected|{'manifest.json','manifest.sha256'},'missing/arbitrary v2 print member')
    projected={**manifest,'schema':'forensic-case-export/v1','files':[r for r in manifest['files']if r['path']not in extras]};projected_bytes=json.dumps(projected,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()
    def old_data(name):
        if name=='manifest.json':return projected_bytes
        if name=='manifest.sha256':return hashlib.sha256(projected_bytes).hexdigest().encode()+b'\n'
        return data(name)
    result=validate_case_export(archive,{name:member for name,member in members.items()if name not in extras},old_data,projected_bytes,projected,budget)
    report_raw=data('report.json');report=case_json(report_raw)
    identity=dict(caseId=report['case']['id'],reportId=report['id'],reportSha256=manifest['reportSha256'],selectionSha256=report['selectionSha256'],scope=report['scope'],statusScope=report['statusScope'],receiptRefs=[dict(receiptId=r['receipt']['id'],receiptSha256=r['receipt']['receiptSha256'])for r in report['receipts']],sourceRefs=[dict(evidenceId=r['evidence']['id'],artifact=r['evidence']['original'])for r in report['sources']])
    need(all(case_json_equal(presentation[k],v)for k,v in identity.items()),'print selection/source/receipt pins differ')
    photo=[v for v in visuals if v.get('kind')=='PHOTO'];video=[v for v in visuals if v.get('kind')=='VIDEO_FRAME'];need(len(photo)<=1 and len(video)in(0,2)and visuals==photo+video and len({(v['kind'],v['receiptId'],v['outputOrdinal'])for v in visuals})==len(visuals),'print one-photo/first-pair selection/order')
    omission=presentation['omissions'];need(type(omission)is dict and set(omission)=={'photo','video'},'print omission fields')
    for kind,chosen in [('photo',photo),('video',video)]:need(omission[kind]in('NONE','NO_ELIGIBLE_SELECTED_RECEIPT','SELECTED_VISUAL_EXCEEDS_PRINT_BOUND')and(omission[kind]=='NONE')==bool(chosen),'print explicit omissions')
    eligible_video=next((r for r in report['receipts']if r['receipt']['completion']=='complete'and r['specification']['analyzer']['id']=='video-inspection'),None)
    if video:need(eligible_video and video[0]['receiptId']==video[1]['receiptId']==eligible_video['receipt']['id']and video[1]['outputOrdinal']==video[0]['outputOrdinal']+1,'print first selected adjacent pair')
    elif eligible_video:need(omission['video']=='SELECTED_VISUAL_EXCEEDS_PRINT_BOUND'and any(a['role']=='display-proxy'and a['byteLength']>1048576 for a in eligible_video['receipt']['outputs']),'selected complete video pair silently omitted')
    if omission['video']=='SELECTED_VISUAL_EXCEEDS_PRINT_BOUND':need(eligible_video and any(a['role']=='display-proxy'and a['byteLength']>1048576 for a in eligible_video['receipt']['outputs']),'video size omission lacks selected oversized display')
    if omission['photo']=='SELECTED_VISUAL_EXCEEDS_PRINT_BOUND':need(any(r['receipt']['completion']=='complete'and r['specification']['analyzer']['id']=='native-frames'and r['specification']['parameters']=={'streamIndex':0,'frameOrdinals':[0]}and any(a['role']=='display-proxy'and a['byteLength']>1048576 for a in r['receipt']['outputs'])for r in report['receipts']),'photo size omission lacks selected oversized display')
    # Original JPEG eligibility can be established only when original bytes
    # are included. Retained mjpeg declarations alone are not a JPEG signature.
    # The ordinary live reader has already checked source bytes at creation;
    # an omitted-original package explicitly leaves this offline step unavailable.
    first_supported_photo=None;photo_eligibility_unavailable=[]
    for snapshot in report['receipts']:
        spec=snapshot['specification'];receipt=snapshot['receipt']
        if receipt['completion']!='complete'or spec['analyzer']['id']!='native-frames'or spec['analyzer']['version']!='1'or not case_json_equal(spec['parameters'],{'streamIndex':0,'frameOrdinals':[0]})or len(spec['inputs'])!=1:continue
        item=next(r for r in manifest['nestedExports']if r['receiptId']==receipt['id']);member=members[item['path']]
        with StrictArchive(None,None,(archive.source,member.offset,member.size))as inner:
            ims={m.name:m for m in inner}
            def eligibility_member(name):
                m=ims.get(name);need(m and m.size<=16777216,'photo eligibility metadata bound')
                with inner.extractfile(m)as handle:return handle.read(16777217)
            refs=case_json(eligibility_member('artifacts.json'),16777216);original=next((a for a in refs if case_json_equal(a['artifact'],spec['inputs'][0]['artifact'])),None)
            need(original is not None,'photo eligibility source acquisition missing')
            if original.get('file')is None:photo_eligibility_unavailable.append(receipt['id']);continue
            with inner.extractfile(ims[original['file']])as handle:signature=handle.read(3)
            if signature!=b'\xff\xd8\xff':continue
            ds=case_json(eligibility_member('derivations.json'),16777216);reports=[d for d in ds if d['attemptId']==receipt['attemptId']and d['outputName']=='report.json'];need(len(reports)==1,'photo eligibility native report missing');entry=next((a for a in refs if case_json_equal(a['artifact'],reports[0]['output'])),None);need(entry and entry.get('file'),'photo eligibility report artifact absent')
            native_report=case_json(eligibility_member(entry['file']),16777216);stream=native_report.get('stream',{})
            if stream.get('codec_type')=='video'and stream.get('codec_name')=='mjpeg':first_supported_photo=receipt;break
    if first_supported_photo:
        oversized=any(a['role']=='display-proxy'and a['byteLength']>1048576 for a in first_supported_photo['outputs'])
        need((not photo and oversized and omission['photo']=='SELECTED_VISUAL_EXCEEDS_PRINT_BOUND')or(bool(photo)and not oversized and photo[0]['receiptId']==first_supported_photo['id']),'eligible acquired JPEG photo silently omitted or reordered')
    visual_bytes=[]
    for visual in visuals:
        snapshot=next((r for r in report['receipts']if r['receipt']['id']==visual['receiptId']),None);need(snapshot is not None,'unselected visual receipt');item=next(r for r in manifest['nestedExports']if r['receiptId']==visual['receiptId']);member=members[item['path']]
        # The unchanged validator already verified all nested bytes and lineage.
        # Reopen only its bounded metadata/artifacts through the same descriptor.
        with StrictArchive(None,None,(archive.source,member.offset,member.size))as inner:
            inner_members={m.name:m for m in inner}
            def read_member(name,maximum=16777216):
                m=inner_members.get(name);need(m and m.size<=maximum,'missing/oversized retained print material')
                with inner.extractfile(m)as handle:raw=handle.read(maximum+1)
                need(len(raw)==m.size,'truncated print material');return raw
            nested={'derivations':case_json(read_member('derivations.json'),16777216),'artifacts':case_json(read_member('artifacts.json'),16777216)}
            def artifact_bytes(artifact,maximum):
                entries=[r for r in nested['artifacts']if case_json_equal(r['artifact'],artifact)];need(len(entries)==1 and entries[0].get('file')is not None,'print native artifact absent');raw=read_member(entries[0]['file'],maximum)
                need(len(raw)==artifact['byteLength']and hashlib.sha256(raw).hexdigest()==artifact['sha256'],'print native artifact hash/length differs');return raw
            png=validate_case_print_visual(visual,snapshot,report,nested,artifact_bytes,need)
            need(data(visual['path'])==png,'outer PNG differs from actual sealed display artifact');visual_bytes.append(png)
    need(sum(len(b)for b in visual_bytes)<=3145728,'aggregate print PNG identity-byte bound')
    html=data('print-v1.html');need(len(html)<=8388608 and html==render_case_print(report,presentation,visual_bytes),'fixed concise print HTML differs from selected report/native displays')
    return {**result,'schema':'forensic-case-export/v2','filesVerified':len(manifest['files']),'printPresentation':{'schema':'forensic-case-print/v1','htmlSha256':hashlib.sha256(html).hexdigest(),'visualsVerified':len(visuals),'displayFilesVerified':len(paths),'photoOriginalEligibilityUnavailable':photo_eligibility_unavailable}}


class BoundedMember:
    def __init__(self, source, member):
        self.source, self.member, self.position = source, member, 0

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, size):
        if size < 0:
            raise ValueError("unbounded archive read refused")
        amount = min(size, self.member.size - self.position)
        self.source.seek(self.member.offset + self.position)
        value = self.source.read(amount)
        self.position += len(value)
        return value


class ArchiveRegion:
    """Seekable view of ONE already verified member; never extracts/copies it."""
    def __init__(self, source, offset, length):
        self.source,self.offset,self.length,self.position=source,offset,length,0
    def fileno(self):return self.source.fileno()
    def tell(self):return self.position
    def seek(self, offset, whence=0):
        position=offset if whence==0 else self.position+offset if whence==1 else self.length+offset if whence==2 else -1
        if not 0<=position<=self.length:raise ValueError('nested archive seek exceeds member')
        self.position=position;return position
    def read(self, size):
        if size<0:raise ValueError('unbounded nested archive read refused')
        self.source.seek(self.offset+self.position)
        raw=self.source.read(min(size,self.length-self.position));self.position+=len(raw);return raw
    def close(self):pass


class StrictArchive:
    """Only the exporter's finite plain USTAR subset: no extraction, PAX, links or compression."""
    def __init__(self, filename, expected_sha256, region=None):
        if region is None:
            descriptor = os.open(filename, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
            self.source = os.fdopen(descriptor, "rb")
        else:
            self.source=ArchiveRegion(*region);descriptor=self.source.fileno()
        try:
            self.before = os.fstat(descriptor)
            self.size=self.before.st_size if region is None else region[2]
            if not stat.S_ISREG(self.before.st_mode) or self.size > MAX_ARCHIVE_BYTES:
                raise ValueError("archive is not a bounded regular file")
            if expected_sha256 is not None:
                if not re.fullmatch(r"[0-9a-f]{64}", expected_sha256):
                    raise ValueError("expected archive SHA-256 is malformed")
                digest = hashlib.sha256()
                hashed = 0
                while True:
                    chunk = self.source.read(1024 * 1024)
                    if not chunk:
                        break
                    hashed += len(chunk)
                    if hashed > MAX_ARCHIVE_BYTES:
                        raise ValueError("archive grew beyond its qualified byte bound")
                    digest.update(chunk)
                if digest.hexdigest() != expected_sha256:
                    raise ValueError("archive hash differs from independently retained identity")
                self.source.seek(0)
        except BaseException:
            self.source.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        after = os.fstat(self.source.fileno())
        self.source.close()
        identity = lambda value: (value.st_dev, value.st_ino, value.st_size, value.st_mtime_ns, value.st_ctime_ns)
        if identity(self.before) != identity(after):
            raise ValueError("archive changed during verification")
        return False

    def __iter__(self):
        count = 0
        while True:
            header = self.source.read(512)
            if len(header) != 512:
                raise ValueError("truncated USTAR header")
            if header == bytes(512):
                if self.source.read(512) != bytes(512) or self.source.tell() != self.size:
                    raise ValueError("invalid archive ending or trailing data")
                return
            count += 1
            if count > MAX_MEMBERS or header[156:157] != b"0" or header[257:265] != b"ustar\x0000" or any(header[345:500]):
                raise ValueError("unsupported archive header, extension, link or member limit")
            def octal(value):
                raw = value.rstrip(b"\x00 ")
                if not re.fullmatch(rb"[0-7]+", raw):
                    raise ValueError("invalid USTAR numeric field")
                return int(raw, 8)
            checksum = octal(header[148:156])
            if checksum != sum(header[:148]) + 8 * 32 + sum(header[156:]):
                raise ValueError("USTAR checksum mismatch")
            name = header[:100].split(b"\x00", 1)[0].decode("utf-8", errors="strict")
            size = octal(header[124:136])
            offset = self.source.tell()
            padded = ((size + 511) // 512) * 512
            if size > MAX_ARCHIVE_BYTES or offset + padded + 1024 > self.size:
                raise ValueError("USTAR member exceeds archive bounds")
            member = SimpleNamespace(name=name, size=size, offset=offset, isfile=lambda: True)
            yield member
            self.source.seek(offset + size)
            if self.source.read(padded - size) != bytes(padded - size):
                raise ValueError("nonzero archive padding")

    def extractfile(self, member):
        return BoundedMember(self.source, member)


def verify(filename, expected_sha256=None, _region=None, _depth=0, _budget=None, _capture=None):
    with StrictArchive(filename, expected_sha256, _region) as archive:
        members = {}
        total = 0
        for member in archive:
            if len(members) >= MAX_MEMBERS or member.name in members:
                raise ValueError("duplicate member or member count exceeded")
            if not member.isfile() or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,199}", member.name):
                raise ValueError("unsafe or unsupported archive member")
            if any(part in ("", ".", "..") for part in member.name.split("/")):
                raise ValueError("archive path traversal")
            if member.size < 0:
                raise ValueError("negative member size")
            total += member.size
            if total > MAX_ARCHIVE_BYTES:
                raise ValueError("bundle exceeds qualified verifier bound")
            members[member.name] = member

        def data(name):
            member = members.get(name)
            if member is None or member.size > MAX_JSON_BYTES:
                raise ValueError("missing or oversized metadata: " + name)
            handle = archive.extractfile(member)
            if handle is None:
                raise ValueError("unreadable member")
            with handle:
                value = handle.read(MAX_JSON_BYTES + 1)
            if len(value) != member.size:
                raise ValueError("truncated member")
            return value

        if _budget is not None:
            _budget[0]+=len(members)
            if _budget[0]>MAX_MEMBERS:raise ValueError('aggregate case/nested member bound exceeded')
        manifest_bytes = data("manifest.json")
        manifest_digest = data("manifest.sha256").decode("ascii").strip()
        if hashlib.sha256(manifest_bytes).hexdigest() != manifest_digest:
            raise ValueError("manifest hash mismatch")
        manifest = json.loads(manifest_bytes)
        if manifest.get('schema')=='forensic-case-export/v1':
            if _depth:raise ValueError('case report nesting deeper than one is refused')
            return validate_case_export(archive,members,data,manifest_bytes,manifest,_budget or [len(members)])
        if manifest.get('schema')=='forensic-case-export/v2':
            if _depth:raise ValueError('case report nesting deeper than one is refused')
            return validate_printable_case_export(archive,members,data,manifest_bytes,manifest,_budget or [len(members)])
        if manifest.get('schema')=='forensic-investigator-export/v1':
            if _depth:raise ValueError('investigator report nesting deeper than one is refused')
            import importlib.util
            from pathlib import Path
            helper=Path(__file__).resolve().with_name('verify-investigator-report.py')
            spec=importlib.util.spec_from_file_location('_trusted_investigator_report_verifier',helper)
            module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
            return module.validate(archive,members,data,manifest_bytes,manifest,_budget or [len(members)],globals())
        if manifest.get("schema") != "forensic-export/v1" or not isinstance(manifest.get("files"), list):
            raise ValueError("unsupported export manifest")
        expected_names = {"manifest.json", "manifest.sha256"}
        for entry in manifest["files"]:
            name = entry["path"]
            if name in expected_names:
                raise ValueError("manifest has duplicate file")
            expected_names.add(name)
            member = members.get(name)
            if member is None or member.size != entry["byteLength"]:
                raise ValueError("missing file or byte count mismatch: " + name)
            digest = hashlib.sha256()
            handle = archive.extractfile(member)
            if handle is None:
                raise ValueError("unreadable member")
            count = 0
            with handle:
                while True:
                    chunk = handle.read(1024 * 1024)
                    if not chunk:
                        break
                    count += len(chunk)
                    digest.update(chunk)
            if count != member.size or digest.hexdigest() != entry["sha256"]:
                raise ValueError("artifact hash mismatch: " + name)
        if set(members) != expected_names:
            raise ValueError("archive contains unmanifested files")
        receipt_bytes = data("receipt.json")
        if hashlib.sha256(receipt_bytes).hexdigest() != manifest["receiptSha256"]:
            raise ValueError("receipt seal mismatch")
        receipt = json.loads(receipt_bytes)
        if receipt.get("schema") != "forensic-receipt/v1" or receipt.get("id") != manifest["receiptId"] or receipt.get("caseId") != manifest["caseId"]:
            raise ValueError("receipt binding mismatch")
        spec_bytes = data("experiment.json")
        if hashlib.sha256(spec_bytes).hexdigest() != receipt["specSha256"]:
            raise ValueError("experiment seal mismatch")
        spec = json.loads(spec_bytes)
        validate_execution_profile(spec)
        if spec.get("id") != receipt["experimentId"] or spec.get("caseId") != receipt["caseId"] or spec.get("analyzer") != receipt["analyzer"]:
            raise ValueError("experiment authority mismatch")
        if [entry["artifact"] for entry in spec["inputs"]] != receipt["inputs"]:
            raise ValueError("receipt input binding mismatch")
        artifacts = json.loads(data("artifacts.json"))
        derivations = json.loads(data("derivations.json"))
        acquisitions = json.loads(data("acquisitions.json"))
        lineage_specs = {}
        lineage_materials = {}
        for entry in json.loads(data("lineage-experiments.json")):
            if entry["id"] in lineage_specs or hashlib.sha256(entry["materialJson"].encode("utf-8")).hexdigest() != entry["sha256"]:
                raise ValueError("lineage experiment hash mismatch or duplicate identity")
            material = json.loads(entry["materialJson"])
            validate_execution_profile(material)
            if material["id"] != entry["id"] or material["caseId"] != receipt["caseId"]:
                raise ValueError("foreign lineage experiment")
            lineage_specs[entry["id"]] = material
            lineage_materials[entry["id"]] = entry["materialJson"]
        if lineage_specs.get(spec["id"]) != spec:
            raise ValueError("main experiment differs from lineage specification")
        by_id = {entry["artifact"]["id"]: entry for entry in artifacts}
        if len(by_id) != len(artifacts):
            raise ValueError("duplicate artifact identity")
        for artifact in receipt["inputs"] + receipt["outputs"]:
            if by_id.get(artifact["id"], {}).get("artifact") != artifact:
                raise ValueError("artifact manifest binding mismatch")
        files = {entry["path"]: entry for entry in manifest["files"]}
        omitted = []
        for entry in artifacts:
            artifact = entry["artifact"]
            if entry["file"] is None:
                if artifact["storage"] != "originals" or manifest["includeOriginals"]:
                    raise ValueError("unpermitted omitted artifact")
                omitted.append(artifact["id"])
            elif entry["file"] not in files or files[entry["file"]]["sha256"] != artifact["sha256"] or files[entry["file"]]["byteLength"] != artifact["byteLength"]:
                raise ValueError("artifact file binding mismatch")
        by_output = {entry["output"]["id"]: entry for entry in derivations}
        if len(by_output) != len(derivations):
            raise ValueError("duplicate derivation")
        for artifact in receipt["outputs"]:
            derivation = by_output.get(artifact["id"])
            if not derivation or derivation["output"] != artifact or derivation["attemptId"] != receipt["attemptId"] or derivation["experimentId"] != receipt["experimentId"]:
                raise ValueError("output lineage mismatch")
        for derivation in derivations:
            if not derivation["parents"] or any(parent["id"] not in by_id or by_id[parent["id"]]["artifact"] != parent for parent in derivation["parents"]):
                raise ValueError("derivation parent missing")
            parent_spec = lineage_specs.get(derivation["experimentId"])
            parents_bound = parent_spec and (inspection_display_parent(derivation, parent_spec, by_output)
                if parent_spec['analyzer'].get('id') == 'video-inspection' and derivation['output'].get('role') == 'display-proxy'
                else capture_residual_display_parent(derivation, parent_spec, by_output)
                if parent_spec['analyzer'].get('id') == 'capture-residual' and derivation['output'].get('role') == 'display-proxy'
                else audio_display_parent(derivation, parent_spec, by_output)
                if parent_spec['analyzer'].get('id') == 'audio-inspection' and derivation['output'].get('role') == 'display-proxy'
                else audio_window_display_parent(derivation, parent_spec, by_output)
                if parent_spec['analyzer'].get('id') == 'audio-window-inspection' and derivation['output'].get('role') == 'display-proxy'
                else video_window_display_parent(derivation, parent_spec, by_output)
                if parent_spec['analyzer'].get('id') == 'video-window-inspection' and derivation['output'].get('role') == 'display-proxy'
                else derivation['parents'] == [entry['artifact'] for entry in parent_spec['inputs']])
            if (not parent_spec or derivation["caseId"] != receipt["caseId"] or derivation["analyzer"] != parent_spec["analyzer"]
                    or derivation["parametersSha256"] != parent_spec["parametersSha256"]
                    or not parents_bound):
                raise ValueError("derivation authority differs from frozen experiment")
            if by_id.get(derivation["output"]["id"], {}).get("artifact") != derivation["output"]:
                raise ValueError("derived output identity missing")
        by_original = {entry["original"]["id"]: entry for entry in acquisitions}
        if len(by_original) != len(acquisitions):
            raise ValueError("duplicate source acquisition")
        visiting, visited = set(), set()

        def lineage(artifact_id):
            if artifact_id in visiting:
                raise ValueError("derivation cycle")
            if artifact_id in visited:
                return
            visiting.add(artifact_id)
            artifact = by_id[artifact_id]["artifact"]
            if artifact["storage"] == "originals":
                acquisition = by_original.get(artifact_id)
                if not acquisition or acquisition["caseId"] != receipt["caseId"] or acquisition["original"] != artifact:
                    raise ValueError("original lacks this case's acquisition identity")
            else:
                derivation = by_output.get(artifact_id)
                if not derivation:
                    raise ValueError("derived input lacks closed lineage")
                for parent in derivation["parents"]:
                    lineage(parent["id"])
            visiting.remove(artifact_id)
            visited.add(artifact_id)

        for artifact_id in by_id:
            lineage(artifact_id)
        if spec.get('analyzer', {}).get('id') == 'visual-continuity':
            def continuity_artifact_bytes(artifact, maximum):
                entry = by_id.get(artifact['id'])
                if (not entry or entry.get('artifact') != artifact or entry.get('file') is None
                        or artifact['byteLength'] > maximum or members[entry['file']].size > maximum):
                    raise ValueError('visual continuity parent integrity: missing or oversized retained JSON artifact')
                return data(entry['file'])
            validate_visual_continuity(spec, receipt, lineage_specs, lineage_materials, by_id, by_output,
                                       by_original, continuity_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'capture-residual':
            def capture_artifact_bytes(artifact, maximum):
                entry = by_id.get(artifact['id'])
                member = members.get(entry['file']) if entry and entry.get('file') is not None else None
                if (not entry or entry.get('artifact') != artifact or not member
                        or artifact['byteLength'] > maximum or member.size != artifact['byteLength']):
                    raise ValueError('capture residual parent integrity: missing or oversized retained artifact')
                with archive.extractfile(member) as handle:
                    raw = handle.read(maximum + 1)
                if len(raw) != artifact['byteLength']:
                    raise ValueError('capture residual parent integrity: truncated retained artifact')
                return raw
            validate_capture_residual(spec, receipt, lineage_specs, lineage_materials, by_id, by_output,
                                      by_original, capture_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'audio-inspection':
            def audio_artifact_bytes(artifact, maximum):
                entry = by_id.get(artifact['id'])
                member = members.get(entry['file']) if entry and entry.get('file') is not None else None
                if (not entry or entry.get('artifact') != artifact or not member
                        or artifact['byteLength'] > maximum or member.size != artifact['byteLength']):
                    raise ValueError('audio inspection integrity: missing or oversized retained artifact')
                with archive.extractfile(member) as handle:
                    raw = handle.read(maximum + 1)
                if len(raw) != artifact['byteLength']:
                    raise ValueError('audio inspection integrity: truncated retained artifact')
                return raw
            validate_audio_inspection(spec, receipt, by_output, audio_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'audio-window-inspection':
            def audio_window_artifact_bytes(artifact,maximum):
                entry=by_id.get(artifact['id']);member=members.get(entry['file'])if entry and entry.get('file')is not None else None
                if not entry or entry.get('artifact')!=artifact or not member or artifact['byteLength']>maximum or member.size!=artifact['byteLength']:
                    raise ValueError('audio window integrity: missing or oversized retained artifact')
                with archive.extractfile(member)as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('audio window integrity: truncated retained artifact')
                return raw
            validate_audio_window(spec,receipt,by_output,audio_window_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'video-window-inspection':
            def video_window_artifact_bytes(artifact,maximum):
                entry=by_id.get(artifact['id']);member=members.get(entry['file'])if entry and entry.get('file')is not None else None
                if not entry or entry.get('artifact')!=artifact or not member or artifact['byteLength']>maximum or member.size!=artifact['byteLength']:
                    raise ValueError('video window integrity: missing or oversized retained artifact')
                with archive.extractfile(member)as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('video window integrity: truncated retained artifact')
                return raw
            validate_video_window(spec,receipt,by_output,video_window_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'video-navigation':
            def navigation_artifact_bytes(artifact, maximum):
                entry=by_id.get(artifact['id'])
                member=members.get(entry['file']) if entry and entry.get('file')is not None else None
                if (not entry or entry.get('artifact')!=artifact or not member
                        or artifact['byteLength']>maximum or member.size!=artifact['byteLength']):
                    raise ValueError('video navigation integrity: missing or oversized retained artifact')
                with archive.extractfile(member)as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('video navigation integrity: truncated retained artifact')
                return raw
            validate_video_navigation(spec,receipt,by_output,navigation_artifact_bytes)
        if spec.get('analyzer', {}).get('id') == 'audio-navigation':
            def audio_navigation_artifact_bytes(artifact,maximum):
                entry=by_id.get(artifact['id']);member=members.get(entry['file'])if entry and entry.get('file')is not None else None
                if not entry or entry.get('artifact')!=artifact or not member or artifact['byteLength']>maximum or member.size!=artifact['byteLength']:
                    raise ValueError('audio navigation integrity: missing or oversized retained artifact')
                with archive.extractfile(member)as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('audio navigation integrity: truncated retained artifact')
                return raw
            validate_audio_navigation(spec,receipt,by_output,audio_navigation_artifact_bytes)
        if spec.get('analyzer', {}).get('id') in ('metadata','container') and spec['analyzer'].get('version') == '2':
            def metadata_context_artifact_bytes(artifact,maximum):
                entry=by_id.get(artifact['id']);member=members.get(entry['file'])if entry and entry.get('file')is not None else None
                if not entry or entry.get('artifact')!=artifact or not member or artifact['byteLength']>maximum or member.size!=artifact['byteLength']:
                    raise ValueError('metadata context integrity: missing or oversized retained artifact')
                with archive.extractfile(member)as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('metadata context integrity: truncated retained artifact')
                return raw
            validate_metadata_context(spec,receipt,by_output,metadata_context_artifact_bytes)
        known_result=None
        if 'known-transformations.json' in members:
            def declared_manifest_bytes(artifact, maximum):
                entry=by_id.get(artifact['id']);member=members.get(entry['file']) if entry and entry.get('file')is not None else None
                if not entry or entry.get('artifact')!=artifact or not member or member.size!=artifact['byteLength'] or member.size>maximum:
                    raise ValueError('known transformation integrity: missing or oversized acquired manifest')
                with archive.extractfile(member) as handle:raw=handle.read(maximum+1)
                if len(raw)!=artifact['byteLength']:raise ValueError('known transformation integrity: truncated acquired manifest')
                return raw
            known_result=validate_known_transformations(data('known-transformations.json'),spec,receipt,by_id,by_output,by_original,declared_manifest_bytes)
        result={"status": "verified", "receiptSha256": manifest["receiptSha256"], "filesVerified": len(files), "originalsOmitted": omitted,
                "limits": "Integrity relative to this package, not acquisition authenticity, trusted time, or legal chain of custody."}
        if known_result is not None:result['knownTransformations']=known_result
        notice=worker_failure_notice(receipt)
        if notice is not None:result['recordedFailure']={'completion':'failed','recordedBy':'cockpit-forensic-worker/v1','outcome':notice[0],'reasonCode':notice[1],'publicObservations':0}
        if _capture is not None:
            _capture.update(manifest=manifest,receipt={**receipt,'receiptSha256':manifest['receiptSha256']},specification={**spec,'specSha256':receipt['specSha256']},acquisitions=acquisitions,artifacts=artifacts,derivations=derivations,
                knownTransformations=json.loads(data('known-transformations.json')) if known_result is not None else None)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle")
    parser.add_argument("--expected-sha256", help="Independently retained archive digest")
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.bundle, args.expected_sha256), sort_keys=True))
    except (OSError, ValueError, KeyError, TypeError, RecursionError) as error:
        print(json.dumps({"status": "invalid", "error": str(error)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
