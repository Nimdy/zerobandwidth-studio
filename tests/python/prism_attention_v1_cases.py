import unittest
import numpy as np
from prism_attention_v1 import selected_token_mass


def reference(q, k, groups, allow=None, bias=None, scale=None):
    scores = q.astype(np.float64) @ k.astype(np.float64).swapaxes(-1, -2)
    scores *= q.shape[-1] ** -0.5 if scale is None else scale
    if bias is not None:
        scores += bias
    if allow is not None:
        scores = np.where(allow, scores, -np.inf)
    with np.errstate(invalid="ignore"):
        weights = np.exp(scores - scores.max(axis=-1, keepdims=True))
        weights /= weights.sum(axis=-1, keepdims=True)
    return np.stack([weights[..., group].sum(axis=-1) for group in groups], axis=-1)


class Reduction(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(7192)
        self.q = rng.normal(size=(2, 3, 13, 7)).astype(np.float32)
        self.k = rng.normal(size=(2, 3, 19, 7)).astype(np.float32)
        self.groups = [[0, 3], [12], [4, 9, 18]]

    def test_chunk_matrix_full_denominator_and_inputs_untouched(self):
        before = (self.q.tobytes(), self.k.tobytes())
        expected = reference(self.q, self.k, self.groups)
        for qc in [1, 4, 13, 256]:
            for kc in [1, 5, 19, 512]:
                with self.subTest(qc=qc, kc=kc):
                    actual = selected_token_mass(self.q, self.k, self.groups, query_chunk=qc, key_chunk=kc)
                    np.testing.assert_allclose(actual, expected, rtol=2e-14, atol=2e-15)
        self.assertEqual(before, (self.q.tobytes(), self.k.tobytes()))

    def test_all_keys_mass_and_selected_only_softmax_trap(self):
        q = np.zeros((1, 1, 1, 2)); k = np.zeros((1, 1, 5, 2))
        out = selected_token_mass(q, k, [[0], [1, 3], list(range(5))], key_chunk=2)
        np.testing.assert_allclose(out, [[[[0.2, 0.4, 1.0]]]], atol=1e-15)

    def test_boolean_bias_mask_and_unknown_rows(self):
        allow = np.ones((2, 1, 13, 19), dtype=bool)
        allow[:, :, 2, :] = False
        allow[:, :, :, 0] = False
        bias = np.linspace(-1000, 1000, 19).reshape(1, 1, 1, 19)
        expected = reference(self.q, self.k, self.groups, allow, bias)
        actual = selected_token_mass(self.q, self.k, self.groups, allow=allow, bias=bias, query_chunk=4, key_chunk=5)
        np.testing.assert_allclose(actual, expected, rtol=2e-14, atol=1e-15, equal_nan=True)
        self.assertTrue(np.isnan(actual[:, :, 2]).all())

    def test_masked_initial_chunks_then_large_score(self):
        q = np.array([[[[1000.0]]]]); k = np.arange(19.0).reshape(1, 1, 19, 1)
        allow = np.arange(19).reshape(1, 1, 1, 19) > 13
        actual = selected_token_mass(q, k, [[0], [18]], allow=allow, key_chunk=4)
        np.testing.assert_array_equal(actual, [[[[0.0, 1.0]]]])

    def test_fp16_input_and_explicit_scale(self):
        q, k = self.q.astype(np.float16), self.k.astype(np.float16)
        np.testing.assert_allclose(selected_token_mass(q, k, self.groups, scale=0.7, key_chunk=6), reference(q, k, self.groups, scale=0.7), rtol=2e-14, atol=2e-15)

    def test_invalid_inputs(self):
        for kwargs in [{'groups': [[]]}, {'groups': [[0, 0]]}, {'groups': [[19]]}, {'groups': [[True]]}, {'query_chunk': 0}, {'key_chunk': 513}, {'scale': float('inf')}, {'allow': np.zeros((19,))}, {'bias': np.full((19,), np.inf)}]:
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                selected_token_mass(self.q, self.k, **{'groups': self.groups, **kwargs})
        for value in [np.nan, np.inf]:
            q = self.q.copy(); q[0, 0, 0, 0] = value
            with self.assertRaises(ValueError):
                selected_token_mass(q, self.k, self.groups)


"""Pinned-class CPU tests. The harness injects actual source classes and tokenizer, no model weights."""
import contextlib
import copy
import io
import json
import tempfile
import unittest
from pathlib import Path
import numpy as np
import torch
from prism_attention_v1 import PictureTextObserver, PINNED_SOURCES, TOKENIZER_SHA256, resolve_token_mapping

PROMPT = 'hzero sees hzero beside a coat.'

def mapping(prompt=PROMPT, witness='cpu-fixture'):
    rows = ACTUAL_TOKENIZER.tokenize_with_weights(prompt, return_word_ids=True)['gemma4'][0]
    encoding = BASE_TOKENIZER.encode(prompt, add_special_tokens=False)
    spans = [{'text':'hzero','start':m.start(),'end':m.end()} for m in re.finditer('hzero',prompt)]
    return resolve_token_mapping(prompt, rows, encoding, spans, tokenizer_sha256=TOKENIZER_SHA256,
                                 key_rows=1024, connector_witness=witness, special_ids=SPECIAL_IDS)

class RecordingStream:
    def __init__(self,fail=False): self.writes=[];self.fail=fail;self.session_dir='/tmp/fixture/cpu-fixture-prompt';self.label='stage1';self.stream='picture-text-v1'
    def write(self,name,tensors,meta):
        if self.fail: raise OSError('fixture write failure')
        self.writes.append((name,tensors,meta))
        return {'path': 'cpu-fixture-prompt/stage1/picture-text-v1/'+name+'.safetensors', 'sha256':'a'*64, 'bytes':sum(t.numel()*t.element_size() for t in tensors.values())}

class Lifecycle(unittest.TestCase):
    def setUp(self):
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(19)
            self.model=torch.nn.Module();self.model.transformer_blocks=torch.nn.ModuleList([torch.nn.Module()])
            block=self.model.transformer_blocks[0]
            for name in ['attn2','audio_attn2','attn1']:
                setattr(block,name,CrossAttention(query_dim=8,context_dim=8,heads=2,dim_head=4,operations=torch.nn,dtype=torch.float32,device='cpu').eval())
        g=torch.Generator().manual_seed(73)
        self.x=torch.randn(1,6,8,generator=g);self.context=torch.randn(1,1024,8,generator=g)
        self.target=block.attn2;self.options={'fixture':'original'}
        self.selection={'evaluationIndex':2,'callbackIndex':2,'queryGrid':[1,2,3],'gridOrder':'t-y-x','gridWitness':'cpu-fixture','queryRows':[0,3,5]}
        self.identity={'runId':'cpu-fixture-run','promptId':'cpu-fixture-prompt','samplerNode':'1010','stage':'stage1','passKind':'real'}
        self.pack={'name':'cockpit-taps','sha256':PARENT_PACK_SHA,'parentPackSha256':None}

    def observer(self,**kwargs):
        return PictureTextObserver(self.model,CrossAttention,block_index=0,selection=self.selection,identity=self.identity,
                                   mapping=kwargs.pop('mapping',mapping()),source_hashes=kwargs.pop('source_hashes',PINNED_SOURCES),pack=self.pack,observer_sha256=MODULE_SHA,**kwargs)

    def call(self,**kwargs):
        with torch.no_grad():return self.target(self.x,context=self.context,transformer_options=self.options,**kwargs)

    def finish(self,o,stream=None,**kw):
        return o.finish_callback(kw.get('callback',2),kw.get('evaluations',[2]),stream or RecordingStream())

    def test_exact_output_rng_inputs_options_target_once_and_actual_norm_values(self):
        expected=self.call();x=self.x.clone();context=self.context.clone();rng=torch.random.get_rng_state().clone();o=self.observer()
        with o.real_evaluation(2,pass_kind='real'):
            actual=self.call();self.model.transformer_blocks[0].audio_attn2(self.x,context=self.context)
        self.assertTrue(torch.equal(actual,expected));self.assertEqual(o.backend_calls,1);self.assertEqual(o.calls,1)
        self.assertTrue(torch.equal(self.x,x));self.assertTrue(torch.equal(self.context,context));self.assertTrue(torch.equal(torch.random.get_rng_state(),rng));self.assertEqual(self.options,{'fixture':'original'})
        self.assertFalse(self.target._forward_pre_hooks)
        self.assertIsNotNone(o.pending,o.reason)
        self.assertTrue(torch.equal(o.pending['tensors']['selected_queries'],self.target.q_norm(self.target.to_q(self.x)).detach()[:,[0,3,5]]))
        self.assertTrue(torch.equal(o.pending['tensors']['all_keys'],self.target.k_norm(self.target.to_k(self.context)).detach()))
        stream=RecordingStream();record=self.finish(o,stream);self.assertEqual(record['status'],'captured');self.assertEqual(record['actual']['heads'],2);self.assertEqual(record['actualCallbackIndex'],2)
        self.assertEqual(len(stream.writes),1);self.finish(o,stream);self.assertEqual(len(stream.writes),1)

    def test_positional_transform_is_already_in_observed_qk(self):
        old=MODEL_MANAGEMENT.in_training;MODEL_MANAGEMENT.in_training=True
        try:
            def pe(n):
                rotation=torch.tensor([[0.0,-1.0],[1.0,0.0]]).reshape(1,1,1,1,2,2).expand(1,n,2,2,2,2)
                return rotation,False
            qpe,kpe=pe(6),pe(1024);expected=self.call(pe=qpe,k_pe=kpe);o=self.observer()
            with o.real_evaluation(2,pass_kind='real'):actual=self.call(pe=qpe,k_pe=kpe)
            self.assertTrue(torch.equal(actual,expected));self.assertIsNotNone(o.pending,o.reason)
            want=APPLY_ROTARY(self.target.q_norm(self.target.to_q(self.x)),qpe).detach()[:,[0,3,5]]
            self.assertTrue(torch.equal(o.pending['tensors']['selected_queries'],want));self.assertEqual(self.finish(o)['status'],'captured')
        finally:MODEL_MANAGEMENT.in_training=old

    def test_boolean_and_additive_mask_use_all_keys_with_unknown_all_masked_rows(self):
        for kind in ['bool','float']:
            mask=torch.ones(6,1024,dtype=torch.bool) if kind=='bool' else torch.zeros(6,1024)
            mask[0,:]=False if kind=='bool' else -torch.inf
            mask[3,1]=False if kind=='bool' else -torch.inf
            expected=self.call(mask=mask);o=self.observer()
            with o.real_evaluation(2,pass_kind='real'):actual=self.call(mask=mask)
            self.assertTrue(torch.equal(actual,expected));self.assertIsNotNone(o.pending,o.reason)
            tensors=o.pending['tensors'];mass=tensors['selected_mass'].numpy();self.assertTrue(np.isnan(mass[:,:,0]).all())
            q=tensors['selected_queries'].reshape(1,3,2,4).permute(0,2,1,3).numpy();k=tensors['all_keys'].reshape(1,1024,2,4).permute(0,2,1,3).numpy()
            groups=[g['columns'] for g in mapping()['groups']]+[[0],mapping()['registerColumns']]
            m=tensors['mask'].numpy();want=reference(q,k,groups,allow=m if kind=='bool' else None,bias=m if kind=='float' else None)
            np.testing.assert_allclose(mass,want,rtol=2e-14,atol=2e-15,equal_nan=True);self.assertEqual(self.finish(o)['actual']['allMaskedRows'],2)

    def test_nonselected_eval_arm_and_callback_ambiguity_never_write(self):
        for evaluation,kind in [(1,'real'),(2,'deaf'),(2,'breaktest')]:
            o=self.observer();expected=self.call()
            with o.real_evaluation(evaluation,pass_kind=kind):actual=self.call()
            self.assertTrue(torch.equal(expected,actual));self.assertEqual(o.calls,0);self.assertEqual(self.finish(o)['status'],'unresolved')
        for cb,ev in [(1,[2]),(2,[1,2]),(2,[])]:
            o=self.observer()
            with o.real_evaluation(2,pass_kind='real'):self.call()
            self.assertEqual(self.finish(o,callback=cb,evaluations=ev)['status'],'unresolved')

    def test_nested_arm_or_other_evaluation_on_same_owner_never_captures(self):
        o=self.observer()
        with o.real_evaluation(2,pass_kind='real'):
            with o.real_evaluation(2,pass_kind='deaf'):self.call()
            with o.real_evaluation(1,pass_kind='real'):self.call()
            self.assertEqual(o.calls,0)
            self.call()
        self.assertEqual(o.calls,1);self.assertEqual(self.finish(o)['status'],'captured')

    def test_second_call_and_overlapping_owner_cannot_cross_attribute(self):
        a,b=self.observer(),self.observer()
        with a.real_evaluation(2,pass_kind='real'):
            with b.real_evaluation(2,pass_kind='real'):self.call()
            self.assertEqual(a.calls,0);self.assertEqual(b.status,'unresolved');self.call();self.call()
        self.assertEqual(self.finish(a)['status'],'unresolved');self.assertFalse(self.target._forward_pre_hooks)

    def test_host_budget_refuses_before_copy_but_original_result_survives(self):
        o=self.observer(max_bytes=1);expected=self.call()
        with o.real_evaluation(2,pass_kind='real'):actual=self.call()
        self.assertTrue(torch.equal(actual,expected));self.assertIsNone(o.pending);self.assertIn('before host copy',o.reason)

    def test_existing_override_and_unresolved_mapping_are_preserved(self):
        calls=[]
        def existing(original,*args,**kwargs):calls.append(1);return original(*args,**kwargs)
        self.options['optimized_attention_override']=existing;o=self.observer()
        with o.real_evaluation(2,pass_kind='real'):self.call()
        self.assertEqual(len(calls),1);self.assertIsNone(o.pending);self.assertIn('existing attention override',o.reason)
        self.options.pop('optimized_attention_override');o=self.observer(mapping={'status':'unresolved','reason':'runtime rows unavailable'})
        with o.real_evaluation(2,pass_kind='real'):self.call()
        self.assertEqual(o.calls,0);self.assertEqual(self.finish(o)['status'],'unresolved')

    def test_original_exception_cleanup_and_writer_failure_are_distinct(self):
        o=self.observer()
        with self.assertRaisesRegex(RuntimeError,'original failure'):
            with o.real_evaluation(2,pass_kind='real'):raise RuntimeError('original failure')
        self.assertFalse(self.target._forward_pre_hooks);self.assertEqual(o.status,'failed')
        o=self.observer()
        with o.real_evaluation(2,pass_kind='real'):self.call()
        self.assertEqual(self.finish(o,RecordingStream(fail=True))['status'],'failed');self.assertFalse(self.target._forward_pre_hooks)

    def test_capture_reconstruction_failure_is_advisory_and_backend_exception_is_preserved(self):
        from unittest.mock import patch
        o=self.observer();o.mapping['groups'][0]['columns']=[9999];expected=self.call()
        with o.real_evaluation(2,pass_kind='real'):actual=self.call()
        self.assertTrue(torch.equal(actual,expected));self.assertEqual(o.status,'unresolved');self.assertFalse(self.target._forward_pre_hooks)
        sentinel=RuntimeError('original backend error');o=self.observer()
        with patch('comfy.ops.scaled_dot_product_attention',side_effect=sentinel):
            try:
                with o.real_evaluation(2,pass_kind='real'):self.call()
            except RuntimeError as error:self.assertIs(error,sentinel)
            else:self.fail('backend exception was swallowed')
        self.assertEqual(o.backend_calls,1);self.assertEqual(o.status,'failed');self.assertFalse(self.target._forward_pre_hooks)

    def test_source_pin_and_module_alias_refuse_before_hook(self):
        with self.assertRaisesRegex(ValueError,'source hashes'):self.observer(source_hashes={})
        self.model.alias=self.target
        with self.assertRaisesRegex(ValueError,'shared'):self.observer()
        self.assertFalse(self.target._forward_pre_hooks)

    def test_actual_prism_stream_serializes_private_versioned_metadata(self):
        o=self.observer()
        with o.real_evaluation(2,pass_kind='real'):self.call()
        with tempfile.TemporaryDirectory(prefix='attention-stream-') as tmp:
            session=Path(tmp)/self.identity['promptId'];stream=ACTUAL_STREAM(str(session),'stage1','picture-text-v1',{'kind':'picture-text-attention','promptId':self.identity['promptId']})
            record=self.finish(o,stream);stream.finish(True)
            self.assertEqual(record['status'],'captured');self.assertEqual(len(stream.files),1)
            file=Path(tmp)/record['artifact']['path'];self.assertTrue(file.is_file());self.assertEqual(hashlib.sha256(file.read_bytes()).hexdigest(),record['artifact']['sha256'])
            with SAFE_OPEN(str(file),framework='pt',device='cpu') as tensors:
                stored=json.loads(tensors.metadata()['attentionCapture']);self.assertEqual(stored['schema'],record['schema']);self.assertEqual(stored['identity'],self.identity);self.assertEqual(tuple(tensors.get_tensor('all_keys').shape),(1,1024,8))
            EXAMPLES.append(record)

class TokenMapping(unittest.TestCase):
    def test_actual_gemma4_repeated_occurrences_and_specials(self):
        value=mapping();self.assertEqual(value['status'],'resolved');self.assertFalse(set(value['groups'][0]['columns'])&set(value['groups'][1]['columns']));self.assertEqual(value['tokenizerClass'],'Gemma4UnifiedTokenizer')
        for prompt in [r'\(hzero\)', 'embedding:hzero','<|turn>hzero<turn|>']:
            self.assertEqual(mapping(prompt)['status'],'unresolved')
        self.assertEqual(mapping(witness=None)['status'],'unresolved')

    def test_changed_actual_rows_cannot_borrow_original_offsets(self):
        rows=ACTUAL_TOKENIZER.tokenize_with_weights(PROMPT,return_word_ids=True)['gemma4'][0];rows=list(rows);row=list(rows[-1]);row[0]+=1;rows[-1]=tuple(row)
        result=resolve_token_mapping(PROMPT,rows,BASE_TOKENIZER.encode(PROMPT,add_special_tokens=False),[{'text':'hzero','start':0,'end':5}],tokenizer_sha256=TOKENIZER_SHA256,key_rows=1024,connector_witness='cpu-fixture',special_ids=SPECIAL_IDS)
        self.assertEqual(result['status'],'unresolved')


def proof_suite(context):
    """Explicit runner seam for pinned class/tokenizer/writer dependencies; no downloads or hidden fallbacks."""
    required={'CrossAttention','ACTUAL_TOKENIZER','BASE_TOKENIZER','SPECIAL_IDS','ACTUAL_STREAM','SAFE_OPEN','MODULE_SHA','PARENT_PACK_SHA','EXAMPLES','hashlib','re','MODEL_MANAGEMENT','APPLY_ROTARY'}
    if not required.issubset(context):raise ValueError('CPU proof requires all pinned explicit dependencies')
    globals().update({key:context[key] for key in required})
    return unittest.defaultTestLoader.loadTestsFromModule(__import__(__name__))
