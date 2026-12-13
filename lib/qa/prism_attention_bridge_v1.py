"""Research-only closed provenance bridge for a future versioned Prism pack.

No node registration or live import. All tensor facts come from scoped calls on
explicit instances. Unknown provenance never changes the original return value.
"""
import contextlib
import contextvars
import copy
import hashlib
import math
import re
from tokenizers import Tokenizer
import weakref
import torch
from prism_attention_v1 import resolve_token_mapping, TOKENIZER_SHA256

SCHEMA = 'cockpit-picture-text-witness/v1'
BRIDGE_PINNED_SOURCES = {'comfy/ldm/lightricks/av_model.py': '3c3aeb34dea40e333f77bf30e29b5d7ed0ff04ebb7cd2eba1f22903597d7c0f2', 'comfy/ldm/lightricks/embeddings_connector.py': '5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af', 'comfy/ldm/lightricks/model.py': 'f0292be2a39491d411ad3cf4b58cebd87e62bf2568aafa35814b954828733718', 'comfy/ldm/lightricks/symmetric_patchifier.py': 'e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633', 'comfy/ldm/modules/attention.py': 'e427364dbbca564ae04b035d31363b609b8239bf19a99fb7bec0fccf878880ce', 'comfy/text_encoders/lt.py': '3dafb59e756cd9d4c51614d7f476de92348ac2ef308c1249f8e1c6f76a12f871', 'comfy/sd1_clip.py': 'cada45bf2cd1e2e20d24a46b959d86fc9f5529953456bb21471735f036e2dc70', 'comfy/text_encoders/gemma4.py': 'cdf42ff35f93a9a651ec4dcb2d6377abfef2825513a047a0d40c4c889ba9228a', 'comfy/model_base.py': '8a66ec5d6e441303f4a3c22b40d9c4f0d94e2edcdc97d073d1b1cea04c9f3de9', 'comfy/samplers.py': 'a768a33b296c08055925f176e60e004a6f33fa95ecee3df6dd5583dccbc87a88', 'comfy/k_diffusion/sampling.py': 'c9ded1a8a86a8b28325f9f47fbf5ea0a8a13b03016cc03634cbb939c4a352c39', 'comfy/sd.py': '35ce040db161945c4a3f41bc435c30922b3bad7143f996896fbe5293c99d4f31'}
TOKENIZER_SERIALIZATION_SHA256 = 'bca34862f49c6a63155300a313b0d3f901ad1c16d619d19c2677ba963449085d'
PARENT_PRISM_PACK_SHA256 = '3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8'
MAX_CONTEXT_BYTES = 16 * 1024 * 1024
_CURRENT = contextvars.ContextVar('picture_text_bridge_scope', default=None)
_OWNERS = weakref.WeakKeyDictionary()


def need(value, reason):
    if not value: raise ValueError(reason)


def stamp(t):
    need(isinstance(t, torch.Tensor) and t.layout == torch.strided, 'not a dense tensor')
    need(t.numel() * t.element_size() <= MAX_CONTEXT_BYTES, 'witness tensor byte cap exceeded')
    raw = t.detach().to('cpu').contiguous().view(torch.uint8).numpy().tobytes()
    return {'shape': list(t.shape), 'dtype': str(t.dtype).replace('torch.', ''), 'sha256': hashlib.sha256(raw).hexdigest()}


def same(a, b):
    need(isinstance(a, torch.Tensor) and isinstance(b, torch.Tensor), 'tensor lineage unavailable')
    need(a.shape == b.shape, 'tensor lineage shape changed')
    need(a.numel() * max(a.element_size(), b.element_size()) <= MAX_CONTEXT_BYTES, 'lineage byte cap exceeded')
    need(torch.equal(a, b.to(device=a.device, dtype=a.dtype)), 'tensor lineage bytes changed')


def unmodified_tree(module):
    for child in module.modules():
        need(not child._forward_pre_hooks and not child._forward_hooks and 'forward' not in child.__dict__, 'pre-existing module hooks/forward override are unresolved')


