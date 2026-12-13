# Picture-to-text attention: witnessed CPU chain, version 1

This is a scratch research continuation of `prism-picture-text-attention-v1.md`.
No node is registered, no existing pack file changes, and no live capability is
qualified. The existing `cockpit-taps` pack stays byte-identical at
`3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8`.
The new witness helper depends on the preceding attention observer proposal;
apply neither to a running worker.

## Exact observed seams

1. The future encoder node must call the existing `CLIP.tokenize` and
   `encode_from_tokens_scheduled` owners with the exact artist text. Its scoped
   `EncoderWitness` observes the explicit `LTXAVTEModel.encode_token_weights`
   instance and its underlying encoder call, without replacing their outputs.
   The actual returned attention mask must match the one executed token batch;
   the real projection's input must have exactly the unpadded row count. The
   returned conditioning must be the same tensor object, with only the ordinary
   pooled output and `unprocessed_ltxav_embeds` metadata. Schedules, hooks,
   transformed token input, extra batches and changed tensors are unresolved.
   Actual Gemma4 tokenizer configuration is checked independently by its
   serialization SHA, alongside the original extracted tokenizer tensor SHA.
   Offsets are computed from the exact prompt inside the witness, never supplied
   as an unrelated precomputed encoding. Repeated occurrences stay distinct.
2. `LTXAV.extra_conds` in pinned `comfy/model_base.py` calls the actual
   `LTXAVModel.preprocess_text_embeds` after its device/dtype conversion. The
   stage witness matches that input to the previously observed projection,
   records the video connector's actual input/output and actual concatenated
   processed context, and witnesses the connector's register expansion. A
   byte-identical dtype conversion is allowed; changed contents are not. The
   connector's self-attention mixes content at every position. Original positions
   survive; an output row is neither an isolated word nor proof of identity.
3. Inside the actual selected real prediction, the witness brackets
   `LTXAVModel._process_input`, observes the explicit `SymmetricPatchifier`
   instance, and checks its actual coordinates against its full unit-patch
   t-y-x grid. It observes `_prepare_context`, then confirms that exact prepared
   context and picture-row count at the explicitly named block's `attn2`.
   Guide/reference/filtering paths and multiple batches refuse observation.
   Existing forward hooks or replaced instance methods are unresolved.
4. A future sidecar subclass reuses the existing Prism
   `ObservingGuider.predict_noise` and `_run_arm` owners. It brackets the real
   prediction with the actual `_eval` value and suspends both the stage witness
   and q/k observer context while each arm runs. Its sample wrapper forwards the
   original callback arguments, return, seed and exception unchanged, while
   recording actual intervening evaluation IDs. The existing callback owns the
   boundary; sigma and callback number are never treated as evaluation identity.
   A selected callback must identify exactly one real evaluation. Actual Euler
   and Heun tests demonstrate why this restriction is necessary.

The q/k observer is constructed only after actual query and context preparation,
using the witnessed row mapping/grid. The selected callback joins the two records.
No backend replacement is introduced. The original backend still runs once.
The record binds separate bridge and observer source hashes, existing writer pack
hash, Run/prompt/node/stage, installed source pins, mask/projection/connector/grid
hashes, callback and actual evaluation, and the existing bounded private capture.
The TypeScript parser checks this closed chain; parsing alone is not evidence that
an untrusted supplied JSON was ever executed. Future intake still needs its
existing receipt/manifest/artifact authority.

Witness helpers preserve unknowns. Setup ambiguity and measurement failures are
advisory; original model/encoder/sampler exceptions propagate. Hooks and instance
methods are removed on all exits. The callback wrapper retains positional as well
as keyword callback behavior. Prepared context references are released after the
selected prediction; connector output references are not retained separately from
existing conditioning. Each metadata/lineage tensor operation is bounded at
16 MiB, actual query coordinates at 131072 rows, and intervening evaluation IDs at
9 entries (the ninth refuses observation). These are prototype CPU work/copy
limits, not measured process RSS/VRAM or admission floors. The separate 64 MiB q/k
reconstruction budget remains unchanged. No large all-layer encoder embedding
copy or full attention matrix is made.

