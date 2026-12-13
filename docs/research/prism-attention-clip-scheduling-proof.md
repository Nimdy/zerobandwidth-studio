# Actual CLIP scheduling CPU research for #190

This records the CPU research stage of the attention bridge. These results do
not establish installation, runtime behavior or production encoder parity.
The parent `cockpit-taps` pack remains
`3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8`.

## What executes

The proof compiles the entire unchanged `CLIP` class AST from the installed,
hash-matching `comfy/sd.py`:
`35ce040db161945c4a3f41bc435c30922b3bad7143f996896fbe5293c99d4f31`.
Its extracted class source SHA is
`6f5ab2b8772544a1a6eda4d097c31b1d5e91588cef82750f4c14f841d0651713`.
The real `tokenize`, `load_model`, `encode_from_tokens`,
`encode_from_tokens_scheduled` and `add_hooks_to_dict` methods run unchanged.
Extraction avoids importing unrelated large VAE and diffusion constructor paths;
it does not rewrite the selected methods or their branch conditions.

The new cases also execute actual `Gemma4Model` / `SDClipModel` token-weight,
mask, reset/options and forward methods, the actual `Gemma4UnifiedBase` text
forwarding, actual `Gemma4Transformer`, and actual `LTXAVTEModel` projection.
They do not reuse the previous synthetic SDClip encoding function. The actual
`Gemma4UnifiedTokenizer` uses the same pinned local tokenizer JSON, SHA
`cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f`.
Additional helper-source hashes are recorded in the CPU evidence and checked
before execution. No Gemma3 tokenizer assumption is introduced.

## Explicit artificial boundaries

- `CLIP(no_init=True)` bypasses production construction/residency. Its patcher is
  a CPU fixture; `load_models_gpu` is denied except for a recording no-op seam.
  The real LTX memory estimate is calculated but is not a measured memory need.
- The actual Gemma4 multimodal wrapper is initialized with only a tiny random
  text transformer (hidden width 8, one layer, two heads). No vision/audio
  projector is constructed and no multimodal input is allowed by this proof.
  All floating parameters and buffers are assigned explicit fixture values,
  including the otherwise uninitialized `layer_scalar` buffer.
- Hook schedules provide synthetic keyframes and record `patch_hooks` calls;
  they do not apply real adapter weights. They exercise the actual CLIP schedule
  control flow and conditioning metadata, not LoRA hook numerical behavior.
- Cache retrieval is simulated by retaining the returned conditioning object.
  Comfy's graph executor, node cache, eviction and cross-Run cache identity are
  not executed. A fresh witness with no encode remains unresolved; the old
  witness ticket remains an old ticket and gains no new execution assertion.
- The original 13 bridge cases retain their documented synthetic SDClip/CFG
  shells; the 11 added cases separately exercise the real CLIP/SDClip chain.
- All parameters are random CPU fixture data. There are no trained weights,
  GPU calls, network calls, live hooks, package changes or semantic claims.

## Observed behavior

The ordinary scheduled entry point takes the unscheduled branch when no forced
hooks exist or scheduling is disabled. It preserves `pooled_output` and
`unprocessed_ltxav_embeds`. The observer witnesses the actual one-batch token
rows and returns the same conditioning tensor/container/metadata identities;
encoding and observation leave token inputs and CPU RNG unchanged.

With forced hook schedules enabled, the pinned CLIP implementation emits
`clip_start_percent` / `clip_end_percent` and does not propagate the LTX
`unprocessed_ltxav_embeds` extra. Even a one-entry schedule is therefore
unresolved under the current bridge contract. Multiple schedules, schedule
metadata, explicit conditioning hooks and empty filtered schedules also remain
unresolved. Their original results and caller metadata are preserved.

Range filtering keeps an interval that touches the requested boundary. The
fixture checks that `[.25,.5]` and `[.5,.75]` both survive an exact `.5` boundary;
this is the actual `<` / `>` behavior, not an inferred sampler rule.

The actual SDClip token-weight encoder concatenates multiple sections along the
sequence dimension of one output. The bridge refuses this ambiguity even though
its output batch dimension is 1. The earlier synthetic wrapper had preserved a
batch dimension of 2, so this is additional real-owner coverage.

Repeated words resolve to distinct original-string offset groups using actual
executed IDs. Foreign source, cloned or mutated conditioning, escaped
parentheses, embedding/special-template input, weighted rows and multiple token
batches cannot gain a resolved mapping. The weighted-row fixture happens to
return a finite tensor; observation preserves its exact bytes and still refuses
mapping. That is not a general promise about arbitrary weighted/multimodal input.

An interruption after a scheduled encode propagates the exact original
exception object. The observer removes its own method and projection hooks.
The pinned CLIP schedule method itself does not finally-reset the hook schedule
on that exception path. Baseline and observed runs retain the same original
hook state; this research does not silently change that lifecycle owner.

## Validation and use

The combined CPU run executes 24 actual test cases (13 existing, 11 added),
with no failures or skips. The runner denies socket connections, tensor-file
loading and residency calls outside the explicit fixture seam; CUDA remains
uninitialized. Before/after parent pack hashes match.

Five deliberately broken in-memory variants verify that the tests detect:
unsupported schedule metadata acceptance; a false new-encode claim from cached
conditioning; accepting an equal clone as the original tensor; swallowing an
original encode exception; and changing the actual CLIP touching-boundary rule.
Mutation runs use separate scratch outputs and never alter installed source.

Run from the checkout using the installed CPU-capable Comfy interpreter. Replace
the source and tokenizer paths below with the local hash-matching files; keep
the output directory outside both checkouts:

```sh
/path/to/ComfyUI/venv/bin/python -B scripts/prism-attention-bridge-cpu-proof.py \
  --comfy-root /path/to/ComfyUI \
  --tokenizer-json /path/to/tokenizer.json \
  --output-dir /tmp/cockpit-attention-clip-proof
```

The recorded results used a scratch overlay. The command above runs the same
proof against the checked-out source; it does not require the historical patch
or temporary overlay runner.

## Remaining runtime boundary

This narrows the earlier CLIP scheduling uncertainty, not the entire production
encoder/cache path. A future sidecar still needs an explicit cache-origin ticket
bound to the exact conditioning/source identity, a distinct current Run/prompt
capture identity, installed node/pack verification, actual CFG/residency and
executor integration, bounded receipt adoption, and scoped GPU video/audio
parity. It must not label a retained conditioning tensor as newly encoded, or
interpret post-connector spatial relevance as literal character identity.
Existing historical pack IDs, private artifacts and exact-scope readers remain
unchanged.
