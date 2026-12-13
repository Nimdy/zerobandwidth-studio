# Attention sidecar: capture evidence and bootstrap history

## Current status — 2026-09-30

The proposal below records an earlier CPU slice. V1 has since been installed on
the Spark with a separate Lab package and receipt reader. Its first matched live
Run completed with identical decoded video planes to the parent control, but
both attention observations were unresolved (`encoder ticket unavailable`). No
attention tensors were captured. Audio differed; neither attention capture nor
whole-output parity was qualified by that Run.

A CPU reproduction using ComfyUI's actual `ltxav_te` factory and CLIP scheduling
identified the refusal: the encoder guard requires the base `LTXAVTEModel` type,
while the production factory returns a subclass. The earlier tiny fixture
constructed the base class directly. The corrected, separately versioned V2
sidecar is deployed; V1's graph, runtime bytes and unresolved evidence are retained.

V2's first matched live Run also completed with identical decoded video planes
and different audio. It reached a later refusal in both stages:
`encoder witness unresolved: token offsets do not describe actual executed rows`.
The receipt and original descriptor bytes were verified, and frames 0, 60 and
120 were opened. No attention tensors were captured. A CPU reproduction traced
the refusal to the UI-to-Python boundary: the shipped selection contains
`startUtf16`/`endUtf16`, while the observer expects code-point `start`/`end`.
Renaming fields alone would misread text following an astral character.

V3 adds a strict UTF-16 boundary conversion while preserving the exact prompt
and raw selection JSON in the source and submitted graph. Its regression uses
the actual TypeScript source parser and workflow compiler's public synthetic
DTOs through the encoder, conditioner, both guiders and receipt adoption. It
also preserves integral JSON number spellings accepted by JavaScript, such as
`3e0`, while converting only the observer's internal indices. V1/V2 packages,
runtime bytes and their original unresolved evidence remain unchanged. CPU
capture tests do not establish a live GPU capture or execution parity.

V3's first matched live Run completed on 2026-09-30. The encoder and
frame-rate conditioning were witnessed, but both sampling stages reported
`'function' object has no attribute 'modules'`. Their retained descriptors
contain no attention tensors. Canonical receipt verification passed, and
frames 0, 60 and 120 were opened; decoded video planes matched the parent while
audio and the encoded MP4 differed. This remains an unresolved observation,
not a successful attention capture.

The checkpoint header and pinned constructor explain two missing production
paths: its caption projection is the original identity function, and its text
cross-attention applies ADaLN to the prepared context before passing it to
`attn2`. The earlier tiny fixture disabled those branches. A full forward pass
with the production flags reproduces both mismatches. The separately versioned
V4 preserves the original function and sampler calls, checks the
row-preserving ADaLN formula against the actual target context, and records
both context stamps and the observed operands in witness schema V2. The sparse
measurement remains reconstructed attention mass before the output gate, not
output contribution or an identity score. Existing V1 witness readers remain
available for the older sidecars.

V4's first matched Spark Run (`44dc55c7-5cf2-4d60-9626-9c65cbe9c49e`)
succeeded on 2026-09-30 with witnessed, hash-verified capture files from both
stages. Each retained eight selected queries across 32 heads, 128 dimensions
per head and all 1,024 keys, from block 29 at callback 0. The actual backend
was `attention_pytorch` with BF16 source tensors. Independent float64
reconstruction from the retained Q/K matched all 768 finite group-mass cells
per stage; maximum absolute errors were 5.56e-16 and 4.45e-16. These are
arithmetic reconstruction errors, not image-quality scores.

Frames 0, 60 and 120 and both sparse plots were opened. All 121 decoded video
planes matched the parent control exactly for this one seed pair; decoded
audio and encoded MP4 bytes differed. This establishes a working capture and
its recorded arithmetic, not general output parity or observation overhead.
The plots cover explicit latent-grid samples and contextual text rows before
output gating; they do not locate a face or explain identity causally. The raw
descriptors retain their earlier conservative CPU-only qualification text;
the live receipt and retained bytes establish the narrower observed result
without rewriting that history. V1–V3 artifacts remain unchanged.

## Historical proposal

This proposal adds `cockpit-attention-v1` with distinct `CockpitAttentionEncodeV1`,
`CockpitAttentionGuiderV1`, and `CockpitAttentionManifestV1` node IDs. It does not
install the pack, register a workflow package, edit an existing graph or catalog,
submit a job, or qualify an attention display. The existing `cockpit-taps` pack
remains exactly `3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8`.

## Loaded ownership

Importing the sidecar does not import another copy of `cockpit-taps`. At use,
`NODE_CLASS_MAPPINGS.CockpitObservingGuider` identifies the already-loaded class,
its actual module, and the matching parent manifest/latent classes. Bounded
regular-file reads verify all three parent Python files. The existing parent's
pack hasher verifies the complete directory identity. Checked parent methods and
writer functions must have the exact compiled code and module globals owner of
those pinned bytes. This is an execution provenance check within one process,
not a sandbox against arbitrary mutation of Python globals or dependencies.

