"""Closed F4 parameters; no path, executable, or arbitrary resource knobs."""
import math
from protocol import Refusal, closed, integer, SHA, UUID

ANALYZERS=('frame-selection','scene-geometry','arc-analysis')

def number(v,low,high):
    if type(v) not in (int,float) or not math.isfinite(v) or not low<=v<=high or v==0 and math.copysign(1,v)<0:raise Refusal('geometry-parameter','Numeric policy outside bounds')

def frame_id(v):
    if not isinstance(v,str):raise Refusal('geometry-parameter','Invalid frame identity')
    parts=v.split(':')
    if len(parts)!=2 or not UUID.fullmatch(parts[0]) or not parts[1].isdigit() or not 0<=int(parts[1])<=255:raise Refusal('geometry-parameter','Invalid frame identity')

def parameters(analyzer,value):
    keys=['policy','frames'] if analyzer=='frame-selection' else ['policy','selectionSha256'] if analyzer=='scene-geometry' else ['policy','geometrySha256','sensitivitySha256']
    if analyzer=='scene-geometry' and 'calibrationSha256' in value:keys.append('calibrationSha256')
    closed(value,keys,'Geometry parameters');p=value['policy']
    if analyzer=='frame-selection':
        closed(p,['version','sourceMode','maxFrames','minSharpness','duplicateDifference','minTemporalDistanceSeconds','sceneChangeThreshold','sceneSegment','excludedFrames','masks'],'Selection policy')
        if p['version']!='frame-selection-policy/v1' or p['sourceMode'] not in ('video','ordered-images','unordered-images'):raise Refusal('geometry-policy','Unsupported frame selection policy')
        integer(p['maxFrames'],2,16);number(p['minSharpness'],0,1e12);number(p['duplicateDifference'],0,.1);number(p['minTemporalDistanceSeconds'],0,60);number(p['sceneChangeThreshold'],0,1);integer(p['sceneSegment'],0,15)
        frames=value['frames']
        if not isinstance(frames,list) or not 1<=len(frames)<=16:raise Refusal('geometry-frames','One to sixteen bound candidates are required')
        ids=[]
        for f in frames:
            closed(f,['id','sourceEvidenceId','receiptId','streamIndex','decodedOrdinal','pts','timeBaseNumerator','timeBaseDenominator','nativeSha256','displaySha256','nativeArtifactId','displayArtifactId','width','height','bitDepth','nativePixelFormat','decoderBuild','conversionPath','displayConversion','statistics','inputOrder'],'Source frame')
            frame_id(f['id']);ids.append(f['id'])
            for key in ('sourceEvidenceId','receiptId','nativeArtifactId','displayArtifactId'):
                if not isinstance(f[key],str) or not UUID.fullmatch(f[key]):raise Refusal('geometry-frame','Invalid source UUID')
            for key in ('nativeSha256','displaySha256','decoderBuild'):
                if not isinstance(f[key],str) or not SHA.fullmatch(f[key]):raise Refusal('geometry-frame','Invalid frame digest')
            integer(f['width'],1,16777216);integer(f['height'],1,16777216);integer(f['streamIndex'],0,31);integer(f['decodedOrdinal'],0,255);integer(f['bitDepth'],8,16);integer(f['inputOrder'],0,15)
            for key in ('pts','timeBaseNumerator','timeBaseDenominator'):
                if not isinstance(f[key],str) or len(f[key])>40:raise Refusal('geometry-frame','Missing exact rational timestamp')
                try:n=int(f[key])
                except ValueError:raise Refusal('geometry-frame','Malformed rational timestamp')
                if str(n)!=f[key] or key!='pts' and n<=0:raise Refusal('geometry-frame','Invalid rational timestamp')
            if not isinstance(f['statistics'],dict) or not isinstance(f['conversionPath'],list) or not isinstance(f['displayConversion'],list) or not isinstance(f['nativePixelFormat'],str):raise Refusal('geometry-frame','Native provenance incomplete')
        if len(set(ids))!=len(ids):raise Refusal('geometry-frame','Frame IDs must be distinct')
        if not isinstance(p['excludedFrames'],list) or len(p['excludedFrames'])>16 or len(set(p['excludedFrames']))!=len(p['excludedFrames']) or any(f not in ids for f in p['excludedFrames']):raise Refusal('geometry-exclusion','Unknown or duplicate excluded frame')
        if not isinstance(p['masks'],list) or len(p['masks'])>64:raise Refusal('geometry-mask','Too many masks')
        for m in p['masks']:
            closed(m,['frameId','x','y','width','height','reason'],'Analyst mask')
            if m['frameId'] not in ids:raise Refusal('geometry-mask','Mask names an unbound frame')
            for key in ('x','y'):number(m[key],0,1)
            for key in ('width','height'):number(m[key],.0001,1)
            if m['x']+m['width']>1 or m['y']+m['height']>1 or not isinstance(m['reason'],str) or not m['reason'].strip() or len(m['reason'])>300:raise Refusal('geometry-mask','Mask has invalid bounds or no reason')
    elif analyzer=='scene-geometry':
        closed(p,['version','cameraModel','intrinsicsMode','calibrationEvidenceId','focalLengthFactor','maxFeatures','matchRatio','ransacMaxError','randomSeed','sensitivity'],'Reference geometry policy')
        if p['version']!='reference-geometry-policy/v1' or p['cameraModel']!='PINHOLE' or p['intrinsicsMode'] not in ('assumed','estimated','analyst-calibration') or p['sensitivity']!='bounded-v1':raise Refusal('geometry-policy','Unsupported reference policy')
        if (p['intrinsicsMode']=='analyst-calibration') != ('calibrationSha256' in value) or (p['intrinsicsMode']=='analyst-calibration') != (p['calibrationEvidenceId'] is not None):raise Refusal('geometry-calibration','Calibration identity is incomplete')
        if p['calibrationEvidenceId'] is not None and (not isinstance(p['calibrationEvidenceId'],str) or not UUID.fullmatch(p['calibrationEvidenceId'])):raise Refusal('geometry-calibration','Invalid calibration evidence')
        number(p['focalLengthFactor'],.25,5);integer(p['maxFeatures'],128,1024);number(p['matchRatio'],.5,.95);number(p['ransacMaxError'],.25,8);integer(p['randomSeed'],0,2147483647)
    elif analyzer=='arc-analysis':
        closed(p,['version','thresholds'],'Arc policy')
        if p['version']!='arc-analysis-policy/v1' or p['thresholds']!='trajectory-thresholds/v1':raise Refusal('geometry-policy','Unsupported trajectory policy')
    else:raise Refusal('unknown-analyzer','Unregistered geometry stage')
    for key in ('selectionSha256','geometrySha256','calibrationSha256','sensitivitySha256'):
        if key in value and (not isinstance(value[key],str) or not SHA.fullmatch(value[key])):raise Refusal('geometry-source','Invalid upstream digest')
    return value
