"""Registered CPU observations and native-plane measurements. No authenticity score."""
import array,hashlib,json,math,pathlib,re,sys
from fractions import Fraction
from protocol import CAPABILITIES,Refusal
from metadata_comparisons import metadata_disagreements

FORMATS={'gray':(8,1,1,1),'gray16le':(16,1,1,2),'gray16be':(16,1,1,2),'rgb24':(8,3,1,1),'rgba':(8,4,1,1),'rgb48le':(16,3,1,2),'rgb48be':(16,3,1,2),'rgba64le':(16,4,1,2),'rgba64be':(16,4,1,2),'yuv420p':(8,1,2,1),'yuvj420p':(8,1,2,1),'yuv420p10le':(10,1,2,2),'yuv422p':(8,1,3,1),'yuvj422p':(8,1,3,1),'yuv422p10le':(10,1,3,2),'yuv444p':(8,1,4,1),'yuvj444p':(8,1,4,1),'yuv444p10le':(10,1,4,2)}

def finding(name,value,kind='observation',unit=None,limitations=()):
    return {'id':name,'kind':kind,'name':name,'value':value,'unit':unit,'method':'forensics-cpu-reference/v1','scope':{},'supportingEvidence':[],'contradictingEvidence':[],'limitations':list(limitations)}
def load_json(path):
    if path.stat().st_size>4*1024**2:raise Refusal('parser-output-limit','Parser JSON exceeds4MiB')
    return json.loads(path.read_text(),parse_int=lambda text:int(text) if abs(int(text))<=9007199254740991 else text)
def probe(runner,path):
    out,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe','-show_format','-show_streams','-show_programs','-show_chapters','-of','json',path],path)
    return load_json(out)
