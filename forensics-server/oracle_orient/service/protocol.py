"""Closed Cockpit-only local protocol; no request may name code or a path."""
import hashlib
import json
import math
import re

PROTOCOL = 'forensics-service/v1'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
SHA = re.compile(r'^[0-9a-f]{64}$')
SPATIAL_ANALYZERS = ('spatial-dataset','gaussian-train','spatial-render','spatial-evaluate','scene-consistency')
GPU_ANALYZERS = ('gaussian-train','spatial-render','spatial-runtime-probe')
GPU_PROFILE = {'schema':'forensic-gpu-profile/v1','id':'spatial-cuda/v1','addressSpaceBytes':1099511627776,'maxTasks':64,'deviceMemoryBudgetBytes':8589934592}
ANALYZERS = ('container', 'metadata', 'c2pa', 'native-frames', 'image-measurements', 'frame-selection', 'scene-geometry', 'arc-analysis', *SPATIAL_ANALYZERS, 'spatial-runtime-probe', 'oracle-orient-validate')
CAPABILITIES = {'maxInputBytes': 1073741824, 'maxPixels': 16777216, 'maxDecodedFrames': 256, 'maxDurationSeconds': 60, 'maxOutputs': 64, 'maxOutputBytes': 268435456, 'maxTasks':32}
MAX_REQUEST = 262144
MAX_RESPONSE = 8388608

class Refusal(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

def canonical(value):
    def check(v, depth=0):
        if depth > 64:
            raise Refusal('invalid-json', 'JSON nesting exceeds 64')
        if isinstance(v, float):
            if not math.isfinite(v) or v == 0 and math.copysign(1,v) < 0:
                raise Refusal('invalid-json', 'Non-finite and negative-zero values are forbidden')
        elif isinstance(v, int) and not isinstance(v, bool):
            if abs(v) > 9007199254740991:
                raise Refusal('invalid-json', 'Integer exceeds interoperable exact range')
        elif isinstance(v, str):
            v.encode('utf-8', errors='strict')
        elif isinstance(v, list):
            for x in v: check(x, depth+1)
        elif isinstance(v, dict):
            for k,x in v.items():
                if not isinstance(k,str): raise Refusal('invalid-json','Object key is not text')
                check(k,depth+1);check(x,depth+1)
        elif v is not None and not isinstance(v,bool):
            raise Refusal('invalid-json','Unsupported JSON value')
    check(value)
    # Protocol and identity materials use integers/strings, not float rendering.
    return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)

def digest(value): return hashlib.sha256(canonical(value).encode()).hexdigest()
def closed(value, keys, what):
    if not isinstance(value,dict) or set(value) != set(keys):
        raise Refusal('invalid-request', what+' has missing or unknown keys')
    return value

def integer(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise Refusal('invalid-request','Integer outside declared bounds')
    return value

def resources(analyzer):
    if analyzer in GPU_ANALYZERS:return {'ramBytes':17179869184,'scratchBytes':268435456,'threads':2,'timeoutSeconds':1800 if analyzer=='gaussian-train' else 300 if analyzer=='spatial-render' else 120,'gpu':True,'gpuProfile':dict(GPU_PROFILE)}
    return {'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':1800 if analyzer=='scene-geometry' else 300 if analyzer in ('native-frames','image-measurements','arc-analysis') else 120,'gpu':False}

def parameters(analyzer, value):
    if analyzer=='oracle-orient-validate':
        from spatial_oracle_orient_contract import binding
        from spatial_policy import parameters as spatial_parameters
        if not isinstance(value,dict) or 'oracleOrient' not in value:raise Refusal('invalid-parameters','Oracle preflight requires explicit authority')
        binding(value['oracleOrient'],analyzer)
        spatial_parameters('gaussian-train',{k:v for k,v in value.items() if k!='oracleOrient'})
        return value
    if analyzer in SPATIAL_ANALYZERS:
        from spatial_policy import parameters as spatial_parameters
        if isinstance(value,dict) and sum(k in value for k in ('d3','capacity','topology','oracleInit','oracleScale','oracleOrient')) > 1:raise Refusal('invalid-parameters','Mixed scoped execution authority')
        if isinstance(value,dict) and 'oracleOrient' in value:
            from spatial_oracle_orient_contract import binding
            binding(value['oracleOrient'],analyzer)
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='oracleOrient'})
            return value
        if isinstance(value,dict) and 'd3' in value:
            from spatial_d3_contract import binding
            binding(value['d3'],analyzer)
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='d3'})
            return value
        if isinstance(value,dict) and 'topology' in value:
            from spatial_topology_contract import binding
            binding(value['topology'],analyzer)
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='topology'})
            return value
        if isinstance(value,dict) and 'capacity' in value:
            from spatial_capacity_contract import binding
            binding(value['capacity'],analyzer)
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='capacity'})
            return value
        if isinstance(value,dict) and 'oracleScale' in value:
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='oracleScale'})
            return value
        if isinstance(value,dict) and 'oracleInit' in value:
            spatial_parameters(analyzer,{k:v for k,v in value.items() if k!='oracleInit'})
            return value
        return spatial_parameters(analyzer,value)
    if analyzer=='spatial-runtime-probe':
        closed(value,['version'],'GPU qualification parameters')
        if value['version']!='spatial-runtime-probe/v1':raise Refusal('invalid-request','Unknown GPU qualification version')
        return value
    if analyzer in ('frame-selection','scene-geometry','arc-analysis'):
        from geometry_policy import parameters as geometry_parameters
        return geometry_parameters(analyzer,value)
    if analyzer == 'container':
        closed(value,['maxPackets'],'Container parameters');integer(value['maxPackets'],1,1024)
    elif analyzer in ('metadata','c2pa'):
        closed(value,[],'Parameters')
    elif analyzer in ('native-frames','image-measurements'):
        closed(value,['streamIndex','frameOrdinals'],'Native parameters');integer(value['streamIndex'],0,31)
        frames=value['frameOrdinals']
        if not isinstance(frames,list) or not 1<=len(frames)<=16:
            raise Refusal('invalid-request','Choose 1–16 exact decoded frame ordinals')
        for frame in frames:integer(frame,0,255)
        if sorted(set(frames)) != frames:raise Refusal('invalid-request','Frame ordinals must be unique and ascending')
    else:raise Refusal('unknown-analyzer','Unregistered analyzer')
    return value