@contextlib.contextmanager
def method_scope(obj, name, cls, wrapper):
    """Pin the original method, refuse another owner, restore the exact instance."""
    original = getattr(obj, name)
    need(getattr(original, '__func__', None) is getattr(cls, name), 'method implementation differs: ' + name)
    owners = _OWNERS.setdefault(obj, {})
    need(name not in owners and name not in obj.__dict__, 'method already has a scoped owner: ' + name)
    def call(*args, **kwargs): return wrapper(original, *args, **kwargs)
    owners[name] = call
    setattr(obj, name, call)
    try: yield
    finally:
        if getattr(obj, name) is call: delattr(obj, name)
        if owners.get(name) is call: del owners[name]
        if not owners: _OWNERS.pop(obj, None)


class EncoderWitness:
    """Observe one real LTXAVTEModel encode; no re-encode or conditioning rewrite."""
    def __init__(self, *, prompt, tokens, tokenizer, spans, special_ids, tokenizer_sha256):
        need(type(tokenizer) is Tokenizer and hashlib.sha256(tokenizer.to_str().encode()).hexdigest() == TOKENIZER_SERIALIZATION_SHA256, 'actual tokenizer configuration differs')
        need(tokenizer_sha256 == TOKENIZER_SHA256, 'tokenizer bytes not pinned')
        self.prompt, self.tokens = prompt, copy.deepcopy(tokens)
        self.encoding, self.spans, self.special_ids = tokenizer.encode(prompt, add_special_tokens=False), copy.deepcopy(spans), special_ids
        self.tokenizer_sha256 = tokenizer_sha256
        self.status, self.reason, self.ticket = 'pending', None, None
        self.outer_calls = self.child_calls = self.projection_calls = 0
        self.mask = self.projected = None
        self.raw_shape = self.projection_shape = None
        self.result = None

    def refuse(self, error): self.status, self.reason, self.ticket = 'unresolved', str(error), None

    def check(self, action):
        if self.status != 'pending': return
        try: action()
        except Exception as error: self.refuse(error)

    @contextlib.contextmanager
    def observe(self, te, te_type, child_type):
        def child(original, rows, *args, **kwargs):
            out = original(rows, *args, **kwargs)
            def inspect():
                self.child_calls += 1
                need(self.child_calls == 1 and rows == self.tokens[te.text_encoder_key], 'multiple or foreign token batches')
                need(len(rows) == 1 and len(rows[0]) <= 4096, 'only one bounded token batch is witnessed')
                self.raw_shape = list(out[0].shape)
                need(len(self.raw_shape) == 4 and self.raw_shape[0] == 1 and self.raw_shape[2] == len(rows[0]), 'encoder token axis unresolved')
                mask = out[2]['attention_mask']
                need(mask.shape == (1, len(rows[0])), 'actual encoder attention mask missing')
                self.mask = mask.detach().to('cpu').clone()
                expected = torch.tensor([[0 if row[0] == 0 else 1 for row in rows[0]]], dtype=mask.dtype)
                need(torch.equal(self.mask, expected), 'actual encoder mask differs from executed token rows')
            self.check(inspect)
            return out
        def projection(module, args):
            def inspect():
                self.projection_calls += 1
                self.projection_shape = list(args[0].shape)
                need(self.mask is not None and self.projection_calls == 1, 'projection has no unique encoder witness')
                axis = 2 if te.text_projection_type == 'dual_linear' else 1
                need(args[0].shape[0] == 1 and args[0].shape[axis] == int(self.mask.sum()), 'projection did not receive exactly the unpadded rows')
            self.check(inspect)
        def outer(original, tokens, *args, **kwargs):
            out = original(tokens, *args, **kwargs)
            def inspect():
                self.outer_calls += 1
                need(tokens == self.tokens and self.outer_calls == 1, 'scheduled, repeated or foreign encoding')
                need(not te.compat_mode and te.text_projection_type in ('single_linear', 'dual_linear'), 'unsupported encoder projection mode')
                need(self.mask is not None and out[2] == {'unprocessed_ltxav_embeds': True}, 'unprocessed conditioning provenance missing')
                need(out[0].ndim == 3 and out[0].shape[:2] == (1, int(self.mask.sum())), 'projected encoder rows differ')
                self.projected, self.result = out[0], out
                self.projected_stamp = stamp(out[0])
            self.check(inspect)
            return out
        stack = contextlib.ExitStack()
        try:
            unmodified_tree(te.text_embedding_projection)
            stack.enter_context(method_scope(te.gemma3_12b, 'encode_token_weights', child_type, child))
            stack.enter_context(method_scope(te, 'encode_token_weights', te_type, outer))
            h = te.text_embedding_projection.register_forward_pre_hook(projection); stack.callback(h.remove)
        except Exception as error:
            stack.close(); self.refuse(error); yield self; return
        try: yield self
        except BaseException:
            self.refuse('original encode raised'); raise
        finally: stack.close()

    def finish(self, conditioning, te):
        def inspect():
            need(self.status == 'pending' and self.outer_calls == self.child_calls == self.projection_calls == 1, 'encoding was not uniquely observed')
            need(isinstance(conditioning, list) and len(conditioning) == 1, 'multiple scheduled conditionings unsupported')
            need(conditioning[0][0] is self.projected, 'conditioning is not the observed encoder result')
            need(conditioning[0][1].get('unprocessed_ltxav_embeds') is True, 'conditioning lost unprocessed flag')
            need(set(conditioning[0][1]) <= {'unprocessed_ltxav_embeds', 'pooled_output'}, 'conditioning schedules, hooks or transforms unsupported')
            need(stamp(self.projected) == self.projected_stamp, 'conditioning changed after encode')
            rows = self.tokens[te.text_encoder_key][0]
            preliminary = resolve_token_mapping(self.prompt, rows, self.encoding, self.spans, tokenizer_sha256=self.tokenizer_sha256,
                key_rows=len(rows) - int((self.mask == 0).sum()), connector_witness='executed-position-preserved', special_ids=self.special_ids)
            need(preliminary['status'] == 'resolved', 'token offsets do not describe actual executed rows')
            self.ticket = {'encoder': {'rawShape': self.raw_shape, 'attentionMask': stamp(self.mask), 'projectionInputShape': self.projection_shape,
                'projectionType': te.text_projection_type, 'output': self.projected_stamp, 'tokenizerSerializationSha256': TOKENIZER_SERIALIZATION_SHA256}, 'mapping': preliminary}
            self.status = 'witnessed'
        self.check(inspect)
        return self