The sidecar preserves the previous observer bytes. Its bridge is a vendored copy
with one explicit relative-import adaptation (`from .observer ...`); this is a
new whole-file hash, not the earlier bridge file's identity. The existing parent
pack hasher identifies all four new sidecar files. The descriptor records that
complete sidecar identity and the unchanged parent writer identity separately.

## Delegation and evidence

The encoder calls the existing pinned `CLIPTextEncode.encode` once, observing
its actual tokenization and `CLIP.encode_from_tokens_scheduled` call. It does not
force a cache miss, call a second encode, replace the attention backend, or alter
conditioning. It returns the exact original conditioning object plus a scoped
in-memory witness ticket. Original exceptions propagate without a retry.

The guider subclasses the existing observing guider through the frozen bridge.
The parent retains real prediction, optional arm execution, callback and stream
ownership. The sidecar observes one selected actual callback, one target block,
and bounded query rows; it never guesses a callback from sigma. Original sample
and callback object identities and exceptions remain intact. Temporary hooks are
removed. An observation or sidecar write failure stays advisory.

The parent `_Stream`, `open_session`, retention and manifest owners write the
additional `picture-text-v1` stream. When setup cannot establish conditioning
provenance but the writer is available, the current stream records an unresolved
witness and no tensor. A duplicate stream label cannot overwrite prior bytes.
If the disk writer itself fails, only the in-memory unresolved result exists;
this proposal does not promise a durable receipt for failed filesystem writes.
The parent `complete` field means sampling completed, not that attention was
witnessed. `attentionWitness.status` is the independent result. The manifest
wrapper delegates the exact original result object and exception.

The node knows the actual Comfy prompt ID and sampler node ID. It does not know
an independently verified Cockpit Run ID: `runId` remains null and `runBinding`
is `unresolved-until-receipt`. A future receipt owner must bind the accepted
prompt to the Run. A cached ticket from another prompt is unresolved; the
sidecar does not relabel its origin or re-encode to create a fresh witness.

## What the CPU proof executes

The proof runs the 24 previously frozen bridge/CLIP cases and 14 bootstrap cases.
It imports the complete actual pinned parent pack once. The core
`CLIPTextEncode` and `CLIP` class ASTs are compiled unchanged from the pinned
installed files. Actual SDClip/Gemma4 wrappers, LTX projection, connector and
attention methods operate on tiny randomly initialized CPU tensors. The actual
parent stream, session and manifest implementations write only temporary test
files. Every indexed tensor is read and hashed by the parent manifest owner.

The class constructors, model residency, global nodes registry and CFG sampling
shell have declared fixture seams. The proof does not execute Comfy's graph
executor, load trained model weights, initialize CUDA, or access the network.
It verifies original result objects, exception identity, backend call count,
RNG preservation, hook cleanup, stale-ticket refusal, pinned loaded-parent code,
source drift and immutable stream behavior. Deliberate mutations must fail the
corresponding behavioral regressions; their outputs remain separate from the
successful proof.

## Boundaries before a usable lane

- Persistent encoder cache-origin provenance is absent. A cached cross-prompt
  conditioning ticket remains unresolved without forcing an encode. A later
  explicit cache-origin contract is separate work.
- The bootstrap requires the original conditioning container. Transformations
  such as `LTXVConditioning` can create a new container; preserving and verifying
  their metadata is unimplemented. The proof must not imply an existing full
  two-stage graph is already supported.
- Existing limits remain unchanged. StageWitness separately permits at most
  131,072 total query-grid rows. The budget receives the SELECTED query count
  (this sidecar permits up to64), not the total query count; its function caps
  selected queries and context keys at4,096, with a64MiB capture budget. The
  new CPU case executes the actual16×17×30 grid (8,160 total rows), captures64
  selected rows, and preserves the original output with two tiny heads of
  dimension4. This proves sparse-row wiring for that grid, not production
  model/GPU cost, memory usage, or full-resolution generation. The earlier
  revision incorrectly applied the selected-row cap to the entire grid; this
  revision corrects that claim without changing observer or bridge bytes.
- A generic parent manifest verifies indexed bytes. It does not establish the
  separate attention witness. Existing stream projections omit some new fields.
  A future bounded typed reader must verify the descriptor, current accepted
  graph's encoder/guider/manifest nodes, both pack identities, all source/token
  and query-grid facts, original tensor hashes, and Run/prompt receipt binding.
  Missing or invalid attention must remain additive and cannot establish output
  readiness. This proposal deliberately adds no receipt writer or reader.
- New graph/package/configuration identity and actual executor/GPU parity are
  still required. Old parent observational PASS does not transfer to this pack.
  Reconstructed values describe attention to contextual post-connector rows;
  they are not causal attribution, isolated word meaning, face quality, or
  identity evidence.
