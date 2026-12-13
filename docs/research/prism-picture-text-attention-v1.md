# Picture-to-text attention v1: CPU research boundary (#190)

This is a proposed observation contract and inert research helper, not an installed
node, a registered capture capability, or a qualified attention map. No existing
cockpit-taps file, historical capture reader, package/template, graph, worker or
engine policy changes. Its existing pack hash stays unchanged. The helper has no
artifact storage implementation: only the existing Prism `_Stream.write` can
persist its tensors and metadata.

`PictureTextObserver` targets exactly `transformer_blocks.<index>.attn2` of the
pinned LTX `CrossAttention` class, with an explicit block, evaluation and sampler
callback. Evaluation and callback indices are zero-based and are separate facts.
It scopes a target pre-hook to a real evaluation, copies `transformer_options`,
then calls the engine-selected backend exactly once and returns that same result.
Only bounded selected query rows and ALL keys after the class's full-width RMS
normalization and any positional transform are copied. No global shape heuristic,
backend replacement, reroll, sampler loop, service change or model loading occurs.

The first reviewed backend is `attention_pytorch`. Another selected backend,
existing optimized-attention override, shared module alias, repeated target call,
wrong pass, unknown/batched shape, unsupported mask, mismatched rows or byte cap
produces an unresolved record and no artifact. A model exception remains a model
exception; a capture or writer failure does not substitute a model result. Handles
are removed on success, exception and refusal. Nested scopes identify owner,
evaluation and real/arm status separately; an arm cannot borrow its owner's real
scope. The observer never infers which evaluation a sampler callback represents.
`finish_callback` requires the existing sampler callback owner to identify exactly
the one captured evaluation. Unknown or multiple evaluations refuse persistence.

The numerical result is a float64 CPU reconstruction of copied float32 q/k values,
not a claim to expose a fused backend's exact internal probability tensor. Its
stable denominator includes EVERY key, with the actual boolean-allow/additive mask
and scale. All-masked rows remain NaN/unknown. Requested spans, BOS and connector
register mass have separate columns. The maximum is 64 MiB of budgeted tensor and
workspace allocation including a conservative 2 MiB metadata reservation; bounded
chunks avoid materializing the full score matrix. This is a research work bound,
not a model memory requirement or measured process RSS/VRAM peak.

Text mapping uses the actual `Gemma4UnifiedTokenizer` definitions and exact
`tokenizer_json` SHA `cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f`.
Original-string offsets must reproduce actual non-padding token IDs including BOS.
Repeated words retain distinct spans/columns. Escaped parentheses, embeddings,
special template tokens or unresolved encoder/connector row alignment refuse a
word map. Registers are not words. The helper does not establish connector or
patchifier provenance itself: its current proof uses explicit `cpu-fixture`
witnesses. Runtime witnesses must come from the owners below, not a caller guess.
The private record contains exact prompt/span text, IDs and offsets; the summary
helper deliberately omits the mapping. Attention to a contextual text row is not
a face-identity verdict, adapter-strength measurement or causal explanation.

The proof runner requires explicit local paths and uses no downloads:

```sh
python scripts/prism-attention-cpu-proof.py \
  --comfy-root /path/to/hash-matching/ComfyUI \
  --tokenizer-json /path/to/extracted/tokenizer.json \
  --output-dir /tmp/attention-proof
```

`--overlay /tmp/proposed-overlay.json` loads proposed module/test strings entirely
in memory. The output directory must be outside both source trees. The runner
verifies pinned source bytes, hides CUDA, sets two/one Torch CPU threads, denies
network and model-tensor loading, and uses tiny random CPU weights. It explicitly
selects the pinned PyTorch attention backend for that isolated proof; it does not
change a running engine. It executes the actual installed tokenizer class
implementations without encoder/model imports and the actual existing `_Stream`
implementation in disposable artifact directories. Normal npm tests cover the pure
contract; this optional CPU proof additionally requires the existing local Torch,
NumPy, Tokenizers and Safetensors environment. It does not silently skip or install
those dependencies.

Remaining runtime work, requiring a separately versioned pack and templates:

1. The accepted text encoder owner must freeze actual tokenizer rows/offsets and
   exact prompt bytes. The encoder→video connector boundary must witness preserved
   positions and appended registers on the actual executing context; tokenizer-only
   alignment is insufficient.
2. The actual patchifier must supply the query grid/order, including refusal for
   unsupported guide/reference rows. Equality of row count alone proves no grid.
3. `ObservingGuider.predict_noise` must scope only its real call, excluding arms and
   the negative batching break-test. The original sampler callback must bind the
   exact evaluation relationship before persistence. Constructor/setup failures
   must remain advisory capture refusals, not a new render-admission gate.
4. Reuse `open_session`, `_Stream` and manifest adoption with a new explicit stream
   kind and reader. Freeze a new complete pack hash and fork package/template;
   retain old IDs, hashes and readers. This prototype's observer-source hash is
   separate from the existing writer-pack hash and is not a fake new pack hash.
5. Measure actual executing backend, row mapping, resource delta and five-take
   video/audio parity at two seeds through the existing worker. No such evidence is
   supplied by this CPU proof. No attention heatmap or semantic finding is claimed.
