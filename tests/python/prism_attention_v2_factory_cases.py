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
    def test_actual_v1_v2_coload_preserves_classes_tickets_and_visible_versions(self):
        for kind in ('Encode','Conditioning','Guider','Manifest'):
            old='CockpitAttention'+kind+'V1';new='CockpitAttention'+kind+'V2'
            self.assertIs(NODES.NODE_CLASS_MAPPINGS[old],V1_MAPPINGS[old])
            self.assertIsNot(NODES.NODE_CLASS_MAPPINGS[old],NODES.NODE_CLASS_MAPPINGS[new])
            self.assertIn('v2',self.core.NODE_DISPLAY_NAME_MAPPINGS[new])
        self.assertEqual(NODES.NODE_CLASS_MAPPINGS['CockpitAttentionEncodeV1'].RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V1')
        self.assertEqual(NODES.NODE_CLASS_MAPPINGS['CockpitAttentionEncodeV2'].RETURN_TYPES[1],'COCKPIT_ATTENTION_TICKET_V2')
        import sys
        old_boot=sys.modules[V1_MAPPINGS['CockpitAttentionEncodeV1'].__module__]
        self.assertIsNot(old_boot.Ticket,self.core.Ticket)
        self.assertNotIsInstance(old_boot.Ticket(('old','1007'),'fixture',{}),self.core.Ticket)
        schema=self.core.conditioning.CockpitAttentionConditioningV2.GET_SCHEMA()
        self.assertIn('v2',schema.display_name);self.assertEqual(schema.category,'cockpit/attention-v2')
        self.assertEqual(self.core.CockpitAttentionEncodeV2.CATEGORY,'cockpit/attention-v2')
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
            positive,ticket=self.core.CockpitAttentionEncodeV2().encode(self.base.clip,CLIP_CASE.PROMPT,self.base.spans)
        self.assertEqual(ticket.status(),'witnessed',ticket.reason)
        with CONTEXT('19000000-0000-4000-8000-000000000003','1006'):
            conditioned=self.core.conditioning.CockpitAttentionConditioningV2.execute(positive,positive,24.0,ticket)
        with tempfile.TemporaryDirectory(prefix='attention-stream-v2-retained-') as folder:
            for stage,node in [('stage1','1023'),('stage2','1111')]:
                guider=self.base.make_guider(conditioned[0],ticket,label=stage)
                with patch.object(SIDECAR_CASE,'CONTEXT',lambda prompt,_node:CONTEXT(prompt,node)):
                    out,calls=self.base.sample(guider,folder,prompt='19000000-0000-4000-8000-000000000003')
                self.assertIs(out,calls[1]);self.assertEqual(guider.picture_text_result['status'],'witnessed',guider.picture_text_result)
            with patch.object(PARENT.folder_paths,'get_output_directory',return_value=folder),CONTEXT('19000000-0000-4000-8000-000000000003','1230'):
                self.core.CockpitAttentionManifestV2().declare({'samples':out},self.core.PACK_SHA256,self.core.PARENT_SHA)
                manifest=PARENT.collect_manifest('19000000-0000-4000-8000-000000000003')
            self.assertTrue(manifest['verified'],manifest['problems'])
            records={str(path.relative_to(folder)):base64.b64encode(path.read_bytes()).decode() for path in Path(folder).rglob('*') if path.is_file()}
            EXAMPLES.append({'kind':'v2-actual-factory-two-stage','manifest':manifest,'fileBytesBase64':records,'scope':'actual factory/encode/conditioner and both observer stages with tiny CPU weights and explicit CFG shell; graph/model/Run authority must remain labeled synthetic'})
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
