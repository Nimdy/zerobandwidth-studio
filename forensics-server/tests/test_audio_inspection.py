"""F10.1 controlled numerical inputs; these logs are not native execution proof."""
import copy
import hashlib
import importlib.util
import json
import math
import pathlib
import struct
import sys
import tempfile
import unittest
import zlib
from fractions import Fraction
from types import SimpleNamespace

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import audio_inspection as a
import analyzers
from protocol import Refusal

_verifier_spec=importlib.util.spec_from_file_location('audio_bundle_verifier',pathlib.Path(__file__).resolve().parents[2]/'scripts/verify-forensic-bundle.py')
verifier=importlib.util.module_from_spec(_verifier_spec);_verifier_spec.loader.exec_module(verifier)


def raw_json(value):
    return json.dumps(value, separators=(',', ':')).encode()


def fixture(samples=None, fmt='s16', counts=(4, 4), start=0, count=None, pts=None, rate=48000):
    if samples is None:samples=[[-32768,0],[0,1],[16384,0],[32767,-1],[0,2],[0,0],[4,3],[8,4]]
    channels=len(samples[0]); scalar='h' if fmt.startswith('s16') else 'i' if fmt.startswith('s32') else 'f'
    prefix=b''.join(struct.pack('<'+scalar*channels,*row) for row in samples)
    bits=16 if scalar=='h' else 32; size=bits//8; packed={'h':'s16','i':'s32','f':'flt'}[scalar]
    layout='mono' if channels==1 else 'stereo' if channels==2 else '%d channels'%channels
    pts=list(pts) if pts is not None else [sum(counts[:i]) for i in range(len(counts))]
    policy={'version':a.METHOD,'streamIndex':0,'startSample':start,'sampleCount':len(samples)-start if count is None else count,'videoStreamIndex':None}
    config={'schema':a.INPUT_SCHEMA,'input':{'evidenceId':'00000000-0000-4000-8000-000000000001','sha256':'a'*64,'byteLength':64},
            'policy':policy,'decoder':dict(a.DECODER),'methodSourceSha256':'b'*64}
    audio={'index':0,'codec_type':'audio','codec_name':'pcm_s16le','sample_fmt':fmt,'sample_rate':str(rate),'channels':channels,
           'channel_layout':layout,'time_base':'1/%d'%rate,'bits_per_sample':bits}
    header={'streams':[audio],'format':{'format_name':'wav'}}
    frames=[]; lines=['[graph_0_in_0_0 @ 0x1] tb:1/%d samplefmt:%s samplerate:%d chlayout:%s'%(rate,fmt,rate,layout)]; offset=0
    for i,n in enumerate(counts):
        frames.append({'media_type':'audio','stream_index':0,'nb_samples':n,'sample_fmt':fmt,'channels':channels,'channel_layout':layout,
                       'pts':pts[i],'best_effort_timestamp':pts[i],'pkt_dts':pts[i]})
        data=prefix[offset*channels*size:(offset+n)*channels*size]
        for name,form in [('native',fmt),('packed',packed)]:
            if form.endswith('p'):
                planes=[b''.join(data[j:j+size] for j in range(c*size,len(data),channels*size)) for c in range(channels)]
            else:planes=[data]
            combined=0
            for plane in planes:combined=zlib.adler32(plane,combined)
            sums=' '.join('%08X'%(zlib.adler32(plane,0)&0xffffffff) for plane in planes)
            lines.append('[ashowinfo@%s @ 0x2] n:%d pts:%s pts_time:0 pos:-1 fmt:%s channels:%d chlayout:%s rate:%d nb_samples:%d checksum:%08X plane_checksums: [ %s ]'
                         %(name,i,'NOPTS' if pts[i] is None else pts[i],form,channels,layout,rate,n,combined&0xffffffff,sums))
        offset+=n
    assert offset==len(samples)
    packets={'packets':[{'stream_index':0,'pts':pts[0],'dts':pts[0],'duration':counts[0]}]}
    return config,prefix,raw_json(header),raw_json({'frames':frames}),raw_json(packets),'\n'.join(lines).encode()


