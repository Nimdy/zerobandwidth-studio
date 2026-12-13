"""Prospective v2 composition; modeled child controls are not native proof."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))
import analyzers
import audio_inspection as a
import audio_encoding_endpoints as e
import protocol
import runtime
from test_audio_encoding_endpoints import material

class ModeledRunner:
    def __init__(self,directory,version='2',mutate=False,remaining=268435456):
        self.directory=Path(directory);self.output_roles={};self.sequence=0;self.calls=[];self.mutate=mutate;self.available=remaining
        self.fixture=material();config,self.prefix,self.header,self.frames,self.packets,self.log=self.fixture['args']
        self.request={'analyzer':{'id':'audio-inspection','version':version},'parameters':config['policy'],'inputs':[config['input']]}
        self.inventory=SimpleNamespace(tools={name:{'executable':{'sha256':a.DECODER[name+'Sha256']},'versionOutput':a.DECODER[name+'VersionFirstLine']} for name in ('ffmpeg','ffprobe')})
        self.inventory.tools['audio_inspection']={'script':{'sha256':e.PARENT_SOURCE_SHA256}}
    def remaining(self):return self.available
    def check_budget(self):pass
    def json_report(self,name,value):
        path=self.directory/name;path.write_bytes(protocol.canonical(value).encode());self.output_roles[name]='analysis-report';return path
    def run(self,tool,args,source,outputs=(),**kwargs):
        self.sequence+=1;self.calls.append((tool,list(map(str,args)),str(source),outputs,kwargs))
        out=self.directory/('command-%02d.stdout'%self.sequence);err=self.directory/('command-%02d.stderr'%self.sequence)
        out.write_bytes((self.header,self.frames,self.packets,b'',b'',b'')[self.sequence-1]);err.write_bytes(self.log if tool=='ffmpeg' else b'')
        if tool=='ffmpeg':(self.directory/a.NAMES['prefixRaw']).write_bytes(self.prefix)
        if tool=='audio_inspection':
            config=json.loads((self.directory/a.NAMES['config']).read_bytes())
            report,selected,wave=a.build_report(config,self.prefix,self.header,self.frames,self.packets,self.log)
            out.write_bytes(a.encoded(report));(self.directory/a.NAMES['selectedRaw']).write_bytes(selected);(self.directory/a.NAMES['preview']).write_bytes(wave)
        if tool=='audio_encoding_endpoints':
            report=e.build_report(Path(args[0]).read_bytes(),Path(args[1]).read_bytes(),Path(args[2]).read_bytes())
            if self.mutate:report['channels'][0]['positiveEncodedEndpointCount']=99
            out.write_bytes(e.encoded(report))
        return out,err,[self.directory/name for name in outputs]

class EndpointIntegration(unittest.TestCase):
    def test_v2_adds_three_outputs_and_one_bound_finding_without_rewriting_v1(self):
        with tempfile.TemporaryDirectory() as before,tempfile.TemporaryDirectory() as after:
            old,new=ModeledRunner(before,'1'),ModeledRunner(after,'2')
            old_facts,old_limits=analyzers.analyze(old,'/unopened-original')
            new_facts,new_limits=analyzers.analyze(new,'/unopened-original')
            old_bytes={p.name:p.read_bytes() for p in old.directory.iterdir()}
            new_bytes={p.name:p.read_bytes() for p in new.directory.iterdir()}
            self.assertEqual(len(old_bytes),15);self.assertEqual(len(new_bytes),18)
            self.assertEqual({name:new_bytes[name] for name in old_bytes},old_bytes)
            self.assertEqual(set(new_bytes)-set(old_bytes),{'command-06.stdout','command-06.stderr',e.NAMES['report']})
            self.assertEqual(new_facts[:-1],old_facts);self.assertEqual(old.sequence,5);self.assertEqual(new.sequence,6)
            supplement=new_facts[-1];report=json.loads(new_bytes[e.NAMES['report']])
            self.assertEqual(supplement['id'],'audio-encoding-endpoints');self.assertEqual(supplement['value'],report)
            self.assertEqual(supplement['method'],e.METHOD);self.assertEqual(supplement['limitations'],e.LIMITATIONS)
            self.assertEqual(new_limits,[*old_limits,*e.LIMITATIONS]);self.assertEqual(new_bytes['command-06.stderr'],b'')
            tool,args,source,outputs,options=new.calls[-1]
            self.assertEqual(tool,'audio_encoding_endpoints');self.assertEqual(outputs,())
            expected=[new.directory/a.NAMES['report'],new.directory/'command-01.stdout',new.directory/a.NAMES['selectedRaw']]
            self.assertEqual(args,list(map(str,expected)));self.assertEqual(source,str(expected[0]));self.assertEqual(options['additional_inputs'],expected[1:])
            self.assertEqual(options['max_file_bytes'],e.LIMITS['maxReportBytes'])
            self.assertEqual(report['channels'][0]['nativeCarrierMaximumCodeCount'],0)
            self.assertEqual(report['channels'][0]['positiveEncodedEndpointCount'],1)

    def test_substituted_owned_child_counts_refuse_before_public_findings(self):
        with tempfile.TemporaryDirectory() as directory:
            runner=ModeledRunner(directory,mutate=True)
            with self.assertRaisesRegex(protocol.Refusal,'Endpoint result differs'):analyzers.analyze(runner,'/unopened-original')
            self.assertFalse((runner.directory/e.NAMES['report']).exists())

    def test_new_child_budget_refuses_before_decode_without_expanding_limits(self):
        with tempfile.TemporaryDirectory() as directory:
            runner=ModeledRunner(directory);params=runner.request['parameters']
            plan=a.prefix_plan(json.loads(runner.header),json.loads(runner.frames),params)
            old_needed=plan['byteLength']+2*params['sampleCount']*plan['channelCount']*(plan['scalarBits']//8)+80+a.LIMITS['maxDecoderLogBytes']+a.LIMITS['maxReportBytes']+a.LIMITS['maxConfigBytes']
            runner.available=old_needed+2*e.LIMITS['maxReportBytes']
            with self.assertRaisesRegex(protocol.Refusal,'unchanged scratch budget'):analyzers.analyze(runner,'/unopened-original')
            self.assertEqual(runner.sequence,3);self.assertEqual(protocol.resources('audio-inspection')['scratchBytes'],268435456)

    def test_current2_and_trusted_saved1_share_frozen_v1_policy_only(self):
        fixture=material();config=fixture['args'][0]
        request={'version':1,'action':'execute','attemptId':'00000000-0000-4000-8000-000000000011','leaseToken':'endpoint_context_test_0123456789','specSha256':'a'*64,
            'analyzer':{'id':'audio-inspection','version':'2','implementationSha256':'b'*64,'environmentSha256':'c'*64},
            'inputs':[{**config['input'],'role':'source','ordinal':0}],'parameters':config['policy'],'resources':protocol.resources('audio-inspection')}
        self.assertEqual(protocol.request(request),request)
        old=copy.deepcopy(request);old['analyzer']['version']='1';before=protocol.canonical(old)
        with self.assertRaises(protocol.Refusal):protocol.request(old)
        self.assertEqual(protocol.saved_request(old),old);self.assertEqual(protocol.canonical(old),before)
        with self.assertRaises(protocol.Refusal):protocol.request({**old,'historical_saved':True})

    def test_owned_child_real_runner_assembles_only_three_retained_inputs(self):
        class StopBeforeLaunch(Exception):pass
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);leaves=[]
            for name in ('report.json','header.json','selected.raw'):
                p=root/name;p.write_bytes(b'fixture');leaves.append(p)
            record=e.source_record();tool={'executable':{'path':'/pinned/python','sha256':e.PYTHON_SHA256},'script':record,'readFiles':[],'readDirs':['/pinned/stdlib'],'versionOutput':e.VERSION_OUTPUT}
            inventory=SimpleNamespace(unchanged=lambda:None,tools={'audio_encoding_endpoints':tool})
            request={'analyzer':{'id':'audio-inspection','version':'2'},'resources':protocol.resources('audio-inspection')}
            runner=runtime.Runner(inventory,request,root/'scratch'/'outputs',threading.Event(),lambda _:self.fail('No actual launch'))
            captured={};cwd=os.getcwd()
            def stop(argv,**kwargs):
                fd=int(argv[-2]);os.lseek(fd,0,os.SEEK_SET);captured.update(kwargs);captured['spec']=json.loads(os.read(fd,262144));raise StopBeforeLaunch()
            with patch.object(runtime.subprocess,'Popen',side_effect=stop),self.assertRaises(StopBeforeLaunch):
                runner.run('audio_encoding_endpoints',e.command_arguments(*leaves),str(leaves[0]),additional_inputs=leaves[1:],max_file_bytes=e.LIMITS['maxReportBytes'])
            spec=captured['spec'];self.assertEqual(spec['argv'][1:5],['-I','-B','-S',record['path']])
            self.assertEqual(set(spec['readFiles']),{*map(str,leaves),record['path']});self.assertEqual(spec['readDirs'],tool['readDirs'])
            # stdout/stderr are already open launcher descriptors. The child
            # requests no writable filesystem leaves of its own.
            self.assertEqual(spec['writeFiles'],[]);self.assertNotIn('cwd',captured);self.assertEqual(os.getcwd(),cwd)
            public=runner.command_record('audio_encoding_endpoints',tool,spec['argv'],str(leaves[0]),leaves[1:],0,runner.directory/'stdout',runner.directory/'stderr',1048576,0,None)
            self.assertEqual(public['arguments'],['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}']);self.assertEqual(public['scriptSha256'],record['sha256'])

if __name__=='__main__':unittest.main(verbosity=2)
