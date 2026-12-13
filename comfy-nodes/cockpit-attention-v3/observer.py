"""Versioned CPU attention reconstruction and an inert-by-default research observer.

No node registration, model loading, engine callback inference or new artifact writer.
A future separately versioned Prism pack must explicitly supply all runtime witnesses.
"""
import math
import numpy as np


def selected_token_mass(q, k, groups, *, allow=None, bias=None, query_chunk=64, key_chunk=128, scale=None):
    """Selected-column mass using the denominator of ALL context keys.

    Inputs are already normalized/positioned q/k, B,H,Q|K,D. This is a float64
    reconstruction from those inputs, not the backend's fused attention result.
    All-masked rows return NaN explicitly: absence of attention is not a zero map.
    """
    if not isinstance(q, np.ndarray) or not isinstance(k, np.ndarray):
        raise ValueError("numpy arrays required")
    if q.ndim != 4 or k.ndim != 4 or q.shape[:2] != k.shape[:2] or q.shape[-1] != k.shape[-1] or min(*q.shape, *k.shape) < 1:
        raise ValueError("incompatible nonempty B,H,Q|K,D shapes")
    if q.dtype.kind != "f" or k.dtype.kind != "f" or not np.isfinite(q).all() or not np.isfinite(k).all():
        raise ValueError("finite floating inputs required")
    if type(query_chunk) is not int or type(key_chunk) is not int or not 1 <= query_chunk <= 256 or not 1 <= key_chunk <= 512:
        raise ValueError("bounded positive chunk sizes required")
    if not groups or any(not group or len(group) != len(set(group)) or any(type(i) is not int or i < 0 or i >= k.shape[-2] for i in group) for group in groups):
        raise ValueError("nonempty unique in-range token groups required")
    scale = q.shape[-1] ** -0.5 if scale is None else scale
    if isinstance(scale, bool) or not isinstance(scale, (int, float)) or not math.isfinite(scale) or scale <= 0:
        raise ValueError("finite positive scale required")
    shape = (*q.shape[:3], k.shape[-2])
    if allow is not None:
        if not isinstance(allow, np.ndarray) or allow.dtype != np.bool_:
            raise ValueError("allow mask must be boolean")
        allow = np.broadcast_to(allow, shape)
    if bias is not None:
        if not isinstance(bias, np.ndarray) or bias.dtype.kind != "f" or np.isnan(bias).any() or np.isposinf(bias).any():
            raise ValueError("bias must be floating and finite or negative infinity")
        bias = np.broadcast_to(bias, shape)
    output = np.full((*q.shape[:3], len(groups)), np.nan, dtype=np.float64)
    for qa in range(0, q.shape[-2], query_chunk):
        qb = min(qa + query_chunk, q.shape[-2])
        running_max = np.full((*q.shape[:2], qb - qa, 1), -np.inf)
        denominator = np.zeros_like(running_max)
        numerator = np.zeros((*running_max.shape[:-1], len(groups)))
        queries = q[:, :, qa:qb].astype(np.float64)
        for ka in range(0, k.shape[-2], key_chunk):
            kb = min(ka + key_chunk, k.shape[-2])
            logits = np.matmul(queries, k[:, :, ka:kb].astype(np.float64).swapaxes(-1, -2)) * scale
            if bias is not None:
                logits += bias[:, :, qa:qb, ka:kb]
            if allow is not None:
                logits = np.where(allow[:, :, qa:qb, ka:kb], logits, -np.inf)
            if np.isnan(logits).any() or np.isposinf(logits).any():
                raise ValueError("non-finite score reconstruction")
            block_max = np.max(logits, axis=-1, keepdims=True)
            new_max = np.maximum(running_max, block_max)
            with np.errstate(invalid="ignore", over="raise"):
                old_scale = np.where(np.isfinite(running_max), np.exp(running_max - new_max), 0.0)
                weights = np.where(np.isfinite(logits), np.exp(logits - new_max), 0.0)
            denominator = denominator * old_scale + weights.sum(axis=-1, keepdims=True)
            numerator *= old_scale
            for gi, group in enumerate(groups):
                local = [i - ka for i in group if ka <= i < kb]
                if local:
                    numerator[..., gi] += weights[..., local].sum(axis=-1)
            running_max = new_max
        np.divide(numerator, denominator, out=output[:, :, qa:qb], where=denominator != 0)
    return output