def offline_fixture(fmt='s16'):
    args=fixture(fmt=fmt);config,prefix,header,frames,packets,log=args
    report,selected,wav=a.build_report(*args)
    blobs={a.NAMES['prefixRaw']:prefix,a.NAMES['selectedRaw']:selected,a.NAMES['preview']:wav,a.NAMES['config']:raw_json(config),
           'report.json':raw_json(report),'command-01.stdout':header,'command-02.stdout':frames,'command-03.stdout':packets,
           'command-04.stderr':log,'command-05.stdout':raw_json(report)}
    for i in range(1,6):
        for ext in ('stdout','stderr'):blobs.setdefault('command-%02d.%s'%(i,ext),b'')
    uid=lambda n:'00000000-0000-4000-8000-%012d'%n
    original={'id':uid(1),'sha256':config['input']['sha256'],'byteLength':64,'role':'encoded-original','storage':'originals','objectKey':config['input']['sha256']}
    revision={'id':'audio-inspection','version':'1','implementationSha256':'c'*64,'environmentSha256':'d'*64}
    resources={'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False}
    spec={'id':uid(2),'caseId':uid(3),'parameters':config['policy'],'parametersSha256':'e'*64,'analyzer':revision,'resources':resources,
          'inputs':[{'evidenceId':config['input']['evidenceId'],'artifact':original,'role':'source','ordinal':0}]}
    by_output={};by_id={};names={}
    for i,(name,raw) in enumerate(sorted(blobs.items())):
        role='native-decoded' if name in (a.NAMES['prefixRaw'],a.NAMES['selectedRaw']) else 'display-proxy' if name==a.NAMES['preview'] else 'analysis-report'
        digest=hashlib.sha256(raw).hexdigest();artifact={'id':uid(10+i),'sha256':digest,'byteLength':len(raw),'role':role,'storage':'derived','objectKey':digest}
        names[name]=artifact;by_id[artifact['id']]=raw
        d={'output':artifact,'outputName':name,'evidenceId':config['input']['evidenceId'],'caseId':spec['caseId'],'experimentId':spec['id'],
           'attemptId':uid(4),'analyzer':revision,'parametersSha256':spec['parametersSha256'],'parents':[original]}
        by_output[artifact['id']]=d
    by_output[names[a.NAMES['preview']]['id']]['parents']=[names[a.NAMES['selectedRaw']]]
    plan=a.prefix_plan(json.loads(header),json.loads(frames),config['policy'])
    vectors=[a.probe_arguments(stage,'{source}',config['policy']) for stage in ('header','frames','packets')]
    vectors+=[a.decode_arguments('{source}','{outputs}/'+a.NAMES['prefixRaw'],config['policy'],plan),
              ['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}','{source:2}','{source:3}','{source:4}','{outputs}']]
    commands=[]
    for i,tool in enumerate(['ffprobe','ffprobe','ffprobe','ffmpeg','audio_inspection']):
        command={'tool':tool,'returnCode':0,'stdout':'command-%02d.stdout'%(i+1),'stderr':'command-%02d.stderr'%(i+1),'arguments':vectors[i],
                 'executableSha256':'f'*64 if i==4 else a.DECODER[tool+'Sha256'],
                 'versionOutput':a.VERSION_OUTPUT if i==4 else a.DECODER[tool+'VersionFirstLine']}
        if i==4:command['scriptSha256']=config['methodSourceSha256']
        commands.append(command)
    receipt={'completion':'complete','inputs':[original],'outputs':list(names.values()),'execution':{'service':{
        'isolation':'landlock-seccomp-cgroup/v1','network':'denied','resources':resources,'error':None,'commands':commands}}}
    def read(artifact,maximum):
        raw=by_id[artifact['id']]
        if len(raw)>maximum:raise ValueError('oversized fixture artifact')
        return raw
    return spec,receipt,by_output,read,report,by_id,names


class AudioInspectionTests(unittest.TestCase):
    def report(self,*args,**kwargs):return a.build_report(*fixture(*args,**kwargs))[0]

    def test_integer_exact_quantities_and_isolated_channels(self):
        r=self.report(); c=r['channels'][0]
        self.assertEqual(c['sumQ'],'16395')
        self.assertEqual(c['sumSquaresQ'],str(32768**2+16384**2+32767**2+4**2+8**2))
        self.assertEqual(c['zeroCount'],3)
        self.assertEqual(c['meanExact'],a.rational(16395,8*32768))
        self.assertEqual(c['digitalLimits']['integerMinimumCodeCount'],1)
        self.assertEqual(c['digitalLimits']['integerMaximumCodeCount'],1)
        self.assertEqual(r['channels'][1]['sumQ'],'9')
        self.assertEqual(r['inferences'],a.INFERENCES)

    def test_nonzero_selected_window_crosses_complete_frames(self):
        args=fixture(start=3,count=3); r,selected,_=a.build_report(*args)
        self.assertEqual(selected,args[1][3*4:6*4])
        self.assertEqual([p['sourceFrameOrdinal'] for p in r['selectionMap']],[0,1])
        self.assertEqual([p['sampleCount'] for p in r['selectionMap']],[1,2])
        self.assertEqual(r['coverage']['decodedPrefixEndSampleExclusive'],8)
        self.assertEqual(r['timing']['selected']['probeStart'],a.rational(3,48000))

    def test_whole_prefix_extra_frame_refuses(self):
        args=list(fixture(count=2))
        with self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_zero_runs_locations_and_boundary_flags(self):
        r=self.report([[0],[0],[1],[0],[0],[0],[2],[0]],counts=(4,4))
        self.assertEqual(r['channels'][0]['zeroRuns'],{'count':3,'longestSampleCount':3,'firstLocations':[
            {'startSampleOrdinal':0,'sampleCount':2,'openAtWindowStart':True,'openAtWindowEnd':False},
            {'startSampleOrdinal':3,'sampleCount':3,'openAtWindowStart':False,'openAtWindowEnd':False},
            {'startSampleOrdinal':7,'sampleCount':1,'openAtWindowStart':False,'openAtWindowEnd':True}], 'locationsTruncated':False})

    def test_constant_signal_all_maximum_step_ties_and_cap(self):
        r=self.report([[0]]*80,counts=(40,40)); c=r['channels'][0]
        self.assertEqual(c['rmsApprox'],0)
        self.assertEqual(c['maximumStep']['maximumQ'],'0')
        self.assertEqual(c['maximumStep']['occurrenceCount'],79)
        self.assertEqual(len(c['maximumStep']['firstLocations']),32)
        self.assertTrue(c['maximumStep']['locationsTruncated'])

    def test_s32_exact_square_beyond_safe_json_number(self):
        r=self.report([[-2147483648],[2147483647]],fmt='s32',counts=(2,))
        c=r['channels'][0]
        self.assertEqual(c['sumSquaresQ'],str(2147483648**2+2147483647**2))
        self.assertEqual(c['maximumStep']['maximumQ'],'4294967295')

    def test_planar_reconstruction_is_independent_per_channel(self):
        packed=self.report(); planar=self.report(fmt='s16p')
        self.assertEqual(packed['channels'],planar['channels'])
        self.assertEqual(len(planar['frames'][0]['nativePlaneChecksums']),2)
        self.assertEqual(planar['commandRecipe']['packing'],'planar-to-packed-same-width-rate-channel-order')

    def test_float_bit_exact_signed_zero_subnormal_and_above_unity(self):
        smallest=struct.unpack('<f',struct.pack('<I',1))[0]
        r=self.report([[0.0],[-0.0],[smallest],[0.5],[-1.0],[1.0],[2.0],[-2.0]],fmt='fltp')
        c=r['channels'][0]; d=2**149
        self.assertEqual(c['scaleDenominator'],str(d))
        self.assertEqual(c['negativeZeroCount'],1)
        self.assertEqual(c['sumQ'],str(1+d//2))
        self.assertEqual(c['digitalLimits']['floatBeyondPlusOneCount'],1)
        self.assertEqual(c['digitalLimits']['floatMinusOneCount'],1)
        self.assertIsNone(c['digitalLimits']['integerMinimumCodeCount'])

    def test_tiny_float_rms_not_collapsed_to_zero(self):
        tiny=struct.unpack('<f',struct.pack('<I',1))[0]
        r=self.report([[tiny],[0.0]],fmt='flt',counts=(2,)); c=r['channels'][0]
        self.assertGreater(c['rmsApprox'],0)
        self.assertAlmostEqual(c['rmsApprox']/tiny,math.sqrt(0.5),places=14)
        self.assertEqual(c['meanSquareExact'],a.rational(1,2*(2**149)**2))

    def test_selected_nonfinite_refuses(self):
        for v in (float('nan'),float('inf'),float('-inf')):
            with self.subTest(value=v),self.assertRaises(a.AudioInspectionError):self.report([[v],[0.0]],fmt='flt',counts=(2,))

    def test_missing_pts_never_uses_best_effort_or_dts(self):
        args=list(fixture(pts=(None,4))); f=json.loads(args[3]);f['frames'][0]['best_effort_timestamp']=0;f['frames'][0]['pkt_dts']=0;args[3]=raw_json(f)
        r,_,_=a.build_report(*args)
        self.assertIsNone(r['frames'][0]['probeClock']['presentationTime'])
        self.assertIsNone(r['timing']['sourceProbeOrigin'])
        self.assertEqual(r['timing']['frameIntervals'][0]['probe']['classification'],'UNKNOWN')

    def test_gap_repeat_overlap_and_boundary_step_timing(self):
        for pts,classification in [((0,8),'GAP'),((0,0),'OVERLAP'),((8,0),'OVERLAP')]:
            r=self.report([[0]]*4+[[32767]]*4,counts=(4,4),pts=pts)
            self.assertEqual(r['timing']['frameIntervals'][0]['sourceFilter']['classification'],classification)
            self.assertEqual(r['channels'][0]['maximumStep']['firstLocations'][0]['timestampRelation'],classification)

    def test_no_buffer_clock_is_explicit_unknown(self):
        args=list(fixture());args[5]=b'\n'.join(args[5].splitlines()[1:]);r,_,_=a.build_report(*args)
        self.assertIsNone(r['frames'][0]['sourceFilterClock']['timeBase'])
        self.assertIsNone(r['frames'][0]['packedFilterClock']['timeBase'])
        self.assertEqual(r['timing']['frameIntervals'][0]['sourceFilter']['classification'],'UNKNOWN')

    def test_reconfigured_buffer_clock_refuses(self):
        args=list(fixture());args[5]=args[5]+b'\n'+args[5].splitlines()[0]
        with self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_actual_ffmpeg61_ashowinfo_without_pos_keeps_all_identity_checks(self):
        args=list(fixture());expected,_,_=a.build_report(*args)
        # Actual pinned6.1.1 omits pos in ashowinfo. This formatting field is
        # not sample identity; ordinals/counts/domain/CRC checks stay exact.
        args[5]=args[5].replace(b' pos:-1',b'')
        actual,_,_=a.build_report(*args)
        for key in ('frames','channels','timing','selectionMap'):self.assertEqual(actual[key],expected[key])
        args[5]=args[5].replace(b'nb_samples:4',b'nb_samples:3',1)
        with self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_first_packet_not_minimum_pts_or_later_available(self):
        args=list(fixture());config=copy.deepcopy(args[0]);config['policy']['videoStreamIndex']=1;args[0]=config
        h=json.loads(args[2]);h['streams'].append({'index':1,'codec_type':'video','time_base':'1/1000'});args[2]=raw_json(h)
        p={'packets':[{'stream_index':1,'pts':100,'dts':0},{'stream_index':0,'pts':4800,'dts':4800},{'stream_index':1,'pts':0,'dts':1}]};args[4]=raw_json(p)
        r,_,_=a.build_report(*args);self.assertEqual(r['packetAlignment']['deltaSeconds'],a.rational(0))
        p['packets'][0].pop('pts');args[4]=raw_json(p);r,_,_=a.build_report(*args)
        self.assertEqual(r['packetAlignment']['status'],'UNAVAILABLE')
        self.assertIsNone(r['packetAlignment']['firstVideoPacket']['presentationTime'])

    def test_raw_substitution_and_checksum_change_refuse(self):
        for index in (1,5):
            args=list(fixture())
            args[index]=bytes([args[index][0]^1])+args[index][1:] if index==1 else args[5].replace(b'checksum:',b'checksum:00000000 ',1)
            with self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_unsupported_and_changing_domain_refuse(self):
        for field,value in [('sample_fmt','dbl'),('sample_fmt','s32'),('channels',1),('channel_layout','mono'),('sample_rate','44100')]:
            args=list(fixture());frames=json.loads(args[3]);frames['frames'][1][field]=value;args[3]=raw_json(frames)
            with self.subTest(field=field),self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_malformed_and_unavailable_prefix_refuse(self):
        for mutate in (lambda v:v[:-1],lambda v:v+b'\0',lambda v:b''):
            args=list(fixture());args[1]=mutate(args[1])
            with self.assertRaises(a.AudioInspectionError):a.build_report(*args)
        args=list(fixture());args[0]['policy']['startSample']=7;args[0]['policy']['sampleCount']=2
        with self.assertRaises(a.AudioInspectionError):a.build_report(*args)

    def test_policy_unknown_boolean_overflow_refuse(self):
        p=fixture()[0]['policy']
        for change in ({'startSample':True},{'sampleCount':262145},{'startSample':2879999},{'videoStreamIndex':0},{'unexpected':1}):
            with self.subTest(change=change),self.assertRaises(a.AudioInspectionError):a.validate_policy({**p,**change})

    def test_canonical_wav_header_and_byte_exact_selected_data(self):
        for fmt in ('s16','s32','flt'):
            r,selected,wav=a.build_report(*fixture([[0],[1]],fmt=fmt,counts=(2,)))
            self.assertEqual(wav[80:],selected);self.assertEqual(wav[:4],b'RIFF');self.assertEqual(wav[12:16],b'fmt ')
            self.assertEqual(struct.unpack_from('<H',wav,20)[0],65534);self.assertEqual(struct.unpack_from('<I',wav,64)[0],4)
            self.assertEqual(struct.unpack_from('<I',wav,68)[0],2)
            self.assertEqual(r['preview']['dataSha256'],hashlib.sha256(selected).hexdigest())
            self.assertEqual(r['preview']['sha256'],hashlib.sha256(wav).hexdigest())

    def test_source_owned_commands_no_seek_or_conversion_fallback(self):
        args=fixture(fmt='fltp');h=json.loads(args[2]);f=json.loads(args[3]);plan=a.prefix_plan(h,f,args[0]['policy'])
        command=a.decode_arguments('/bound/original','/bound/'+a.NAMES['prefixRaw'],args[0]['policy'],plan)
        self.assertIn('-noauto_conversion_filters',command);self.assertIn('-copyts',command)
        self.assertIn('ashowinfo@native,aresample=osf=flt:async=0:dither_method=0,ashowinfo@packed',command)
        self.assertNotIn('-ss',command);self.assertNotIn('-ar',command);self.assertNotIn('-ac',command)
        self.assertNotIn('asetpts',' '.join(command))
        self.assertEqual(sorted([a.NAMES[k] for k in ('prefixRaw','selectedRaw','preview')]),[a.NAMES[k] for k in ('prefixRaw','selectedRaw','preview')])

    def test_json_duplicate_nonfinite_and_negative_zero_refuse(self):
        for raw in (b'{"a":1,"a":2}',b'{"a":NaN}',b'{"a":-0.0}',b'{"a":-0}'):
            with self.assertRaises(a.AudioInspectionError):a.json_value(raw)

    def test_wrong_admitted_decoder_pin_refuses_before_any_source_command(self):
        for field in ('sha','version'):
            tools={name:{'executable':{'sha256':a.DECODER[name+'Sha256']},'versionOutput':a.DECODER[name+'VersionFirstLine']} for name in ('ffmpeg','ffprobe')}
            if field=='sha':tools['ffmpeg']['executable']['sha256']='0'*64
            else:tools['ffprobe']['versionOutput']='ffprobe version different'
            runner=SimpleNamespace(request={'analyzer':{'id':'audio-inspection'},'parameters':fixture()[0]['policy']},inventory=SimpleNamespace(tools=tools),
                                   run=lambda *_args,**_kwargs:self.fail('mismatched decoder must refuse before source commands'))
            with self.subTest(field=field),self.assertRaisesRegex(Refusal,'exact qualified FFmpeg/FFprobe'):analyzers.analyze(runner,'/unopened-original')

    def test_audio_findings_preserve_channel_scope_and_exact_observations(self):
        fixture_args=fixture();config,prefix,header,frames,packets,log=fixture_args
        class Runner:
            def __init__(self,directory):
                self.directory=pathlib.Path(directory);self.output_roles={};self.sequence=0
                self.request={'analyzer':{'id':'audio-inspection'},'parameters':config['policy'],'inputs':[config['input']]}
                self.inventory=SimpleNamespace(tools={name:{'executable':{'sha256':a.DECODER[name+'Sha256']},'versionOutput':a.DECODER[name+'VersionFirstLine']} for name in ('ffmpeg','ffprobe')})
                self.inventory.tools['audio_inspection']={'script':{'sha256':config['methodSourceSha256']}}
            def remaining(self):return 268435456
            def check_budget(self):pass
            def json_report(self,name,value):
                path=self.directory/name;path.write_bytes(raw_json(value));return path
            def run(self,tool,args,source,outputs=(),**kwargs):
                self.sequence+=1;out=self.directory/('command-%02d.stdout'%self.sequence);err=self.directory/('command-%02d.stderr'%self.sequence)
                out.write_bytes((header,frames,packets,b'',b'')[self.sequence-1]);err.write_bytes(log if tool=='ffmpeg' else b'')
                if tool=='ffmpeg':(self.directory/a.NAMES['prefixRaw']).write_bytes(prefix)
                if tool=='audio_inspection':
                    actual_config=json.loads((self.directory/a.NAMES['config']).read_bytes())
                    report,selected,wav=a.build_report(actual_config,prefix,header,frames,packets,log)
                    out.write_bytes(raw_json(report));(self.directory/a.NAMES['selectedRaw']).write_bytes(selected);(self.directory/a.NAMES['preview']).write_bytes(wav)
                return out,err,[self.directory/name for name in outputs]
        with tempfile.TemporaryDirectory() as directory:
            runner=Runner(directory);facts,_=analyzers.analyze(runner,'/unopened-original')
        self.assertEqual(runner.sequence,5)
        for index in range(2):
            scoped=[f for f in facts if f['scope'].get('channelIndex')==index]
            self.assertEqual(len(scoped),7)
            for fact in scoped:
                self.assertEqual(fact['method'],a.METHOD);self.assertEqual(fact['scope']['sourceSha256'],config['input']['sha256'])
                self.assertEqual(fact['scope']['startSample'],0);self.assertEqual(fact['scope']['sampleCount'],8)
                if isinstance(fact['value'],dict):self.assertEqual(fact['kind'],'observation')
            rms=next(f for f in scoped if f['id'].endswith('rms-approx'))
            self.assertEqual(rms['value']['interpretation'],'approximate-sqrt-of-exact-mean-square;not-acoustic-level')
        self.assertEqual(next(f for f in facts if f['id']=='audio-channel-0-digital-zero-count')['value'],3)

    def test_offline_independent_integer_float_and_planar_recomputation(self):
        for fmt in ('s16','s32','flt','fltp'):
            data=offline_fixture(fmt)
            verifier.validate_audio_inspection(*data[:4])

    def test_offline_rational_mutation_and_timing_substitution_refuse(self):
        for change in ('metric','clock','sample-map'):
            data=offline_fixture();report=copy.deepcopy(data[4]);raws,names=data[5:]
            if change=='metric':report['channels'][0]['sumSquaresQ']='0'
            elif change=='clock':report['frames'][0]['probeClock']['rawPts']='1'
            else:report['selectionMap'][0]['offsetInSourceFrame']=1
            # Mutate both report and native stdout, so rejection must reach the
            # independent scientific check rather than only stdout equality.
            raws[names['report.json']['id']]=raw_json(report);raws[names['command-05.stdout']['id']]=raw_json(report)
            with self.subTest(change=change),self.assertRaises(ValueError):verifier.validate_audio_inspection(*data[:4])

    def test_offline_selected_pcm_and_wav_substitution_refuse(self):
        for name in (a.NAMES['selectedRaw'],a.NAMES['preview']):
            data=offline_fixture();raws,names=data[5:];original=raws[names[name]['id']];raws[names[name]['id']]=original[:-1]+bytes([original[-1]^1])
            with self.subTest(name=name),self.assertRaises(ValueError):verifier.validate_audio_inspection(*data[:4])

    def test_offline_owned_command_pin_refusal_and_failed_retention(self):
        data=offline_fixture();data[1]['execution']['service']['commands'][3]['arguments'].insert(0,'-ss')
        with self.assertRaises(ValueError):verifier.validate_audio_inspection(*data[:4])
        # Ordinary failed exports retain generic archive/lineage integrity;
        # successful native arithmetic is never fabricated from their logs.
        for status in ('failed','partial','cancelled'):
            verifier.validate_audio_inspection({}, {'completion':status}, {},lambda *_:self.fail('failed attempt must not invent successful report inputs'))

    def test_offline_wav_parent_must_be_same_attempt_selected_native(self):
        data=offline_fixture();spec,_,by_output,_,_,_,names=data;d=by_output[names[a.NAMES['preview']]['id']]
        self.assertTrue(verifier.audio_display_parent(d,spec,by_output))
        d['parents']=[names[a.NAMES['prefixRaw']]]
        self.assertFalse(verifier.audio_display_parent(d,spec,by_output))


if __name__=='__main__':unittest.main()
