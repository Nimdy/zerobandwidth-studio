"""Factory-path regressions: pinned real outer/child factories, tiny CPU weights only."""
import json
import types
import unittest
from unittest.mock import patch
import torch


def factory_fixture(cls):
    from comfy.text_encoders.gemma4 import Gemma4_12B
    from comfy.text_encoders.lt import ltxav_te
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(941)
        cfg = Gemma4Config(vocab_size=262144, hidden_size=8, intermediate_size=16,
            num_hidden_layers=1, num_attention_heads=2, num_key_value_heads=2)
        cfg.head_dim = cfg.global_head_dim = 4
        cfg.hidden_size_per_layer_input = cfg.num_kv_shared_layers = 0
        cfg.sliding_attention = [False]; cfg.partial_rotary_factor = 1
        cfg.suppress_tokens = []
        wrapper = Gemma4UnifiedBase()
        wrapper.model = Gemma4Transformer(cfg, device='cpu', dtype=torch.float32, ops=COMFY_OPS)
        wrapper.num_layers = 1; wrapper.dtype = torch.float32
        # The production variant's giant constructor is the sole weight fixture.
        # It is restored BEFORE any runtime loaded-code validation or encoding.
        wrapper.__class__ = Gemma4_12B
        cls.child_type = gemma4_text_encoder_model(Gemma4_12B)
        cls.factory_type = ltxav_te(dtype_llama=torch.float32, text_projection_type='dual_linear',
            text_encoder_model=cls.child_type, text_encoder_key='gemma4', video_projection_dim=8, audio_projection_dim=8)
        with patch.object(Gemma4_12B,'__new__',staticmethod(lambda *_a,**_k:wrapper)), patch.object(Gemma4_12B,'__init__',lambda *_a,**_k:None):
            cls.te = cls.factory_type(device='cpu',dtype=torch.float32).eval()
        cls.child=cls.te.gemma3_12b
        for value in list(cls.te.parameters()) + list(cls.te.buffers()):
            if value.is_floating_point():value.data.uniform_(-.1,.1)
    cls.tokens=ACTUAL_TOKENIZER.tokenize_with_weights(CLIP_CASE.PROMPT,return_word_ids=True)
    cls.spans=[{'text':m.group(),'start':m.start(),'end':m.end()} for m in re.finditer('hzero',CLIP_CASE.PROMPT)]