PINNED_SOURCES = {'comfy/ldm/lightricks/av_model.py': '6582ee5c9fe1119b0dfa85a7c5e4f6d94a899f3b551b1886546fd787c3799e7d', 'comfy/ldm/lightricks/embeddings_connector.py': '5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af', 'comfy/ldm/lightricks/model.py': '61e18e08ea83cc098973d7e957ae9088f95a34e600ae27b2c4b36ab587de6b69', 'comfy/ldm/lightricks/symmetric_patchifier.py': 'e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633', 'comfy/ldm/modules/attention.py': '2e688c4c96ba10915c7ca847ea692faea3be4b9c2605d74d785b7abb23ee2502', 'comfy/text_encoders/lt.py': '60dc0e7d5ffe988932dcf9782ec3dd2dc3c5f6c14e4be0391f84a426807f7dca', 'comfy/sd1_clip.py': '9eb20b561ed3746d760087d3407ce5ce527ff772e94ceae36da43264a88d516e', 'comfy/text_encoders/gemma4.py': '6b82abcc97d4a59825e46dbe91fbeece3c5c2836a9b1e421a33807fc3b2bbb7d'}
TOKENIZER_SHA256 = "cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f"

import contextlib
import copy
import contextvars
import hashlib
import json
import weakref
import os
import torch

SCHEMA = 'cockpit-picture-text-attention/v1'
MAX_CAPTURE_BYTES = 64 * 1024 * 1024
_CURRENT = contextvars.ContextVar('cockpit_picture_text_owner', default=None)
_ACTIVE = weakref.WeakKeyDictionary()


def _need(value, message):
    if not value:
        raise ValueError(message)


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _tensor_sha(t):
    return _sha(t.contiguous().view(torch.uint8).numpy().tobytes())