## CPU proof and remaining gaps

Run the proposed script only with explicit installed source/tokenizer paths and
an output directory outside the checkout and Comfy tree:

```sh
/path/to/cpu-capable-python -B scripts/prism-attention-bridge-cpu-proof.py \
  --comfy-root /path/to/pinned/ComfyUI \
  --tokenizer-json /private/extracted/tokenizer.json \
  --output-dir /tmp/attention-bridge-proof
```

For scratch review, `--overlay` reads all proposed modules/tests in memory from a
JSON source overlay. It materializes no source. The runner checks all source pins
before installed model imports, hides CUDA, fixes CPU threads at 2/1, denies network
connections and model tensor file loads, and configures `attention_pytorch` only
inside the isolated proof process. It uses random small CPU parameters, never
trained model weights. Its fixture stream is explicitly synthetic and private.

The proof runs the actual installed Gemma4 tokenizer and Gemma4Transformer with a
small random configuration behind a **synthetic SDClip wrapper**; the actual
LTXAVTEModel constructor/projection; actual Embeddings1DConnector; actual AV input
and context methods; actual CrossAttention; and original Euler/Heun functions.
The pinned existing Prism prediction and arm method bodies run with a **synthetic
CFG superclass**, avoiding runtime/model-management imports and jobs. These
substitutions are visible test seams, not a claim that the complete production
encoder, CFG machinery or full backbone ran. The sidecar sample forwarding proof
uses a synthetic sampler owner. Full renderer parity remains mandatory.

The proposed pure parser fixture comes from that executed small CPU chain, with
synthetic Run IDs and synthetic artifact storage facts. It contains no private
artist prompt or real model payload. A real live record is not imported into Git.
The private mapping is excluded from the public summary helper.

Remaining runtime work: an explicit encoder-node/conditioning connection,
actual CLIP scheduling and model-residency integration, the sidecar's installed
class/pack resolution, manifest adoption and bounded artifact revalidation,
actual per-call Spark backend confirmation, resource-delta measurement, and
five-take parity at two seeds with video/audio scope separate. No attention map,
semantic interpretation, face identity verdict or artist acceptance follows from
these CPU tests.

## Future pack and graph versioning

Keep the existing `comfy-nodes/cockpit-taps` directory, installed pack, class names,
package IDs, template revisions and historical receipt readers intact. Introduce
an independent `cockpit-attention-v1` pack with unique encoder, observing-guider
and manifest node names. Its own complete pack hash must cover these helper bytes
and its dependency declaration; an observer-module hash is not a full pack hash.
Resolve the already-loaded old Prism owner from its registered node's actual
module, verify its loaded `PACK_SHA256` and source-file bytes, and reuse those class
objects. Do not import another loose copy of the old pack under an alias or
mutate its registrations. An unknown parent produces unavailable observation.

A future installer addition may install both named packs after the GPU is idle;
this proposal changes no installer or live service. New attention template/package
IDs (for example `ltx25-t2v-prism-attention-v1` and its adapter variant) reference the
new node names and explicit provenance connection. Existing templates are not
rewritten. The current exact-configuration certifications remain scoped to the
old package/revision/pack and readable while new packages remain pending. An old
PASS cannot qualify the new capture pack, another adapter/strength, prompt, seed,
geometry or decoder. New parity must be independently recorded through the
existing receipt owner.

Extend the existing private Prism manifest/artifact owner with a separately
versioned attention stream contract and additive measurement evidence; preserve
old tap streams and old readers. The new manifest must bind both parent and
sidecar pack bytes, accepted graph/node identity, witnessed private conditioning,
and rehashed artifact bytes. It must never let a measurement replace output
verification, execution success or artist acceptance. None of this deployment,
manifest integration or GPU qualification is implemented by this research patch.