class FactoryGuardProof(unittest.TestCase):
    def setUp(self):
        self.base=SIDECAR_CASE.SidecarProof('test_actual_encoder_called_once_exact_identity_tokens_rng_and_unresolved_spans');self.base.setUp()
        self.te=self.base.clip.cond_stage_model
        self.core=SIDECAR
    def guard(self):return self.core.factory_encoder(PARENT,RUNTIME,self.te)
    def test_actual_v1_v3_coload_preserves_classes_tickets_and_visible_versions(self):
        for kind in ('Encode','Conditioning','Guider','Manifest'):
            old='CockpitAttention'+kind+'V1';new='CockpitAttention'+kind+'V3'
            self.assertIs(NODES.NODE_CLASS_MAPPINGS[old],V1_MAPPINGS[old])
            second='CockpitAttention'+kind+'V2'
            self.assertIs(NODES.NODE_CLASS_MAPPINGS[second],V2_MAPPINGS[second]);self.assertIsNot(NODES.NODE_CLASS_MAPPINGS[second],NODES.NODE_CLASS_MAPPINGS[new])
            self.assertIsNot(NODES.NODE_CLASS_MAPPINGS[old],NODES.NODE_CLASS_MAPPINGS[new])
            self.assertIn('v3',self.core.NODE_DISPLAY_NAME_MAPPINGS[new])
        self.assertEqual(NODES.NODE_CLASS_MAPPINGS['CockpitAttentionEncodeV1'].RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V1')
        self.assertEqual(NODES.NODE_CLASS_MAPPINGS['CockpitAttentionEncodeV3'].RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V3')
        import sys
        old_boot=sys.modules[V1_MAPPINGS['CockpitAttentionEncodeV1'].__module__]
        self.assertIsNot(old_boot.Ticket,self.core.Ticket)
        self.assertNotIsInstance(old_boot.Ticket(('old','1007'),'fixture',{}),self.core.Ticket)
        second_boot=sys.modules[V2_MAPPINGS['CockpitAttentionEncodeV2'].__module__]
        self.assertEqual(V2_MAPPINGS['CockpitAttentionEncodeV2'].RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V2')
        self.assertEqual(len({old_boot.Ticket,second_boot.Ticket,self.core.Ticket}),3)
        schema=self.core.conditioning.CockpitAttentionConditioningV3.GET_SCHEMA()
        self.assertIn('v3',schema.display_name);self.assertEqual(schema.category,'cockpit/attention-v3')
        self.assertEqual(self.core.CockpitAttentionEncodeV3.CATEGORY,'cockpit/attention-v3')
    def test_actual_factory_is_valid_and_old_type_guard_fails(self):
        self.assertIsNot(type(self.te),RUNTIME.te)
        self.assertIs(type(self.te).__bases__[0],RUNTIME.te)
        self.assertIs(self.guard(),type(self.te))
        cond,ticket=self.base.encode()
        self.assertEqual(ticket.status(),'witnessed',ticket.reason)
        self.assertIs(cond,ticket.conditioning)
        with patch.object(self.core,'factory_encoder',side_effect=lambda _p,rt,te:self.core.need(type(te) is rt.te,'foreign LTX encoder')):
            unchanged,old=self.base.encode()
        self.assertEqual(old.status(),'unresolved');self.assertEqual(old.reason,'foreign LTX encoder')
        self.assertTrue(torch.equal(cond[0][0],unchanged[0][0]))
    def test_actual_factory_two_stage_capture_retains_original_fixture_bytes(self):
        import base64,tempfile
        from pathlib import Path
        with CONTEXT('19000000-0000-4000-8000-000000000003','1007'),self.base.clipcase.residency(self.base.clip),torch.no_grad():
            positive,ticket=self.core.CockpitAttentionEncodeV3().encode(self.base.clip,CLIP_CASE.PROMPT,self.base.spans)
        self.assertEqual(ticket.status(),'witnessed',ticket.reason)
        with CONTEXT('19000000-0000-4000-8000-000000000003','1006'):
            conditioned=self.core.conditioning.CockpitAttentionConditioningV3.execute(positive,positive,24.0,ticket)
        with tempfile.TemporaryDirectory(prefix='attention-stream-v3-retained-') as folder:
            for stage,node in [('stage1','1023'),('stage2','1111')]:
                guider=self.base.make_guider(conditioned[0],ticket,label=stage)
                with patch.object(SIDECAR_CASE,'CONTEXT',lambda prompt,_node:CONTEXT(prompt,node)):
                    out,calls=self.base.sample(guider,folder,prompt='19000000-0000-4000-8000-000000000003')
                self.assertIs(out,calls[1]);self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
            with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT('19000000-0000-4000-8000-000000000003','1230'):
                self.core.CockpitAttentionManifestV3().declare({'samples':out},self.core.PACK_SHA256,self.core.PARENT_SHA)
                manifest=PARENT.collect_manifest('19000000-0000-4000-8000-000000000003')
            self.assertTrue(manifest['verified'],manifest['problems'])
            records={str(path.relative_to(folder)):base64.b64encode(path.read_bytes()).decode() for path in Path(folder).rglob('*') if path.is_file()}
            EXAMPLES.append({'kind':'v3-actual-factory-two-stage','manifest':manifest,'fileBytesBase64':records,'scope':'actual factory/encode/conditioner and both observer stages with tiny CPU weights and explicit CFG shell; graph/model/Run authority must remain labeled synthetic'})
    def test_foreign_subclass_copied_init_and_added_method_refuse(self):
        cls=type(self.te)
        for candidate in (type('Foreign',(cls,),{}),type('Fake',(RUNTIME.te,),{'__init__':cls.__init__,'__module__':cls.__module__})):
            try:
                self.te.__class__=candidate
                with self.subTest(candidate=candidate.__name__),self.assertRaises(ValueError):self.guard()
            finally:self.te.__class__=cls
        with patch.object(cls,'new_encoder_method',lambda _:None,create=True):
            with self.assertRaisesRegex(ValueError,'factory class differs'):self.guard()
    def test_loaded_base_and_factory_code_monkeypatch_refuse_before_observation(self):
        import comfy.text_encoders.lt as lt
        old=lt.LTXAVTEModel.encode_token_weights
        def altered(self,*a,**k):return old(self,*a,**k)
        for owner,name,body in ((lt.LTXAVTEModel,'encode_token_weights',altered),(lt,'ltxav_te',lambda **k:type(self.te))):
            with self.subTest(name=name),patch.object(owner,name,body):
                with self.assertRaisesRegex(ValueError,'loaded method differs'):self.guard()
        self.assertIs(self.guard(),type(self.te))
    def test_nested_initializer_copied_globals_are_not_factory_authority(self):
        cls=type(self.te);original=cls.__init__
        copied=types.FunctionType(original.__code__,dict(original.__globals__),original.__name__,original.__defaults__,original.__closure__)
        copied.__kwdefaults__=original.__kwdefaults__
        with patch.object(cls,'__init__',copied):
            with self.assertRaisesRegex(ValueError,'loaded method differs'):self.guard()
        self.assertIs(self.guard(),cls)
    def test_closure_parameters_and_actual_projection_must_agree(self):
        init=type(self.te).__init__;cells=dict(zip(init.__code__.co_freevars,init.__closure__))
        for name,value in [('video_projection_dim',9),('text_encoder_key','foreign'),('text_projection_type','single_linear'),('audio_projection_bias',False)]:
            cell=cells[name];old=cell.cell_contents
            try:
                cell.cell_contents=value
                with self.subTest(name=name),self.assertRaises(ValueError):self.guard()
            finally:cell.cell_contents=old
        self.assertIs(self.guard(),type(self.te))
    def test_foreign_child_or_variant_and_projection_refuse(self):
        child=type(self.te.gemma3_12b)
        with patch.object(child,'process_tokens',lambda *_a,**_k:None):
            with self.assertRaisesRegex(ValueError,'Gemma encoder factory class'):self.guard()
        transformer=self.te.gemma3_12b.transformer;original=type(transformer)
        try:
            transformer.__class__=Gemma4UnifiedBase
            with self.assertRaisesRegex(ValueError,'variant differs'):self.guard()
        finally:transformer.__class__=original
        with patch.object(self.te.text_embedding_projection.video_aggregate_embed,'out_features',9):
            with self.assertRaisesRegex(ValueError,'projection differs'):self.guard()
    def test_refusal_reason_is_specific_bounded_and_never_source_text(self):
        with patch.object(self.core,'factory_encoder',side_effect=ValueError('LTX encoder factory class differs')):
            cond,ticket=self.base.encode()
        guider=self.base.make_guider(cond,ticket)
        with CONTEXT('sidecar-prompt','sample'),self.assertRaisesRegex(ValueError,'encoder witness unresolved: LTX encoder factory class differs'):
            self.core.stage_for(PARENT,RUNTIME,guider,ticket,0,0,[0])
        ticket.reason=CLIP_CASE.PROMPT
        self.assertEqual(self.core.encoder_reason(ticket),'unclassified encoder observation refusal')
        ticket.reason='private-token'*10000
        self.assertEqual(self.core.encoder_reason(ticket),'unclassified encoder observation refusal')
        self.assertEqual(ticket.status(),'unresolved')
    def test_original_encode_exception_preserved_once_under_factory_guard(self):
        expected=RuntimeError('fixture encode exception');calls=[]
        old=RUNTIME.encoder.encode
        class Broken:
            def encode(self,*a,**k):calls.append(1);raise expected
        with patch.object(self.core,'runtime',return_value=RUNTIME),patch.object(RUNTIME,'encoder',Broken):
            try:self.base.encode();self.fail('original should raise')
            except RuntimeError as error:self.assertIs(error,expected)
        self.assertEqual(calls,[1])
        self.assertNotIn('encode_from_tokens_scheduled',self.base.clip.__dict__)


def install(context):
    globals().update(context)
    CLIP_CASE.ClipSchedulingProof.setUpClass=classmethod(factory_fixture)
    return unittest.defaultTestLoader.loadTestsFromTestCase(FactoryGuardProof)


class WireSpanProof(unittest.TestCase):
    def setUp(self):
        self.core=SIDECAR
    def test_exact_utf16_boundary_translation_combining_repeated_whitespace(self):
        prompt='😀 cafe\u0301  hzero\tsees hzero.'
        wire=[]
        for m in re.finditer('hzero',prompt):
            wire.append({'text':m.group(),'startUtf16':len(prompt[:m.start()].encode('utf-16-le'))//2,'endUtf16':len(prompt[:m.end()].encode('utf-16-le'))//2})
        literal=json.dumps(wire,ensure_ascii=False,separators=(',',':'))
        spans,unchanged=self.core.wire_spans(prompt,literal)
        self.assertEqual(unchanged,wire);self.assertEqual([prompt[s['start']:s['end']] for s in spans],['hzero','hzero'])
        self.assertEqual([s['startUtf16']-t['start'] for s,t in zip(wire,spans)],[1,1])
        # Combining characters remain two code points and their exact bytes survive.
        a=prompt.index('e\u0301');z=a+2;selected=[{'text':'e\u0301','startUtf16':a+1,'endUtf16':z+1}]
        out,raw=self.core.wire_spans(prompt,json.dumps(selected));self.assertEqual(out,[{'text':'e\u0301','start':a,'end':z}]);self.assertEqual(raw,selected)
        blank=prompt.index('  ');out,_=self.core.wire_spans(prompt,json.dumps([{'text':'  ','startUtf16':blank+1,'endUtf16':blank+3}]))
        self.assertEqual(prompt[out[0]['start']:out[0]['end']],'  ')
        for literal in ['[{"text":"hzero","startUtf16":3.0,"endUtf16":8e0}]','[{"text":"hzero","startUtf16":3e0,"endUtf16":8.0}]']:
            out,raw=self.core.wire_spans('😀 hzero',literal);self.assertEqual(out,[{'text':'hzero','start':2,'end':7}]);self.assertEqual(raw[0]['startUtf16'],3)
    def test_closed_wire_contract_and_surrogate_refusals(self):
        prompt='😀 hzero hzero';valid={'text':'hzero','startUtf16':3,'endUtf16':8}
        cases=[
          ([{'text':'hzero','start':2,'end':7}],'fields'),
          ([{**valid,'start':2}],'fields'),
          ([{**valid,'startUtf16':True}],'offsets'),
          ([{**valid,'startUtf16':3.5}],'offsets'),
          ([{**valid,'startUtf16':-1}],'offsets'),
          ([{**valid,'endUtf16':100000000000000000000000}],'offsets'),
          ([{**valid,'startUtf16':8}],'offsets'),
          ([{'text':'😀','startUtf16':1,'endUtf16':2}],'surrogate'),
          ([{'text':'😀','startUtf16':0,'endUtf16':1}],'surrogate'),
          ([{**valid,'text':'hzerO'}],'quote'),
          ([{**valid,'text':True}],'quote'),
          ([valid,dict(valid)],'duplicated'),
          ([],'bounds'),([valid]*7,'bounds'),({'span':valid},'bounds'),
        ]
        for value,reason in cases:
            with self.subTest(value=value),self.assertRaisesRegex(ValueError,reason):self.core.wire_spans(prompt,json.dumps(value))
        for wire in ['[{"text":"hzero","startUtf16":3,"startUtf16":3,"endUtf16":8}]','[{"text":"hzero","startUtf16":NaN,"endUtf16":8}]','[','['*10_000]:
            with self.subTest(wire=wire[:60]),self.assertRaisesRegex(ValueError,'invalid'):self.core.wire_spans(prompt,wire)
        with self.assertRaisesRegex(ValueError,'unpaired surrogate'):self.core.wire_spans('\ud800 hzero',json.dumps([valid]))
        with self.assertRaisesRegex(ValueError,'offsets'):self.core.wire_spans(prompt,'[{"text":"hzero","startUtf16":3,"endUtf16":1e999}]')
        for value in [None,True,' '*16385]:
            with self.assertRaisesRegex(ValueError,'JSON exceeds'):self.core.wire_spans(prompt,value)
    def test_query_rows_preserve_wire_spelling_and_semantic_integer_guards(self):
        raw=' [0.0,3e0,5] '
        self.assertEqual(self.core.wire_rows(raw),[0,3,5])
        for value in ['[true]','[0.5]','[NaN]','[Infinity]','[1e999]','[-1]','[131072]','[0,0.0]','[]','[0,1,2,3,4,5,6,7,8]','{}']:
            with self.subTest(value=value),self.assertRaises(ValueError):self.core.wire_rows(value)
        base=SIDECAR_CASE.SidecarProof('test_actual_encoder_called_once_exact_identity_tokens_rng_and_unresolved_spans');base.setUp()
        cond,ticket=base.encode();guider=base.make_guider(cond,ticket,query_rows_json=raw)
        self.assertEqual(guider._attention_rows_json,raw);self.assertEqual(guider._attention_selection[2],[0,3,5])
        import tempfile
        with tempfile.TemporaryDirectory(prefix='attention-stream-wire-rows-') as folder:
            returned,calls=base.sample(guider,folder)
            self.assertIs(returned,calls[1]);self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
            self.assertEqual(guider.picture_text_result['witness']['capture']['target']['queryRows'],[0,3,5])

    def test_real_encode_valid_wire_and_alias_refusal_preserve_return_once(self):
        import sys
        base=SIDECAR_CASE.SidecarProof('test_actual_encoder_called_once_exact_identity_tokens_rng_and_unresolved_spans');base.setUp()
        def run(wire):
            calls=[];old=sys.getprofile()
            def profile(frame,event,value):
                if event=='return' and frame.f_code is CORE_ENCODER.encode.__code__:calls.append(value)
            try:sys.setprofile(profile);cond,ticket=base.encode(spans=wire)
            finally:sys.setprofile(old)
            self.assertEqual(len(calls),1);self.assertIs(cond,calls[0][0]);self.assertEqual(ticket.spans_json,wire)
            return cond,ticket
        before=torch.random.get_rng_state().clone();cond,ticket=run(base.spans)
        self.assertEqual(ticket.status(),'witnessed',ticket.reason)
        original=json.dumps(base.clipcase.spans);other,refused=run(original)
        self.assertEqual(refused.status(),'unresolved');self.assertEqual(refused.reason,'selected span fields differ')
        self.assertTrue(torch.equal(cond[0][0],other[0][0]));self.assertTrue(torch.equal(before,torch.random.get_rng_state()))
        self.assertNotIn('encode_from_tokens_scheduled',base.clip.__dict__)


_original_install=install
def install(context):
    original=_original_install(context)
    return unittest.TestSuite([original,unittest.defaultTestLoader.loadTestsFromTestCase(WireSpanProof)])


class CompiledWireProof(unittest.TestCase):
    def test_actual_compiler_wire_inputs_through_encoder_conditioner_both_stages_and_original_files(self):
        import base64,copy,hashlib,tempfile,sys
        from pathlib import Path
        self.assertTrue(COMPILED_WIRE['synthetic']);self.assertEqual(COMPILED_WIRE['packageId'],'ltx25-lab-prism-attention-t2v-adapter-v3')
        self.assertEqual(hashlib.sha256(COMPILED_WIRE_UTF8.encode()).hexdigest(),COMPILED_WIRE_SHA)
        for case in COMPILED_WIRE['cases']:
            with self.subTest(case=case['name']):
                graph=case['compiledGraph'];source=case['sourceSnapshot'];wire=case['wire'];run=source['runId'];enc=graph['1007'];cin=graph['1006']['inputs']
                self.assertEqual(enc['class_type'],'CockpitAttentionEncodeV3');self.assertEqual(enc['inputs']['text'],wire['prompt']);self.assertEqual(enc['inputs']['spans_json'],wire['spansJson'])
                self.assertEqual(source['prompt'],wire['prompt']);self.assertEqual(source['slotValues']['attentionSpans'],wire['spansJson'])
                self.assertEqual(hashlib.sha256(wire['prompt'].encode()).hexdigest(),wire['promptUtf8Sha256']);self.assertEqual(hashlib.sha256(wire['spansJson'].encode()).hexdigest(),wire['spansJsonUtf8Sha256'])
                self.assertEqual(cin['positive'],['1007',0]);self.assertEqual(cin['ticket'],['1007',1])
                def scalar(value):
                    if not isinstance(value,list):return value
                    node,slot=value;item=graph[node];self.assertEqual(slot,0)
                    self.assertIn(item['class_type'],('PrimitiveFloat','PrimitiveInt'))
                    out=scalar(item['inputs']['value']);return float(out) if item['class_type']=='PrimitiveFloat' else int(out)
                fps=scalar(cin['frame_rate']);self.assertEqual(fps,source['slotValues']['fps'])
                base=SIDECAR_CASE.SidecarProof('test_actual_encoder_called_once_exact_identity_tokens_rng_and_unresolved_spans');base.setUp()
                returned=[];prior=sys.getprofile()
                def profile(frame,event,value):
                    if event=='return' and frame.f_code is CORE_ENCODER.encode.__code__:returned.append(value)
                try:
                    sys.setprofile(profile)
                    with CONTEXT(run,'1007'),base.clipcase.residency(base.clip),torch.no_grad():
                        positive,ticket=SIDECAR.CockpitAttentionEncodeV3().encode(base.clip,enc['inputs']['text'],enc['inputs']['spans_json'])
                finally:sys.setprofile(prior)
                self.assertEqual(len(returned),1);self.assertIs(positive,returned[0][0]);self.assertEqual(ticket.status(),'witnessed',ticket.reason);self.assertEqual(ticket.spans_json,wire['spansJson'])
                expected=json.loads(wire['spansJson']);groups=ticket.encoded.ticket['mapping']['groups']
                self.assertEqual([{k:g[k] for k in ('text','startUtf16','endUtf16')} for g in groups],expected)
                with CONTEXT(run,'1006'):
                    conditioned=SIDECAR.conditioning.CockpitAttentionConditioningV3.execute(positive,positive,fps,ticket)
                self.assertIs(ticket.conditioning,positive)
                with tempfile.TemporaryDirectory(prefix='attention-stream-v3-compiled-') as folder:
                    for stage,guider_node,sampler_node in [('stage1','1022','1023'),('stage2','1110','1111')]:
                        gi=graph[guider_node]['inputs'];self.assertEqual(gi['positive'],['1006',0]);self.assertEqual(gi['negative'],['1006',1]);self.assertEqual(gi['ticket'],['1007',1]);self.assertEqual(gi['label'],stage)
                        self.assertEqual(gi['block_index'],0);self.assertEqual(gi['callback_index'],0)
                        self.assertEqual(gi['query_rows_json'],source['slotValues']['attentionStage'+stage[-1]+'Rows'])
                        arms={}
                        for name in ['deaf','mute','negative','probe','unprompted']:
                            node,slot=gi['arm_'+name];self.assertEqual(slot,2);definition=graph[node];self.assertEqual(definition['class_type'],'ComfyMathExpression');self.assertEqual(definition['inputs']['expression'],'a');arms['arm_'+name]=bool(scalar(definition['inputs']['values.a']));self.assertFalse(arms['arm_'+name])
                        guider=base.make_guider(conditioned[0],ticket,negative=conditioned[1],label=gi['label'],cfg=gi['cfg'],block_index=gi['block_index'],callback_index=gi['callback_index'],query_rows_json=gi['query_rows_json'],probe_blocks=gi['probe_blocks'],record_real=gi['record_real'],real_pass=gi['real_pass'],**arms)
                        self.assertEqual(guider._attention_rows_json,gi['query_rows_json'])
                        with patch.object(SIDECAR_CASE,'CONTEXT',lambda prompt,_node:CONTEXT(prompt,sampler_node)):
                            out,calls=base.sample(guider,folder,prompt=run)
                        self.assertIs(out,calls[1]);self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
                        capture=guider.picture_text_result['witness']['capture'];self.assertEqual(capture['target']['queryRows'],json.loads(gi['query_rows_json']));self.assertEqual(capture['target']['modulePath'],'transformer_blocks.0.attn2')
                        self.assertEqual([{k:g[k] for k in ('text','startUtf16','endUtf16')} for g in capture['mapping']['groups']],expected)
                    mi=graph['1230']['inputs'];self.assertEqual(mi['expected_sidecar_sha256'],SIDECAR.PACK_SHA256);self.assertEqual(mi['expected_parent_sha256'],SIDECAR.PARENT_SHA)
                    with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT(run,'1230'):
                        SIDECAR.CockpitAttentionManifestV3().declare({'samples':out},mi['expected_sidecar_sha256'],mi['expected_parent_sha256']);manifest=PARENT.collect_manifest(run)
                    self.assertTrue(manifest['verified'],manifest['problems'])
                    files={str(f.relative_to(folder)):base64.b64encode(f.read_bytes()).decode() for f in Path(folder).rglob('*') if f.is_file()}
                    EXAMPLES.append({'kind':'v3-actual-compiled-wire','caseName':case['name'],'wireProof':{'utf8':COMPILED_WIRE_UTF8,'sha256':COMPILED_WIRE_SHA,'caseName':case['name']},'manifest':manifest,'fileBytesBase64':files,'scope':'Original public TypeScript source/compiler wire DTO feeds actual pinned factory/CLIP/conditioner/both observer stages and parent writer. Tiny random CPU model/residency/CFG sampling are fixture collaborators; full compiled graph, model manifest/output authority remain synthetic. No GPU, trained model or parity claim.'})
        self.assertFalse(torch.cuda.is_initialized())


_prior_install=install
def install(context):
    original=_prior_install(context)
    return unittest.TestSuite([original,unittest.defaultTestLoader.loadTestsFromTestCase(CompiledWireProof)])