def native_size(fmt,w,h):
    bits,channels,layout,bytes_=FORMATS[fmt]
    if layout==1:return w*h*channels*bytes_
    chroma=((w+1)//2)*((h+1)//2) if layout==2 else ((w+1)//2)*h if layout==3 else w*h
    return (w*h+2*chroma)*bytes_
def component_values(data,fmt,w,h):
    bits,channels,_,bytes_=FORMATS[fmt]
    plane=data[:w*h*channels*bytes_]
    values=array.array('H' if bytes_==2 else 'B',plane)
    if bytes_==2 and (fmt.endswith('be')==(sys.byteorder=='little')):values.byteswap()
    values=values[::channels] # Explicit native Y, grayscale, or red component.
    return values
def stats(data,fmt,w,h,check=lambda:None):
    bits,channels,_,bytes_=FORMATS[fmt]
    values=component_values(data,fmt,w,h)
    hist=[0]*256;total=0;sum_square=0
    for i,v in enumerate(values):
        if i%65536==0:check()
        if v >= 2**bits:raise Refusal('native-range','Decoded component exceeds declared bit depth')
        hist[v>>(bits-8)]+=1;total+=v;sum_square+=v*v
    count=len(values);mean=total/count;variance=sum_square/count-mean*mean
    lap_sum=0;lap_sq=0;lap_n=0
    for y in range(1,h-1):
        if y%16==0:check()
        for x in range(1,w-1):
            i=y*w+x;v=values[i-1]+values[i+1]+values[i-w]+values[i+w]-4*values[i]
            lap_sum+=v;lap_sq+=v*v;lap_n+=1
    return {'component':'red' if channels>1 else 'Y' if fmt.startswith('yuv') else 'gray','sampleCount':count,'bitDepth':bits,'minimum':min(values),'maximum':max(values),'mean':mean,'variance':max(0,variance),'histogram256':hist,'histogramBinWidth':2**(bits-8),'laplacianVariance':max(0,lap_sq/lap_n-(lap_sum/lap_n)**2) if lap_n else None}

def rational(value):return {'numerator':str(value.numerator),'denominator':str(value.denominator)}
def selected_cadence(frames):
    result=[]
    for a,b in zip(frames,frames[1:]):
        gap=b['decodedOrdinal']-a['decodedOrdinal']
        delta=(int(b['pts'])-int(a['pts']))*Fraction(int(a['timeBaseNumerator']),int(a['timeBaseDenominator']))
        result.append({'ordinals':[a['decodedOrdinal'],b['decodedOrdinal']],'ordinalGap':gap,'presentationDeltaSeconds':rational(delta),'secondsPerOrdinal':rational(delta/gap),'samePresentationTime':delta==0,'nonIncreasingPresentationTime':delta<=0,'coverage':'adjacent decoded frames' if gap==1 else 'selected endpoints; intervening cadence unresolved'})
    return result

def scene_change(a,b,fmt,w,h,check=lambda:None):
    left=component_values(a,fmt,w,h);right=component_values(b,fmt,w,h)
    hist_a=[0]*256;hist_b=[0]*256;absolute=0;bits=FORMATS[fmt][0]
    for i,(x,y) in enumerate(zip(left,right)):
        if i%65536==0:check()
        absolute+=abs(x-y);hist_a[x>>(bits-8)]+=1;hist_b[y>>(bits-8)]+=1
    n=len(left)
    return {'meanAbsoluteComponentDifference':absolute/n,'normalizedMeanAbsoluteDifference':absolute/(n*(2**bits-1)),'histogramTotalVariation':sum(abs(x-y) for x,y in zip(hist_a,hist_b))/(2*n),'cutVerdict':'unclassified','limitation':'Uncalibrated change cues; motion, exposure changes and cuts are not distinguished.'}

def analyze(runner,path):
    name=runner.request['analyzer']['id'];params=runner.request['parameters'];limitations=[];findings=[]
    if name=='audio-navigation':
        from audio_navigation import (AudioNavigationError,METHOD,INPUT_SCHEMA,DECODER,LIMITS,NAMES,INFERENCES,
            validate_policy,probe_arguments,source_plan,required_scratch,decode_arguments,spectrogram_arguments,
            json_value,record,build_report)
        try:
            validate_policy(params)
            for tool_name in ('ffmpeg','ffprobe'):
                admitted=runner.inventory.tools[tool_name];version=admitted.get('versionOutput','').splitlines()
                if admitted['executable']['sha256']!=DECODER[tool_name+'Sha256'] or not version or version[0]!=DECODER[tool_name+'VersionFirstLine']:
                    raise Refusal('audio-navigation-decoder-pin','Audio navigation requires the exact existing FFmpeg/FFprobe pins')
            source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
            audio_probe,probe_error,_=runner.run('ffprobe',probe_arguments(path,params),str(path),max_file_bytes=LIMITS['maxProbeBytes'])
            if probe_error.stat().st_size:raise Refusal('audio-navigation-probe-error','Complete source probe reported an error')
            probe_raw=audio_probe.read_bytes();plan=source_plan(json_value(probe_raw),params)
            if required_scratch(source['byteLength'],len(probe_raw),plan,params)>LIMITS['maxScratchBytes']:
                raise Refusal('audio-navigation-scratch-limit','Complete source and all native/display/index/log outputs cannot fit unchanged256MiB budget')
            out,decoder_log,waves=runner.run('ffmpeg',decode_arguments(path,runner.directory/NAMES['wave'],params,plan),str(path),[NAMES['wave']],max_file_bytes=plan['waveUpperBytes'])
            if out.stat().st_size or not 0<decoder_log.stat().st_size<=LIMITS['maxDecoderLogBytes']:
                raise Refusal('audio-navigation-decode-error','Unexpected decoder stdout or missing/oversized native observations')
            wave=waves[0];runner.output_roles[wave.name]='native-decoded'
            out,png_error,pngs=runner.run('ffmpeg',spectrogram_arguments(wave,runner.directory/NAMES['spectrogram']),str(wave),[NAMES['spectrogram']],max_file_bytes=LIMITS['maxSpectrogramBytes'])
            if out.stat().st_size or png_error.stat().st_size:raise Refusal('audio-navigation-spectrogram-error','Spectrogram reported an error or unexpected stdout')
            png=pngs[0]
            wave_raw=wave.read_bytes();png_raw=png.read_bytes();log_raw=decoder_log.read_bytes()
            config_value={'schema':INPUT_SCHEMA,'input':source,'policy':params,'decoder':dict(DECODER),
                'methodSourceSha256':runner.inventory.tools['audio_navigation']['script']['sha256'],
                'retained':{'probe':record(audio_probe.name,probe_raw),'decoderLog':record(decoder_log.name,log_raw)},
                'wave':record(wave.name,wave_raw),'spectrogram':record(png.name,png_raw)}
            config=runner.json_report(NAMES['config'],config_value)
            out,child_error,written=runner.run('audio_navigation',[config,audio_probe,decoder_log,wave,png,runner.directory],str(config),
                [NAMES['selectedWave'],NAMES['frameIndex'],NAMES['envelope']],additional_inputs=[audio_probe,decoder_log,wave,png],max_file_bytes=LIMITS['maxFrameIndexBytes'])
            if child_error.stat().st_size:raise Refusal('audio-navigation-child-error','Owned child emitted an unexpected diagnostic on successful exit')
            report=json_value(out.read_bytes(),LIMITS['maxReportBytes'])
            expected,selected,index,envelope=build_report(config_value,probe_raw,log_raw,wave_raw,png_raw,runner.check_budget)
            if report!=expected or [p.read_bytes() for p in written]!=[selected,index,envelope]:
                raise Refusal('audio-navigation-report-identity','Owned result differs from independent retained PCM/probe/log/index reconstruction')
            runner.json_report(NAMES['report'],report)
            if source['byteLength']+sum(p.stat().st_size for p in runner.directory.iterdir())>LIMITS['maxScratchBytes']:
                raise Refusal('audio-navigation-scratch-limit','Complete original plus retained outputs exceeds unchanged scratch envelope')
            for output in runner.directory.iterdir():runner.output_roles[output.name]='other'
            runner.output_roles[NAMES['wave']]='native-decoded'
            for key in ('selectedWave','spectrogram'):runner.output_roles[NAMES[key]]='display-proxy'
            for key in ('report','frameIndex','envelope'):runner.output_roles[NAMES[key]]='analysis-report'
            facts=[finding('audio-navigation-decoded-sample-frames',report['coverage']['decodedSampleFrames'],'measurement','sample-frames-per-channel'),
                finding('audio-navigation-selected-sample-frames',params['sampleCount'],'measurement','sample-frames-per-channel'),
                finding('audio-navigation-coverage',report['coverage'],'observation')]
            for channel in report['selectedChannels']:
                facts.append(finding('audio-navigation-channel-%d-exact'%channel['channelIndex'],channel,'observation'))
            facts.extend(finding('audio-navigation-'+key,'UNKNOWN','unknown') for key in INFERENCES)
            for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startSample':params['startSample'],'sampleCount':params['sampleCount']})
            return facts,report['limitations']
        except (AudioNavigationError,ValueError,KeyError,TypeError,OverflowError) as error:
            raise Refusal(getattr(error,'code','audio-navigation-refused'),str(error))
    if name=='video-navigation':
        from video_navigation import (NavigationError, METHOD, INPUT_SCHEMA, DECODER, VERSION_LINES, LIMITS,
            NAMES, INFERENCES, validate_policy, probe_arguments, display_arguments, build_index,
            build_report, record, file_record, json_value)
        try:
            validate_policy(params)
            for tool_name in ('ffmpeg','ffprobe'):
                tool=runner.inventory.tools[tool_name]
                version=tool.get('versionOutput','').splitlines()
                if tool['executable']['sha256']!=DECODER[tool_name+'Sha256'] or not version or version[0]!=VERSION_LINES[tool_name]:
                    raise Refusal('navigation-decoder-pin','Navigation requires the exact qualified FFmpeg/FFprobe pins')
            source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
            source_probe,source_error,_=runner.run('ffprobe',probe_arguments(path,params['streamIndex']),str(path),max_file_bytes=LIMITS['maxProbeBytes'])
            if source_error.stat().st_size:raise Refusal('navigation-source-decode-error','Source FFprobe reported an error; successful exit alone does not establish complete coverage')
            source_raw=source_probe.read_bytes();index=build_index(source_raw,'source',params['streamIndex'],runner.check_budget)
            _,encoder_log,display_files=runner.run('ffmpeg',display_arguments(path,runner.directory/NAMES['display'],params,index),str(path),[NAMES['display']],max_file_bytes=LIMITS['maxDisplayBytes'])
            if encoder_log.stat().st_size:raise Refusal('navigation-display-decode-error','Display encoder/decoder reported an error; no partial playback is adopted')
            display_path=display_files[0]
            display_probe,display_error,_=runner.run('ffprobe',probe_arguments(display_path,0),str(display_path),max_file_bytes=LIMITS['maxProbeBytes'])
            if display_error.stat().st_size:raise Refusal('navigation-display-probe-error','Display FFprobe reported an error; no partial mapping is adopted')
            display_raw=display_probe.read_bytes();encoder_raw=encoder_log.read_bytes()
            display_record=file_record(display_path,LIMITS['maxDisplayBytes'],runner.check_budget,mp4=True)
            config_value={'schema':INPUT_SCHEMA,'input':source,'policy':params,'decoder':dict(DECODER),
                'methodSourceSha256':runner.inventory.tools['video_navigation']['script']['sha256'],
                'retained':{key:record(value.name,raw) for key,value,raw in (
                    ('sourceProbe',source_probe,source_raw),('encoderLog',encoder_log,encoder_raw),('displayProbe',display_probe,display_raw))},
                'display':display_record}
            config=runner.json_report(NAMES['config'],config_value)
            out,_,written=runner.run('video_navigation',[config,source_probe,encoder_log,display_probe,display_path,
                runner.directory/NAMES['sourceIndex'],runner.directory/NAMES['displayIndex']],str(config),
                [NAMES['sourceIndex'],NAMES['displayIndex']],additional_inputs=[source_probe,encoder_log,display_probe,display_path],max_file_bytes=LIMITS['maxReportBytes'])
            report=json_value(out.read_bytes())
            expected,source_bytes,display_bytes=build_report(config_value,source_raw,encoder_raw,display_raw,display_record,runner.check_budget)
            if report!=expected or written[0].read_bytes()!=source_bytes or written[1].read_bytes()!=display_bytes:
                raise Refusal('navigation-report-identity','Navigation output differs from independently recomputed retained observations')
            runner.json_report(NAMES['report'],report)
            for output in runner.directory.iterdir():runner.output_roles[output.name]='other'
            for output in ('report','sourceIndex','displayIndex'):runner.output_roles[NAMES[output]]='analysis-report'
            runner.output_roles[NAMES['display']]='display-proxy'
            facts=[finding('navigation-source-index-frame-count',index['frameCount'],'measurement','ffprobe-frame-observations'),
                finding('navigation-clock-correspondence',report['clockMapping'],'observation'),
                finding('navigation-coverage',report['coverage'],'observation')]
            facts.extend(finding('navigation-'+key,'UNKNOWN','unknown') for key in INFERENCES)
            for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'ordinalBasis':index['ordinalBasis'],'nativeMeasurements':'NONE'})
            return facts,report['limitations']
        except (NavigationError,ValueError,KeyError,TypeError,OverflowError) as error:
            raise Refusal(getattr(error,'code','navigation-observation-refused'),str(error))
    if name=='audio-inspection':
        from audio_inspection import (AudioInspectionError, METHOD, SCHEMA, INPUT_SCHEMA, DECODER, LIMITS,
                                      NAMES, INFERENCES, SCIENTIFIC_STATUS, probe_arguments, prefix_plan,
                                      decode_arguments, json_value, build_report)
        endpoint_report=None
        endpoint_revision=runner.request['analyzer'].get('version')=='2'
        if endpoint_revision:
            from audio_encoding_endpoints import (EndpointError, METHOD as ENDPOINT_METHOD,
                LIMITS as ENDPOINT_LIMITS,NAMES as ENDPOINT_NAMES,command_arguments as endpoint_arguments,
                json_value as endpoint_json,build_report as build_endpoint_report)
        try:
            for tool_name in ('ffmpeg','ffprobe'):
                admitted=runner.inventory.tools[tool_name]
                version=admitted.get('versionOutput')
                if (admitted['executable']['sha256']!=DECODER[tool_name+'Sha256'] or type(version)is not str
                        or not version.splitlines() or version.splitlines()[0]!=DECODER[tool_name+'VersionFirstLine']):
                    raise Refusal('audio-decoder-pin','Audio inspection requires the exact qualified FFmpeg/FFprobe executable and version pins')
            source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
            header,_,_=runner.run('ffprobe',probe_arguments('header',path,params),str(path),max_file_bytes=LIMITS['maxHeaderBytes'])
            frames,_,_=runner.run('ffprobe',probe_arguments('frames',path,params),str(path),max_file_bytes=LIMITS['maxFrameProbeBytes'])
            plan=prefix_plan(json_value(header.read_bytes(),LIMITS['maxHeaderBytes']),json_value(frames.read_bytes(),LIMITS['maxFrameProbeBytes']),params)
            packets,_,_=runner.run('ffprobe',probe_arguments('packets',path,params),str(path),max_file_bytes=LIMITS['maxPacketProbeBytes'])
            selected_bytes=params['sampleCount']*plan['channelCount']*(plan['scalarBits']//8)
            needed=plan['byteLength']+2*selected_bytes+80+LIMITS['maxDecoderLogBytes']+LIMITS['maxReportBytes']+LIMITS['maxConfigBytes']
            if endpoint_revision:needed+=3*ENDPOINT_LIMITS['maxReportBytes'] # stdout, stderr and the named supplement; no larger resource grant.
            if needed>runner.remaining():raise Refusal('scratch-limit','Complete native audio closure exceeds unchanged scratch budget')
            _,decoder_log,raws=runner.run('ffmpeg',decode_arguments(path,runner.directory/NAMES['prefixRaw'],params,plan),str(path),[NAMES['prefixRaw']],max_file_bytes=max(plan['byteLength'],LIMITS['maxDecoderLogBytes']))
            prefix=raws[0];runner.output_roles[prefix.name]='native-decoded'
            config_value={'schema':INPUT_SCHEMA,'input':source,'policy':params,'decoder':dict(DECODER),'methodSourceSha256':runner.inventory.tools['audio_inspection']['script']['sha256']}
            config=runner.json_report(NAMES['config'],config_value)
            inputs=[config,header,frames,packets,decoder_log]
            out,_,_=runner.run('audio_inspection',[prefix,*inputs,runner.directory],str(prefix),[NAMES['selectedRaw'],NAMES['preview']],additional_inputs=inputs,max_file_bytes=LIMITS['maxPreviewBytes'])
            report=json_value(out.read_bytes(),LIMITS['maxReportBytes'])
            expected,selected,wav=build_report(config_value,prefix.read_bytes(),header.read_bytes(),frames.read_bytes(),packets.read_bytes(),decoder_log.read_bytes(),runner.check_budget)
            if (report!=expected or report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('inferences')!=INFERENCES
                    or report.get('scientificStatus')!=SCIENTIFIC_STATUS or (runner.directory/NAMES['selectedRaw']).read_bytes()!=selected
                    or (runner.directory/NAMES['preview']).read_bytes()!=wav):raise Refusal('audio-report-identity','Owned audio output differs from exact retained source, native samples, timing or WAV identity')
            runner.output_roles[NAMES['selectedRaw']]='native-decoded';runner.output_roles[NAMES['preview']]='display-proxy'
            parent_report_path=runner.json_report(NAMES['report'],report)
            if endpoint_revision:
                selected_path=runner.directory/NAMES['selectedRaw']
                endpoint_out,endpoint_error,_=runner.run('audio_encoding_endpoints',endpoint_arguments(parent_report_path,header,selected_path),str(parent_report_path),
                    additional_inputs=[header,selected_path],max_file_bytes=ENDPOINT_LIMITS['maxReportBytes'])
                if endpoint_error.stat().st_size:raise Refusal('audio-endpoints-child-error','Owned endpoint child emitted an unexpected diagnostic on successful exit')
                try:
                    endpoint_report=endpoint_json(endpoint_out.read_bytes(),ENDPOINT_LIMITS['maxReportBytes'])
                    expected_endpoints=build_endpoint_report(parent_report_path.read_bytes(),header.read_bytes(),selected_path.read_bytes(),runner.check_budget)
                except EndpointError as error:raise Refusal(error.code,str(error))
                if endpoint_report!=expected_endpoints:raise Refusal('audio-endpoints-report-identity','Endpoint result differs from exact retained v1 report, header and selected native samples')
                runner.json_report(ENDPOINT_NAMES['report'],endpoint_report)
            facts=[finding('audio-selected-sample-frames',params['sampleCount'],'measurement','sample-frames-per-channel'),finding('audio-channel-count',plan['channelCount'],'measurement','count')]
            for channel in report['channels']:
                index=channel['channelIndex'];prefix_='audio-channel-%d-'%index
                observations=[finding(prefix_+'digital-zero-count',channel['zeroCount'],'measurement','count',('Digital zero code values do not establish physical silence or recording authenticity.',)),
                              finding(prefix_+'peak-exact',channel['peakExact'],'observation','normalized-code-value'),
                              finding(prefix_+'mean-square',channel['meanSquareExact'],'observation','normalized-code-value-squared'),
                              finding(prefix_+'rms-approx',{'value':channel['rmsApprox'],'interpretation':channel['rmsInterpretation'],'exactMeanSquare':channel['meanSquareExact']},'observation','normalized-code-value'),
                              finding(prefix_+'digital-limits',channel['digitalLimits'],'observation'),
                              finding(prefix_+'maximum-adjacent-step',channel['maximumStep'],'observation','normalized-code-value'),
                              finding(prefix_+'zero-runs',channel['zeroRuns'],'observation')]
                for fact in observations:fact['scope']['channelIndex']=index
                facts.extend(observations)
            facts.extend(finding('audio-'+key,'UNKNOWN','unknown') for key in INFERENCES)
            for fact in facts:fact.update(method=METHOD,scope={**fact['scope'],'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startSample':params['startSample'],'sampleCount':params['sampleCount']})
            if endpoint_report is not None:
                supplement=finding('audio-encoding-endpoints',endpoint_report,'observation',None,endpoint_report['limitations'])
                supplement.update(method=ENDPOINT_METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startSample':params['startSample'],'sampleCount':params['sampleCount']})
                facts.append(supplement)
            return facts,[*report['limitations'],*(endpoint_report['limitations'] if endpoint_report is not None else [])]
        except (AudioInspectionError,ValueError,KeyError,TypeError,OverflowError) as error:raise Refusal(getattr(error,'code','audio-observation-refused'),str(error))
    if name=='audio-window-inspection':
        # F10.2: two decodes from source start, no seek: a whole-stream frame census (no samples retained) and an
        # extraction of only the covering native frames; the owned child joins them and the service recomputes it.
        from audio_window import (AudioWindowError,METHOD,SCHEMA,INPUT_SCHEMA,DECODER,LIMITS,NAMES,INFERENCES,SCIENTIFIC_STATUS,
                                  probe_arguments,header_plan,census_arguments,census_plan,extract_arguments,json_value,build_report)
        try:
            for tool_name in ('ffmpeg','ffprobe'):
                admitted=runner.inventory.tools[tool_name];version=admitted.get('versionOutput')
                if (admitted['executable']['sha256']!=DECODER[tool_name+'Sha256'] or type(version)is not str
                        or not version.splitlines() or version.splitlines()[0]!=DECODER[tool_name+'VersionFirstLine']):
                    raise Refusal('audio-decoder-pin','Audio window inspection requires the exact qualified FFmpeg/FFprobe executable and version pins')
            source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
            header,_,_=runner.run('ffprobe',probe_arguments(path),str(path),max_file_bytes=LIMITS['maxHeaderBytes'])
            plan=header_plan(json_value(header.read_bytes(),LIMITS['maxHeaderBytes']),params)
            _,census_log,hashes=runner.run('ffmpeg',census_arguments(path,runner.directory/NAMES['censusHash'],params,plan),str(path),[NAMES['censusHash']],max_file_bytes=LIMITS['maxCensusLogBytes'])
            covering=census_plan(census_log.read_bytes(),plan,params)
            selected_bytes=params['sampleCount']*plan['channelCount']*(plan['scalarBits']//8)
            needed=covering['coveringBytes']+2*selected_bytes+80+LIMITS['maxExtractLogBytes']+LIMITS['maxReportBytes']+LIMITS['maxConfigBytes']
            if needed>runner.remaining():raise Refusal('scratch-limit','Covering native audio closure exceeds unchanged scratch budget')
            _,extract_log,raws=runner.run('ffmpeg',extract_arguments(path,runner.directory/NAMES['coveringRaw'],params,plan,covering['firstFrame'],covering['lastFrame']),str(path),[NAMES['coveringRaw']],
                                          max_file_bytes=max(covering['coveringBytes'],LIMITS['maxExtractLogBytes']))
            runner.output_roles[NAMES['coveringRaw']]='native-decoded'
            config_value={'schema':INPUT_SCHEMA,'input':source,'policy':params,'decoder':dict(DECODER),'methodSourceSha256':runner.inventory.tools['audio_window']['script']['sha256']}
            config=runner.json_report(NAMES['config'],config_value)
            inputs=[config,header,census_log,hashes[0],extract_log]
            out,_,_=runner.run('audio_window',[raws[0],*inputs,runner.directory],str(raws[0]),[NAMES['selectedRaw'],NAMES['preview']],additional_inputs=inputs,max_file_bytes=LIMITS['maxPreviewBytes'])
            report=json_value(out.read_bytes(),LIMITS['maxReportBytes'])
            expected,selected,wav=build_report(config_value,header.read_bytes(),census_log.read_bytes(),hashes[0].read_bytes(),extract_log.read_bytes(),raws[0].read_bytes(),runner.check_budget)
            if (report!=expected or report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('inferences')!=INFERENCES
                    or report.get('scientificStatus')!=SCIENTIFIC_STATUS or (runner.directory/NAMES['selectedRaw']).read_bytes()!=selected
                    or (runner.directory/NAMES['preview']).read_bytes()!=wav):raise Refusal('audio-window-report-identity','Owned audio window output differs from exact retained census, covering frames, selected samples or WAV identity')
            runner.output_roles[NAMES['selectedRaw']]='native-decoded';runner.output_roles[NAMES['preview']]='display-proxy'
            runner.json_report(NAMES['report'],report)
            facts=[finding('audio-selected-sample-frames',params['sampleCount'],'measurement','sample-frames-per-channel'),finding('audio-channel-count',plan['channelCount'],'measurement','count'),
                   finding('audio-window-decoded-sample-frames',report['census']['decodedSampleFrames'],'measurement','sample-frames-per-channel'),
                   finding('audio-window-decoded-pcm-sha256',report['census']['decodedPcmSha256'],'observation')]
            for channel in report['channels']:
                index=channel['channelIndex'];prefix_='audio-channel-%d-'%index
                observations=[finding(prefix_+'digital-zero-count',channel['zeroCount'],'measurement','count',('Digital zero code values do not establish physical silence or recording authenticity.',)),
                              finding(prefix_+'peak-exact',channel['peakExact'],'observation','normalized-code-value'),
                              finding(prefix_+'mean-square',channel['meanSquareExact'],'observation','normalized-code-value-squared'),
                              finding(prefix_+'rms-approx',{'value':channel['rmsApprox'],'interpretation':channel['rmsInterpretation'],'exactMeanSquare':channel['meanSquareExact']},'observation','normalized-code-value'),
                              finding(prefix_+'digital-limits',channel['digitalLimits'],'observation'),
                              finding(prefix_+'maximum-adjacent-step',channel['maximumStep'],'observation','normalized-code-value'),
                              finding(prefix_+'zero-runs',channel['zeroRuns'],'observation')]
                for fact in observations:fact['scope']['channelIndex']=index
                facts.extend(observations)
            facts.extend(finding('audio-'+key,'UNKNOWN','unknown') for key in INFERENCES)
            for fact in facts:fact.update(method=METHOD,scope={**fact['scope'],'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startSample':params['startSample'],'sampleCount':params['sampleCount']})
            return facts,report['limitations']
        except (AudioWindowError,ValueError,KeyError,TypeError,OverflowError) as error:raise Refusal(getattr(error,'code','audio-window-refused'),str(error))
    if name=='video-window-inspection':
        # F7.4: three decodes from source start, no seek (census of ordinals 0..E-1, an independent FFprobe enumeration, and an
        # extraction that reproduces the census and retains S..E-1); the owned child recomputes each retained frame's Adler-32
        # against its census ordinal, and the service recomputes the whole report from the same retained bytes.
        from video_window import (VideoWindowError,METHOD,SCHEMA,INPUT_SCHEMA,DECODER,LIMITS,NAMES,FRAME_NAME,PREVIEW_NAME,INFERENCES,SCIENTIFIC_STATUS,
                                  header_arguments,probe_arguments,census_arguments,extract_arguments,preview_arguments,header_plan,census_rows,json_value,build_report)
        try:
            for tool_name in ('ffmpeg','ffprobe'):
                admitted=runner.inventory.tools[tool_name];version=admitted.get('versionOutput')
                if (admitted['executable']['sha256']!=DECODER[tool_name+'Sha256'] or type(version)is not str
                        or not version.splitlines() or version.splitlines()[0]!=DECODER[tool_name+'VersionFirstLine']):
                    raise Refusal('video-decoder-pin','Video window inspection requires the exact qualified FFmpeg/FFprobe executable and version pins')
            source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
            header,_,_=runner.run('ffprobe',header_arguments(path),str(path),max_file_bytes=LIMITS['maxHeaderBytes'])
            plan=header_plan(json_value(header.read_bytes(),LIMITS['maxHeaderBytes']),params)
            probe_out,probe_err,_=runner.run('ffprobe',probe_arguments(path,params),str(path),max_file_bytes=LIMITS['maxProbeBytes'])
            if probe_err.stat().st_size:raise Refusal('video-window-decoder-error','FFprobe reported an error while enumerating decoded frames; exact decoder output is not established: '+probe_err.read_bytes()[:300].decode('utf8','replace'))
            _,census_log,_=runner.run('ffmpeg',census_arguments(path,params),str(path),max_file_bytes=LIMITS['maxCensusLogBytes'])
            census_rows(census_log.read_bytes(),plan,params)  # an absent or incomplete window is refused before any frame is retained
            count,size=params['frameCount'],plan['rawByteLengthPerFrame']
            needed=size*count+census_log.stat().st_size+count*LIMITS['maxPreviewBytes']+2*LIMITS['maxReportBytes']+LIMITS['maxConfigBytes']
            if needed>runner.remaining():raise Refusal('scratch-limit','Selected native frames, extraction log and stills exceed the unchanged scratch budget')
            _,extract_log,raws=runner.run('ffmpeg',extract_arguments(path,runner.directory,params,plan['pixelFormat']),str(path),[FRAME_NAME%i for i in range(count)],
                                          max_file_bytes=max(size,LIMITS['maxExtractLogBytes']))
            for raw in raws:runner.output_roles[raw.name]='native-decoded'
            # The artificial 1 fps rate only enumerates the retained raw files; it is never source timing.
            _,_,pngs=runner.run('ffmpeg',preview_arguments(runner.directory,params,plan['pixelFormat'],plan['width'],plan['height']),str(raws[0]),[PREVIEW_NAME%i for i in range(count)],
                                additional_inputs=raws[1:],max_file_bytes=LIMITS['maxPreviewBytes'])
            for png in pngs:runner.output_roles[png.name]='display-proxy'
            config_value={'schema':INPUT_SCHEMA,'input':source,'policy':params,'decoder':dict(DECODER),'methodSourceSha256':runner.inventory.tools['video_window']['script']['sha256']}
            config=runner.json_report(NAMES['config'],config_value)
            inputs=[config,header,probe_out,census_log,extract_log]
            out,_,_=runner.run('video_window',[*inputs,*raws,*pngs],str(raws[0]),additional_inputs=[*inputs,*raws[1:],*pngs],max_file_bytes=LIMITS['maxReportBytes'])
            report=json_value(out.read_bytes(),LIMITS['maxReportBytes'])
            expected=build_report(config_value,header.read_bytes(),probe_out.read_bytes(),census_log.read_bytes(),extract_log.read_bytes(),
                                  [raw.read_bytes() for raw in raws],[png.read_bytes() for png in pngs],runner.check_budget)
            if (report!=expected or report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('inferences')!=INFERENCES
                    or report.get('scientificStatus')!=SCIENTIFIC_STATUS):raise Refusal('video-window-report-identity','Owned video window output differs from the exact retained census, probe, extraction, frames or stills')
            runner.json_report(NAMES['report'],report)
            timing,first=report['timing'],params['startOrdinal']
            facts=[finding('video-window-selected-frame-count',count,'measurement','count'),
                   finding('video-window-decoded-prefix-frames',report['census']['decodedPrefixFrames'],'measurement','count'),
                   finding('video-window-native-frames',[{'outputOrdinal':f['outputOrdinal'],'sha256':f['sha256'],'adler32':f['adler32']} for f in report['frames']],'observation'),
                   finding('video-window-eligible-adjacent-pairs',timing['cadenceSummary']['eligiblePairs'],'measurement','count'),
                   finding('video-window-cadence-status',timing['cadenceSummary']['status']),
                   finding('video-window-native-equal-groups',len(report['duplicateGroups']),'measurement','count'),
                   finding('video-window-prefix-timestamp-ambiguity',{key:timing['prefix'][key]['count'] for key in ('missingPrimaryPts','missingPacketDts','missingBestEffortTimestamp','repeatedPrimaryPts','decreasingPrimaryPts')},'observation',None,
                           ('Missing, repeated or decreasing timestamps occur legitimately and do not establish missing, deleted or inserted frames.',))]
            facts.extend(finding('video-window-'+key,'UNKNOWN','unknown') for key in INFERENCES)
            for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startOrdinal':first,'frameCount':count})
            return facts,report['limitations']
        except (VideoWindowError,ValueError,KeyError,TypeError,OverflowError) as error:raise Refusal(getattr(error,'code','video-window-refused'),str(error))
    if name=='capture-residual':
        from capture_residual import validate_parameters,CaptureResidualError,LIMITS,INFERENCES,METHOD,SCHEMA,SCIENTIFIC_STATUS,json_value
        from video_inspection import preview_dimensions,inspect_png
        try:validate_parameters(params)
        except (CaptureResidualError,ValueError,KeyError,TypeError) as error:raise Refusal(getattr(error,'code','capture-residual-parent-identity'),str(error))
        scoped={record['artifactId']:str(value) for record,value in zip(runner.request['inputs'],runner.input_paths)}
        groups=params['sources'];paths=[]
        for group in groups:
            for artifact in (group['jpeg']['reportArtifact'],group['pixel']['reportArtifact'],group['nativeArtifact']):
                if artifact['id'] not in scoped:raise Refusal('capture-residual-parent-coverage','Exact retained parent artifact is unavailable')
                paths.append(scoped[artifact['id']])
        config=runner.json_report('capture-residual-input.json',{'schema':'forensic-capture-residual-input/v1','parameters':params})
        out,_,_=runner.run('capture_residual',[config,*paths],paths[0],additional_inputs=[config,*paths[1:]],max_file_bytes=LIMITS['maxReportBytes'])
        report=json_value(out.read_bytes(),LIMITS['maxReportBytes'])
        if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('methodSourceSha256')!=runner.inventory.tools['capture_residual']['script']['sha256']
                or report.get('limits')!=LIMITS or report.get('inferences')!=INFERENCES or report.get('scientificStatus')!=SCIENTIFIC_STATUS):raise Refusal('capture-residual-report-identity','Residual report differs from the exact owned method and scientific limits')
        for index,source in enumerate(report['sources']):
            runner.check_budget();frame=source['pixelReport']['nativeFrame'];raw=paths[index*3+2]
            width,height=preview_dimensions(frame['width'],frame['height']);basename='preview-%03d.png'%index
            args=['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-f','rawvideo','-pixel_format',frame['nativePixelFormat'],'-video_size',str(frame['width'])+'x'+str(frame['height']),'-framerate','1','-i',raw,'-an','-sn','-dn','-vf','scale=%d:%d:flags=bilinear,setsar=1,format=rgb24'%(width,height),'-frames:v','1','-fps_mode','passthrough','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2',str(runner.directory/basename)]
            _,_,pngs=runner.run('ffmpeg',args,raw,[basename],max_file_bytes=1048576)
            preview=inspect_png(pngs[0].read_bytes())
            if (preview['width'],preview['height'])!=(width,height):raise Refusal('capture-residual-display','Display derivative dimensions differ from the fixed conversion')
            runner.output_roles[basename]='display-proxy'
        runner.json_report('report.json',report)
        facts=[finding('capture-residual-scientific-status',SCIENTIFIC_STATUS),finding('capture-residual-sample-count',report['measurements']['N'],'measurement','count')]
        for key in ('covariance','halfDifferenceEnergy','varianceA','varianceB'):
            # Existing Finding.measurement is a finite scalar contract. Keep
            # exact rational objects as structured observations, rather than
            # round them or alter accepted F6/F7 finding readers.
            facts.append(finding('capture-residual-'+key,report['measurements'][key],'observation','decoded-code-value-squared'))
        facts.extend(finding('capture-residual-'+key,'UNKNOWN','unknown') for key in INFERENCES)
        for fact in facts:fact.update(method=METHOD,scope={'sourceEvidenceIds':[group['evidenceId'] for group in groups],'inputKind':'CONTROLLED_DEMONSTRATION','coverage':report['coverage']})
        return facts,report['limitations']
    if name=='visual-continuity':
        from visual_continuity import validate_parameters,ContinuityError,LIMITS,INFERENCES,METHOD,SCHEMA
        try:receipt,specification=validate_parameters(params)
        except (ContinuityError,ValueError,KeyError,TypeError) as error:raise Refusal(getattr(error,'code','continuity-parent-identity'),str(error))
        parent=params['parent'];count=len(parent['nativeArtifacts'])
        # Only the exact retained report and ordered raw frames enter the child
        # read scope. Original video, PNGs and support files are not granted.
        report_path=pathlib.Path(path);raws=[pathlib.Path(p) for p in runner.input_paths[1:1+count]]
        if len(raws)!=count:raise Refusal('continuity-parent-coverage','Ordered retained native frames are unavailable')
        config=runner.json_report('continuity-input.json',{'schema':'forensic-visual-continuity-input/v1','parameters':params})
        out,_,_=runner.run('visual_continuity',[config,report_path,*raws],str(report_path),additional_inputs=[config,*raws],max_file_bytes=LIMITS['maxReportBytes'])
        report=load_json(out);inspection=load_json(report_path)
        if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('methodSourceSha256')!=runner.inventory.tools['visual_continuity']['script']['sha256']
                or report.get('inspection')!=inspection or report.get('limits')!=LIMITS or report.get('inferences')!=INFERENCES):raise Refusal('continuity-report-identity','Continuity report differs from exact source, method or parent identities')
        runner.json_report('report.json',report)
        facts=[finding('continuity-applicability',report['applicability']),finding('continuity-measured-pair-count',report['pairCoverage']['measuredPairCount'],'measurement','count')]
        facts.extend(finding('continuity-'+key,'UNKNOWN','unknown') for key in INFERENCES)
        for fact in facts:fact.update(method=METHOD,scope={'parentReceiptId':parent['receiptId'],'parentReceiptSha256':parent['receiptSha256'],'sourceSha256':specification['inputs'][0]['artifact']['sha256'],'streamIndex':inspection['policy']['streamIndex'],'startOrdinal':inspection['policy']['startOrdinal'],'frameCount':count})
        return facts,report['limitations']
    if name=='video-inspection':
        path=str(path)
        from video_inspection import METHOD,SCHEMA,MAX_PROBE,MAX_REPORT,MAX_NATIVE,LIMITS,CONVERSION,TimingError,metadata_from_observations,retained_record,preview_dimensions,inspect_png,MAX_PREVIEW,json_value
        from runtime import hash_file
        source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
        header_path,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',path],path,max_file_bytes=MAX_PROBE)
        header=json_value(header_path.read_bytes());streams=[v for v in header.get('streams',[]) if v.get('index')==params['streamIndex'] and v.get('codec_type')=='video']
        if len(streams)!=1:raise Refusal('unsupported-stream','Actual selected absolute stream is not video')
        stream=streams[0];fmt=stream.get('pix_fmt');w=stream.get('width');h=stream.get('height')
        if (fmt not in FORMATS or type(w)is not int or type(h)is not int or not 16<=w<=4096 or not 16<=h<=4096 or w*h>4194304):raise Refusal('unsupported-native-format','Timing interval requires a supported fixed native format and bounded geometry')
        size=native_size(fmt,w,h);count=params['frameCount']
        if size*count>MAX_NATIVE or size*(count+2)>runner.remaining():raise Refusal('scratch-limit','Complete timing interval exceeds bounded native output budget')
        frame_probe_path,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-select_streams',str(params['streamIndex']),'-read_intervals','%+#16384','-show_frames','-show_entries','frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type','-of','json',path],path,max_file_bytes=MAX_PROBE)
        outputs=['frame-%03d.raw'%i for i in range(count)];first=params['startOrdinal'];last=first+count-1
        filter_='trim=end_frame=%d,showinfo,select=between(n\\,%d\\,%d)'%(last+1,first,last)
        _,decoder_log,rawfiles=runner.run('ffmpeg',['-nostdin','-hide_banner','-y','-v','info','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i',path,'-map','0:'+str(params['streamIndex']),'-an','-sn','-dn','-vf',filter_,'-frames:v',str(count),'-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+fmt,'-f','image2','-start_number','0',str(runner.directory/'frame-%03d.raw')],path,outputs,max_file_bytes=max(size,MAX_PROBE))
        retained_paths=[header_path,frame_probe_path,decoder_log]
        if any(value.stat().st_size>MAX_PROBE for value in retained_paths):raise Refusal('timing-probe-limit','Retained observation exceeds16MiB')
        retained={key:retained_record(value,value.read_bytes()) for key,value in zip(('header','frameProbe','decoderLog'),retained_paths)}
        hashes=[]
        for value in rawfiles:
            runner.check_budget();digest,length=hash_file(value,MAX_NATIVE,runner.check_budget);hashes.append({'basename':value.name,'sha256':digest,'byteLength':length});runner.output_roles[value.name]='native-decoded'
        preview_width,preview_height=preview_dimensions(w,h);preview_names=['preview-%03d.png'%i for i in range(count)]
        # Artificial1fps is only a raw-file enumeration clock; it is never used
        # for original timing. All exact raw input paths are separately scoped.
        _,_,preview_files=runner.run('ffmpeg',['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-f','image2','-c:v','rawvideo','-pixel_format',fmt,'-video_size',str(w)+'x'+str(h),'-framerate','1','-start_number','0','-start_number_range','1','-pattern_type','sequence','-i',str(runner.directory/'frame-%03d.raw'),'-an','-sn','-dn','-vf','scale=%d:%d:flags=bilinear,setsar=1,format=rgb24'%(preview_width,preview_height),'-frames:v',str(count),'-fps_mode','passthrough','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','-start_number','0',str(runner.directory/'preview-%03d.png')],str(rawfiles[0]),preview_names,additional_inputs=rawfiles[1:],max_file_bytes=MAX_PREVIEW)
        preview_hashes=[]
        for value in preview_files:
            runner.check_budget();raw=value.read_bytes()
            try:dimensions=inspect_png(raw)
            except TimingError as error:raise Refusal(error.code,str(error))
            preview_hashes.append({**retained_record(value,raw),**dimensions});runner.output_roles[value.name]='display-proxy'
        decoder={'ffmpegSha256':runner.inventory.tools['ffmpeg']['executable']['sha256'],'ffprobeSha256':runner.inventory.tools['ffprobe']['executable']['sha256'],'order':'decoder-output-frame-order','decodeOrder':'UNKNOWN','conversionPath':list(CONVERSION)}
        try:metadata=metadata_from_observations(source,params,header,json_value(frame_probe_path.read_bytes()),decoder_log.read_text(errors='replace'),decoder,retained,hashes,preview_hashes)
        except (TimingError,ValueError,KeyError,TypeError,ZeroDivisionError) as error:raise Refusal(getattr(error,'code','timing-observation-refused'),str(error))
        config=runner.json_report('inspection-input.json',metadata)
        out,_,_=runner.run('video_inspection',[config,*retained_paths,*rawfiles,*preview_files],str(rawfiles[0]),additional_inputs=[config,*retained_paths,*rawfiles[1:],*preview_files],max_file_bytes=MAX_REPORT)
        report=load_json(out)
        if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('methodSourceSha256')!=runner.inventory.tools['video_inspection']['script']['sha256'] or report.get('limits')!=LIMITS
                or any(report.get(key)!=value for key,value in metadata.items() if key not in ('schema','frames'))
                or len(report.get('frames',[]))!=count or any(any(actual.get(k)!=v for k,v in frame.items()) for actual,frame in zip(report['frames'],metadata['frames']))):raise Refusal('timing-report-identity','Timing report differs from exact source/retained/native/method identities')
        runner.json_report('report.json',report)
        facts=[finding('timing-selected-frame-count',count,'measurement','count'),finding('timing-eligible-adjacent-pairs',report['cadenceSummary']['eligiblePairs'],'measurement','count'),finding('timing-native-equal-groups',len(report['duplicateGroups']),'measurement','count'),finding('timing-cadence-status',report['cadenceSummary']['status'])]
        facts.extend(finding('timing-'+key,'UNKNOWN','unknown') for key in ('deleted-frames','inserted-frames','tampering','capture-time','decode-order'))
        for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startOrdinal':first,'frameCount':count})
        return facts,report['limitations']
    if name=='video-timing':
        from video_timing import METHOD,SCHEMA,MAX_PROBE,MAX_REPORT,MAX_NATIVE,LIMITS,CONVERSION,TimingError,metadata_from_observations,retained_record
        from runtime import hash_file
        source={key:runner.request['inputs'][0][key] for key in ('evidenceId','sha256','byteLength')}
        header_path,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',path],path,max_file_bytes=MAX_PROBE)
        header=load_json(header_path);streams=[v for v in header.get('streams',[]) if v.get('index')==params['streamIndex'] and v.get('codec_type')=='video']
        if len(streams)!=1:raise Refusal('unsupported-stream','Actual selected absolute stream is not video')
        stream=streams[0];fmt=stream.get('pix_fmt');w=stream.get('width');h=stream.get('height')
        if (fmt not in FORMATS or type(w)is not int or type(h)is not int or not 16<=w<=4096 or not 16<=h<=4096 or w*h>4194304):raise Refusal('unsupported-native-format','Timing interval requires a supported fixed native format and bounded geometry')
        size=native_size(fmt,w,h);count=params['frameCount']
        if size*count>MAX_NATIVE or size*(count+2)>runner.remaining():raise Refusal('scratch-limit','Complete timing interval exceeds bounded native output budget')
        frame_probe_path,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-select_streams',str(params['streamIndex']),'-read_intervals','%+#512','-show_frames','-show_entries','frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type','-of','json',path],path,max_file_bytes=MAX_PROBE)
        outputs=['frame-%03d.raw'%i for i in range(count)];first=params['startOrdinal'];last=first+count-1
        filter_='showinfo,select=between(n\\,%d\\,%d)'%(first,last)
        _,decoder_log,rawfiles=runner.run('ffmpeg',['-nostdin','-hide_banner','-y','-v','info','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i',path,'-map','0:'+str(params['streamIndex']),'-an','-sn','-dn','-vf',filter_,'-frames:v',str(count),'-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+fmt,'-f','image2','-start_number','0',str(runner.directory/'frame-%03d.raw')],path,outputs,max_file_bytes=max(size,MAX_PROBE))
        retained_paths=[header_path,frame_probe_path,decoder_log]
        if any(value.stat().st_size>MAX_PROBE for value in retained_paths):raise Refusal('timing-probe-limit','Retained observation exceeds4MiB')
        retained={key:retained_record(value,value.read_bytes()) for key,value in zip(('header','frameProbe','decoderLog'),retained_paths)}
        hashes=[]
        for value in rawfiles:
            runner.check_budget();digest,length=hash_file(value,MAX_NATIVE,runner.check_budget);hashes.append({'basename':value.name,'sha256':digest,'byteLength':length});runner.output_roles[value.name]='native-decoded'
        decoder={'ffmpegSha256':runner.inventory.tools['ffmpeg']['executable']['sha256'],'ffprobeSha256':runner.inventory.tools['ffprobe']['executable']['sha256'],'order':'decoder-output-frame-order','decodeOrder':'UNKNOWN','conversionPath':list(CONVERSION)}
        try:metadata=metadata_from_observations(source,params,header,load_json(frame_probe_path),decoder_log.read_text(errors='replace'),decoder,retained,hashes)
        except (TimingError,ValueError,KeyError,TypeError,ZeroDivisionError) as error:raise Refusal(getattr(error,'code','timing-observation-refused'),str(error))
        config=runner.json_report('timing-input.json',metadata)
        out,_,_=runner.run('video_timing',[config,*retained_paths,*rawfiles],rawfiles[0],additional_inputs=[config,*retained_paths,*rawfiles[1:]],max_file_bytes=MAX_REPORT)
        report=load_json(out)
        if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('methodSourceSha256')!=runner.inventory.tools['video_timing']['script']['sha256'] or report.get('limits')!=LIMITS
                or any(report.get(key)!=value for key,value in metadata.items() if key not in ('schema','frames'))
                or len(report.get('frames',[]))!=count or any(any(actual.get(k)!=v for k,v in frame.items()) for actual,frame in zip(report['frames'],metadata['frames']))):raise Refusal('timing-report-identity','Timing report differs from exact source/retained/native/method identities')
        runner.json_report('report.json',report)
        facts=[finding('timing-selected-frame-count',count,'measurement','count'),finding('timing-eligible-adjacent-pairs',report['cadenceSummary']['eligiblePairs'],'measurement','count'),finding('timing-native-equal-groups',len(report['duplicateGroups']),'measurement','count'),finding('timing-cadence-status',report['cadenceSummary']['status'])]
        facts.extend(finding('timing-'+key,'UNKNOWN','unknown') for key in ('deleted-frames','inserted-frames','tampering','capture-time','decode-order'))
        for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'streamIndex':params['streamIndex'],'startOrdinal':first,'frameCount':count})
        return facts,report['limitations']
    if name=='jpeg-structure':
        from jpeg_structure import METHOD,SCHEMA,MAX_REPORT
        source=runner.request['inputs'][0]
        out,_,_=runner.run('jpeg_structure',[path,source['evidenceId']],path,max_file_bytes=MAX_REPORT)
        report=load_json(out)
        expected={key:source[key] for key in ('evidenceId','sha256','byteLength')}
        if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('input')!=expected
                or report.get('parserSourceSha256')!=runner.inventory.tools['jpeg_structure']['script']['sha256']
                or out.stat().st_size>MAX_REPORT):raise Refusal('jpeg-report-identity','JPEG report differs from its exact source or owned parser')
        runner.json_report('report.json',report)
        facts=[finding('jpeg-applicability',report['applicability']),finding('jpeg-encoding',report['encoding']),
               finding('jpeg-segment-count',len(report['markers']),'measurement','count'),
               finding('jpeg-scan-count',len(report['scans']),'measurement','count'),
               finding('jpeg-tampering','UNKNOWN','unknown'),finding('jpeg-double-compression','UNKNOWN','unknown')]
        for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'parseComplete':report['parseComplete']})
        return facts,report['limitations']
    if name=='research-scene-render':
        from research_scene import analyze as analyze_research
        return analyze_research(runner)
    if name=='learned-geometry':
        from learned_geometry_job import analyze as analyze_learned
        return analyze_learned(runner)
    if name=='gaussian-reconstruction':
        from reconstruction_job import analyze as analyze_reconstruction
        return analyze_reconstruction(runner)
    if name=='scene-geometry-localize':
        # Held-back registration against the frozen incremental model; CPU, the pinned geometry interpreter.
        from localize_adapter import analyze_localize
        return analyze_localize(runner,{item['sha256']:pathlib.Path(p) for item,p in zip(runner.request['inputs'],runner.input_paths)})
    if name in ('spatial-dataset','gaussian-train','spatial-render','spatial-evaluate','scene-consistency'):
        from spatial_adapter import analyze_spatial
        paths={item['sha256']:pathlib.Path(p) for item,p in zip(runner.request['inputs'],runner.input_paths)}
        return analyze_spatial(runner,paths)
    if name=='photo-normalization':
        from photo_normalization import normalize
        return normalize(runner,path,load_json,stats,finding)
    if name=='scene-geometry-incremental':
        # A separately versioned registration method; F4 scene-geometry is untouched.
        from incremental_adapter import analyze_incremental
        return analyze_incremental(runner,{item['sha256']:pathlib.Path(p) for item,p in zip(runner.request['inputs'],runner.input_paths)})
    if name in ('frame-selection','scene-geometry','arc-analysis'):
        paths={item['sha256']:pathlib.Path(p) for item,p in zip(runner.request['inputs'],runner.input_paths)}
        if name=='frame-selection':
            from frame_selection import select_frames
            return select_frames(runner,paths)
        from geometry_adapter import analyze_geometry
        return analyze_geometry(runner,paths)
    if name in ('container','metadata') and runner.request['analyzer'].get('version')=='2':
        from metadata_projection import (EXIFTOOL_ARGUMENTS,header_arguments,packet_arguments,
            metadata_report,container_report,METADATA_LIMITATIONS,CONTAINER_LIMITATIONS)
        source=runner.request['inputs'][0]
        scope={**{key:source[key] for key in ('evidenceId','sha256','byteLength')},'identityBasis':'existing acquired original; acquisition information remains in its intake record'}
        if name=='metadata':
            out,_,_=runner.run('exiftool',[*EXIFTOOL_ARGUMENTS,path],path,source_relative=True)
            report=metadata_report(load_json(out),source,pathlib.Path(path).name)
            findings=[finding('embedded-metadata',report['normalized']),
                      finding('metadata-parser-properties',report['parserProperties']),
                      finding('metadata-composite-derived',report['compositeDerived'])]
            limitations=list(METADATA_LIMITATIONS)
        else:
            out,_,_=runner.run('ffprobe',header_arguments(path),path,source_relative=True)
            header=load_json(out)
            out,_,_=runner.run('ffprobe',packet_arguments(path,params['maxPackets']),path,source_relative=True)
            packets=load_json(out)
            report=container_report(header,packets,source,params['maxPackets'])
            findings=[finding('container-reported',header),finding('packet-count',len(packets.get('packets',[])),'measurement','count')]
            limitations=list(CONTAINER_LIMITATIONS)
        for fact in findings:fact.update(method=name+'/v2',scope=dict(scope))
        runner.json_report('report.json',report)
        return findings,limitations
    if name=='container':
        header=probe(runner,path)
        out,_,_=runner.run('ffprobe',['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe','-read_intervals','%+#'+str(params['maxPackets']),'-show_packets','-of','json',path],path)
        packets=load_json(out)
        report={'container':header,'packetSample':packets,'packetSampleLimit':params['maxPackets'],'coverage':'bounded initial packet sample; not an exhaustive structural validation'}
        findings=[finding('container-reported',header),finding('packet-count',len(packets.get('packets',[])),'measurement','count')]
        limitations=['Encoder/muxer strings are reported metadata, not proof of origin.','Trailing bytes and complete GOP behavior are not certified by this bounded sample.']
    elif name=='metadata':
        out,_,_=runner.run('exiftool',['-config','','-json','-G1','-struct','-n','-a',path],path)
        raw=load_json(out);normalized=[{k:v for k,v in item.items() if k not in ('SourceFile',) and not k.startswith('File:')} for item in raw]
        report={'raw':raw,'normalized':normalized,'metadataComparisons':metadata_disagreements(normalized),'normalization':'omit scratch pathname and host File:* attributes; retain embedded namespaces and numeric values'}
        findings=[finding('embedded-metadata',normalized)]
        limitations=['Missing metadata alone is not suspicious.','Embedded dates/GPS/software fields are untrusted declarations; no trust in acquisition time.','Only six explicit EXIF/XMP property families are compared; missing or incomparable declarations are not contradictions.']
    elif name=='c2pa':
        out,_,_=runner.run('c2pa',[path],path);raw=load_json(out);reader=raw.get('reader');error=raw.get('error')
        absent=reader is None and isinstance(error,str) and ('JumbfNotFound' in error or 'no JUMBF' in error or 'No JUMBF' in error)
        present=isinstance(reader,dict) and bool(reader.get('manifests'))
        active=(reader.get('validation_results',{}).get('activeManifest') if isinstance(reader,dict) and isinstance(reader.get('validation_results',{}),dict) else None)
        statuses=[record for group in ('success','failure','informational') for record in active.get(group,[])] if isinstance(active,dict) else []
        # Preserve exact per-code statuses. Absence of a failure is not a success assertion.
        def axis(prefixes,success,failure):
            matches=[x for x in statuses if isinstance(x,dict) and any(str(x.get('code','')).startswith(p) for p in prefixes)]
            codes={x.get('code') for x in matches}
            return {'state':'invalid' if codes.intersection(failure) else 'valid' if codes.intersection(success) else 'unknown','statuses':matches}
        report={'raw':raw,'manifestPresence':'present' if present else 'absent' if absent else 'unknown','assetBinding':axis(('assertion.dataHash.','assertion.bmffHash.'),{'assertion.dataHash.match','assertion.bmffHash.match'},{'assertion.dataHash.mismatch','assertion.bmffHash.mismatch'}),'signature':axis(('claimSignature.',),{'claimSignature.validated'},{'claimSignature.mismatch'}),'signerTrust':{'state':'unknown','reason':'No explicitly pinned trust anchor set configured'},'timestamp':axis(('timeStamp.',),{'timeStamp.validated'},{'timeStamp.mismatch'}),'timestampTrust':{'state':'unknown','reason':'No explicitly pinned TSA trust policy configured','statuses':[x for x in statuses if str(x.get('code','')).startswith('timeStamp.')]},'revocation':{'state':'unknown','reason':'Offline; no fresh revocation retrieval','statuses':[x for x in statuses if 'ocsp' in str(x.get('code','')).lower() or 'revok' in str(x.get('code','')).lower()]},'ingredientAvailability':{'state':'unknown','reason':'Embedded facts below; no external retrieval or completeness claim','recordedIngredients':{label:manifest.get('ingredients',[]) for label,manifest in reader.get('manifests',{}).items() if isinstance(manifest,dict)} if isinstance(reader,dict) else {}},'unsupportedAssertions':[x for x in statuses if isinstance(x,dict) and 'unsupported' in str(x.get('code','')).lower()]}
        findings=[finding('c2pa-offline-report',report)]
        limitations=['C2PA presence does not establish truth; absence does not establish synthesis.','Network denied. Signer trust and fresh revocation are not established.','Reader status codes are retained; missing success evidence remains unknown.']
    else:
        header=probe(runner,path);index=params['streamIndex'];streams=[s for s in header.get('streams',[]) if s.get('index')==index and s.get('codec_type')=='video']
        if len(streams)!=1:raise Refusal('unsupported-stream','Selected video stream is not present')
        stream=streams[0];w=stream.get('width');h=stream.get('height');fmt=stream.get('pix_fmt')
        if type(w)is not int or type(h)is not int or w<=0 or h<=0 or w*h>CAPABILITIES['maxPixels']:raise Refusal('pixel-limit','Native dimensions exceed supported bounds')
        if name=='pixel-domain' and (not 16<=w<=4096 or not 16<=h<=4096 or w*h>4194304):raise Refusal('pixel-limit','Pixel-domain native dimensions exceed the fixed 16–4096 / four-megapixel domain')
        if fmt not in FORMATS:raise Refusal('unsupported-native-format','No byte-preserving implementation for native pixel format '+str(fmt))
        try:timebase=Fraction(stream['time_base'])
        except (KeyError,ValueError,ZeroDivisionError):raise Refusal('unknown-timebase','Stream lacks a valid rational timebase')
        ordinals=params['frameOrdinals'];size=native_size(fmt,w,h);outputs=['frame-%03d.raw'%i for i in range(len(ordinals))]
        if size*(len(outputs)+2)>runner.remaining():raise Refusal('scratch-limit','Requested native frames exceed fixed output budget')
        select='+'.join('eq(n\\,%d)'%n for n in ordinals)
        filter_='showinfo,select='+select
        _,stderr,rawfiles=runner.run('ffmpeg',['-nostdin','-hide_banner','-y','-v','info','-max_alloc','67108864','-max_pixels','16777216','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i',path,'-map','0:'+str(index),'-an','-sn','-dn','-vf',filter_,'-frames:v',str(len(ordinals)),'-fps_mode','passthrough','-c:v','rawvideo','-threads:v','1','-pix_fmt','+'+fmt if name=='pixel-domain' else fmt,'-f','image2','-start_number','0',str(runner.directory/'frame-%03d.raw')],path,outputs,max_file_bytes=max(size,262144))
        text=stderr.read_text(errors='replace');observed={}
        observed_tb=re.search(r'config in time_base:\s*(\d+)/(\d+)',text)
        if not observed_tb or Fraction(int(observed_tb[1]),int(observed_tb[2]))!=timebase:raise Refusal('timebase-mismatch','Actual filter timebase differs from recorded stream timebase')
        for match in re.finditer(r'n:\s*(\d+)\s+pts:\s*(-?\d+).*?fmt:(\S+).*?s:(\d+)x(\d+)',text):
            n,pts,pf,fw,fh=match.groups();observed[int(n)]=(int(pts),pf,int(fw),int(fh))
        if observed and max(observed)>=256:raise Refusal('frame-limit','Decoder exceeded observed frame bound')
        observed_pts=[v[0] for v in observed.values()]
        if observed_pts and (max(observed_pts)-min(observed_pts))*timebase>60:raise Refusal('duration-limit','Observed presentation span exceeds60seconds')
        frames=[]
        for i,(ordinal,file) in enumerate(zip(ordinals,rawfiles)):
            if ordinal not in observed:raise Refusal('missing-frame','Requested exact decoded ordinal unavailable')
            pts,pf,fw,fh=observed[ordinal]
            if (pf,fw,fh)!=(fmt,w,h) or file.stat().st_size!=size:raise Refusal('native-mismatch','Decoder geometry/format/byte count differs from frozen native layout')
            data=file.read_bytes();frame={'sourceEvidenceId':runner.request['inputs'][0]['evidenceId'],'streamIndex':index,'decodedOrdinal':ordinal,'pts':str(pts),'timeBaseNumerator':str(timebase.numerator),'timeBaseDenominator':str(timebase.denominator),'presentationTime':{'numerator':str(pts*timebase.numerator),'denominator':str(timebase.denominator)},'nativePixelFormat':fmt,'bitDepth':FORMATS[fmt][0],'width':w,'height':h,'streamColorDeclarations':{k:stream.get(k) for k in ('color_range','color_space','color_transfer','color_primaries','chroma_location')},'orientation':{'autoRotation':False,'streamSideDataDeclarations':stream.get('side_data_list',[]),'perFrameOrientation':'unmeasured'},'decoderBuild':runner.inventory.tools['ffmpeg']['executable']['sha256'],'conversionPath':['software decode','native '+fmt+' raw planes; no autorotation/no resize'],'outputSha256':hashlib.sha256(data).hexdigest(),'basename':file.name}
            if name=='image-measurements':
                summary=stats(data,fmt,w,h,runner.check_budget);frame['statistics']=summary
                for metric in ('minimum','maximum','mean','variance','laplacianVariance'):
                    if summary[metric] is not None:findings.append(finding('frame-'+str(ordinal)+'-'+metric,summary[metric],'measurement','native-code-value-squared' if 'ariance' in metric else 'native-code-value',('Selected native component: '+summary['component'],)))
            runner.output_roles[file.name]='native-decoded';frames.append(frame)
        if name=='pixel-domain':
            from pixel_domain import INPUT_SCHEMA,SCHEMA,METHOD,MAX_REPORT,LIMITS
            source=runner.request['inputs'][0];frame=frames[0];frame['rawByteLength']=rawfiles[0].stat().st_size
            def declaration(value):return None if value is None or value=='' else str(value) if type(value)is int else value
            encoding={key:declaration(value) for key,value in (
                ('formatName',header.get('format',{}).get('format_name')),('codecName',stream.get('codec_name')),
                ('codecLongName',stream.get('codec_long_name')),('pixelFormatDeclaration',stream.get('pix_fmt')),
                ('bitsPerRawSampleDeclaration',stream.get('bits_per_raw_sample')))}
            original={key:source[key] for key in ('evidenceId','sha256','byteLength')}
            metadata={'schema':INPUT_SCHEMA,'input':original,'sourceEncoding':encoding,'nativeFrame':frame}
            config=runner.json_report('pixel-input.json',metadata)
            out,_,_=runner.run('pixel_domain',[str(rawfiles[0]),str(config)],str(rawfiles[0]),additional_inputs=[str(config)],max_file_bytes=MAX_REPORT)
            report=load_json(out)
            if (report.get('schema')!=SCHEMA or report.get('method')!=METHOD or report.get('input')!=original
                    or report.get('nativeFrame')!=frame or report.get('sourceEncoding')!=encoding or report.get('limits')!=LIMITS
                    or report.get('methodSourceSha256')!=runner.inventory.tools['pixel_domain']['script']['sha256']
                    or out.stat().st_size>MAX_REPORT):raise Refusal('pixel-report-identity','Pixel report differs from its exact source, native frame or owned method')
            facts=[finding('pixel-applicability',report['applicability'])]
            if report['metrics'] is not None:
                for axis in ('horizontal','vertical'):
                    facts.append(finding('pixel-'+axis+'-difference-energy',report['metrics']['energy'][axis]['normalizedMeanSquaredDifference'],'measurement','ratio'))
                for lag in report['metrics']['autocorrelation']['lags']:
                    for axis in ('horizontal','vertical'):
                        value=lag[axis]['value']
                        facts.append(finding('pixel-'+axis+'-autocorrelation-lag-'+str(lag['lag']),report['metrics']['autocorrelation']['reason'] if value is None else value,'unknown' if value is None else 'measurement',None if value is None else 'ratio'))
            facts.extend(finding('pixel-'+name,'UNKNOWN','unknown') for name in ('resampling','interpolation-kernel','manipulation'))
            for fact in facts:fact.update(method=METHOD,scope={'sourceSha256':source['sha256'],'nativeOutputSha256':frame['outputSha256'],'decodedOrdinal':frame['decodedOrdinal']})
            runner.json_report('report.json',report)
            return facts,report['limitations']
        # Proxy generation is explicit and has its own identities; never used for native statistics.
        proxies=['frame-%03d.png'%i for i in range(len(ordinals))]
        _,_,images=runner.run('ffmpeg',['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-max_pixels','16777216','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i',path,'-map','0:'+str(index),'-an','-sn','-dn','-vf','select='+select,'-frames:v',str(len(ordinals)),'-fps_mode','passthrough','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','-start_number','0',str(runner.directory/'frame-%03d.png')],path,proxies,max_file_bytes=max(w*h*4,262144))
        for frame,image in zip(frames,images):runner.output_roles[image.name]='display-proxy';frame['displayProxy']={'basename':image.name,'conversion':['native decode','FFmpeg conversion to rgb24','PNG encoding'],'analysisSource':False}
        duplicates=[{'ordinals':[frames[i-1]['decodedOrdinal'],frames[i]['decodedOrdinal']],'equal':frames[i-1]['outputSha256']==frames[i]['outputSha256']} for i in range(1,len(frames))]
        changes=[]
        if name=='image-measurements':
            for i in range(1,len(rawfiles)):
                cue=scene_change(rawfiles[i-1].read_bytes(),rawfiles[i].read_bytes(),fmt,w,h,runner.check_budget)
                cue['ordinals']=[ordinals[i-1],ordinals[i]];changes.append(cue)
                for metric in ('normalizedMeanAbsoluteDifference','histogramTotalVariation'):
                    findings.append(finding('pair-'+str(ordinals[i-1])+'-'+str(ordinals[i])+'-'+metric,cue[metric],'measurement','ratio',('Selected native frames; no calibrated cut classification.',)))
        report={'frames':frames,'nativeDuplicateComparisons':duplicates,'selectedCadence':selected_cadence(frames),'sceneChangeCues':changes,'stream':stream}
        findings.append(finding('native-frame-count',len(frames),'measurement','count'))
        limitations=['Only explicitly selected bounded decoded ordinals are represented.','Duplicate equality is native decoded bytes, not encoded-file equality.','RGB24 PNGs are display proxies; native raw planes remain the measurement source.','Laplacian variance is an uncalibrated sharpness measurement, not a quality or origin verdict.']
    runner.json_report('report.json',report)
    return findings,limitations
