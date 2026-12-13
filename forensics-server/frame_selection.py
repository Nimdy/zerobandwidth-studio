"""Deterministic selection over F3 native identities; never decodes an original."""
import math
from fractions import Fraction
from protocol import Refusal
from analyzers import component_values, native_size, FORMATS, finding


def select_frames(runner, paths):
    params=runner.request['parameters'];policy=params['policy'];candidates=params['frames']
    mode=policy['sourceMode'];frames=[];previous=None;last_selected=None;segment=0;selected_count=0
    if mode=='video':
        if len({(f['sourceEvidenceId'],f['streamIndex']) for f in candidates})!=1:raise Refusal('selection-source','Video frame selection must name one source stream')
        candidates=sorted(candidates,key=lambda f:(Fraction(int(f['pts'])*int(f['timeBaseNumerator']),int(f['timeBaseDenominator'])),f['decodedOrdinal']))
    for index,source in enumerate(candidates):
        runner.check_budget();frame=dict(source);reasons=[]
        w=frame['width'];h=frame['height'];fmt=frame['nativePixelFormat'];summary=frame['statistics']
        measures={'sharpness':summary.get('laplacianVariance'),'sharpnessUnit':'native-component-code-value-squared','mean':summary.get('mean'),'minimum':summary.get('minimum'),'maximum':summary.get('maximum'),'bitDepth':frame['bitDepth'],'dimensions':[w,h],'duplicateSimilarity':None,'temporalDistanceSeconds':None,'sceneChangeCue':None}
        if w>1024 or h>1024 or w<32 or h<32:reasons.append('unsupported dimensions: geometry V1 accepts 32–1024 pixels per axis without resizing')
        if frame['id'] in policy['excludedFrames']:reasons.append('manually excluded')
        sharp=summary.get('laplacianVariance')
        if type(sharp) not in (int,float) or not math.isfinite(sharp):reasons.append('sharpness unavailable')
        elif sharp<policy['minSharpness']:reasons.append('insufficient sharpness under declared threshold')
        now=Fraction(int(frame['pts'])*int(frame['timeBaseNumerator']),int(frame['timeBaseDenominator'])) if mode=='video' else None
        data=None;values=None
        if not any(r.startswith('unsupported dimensions') for r in reasons):
            if fmt not in FORMATS or frame['nativeSha256'] not in paths:raise Refusal('selection-native','Source native artifact is not scoped to this attempt')
            path=paths[frame['nativeSha256']]
            if path.stat().st_size!=native_size(fmt,w,h):raise Refusal('selection-native','Native plane size differs from sealed frame format')
            data=path.read_bytes();values=component_values(data,fmt,w,h)
        if previous:
            prior,old_values,old_time=previous
            if now is not None:
                delta=now-old_time;measures['temporalDistanceSeconds']={'numerator':str(delta.numerator),'denominator':str(delta.denominator)}
                if delta<=0:reasons.append('non-increasing presentation time')
            if (prior['width'],prior['height'],prior['nativePixelFormat'])==(w,h,fmt) and values is not None and old_values is not None:
                absolute=0;ha=[0]*256;hb=[0]*256
                for i,(a,b) in enumerate(zip(old_values,values)):
                    if i%65536==0:runner.check_budget()
                    absolute+=abs(a-b);ha[a>>(frame['bitDepth']-8)]+=1;hb[b>>(frame['bitDepth']-8)]+=1
                mad=absolute/(len(values)*(2**frame['bitDepth']-1));tv=sum(abs(a-b) for a,b in zip(ha,hb))/(2*len(values))
                measures['duplicateSimilarity']={'nativeBytesEqual':prior['nativeSha256']==frame['nativeSha256'],'normalizedComponentDifference':mad,'comparedFrameId':prior['id'],'scope':'native red/Y/gray component; not full-color perceptual equivalence'}
                measures['sceneChangeCue']={'histogramTotalVariation':tv,'threshold':policy['sceneChangeThreshold'],'crossed':tv>policy['sceneChangeThreshold'],'limitation':'Exposure and scene change are not separable from this cue alone.'}
                if mode!='unordered-images' and tv>policy['sceneChangeThreshold']:segment+=1
                if prior['nativeSha256']==frame['nativeSha256']:reasons.append('duplicate native bytes')
                elif mad<=policy['duplicateDifference']:reasons.append('near duplicate under declared native-component threshold')
            else:measures['duplicateSimilarity']={'state':'unavailable','reason':'Native dimensions or format differ'}
        if mode!='unordered-images' and segment!=policy['sceneSegment']:reasons.append('outside selected scene segment')
        if last_selected is not None and now is not None and now-last_selected<Fraction(str(policy['minTemporalDistanceSeconds'])):reasons.append('selection cadence')
        masks=[m for m in policy['masks'] if m['frameId']==frame['id']]
        if any(m['x']==0 and m['y']==0 and m['width']==1 and m['height']==1 for m in masks):reasons.append('dynamic-region policy: entire frame explicitly masked')
        if selected_count>=policy['maxFrames']:reasons.append('selection count limit')
        selected=not reasons
        if selected:selected_count+=1;last_selected=now
        frame.update({'selected':selected,'rejectionReasons':reasons,'measurements':measures,'sceneSegment':segment,'masks':masks,'selectionOrder':index})
        frames.append(frame);previous=(source,values,now)
    limitations=['Selection considers only the bounded F3 candidates; it does not claim to inspect intervening frames.','Static-scene support is tested by geometric consistency, not guaranteed by this selector.','Analyst masks exclude feature observations; source and display pixels are preserved unchanged.','Scene boundaries are declared histogram-change candidates, not semantic cut labels.']
    if mode!='video':limitations.append('Photo order is an analyst declaration; capture timestamps and physical speed are unavailable.')
    result={'schema':'forensic-frame-selection/v1','sourceMode':mode,'policy':policy,'frames':frames,'selectedCount':selected_count,'limitations':limitations}
    runner.json_report('selection.json',result)
    return [finding('selected-frame-count',selected_count,'measurement','count'),finding('frame-selection-decisions',[{'frameId':f['id'],'selected':f['selected'],'reasons':f['rejectionReasons']} for f in frames]),finding('static-scene-support','Unresolved until competing geometric models and sensitivity runs are inspected.','unknown')],limitations
