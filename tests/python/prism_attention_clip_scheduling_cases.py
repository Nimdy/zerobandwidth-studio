"""Pinned CLIP/SDClip/Gemma4/LTX methods; artificial CPU weights and residency.

No CLIP constructor/model load or production cache is exercised. The Gemma4
multimodal wrapper contains only its actual text transformer, injected below.
"""
import copy
import contextlib
import re
import types
import unittest
from unittest.mock import patch
import torch
from prism_attention_bridge_v1 import EncoderWitness, stamp
from prism_attention_v1 import TOKENIZER_SHA256

PROMPT = 'hzero sees hzero beside a coat.'

class FixtureHooks:
    """Schedule data/reset seam only: does not simulate actual weight patching."""
    def __init__(self, ranges):
        self.hook = types.SimpleNamespace(hook_keyframe=types.SimpleNamespace(_current_keyframe=None))
        self.ranges = list(ranges)
        self.frames = [object() for _ in ranges]
        self.resets = 0
    def get_hooks_for_clip_schedule(self):
        return [(interval, [(self.hook, frame)]) for interval, frame in zip(self.ranges, self.frames)]
    def reset(self):
        self.resets += 1
        self.hook.hook_keyframe._current_keyframe = None

class FixturePatcher:
    load_device = torch.device('cpu')
    def __init__(self, hooks=None): self.forced_hooks, self.patches = hooks, []
    def patch_hooks(self, hooks):
        self.patches.append(None if hooks is None else hooks.hook.hook_keyframe._current_keyframe)