class StageWitness:
    """Positive text→connector→prepared context→attn2 plus observed patchifier.

    An optional observer factory consumes witnessed mapping/grid in the same real
    evaluation. This type installs nothing until explicitly scoped by its owner.
    """
    def __init__(self, encoded, *, model, model_type, patchifier_type, connector_type,
                 cross_attention_type, block_index, callback_index, identity, source_hashes,
                 bridge_sha256, observer_factory=None):
        need(isinstance(bridge_sha256,str) and re.fullmatch(r'[0-9a-f]{64}',bridge_sha256), 'bridge source bytes not identified')
        self.bridge_sha256=bridge_sha256
        need(type(callback_index) is int and callback_index >= 0, 'explicit callback selection required')
        need(source_hashes == BRIDGE_PINNED_SOURCES, 'installed bridge source hashes differ')
        self.encoded, self.model, self.model_type = encoded, model, model_type
        self.patchifier_type, self.connector_type = patchifier_type, connector_type
        self.target = model.get_submodule(f'transformer_blocks.{block_index}.attn2')
        need(type(self.target) is cross_attention_type, 'explicit pinned attn2 target required')
        need([n for n,m in model.named_modules(remove_duplicate=False) if m is self.target] == [f'transformer_blocks.{block_index}.attn2'], 'aliased target')
        self.block_index, self.callback_index = block_index, callback_index
        self.identity, self.sources = copy.deepcopy(identity), dict(source_hashes)
        self.observer_factory, self.observer = observer_factory, None
        self.status, self.reason = 'pending', None
        self.processed = self.grid = self.context = None
        self.prepared_stamp = None
        self.connector = None
        self.evals, self.last_callback, self.active_eval = [], -1, None
        self.last_evaluation = -1
        self.callback_witness = self.final = None
        self.closed = False
        if encoded.status != 'witnessed': self.refuse('encoder witness unavailable')

    def refuse(self, error):
        self.status, self.reason = 'unresolved', str(error)
        if self.observer is not None: self.observer._refuse('unresolved', str(error))

    def check(self, action):
        if self.status != 'pending': return
        try: action()
        except Exception as error: self.refuse(error)

    @contextlib.contextmanager
    def preprocess_scope(self):
        def preprocess(original, context, unprocessed=False):
            # Observe only byte-identical positive conditioning after the actual device/dtype conversion.
            matched = False
            try:
                if self.status == 'pending' and self.encoded.projected is not None:
                    need(stamp(self.encoded.projected)==self.encoded.projected_stamp,'encoder conditioning changed before preprocessing')
                    same(context, self.encoded.projected); matched = True
            except ValueError: pass
            if not matched: return original(context, unprocessed=unprocessed)
            try:
                unmodified_tree(self.model.video_embeddings_connector)
                unmodified_tree(self.model.caption_projection)
            except Exception as error:
                self.refuse(error);return original(context,unprocessed=unprocessed)
            seen = []; incoming = []; projection = []
            def projected(module, args, out): projection.append((args[0],out))
            def before(module, args): incoming.append(args[0])
            def after(module, args, out): seen.append(out[0])
            with contextlib.ExitStack() as stack:
                for h in [self.model.video_embeddings_connector.register_forward_pre_hook(before), self.model.video_embeddings_connector.register_forward_hook(after)]: stack.callback(h.remove)
                if self.model.caption_proj_before_connector:
                    h=self.model.caption_projection.register_forward_hook(projected); stack.callback(h.remove)
                out=original(context, unprocessed=unprocessed)
            def inspect():
                need(unprocessed is True and self.processed is None, 'processed or repeated conditioning has no unique provenance')
                need(type(self.model.video_embeddings_connector) is self.connector_type and len(seen) == len(incoming) == 1, 'connector execution not unique')
                width = self.model.cross_attention_dim
                initial = context[:,:,:width] if context.shape[-1] == width + self.model.audio_cross_attention_dim else context
                if self.model.caption_proj_before_connector:
                    need(len(projection)==1,'caption projection not unique');same(projection[0][0],initial);same(incoming[0],projection[0][1])
                else: same(incoming[0],initial)
                rows = self.encoded.ticket['mapping']['keyRows']; registers = self.model.video_embeddings_connector.num_learnable_registers
                need(type(registers) is int and registers > 0, 'register layout unavailable')
                expected = math.ceil(max(1024,rows)/registers)*registers
                need(seen[0].shape[:2] == (1,expected) and incoming[0].shape[1] == rows, 'connector row expansion differs')
                same(out[:,:,:seen[0].shape[-1]],seen[0])
                self.processed=out
                self.connector={'input':stamp(incoming[0]),'output':stamp(seen[0]),'processed':stamp(out),'originalRows':rows,'keyRows':expected,
                    'registerCount':registers,'meaning':'positions retained through contextual self-attention; rows are not isolated word or identity signals'}
                self.mapping=copy.deepcopy(self.encoded.ticket['mapping']);self.mapping.update(keyRows=expected,registerColumns=list(range(rows,expected)))
            self.check(inspect)
            return out
        stack=contextlib.ExitStack()
        try:stack.enter_context(method_scope(self.model,'preprocess_text_embeds',self.model_type,preprocess))
        except Exception as error:
            stack.close();self.refuse(error);yield self;return
        try:yield self
        except BaseException:
            self.refuse('original preprocess call raised');raise
        finally:stack.close()

    @contextlib.contextmanager
    def real_evaluation(self, evaluation_index, *, pass_kind='real'):
        token=_CURRENT.set((self,evaluation_index,pass_kind))
        try:
            if pass_kind != 'real' or self.closed:
                yield;return
            if type(evaluation_index) is not int or evaluation_index != self.last_evaluation+1:
                self.refuse('actual evaluation indices are missing, repeated or reordered');yield;return
            self.last_evaluation=evaluation_index
            if len(self.evals)<9:self.evals.append(evaluation_index)
            if len(self.evals)>8:self.refuse('too many evaluations between actual callbacks')
            if self.status!='pending' or self.last_callback+1!=self.callback_index:
                yield;return
            if len(self.evals)!=1:
                self.refuse('multiple real evaluations precede selected callback');yield;return
            self.active_eval=evaluation_index;self.grid=self.context=None;self.prepared_stamp=None;self.target_calls=0
            stack=contextlib.ExitStack();self.stack=stack
            try:
                unmodified_tree(self.model)
                stack.enter_context(method_scope(self.model,'_process_input',self.model_type,self._process_input))
                stack.enter_context(method_scope(self.model,'_prepare_context',self.model_type,self._prepare_context))
                h=self.target.register_forward_pre_hook(self._target,with_kwargs=True);stack.callback(h.remove)
            except Exception as error:
                stack.close();self.refuse(error);yield;return
            try:yield
            except BaseException:
                self.refuse('original prediction raised');raise
            finally:
                stack.close()
                if self.status=='pending' and self.target_calls!=1:self.refuse('selected target did not execute exactly once')
                self.context=None  # release the prepared GPU tensor after the original evaluation
        finally:
            self.active_eval=None;_CURRENT.reset(token)

    @contextlib.contextmanager
    def arm(self, name):
        token=_CURRENT.set((self,self.active_eval,'arm:'+name))
        try:
            if self.observer is not None:
                with self.observer.real_evaluation(self.active_eval,pass_kind='arm:'+name):yield
            else:yield
        finally:_CURRENT.reset(token)

    def is_real(self): return _CURRENT.get()==(self,self.active_eval,'real')

    def _process_input(self, original, x, keyframe_idxs, denoise_mask, **kwargs):
        if not self.is_real():return original(x,keyframe_idxs,denoise_mask,**kwargs)
        calls=[]
        def patchify(previous, latents):
            out=previous(latents);calls.append((list(latents.shape),out));return out
        stack=contextlib.ExitStack()
        try:stack.enter_context(method_scope(self.model.patchifier,'patchify',self.patchifier_type,patchify))
        except Exception as error:
            stack.close();self.refuse(error);return original(x,keyframe_idxs,denoise_mask,**kwargs)
        try:out=original(x,keyframe_idxs,denoise_mask,**kwargs)
        finally:stack.close()
        def inspect():
            need(self.grid is None and len(calls)==1,'query patchifier execution not unique')
            need(keyframe_idxs is None and not any(kwargs.get(k) is not None for k in ('guide_attention_entries','generated_keyframes','ref_audio')),'guide/reference query rows unsupported')
            shape,(patches,coords)=calls[0];need(shape[0]==1 and len(shape)==5,'query batch geometry unsupported')
            ps=list(self.model.patchifier.patch_size);need(ps==[1,1,1] and self.model.patchifier.start_end,'only the pinned unit patch grid is witnessed')
            grid=shape[2:];n=math.prod(grid);need(n<=131072,'query coordinate metadata bound exceeded')
            want=torch.stack(torch.meshgrid(*(torch.arange(d,device=coords.device) for d in grid),indexing='ij')).reshape(1,3,n)
            need(coords.shape==(1,3,n,2) and torch.equal(coords[...,0],want) and torch.equal(coords[...,1],want+1),'actual patchifier coordinates differ from t-y-x order')
            need(patches.shape[:2]==(1,n) and out[0][0].shape[:2]==(1,n),'query filtering or row count changed')
            extra=out[2];need(not extra.get('num_guide_tokens') and extra.get('grid_mask') is None,'guide/filter transformation unsupported')
            self.grid={'shape':grid,'order':'t-y-x','latentShape':shape,'patchSize':ps,'coordinates':stamp(coords),'outputRows':n}
        self.check(inspect);return out

    def _prepare_context(self, original, context, batch_size, x, attention_mask=None):
        out=original(context,batch_size,x,attention_mask)
        if not self.is_real():return out
        def inspect():
            need(self.context is None and self.grid is not None and self.processed is not None,'query/text chain missing or repeated')
            need(batch_size==1,'conditioning batches unsupported');same(context,self.processed)
            need(stamp(self.processed)==self.connector['processed'],'processed conditioning mutated')
            prepared=out[0][0];need(prepared.shape[:2]==(1,self.mapping['keyRows']),'prepared text rows changed')
            self.context=prepared;self.prepared_stamp=stamp(prepared)
            if self.observer_factory is not None:
                self.observer=self.observer_factory(copy.deepcopy(self.mapping),copy.deepcopy(self.grid),self.active_eval,self.callback_index)
                self.stack.enter_context(self.observer.real_evaluation(self.active_eval,pass_kind='real'))
        self.check(inspect);return out

    def _target(self,module,args,kwargs):
        if not self.is_real():return None
        def inspect():
            self.target_calls+=1;need(self.target_calls==1 and self.context is not None,'target context missing or repeated')
            context=args[1] if len(args)>1 else kwargs.get('context');same(context,self.context)
            need(stamp(context)==self.prepared_stamp,'target context changed after preparation')
            need(args[0].shape[:2]==(1,self.grid['outputRows']),'target picture rows differ')
        self.check(inspect);return None

    def callback(self, callback_index, *, stream=None):
        """Called only by the actual sampler callback wrapper, never a sigma match."""
        if self.closed:return
        def inspect():
            need(type(callback_index) is int and callback_index==self.last_callback+1,'actual callbacks are missing, repeated or reordered')
            if callback_index==self.callback_index:
                need(len(self.evals)==1 and self.target_calls==1 and self.prepared_stamp is not None,'selected callback has ambiguous evaluations')
                self.callback_witness={'callbackIndex':callback_index,'evaluationIndices':list(self.evals)}
                self.final={'schema':SCHEMA,'identity':self.identity,'sources':self.sources,'bridgeSha256':self.bridge_sha256,'encoder':self.encoded.ticket['encoder'],
                    'mapping':self.mapping,'connector':self.connector,'grid':self.grid,'preparedContext':self.prepared_stamp,
                    'callback':self.callback_witness,'modulePath':f'transformer_blocks.{self.block_index}.attn2',
                    'qualification':'synthetic CPU witness only; runtime pack and GPU parity remain unqualified'}
                if self.observer is not None:
                    need(stream is not None,'existing Prism stream is missing')
                    self.final['capture']=self.observer.finish_callback(callback_index,list(self.evals),stream)
                    need(self.final['capture']['status']=='captured','attention capture unresolved')
            self.last_callback=callback_index;self.evals=[]
        self.check(inspect)

    def finish(self):
        self.closed=True
        if self.status=='pending' and self.final is not None:return {'status':'witnessed','witness':copy.deepcopy(self.final)}
        if self.status=='pending':self.refuse('selected actual callback never arrived')
        return {'status':'unresolved','reason':self.reason,'witness':None}