def request(value):
    if not isinstance(value,dict) or value.get('version') != 1 or type(value.get('version')) is not int:
        raise Refusal('invalid-request','Unsupported protocol version')
    action=value.get('action')
    if action=='registry':return closed(value,['version','action'],'Registry request')
    common=['version','action','attemptId','leaseToken']
    keys=common+['specSha256','analyzer','inputs','parameters','resources'] if action=='execute' else common+['receiptSha256','resultManifestSha256'] if action=='qualify' else common
    closed(value,keys,'Request')
    if action not in ('execute','status','cancel','qualify'):raise Refusal('invalid-request','Unsupported action')
    if not isinstance(value['attemptId'],str) or not UUID.fullmatch(value['attemptId']):raise Refusal('invalid-request','Invalid attempt UUID')
    if not isinstance(value['leaseToken'],str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,128}',value['leaseToken']):raise Refusal('invalid-request','Invalid lease token')
    if action=='qualify':
        for key in ('receiptSha256','resultManifestSha256'):
            if not isinstance(value[key],str) or not SHA.fullmatch(value[key]):raise Refusal('invalid-request','Invalid qualification receipt identity')
    if action != 'execute':return value
    a=closed(value['analyzer'],['id','version','implementationSha256','environmentSha256'],'Analyzer revision')
    if a['id'] not in ANALYZERS or a['version'] != '1':raise Refusal('unknown-analyzer','Unregistered analyzer revision')
    for sha in (value['specSha256'],a['implementationSha256'],a['environmentSha256']):
        if not isinstance(sha,str) or not SHA.fullmatch(sha):raise Refusal('invalid-request','Invalid SHA-256')
    geometry=a['id'] in ('frame-selection','scene-geometry','arc-analysis')
    spatial=a['id'] in SPATIAL_ANALYZERS or a['id']=='oracle-orient-validate'
    if not isinstance(value['inputs'],list) or not 1<=len(value['inputs'])<=(64 if geometry or spatial else 1):raise Refusal('invalid-request','Input count exceeds the registered stage bound')
    total=0
    for ordinal,i in enumerate(value['inputs']):
        closed(i,['evidenceId','sha256','byteLength','role','ordinal']+(['storage','artifactId'] if geometry or spatial else []),'Input')
        if not isinstance(i['evidenceId'],str) or not UUID.fullmatch(i['evidenceId']) or not isinstance(i['sha256'],str) or not SHA.fullmatch(i['sha256']):raise Refusal('invalid-request','Invalid input identity')
        integer(i['byteLength'],0,CAPABILITIES['maxInputBytes']);total+=i['byteLength']
        if i['ordinal']!=ordinal or type(i['ordinal']) is not int:raise Refusal('invalid-request','Input order is not canonical')
        if spatial:
            from spatial_policy import input_roles
            if i['storage']!='derived' or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']) or i['role'] not in input_roles('gaussian-train' if a['id']=='oracle-orient-validate' else a['id']):raise Refusal('invalid-request','Invalid scoped spatial input')
        elif geometry:
            if i['storage'] not in ('originals','derived') or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']) or i['role'] not in ('native-frame-report','native-frame','geometry-display-input','frame-selection','geometry-solution','geometry-sensitivity','camera-calibration'):raise Refusal('invalid-request','Invalid scoped geometry input')
            if (i['storage']=='originals') != (i['role']=='camera-calibration'):raise Refusal('invalid-request','Geometry consumes adopted native data, except explicit calibration evidence')
        elif i['role']!='source':raise Refusal('invalid-request','Input must be source ordinal zero')
    if total>CAPABILITIES['maxInputBytes']:raise Refusal('invalid-request','Aggregate source byte budget exceeded')
    parameters(a['id'],value['parameters'])
    if canonical(value['resources']) != canonical(resources(a['id'])):raise Refusal('invalid-request','Resources differ from registered requirements')
    return value
