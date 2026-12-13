"""Independent manual PCM custody controls for the prospective offline branch.

No native analyzer or media executable is imported/run. Constructed PCM bytes,
clock observations and fixed PNG bytes form a coherent package fixture, not
evidence that FFmpeg executed these fixture records. Real execution is separate.
"""
import copy
from fractions import Fraction
import hashlib
import importlib.util
import json
import math
import pathlib
import struct
import unittest
import zlib

ROOT=pathlib.Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('audio_navigation_offline',ROOT/'scripts/verify-forensic-bundle.py')
VERIFIER=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(VERIFIER)


def encoded(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def identity(name,raw):return dict(basename=name,sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))
def rational(n,d=1):
    value=Fraction(n,d);return dict(numerator=str(value.numerator),denominator=str(value.denominator))


LIMITS=dict(gpu=False,maxChannels=2,maxConfigBytes=131072,maxDecodedSampleFrames=57600000,maxDecoderLogBytes=8388608,maxEnvelopeBins=2048,maxEnvelopeBytes=4194304,maxFrameIndexBytes=8388608,maxFrameSamples=65536,maxInputBytes=134217728,maxNativeFrames=16384,maxOccupiedSeconds=300,maxProbeBytes=8388608,maxRamBytes=2147483648,maxReportBytes=4194304,maxSampleRate=192000,maxScratchBytes=268435456,maxSelectedSampleFrames=262144,maxSelectedWaveBytes=4194304,maxSpectrogramBytes=8388608,maxWaveBytes=83886080,maxWaveHeaderBytes=65536,threads=1,timeoutSeconds=120)
DECODER=dict(byteOrder='little-endian',ffmpegSha256='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',ffmpegVersionFirstLine='ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',ffprobeSha256='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',ffprobeVersionFirstLine='ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers')
FILTER='[0:a:0]aresample=osf=fltp:async=0:dither_method=0,showspectrumpic=s=1280x512:mode=separate:color=intensity:scale=log:fscale=log:win_func=hann:orientation=vertical:gain=1:drange=120:limit=0:legend=disabled[spectrum]'
SPECTRUM=dict(color='intensity',dynamicRange='120',fftLength='UNSPECIFIED_FILTER_IMPLEMENTATION',filter=FILTER,frequencyScale='log',gain='1',inputConversion='native integer to normalized planar float32; display FFT only; possible s32 precision loss; no rate or channel-order change',interpretation='display-only;not-calibrated-spectral-measurement',legend=False,limit='0',mode='separate',orientation='vertical',overlap='UNSPECIFIED_FILTER_IMPLEMENTATION',scale='log',size=dict(height=512,width=1280),version='audio-navigation-showspectrumpic/v1',window='hann')
RECIPE=dict(decoderChecksum='ashowinfo-adler32-seed-zero;whole-packed-native-frames',playbackClock='occupied-sample-time;no-gap-fill',sampleConversion='native-and-WAVE: none; packed-native-s16-or-s32',sourceClock='copyts;primary-PTS-besteffort-DTS-filter-clocks-separate',sourceDecode='natural-selected-stream-EOF-from-source-start;no-seek-or-trim',spectrogram=SPECTRUM,tools=['ffprobe','ffmpeg','ffmpeg','audio_navigation'],version='audio-navigation-command-recipe/v1')
LIMITATIONS=[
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


def make_wave(payload,rate,channels,bits,junk=False):
    stride=channels*bits//8
    fmt=struct.pack('<HHIIHHHHI',65534,channels,rate,rate*stride,stride,bits,22,bits,3 if channels==2 else 4)+bytes.fromhex('0100000000001000800000aa00389b71')
    body=b'WAVEfmt '+struct.pack('<I',40)+fmt+(b'JUNK'+struct.pack('<I',28)+bytes(28)if junk else b'')+b'data'+struct.pack('<I',len(payload))+payload
    raw=b'RIFF'+struct.pack('<I',len(body))+body
    offset=104 if junk else 68
    chunks=[dict(id='fmt ',offset=12,dataOffset=20,byteLength=40,paddedByteLength=40)]
    if junk:chunks.append(dict(id='JUNK',offset=60,dataOffset=68,byteLength=28,paddedByteLength=28))
    chunks.append(dict(id='data',offset=offset-8,dataOffset=offset,byteLength=len(payload),paddedByteLength=len(payload)))
    desc=dict(container='RIFF/WAVE',formatTag=65534,subFormat='PCM_INTEGER',channelCount=channels,sampleRate=rate,scalarBits=bits,validBits=bits,blockAlign=stride,byteRate=rate*stride,channelMask=3 if channels==2 else 4,dataOffset=offset,dataByteLength=len(payload),dataSha256=hashlib.sha256(payload).hexdigest(),sampleFrames=len(payload)//stride,chunks=chunks,timing='concatenated-decoder-output-samples;timestamp-gaps-not-filled')
    return raw,desc


def fixed_png():
    def chunk(name,raw):return struct.pack('>I',len(raw))+name+raw+struct.pack('>I',zlib.crc32(name+raw)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',1280,512,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\0'+bytes(1280*3))*512))+chunk(b'IEND',b'')


