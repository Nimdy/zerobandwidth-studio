"""Focused prospective v2 projection and exact invocation contracts.

Native enforcement/parser controls are separate; modeled launches below stop
before Popen and cannot stand in for those controls.
"""
import copy
import json
import os
import pathlib
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import analyzers
import metadata_projection as m
import protocol
import runtime
import server

def request(name='metadata',version='2'):
    return {'version':1,'action':'execute','attemptId':'00000000-0000-4000-8000-000000000001',
        'leaseToken':'metadata_context_test_0123456789','specSha256':'a'*64,
        'analyzer':{'id':name,'version':version,'implementationSha256':'b'*64,'environmentSha256':'c'*64},
        'inputs':[{'evidenceId':'00000000-0000-4000-8000-000000000002','sha256':'d'*64,'byteLength':3,'role':'source','ordinal':0}],
        'parameters':{'maxPackets':16} if name=='container' else {},'resources':protocol.resources(name)}

def tool():
    return {'executable':{'path':'/pinned/parser','sha256':'e'*64},'script':{'path':'/pinned/parser-script','sha256':'f'*64},'readFiles':[],'readDirs':['/pinned/read-dir'],'versionOutput':'pinned fixture; never executed'}

class ContextTests(unittest.TestCase):
    def test_classifies_without_losing_embedded_dates_orientation_or_values(self):
        source=request()['inputs'][0]
        raw=[{'SourceFile':'./'+source['sha256'],'ExifIFD:DateTimeOriginal':'2026:01:02 03:04:05',
              'IFD0:Orientation':6,'XMP-tiff:Orientation':6,'File:FileType':'JPEG',
              'ExifTool:ExifToolVersion':13,'Composite:ImageSize':'32 16','XMP-dc:Description':'/embedded/private/path'}]
        before=copy.deepcopy(raw);report=m.metadata_report(raw,source,source['sha256'])
        self.assertEqual(raw,before)
        self.assertEqual(report['normalized'],[{'ExifIFD:DateTimeOriginal':'2026:01:02 03:04:05','IFD0:Orientation':6,'XMP-tiff:Orientation':6,'XMP-dc:Description':'/embedded/private/path'}])
        self.assertEqual(report['parserProperties'],[{'File:FileType':'JPEG','ExifTool:ExifToolVersion':13}])
        self.assertEqual(report['compositeDerived'],[{'Composite:ImageSize':'32 16'}])
        self.assertEqual(report['input'],{k:source[k] for k in ('evidenceId','sha256','byteLength')})
        self.assertEqual(report['metadataComparisons']['comparisons'][0]['state'],'agreement')

    def test_wrong_echo_system_fields_and_missing_groups_refuse(self):
        source=request()['inputs'][0]
        for raw in ([],[{'SourceFile':'/private/root/'+source['sha256']}],
                    [{'SourceFile':'./'+source['sha256'],'System:FileModifyDate':'today'}],
                    [{'SourceFile':'./'+source['sha256'],'Ungrouped':'value'}]):
            with self.subTest(raw=raw),self.assertRaises(protocol.Refusal):m.metadata_report(raw,source,source['sha256'])

    def test_container_format_allowlist_retains_embedded_tags_and_packet_bound(self):
        source=request()['inputs'][0]
        header={'format':{'format_name':'mov,mp4','tags':{'creation_time':'untrusted','comment':'/embedded/path'}},'streams':[{'index':0,'tags':{'encoder':'untrusted'}}]}
        report=m.container_report(header,{'packets':[{'pts':'1'}]},source,7)
        self.assertEqual(report['container'],header);self.assertEqual(report['packetSampleLimit'],7)
        self.assertIn('%+#7',m.packet_arguments('/source',7))
        self.assertNotIn('filename',m.HEADER_ENTRIES)
        with self.assertRaises(protocol.Refusal):m.container_report({'format':{'filename':'/private/source'}},{},source,7)

    def test_current_revision_is_separate_from_trusted_saved_reader(self):
        for name in ('metadata','container'):
            current=request(name);self.assertEqual(protocol.request(current),current)
            old=request(name,'1');before=protocol.canonical(old)
            self.assertEqual(protocol.saved_request(old),old)
            self.assertEqual(protocol.canonical(old),before)
            with self.assertRaisesRegex(protocol.Refusal,'revision'):protocol.request(old)
            with self.assertRaises(protocol.Refusal):protocol.request({**current,'historical_saved':True})
            with self.assertRaisesRegex(protocol.Refusal,'revision'):protocol.saved_request(request(name,'3'))
        for value in (None,[],{},2):
            bad=request();bad['analyzer']['id']=value
            with self.assertRaises(protocol.Refusal):protocol.request(bad)

    def make_runner(self,directory,name='metadata',version='2'):
        root=pathlib.Path(directory);source=root/'original';source.write_bytes(b'abc')
        inv=types.SimpleNamespace(unchanged=lambda:None,tools={'exiftool':tool(),'ffprobe':tool()})
        runner=runtime.Runner(inv,request(name,version),root/'scratch'/'outputs',threading.Event(),lambda _:None)
        runner.input_paths=[str(source)]
        return runner,source

    def test_source_relative_guard_admits_only_bound_v2_parser_calls(self):
        with tempfile.TemporaryDirectory() as directory:
            r,source=self.make_runner(directory)
            args,cwd,alias=r.source_relative_invocation('exiftool',['-config','',str(source)],str(source),())
            self.assertEqual(args,['-config','','./original']);self.assertEqual(cwd,source.parent);self.assertEqual(alias,'./original')
            for name,arguments,path,additional in (
                ('ffprobe',[str(source)],str(source),()),('exiftool',[str(source)]*2,str(source),()),
                ('exiftool',[str(source)],str(source),(str(source),)),('exiftool',['./original'],str(source),()),
                ('exiftool',[str(source.parent/'other')],str(source.parent/'other'),())):
                with self.subTest(name=name,arguments=arguments),self.assertRaises(protocol.Refusal):r.source_relative_invocation(name,arguments,path,additional)
            r.request['analyzer']['version']='1'
            with self.assertRaises(protocol.Refusal):r.source_relative_invocation('exiftool',[str(source)],str(source),())

    def test_actual_launch_resolution_changes_no_file_grants_or_parent_cwd(self):
        class StopBeforeLaunch(Exception):pass
        for relative in (False,True):
            with self.subTest(relative=relative),tempfile.TemporaryDirectory() as directory:
                r,source=self.make_runner(directory);captured={};cwd=os.getcwd()
                def stop(argv,**kwargs):
                    captured.update(kwargs);fd=int(argv[-2]);os.lseek(fd,0,os.SEEK_SET);captured['spec']=json.loads(os.read(fd,262144))
                    raise StopBeforeLaunch()
                with patch.object(runtime.subprocess,'Popen',side_effect=stop),self.assertRaises(StopBeforeLaunch):
                    r.run('exiftool',[*m.EXIFTOOL_ARGUMENTS,str(source)],str(source),source_relative=relative)
                spec=captured['spec'];self.assertEqual(os.getcwd(),cwd)
                self.assertEqual(set(spec['readFiles']),{str(source),'/pinned/parser-script'});self.assertEqual(spec['readDirs'],['/pinned/read-dir'])
                self.assertEqual(spec['argv'][-1],'./original' if relative else str(source))
                self.assertEqual(captured.get('cwd'),str(source.parent) if relative else None)
                self.assertNotIn('PYTHONPATH',captured['env'])
                record=r.command_record('exiftool',tool(),spec['argv'],str(source),(),0,r.directory/'stdout',r.directory/'stderr',4096,0,None,source_alias='./original' if relative else None)
                self.assertEqual(record['arguments'][-1],'{source}')
                self.assertNotIn(str(source.parent),protocol.canonical(record))
                self.assertEqual(record.get('sourceInvocation'),m.SOURCE_INVOCATION if relative else None)
                self.assertEqual(record.get('scriptSha256'),'f'*64 if relative else None)

    def test_source_relative_symlink_and_extra_source_refuse(self):
        with tempfile.TemporaryDirectory() as directory:
            r,source=self.make_runner(directory);link=source.parent/'link';link.symlink_to(source);r.input_paths=[str(link)]
            with self.assertRaises(protocol.Refusal):r.source_relative_invocation('exiftool',[str(link)],str(link),())
            r.input_paths=[str(source)];r.request['inputs'].append(copy.deepcopy(r.request['inputs'][0]))
            with self.assertRaises(protocol.Refusal):r.source_relative_invocation('exiftool',[str(source)],str(source),())

    def test_historical_metadata_analysis_bytes_unchanged(self):
        raw=[{'SourceFile':'/historical/source','File:FileType':'JPEG','System:FileModifyDate':'historical host date','IFD0:Orientation':6}]
        with tempfile.TemporaryDirectory() as directory:
            path=pathlib.Path(directory)/'stdout';path.write_text(json.dumps(raw))
            class R:
                request=request('metadata','1')
                def run(self,*args,**kwargs):
                    self.arguments=args;self.options=kwargs;return path,None,None
                def json_report(self,name,value):self.report=value
            r=R();facts,_=analyzers.analyze(r,'/historical/source')
            self.assertEqual(r.arguments[1],['-config','','-json','-G1','-struct','-n','-a','/historical/source']);self.assertEqual(r.options,{})
            self.assertEqual(r.report['raw'],raw)
            self.assertEqual(r.report['normalized'],[{'System:FileModifyDate':'historical host date','IFD0:Orientation':6}])
            self.assertEqual(facts[0]['value'],r.report['normalized'])
            self.assertNotIn('schema',r.report)

    def test_historical_container_dispatch_keeps_shared_probe_and_report(self):
        header={'format':{'filename':'/historical/source','format_name':'matroska'},'streams':[]}
        packets={'packets':[{'pts':'1'}]}
        with tempfile.TemporaryDirectory() as directory:
            class R:
                request=request('container','1');sequence=0
                def run(self,*args,**kwargs):
                    self.sequence+=1;path=pathlib.Path(directory)/str(self.sequence)
                    path.write_text(json.dumps(header if self.sequence==1 else packets));return path,None,None
                def json_report(self,name,value):self.report=value
            r=R();facts,_=analyzers.analyze(r,'/historical/source')
            self.assertEqual(r.report,{'container':header,'packetSample':packets,'packetSampleLimit':16,'coverage':m.COVERAGE})
            self.assertEqual(facts[0]['value'],header);self.assertEqual(r.sequence,2)


if __name__=='__main__':unittest.main(verbosity=2)