def attention_guider_type(base, *, parent_pack_sha256):
    """Future sidecar subclass: existing real and arm owners still do every call.

    No existing pack edit. Caller provides .picture_text_witness and optionally
    .picture_text_stream on the new instance. CPU proof exercises the pinned base
    predict_noise implementation with a synthetic denoiser, not a GPU sampler.
    """
    need(parent_pack_sha256 == PARENT_PRISM_PACK_SHA256, 'loaded parent Prism pack differs')
    class AttentionWitnessGuider(base):
        def predict_noise(self,*args,**kwargs):
            bridge=getattr(self,'picture_text_witness',None)
            if bridge is None or self._streams is None:return super().predict_noise(*args,**kwargs)
            if self.real_pass!='alone':bridge.refuse('batched break-test cannot establish one real text context')
            with bridge.real_evaluation(self._eval):return super().predict_noise(*args,**kwargs)
        def _run_arm(self,arm,*args,**kwargs):
            bridge=getattr(self,'picture_text_witness',None)
            if bridge is None:return super()._run_arm(arm,*args,**kwargs)
            with bridge.arm(arm):return super()._run_arm(arm,*args,**kwargs)
        def sample(self,noise,latent_image,sampler,sigmas,denoise_mask=None,callback=None,disable_pbar=False,seed=None):
            bridge=getattr(self,'picture_text_witness',None)
            if bridge is None:return super().sample(noise,latent_image,sampler,sigmas,denoise_mask=denoise_mask,callback=callback,disable_pbar=disable_pbar,seed=seed)
            def observed(step,x0,x,total_steps):
                bridge.callback(step,stream=getattr(self,'picture_text_stream',None))
                if callback is not None:return callback(step,x0,x,total_steps)
            try:
                with bridge.preprocess_scope():return super().sample(noise,latent_image,sampler,sigmas,denoise_mask=denoise_mask,callback=observed,disable_pbar=disable_pbar,seed=seed)
            finally:self.picture_text_result=bridge.finish()
    return AttentionWitnessGuider