class Fixture:
    def __init__(self,n=8,bits=32,channels=2,missing=False,gap=False):
        self.rate=32000;self.n=n;self.bits=bits;self.channels=channels;self.stride=channels*bits//8;self.scale=2**(bits-1)
        self.start=1;self.count=6;self.cut=n//2;self.missing=missing;self.gap=gap
        pattern=[[-self.scale,256],[-256,0],[0,0],[256,512],[self.scale-(256 if bits==32 else 1),-256],[0,768],[512,-512],[-512,0]]
        self.samples=[tuple(pattern[i%8][:channels])for i in range(n)]
        self.raw_pcm=b''.join(struct.pack('<'+('h'if bits==16 else'i')*channels,*row)for row in self.samples)
        self.blobs={};self.by_output={}
        self.cpu=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
        self.policy=dict(version='audio-navigation/v1',streamIndex=0,startSample=self.start,sampleCount=self.count)
        self.codec='pcm_s24le'if bits==32 else'pcm_s16le';self.source_bits=24 if bits==32 else 16;self.fmt='s32'if bits==32 else's16'
        source_pcm=b''.join((q>>8).to_bytes(3,'little',signed=True)for row in self.samples for q in row)if bits==32 else self.raw_pcm
        source_body=b'WAVEfmt '+struct.pack('<IHHIIHH',16,1,channels,self.rate,self.rate*channels*self.source_bits//8,channels*self.source_bits//8,self.source_bits)+b'data'+struct.pack('<I',len(source_pcm))+source_pcm
        original_raw=b'RIFF'+struct.pack('<I',len(source_body))+source_body
        self.original_raw=original_raw
        digest=hashlib.sha256(original_raw).hexdigest()
        self.original=dict(id='00000000-0000-4000-8000-000000000001',sha256=digest,byteLength=len(original_raw),role='encoded-original',storage='originals',objectKey=digest)
        self.source=dict(evidenceId='00000000-0000-4000-8000-000000000002',role='source',ordinal=0,artifact=self.original)
        self.input=dict(evidenceId=self.source['evidenceId'],sha256=digest,byteLength=len(original_raw))
        self.spec=dict(id='00000000-0000-4000-8000-000000000003',caseId='00000000-0000-4000-8000-000000000004',analyzer=dict(id='audio-navigation',version='1',implementationSha256='2'*64),parameters=self.policy,parametersSha256='3'*64,resources=self.cpu,inputs=[self.source])
        self.receipt=dict(id='00000000-0000-4000-8000-000000000005',attemptId='00000000-0000-4000-8000-000000000006',caseId=self.spec['caseId'],experimentId=self.spec['id'],inputs=[self.original],completion='complete',outputs=[])
        self.wave_raw,wave=make_wave(self.raw_pcm,self.rate,channels,bits,True);self.set('audio-navigation.wav',self.wave_raw)
        self.wave=dict(**identity('audio-navigation.wav',self.wave_raw),**wave)
        selected=self.raw_pcm[self.start*self.stride:(self.start+self.count)*self.stride]
        selected_raw,selected_desc=make_wave(selected,self.rate,channels,bits);self.set('audio-selected.wav',selected_raw)
        self.selected_wave=dict(**identity('audio-selected.wav',selected_raw),**selected_desc)
        self.set('audio-spectrogram.png',fixed_png())
        self.spectrum=dict(**identity('audio-spectrogram.png',self.get('audio-spectrogram.png')),width=1280,height=512,bitDepth=8,colorType=2,displayOnly=True,recipe=SPECTRUM)
        self.probe=self.make_probe();self.set('command-01.stdout',encoded(self.probe));self.set('command-01.stderr',b'');self.set('command-02.stdout',b'');self.set('command-03.stdout',b'');self.set('command-03.stderr',b'');self.set('command-04.stderr',b'')
        self.set('command-02.stderr',self.make_log())
        self.index=self.make_index();self.set('audio-frame-index.json',encoded(self.index))
        self.envelope=self.make_envelope();self.set('audio-envelope.json',encoded(self.envelope))
        self.retained=dict(probe=identity('command-01.stdout',self.get('command-01.stdout')),decoderLog=identity('command-02.stderr',self.get('command-02.stderr')))
        self.config=dict(schema='forensic-audio-navigation-input/v1',input=self.input,policy=self.policy,decoder=DECODER,methodSourceSha256='4'*64,retained=self.retained,wave=identity('audio-navigation.wav',self.wave_raw),spectrogram=identity('audio-spectrogram.png',self.get('audio-spectrogram.png')))
        self.set('audio-navigation-input.json',encoded(self.config))
        self.report=self.make_report();self.set_report(self.report)
        self.receipt['execution']=dict(service=dict(isolation='landlock-seccomp-cgroup/v1',network='denied',resources=self.cpu,error=None,commands=self.commands()))

    def stats(self,first,end):
        result=[]
        for channel in range(self.channels):
            values=[row[channel]for row in self.samples[first:end]];n=end-first;squares=sum(q*q for q in values);mean=Fraction(squares,n*self.scale*self.scale)
            result.append(dict(channelIndex=channel,sampleCount=n,scaleDenominator=str(self.scale),minQ=str(min(values)),maxQ=str(max(values)),sumQ=str(sum(values)),sumSquaresQ=str(squares),zeroCount=values.count(0),peakExact=rational(max(abs(q)for q in values),self.scale),meanSquareExact=rational(mean),rmsApprox=math.sqrt(float(mean))))
        return result

    def make_probe(self):
        frames=[]
        for i,(first,n)in enumerate(((0,self.cut),(self.cut,self.n-self.cut))):
            pts=1000+first+(self.rate if self.gap and i else 0)
            f=dict(media_type='audio',stream_index=0,sample_fmt=self.fmt,sample_rate=str(self.rate),nb_samples=n,channels=self.channels,channel_layout='stereo'if self.channels==2 else'mono',pts=pts,best_effort_timestamp=pts+1,pkt_dts=pts-1)
            if self.missing and i:del f['pts']
            frames.append(f)
        audio=dict(index=0,codec_type='audio',codec_name=self.codec,sample_fmt=self.fmt,sample_rate=str(self.rate),channels=self.channels,channel_layout='stereo'if self.channels==2 else'mono',time_base='1/32000',bits_per_sample=self.source_bits,bits_per_raw_sample=str(self.source_bits),start_pts=1000,duration_ts=self.n,nb_frames=None)
        return dict(format=dict(format_name='wav'),streams=[audio],frames=frames)

    def make_log(self):
        lines=[f'[graph_0_in_0_0 @ 0x1] tb:1/32000 samplefmt:{self.fmt} samplerate:32000 chlayout:'+('stereo'if self.channels==2 else'mono')]
        for i,(first,n)in enumerate(((0,self.cut),(self.cut,self.n-self.cut))):
            checksum=f'{zlib.adler32(self.raw_pcm[first*self.stride:(first+n)*self.stride],0)&0xffffffff:08X}';pts=1000+first+(self.rate if self.gap and i else 0)
            for name in ('native','packed'):
                lines.append(f'[ashowinfo@{name} @ 0x2] n:{i} pts:{pts} pts_time:0 fmt:{self.fmt} channels:{self.channels} chlayout:'+('stereo'if self.channels==2 else'mono')+f' rate:32000 nb_samples:{n} checksum:{checksum} plane_checksums: [{checksum}]')
        return ('\n'.join(lines)+'\n').encode()

    def make_index(self):
        rows=[]
        for i,(first,n)in enumerate(((0,self.cut),(self.cut,self.n-self.cut))):
            raw=self.raw_pcm[first*self.stride:(first+n)*self.stride];checksum=f'{zlib.adler32(raw,0)&0xffffffff:08X}';pts=1000+first+(self.rate if self.gap and i else 0)
            rows.append(dict(frameOrdinal=i,probeFrameOrdinal=i,firstSampleOrdinal=first,sampleCount=n,rawPts=None if self.missing and i else str(pts),bestEffortTimestamp=str(pts+1),packetDts=str(pts-1),sourceFilterRawPts=str(pts),packedFilterRawPts=str(pts),nativeChecksum=checksum,nativePlaneChecksums=[checksum],packedChecksum=checksum,packedPlaneChecksums=[checksum],waveByteOffset=104+first*self.stride,waveByteLength=len(raw),payloadSha256=hashlib.sha256(raw).hexdigest()))
        return dict(schema='forensic-audio-navigation-frame-index/v1',method='audio-navigation/v1',sourceSha256=self.original['sha256'],waveSha256=self.wave['sha256'],sampleRate=self.rate,channelCount=self.channels,sampleFrames=self.n,frameCount=2,nativeSampleFormat=self.fmt,packedSampleFormat=self.fmt,channelLayout='stereo'if self.channels==2 else'mono',probeTimeBase=rational(1,self.rate),sourceFilterTimeBase=rational(1,self.rate),packedFilterTimeBase=None,frames=rows)

    def make_envelope(self):
        count=min(2048,self.n)
        bins=[dict(binIndex=i,startSample=i*self.n//count,endSampleExclusive=(i+1)*self.n//count,sampleCount=(i+1)*self.n//count-i*self.n//count,channels=self.stats(i*self.n//count,(i+1)*self.n//count))for i in range(count)]
        return dict(schema='forensic-audio-navigation-envelope/v1',method='audio-navigation/v1',sourceSha256=self.original['sha256'],waveSha256=self.wave['sha256'],sampleRate=self.rate,channelCount=self.channels,scalarBits=self.bits,scaleDenominator=str(self.scale),sampleFrames=self.n,binCount=count,bins=bins)

    def make_report(self):
        selection=[];offset=0;end=self.start+self.count
        for f in self.index['frames']:
            left=max(self.start,f['firstSampleOrdinal']);right=min(end,f['firstSampleOrdinal']+f['sampleCount'])
            if left<right:
                length=(right-left)*self.stride;selection.append(dict(sourceFrameOrdinal=f['frameOrdinal'],firstSelectedSampleOrdinal=left,offsetInSourceFrame=left-f['firstSampleOrdinal'],sampleCount=right-left,waveByteOffset=104+left*self.stride,selectedByteOffset=offset,byteLength=length));offset+=length
        def selected_time(part,source_filter=False,finish=False):
            row=self.index['frames'][part['sourceFrameOrdinal']];pts=row['sourceFilterRawPts'if source_filter else'rawPts']
            return None if pts is None else rational(int(pts)+part['offsetInSourceFrame']+(part['sampleCount']if finish else 0),self.rate)
        interval_counts={key:{kind:int(kind==('UNKNOWN'if self.missing and key=='probe'else'GAP'if self.gap else'AGREES'))for kind in ('AGREES','GAP','OVERLAP','UNKNOWN')}for key in ('probe','sourceFilter')}
        timing=dict(sampleOrder='continuous-decoder-output-from-source-start',playback='occupied-sample-time;timestamp-gaps-not-filled',sourceProbeOrigin=rational(1000,self.rate),sourceFilterOrigin=rational(1000,self.rate),intervalCounts=interval_counts,selected=dict(probeStart=selected_time(selection[0]),probeEndExclusive=selected_time(selection[-1],finish=True),filterStart=selected_time(selection[0],True),filterEndExclusive=selected_time(selection[-1],True,True),occupiedStartSeconds=rational(self.start,self.rate),occupiedDurationSeconds=rational(self.count,self.rate),captureTime='UNKNOWN'))
        audio=self.probe['streams'][0]
        declarations=dict(containerFormat='wav',codecName=self.codec,sampleFormat=self.fmt,sampleRate=str(self.rate),channels=self.channels,channelLayout=audio['channel_layout'],bitsPerSample=self.source_bits,bitsPerRawSample=str(self.source_bits),timeBase='1/32000',startPts='1000',durationTs=str(self.n),nbFrames=None,interpretation='retained-declarations;not-independent-capture-verification')
        return dict(schema='forensic-audio-navigation/v1',method='audio-navigation/v1',methodSourceSha256='4'*64,input=self.input,policy=self.policy,decoder=DECODER,
            native=dict(sourcePcmCodec=self.codec,sourceBitsPerSample=self.source_bits,nativeSampleFormat=self.fmt,storedSampleFormat=self.fmt+'le',scalarBits=self.bits,scaleDenominator=str(self.scale),sampleRate=self.rate,channelCount=self.channels,channelLayout=audio['channel_layout'],channelOrder='native-decoder-order',byteOrder='little-endian'),declarations=declarations,
            coverage=dict(decodedSampleFrames=self.n,decodedAVFrames=2,sourceEndOfStream='OBSERVED_TOOL_COMPLETION',actualStartSample=self.start,actualSampleCount=self.count,selectionComplete=True,occupiedDurationSeconds=rational(self.n,self.rate),outsideSelection='overview-only;not-selected-inspection'),timing=timing,selectionMap=selection,wholeChannels=self.stats(0,self.n),selectedChannels=self.stats(self.start,self.start+self.count),
            artifacts=dict(wave=self.wave,selectedWave=self.selected_wave,frameIndex=identity('audio-frame-index.json',self.get('audio-frame-index.json')),envelope=identity('audio-envelope.json',self.get('audio-envelope.json')),spectrogram=self.spectrum),retained=self.retained,commandRecipe=RECIPE,inferences={key:'UNKNOWN'for key in ('authenticity','captureAvSynchronization','captureTime','editedAudio','missingAudioCause','physicalClipping','speakerIdentity','voiceCloning','wholeRecordingVerification')},limits=LIMITS,limitations=LIMITATIONS)

    def commands(self):
        entries='format=format_name:stream=index,codec_type,codec_name,sample_fmt,sample_rate,channels,channel_layout,time_base,bits_per_sample,bits_per_raw_sample,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout'
        args=[['-v','error','-threads','1','-max_alloc','67108864','-protocol_whitelist','file,pipe','-select_streams','0','-show_format','-show_streams','-show_frames','-show_entries',entries,'-of','json=compact=1','{source}'],
            ['-nostdin','-hide_banner','-y','-v','verbose','-xerror','-err_detect','explode','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noauto_conversion_filters','-guess_layout_max','0','-protocol_whitelist','file,pipe','-i','{source}','-map','0:0','-vn','-sn','-dn','-map_metadata','-1','-af','ashowinfo@native,ashowinfo@packed','-c:a','pcm_s16le'if self.bits==16 else'pcm_s32le','-threads:a','1','-sample_fmt',self.fmt,'-fflags','+bitexact','-flags:a','+bitexact','-f','wav','{outputs}/audio-navigation.wav'],
            ['-nostdin','-hide_banner','-y','-v','error','-xerror','-max_alloc','67108864','-threads','1','-filter_threads','1','-filter_complex_threads','1','-protocol_whitelist','file,pipe','-i','{source}','-filter_complex',FILTER,'-map','[spectrum]','-frames:v','1','-an','-sn','-dn','-map_metadata','-1','-c:v','png','-threads:v','1','-pix_fmt','rgb24','-f','image2','{outputs}/audio-spectrogram.png'],
            ['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{outputs}']]
        result=[]
        for i,(tool,arguments)in enumerate(zip(RECIPE['tools'],args),1):
            row=dict(tool=tool,arguments=arguments,returnCode=0,stdout=f'command-{i:02d}.stdout',stderr=f'command-{i:02d}.stderr',executableSha256=DECODER.get(tool+'Sha256','5'*64),versionOutput=DECODER.get(tool+'VersionFirstLine','audio-navigation/v1; owned stdlib-only packed PCM navigation'))
            if i==4:row['scriptSha256']='4'*64
            result.append(row)
        return result

    def set(self,name,raw):
        self.blobs[name]=raw;old=next((d for d in self.by_output.values()if d['outputName']==name),None);ident=old['output']['id']if old else f'00000000-0000-4000-8000-{100+len(self.by_output):012d}'
        role='native-decoded'if name=='audio-navigation.wav'else'display-proxy'if name in ('audio-selected.wav','audio-spectrogram.png')else'analysis-report'if name in ('audio-navigation-report.json','audio-envelope.json','audio-frame-index.json')else'other'
        digest=hashlib.sha256(raw).hexdigest();artifact=dict(id=ident,sha256=digest,byteLength=len(raw),role=role,storage='derived',objectKey=digest)
        self.by_output[ident]=dict(output=artifact,outputName=name,parents=[self.original],caseId=self.spec['caseId'],evidenceId=self.source['evidenceId'],experimentId=self.spec['id'],attemptId=self.receipt['attemptId'],analyzer=self.spec['analyzer'],parametersSha256=self.spec['parametersSha256'])
        self.receipt['outputs']=[d['output']for d in self.by_output.values()]

    def get(self,name):return self.blobs[name]
    def set_report(self,value):self.report=value;self.set('audio-navigation-report.json',encoded(value));self.set('command-04.stdout',encoded(value))
    def rebind_artifact(self,key,name,raw):
        self.set(name,raw);self.report['artifacts'][key]=dict(self.report['artifacts'][key],**identity(name,raw));self.set_report(self.report)
    def validate(self):
        def read(a,maximum):
            raw=self.get(self.by_output[a['id']]['outputName'])
            if len(raw)>maximum:raise ValueError('fixture read exceeds admitted bound')
            return raw
        return VERIFIER.validate_audio_navigation(self.spec,self.receipt,self.by_output,read)


class AudioNavigationOffline(unittest.TestCase):
    def test_exact_pcm24_s32_payload_nonzero_window_channels_and_riff_offsets(self):
        f=Fixture();f.validate()
        self.assertEqual(f.wave['dataOffset'],104);self.assertEqual(f.selected_wave['dataOffset'],68)
        self.assertEqual(f.report['selectedChannels'][0]['sampleCount'],6)
        self.assertEqual(f.report['wholeChannels'][0]['minQ'],'-2147483648')
        self.assertEqual(f.report['wholeChannels'][0]['maxQ'],'2147483392')

    def test_exact2048_bin_partition_covers4099_samples_with_no_gaps(self):
        f=Fixture(n=4099,bits=16,channels=1);f.validate();bins=f.envelope['bins']
        self.assertEqual(len(bins),2048);self.assertEqual(sum(b['sampleCount']for b in bins),4099)
        self.assertEqual(bins[0]['startSample'],0);self.assertEqual(bins[-1]['endSampleExclusive'],4099)
        self.assertTrue(all(a['endSampleExclusive']==b['startSample']for a,b in zip(bins,bins[1:])))

    def test_missing_primary_pts_does_not_borrow_best_effort_and_gap_does_not_fill_pcm(self):
        missing=Fixture(missing=True);missing.validate()
        self.assertIsNone(missing.report['timing']['selected']['probeEndExclusive'])
        self.assertIsNotNone(missing.report['timing']['selected']['filterEndExclusive'])
        gap=Fixture(gap=True);gap.validate()
        self.assertEqual(gap.report['timing']['intervalCounts']['probe']['GAP'],1)
        self.assertEqual(gap.wave['sampleFrames'],8)
        self.assertEqual(gap.report['timing']['selected']['occupiedDurationSeconds'],rational(6,32000))

    def test_coherently_rehashed_envelope_counts_and_channel_statistics_refuse(self):
        f=Fixture();changed=copy.deepcopy(f.envelope);changed['bins'][0]['channels'][0]['sumQ']='0'
        f.rebind_artifact('envelope','audio-envelope.json',encoded(changed))
        with self.assertRaisesRegex(ValueError,'envelope'):f.validate()
        f=Fixture();f.report=copy.deepcopy(f.report);c=f.report['selectedChannels'][1];c['sumSquaresQ']=str(int(c['sumSquaresQ'])+1);mean=Fraction(int(c['sumSquaresQ']),6*f.scale*f.scale);c['meanSquareExact']=rational(mean);c['rmsApprox']=math.sqrt(float(mean));f.set_report(f.report)
        with self.assertRaisesRegex(ValueError,'quantities'):f.validate()

    def test_rehashed_frame_ordinal_clock_and_payload_hash_cannot_replace_join(self):
        for key,value in [('rawPts','0'),('firstSampleOrdinal',1),('payloadSha256','0'*64),('waveByteOffset',68),('packedFilterRawPts','1001')]:
            with self.subTest(key=key):
                f=Fixture();changed=copy.deepcopy(f.index);changed['frames'][0][key]=value;f.rebind_artifact('frameIndex','audio-frame-index.json',encoded(changed))
                with self.assertRaisesRegex(ValueError,'frame index'):f.validate()

    def test_selected_wave_byte_or_header_substitution_refuses(self):
        for at in (4,20,68):
            f=Fixture();raw=bytearray(f.get('audio-selected.wav'));raw[at]^=1;f.rebind_artifact('selectedWave','audio-selected.wav',bytes(raw))
            with self.assertRaisesRegex(ValueError,'selected WAVE'):f.validate()

    def test_whole_payload_mutation_is_detected_by_native_frame_checksums(self):
        f=Fixture();raw=bytearray(f.wave_raw);raw[104]^=1;f.rebind_artifact('wave','audio-navigation.wav',bytes(raw))
        with self.assertRaisesRegex(ValueError,'checksum'):f.validate()

    def test_whole_wave_chunk_and_fixed_png_crc_boundaries_refuse(self):
        f=Fixture();raw=bytearray(f.wave_raw);raw[4]^=1;f.rebind_artifact('wave','audio-navigation.wav',bytes(raw))
        with self.assertRaisesRegex(ValueError,'RIFF'):f.validate()
        f=Fixture();raw=bytearray(f.get('audio-spectrogram.png'));raw[-1]^=1;f.rebind_artifact('spectrogram','audio-spectrogram.png',bytes(raw))
        with self.assertRaisesRegex(ValueError,'CRC'):f.validate()

    def test_cross_case_attempt_parent_and_role_substitutions_refuse(self):
        for field,value in [('caseId','foreign-case'),('attemptId','foreign-attempt'),('evidenceId','foreign-source'),('parents',[])]:
            f=Fixture();next(iter(f.by_output.values()))[field]=value
            with self.assertRaisesRegex(ValueError,'authority'):f.validate()
        f=Fixture();d=next(d for d in f.by_output.values()if d['outputName']=='audio-navigation.wav');d['output']['role']='display-proxy'
        with self.assertRaisesRegex(ValueError,'authority'):f.validate()

    def test_recipe_source_clock_and_scientific_claim_substitutions_refuse(self):
        for mutate in (
            lambda f:f.receipt['execution']['service']['commands'][1]['arguments'].extend(['-ss','60']),
            lambda f:f.receipt['execution']['service'].__setitem__('network','allowed'),
            lambda f:f.report['coverage'].__setitem__('selectionComplete',1),
            lambda f:f.report['timing']['selected'].__setitem__('captureTime','VERIFIED'),
            lambda f:f.report['inferences'].__setitem__('physicalClipping','DETECTED'),
            lambda f:f.report['commandRecipe'].__setitem__('sampleConversion','resampled'),
        ):
            f=Fixture();f.report=copy.deepcopy(f.report);mutate(f);f.set_report(f.report)
            with self.assertRaises(ValueError):f.validate()

    def test_unsupported_float_multichannel_and_limits_never_receive_fallback(self):
        for key,value in [('codec_name','pcm_f32le'),('channels',3),('sample_fmt','fltp')]:
            f=Fixture();probe=copy.deepcopy(f.probe);probe['streams'][0][key]=value;f.set('command-01.stdout',encoded(probe));f.report['retained']['probe']=identity('command-01.stdout',f.get('command-01.stdout'));f.set_report(f.report)
            with self.assertRaises(ValueError):f.validate()
        f=Fixture();f.original['byteLength']=134217729
        with self.assertRaisesRegex(ValueError,'domain'):f.validate()

    def test_failed_receipt_has_no_invented_successful_pcm_or_playback(self):
        f=Fixture();f.receipt['completion']='failed';f.receipt['outputs']=[];f.by_output={};f.validate()

    def test_rehashed_native_corrupt_packet_diagnostics_refuse_complete_coverage(self):
        for diagnostic in (b'Packet corrupt',b'Invalid PCM packet'):
            f=Fixture();raw=f.get('command-02.stderr')+b'\n'+diagnostic+b'\n';f.set('command-02.stderr',raw)
            ref=identity('command-02.stderr',raw);f.report['retained']['decoderLog']=ref;f.config['retained']['decoderLog']=ref
            f.set('audio-navigation-input.json',encoded(f.config));f.set_report(f.report)
            with self.assertRaisesRegex(ValueError,'native decoder retained a failure'):f.validate()


if __name__=='__main__':unittest.main()
