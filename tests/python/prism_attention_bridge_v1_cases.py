"""Actual installed classes, small random CPU parameters; no model weight files."""
import copy
import re
import types
import unittest
from unittest.mock import patch
import torch
from prism_attention_v1 import PictureTextObserver,PINNED_SOURCES,TOKENIZER_SHA256
from prism_attention_bridge_v1 import EncoderWitness,StageWitness,attention_guider_type,stamp

PROMPT='hzero sees hzero beside a coat.'

class SyntheticEncoder(torch.nn.Module):
    """Synthetic SDClip wrapper; transformer below is the actual pinned Gemma4 class."""
    def __init__(self, transformer):
        super().__init__();self.transformer=types.SimpleNamespace(model=transformer);self.net=transformer
        self.operations=torch.nn;self.mask_mutation=False;self.calls=0
    def encode_token_weights(self,rows):
        self.calls+=1
        ids=torch.tensor([[r[0] for r in batch] for batch in rows]);mask=(ids!=0).long()
        _,all_layers=self.net(ids,attention_mask=mask,intermediate_output='all',dtype=torch.float32)
        if self.mask_mutation:mask=mask.roll(1,dims=1)
        return all_layers,None,{'attention_mask':mask}

class RecordingStream:
    session_dir='/tmp/bridge-prompt';label='stage1';stream='picture-text-v1'
    def __init__(self):self.writes=[]
    def write(self,name,tensors,meta):
        self.writes.append((name,tensors,meta))
        return {'path':f'bridge-prompt/stage1/picture-text-v1/{name}.safetensors','sha256':'d'*64,'bytes':sum(t.numel()*t.element_size() for t in tensors.values()),'tensors':{k:{'shape':list(t.shape),'dtype':str(t.dtype).replace('torch.','')} for k,t in tensors.items()}}

