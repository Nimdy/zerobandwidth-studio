"""Closed Cockpit-only local protocol; no request may name code or a path."""
import hashlib
import json
import math
import re

PROTOCOL = 'forensics-service/v1'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
SHA = re.compile(r'^[0-9a-f]{64}$')
SPATIAL_ANALYZERS = ('spatial-dataset','gaussian-train','spatial-render','spatial-evaluate','scene-consistency')
GPU_ANALYZERS = ('gaussian-train','spatial-render','spatial-runtime-probe','research-scene-render','gaussian-reconstruction','learned-geometry')
GPU_PROFILE = {'schema':'forensic-gpu-profile/v1','id':'spatial-cuda/v1','addressSpaceBytes':1099511627776,'maxTasks':64,'deviceMemoryBudgetBytes':8589934592}
ANALYZERS = ('container', 'metadata', 'c2pa', 'native-frames', 'image-measurements', 'frame-selection', 'scene-geometry', 'arc-analysis', 'jpeg-structure', 'pixel-domain', 'video-timing', 'video-inspection', 'visual-continuity', 'capture-residual', 'audio-inspection', 'video-navigation', 'audio-navigation', 'audio-window-inspection', 'video-window-inspection', *SPATIAL_ANALYZERS, 'spatial-runtime-probe', 'photo-normalization', 'scene-geometry-incremental', 'scene-geometry-localize', 'gaussian-reconstruction', 'learned-geometry')
CAPABILITIES = {'maxInputBytes': 1073741824, 'maxPixels': 16777216, 'maxDecodedFrames': 256, 'maxDurationSeconds': 60, 'maxOutputs': 64, 'maxOutputBytes': 268435456, 'maxTasks':32}
# The declared CPU thread count of the separately versioned incremental registration method.
INCREMENTAL_THREADS = 4
# The registered input bound of a multi-input stage (geometry, spatial, continuity, residual). The incremental
# registration method declares its own (incremental_policy.MAX_INPUTS); Cockpit pins both by value.
STAGE_MAX_INPUTS = 64
MAX_REQUEST = 262144
MAX_RESPONSE = 8388608
CURRENT_REVISIONS = {name:'2' if name in ('metadata','container','audio-inspection') else '1' for name in ANALYZERS}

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
    if analyzer=='learned-geometry':
        # Its own named profile (12 GiB device budget); no other analyzer's tuple or profile changes.
        from learned_geometry_policy import GPU_RESOURCES as LEARNED_RESOURCES
        return {**LEARNED_RESOURCES,'gpuProfile':dict(LEARNED_RESOURCES['gpuProfile'])}
    if analyzer=='gaussian-reconstruction':
        from reconstruction_policy import GPU_RESOURCES
        return {**GPU_RESOURCES,'gpuProfile':dict(GPU_PROFILE)}
    if analyzer=='scene-geometry-localize':
        from reconstruction_policy import LOCALIZE_RESOURCES
        return dict(LOCALIZE_RESOURCES)
    if analyzer in GPU_ANALYZERS:return {'ramBytes':17179869184,'scratchBytes':268435456,'threads':2,'timeoutSeconds':1800 if analyzer=='gaussian-train' else 300 if analyzer in ('spatial-render','research-scene-render') else 120,'gpu':True,'gpuProfile':dict(GPU_PROFILE)}
    if analyzer=='scene-geometry-incremental':return {'ramBytes':2147483648,'scratchBytes':268435456,'threads':INCREMENTAL_THREADS,'timeoutSeconds':1800,'gpu':False}
    return {'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':1800 if analyzer=='scene-geometry' else 900 if analyzer=='video-window-inspection' else 300 if analyzer in ('native-frames','image-measurements','arc-analysis','photo-normalization') else 120,'gpu':False}

