"""Manual v2 custody/projection controls; not evidence of parser execution.

The fixture imports no native analyzer/helper, starts no executable and changes
neither original media nor historical v1 contracts. Coherent rehashes exercise
raw/report/public-finding separation rather than merely breaking artifact SHA.
"""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

p=Path(__file__).resolve().parents[2]/'scripts/verify-forensic-bundle.py'
s=importlib.util.spec_from_file_location('standalone_context_verifier',p);v=importlib.util.module_from_spec(s);s.loader.exec_module(v)
def encoded(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
CPU=dict(ramBytes=2147483648,scratchBytes=268435456,threads=1,timeoutSeconds=120,gpu=False)
INVOCATION=dict(version='source-relative/v1',argument='{source}',workingDirectory='{source-parent}')
PREFIX=['-v','error','-threads','1','-max_alloc','67108864','-max_pixels','16777216','-protocol_whitelist','file,pipe']
FIELDS=['nb_streams','nb_programs','format_name','format_long_name','start_time','duration','size','bit_rate','probe_score']
NORMALIZATION='System filesystem pseudo-tags excluded at extraction; SourceFile is a logical locator; embedded declarations, File/ExifTool parser properties and Composite-derived facts are separate.'
COVERAGE='bounded initial packet sample; not an exhaustive structural validation'
ML=['Missing metadata alone is not suspicious.','Embedded dates/GPS/software fields are untrusted declarations; no trust in acquisition time.','Only six explicit EXIF/XMP property families are compared; missing or incomparable declarations are not contradictions.','Host-context avoidance is not anonymization: embedded declarations can contain private names, paths, locations and dates.','SourceFile is the content-addressed logical filename supplied to the parser, not an original filename, acquisition time or capture fact.','File and ExifTool properties are parser observations; Composite values are derived facts, not independent embedded declarations.']
CL=['Encoder/muxer strings are reported metadata, not proof of origin.','Trailing bytes and complete GOP behavior are not certified by this bounded sample.','Format filename is excluded at extraction; retained embedded tags are untrusted declarations and are not anonymized.','Reported stream counts, durations and frame counts are declarations or parser properties, not independently verified capture measurements.']
COMPARISON_LIMITS=['Disagreements concern embedded declarations, not physical-camera identity, authenticity, synthesis, or whether an edit was legitimate.','Only the listed EXIF/XMP property pairs within each parser record are compared; this is not an exhaustive metadata consistency check.','Missing, ambiguous, invalid or unsupported values are not comparable and are not suspicious by themselves.','No host file timestamps, capture-versus-edit dates, thumbnail dimensions, orientation-versus-display dimensions, or metadata chronology are compared.','Timestamp comparison requires explicit numeric offsets and preserves up to nine fractional digits. Encoded precision is not clock accuracy or trusted acquisition time.']

class Fixture:
    def __init__(self,name='metadata'):
        self.name=name;self.blobs={};self.by_output={}
        self.original=dict(id='00000000-0000-4000-8000-000000000001',role='encoded-original',storage='originals',sha256='a'*64,byteLength=123,objectKey='a'*64)
        self.input=dict(evidenceId='00000000-0000-4000-8000-000000000002',sha256='a'*64,byteLength=123)
        self.analyzer=dict(id=name,version='2',implementationSha256='b'*64,environmentSha256='c'*64)
        self.spec=dict(schema='forensic-experiment/v1',id='00000000-0000-4000-8000-000000000003',caseId='00000000-0000-4000-8000-000000000004',analyzer=self.analyzer,parameters={}if name=='metadata'else dict(maxPackets=2),parametersSha256='d'*64,resources=CPU,inputs=[dict(evidenceId=self.input['evidenceId'],artifact=self.original,role='source',ordinal=0)])
        self.receipt=dict(id='00000000-0000-4000-8000-000000000005',attemptId='00000000-0000-4000-8000-000000000006',caseId=self.spec['caseId'],experimentId=self.spec['id'],analyzer=self.analyzer,inputs=[self.original],outputs=[],completion='complete')
        if name=='metadata':
            self.raw=[{'SourceFile':'./'+'a'*64,'IFD0:Orientation':6,'XMP-tiff:Orientation':6,'XMP-dc:Description':'/embedded/user/supplied/path','ExifIFD:UserComment':'2026:01:02 untrusted source text','File:FileType':'JPEG','ExifTool:ExifToolVersion':13.59,'Composite:ImageSize':'12 8'}]
            self.normalized=[{k:item for k,item in self.raw[0].items()if k.startswith(('IFD0:','XMP-','ExifIFD:'))}]
            comparison=dict(recordIndex=0,property='orientation',left=dict(field='IFD0:Orientation',present=True,value=6),right=dict(field='XMP-tiff:Orientation',present=True,value=6),state='agreement',meaning='Comparison of embedded declarations of the same property; no origin or truth verdict.',normalization='Compare numeric EXIF/XMP declarations of this exact property; no display rotation or resizing.')
            self.report=dict(schema='forensic-metadata/v2',method='metadata/v2',input=self.input,logicalSource=dict(kind='content-addressed-basename-echo',value='a'*64),raw=self.raw,normalized=self.normalized,parserProperties=[{'File:FileType':'JPEG','ExifTool:ExifToolVersion':13.59}],compositeDerived=[{'Composite:ImageSize':'12 8'}],metadataComparisons=dict(comparisons=[comparison],limitations=COMPARISON_LIMITS),normalization=NORMALIZATION)
            self.set('command-01.stdout',encoded(self.raw));self.set('command-01.stderr',b'')
            args=[['{tool-script}','-config','','-json','-G1','-struct','-n','-a','--System:all','{source}']]
        else:
            self.header={'streams':[{'index':0,'codec_name':'pcm_s16le','tags':{'comment':'/embedded/stream/path'}}],'format':{'format_name':'wav','nb_streams':1,'tags':{'comment':'/embedded/format/path','creation_time':'2026-01-02T03:04:05Z','filename':'declared/source/path'}}}
            self.packets={'packets':[{'stream_index':0,'pts':0,'dts':0}]}
            self.report=dict(schema='forensic-container/v2',method='container/v2',input=self.input,container=self.header,packetSample=self.packets,packetSampleLimit=2,coverage=COVERAGE)
            self.set('command-01.stdout',encoded(self.header));self.set('command-01.stderr',b'');self.set('command-02.stdout',encoded(self.packets));self.set('command-02.stderr',b'')
            args=[[*PREFIX,'-show_format','-show_streams','-show_programs','-show_chapters','-show_entries','format='+','.join(FIELDS)+':format_tags:stream:program:chapter','-of','json','{source}'],[*PREFIX,'-read_intervals','%+#2','-show_packets','-show_entries','packet','-of','json','{source}']]
        commands=[]
        for i,arg in enumerate(args,1):
            c=dict(tool='exiftool'if name=='metadata'else'ffprobe',arguments=arg,returnCode=0,stdout=f'command-{i:02d}.stdout',stderr=f'command-{i:02d}.stderr',fileByteCap=4194304,sourceInvocation=INVOCATION,executableSha256='e134a46a291a0a503940c7ac26c58438b180fed8147d3b6cb8a3747627c99c37'if name=='metadata'else'94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',versionOutput='13.59\n'if name=='metadata'else'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers\n')
            if name=='metadata':c['scriptSha256']='a6b8018093845ac93011307bac4ab630d6604b2365fc7f66bb88c88d7dedb5ed'
            commands.append(c)
        self.receipt['execution']=dict(service=dict(isolation='landlock-seccomp-cgroup/v1',network='denied',resources=CPU,error=None,commands=commands));self.refresh()
    def set(self,name,raw):
        self.blobs[name]=raw;prior=next((x for x in self.by_output.values()if x['outputName']==name),None);ident=prior['output']['id']if prior else f'00000000-0000-4000-8000-{100+len(self.by_output):012d}'
        digest=hashlib.sha256(raw).hexdigest();a=dict(id=ident,role='analysis-report',storage='derived',objectKey=digest,sha256=digest,byteLength=len(raw))
        self.by_output[ident]=dict(outputName=name,output=a,parents=[self.original],caseId=self.spec['caseId'],evidenceId=self.input['evidenceId'],experimentId=self.spec['id'],attemptId=self.receipt['attemptId'],analyzer=self.analyzer,parametersSha256=self.spec['parametersSha256']);self.receipt['outputs']=[d['output']for d in self.by_output.values()]
    def refresh(self):
        scope=dict(**self.input,identityBasis='existing acquired original; acquisition information remains in its intake record')
        observations=[('embedded-metadata',self.report['normalized'],'observation',None),('metadata-parser-properties',self.report['parserProperties'],'observation',None),('metadata-composite-derived',self.report['compositeDerived'],'observation',None)]if self.name=='metadata'else[('container-reported',self.report['container'],'observation',None),('packet-count',len(self.report['packetSample'].get('packets',[])),'measurement','count')]
        self.receipt['findings']=[dict(id=key,name=key,value=value,kind=kind,unit=unit,method=self.name+'/v2',scope=scope,supportingEvidence=[],contradictingEvidence=[],limitations=[])for key,value,kind,unit in observations];self.receipt['limitations']=ML if self.name=='metadata'else CL;self.set('report.json',encoded(self.report))
    def validate(self):
        def read(a,maximum):
            raw=self.blobs[self.by_output[a['id']]['outputName']]
            if len(raw)>maximum:raise ValueError('oversized manual fixture')
            return raw
        return v.validate_metadata_context(self.spec,self.receipt,self.by_output,read)

class ContextOffline(unittest.TestCase):
    def test_positive_embedded_paths_dates_parser_composite_and_orientation_remain(self):
        for name in ('metadata','container'):
            f=Fixture(name);before=encoded(f.report);f.validate();self.assertEqual(encoded(f.report),before)
        f=Fixture();self.assertEqual(f.report['normalized'][0]['IFD0:Orientation'],6);self.assertNotIn('File:FileType',f.report['normalized'][0])
    def test_coherently_rehashed_system_field_is_still_rejected(self):
        f=Fixture();f.raw[0]['System:FileModifyDate']='2026:10:28 host clock';f.report['normalized'][0]['System:FileModifyDate']='2026:10:28 host clock';f.set('command-01.stdout',encoded(f.raw));f.refresh()
        with self.assertRaisesRegex(ValueError,'host context'):f.validate()
    def test_absolute_or_wrong_logical_echo_cannot_be_laundered(self):
        for value in ('/private/host/original','./'+'f'*64):
            f=Fixture();f.raw[0]['SourceFile']=value;f.set('command-01.stdout',encoded(f.raw));f.refresh()
            with self.assertRaisesRegex(ValueError,'logical source'):f.validate()
    def test_clean_raw_cannot_authorize_coherently_rehashed_report_projection(self):
        f=Fixture();f.report['normalized'][0]['System:FileAccessDate']='host date';f.refresh()
        with self.assertRaisesRegex(ValueError,'report projection'):f.validate()
    def test_clean_report_cannot_authorize_contaminated_public_findings_or_limitations(self):
        for part in ('finding','limitations'):
            f=Fixture()
            if part=='finding':f.receipt['findings']=copy.deepcopy(f.receipt['findings']);f.receipt['findings'][0]['value'][0]['System:FileModifyDate']='host time'
            else:f.receipt['limitations']=[]
            with self.assertRaisesRegex(ValueError,'public findings'):f.validate()
    def test_metadata_comparison_cannot_be_fabricated(self):
        f=Fixture();f.report['metadataComparisons']['comparisons'][0]['state']='disagreement';f.refresh()
        with self.assertRaisesRegex(ValueError,'report projection'):f.validate()
    def test_coherent_container_filename_insertion_is_rejected_but_embedded_tag_is_not(self):
        f=Fixture('container');f.validate();f.header['format']['filename']='/host/source';f.set('command-01.stdout',encoded(f.header));f.refresh()
        with self.assertRaisesRegex(ValueError,'host context'):f.validate()
    def test_actual_recipe_invocation_pins_and_network_do_not_follow_rehashed_report(self):
        mutations=[lambda c:c['arguments'].__setitem__(-1,'/host/source'),lambda c:c.__setitem__('sourceInvocation',dict(INVOCATION,workingDirectory='/host')),lambda c:c.__setitem__('scriptSha256','f'*64),lambda c:c.__setitem__('fileByteCap',8388608),lambda c:c.__setitem__('returnCode',False)]
        for mutate in mutations:
            f=Fixture();f.receipt['execution']['service']['commands']=copy.deepcopy(f.receipt['execution']['service']['commands']);mutate(f.receipt['execution']['service']['commands'][0])
            with self.assertRaises(ValueError):f.validate()
        f=Fixture();f.receipt['execution']['service']['network']='allowed'
        with self.assertRaisesRegex(ValueError,'CPU execution'):f.validate()
    def test_case_evidence_parent_attempt_and_role_substitution_refuse(self):
        for field,value in [('caseId','foreign'),('evidenceId','foreign'),('parents',[])]:
            f=Fixture();next(iter(f.by_output.values()))[field]=value
            with self.assertRaisesRegex(ValueError,'authority'):f.validate()
        f=Fixture();next(iter(f.by_output.values()))['output']['role']='display-proxy'
        with self.assertRaisesRegex(ValueError,'authority'):f.validate()
        f=Fixture();next(iter(f.by_output.values()))['attemptId']='foreign'
        with self.assertRaisesRegex(ValueError,'closure'):f.validate()
    def test_packet_coverage_exceeding_requested_bound_refuses(self):
        f=Fixture('container');f.packets['packets']*=3;f.set('command-02.stdout',encoded(f.packets));f.refresh()
        with self.assertRaisesRegex(ValueError,'packet coverage'):f.validate()
    def test_parser_stderr_is_retained_failure_not_successful_projection(self):
        f=Fixture();f.set('command-01.stderr',b'parser warning')
        with self.assertRaisesRegex(ValueError,'diagnostic'):f.validate()
    def test_historical_v1_skips_new_contract_without_rewriting_old_bytes(self):
        f=Fixture();f.analyzer['version']='1';f.raw[0]['System:FileModifyDate']='historical';f.raw[0]['SourceFile']='/historical/source';f.set('command-01.stdout',encoded(f.raw));f.refresh();before={k:bytes(raw)for k,raw in f.blobs.items()};f.validate();self.assertEqual(f.blobs,before)
    def test_existing_one_gib_input_bound_preserved_without_large_allocation(self):
        f=Fixture();f.original['byteLength']=1073741824;f.input['byteLength']=1073741824;f.refresh();f.validate();f.original['byteLength']+=1;f.input['byteLength']+=1;f.refresh()
        with self.assertRaisesRegex(ValueError,'fixed domain'):f.validate()
    def test_failed_receipt_preserves_retained_artifacts_without_public_observations(self):
        f=Fixture();f.receipt['completion']='failed'
        with self.assertRaisesRegex(ValueError,'failed receipt'):f.validate()
        # A late failure may retain a report written before settlement. It is
        # archived as failed-attempt evidence, never promoted to observations.
        f.receipt['findings']=[];before=dict(f.blobs);f.validate();self.assertEqual(f.blobs,before)
        f.receipt['outputs']=[];f.by_output={};f.validate()

if __name__=='__main__':unittest.main(verbosity=2)