class ClipSchedulingProof(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(941)
            cfg = Gemma4Config(vocab_size=262144, hidden_size=8, intermediate_size=16,
                num_hidden_layers=1, num_attention_heads=2, num_key_value_heads=2)
            cfg.head_dim = cfg.global_head_dim = 4
            cfg.hidden_size_per_layer_input = cfg.num_kv_shared_layers = 0
            cfg.sliding_attention = [False]; cfg.partial_rotary_factor = 1
            cfg.suppress_tokens = []
            # Actual BaseLlama methods via actual Gemma4UnifiedBase. Only constructor
            # data/weights are injected; no synthetic encode/forward function.
            wrapper = Gemma4UnifiedBase()
            wrapper.model = Gemma4Transformer(cfg, device='cpu', dtype=torch.float32, ops=COMFY_OPS)
            wrapper.num_layers = 1; wrapper.dtype = torch.float32
            cls.child_type = gemma4_text_encoder_model(lambda *_args, **_kw: wrapper)
            cls.child = cls.child_type(device='cpu', dtype=torch.float32).eval()
            cls.te = LTXAVTEModel(dtype_llama=torch.float32, device='cpu', dtype=torch.float32,
                text_projection_type='dual_linear', text_encoder_model=lambda **_kw: cls.child,
                text_encoder_key='gemma4', video_projection_dim=8, audio_projection_dim=8)
            # Every parameter AND floating buffer receives explicit finite fixture
            # values, including Gemma4's otherwise uninitialized layer_scalar.
            for value in list(cls.te.parameters()) + list(cls.te.buffers()):
                if value.is_floating_point(): value.data.uniform_(-.1, .1)
        cls.tokens = ACTUAL_TOKENIZER.tokenize_with_weights(PROMPT, return_word_ids=True)
        cls.spans = [{'text':m.group(), 'start':m.start(), 'end':m.end()} for m in re.finditer('hzero', PROMPT)]

    def make_clip(self, hooks=None, scheduled=False):
        clip = ACTUAL_CLIP(no_init=True)
        clip.cond_stage_model = self.te; clip.tokenizer = ACTUAL_TOKENIZER
        clip.patcher = FixturePatcher(hooks); clip.layer_idx = None
        clip.use_clip_schedule = scheduled; clip.tokenizer_options = {}
        clip.apply_hooks_to_conds = None
        return clip

    def witness(self, prompt=PROMPT, tokens=None, spans=None):
        return EncoderWitness(prompt=prompt, tokens=self.tokens if tokens is None else tokens,
            tokenizer=BASE_TOKENIZER, spans=self.spans if spans is None else spans,
            special_ids=SPECIAL_IDS, tokenizer_sha256=TOKENIZER_SHA256)

    @contextlib.contextmanager
    def residency(self, clip):
        loads=[]
        def load(patchers, **kw):
            self.assertEqual(patchers, [clip.patcher]); self.assertEqual(clip.patcher.load_device.type, 'cpu')
            self.assertEqual(set(kw), {'memory_required'})
            self.assertGreater(kw['memory_required'], 0)
            loads.append(kw['memory_required'])
        with patch.object(MODEL_MANAGEMENT, 'load_models_gpu', side_effect=load): yield loads

    def encode(self, clip=None, *, witness=True, prompt=PROMPT, tokens=None, spans=None, **kw):
        clip = self.make_clip() if clip is None else clip
        tokens = self.tokens if tokens is None else tokens
        e = self.witness(prompt, tokens, spans) if witness else None
        rng = torch.random.get_rng_state().clone(); before = copy.deepcopy(tokens)
        with self.residency(clip) as loads, torch.no_grad():
            with e.observe(self.te, LTXAVTEModel, self.child_type) if e else contextlib.nullcontext():
                result = clip.encode_from_tokens_scheduled(tokens, show_pbar=False, **kw)
        if e:
            identity = (id(result), [(id(pair), id(pair[0]), id(pair[1])) for pair in result])
            e.finish(result, self.te)
            self.assertEqual(identity, (id(result), [(id(pair), id(pair[0]), id(pair[1])) for pair in result]))
        self.assertTrue(torch.equal(rng, torch.random.get_rng_state())); self.assertEqual(tokens, before)
        self.assertEqual(len(loads), 1)
        self.assertNotIn('encode_token_weights', self.te.__dict__)
        self.assertNotIn('encode_token_weights', self.child.__dict__)
        self.assertFalse(self.te.text_embedding_projection._forward_pre_hooks)
        self.assertEqual(self.te.execution_device, torch.device('cpu'))
        return e, result, clip

    def equivalent(self, a, b):
        self.assertEqual(len(a),len(b))
        for left,right in zip(a,b):
            self.assertTrue(torch.equal(left[0],right[0])); self.assertTrue(torch.isfinite(left[0]).all())
            self.assertEqual(left[1],right[1])

    def test_actual_clip_and_sdclip_chain_token_rows_return_input_rng(self):
        clip = self.make_clip()
        self.assertIs(self.child_type.encode_token_weights, SDClipModel.encode_token_weights)
        self.assertIs(self.child_type.forward, SDClipModel.forward)
        self.assertIs(type(self.child.transformer), Gemma4UnifiedBase)
        tokens = clip.tokenize(PROMPT, return_word_ids=True)
        self.assertEqual(tokens,self.tokens)
        _,expected,_ = self.encode(clip,witness=False)
        e,result,_ = self.encode(clip,tokens=tokens)
        self.equivalent(expected,result); self.assertEqual(e.status,'witnessed',e.reason)
        self.assertIs(result[0][0],e.result[0]); self.assertIs(result[0][1]['pooled_output'],e.result[1])
        self.assertEqual(set(result[0][1]), {'pooled_output','unprocessed_ltxav_embeds'})
        self.assertEqual(e.ticket['mapping']['tokenizerClass'],'Gemma4UnifiedTokenizer')
        self.assertNotEqual(e.ticket['mapping']['groups'][0]['columns'],e.ticket['mapping']['groups'][1]['columns'])
        trimmed = [r[0] for r in tokens['gemma4'][0] if r[0] != 0]
        self.assertEqual(e.ticket['mapping']['executedTokenIds'],trimmed)
        EXAMPLES.append({'kind':'actual-clip-unscheduled','source':CLIP_CLASS_SOURCE_SHA,
            'conditioning':stamp(result[0][0]),'ticket':e.ticket,'residency':'fixture-no-op'})

    def test_forced_hooks_only_run_with_enabled_schedule(self):
        for hooks,enabled in [(None,True),(FixtureHooks([(0.,1.)]),False)]:
            clip=self.make_clip(hooks,enabled); e,result,_=self.encode(clip)
            self.assertEqual(e.status,'witnessed',e.reason)
            self.assertTrue(result[0][1]['unprocessed_ltxav_embeds'])
            self.assertEqual(clip.patcher.patches,[])
            if hooks:self.assertEqual(hooks.resets,0)

    def test_actual_multiple_schedule_outputs_preserved_but_unresolved(self):
        ranges=[(0.,.5),(.5,1.)]
        _,expected,_=self.encode(self.make_clip(FixtureHooks(ranges),True),witness=False)
        hooks=FixtureHooks(ranges);clip=self.make_clip(hooks,True)
        e,result,_=self.encode(clip)
        self.equivalent(expected,result);self.assertEqual(e.status,'unresolved')
        self.assertEqual([(p[1]['clip_start_percent'],p[1]['clip_end_percent']) for p in result],ranges)
        self.assertTrue(all('unprocessed_ltxav_embeds' not in p[1] for p in result))
        self.assertEqual(hooks.resets,2);self.assertEqual(clip.patcher.patches,[None,*hooks.frames])
        self.assertIsNone(hooks.hook.hook_keyframe._current_keyframe)

    def test_actual_single_schedule_and_add_dict_remain_unresolved(self):
        # Even one actual scheduled encode loses the TE provenance metadata.
        e,result,_=self.encode(self.make_clip(FixtureHooks([(0.,1.)]),True))
        self.assertEqual(e.outer_calls,1);self.assertEqual(e.status,'unresolved')
        self.assertNotIn('unprocessed_ltxav_embeds',result[0][1])
        for metadata in [{'start_percent':.2},{'end_percent':.8},{'unprocessed_ltxav_embeds':False}]:
            before=dict(metadata)
            e,result,_=self.encode(add_dict=metadata)
            self.assertEqual(metadata,before);self.assertEqual(e.status,'unresolved')
            for key,value in metadata.items():self.assertEqual(result[0][1][key],value)
        clip=self.make_clip();marker=object();clip.apply_hooks_to_conds=marker
        e,result,_=self.encode(clip)
        self.assertIs(result[0][1]['hooks'],marker);self.assertEqual(e.status,'unresolved')

    def test_schedule_bounds_keep_touching_ranges_and_empty_output(self):
        ranges=[(0.,.25),(.25,.5),(.5,.75),(.75,1.)]
        for bounds,want in [({'start_percent':.5,'end_percent':.5},[(.25,.5),(.5,.75)]),
                            ({'start_percent':2.},[])]:
            hooks=FixtureHooks(ranges);e,result,clip=self.encode(self.make_clip(hooks,True),add_dict=bounds)
            self.assertEqual([(x[1]['clip_start_percent'],x[1]['clip_end_percent']) for x in result],want)
            self.assertEqual(e.status,'unresolved');self.assertEqual(len(clip.patcher.patches),1+len(want))
            self.assertEqual(hooks.resets,2)

    def test_unprojected_and_layer_options_follow_original_reset(self):
        clip=self.make_clip();clip.layer_idx=-1
        e,result,_=self.encode(clip,unprojected=True)
        self.assertEqual(e.status,'witnessed',e.reason)
        self.assertFalse(self.child.return_projected_pooled)
        self.assertEqual(self.child.layer,'all')
        _,again,_=self.encode(clip,unprojected=False)
        self.assertTrue(self.child.return_projected_pooled)
        self.equivalent(result,again)

    def test_cached_conditioning_is_not_a_newly_observed_encode(self):
        old,conditioning,_=self.encode();old_ticket=copy.deepcopy(old.ticket)
        new=self.witness();rng=torch.random.get_rng_state().clone()
        # Emulates node-cache retrieval only: actual Comfy executor cache is not loaded.
        with patch.object(MODEL_MANAGEMENT,'load_models_gpu',side_effect=AssertionError('cache must not encode')):
            new.finish(conditioning,self.te)
        self.assertEqual(new.status,'unresolved');self.assertEqual(new.outer_calls,0)
        self.assertEqual(old.ticket,old_ticket);self.assertTrue(torch.equal(rng,torch.random.get_rng_state()))
        foreign=self.witness(prompt=PROMPT+' changed')
        foreign.finish(conditioning,self.te);self.assertEqual(foreign.status,'unresolved')
        EXAMPLES.append({'kind':'cache-hit-without-new-encode','freshWitness':new.status,
            'originalTicketRetained':old.ticket==old_ticket,'cacheOwner':'fixture-dictionary-only'})

    def test_foreign_clone_or_changed_conditioning_is_not_adopted(self):
        for mode in ['clone','changed','foreign-source']:
            clip=self.make_clip();e=self.witness(prompt=PROMPT+' different' if mode=='foreign-source' else PROMPT)
            with self.residency(clip),torch.no_grad(),e.observe(self.te,LTXAVTEModel,self.child_type):
                result=clip.encode_from_tokens_scheduled(self.tokens,show_pbar=False)
            if mode=='clone':result[0][0]=result[0][0].clone()
            if mode=='changed':result[0][0].add_(1)
            e.finish(result,self.te);self.assertEqual(e.status,'unresolved',mode)

    def test_actual_tokenizer_unsupported_and_weighted_rows_never_gain_mapping(self):
        for prompt in [r'\(hzero\)','embedding:hzero','<|turn>hzero<turn|>']:
            tokens=self.make_clip().tokenize(prompt,return_word_ids=True)
            start=prompt.index('hzero');spans=[{'text':'hzero','start':start,'end':start+5}]
            e,result,_=self.encode(prompt=prompt,tokens=tokens,spans=spans)
            self.assertEqual(e.status,'unresolved',prompt);self.assertTrue(torch.isfinite(result[0][0]).all())
        # Inspect actual executed weighted rows without asking synthetic weight code
        # to manufacture agreement. Original SDClip behavior (including its error
        # if a 4D all-layer weight path is unsupported) must survive observation.
        tokens=copy.deepcopy(self.tokens)
        row=next(i for i,r in enumerate(tokens['gemma4'][0]) if r[0] not in (0,2))
        entry=list(tokens['gemma4'][0][row]);entry[1]=1.2;tokens['gemma4'][0][row]=tuple(entry)
        outcomes=[]
        for observe in (False,True):
            try:e,result,_=self.encode(tokens=tokens,witness=observe);outcomes.append(('return',stamp(result[0][0])))
            except Exception as error:outcomes.append((type(error).__name__,str(error)))
        self.assertEqual(outcomes[0],outcomes[1])
        if outcomes[0][0]=='return':self.assertEqual(e.status,'unresolved')
        EXAMPLES.append({'kind':'actual-weighted-row-behavior','outcome':outcomes[0],
            'observedMatchesOriginal':outcomes[0]==outcomes[1]})

    def test_actual_sdclip_multiple_batches_remain_unresolved(self):
        tokens={'gemma4':copy.deepcopy(self.tokens['gemma4'])*2}
        _,baseline,_=self.encode(tokens=tokens,witness=False)
        e,result,_=self.encode(tokens=tokens)
        self.equivalent(baseline,result);self.assertEqual(e.status,'unresolved')
        self.assertIn('one bounded token batch',e.reason)
        # Real SDClip concatenates sections into one output's sequence axis,
        # unlike the previous direct-transformer fixture's synthetic batch axis.
        self.assertEqual(result[0][0].shape[0],1)

    def test_original_schedule_interruption_preserves_exception_and_cleanup(self):
        error=RuntimeError('fixture original interruption')
        states=[]
        for observe in (False,True):
            hooks=FixtureHooks([(0.,.5),(.5,1.)]);clip=self.make_clip(hooks,True)
            e=self.witness() if observe else None
            rng=torch.random.get_rng_state().clone();before=copy.deepcopy(self.tokens)
            with self.residency(clip),torch.no_grad(),patch.object(MODEL_MANAGEMENT,'throw_exception_if_processing_interrupted',side_effect=error):
                with self.assertRaises(RuntimeError) as thrown:
                    with e.observe(self.te,LTXAVTEModel,self.child_type) if e else contextlib.nullcontext():
                        clip.encode_from_tokens_scheduled(self.tokens,show_pbar=False)
            self.assertIs(thrown.exception,error)
            states.append((hooks.resets,len(clip.patcher.patches),hooks.hook.hook_keyframe._current_keyframe is hooks.frames[0]))
            self.assertEqual(self.tokens,before);self.assertTrue(torch.equal(rng,torch.random.get_rng_state()))
            self.assertNotIn('encode_token_weights',self.te.__dict__);self.assertNotIn('encode_token_weights',self.child.__dict__)
            self.assertFalse(self.te.text_embedding_projection._forward_pre_hooks)
            if e:self.assertEqual(e.status,'unresolved')
        # Pinned CLIP itself has no finally-reset here. Do not rewrite its behavior.
        self.assertEqual(states,[(1,2,True),(1,2,True)])


def proof_suite(context):
    globals().update(context)
    return unittest.defaultTestLoader.loadTestsFromTestCase(ClipSchedulingProof)
