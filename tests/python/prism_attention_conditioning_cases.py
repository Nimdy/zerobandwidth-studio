"""Actual V3 loading/dispatch and bounded executor; tiny model fixtures remain explicit."""
import asyncio
import contextlib
import copy
import json
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import torch
from comfy_api.latest import io

class ConditioningProof(unittest.TestCase):
    def setUp(self):
        self.base=SIDECAR_CASE.SidecarProof('test_actual_full_parent_sample_writer_manifest_and_unchanged_result');self.base.setUp()
        self.core=SIDECAR;self.seam=SIDECAR.conditioning

    def encoded(self):return self.base.encode()

    def condition(self, positive, ticket, negative=None, fps=25.0, prompt='sidecar-prompt'):
        negative=positive if negative is None else negative
        with CONTEXT(prompt,'conditioning-1006'):
            return self.seam.CockpitAttentionConditioningV1.execute(positive,negative,fps,ticket)

    def test_actual_v3_schema_loader_and_dispatch_exact_nodeoutput(self):
        cls=NODES.NODE_CLASS_MAPPINGS['CockpitAttentionConditioningV1'];self.assertIs(cls,self.seam.CockpitAttentionConditioningV1)
        cls.VALIDATE_CLASS();schema=cls.GET_SCHEMA();self.assertEqual(schema.node_id,'CockpitAttentionConditioningV1')
        self.assertEqual([item.id for item in schema.inputs],['positive','negative','frame_rate','ticket']);self.assertEqual(list(cls.RETURN_TYPES),['CONDITIONING','CONDITIONING'])
        positive,ticket=self.encoded();returns=[];calls=[];prior=sys.getprofile()
        def profile(frame,event,value):
            if frame.f_code is CONDITIONER.execute.__func__.__code__:
                if event=='call':calls.append(1)
                if event=='return':returns.append(value)
        try:
            sys.setprofile(profile)
            dispatched=asyncio.run(EXECUTION._async_map_node_over_list('sidecar-prompt','conditioning-1006',cls,{'positive':[positive],'negative':[positive],'frame_rate':[25.0],'ticket':[ticket]},cls.FUNCTION))
        finally:sys.setprofile(prior)
        self.assertEqual(calls,[1]);self.assertEqual(len(dispatched),1);self.assertIs(dispatched[0],returns[0]);self.assertIs(type(dispatched[0]),io.NodeOutput)
        self.assertIs(ticket.conditioning,positive);self.assertIsNot(dispatched[0][0],dispatched[0][1]);self.assertEqual(ticket.conditioning_transform.origin,('sidecar-prompt','conditioning-1006'))

    def test_both_guiders_accept_actual_conditioner_output_preserving_original_and_rng(self):
        positive,ticket=self.encoded();root=positive;witness=ticket.encoded;before=self.seam.snapshot(positive);rng=torch.random.get_rng_state().clone();result=self.condition(positive,ticket)
        before.verify(positive);self.assertIs(ticket.conditioning,root);self.assertIs(ticket.encoded,witness)
        for stage in ['stage1','stage2']:
            guider=self.base.make_guider(result[0],ticket,label=stage)
            with tempfile.TemporaryDirectory(prefix='attention-stream-conditioning-') as folder:
                out,calls=self.base.sample(guider,folder);self.assertIs(out,calls[1]);self.assertEqual(len(calls),2)
                self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
                with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder):index=PARENT.collect_manifest('sidecar-prompt')
                header=index['streams'][0]['conditioningBinding'];self.assertEqual(header['nodeId'],'conditioning-1006');self.assertEqual(header['frameRate'],{'type':'float','value':25.0})
        self.assertTrue(torch.equal(rng,torch.random.get_rng_state()));self.assertFalse(torch.cuda.is_initialized())

    def test_copies_equal_bytes_cached_wrong_ticket_prompt_and_duplicate_refuse(self):
        for fault in ['outer-copy','entry-copy','equal-tensor','copied-metadata','wrong-input','wrong-ticket','wrong-prompt','duplicate','cached-output']:
            with self.subTest(fault=fault):
                positive,ticket=self.encoded();other,other_ticket=self.encoded()
                if fault=='wrong-input':result=self.condition(list(positive),ticket)
                elif fault=='wrong-ticket':result=self.condition(positive,other_ticket);ticket=other_ticket
                elif fault=='wrong-prompt':result=self.condition(positive,ticket,prompt='other-prompt')
                else:result=self.condition(positive,ticket)
                candidate=result[0]
                if fault=='outer-copy':candidate=list(candidate)
                if fault=='entry-copy':candidate=[list(candidate[0])]
                if fault=='equal-tensor':candidate=[[candidate[0][0].clone(),candidate[0][1]]]
                if fault=='copied-metadata':candidate[0][1]=dict(candidate[0][1])
                if fault=='duplicate':
                    result=self.condition(positive,ticket);candidate=result[0]
                if fault=='cached-output':ticket.conditioning_transform=None
                with CONTEXT('sidecar-prompt','sample-test'),self.assertRaises(ValueError):self.seam.binding(ticket,candidate,PARENT)
                # Advisory refusal does not alter or suppress the real transform.
                self.assertEqual(result[0][0][1]['frame_rate'],25.0)

    def test_input_unknown_metadata_fps_and_post_transform_mutations_are_unresolved(self):
        for fault in ['unknown','key-subclass','many-keys','multi','fps-bool','fps-nan','output-fps','output-pooled','output-tensor','input-flag']:
            with self.subTest(fault=fault):
                positive,ticket=self.encoded()
                if fault=='unknown':positive[0][1]['opaque']=object()
                if fault=='key-subclass':
                    class Key(str):pass
                    positive[0][1][Key('frame_rate')]=25.0
                if fault=='many-keys':positive[0][1].update({str(i):i for i in range(10)})
                if fault=='multi':positive.append(positive[0])
                fps=True if fault=='fps-bool' else float('nan')if fault=='fps-nan' else 25.0
                result=self.condition(positive,ticket,fps=fps)
                if fault=='output-fps':result[0][0][1]['frame_rate']=30.0
                if fault=='output-pooled':result[0][0][1]['pooled_output']=torch.ones(1)
                if fault=='output-tensor':result[0][0][0].add_(1)
                if fault=='input-flag':positive[0][1]['unprocessed_ltxav_embeds']=False
                with CONTEXT('sidecar-prompt','sample-test'),self.assertRaises(ValueError):self.seam.binding(ticket,result[0],PARENT)
                if fault=='unknown':self.assertIs(result[0][0][1]['opaque'],positive[0][1]['opaque'])

    def test_source_helper_api_code_mismatch_is_advisory_and_original_call_once(self):
        positive,ticket=self.encoded();actual=self.core.bounded
        for suffix in ['nodes_lt.py','node_helpers.py','_io.py']:
            with self.subTest(suffix=suffix):
                positive,ticket=self.encoded()
                with patch.object(self.core,'bounded',side_effect=lambda path,*a:actual(path,*a)+b'\n'if str(path).endswith(suffix)else actual(path,*a)):
                    result=self.condition(positive,ticket)
                self.assertIsNone(ticket.conditioning_transform);self.assertEqual(result[0][0][1]['frame_rate'],25.0)
        import node_helpers
        original=node_helpers.conditioning_set_values;calls=[]
        def changed(*args,**kwargs):calls.append(1);return original(*args,**kwargs)
        positive,ticket=self.encoded()
        with patch.object(node_helpers,'conditioning_set_values',changed):result=self.condition(positive,ticket)
        self.assertEqual(calls,[1,1]);self.assertIsNone(ticket.conditioning_transform);self.assertIs(result[0][0][0],positive[0][0])

    def test_original_exception_same_object_once_and_unknown_ticket_still_delegates(self):
        positive,ticket=self.encoded();expected=RuntimeError('fixture exact helper failure');calls=[]
        class Broken(dict):
            def copy(self):calls.append(1);raise expected
        try:self.condition(positive,ticket,negative=[[positive[0][0],Broken()]]);self.fail('must throw')
        except RuntimeError as error:self.assertIs(error,expected)
        self.assertEqual(calls,[1])
        result=self.condition(positive,object());self.assertIs(result[0][0][0],positive[0][0])

    def test_negative_existing_fps_and_opaque_metadata_preserve_original_values(self):
        positive,ticket=self.encoded();negative=[[positive[0][0].clone(),{'unprocessed_ltxav_embeds':True,'frame_rate':30.0,'pooled_output':None}]]
        before=self.seam.snapshot(negative);result=self.condition(positive,ticket,negative=negative,fps=24)
        before.verify(negative);self.assertEqual(result[1][0][1]['frame_rate'],24);self.assertIs(type(result[1][0][1]['frame_rate']),int)
        with CONTEXT('sidecar-prompt','sample'):self.assertEqual(self.seam.binding(ticket,result[0],PARENT)['frameRate'],{'type':'int','value':24})
        positive,ticket=self.encoded();opaque=object();negative[0][1]['unsupported']=opaque;result=self.condition(positive,ticket,negative=negative)
        self.assertIs(result[1][0][1]['unsupported'],opaque);self.assertIsNone(ticket.conditioning_transform)
        positive,ticket=self.encoded()
        with patch.object(self.seam,'MAX_BYTES',4):result=self.condition(positive,ticket)
        self.assertIsNone(ticket.conditioning_transform);self.assertEqual(result[0][0][1]['frame_rate'],25.0)

    def test_direct_original_remains_supported_and_metadata_is_fenced(self):
        positive,ticket=self.encoded()
        with CONTEXT('sidecar-prompt','s'):
            self.assertEqual(self.seam.binding(ticket,positive,PARENT),{'kind':'direct-encoder'})
            positive[0][1]['pooled_output']=torch.ones(1)
            with self.assertRaises(ValueError):self.seam.binding(ticket,positive,PARENT)

    def test_actual_prompt_executor_two_guider_graph_and_cached_origin_refusal(self):
        case=self.base;model=BRIDGE_CASE.BridgeProof.model
        patcher=types.SimpleNamespace(model_options={},is_dynamic=lambda:False,model=types.SimpleNamespace(diffusion_model=model));outputs=[]
        class Inputs:
            FUNCTION='run';RETURN_TYPES=('CLIP','MODEL')
            @classmethod
            def INPUT_TYPES(cls):return {'required':{}}
            def run(self):return(case.clip,patcher)
        class Sample:
            FUNCTION='run';RETURN_TYPES=('LATENT',);OUTPUT_NODE=True
            @classmethod
            def INPUT_TYPES(cls):return {'required':{'guider':('GUIDER',)}}
            def run(self,guider):
                out,calls=case.sample(guider,folder)
                outputs.append((guider,out,calls))
                return({'samples':out},)
        graph={'inputs':{'class_type':'FixtureTinyInputs','inputs':{}},'encode':{'class_type':'CockpitAttentionEncodeV1','inputs':{'clip':['inputs',0],'text':CLIP_CASE.PROMPT,'spans_json':case.spans}},'condition':{'class_type':'CockpitAttentionConditioningV1','inputs':{'positive':['encode',0],'negative':['encode',0],'frame_rate':25.0,'ticket':['encode',1]}}}
        for stage in ['stage1','stage2']:
            graph[stage]={'class_type':'CockpitAttentionGuiderV1','inputs':{'model':['inputs',1],'positive':['condition',0],'negative':['condition',1],'cfg':1.,'label':stage,'arm_deaf':False,'arm_mute':False,'arm_unprompted':False,'arm_negative':False,'arm_probe':False,'probe_blocks':'0','record_real':False,'real_pass':'alone','ticket':['encode',1],'block_index':0,'callback_index':0,'query_rows_json':'[0,3,5]'}}
            graph['sample-'+stage]={'class_type':'FixtureTinySample','inputs':{'guider':[stage,0]}}
        server=types.SimpleNamespace(client_id=None,last_node_id=None,send_sync=lambda *a,**kw:None)
        executor=EXECUTION.PromptExecutor(server,cache_type=EXECUTION.CacheType.CLASSIC,cache_args={'ram':0,'ram_inactive':0})
        with tempfile.TemporaryDirectory(prefix='attention-stream-executor-')as folder,patch.dict(NODES.NODE_CLASS_MAPPINGS,{'FixtureTinyInputs':Inputs,'FixtureTinySample':Sample,**self.core.NODE_CLASS_MAPPINGS}),case.clipcase.residency(case.clip),patch.object(SIDECAR_CASE,'CONTEXT',lambda*a:contextlib.nullcontext()):
            executor.execute(graph,'executor-conditioning',execute_outputs=['sample-stage1','sample-stage2'])
            self.assertTrue(executor.success,executor.status_messages);self.assertEqual(len(outputs),2)
            for guider,out,calls in outputs:
                self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result);self.assertIs(out,calls[1]);self.assertEqual(len(calls),2)
                self.assertEqual(guider.picture_text_witness.identity['promptId'],'executor-conditioning')
            # Actual executor cache retains encode+condition. Only a downstream selection changes.
            graph['stage1']['inputs']['query_rows_json']='[0,2,5]';outputs.clear()
            executor.execute(graph,'executor-next-prompt',execute_outputs=['sample-stage1'])
            self.assertTrue(executor.success,executor.status_messages);self.assertEqual(len(outputs),1)
            self.assertEqual(outputs[0][0].picture_text_result['status'],'unresolved')
            self.assertIn('cached',outputs[0][0].picture_text_result['reason'])
        self.assertFalse(torch.cuda.is_initialized())


def proof_suite(context):
    globals().update(context)
    return unittest.defaultTestLoader.loadTestsFromTestCase(ConditioningProof)
