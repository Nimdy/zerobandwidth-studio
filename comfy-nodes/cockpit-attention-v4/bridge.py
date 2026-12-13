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
from .observer import resolve_token_mapping, TOKENIZER_SHA256

SCHEMA = 'cockpit-picture-text-witness/v2'
BRIDGE_PINNED_SOURCES = {'comfy/ldm/lightricks/av_model.py': '6582ee5c9fe1119b0dfa85a7c5e4f6d94a899f3b551b1886546fd787c3799e7d', 'comfy/ldm/lightricks/embeddings_connector.py': '5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af', 'comfy/ldm/lightricks/model.py': '61e18e08ea83cc098973d7e957ae9088f95a34e600ae27b2c4b36ab587de6b69', 'comfy/ldm/lightricks/symmetric_patchifier.py': 'e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633', 'comfy/ldm/modules/attention.py': '2e688c4c96ba10915c7ca847ea692faea3be4b9c2605d74d785b7abb23ee2502', 'comfy/text_encoders/lt.py': '60dc0e7d5ffe988932dcf9782ec3dd2dc3c5f6c14e4be0391f84a426807f7dca', 'comfy/sd1_clip.py': '9eb20b561ed3746d760087d3407ce5ce527ff772e94ceae36da43264a88d516e', 'comfy/text_encoders/gemma4.py': '6b82abcc97d4a59825e46dbe91fbeece3c5c2836a9b1e421a33807fc3b2bbb7d', 'comfy/model_base.py': '1dc4f68d978cd65f06f02988e1cca7809322555e3fdb49d7659abdfdce017ad6', 'comfy/samplers.py': '2d2dcdee55ff336ad5920a9af9326694ed8e4512390edaf7bbb12590a4ae002a', 'comfy/k_diffusion/sampling.py': 'cfc4221ed0bc1f84a6f5689d3ec440cad3008c2541ab8f5e2599d1a73fac74ce', 'comfy/sd.py': 'abfeaab4db3898040747a7eed089fb5c74c707479708192dbe073242c4ca8d07'}
TOKENIZER_SERIALIZATION_SHA256 = 'bca34862f49c6a63155300a313b0d3f901ad1c16d619d19c2677ba963449085d'
PARENT_PRISM_PACK_SHA256 = 'd51515ad8f74fb7407c5f89720e864954189d376f460bcdf8d9561291d9e6fb1'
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
                 bridge_sha256, observer_factory=None, caption_identity=None, block_type=None, owner_check=None):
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
        need(callable(owner_check) and caption_identity is model.caption_projection and isinstance(block_type,type), 'LTX model ownership unavailable')
        self.caption_identity,self.block_type,self.owner_check=caption_identity,block_type,owner_check
        self.block=model.transformer_blocks[block_index]
        need(type(self.block) is block_type and self.block.attn2 is self.target, 'selected block identity differs')
        self.context_transform=self.target_stamp=None
        self.transform_scope=None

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
                self.owner_check()
                need(self.model.caption_projection is self.caption_identity,'caption identity changed')
            except Exception as error:
                self.refuse(error);return original(context,unprocessed=unprocessed)
            seen = []; incoming = []
            def before(module, args): incoming.append(args[0])
            def after(module, args, out): seen.append(out[0])
            with contextlib.ExitStack() as stack:
                for h in [self.model.video_embeddings_connector.register_forward_pre_hook(before), self.model.video_embeddings_connector.register_forward_hook(after)]: stack.callback(h.remove)
                out=original(context, unprocessed=unprocessed)
            def inspect():
                need(unprocessed is True and self.processed is None, 'processed or repeated conditioning has no unique provenance')
                need(type(self.model.video_embeddings_connector) is self.connector_type and len(seen) == len(incoming) == 1, 'connector execution not unique')
                width = self.model.cross_attention_dim
                initial = context[:,:,:width] if context.shape[-1] == width + self.model.audio_cross_attention_dim else context
                need(self.model.caption_projection is self.caption_identity,'caption identity changed')
                same(incoming[0],initial)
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
                self.owner_check()
                unmodified_tree(self.model)
                stack.enter_context(method_scope(self.model,'_process_input',self.model_type,self._process_input))
                stack.enter_context(method_scope(self.model,'_prepare_context',self.model_type,self._prepare_context))
                stack.enter_context(method_scope(self.block,'_apply_text_cross_attention',self.block_type,self._text_attention))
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

    def _text_attention(self, original, x, context, attn, scale_shift_table, prompt_scale_shift_table,
                        timestep, prompt_timestep, attention_mask, transformer_options):
        if not self.is_real() or attn is not self.target:
            return original(x,context,attn,scale_shift_table,prompt_scale_shift_table,timestep,prompt_timestep,attention_mask,transformer_options)
        scope=None
        try:
            self.owner_check()
            need(self.transform_scope is None and self.context_transform is None,'text transform repeated or nested')
            need(self.block.cross_attention_adaln is True and self.context is not None,'text ADaLN context unavailable')
            need(context is self.context,'text ADaLN input is not the prepared context')
            need(stamp(context)==self.prepared_stamp,'prepared context changed before text ADaLN')
            need(context.ndim==3 and context.shape[0]==1 and context.shape[1]==self.mapping['keyRows'],'text ADaLN rows differ')
            width=context.shape[2]
            need(isinstance(prompt_scale_shift_table,torch.Tensor) and prompt_scale_shift_table is self.block.prompt_scale_shift_table and prompt_scale_shift_table.shape==(2,width),'text ADaLN table differs')
            need(isinstance(prompt_timestep,torch.Tensor) and prompt_timestep.shape==(1,1,2*width),'text ADaLN timestep is not row-local')
            need(prompt_scale_shift_table.dtype in (torch.bfloat16,torch.float16,torch.float32) and prompt_timestep.dtype in (torch.bfloat16,torch.float16,torch.float32),'text ADaLN operand dtype unsupported')
            need(context.dtype in (torch.bfloat16,torch.float16,torch.float32) and x.dtype==context.dtype and x.device==context.device,'text ADaLN dtype/device differs')
            scope={'input':self.prepared_stamp,'table':stamp(prompt_scale_shift_table),'timestep':stamp(prompt_timestep),'context':context,'promptTable':prompt_scale_shift_table,'promptTime':prompt_timestep,'dtype':x.dtype,'device':x.device}
            self.transform_scope=scope
        except Exception as error:self.refuse(error)
        try:
            # Original owner runs once. Observation failures never retry or substitute its result.
            return original(x,context,attn,scale_shift_table,prompt_scale_shift_table,timestep,prompt_timestep,attention_mask,transformer_options)
        finally:
            if scope is not None:
                if self.status=='pending' and self.context_transform is None:self.refuse('text ADaLN target did not execute')
                self.transform_scope=None

    def _target(self,module,args,kwargs):
        if not self.is_real():return None
        def inspect():
            self.target_calls+=1;need(self.target_calls==1 and self.context is not None,'target context missing or repeated')
            context=args[1] if len(args)>1 else kwargs.get('context');scope=self.transform_scope
            need(scope is not None,'target has no observed text ADaLN owner')
            self.owner_check()
            need(stamp(scope['context'])==scope['input'] and stamp(scope['promptTable'])==scope['table'] and stamp(scope['promptTime'])==scope['timestep'],'text ADaLN operands changed')
            need(isinstance(context,torch.Tensor) and context.shape==scope['context'].shape and context.dtype==scope['dtype'] and context.device==scope['device'],'text ADaLN target geometry differs')
            # Verify the pinned formula in bounded row chunks; these computed
            # intermediates are comparison values, never claimed as observations.
            shift,scale=(scope['promptTable'][None,None].to(device=scope['device'],dtype=scope['dtype'])+scope['promptTime'].reshape(1,1,2,-1)).unbind(dim=2)
            for start in range(0,context.shape[1],32):
                expected=scope['context'][:,start:start+32]*(1+scale)+shift
                need(torch.equal(context[:,start:start+32],expected),'text ADaLN target differs from pinned formula')
            self.target_stamp=stamp(context)
            self.context_transform={'kind':'ltx-cross-attention-adaln/v1','owner':{'className':'BasicAVTransformerBlock','method':'_apply_text_cross_attention','sourcePath':'comfy/ldm/lightricks/av_model.py','sourceSha256':self.sources['comfy/ldm/lightricks/av_model.py']},'formula':{'symbol':'apply_cross_attention_adaln','sourcePath':'comfy/ldm/lightricks/model.py','sourceSha256':self.sources['comfy/ldm/lightricks/model.py']},'modulePath':f'transformer_blocks.{self.block_index}.attn2','evaluationIndex':self.active_eval,'calls':1,'rowOrder':'unchanged','input':scope['input'],'promptScaleShiftTable':scope['table'],'promptTimestep':scope['timestep'],'output':self.target_stamp}
            need(args[0].shape[:2]==(1,self.grid['outputRows']),'target picture rows differ')
        self.check(inspect);return None

    def callback(self, callback_index, *, stream=None):
        """Called only by the actual sampler callback wrapper, never a sigma match."""
        if self.closed:return
        def inspect():
            need(type(callback_index) is int and callback_index==self.last_callback+1,'actual callbacks are missing, repeated or reordered')
            if callback_index==self.callback_index:
                need(len(self.evals)==1 and self.target_calls==1 and self.prepared_stamp is not None and self.target_stamp is not None and self.context_transform is not None,'selected callback has ambiguous evaluations')
                self.callback_witness={'callbackIndex':callback_index,'evaluationIndices':list(self.evals)}
                self.final={'schema':SCHEMA,'identity':self.identity,'sources':self.sources,'bridgeSha256':self.bridge_sha256,'encoder':self.encoded.ticket['encoder'],
                    'mapping':self.mapping,'connector':self.connector,'grid':self.grid,'preparedContext':self.prepared_stamp,
                    'targetContext':self.target_stamp,'contextTransform':self.context_transform,
                    'callback':self.callback_witness,'modulePath':f'transformer_blocks.{self.block_index}.attn2',
                    'qualification':'synthetic CPU witness only; runtime pack and GPU parity remain unqualified'}
                if self.observer is not None:
                    need(stream is not None,'existing Prism stream is missing')
                    self.final['capture']=self.observer.finish_callback(callback_index,list(self.evals),stream)
                    need(self.final['capture']['status']=='captured','attention capture unresolved')
                    need(self.final['capture']['actual']['sourceDtype']==self.target_stamp['dtype'],'attention backend dtype differs from target context')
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