def resolve_token_mapping(prompt, executed_rows, encoding, spans, *, tokenizer_sha256,
                          key_rows, connector_witness=None, special_ids=()):
    """Compare original-string offsets with the ACTUAL tokenizer rows; never search IDs.

    Caller must supply the actual encoder rows and an independently witnessed
    connector alignment. The tokenizer-only experiment does not supply that witness.
    All offsets here are Unicode code points plus UTF-16 for the TypeScript reader.
    """
    failure = {'status': 'unresolved', 'reason': 'token rows or connector alignment unresolved'}
    if not isinstance(prompt, str) or len(prompt) > 16384:
        return failure
    if tokenizer_sha256 != TOKENIZER_SHA256 or connector_witness not in ('cpu-fixture', 'executed-position-preserved'):
        return failure
    if 'embedding:' in prompt or '<|' in prompt or '<turn|' in prompt:
        return {**failure, 'reason': 'embedding or special template input is unsupported'}
    try:
        ids = [row[0] for row in executed_rows]
        _need(all(type(i) is int for i in ids) and all(row[1] == 1 for row in executed_rows), 'weighted or non-integer rows')
        padding = 0
        while padding < len(ids) and ids[padding] == 0:
            padding += 1
        trimmed = ids[padding:]
        plain = list(encoding.ids)
        _need(trimmed == [2, *plain], 'actual token IDs differ from original-string encoding')
        _need(not set(plain).intersection(special_ids), 'special template token rows')
        _need(type(key_rows) is int and len(trimmed) <= key_rows <= 4096, 'context shorter than text rows')
        offsets = list(encoding.offsets)
        _need(len(offsets) == len(plain), 'missing original offsets')
        tokens = []
        for index, (a, z) in enumerate(offsets):
            _need(0 <= a < z <= len(prompt), 'unsupported empty or invalid token offset')
            tokens.append({'column': index + 1, 'id': plain[index],
                           'startUtf16': len(prompt[:a].encode('utf-16-le')) // 2,
                           'endUtf16': len(prompt[:z].encode('utf-16-le')) // 2})
        groups = []
        for span in spans:
            a, z = span['start'], span['end']
            _need(type(a) is int and type(z) is int and 0 <= a < z <= len(prompt), 'invalid span')
            _need(prompt[a:z] == span['text'], 'span quote differs')
            columns = [i + 1 for i, (x, y) in enumerate(offsets) if x < z and y > a]
            _need(columns, 'span has no actual token rows')
            groups.append({'text': span['text'], 'startUtf16': len(prompt[:a].encode('utf-16-le')) // 2,
                           'endUtf16': len(prompt[:z].encode('utf-16-le')) // 2, 'columns': columns})
        _need(groups and len(groups) <= 6, 'one to six exact spans required')
        return {'status': 'resolved', 'tokenizerClass': 'Gemma4UnifiedTokenizer', 'tokenizerSha256': tokenizer_sha256,
                'prompt': prompt, 'promptSha256': _sha(prompt.encode()), 'leadingPadding': padding,
                'executedTokenIds': trimmed, 'tokens': tokens, 'bosColumns': [0],
                'registerColumns': list(range(len(trimmed), key_rows)), 'keyRows': key_rows,
                'connectorWitness': connector_witness, 'groups': groups}
    except (ValueError, KeyError, TypeError):
        return failure


def capture_budget(heads, dim, queries, keys, groups, *, query_chunk=32, key_chunk=64):
    """Conservative bounded ndarray/tensor workspace estimate, not measured process RSS."""
    _need(all(type(n) is int and n > 0 for n in (heads, dim, queries, keys, groups)), 'invalid observed dimensions')
    _need(queries <= 4096 and keys <= 4096 and groups <= 8 and heads <= 128 and dim <= 512, 'research shape bound exceeded')
    qc, kc = min(queries, query_chunk), min(keys, key_chunk)
    # Host float32 q/k, optional dense selected float64 mask, output+serialization,
    # float64 input chunks, multiple score/exp temporaries and accumulators.
    return 2 * 1024 * 1024 + 12 * heads * dim * (queries + keys) + 12 * heads * queries * keys + 16 * heads * queries * groups + 8 * heads * (qc * dim + kc * dim + 8 * qc * kc + 6 * qc * (groups + 1))


class PictureTextObserver:
    """One explicitly selected attn2 call; original backend invoked exactly once.

    It never decides how evaluation indices relate to sampler callbacks. The
    existing Prism owner must confirm the single evaluation from its actual
    callback before finish_callback can persist through its existing _Stream.
    Unknown mapping, unsupported backend, masks or ownership yield no artifact.
    """
    def __init__(self, model, cross_attention_type, *, block_index, selection, identity,
                 mapping, source_hashes, pack, observer_sha256, max_bytes=MAX_CAPTURE_BYTES):
        self.selection = copy.deepcopy(selection)
        self.identity = copy.deepcopy(identity)
        self.mapping = copy.deepcopy(mapping)
        self.pack = dict(pack)
        self.observer_sha256 = observer_sha256
        self.max_bytes = max_bytes
        self.status, self.reason = 'pending', None
        self.pending = None
        self.calls = 0
        self.handle = None
        self.backend_calls = 0
        self.closed = False
        self.module_path = f'transformer_blocks.{block_index}.attn2'
        _need(type(block_index) is int and block_index >= 0, 'explicit block index required')
        _need(source_hashes == PINNED_SOURCES, 'installed source hashes differ')
        _need(type(max_bytes) is int and 0 < max_bytes <= MAX_CAPTURE_BYTES, 'bounded byte budget required')
        _need(all(type(selection.get(k)) is int and selection[k] >= 0 for k in ('evaluationIndex', 'callbackIndex')), 'explicit evaluation and callback required')
        _need(selection.get('gridWitness') in ('cpu-fixture', 'executed-patchifier') and selection.get('gridOrder') == 't-y-x' and len(selection.get('queryGrid', [])) == 3 and all(type(n) is int and n > 0 for n in selection['queryGrid']), 'explicit verified query grid required')
        self.target = model.get_submodule(self.module_path)
        _need(type(self.target) is cross_attention_type, 'target is not the pinned LTX CrossAttention class')
        names = [name for name, child in model.named_modules(remove_duplicate=False) if child is self.target]
        _need(names == [self.module_path], 'target module is shared or ambiguously named')
        if mapping.get('status') != 'resolved':
            self._refuse('unresolved', 'token mapping is unresolved')

    def _refuse(self, status, reason):
        self.status, self.reason, self.pending = status, reason, None
        self.saved_actual = None

    def _pre(self, module, args, kwargs):
        if _CURRENT.get() != (self, self.selection['evaluationIndex'], 'real') or self.status != 'pending':
            return None
        self.calls += 1
        if self.calls != 1:
            self._refuse('unresolved', 'selected target executed more than once')
            return None
        context = args[1] if len(args) > 1 else kwargs.get('context')
        if context is None:
            self._refuse('unresolved', 'target call has no explicit text context')
            return None
        options = kwargs.get('transformer_options', {})
        if not isinstance(options, dict) or 'optimized_attention_override' in options or len(args) > 5:
            self._refuse('unresolved', 'existing attention override or positional options are unsupported')
            return None
        # ComfyUI v0.45.0: a block can carry a configured attention backend (comfy_attention.function,
        # loaded from a model or LoRA config entry). Production would then run that kernel, while this
        # override calls the original attention_pytorch: refuse rather than measure a different kernel.
        preferred = getattr(module, 'comfy_attention', None)
        if preferred is not None and getattr(preferred, 'function', None) is not None:
            self._refuse('unresolved', 'target block prefers a configured attention backend')
            return None
        return args, {**kwargs, 'transformer_options': {**options, 'optimized_attention_override': self._backend}}

    def _backend(self, original, q, k, v, heads, **kwargs):
        self.backend_calls += 1
        out = original(q, k, v, heads, **kwargs)
        try:
            _need(original.__name__ == 'attention_pytorch', 'unmeasured optimized backend: '+original.__name__)
            _need(not kwargs.get('skip_reshape') and not kwargs.get('enable_gqa'), 'reshaped/GQA inputs unsupported')
            _need(q.ndim == k.ndim == 3 and q.shape[0] == k.shape[0] == 1 and q.shape[2] == k.shape[2], 'batch or head geometry unresolved')
            _need(type(heads) is int and heads > 0 and q.shape[2] % heads == 0, 'invalid actual heads')
            _need(q.dtype in (torch.float16, torch.bfloat16, torch.float32) and k.dtype == q.dtype, 'unsupported source dtype')
            _need(math.prod(self.selection['queryGrid']) == q.shape[1] and k.shape[1] == self.mapping['keyRows'], 'runtime query/key grid differs')
            rows = self.selection.get('queryRows')
            _need(isinstance(rows, list) and rows and len(rows) == len(set(rows)) and all(type(i) is int and 0 <= i < q.shape[1] for i in rows), 'invalid selected picture rows')
            groups = [g['columns'] for g in self.mapping['groups']] + [self.mapping['bosColumns'], self.mapping['registerColumns']]
            _need(all(groups), 'BOS/register accounting requires known nonempty groups')
            dim = q.shape[2] // heads
            budget = capture_budget(heads, dim, len(rows), k.shape[1], len(groups))
            _need(budget <= self.max_bytes, 'capture byte budget exceeded before host copy')
            scale = kwargs.get('scale', dim ** -0.5)
            _need(isinstance(scale, (int, float)) and not isinstance(scale, bool) and math.isfinite(scale) and scale > 0, 'unknown attention scale')
            # index_select executes once on the original device; only selected queries move to CPU.
            q_host = q.detach().index_select(1, torch.tensor(rows, device=q.device)).to(device='cpu', dtype=torch.float32, copy=True)
            k_host = k.detach().to(device='cpu', dtype=torch.float32, copy=True)
            mask = kwargs.get('mask')
            mask_host, mask_kind = None, 'none'
            if mask is not None:
                _need(isinstance(mask, torch.Tensor) and mask.dtype in (torch.bool, torch.float16, torch.bfloat16, torch.float32), 'unsupported mask')
                shaped = mask
                if shaped.ndim == 2: shaped = shaped.unsqueeze(0)
                if shaped.ndim == 3: shaped = shaped.unsqueeze(1)
                _need(shaped.ndim == 4 and shaped.shape[0] == 1 and shaped.shape[1] in (1, heads) and shaped.shape[2] in (1, q.shape[1]) and shaped.shape[3] == k.shape[1], 'mask shape not witnessed')
                # Expand is a view; select bounded queries before allocating on the host.
                shaped = shaped.expand(1, heads, q.shape[1], k.shape[1]).index_select(2, torch.tensor(rows, device=mask.device))
                mask_kind = 'boolean-allow' if mask.dtype == torch.bool else 'additive-bias'
                mask_host = shaped.to(device='cpu', dtype=torch.bool if mask.dtype == torch.bool else torch.float64, copy=True)
            qn = q_host.reshape(1, len(rows), heads, dim).permute(0, 2, 1, 3).numpy()
            kn = k_host.reshape(1, k.shape[1], heads, dim).permute(0, 2, 1, 3).numpy()
            mass = selected_token_mass(qn, kn, groups, allow=mask_host.numpy() if mask_kind == 'boolean-allow' else None,
                                       bias=mask_host.numpy() if mask_kind == 'additive-bias' else None,
                                       query_chunk=32, key_chunk=64, scale=scale)
            tensors = {'selected_queries': q_host, 'all_keys': k_host, 'selected_mass': torch.from_numpy(mass)}
            if mask_host is not None: tensors['mask'] = mask_host
            self.pending = {'tensors': tensors, 'actual': {'heads': heads, 'headDim': dim, 'queryRowsTotal': q.shape[1], 'keyRows': k.shape[1],
                'sourceDtype': str(q.dtype).replace('torch.', ''), 'scale': scale, 'backend': original.__name__,
                'mask': {'kind': mask_kind, 'shape': list(mask_host.shape) if mask_host is not None else None, 'sha256': _tensor_sha(mask_host) if mask_host is not None else None},
                'budgetBytes': budget, 'copiedBytes': sum(t.numel() * t.element_size() for t in tensors.values()),
                'qSha256': _tensor_sha(q_host), 'kSha256': _tensor_sha(k_host), 'massSha256': _tensor_sha(tensors['selected_mass']),
                'massShape': list(mass.shape), 'allMaskedRows': int(np.isnan(mass[..., 0]).sum())}}
        except Exception as error:
            self._refuse('unresolved', str(error))
        return out

    @contextlib.contextmanager
    def real_evaluation(self, evaluation_index, *, pass_kind):
        token = _CURRENT.set((self, evaluation_index, pass_kind))
        try:
            if self.closed or pass_kind != 'real' or evaluation_index != self.selection['evaluationIndex'] or self.status != 'pending':
                yield self
                return
            if self.target in _ACTIVE:
                self._refuse('unresolved', 'target already has another scoped owner')
                yield self
                return
            _ACTIVE[self.target] = self
            self.handle = self.target.register_forward_pre_hook(self._pre, with_kwargs=True)
            try:
                yield self
            except BaseException:
                self._refuse('failed', 'original model call raised')
                raise
            finally:
                self.handle.remove()
                self.handle = None
                if _ACTIVE.get(self.target) is self: del _ACTIVE[self.target]
        finally:
            _CURRENT.reset(token)

    def finish_callback(self, callback_index, evaluation_indices, stream):
        """Call only from the original sampler callback owner, never from an inferred step."""
        if self.closed:
            return self.report()
        self.closed = True
        if callback_index != self.selection['callbackIndex'] or evaluation_indices != [self.selection['evaluationIndex']]:
            self._refuse('unresolved', 'actual callback does not identify exactly the selected evaluation')
        elif self.status == 'pending' and self.pending is None:
            self._refuse('unresolved', 'selected attention was never observed')
        if self.pending is not None:
            pending = self.pending
            self.saved_actual = copy.deepcopy(pending['actual'])
            metadata = self.report()
            metadata['status'], metadata['reason'], metadata['actualCallbackIndex'] = 'captured', None, callback_index
            try:
                # Signature is exactly the existing Prism _Stream.write owner; no alternate storage path.
                _need(os.path.basename(stream.session_dir) == self.identity['promptId'] and stream.label == self.identity['stage'] and stream.stream == 'picture-text-v1', 'existing stream belongs to another capture identity')
                artifact = stream.write(f"picture-text-{callback_index:03d}", pending['tensors'], {'attentionCapture': metadata})
                _need(isinstance(artifact, dict) and type(artifact.get('bytes')) is int and artifact['bytes'] <= self.max_bytes, 'writer exceeded capture byte cap')
                self.status, self.reason, self.artifact = 'captured', None, artifact
            except Exception:
                self._refuse('failed', 'existing Prism stream writer failed')
            finally:
                self.pending = None
        return self.report()

    def report(self):
        return {'schema': SCHEMA, 'status': self.status, 'reason': self.reason,
                'identity': self.identity, 'target': {'modulePath': self.module_path, **self.selection},
                'pack': self.pack, 'observerSha256': self.observer_sha256, 'sources': PINNED_SOURCES, 'mapping': self.mapping,
                'actual': self.pending['actual'] if self.pending else getattr(self, 'saved_actual', None),
                'actualCallbackIndex': self.selection['callbackIndex'] if self.status == 'captured' else None,
                'artifact': getattr(self, 'artifact', None), 'limits': {'maxBytes': self.max_bytes, 'approximation': 'float64 CPU reconstruction from float32 q/k; denominator includes ALL keys',
                'meaning': 'attention to contextual post-connector rows, not an identity or causal explanation', 'qualification': 'CPU research only; no real sampler/token bridge or GPU parity'}}