class BridgeProof(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(941)
            config=Gemma4Config(vocab_size=262144,hidden_size=8,intermediate_size=16,num_hidden_layers=1,num_attention_heads=2,num_key_value_heads=2)
            config.head_dim=config.global_head_dim=4;config.hidden_size_per_layer_input=0;config.num_kv_shared_layers=0
            config.sliding_attention=[False];config.partial_rotary_factor=1;config.suppress_tokens=[]
            net=Gemma4Transformer(config,device='cpu',dtype=torch.float32,ops=COMFY_OPS)
            for p in net.parameters():p.data.uniform_(-0.1,0.1)
            cls.child=SyntheticEncoder(net).eval()
            # Real constructor and real projection, injecting only the small SDClip stand-in.
            cls.te=LTXAVTEModel(dtype_llama=torch.float32,device='cpu',dtype=torch.float32,text_projection_type='dual_linear',
                text_encoder_model=lambda **kwargs:cls.child,text_encoder_key='gemma4',video_projection_dim=8,audio_projection_dim=8)
            cls.te.execution_device=torch.device('cpu')
            cls.model=LTXAVModel(in_channels=8,audio_in_channels=128,cross_attention_dim=8,audio_cross_attention_dim=8,
                attention_head_dim=4,audio_attention_head_dim=4,num_attention_heads=2,audio_num_attention_heads=2,
                caption_channels=8,num_layers=1,caption_proj_before_connector=False,
                connector_attention_head_dim=4,connector_num_attention_heads=2,connector_num_layers=1,
                dtype=torch.float32,device='cpu',operations=torch.nn).eval()
            for p in cls.model.parameters():p.data.uniform_(-0.1,0.1)
        cls.tokens=ACTUAL_TOKENIZER.tokenize_with_weights(PROMPT,return_word_ids=True)
        cls.encoding=BASE_TOKENIZER.encode(PROMPT,add_special_tokens=False)
        cls.spans=[{'text':'hzero','start':m.start(),'end':m.end()} for m in re.finditer('hzero',PROMPT)]
        cls.x=torch.linspace(-.4,.4,48).reshape(1,8,1,2,3)
        cls.audio=torch.zeros(1,8,1,16)

    def encoding_witness(self,prompt=PROMPT,tokens=None):
        return EncoderWitness(prompt=prompt,tokens=tokens or self.tokens,tokenizer=BASE_TOKENIZER,spans=self.spans,special_ids=SPECIAL_IDS,tokenizer_sha256=TOKENIZER_SHA256)

    def encode(self,**kw):
        e=self.encoding_witness(**kw)
        with torch.no_grad(),e.observe(self.te,LTXAVTEModel,SyntheticEncoder):out=self.te.encode_token_weights(e.tokens)
        e.finish([[out[0],out[2]]],self.te)
        return e,out

    def stage(self,e,callback=0,capture=True):
        def factory(mapping,grid,evaluation,cb):
            return PictureTextObserver(self.model,CrossAttention,block_index=0,
                selection={'evaluationIndex':evaluation,'callbackIndex':cb,'queryGrid':grid['shape'],'gridOrder':grid['order'],'gridWitness':'executed-patchifier','queryRows':[0,3,5]},
                identity={'runId':'bridge-run','promptId':'bridge-prompt','samplerNode':'1010','stage':'stage1','passKind':'real'},
                mapping=mapping,source_hashes=PINNED_SOURCES,pack={'name':'cockpit-taps','sha256':PARENT_PACK_SHA,'parentPackSha256':None},observer_sha256=OBSERVER_SHA)
        return StageWitness(e,model=self.model,model_type=LTXAVModel,patchifier_type=SymmetricPatchifier,
            connector_type=Embeddings1DConnector,cross_attention_type=CrossAttention,block_index=0,callback_index=callback,
            identity={'runId':'bridge-run','promptId':'bridge-prompt','samplerNode':'1010','stage':'stage1'},source_hashes=BRIDGE_PINS,bridge_sha256=BRIDGE_SHA,observer_factory=factory if capture else None)

    def prepare(self,b,e):
        with torch.no_grad(),b.preprocess_scope():return self.model.preprocess_text_embeds(e.projected,unprocessed=True)

    def predict(self,processed,*,guide=None,mutate_context=False):
        # Exact installed input/context methods and target class; no giant full backbone.
        x,coords,extra=self.model._process_input([self.x,self.audio],guide,None)
        ctx,mask=self.model._prepare_context(processed,1,x)
        return self.model.transformer_blocks[0].attn2(x[0],context=ctx[0]+1 if mutate_context else ctx[0],transformer_options={})

    def clean(self):
        for obj,names in [(self.te,['encode_token_weights']),(self.child,['encode_token_weights']),
            (self.model,['_process_input','_prepare_context','preprocess_text_embeds']),(self.model.patchifier,['patchify'])]:
            for name in names:self.assertNotIn(name,obj.__dict__)
        self.assertFalse(self.model.transformer_blocks[0].attn2._forward_pre_hooks)
        self.assertFalse(self.model.video_embeddings_connector._forward_hooks)
        self.assertFalse(self.te.text_embedding_projection._forward_pre_hooks)

    def test_actual_encoder_connector_grid_callback_attention_bit_exact(self):
        with torch.no_grad():expected_encode=self.te.encode_token_weights(self.tokens)
        rng=torch.random.get_rng_state().clone();tokens=copy.deepcopy(self.tokens);e,out=self.encode()
        self.assertEqual(e.status,'witnessed',e.reason);self.assertTrue(torch.equal(out[0],expected_encode[0]));self.assertIs(e.result,out)
        self.assertEqual(tokens,self.tokens);self.assertTrue(torch.equal(rng,torch.random.get_rng_state()))
        b=self.stage(e);processed=self.prepare(b,e);self.assertEqual(b.status,'pending',b.reason)
        with torch.no_grad():expected=self.predict(processed)
        with torch.no_grad(),b.real_evaluation(0):actual=self.predict(processed)
        self.assertEqual(b.status,'pending',b.reason);self.assertTrue(torch.equal(expected,actual));self.assertTrue(torch.equal(rng,torch.random.get_rng_state()))
        stream=RecordingStream();b.callback(0,stream=stream);result=b.finish();self.assertEqual(result['status'],'witnessed',result)
        w=result['witness'];self.assertEqual(w['callback'],{'callbackIndex':0,'evaluationIndices':[0]});self.assertEqual(w['grid']['shape'],[1,2,3]);self.assertEqual(w['connector']['keyRows'],1024)
        self.assertNotEqual(w['mapping']['groups'][0]['columns'],w['mapping']['groups'][1]['columns']);self.assertEqual(len(stream.writes),1)
        self.assertEqual(w['capture']['actual']['keyRows'],1024);self.assertIsNone(b.context);self.clean();EXAMPLES.append(result)

    def test_encoder_mask_foreign_conditioning_schedule_transform_refuse(self):
        self.child.mask_mutation=True
        try:e,_=self.encode();self.assertEqual(e.status,'unresolved');self.assertIn('mask',e.reason)
        finally:self.child.mask_mutation=False
        for mode in ['clone','schedule','mutated','foreign','transformed']:
            e=self.encoding_witness(prompt=PROMPT+' altered' if mode=='foreign' else PROMPT)
            with torch.no_grad(),e.observe(self.te,LTXAVTEModel,SyntheticEncoder):out=self.te.encode_token_weights(self.tokens)
            cond=[[out[0],out[2]]]
            if mode=='clone':cond[0][0]=out[0].clone()
            if mode=='schedule':cond*=2
            if mode=='mutated':out[0].add_(1)
            if mode=='transformed':cond[0][1]={**out[2],'start_percent':.5}
            e.finish(cond,self.te);self.assertEqual(e.status,'unresolved',mode)
        self.clean()

    def test_encoder_duplicate_invocation_and_original_exception_cleanup(self):
        e=self.encoding_witness()
        with torch.no_grad(),e.observe(self.te,LTXAVTEModel,SyntheticEncoder):
            out=self.te.encode_token_weights(self.tokens);self.te.encode_token_weights(self.tokens)
        e.finish([[out[0],out[2]]],self.te);self.assertEqual(e.status,'unresolved')
        e=self.encoding_witness();error=RuntimeError('original failure')
        with self.assertRaisesRegex(RuntimeError,'original failure'):
            with e.observe(self.te,LTXAVTEModel,SyntheticEncoder):raise error
        self.clean()

    def test_connector_skipped_repeated_foreign_or_mutated_context_refuse(self):
        for mode in ['skipped','repeated','foreign','mutated','encoder-mutated']:
            e,_=self.encode();b=self.stage(e,capture=False)
            if mode=='skipped':processed=self.model.preprocess_text_embeds(e.projected,unprocessed=True)
            else:
                if mode=='encoder-mutated':e.projected.add_(1)
                processed=self.prepare(b,e)
                if mode=='repeated':self.prepare(b,e)
                if mode=='foreign':processed=processed+1
                if mode=='mutated':processed.add_(1)
            with torch.no_grad(),b.real_evaluation(0):self.predict(processed)
            b.callback(0);self.assertEqual(b.finish()['status'],'unresolved',mode);self.clean()

    def test_target_context_mismatch_and_nested_arms_not_attributed(self):
        e,_=self.encode();b=self.stage(e);processed=self.prepare(b,e)
        with torch.no_grad(),b.real_evaluation(0):self.predict(processed,mutate_context=True)
        b.callback(0,stream=RecordingStream());self.assertEqual(b.finish()['status'],'unresolved');self.clean()
        e,_=self.encode();b=self.stage(e);processed=self.prepare(b,e)
        with torch.no_grad(),b.real_evaluation(0):
            self.predict(processed)
            with b.arm('negative'):self.predict(processed+1)
        b.callback(0,stream=RecordingStream());self.assertEqual(b.finish()['status'],'witnessed',b.reason);self.assertEqual(b.target_calls,1);self.clean()

    def test_actual_euler_and_heun_callback_sequences_no_step_guess(self):
        for sampler,want in [(sample_euler,'witnessed'),(sample_heun,'unresolved')]:
            e,_=self.encode();b=self.stage(e,callback=1);processed=self.prepare(b,e);stream=RecordingStream();evaluations=[]
            def model(x,sigma,**kwargs):
                index=len(evaluations);evaluations.append(index)
                with torch.no_grad(),b.real_evaluation(index):self.predict(processed)
                return x*.25
            callbacks=[]
            def cb(info):callbacks.append((info['i'],list(b.evals)));b.callback(info['i'],stream=stream)
            x=torch.ones(1,2);sigmas=torch.tensor([1.,.5,.25,0.]);rng=torch.random.get_rng_state().clone()
            result=sampler(model,x.clone(),sigmas,callback=cb,disable=True)
            baseline=sampler(lambda x,sigma,**kwargs:x*.25,x.clone(),sigmas,disable=True)
            self.assertTrue(torch.equal(result,baseline));self.assertTrue(torch.equal(rng,torch.random.get_rng_state()));self.assertEqual(b.finish()['status'],want,callbacks)
            self.assertEqual(callbacks[1][1],[1] if sampler==sample_euler else [1,2]);self.clean()

    def test_missing_reordered_duplicate_callback_and_multiple_target_refuse(self):
        for mode in ['missing','reordered','duplicate','target-twice','two-evaluations','repeated-eval']:
            e,_=self.encode();b=self.stage(e,capture=False);processed=self.prepare(b,e)
            with torch.no_grad(),b.real_evaluation(0):
                self.predict(processed)
                if mode=='target-twice':self.predict(processed)
            if mode in ('two-evaluations','repeated-eval'):
                with torch.no_grad(),b.real_evaluation(0 if mode=='repeated-eval' else 1):self.predict(processed)
            if mode!='missing':b.callback(1 if mode=='reordered' else 0)
            if mode=='duplicate':b.callback(0)
            self.assertEqual(b.finish()['status'],'unresolved',mode);self.clean()

    def test_actual_patchifier_order_mutation_and_guide_refusal(self):
        e,_=self.encode();b=self.stage(e,capture=False);processed=self.prepare(b,e)
        # Existing source class remains exact; corrupt its actual coordinates via get_latent_coords seam.
        original=self.model.patchifier.get_latent_coords
        def reversed_coords(*args,**kw):return original(*args,**kw).flip(2)
        with patch.object(self.model.patchifier,'get_latent_coords',side_effect=reversed_coords):
            with torch.no_grad(),b.real_evaluation(0):self.predict(processed)
        b.callback(0);self.assertEqual(b.finish()['status'],'unresolved');self.assertIn('coordinates',b.reason);self.clean()
        e,_=self.encode();b=self.stage(e,capture=False);processed=self.prepare(b,e)
        with torch.no_grad(),b.real_evaluation(0):self.predict(processed,guide=torch.empty(1,3,0,2))
        b.callback(0);self.assertEqual(b.finish()['status'],'unresolved');self.assertIn('guide',b.reason);self.clean()

    def test_capture_budget_failure_is_advisory_and_original_error_propagates(self):
        e,_=self.encode();b=self.stage(e);processed=self.prepare(b,e);factory=b.observer_factory
        def capped(*a):o=factory(*a);o.max_bytes=1;return o
        b.observer_factory=capped
        with torch.no_grad():baseline=self.predict(processed)
        with torch.no_grad(),b.real_evaluation(0):actual=self.predict(processed)
        self.assertTrue(torch.equal(actual,baseline));b.callback(0,stream=RecordingStream());self.assertEqual(b.finish()['status'],'unresolved');self.clean()
        e,_=self.encode();b=self.stage(e,capture=False)
        with self.assertRaisesRegex(RuntimeError,'model error'):
            with b.real_evaluation(0):raise RuntimeError('model error')
        self.assertEqual(b.finish()['status'],'unresolved');self.clean()

    def test_foreign_method_and_hook_setup_remain_advisory(self):
        e,_=self.encode();b=self.stage(e,capture=False);processed=self.prepare(b,e)
        original=self.model._process_input
        with patch.object(self.model,'_process_input',side_effect=original):
            with torch.no_grad(),b.real_evaluation(0):actual=self.predict(processed)
        self.assertEqual(b.finish()['status'],'unresolved');self.assertTrue(torch.isfinite(actual).all());self.clean()
        e,_=self.encode();b=self.stage(e,capture=False)
        h=self.model.video_embeddings_connector.register_forward_hook(lambda m,a,o:(o[0].flip(1),o[1]))
        try:self.prepare(b,e)
        finally:h.remove()
        self.assertEqual(b.finish()['status'],'unresolved');self.assertIn('hooks',b.reason);self.clean()
        e=self.encoding_witness();original=self.te.encode_token_weights
        with patch.object(self.te,'encode_token_weights',side_effect=original):
            with torch.no_grad(),e.observe(self.te,LTXAVTEModel,SyntheticEncoder):out=self.te.encode_token_weights(self.tokens)
        self.assertEqual(e.status,'unresolved');self.assertTrue(torch.isfinite(out[0]).all());self.clean()

    def test_actual_tokenizer_config_drift_and_multi_batch_refuse(self):
        tokenizer=BASE_TOKENIZER.__class__.from_str(BASE_TOKENIZER.to_str());tokenizer.add_tokens(['altered-special'])
        with self.assertRaisesRegex(ValueError,'tokenizer configuration'):
            EncoderWitness(prompt=PROMPT,tokens=self.tokens,tokenizer=tokenizer,spans=self.spans,special_ids=SPECIAL_IDS,tokenizer_sha256=TOKENIZER_SHA256)
        tokens={'gemma4':self.tokens['gemma4']*2};e,out=self.encode(tokens=tokens)
        self.assertEqual(e.status,'unresolved');self.assertEqual(out[0].shape[0],2);self.clean()

    def test_sidecar_sample_wrapper_preserves_positional_callback_seed_and_exception(self):
        e,_=self.encode();b=self.stage(e);stream=RecordingStream();fixture=self
        class SyntheticSamplerBase:
            def sample(owner,noise,latent_image,sampler,sigmas,denoise_mask=None,callback=None,disable_pbar=False,seed=None):
                fixture.assertIs(noise,fixture.x);fixture.assertEqual(seed,424242)
                processed=fixture.model.preprocess_text_embeds(e.projected,unprocessed=True)
                with torch.no_grad(),b.real_evaluation(0):out=fixture.predict(processed)
                fixture.assertEqual(callback(0,out,noise,1),'same-return');return out
        cls=attention_guider_type(SyntheticSamplerBase,parent_pack_sha256=PARENT_PACK_SHA);g=cls();g.picture_text_witness=b;g.picture_text_stream=stream
        callback_args=[]
        def callback(*args):callback_args.append(args);return 'same-return'
        with torch.no_grad():out=g.sample(self.x,None,None,torch.tensor([1.,0.]),None,callback,False,424242)
        self.assertIs(callback_args[0][1],out);self.assertIs(callback_args[0][2],self.x);self.assertEqual(g.picture_text_result['status'],'witnessed',b.reason);self.clean()
        e,_=self.encode();b=self.stage(e)
        class FailingBase:
            def sample(owner,*args,**kwargs):raise RuntimeError('original sampler interruption')
        g=attention_guider_type(FailingBase,parent_pack_sha256=PARENT_PACK_SHA)();g.picture_text_witness=b
        with self.assertRaisesRegex(RuntimeError,'original sampler interruption'):g.sample(None,None,None,None)
        self.assertEqual(g.picture_text_result['status'],'unresolved');self.clean()
        g=attention_guider_type(SyntheticSamplerBase,parent_pack_sha256=PARENT_PACK_SHA)()
        # No bridge uses the exact existing owner, including positional callback forwarding.
        with torch.no_grad():out=g.sample(self.x,None,None,torch.tensor([1.,0.]),None,callback,False,424242)
        self.assertIs(callback_args[-1][1],out);self.assertFalse(hasattr(g,'picture_text_result'));self.clean()

    def test_existing_prism_predict_owner_separates_arm_actual_eval_and_return(self):
        e,_=self.encode();b=self.stage(e);processed=self.prepare(b,e)
        cls=attention_guider_type(ACTUAL_OBSERVING_GUIDER,parent_pack_sha256=PARENT_PACK_SHA);g=cls.__new__(cls)
        g._streams={};g._eval=0;g.real_pass='alone';g.picture_text_witness=b;g.arms=('negative',)
        g.fixture_predict=lambda:self.predict(processed)
        g.fixture_arm=lambda:self.predict(processed+1)
        g.inner_model=g.fixture_arm;g.conds={'positive':[1],'negative':[2]};g.cfg=1.0
        g._observe=lambda *args:[g._run_arm(arm,None,None,{},None) for arm in g.arms]
        g._assert_untouched=lambda real,real_host,x,x_host,rng:self.assertTrue(torch.equal(real,real_host))
        g._batched_real=lambda *a:(_ for _ in ()).throw(AssertionError('break-test not requested'))
        with torch.no_grad():baseline=g.fixture_predict();actual=g.predict_noise(self.x,torch.tensor([1.]))
        self.assertTrue(torch.equal(actual,baseline));self.assertEqual(g._eval,1);self.assertEqual(b.evals,[0]);self.assertEqual(b.target_calls,1)
        b.callback(0,stream=RecordingStream());self.assertEqual(b.finish()['status'],'witnessed',b.reason);self.clean()


def proof_suite(context):
    globals().update(context)
    return unittest.defaultTestLoader.loadTestsFromTestCase(BridgeProof)