def parameters(analyzer, value):
    if analyzer=='audio-navigation':
        from audio_navigation import validate_policy,AudioNavigationError
        try:validate_policy(value)
        except (AudioNavigationError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='video-navigation':
        from video_navigation import validate_policy,NavigationError
        try:validate_policy(value)
        except (NavigationError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='audio-inspection':
        from audio_inspection import validate_policy,AudioInspectionError
        try:validate_policy(value)
        except (AudioInspectionError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='audio-window-inspection':
        from audio_window import validate_policy,AudioWindowError
        try:validate_policy(value)
        except (AudioWindowError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='video-window-inspection':
        from video_window import validate_policy,VideoWindowError
        try:validate_policy(value)
        except (VideoWindowError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='capture-residual':
        from capture_residual import validate_parameters,CaptureResidualError
        try:validate_parameters(value)
        except (CaptureResidualError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='visual-continuity':
        from visual_continuity import validate_parameters,ContinuityError
        try:validate_parameters(value)
        except (ContinuityError,ValueError,KeyError,TypeError) as error:raise Refusal('invalid-request',str(error))
        return value
    if analyzer=='video-inspection':
        closed(value,['version','streamIndex','startOrdinal','frameCount'],'Video-inspection parameters')
        if value['version']!='video-inspection/v1':raise Refusal('invalid-request','Unknown video-inspection method version')
        integer(value['streamIndex'],0,31);integer(value['startOrdinal'],0,8190);integer(value['frameCount'],2,16)
        if value['startOrdinal']+value['frameCount']>8192:raise Refusal('invalid-request','Selected inspection window exceeds decoded ordinal8191')
        return value
    if analyzer=='video-timing':
        closed(value,['version','streamIndex','startOrdinal','frameCount'],'Video-timing parameters')
        if value['version']!='video-timing/v1':raise Refusal('invalid-request','Unknown video-timing method version')
        integer(value['streamIndex'],0,31);integer(value['startOrdinal'],0,254);integer(value['frameCount'],2,32)
        if value['startOrdinal']+value['frameCount']>256:raise Refusal('invalid-request','Selected timing interval exceeds decoded ordinal255')
        return value
    if analyzer=='pixel-domain':
        closed(value,['version','streamIndex','frameOrdinals'],'Pixel-domain parameters')
        if value['version']!='pixel-domain/v1':raise Refusal('invalid-request','Unknown pixel-domain method version')
        integer(value['streamIndex'],0,31)
        if type(value['frameOrdinals'])is not list or len(value['frameOrdinals'])!=1:raise Refusal('invalid-request','Pixel diagnostics require exactly one decoded ordinal')
        integer(value['frameOrdinals'][0],0,255)
        return value
    if analyzer=='jpeg-structure':
        closed(value,['version'],'JPEG structure parameters')
        if value['version']!='jpeg-structure/v1':raise Refusal('invalid-request','Unknown JPEG structure method version')
        return value
    if analyzer=='research-scene-render':
        from research_scene import parameters as research_parameters
        return research_parameters(value)
    if analyzer=='learned-geometry':
        from learned_geometry_policy import parameters as learned_parameters
        return learned_parameters(value)
    if analyzer=='gaussian-reconstruction':
        from reconstruction_policy import parameters as reconstruction_parameters
        return reconstruction_parameters(value)
    if analyzer=='scene-geometry-localize':
        from reconstruction_policy import localize_parameters
        return localize_parameters(value)
    if analyzer in SPATIAL_ANALYZERS:
        from spatial_policy import parameters as spatial_parameters
        return spatial_parameters(analyzer,value)
    if analyzer=='spatial-runtime-probe':
        closed(value,['version'],'GPU qualification parameters')
        if value['version']!='spatial-runtime-probe/v1':raise Refusal('invalid-request','Unknown GPU qualification version')
        return value
    if analyzer=='photo-normalization':
        from photo_normalization import validate_policy as photo_policy
        return photo_policy(value)
    if analyzer=='scene-geometry-incremental':
        from incremental_policy import parameters as incremental_parameters
        return incremental_parameters(value)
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

def request(value, *, allow_disabled_research=False):
    return _request(value,allow_disabled_research=allow_disabled_research)

def saved_request(value):
    """Trusted startup reader only; dispatch never accepts an obsolete revision."""
    return _request(value,allow_disabled_research=True,historical_saved=True)

def _request(value, *, allow_disabled_research=False,historical_saved=False):
    if not isinstance(value,dict) or value.get('version') != 1 or type(value.get('version')) is not int:
        raise Refusal('invalid-request','Unsupported protocol version')
    action=value.get('action')
    if action=='registry':return closed(value,['version','action'],'Registry request')
    if action=='admit-research-scene':
        closed(value,['version','action','sceneId','checkpointSha256','configSha256'],'Research admission request')
        from research_scene import enabled,SCENE_ID,CHECKPOINT_SHA,CONFIG_SHA
        if not enabled():raise Refusal('research-admission-refused','Research admission is disabled by default')
        if (value['sceneId'],value['checkpointSha256'],value['configSha256'])!=(SCENE_ID,CHECKPOINT_SHA,CONFIG_SHA):
            raise Refusal('research-admission-refused','Only the exact registered research scene can be admitted')
        return value
    if action in ('admit-reconstruction','admit-learned-geometry'):
        closed(value,['version','action','registrySha256'],'Reconstruction admission request' if action=='admit-reconstruction' else 'Learned-geometry admission request')
        if not isinstance(value['registrySha256'],str) or not SHA.fullmatch(value['registrySha256']):raise Refusal('invalid-request','Invalid registry identity')
        return value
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
    if not isinstance(a['id'],str) or not isinstance(a['version'],str):raise Refusal('invalid-request','Analyzer identity and revision must be text')
    research=a['id']=='research-scene-render'
    if research:
        from research_scene import enabled
        if not enabled() and not allow_disabled_research:raise Refusal('unknown-analyzer','Research scene rendering is disabled by default')
    current='1' if research else CURRENT_REVISIONS.get(a['id'])
    legacy=historical_saved and a['id'] in ('metadata','container','audio-inspection') and a['version']=='1'
    if current is None or a['version']!=current and not legacy:raise Refusal('unknown-analyzer','Unregistered analyzer revision')
    for sha in (value['specSha256'],a['implementationSha256'],a['environmentSha256']):
        if not isinstance(sha,str) or not SHA.fullmatch(sha):raise Refusal('invalid-request','Invalid SHA-256')
    geometry=a['id'] in ('frame-selection','scene-geometry','arc-analysis','scene-geometry-incremental')
    incremental=a['id']=='scene-geometry-incremental'
    spatial=a['id'] in SPATIAL_ANALYZERS
    continuity=a['id']=='visual-continuity'
    residual=a['id']=='capture-residual'
    reconstruction=a['id'] in ('gaussian-reconstruction','scene-geometry-localize')
    learned=a['id']=='learned-geometry'
    if research:
        if value['inputs']!=[]:raise Refusal('invalid-request','Research scene inputs resolve only the fixed verified archive')
    elif learned:
        from learned_geometry_policy import MIN_INPUTS as LEARNED_MIN,MAX_INPUTS as LEARNED_MAX
        if not isinstance(value['inputs'],list) or not LEARNED_MIN<=len(value['inputs'])<=LEARNED_MAX:raise Refusal('invalid-request','Input count exceeds the registered stage bound')
    elif reconstruction:
        from reconstruction_policy import input_roles,MAX_INPUTS
        if not isinstance(value['inputs'],list) or not 1<=len(value['inputs'])<=MAX_INPUTS:raise Refusal('invalid-request','Input count exceeds the registered stage bound')
    elif incremental:
        from incremental_policy import MAX_INPUTS as INCREMENTAL_MAX_INPUTS
        if not isinstance(value['inputs'],list) or not 1<=len(value['inputs'])<=INCREMENTAL_MAX_INPUTS:raise Refusal('invalid-request','Input count exceeds the registered stage bound')
    elif not isinstance(value['inputs'],list) or not 1<=len(value['inputs'])<=(STAGE_MAX_INPUTS if geometry or spatial or continuity or residual else 1):raise Refusal('invalid-request','Input count exceeds the registered stage bound')
    total=0
    for ordinal,i in enumerate(value['inputs']):
        closed(i,['evidenceId','sha256','byteLength','role','ordinal']+(['storage','artifactId'] if geometry or spatial or continuity or residual or reconstruction or learned else []),'Input')
        if not isinstance(i['evidenceId'],str) or not UUID.fullmatch(i['evidenceId']) or not isinstance(i['sha256'],str) or not SHA.fullmatch(i['sha256']):raise Refusal('invalid-request','Invalid input identity')
        integer(i['byteLength'],0,128*1024**2 if a['id'] in ('video-timing','video-inspection','audio-inspection','video-navigation','audio-navigation','audio-window-inspection','video-window-inspection') else 32*1024**2 if a['id'] in ('jpeg-structure','pixel-domain') else 128*1024**2 if a['id']=='photo-normalization' else CAPABILITIES['maxInputBytes']);total+=i['byteLength']
        if i['ordinal']!=ordinal or type(i['ordinal']) is not int:raise Refusal('invalid-request','Input order is not canonical')
        if residual:
            if i['storage']!='derived' or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']):raise Refusal('invalid-request','Invalid closed capture-residual input')
        elif continuity:
            if i['storage']!='derived' or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']) or i['role'] not in ('inspection-report','inspection-native-frame','inspection-display-frame','inspection-support'):raise Refusal('invalid-request','Invalid closed visual-continuity input')
        elif reconstruction or learned:
            if i['storage']!='derived' or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']):raise Refusal('invalid-request','Reconstruction consumes sealed derived artifacts only')
        elif spatial:
            from spatial_policy import input_roles
            if i['storage']!='derived' or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']) or i['role'] not in input_roles(a['id']):raise Refusal('invalid-request','Invalid scoped spatial input')
        elif geometry:
            if i['storage'] not in ('originals','derived') or not isinstance(i['artifactId'],str) or not UUID.fullmatch(i['artifactId']) or i['role'] not in ('native-frame-report','native-frame','geometry-display-input','frame-selection','geometry-solution','geometry-sensitivity','camera-calibration','photo-normalization-record'):raise Refusal('invalid-request','Invalid scoped geometry input')
            if (i['storage']=='originals') != (i['role']=='camera-calibration'):raise Refusal('invalid-request','Geometry consumes adopted native data, except explicit calibration evidence')
        elif i['role']!='source':raise Refusal('invalid-request','Input must be source ordinal zero')
    if total>CAPABILITIES['maxInputBytes']:raise Refusal('invalid-request','Aggregate source byte budget exceeded')
    parameters(a['id'],value['parameters'])
    if reconstruction:input_roles(a['id'],value['inputs'])
    if learned:
        from learned_geometry_policy import input_roles as learned_input_roles,frozen as learned_frozen
        learned_input_roles(value['inputs'],learned_frozen(value['parameters']))
    if residual:
        from capture_residual import expected_inputs,LIMITS
        if total>LIMITS['maxInputClosureBytes'] or value['inputs']!=expected_inputs(value['parameters']):raise Refusal('invalid-request','Capture residual inputs differ from exact sealed four-parent closure')
    if continuity:
        if total>resources(a['id'])['scratchBytes']:raise Refusal('invalid-request','Complete continuity input closure exceeds its fixed 256 MiB bound')
        parent=value['parameters']['parent'];expected=[]
        groups=[('inspection-report',[parent['reportArtifact']]),('inspection-native-frame',parent['nativeArtifacts']),('inspection-display-frame',parent['displayArtifacts']),('inspection-support',parent['supportArtifacts'])]
        for role,artifacts in groups:
            for artifact in artifacts:expected.append({'evidenceId':parent['evidenceId'],'sha256':artifact['sha256'],'byteLength':artifact['byteLength'],'role':role,'ordinal':len(expected),'storage':'derived','artifactId':artifact['id']})
        if value['inputs']!=expected:raise Refusal('invalid-request','Continuity inputs differ from the exact parent receipt artifacts/order')
    if canonical(value['resources']) != canonical(resources(a['id'])):raise Refusal('invalid-request','Resources differ from registered requirements')
    return value
