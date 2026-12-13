"""Focused offline integrity controls; no media decode or native execution.

The three-frame oracle is written independently of video_navigation.py. Its
nonzero source origin and legitimate VFR intervals must survive unchanged.
Coherently rehashed substitutions exercise scientific joins beyond tar hashes.
"""
import copy
from fractions import Fraction
import hashlib
import importlib.util
import json
import pathlib
import unittest

ROOT=pathlib.Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('navigation_offline_verifier',ROOT/'scripts/verify-forensic-bundle.py')
VERIFIER=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VERIFIER)


def encoded(value,newline=True):
    return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False)+('\n'if newline else'')).encode()


def identity(name,raw):
    return dict(basename=name,sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))


def rational(n,d=1):
    value=Fraction(n,d)
    return dict(numerator=str(value.numerator),denominator=str(value.denominator))


LIMITS=dict(maxInputBytes=134217728,maxPixels=4194304,minDimension=16,maxDimension=4096,maxFrames=16384,maxIndexBytes=8388608,maxProbeBytes=8388608,maxReportBytes=8388608,maxDisplayBytes=33554432,maxDisplayWidth=640,maxDisplayHeight=360,maxEncoderLogBytes=8388608,maxObservedSpanSeconds=600,maxScratchBytes=268435456,maxRamBytes=2147483648,threads=1,timeoutSeconds=120,gpu=False)
LIMITATIONS=[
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


class Fixture:
    def __init__(self):
        self.cpu=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
        self.decoder=dict(ffmpegSha256='dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',ffprobeSha256='94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c')
        self.original=dict(id='00000000-0000-4000-8000-000000000001',sha256='1'*64,byteLength=12345,role='encoded-original',storage='originals',objectKey='1'*64)
        self.source=dict(evidenceId='00000000-0000-4000-8000-000000000002',artifact=self.original,role='source',ordinal=0)
        self.input=dict(evidenceId=self.source['evidenceId'],sha256=self.original['sha256'],byteLength=self.original['byteLength'])
        self.policy=dict(version='video-navigation/v1',streamIndex=0)
        self.spec=dict(id='00000000-0000-4000-8000-000000000003',caseId='00000000-0000-4000-8000-000000000004',analyzer=dict(id='video-navigation',version='1',implementationSha256='2'*64),parameters=self.policy,parametersSha256='3'*64,inputs=[self.source],resources=self.cpu)
        self.payloads={};self.by_output={}
        self.receipt=dict(id='00000000-0000-4000-8000-000000000005',caseId=self.spec['caseId'],experimentId=self.spec['id'],attemptId='00000000-0000-4000-8000-000000000006',inputs=[self.original],outputs=[],completion='complete')
        self.source_probe=self.probe(False)
        self.display_probe=self.probe(True)
        self.source_index=self.index(False)
        self.display_index=self.index(True)
        self.set('command-01.stdout',encoded(self.source_probe))
        self.set('command-03.stdout',encoded(self.display_probe))
        self.set('navigation-display.mp4',b'\x00\x00\x00\x18ftypisom'+bytes(32))
        for i in range(1,5):
            self.set(f'command-{i:02d}.stderr',b'')
        self.set('command-02.stdout',b'')
        self.set('source-index.json',encoded(self.source_index))
        self.set('display-index.json',encoded(self.display_index))
        retained={key:identity(name,self.get(name))for key,name in [('sourceProbe','command-01.stdout'),('encoderLog','command-02.stderr'),('displayProbe','command-03.stdout')]}
        display=identity('navigation-display.mp4',self.get('navigation-display.mp4'))
        config=dict(schema='forensic-video-navigation-input/v1',input=self.input,policy=self.policy,decoder=self.decoder,methodSourceSha256='4'*64,retained=retained,display=display)
        self.set('navigation-input.json',encoded(config,False))
        self.report=dict(schema='forensic-video-navigation/v1',method='video-navigation/v1',methodSourceSha256='4'*64,input=self.input,policy=self.policy,decoder=self.decoder,
            coverage=dict(sourceFrameCount=3,displayFrameCount=3,sourceIndexComplete=True,displayIndexComplete=True,sourceEndOfStream='OBSERVED_TOOL_COMPLETION',displayEndOfStream='OBSERVED_TOOL_COMPLETION',selectedStreamOnly=True,nativeMeasurements='NONE'),
            clockMapping=dict(status='EXACT_RELATIVE_CLOCK_ONLY',basis='equal-index-count-and-exact-relative-pts;not-pixel-join',sourceOriginPts='1000',sourceTimeBase=rational(1,1000),displayOriginPts='0',displayTimeBase=rational(1,1000),frameCount=3,nativeFrameIdentity='UNVERIFIED_PROVISIONAL_INDEX_ONLY',htmlCurrentTime='DISPLAY_ONLY'),
            display=dict(**display,width=640,height=360,container='mp4',codec='h264',pixelFormat='yuv420p',audio=False,conversion='video-navigation-h264-display/v1'),
            indexes={role:identity(role+'-index.json',self.get(role+'-index.json'))for role in ('source','display')},retained=retained,commandRecipe='video-navigation-command-recipe/v1',inferences={key:'UNKNOWN'for key in ('captureTime','authenticity','tampering','nativeFrameIdentity')},limits=LIMITS,limitations=LIMITATIONS)
        self.set_report(self.report)
        entries='format=format_name:stream=index,codec_type,codec_name,pix_fmt,width,height,time_base,r_frame_rate,avg_frame_rate,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type'
        probe=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','4194304','-protocol_whitelist','file,pipe','-select_streams','0','-show_format','-show_streams','-show_frames','-show_entries',entries,'-of','json=compact=1','{source}']
        encode=['-nostdin','-hide_banner','-y','-v','error','-max_alloc','67108864','-max_pixels','4194304','-threads','1','-filter_threads','1','-filter_complex_threads','1','-copyts','-noautorotate','-protocol_whitelist','file,pipe','-i','{source}','-map','0:0','-an','-sn','-dn','-map_metadata','-1','-map_chapters','-1','-vf','setpts=PTS-STARTPTS,scale=640:360:flags=bilinear,setsar=1','-fps_mode','passthrough','-c:v','libx264','-preset','ultrafast','-crf','28','-bf','0','-threads:v','1','-pix_fmt','yuv420p','-enc_time_base','1/1000','-video_track_timescale','1000','-f','mp4','{outputs}/navigation-display.mp4']
        child=['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{outputs}/source-index.json','{outputs}/display-index.json']
        commands=[]
        for i,(tool,args)in enumerate(zip(('ffprobe','ffmpeg','ffprobe','video_navigation'),(probe,encode,probe,child)),1):
            row=dict(tool=tool,arguments=args,returnCode=0,stdout=f'command-{i:02d}.stdout',stderr=f'command-{i:02d}.stderr',executableSha256=self.decoder.get(tool+'Sha256','5'*64),versionOutput=(f'{tool} version 6.1.1-3ubuntu5 Copyright (c) '+('2000-2023 the FFmpeg developers'if tool=='ffmpeg'else'2007-2023 the FFmpeg developers'))if i<4 else'video-navigation/v1; owned stdlib-only provisional index/display-clock observations')
            if i==4:row['scriptSha256']='4'*64
            commands.append(row)
        self.receipt['execution']=dict(service=dict(isolation='landlock-seccomp-cgroup/v1',network='denied',resources=self.cpu,error=None,commands=commands))

    @staticmethod
    def probe(display):
        origin=0 if display else 1000
        width,height=(640,360)if display else(1920,1080)
        stream=dict(index=0,codec_type='video',codec_name='h264',pix_fmt='yuv420p',width=width,height=height,time_base='1/1000',r_frame_rate='25/1',avg_frame_rate='20/1',start_pts=origin,duration_ts=140,nb_frames='3')
        frames=[dict(media_type='video',stream_index=0,width=width,height=height,pix_fmt='yuv420p',pts=origin+pts,best_effort_timestamp=origin+pts,pkt_dts=origin+pts-20,key_frame=int(i==0),pict_type=('I','B','P')[i])for i,pts in enumerate((0,40,100))]
        # Distinct missing DTS remains unavailable; primary PTS is still exact.
        del frames[2]['pkt_dts']
        return dict(streams=[stream],frames=frames,format=dict(format_name='mov,mp4,m4a,3gp,3g2,mj2'if display else'matroska,webm'))

    @staticmethod
    def index(display):
        origin=0 if display else 1000
        width,height=(640,360)if display else(1920,1080)
        rows=[dict(indexOrdinal=i,rawPts=str(origin+pts),bestEffortTimestamp=str(origin+pts),pktDts=str(origin+pts-20)if i<2 else None,pictureType=('I','B','P')[i],keyFrame=i==0,presentationTime=rational(origin+pts,1000),relativeTime=rational(pts,1000))for i,pts in enumerate((0,40,100))]
        return dict(schema='forensic-video-navigation-index/v1',role='display'if display else'source',ordinalBasis='ffprobe-observed-frame-enumeration-from-source-start;provisional-not-native-frame-identity',streamIndex=0,
            encoding=dict(formatName='mov,mp4,m4a,3gp,3g2,mj2'if display else'matroska,webm',codecName='h264',pixelFormat='yuv420p',width=width,height=height,timeBase=rational(1,1000),rFrameRate='25/1',avgFrameRate='20/1',startPts=str(origin),durationTs='140',nbFrames='3'),frameCount=3,firstRawPts=str(origin),observedPtsSpan=rational(1,10),endOfStream='OBSERVED_TOOL_COMPLETION',frames=rows)

    def set(self,name,raw):
        self.payloads[name]=raw
        old=next((d for d in self.by_output.values()if d['outputName']==name),None)
        ident=old['output']['id']if old else f'00000000-0000-4000-8000-{100+len(self.by_output):012d}'
        digest=hashlib.sha256(raw).hexdigest()
        role='display-proxy'if name=='navigation-display.mp4'else'analysis-report'if name in ('navigation-report.json','source-index.json','display-index.json')else'other'
        artifact=dict(id=ident,sha256=digest,byteLength=len(raw),role=role,storage='derived',objectKey=digest)
        self.by_output[ident]=dict(output=artifact,outputName=name,parents=[self.original],caseId=self.spec['caseId'],evidenceId=self.source['evidenceId'],experimentId=self.spec['id'],attemptId=self.receipt['attemptId'],analyzer=self.spec['analyzer'],parametersSha256=self.spec['parametersSha256'])
        self.receipt['outputs']=[d['output']for d in self.by_output.values()]

    def get(self,name):return self.payloads[name]

    def set_report(self,value):
        self.report=value
        self.set('navigation-report.json',encoded(value,False))
        self.set('command-04.stdout',encoded(value))

    def rebind_probe(self,name,value):
        self.set(name,encoded(value))
        key='sourceProbe'if name=='command-01.stdout'else'displayProbe'
        self.report['retained'][key]=identity(name,self.get(name))
        config=json.loads(self.get('navigation-input.json'));config['retained']=self.report['retained']
        self.set('navigation-input.json',encoded(config,False));self.set_report(self.report)

    def validate(self):
        def read(artifact,maximum):
            name=self.by_output[artifact['id']]['outputName'];raw=self.get(name)
            if len(raw)>maximum:raise ValueError('test fixture read exceeds requested bound')
            return raw
        return VERIFIER.validate_video_navigation(self.spec,self.receipt,self.by_output,read)


class NavigationOfflineIntegrity(unittest.TestCase):
    def test_nonzero_origin_vfr_and_distinct_missing_dts_verify_without_decode(self):
        fixture=Fixture();fixture.validate()
        self.assertEqual(fixture.source_index['frames'][1]['relativeTime'],dict(numerator='1',denominator='25'))
        self.assertEqual(fixture.source_index['frames'][2]['relativeTime'],dict(numerator='1',denominator='10'))
        self.assertIsNone(fixture.source_index['frames'][2]['pktDts'])

    def test_rehashed_index_changes_cannot_replace_retained_parser_observations(self):
        for field,value in [('rawPts','1041'),('bestEffortTimestamp','1041'),('pktDts','1041'),('indexOrdinal',9),('pictureType','P'),('keyFrame',True)]:
            with self.subTest(field=field):
                f=Fixture();changed=copy.deepcopy(f.source_index);changed['frames'][1][field]=value
                f.set('source-index.json',encoded(changed));f.report['indexes']['source']=identity('source-index.json',f.get('source-index.json'));f.set_report(f.report)
                with self.assertRaisesRegex(ValueError,'index differs'):f.validate()

    def test_missing_repeated_and_decreasing_primary_pts_never_use_best_effort_or_dts(self):
        for value in (None,1000,999,-9223372036854775808):
            with self.subTest(pts=value):
                f=Fixture();probe=copy.deepcopy(f.source_probe)
                if value is None:del probe['frames'][1]['pts']
                else:probe['frames'][1]['pts']=value
                f.rebind_probe('command-01.stdout',probe)
                with self.assertRaisesRegex(ValueError,'primary PTS'):f.validate()

    def test_substituted_source_case_attempt_and_parent_are_refused(self):
        for field,value in [('caseId','foreign-case'),('attemptId','foreign-attempt'),('evidenceId','foreign-evidence'),('parents',[])]:
            with self.subTest(field=field):
                f=Fixture();next(iter(f.by_output.values()))[field]=value
                with self.assertRaisesRegex(ValueError,'authority'):f.validate()
        f=Fixture();f.report['input']=dict(f.input,sha256='9'*64);f.set_report(f.report)
        with self.assertRaisesRegex(ValueError,'source/policy'):f.validate()

    def test_byte_and_clock_substitutions_refuse_even_after_rehash(self):
        f=Fixture();f.set('navigation-display.mp4',b'not mp4 at all')
        with self.assertRaisesRegex(ValueError,'MP4'):f.validate()
        f=Fixture();f.set('navigation-display.mp4',f.get('navigation-display.mp4')+b'changed')
        with self.assertRaisesRegex(ValueError,'configuration'):f.validate()
        f=Fixture();f.report['clockMapping']['sourceOriginPts']='0';f.set_report(f.report)
        with self.assertRaisesRegex(ValueError,'clock distinction'):f.validate()
        f=Fixture();changed=copy.deepcopy(f.display_probe);changed['frames'][2]['pts']=101
        f.rebind_probe('command-03.stdout',changed)
        with self.assertRaisesRegex(ValueError,'index differs'):f.validate()

    def test_recipe_security_coverage_and_claims_cannot_be_relaxed(self):
        for mutate in (
            lambda f:f.receipt['execution']['service']['commands'][1]['arguments'].append('-r'),
            lambda f:f.receipt['execution']['service'].__setitem__('network','allowed'),
            lambda f:f.report['coverage'].__setitem__('nativeMeasurements','COMPLETE'),
            lambda f:f.report['coverage'].__setitem__('sourceIndexComplete',1),
            lambda f:f.report['display'].__setitem__('audio',0),
            lambda f:f.report['inferences'].__setitem__('authenticity','AUTHENTIC'),
            lambda f:f.report['limits'].__setitem__('maxDisplayBytes',2**32),
        ):
            f=Fixture();f.report=copy.deepcopy(f.report);mutate(f);f.set_report(f.report)
            with self.assertRaises(ValueError):f.validate()
        f=Fixture();f.set('command-02.stderr',b'partial decoder error')
        with self.assertRaises(ValueError):f.validate()

    def test_unexpected_outputs_duplicate_json_and_oversized_inputs_refuse(self):
        f=Fixture();f.set('arbitrary-native.raw',b'not authorized')
        with self.assertRaisesRegex(ValueError,'closure'):f.validate()
        f=Fixture();f.set('source-index.json',b'{"schema":1,"schema":2}')
        with self.assertRaisesRegex(ValueError,'index differs'):f.validate()
        f=Fixture();f.original['byteLength']=134217729
        with self.assertRaisesRegex(ValueError,'bound|domain'):f.validate()

    def test_parser_boolean_stream_identity_and_excessive_observed_span_refuse(self):
        for mutate in (
            lambda p:p['streams'][0].__setitem__('index',False),
            lambda p:p['frames'][1].__setitem__('stream_index',False),
            lambda p:p['frames'][2].__setitem__('pts',601001),
        ):
            f=Fixture();probe=copy.deepcopy(f.source_probe);mutate(probe);f.rebind_probe('command-01.stdout',probe)
            with self.assertRaisesRegex(ValueError,'stream|span'):f.validate()

    def test_optional_reserved_clock_sentinel_stays_unavailable(self):
        f=Fixture();probe=copy.deepcopy(f.source_probe)
        probe['frames'][2]['pkt_dts']='-9223372036854775808'
        f.rebind_probe('command-01.stdout',probe);f.validate()

    def test_failed_receipt_does_not_invent_complete_index_or_playback(self):
        f=Fixture();f.receipt['completion']='failed';f.receipt['outputs']=[];f.by_output={}
        f.validate()


if __name__=='__main__':unittest.main()
