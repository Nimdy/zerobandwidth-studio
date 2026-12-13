# Pinned conditioning observer: CPU implementation proposal

This document records the historical CPU implementation slice. For the later
installation, receipt reader and first live Run's unresolved encoder evidence,
see [the current bootstrap status](prism-attention-sidecar-bootstrap.md#current-status--2026-09-30).
The implementation and validation claims below retain their original CPU scope.

This adds one distinct `CockpitAttentionConditioningV1` V3 node to the proposed
`cockpit-attention-v1` sidecar. It extends the frozen 23-path bootstrap proposal;
it is not installed, selectable, receipt-qualified, or GPU-qualified. The parent
`cockpit-taps` pack remains byte-identical. No production workflow or catalog
changes belong to this slice.

The node accepts positive, negative, frame rate and the original encode ticket.
It calls the current mapped original `LTXVConditioning.execute` exactly once and
returns that same `io.NodeOutput`. An original exception escapes unchanged,
without retry. Unknown metadata, types, schedules, source mismatches or ticket
origins prevent a witness while preserving the original execution and output.
An absent mapped original is an execution error; there is no alternate conditioner.

The ticket retains its original encoder conditioning and encoder witness. One
separate frozen transformation record holds exact input/output references and
bounded immutable byte stamps. Attempts saturate at two; a repeated transform
invalidates the transformed binding. There is no object-ID registry, cache miss
injection or extra encode. Each guider may use the exact original container or
the exact witnessed positive output, with unchanged entry, metadata, embedding,
pooled value, device/shape/stride/offset and byte stamps. Equal tensor bytes,
list copies, forged metadata and stale cross-prompt cache entries do not qualify.

Only one conditioning entry with the exact unprocessed flag, optional pooled
Tensor/null and optional numeric frame rate is supported. Positive input must
still match the encoder snapshot. The negative input is checked for nonmutation
and an exact frame-rate-only transformation, including an existing overwritten
frame rate. This does not create negative-token provenance. The combined embedding
and pooled input is capped at 64 MiB; metadata is never arbitrarily serialized.
No tensor is created merely to fill a missing measurement.

Runtime checks bind the loaded mapped class, actual helper function, original
NodeOutput methods and V3 normalization method to pinned source/helper/API bytes
and compiled code. The descriptor carries those hashes plus current prompt/node
IDs and the new full sidecar identity. The original parent writer identity stays
separate. These are provenance checks in an ordinary Python process, not a
sandbox against arbitrary mutation of module globals or the process itself.

## Actual CPU validation

The proof executes the prior 38 bridge, encoder and bootstrap tests and nine new
conditioning tests. All 47 pass with zero failures, errors or skips. It imports
the complete installed pinned `nodes` and `execution` modules, registers the
proposed files through the actual custom-node loader, validates the V3 schema,
and exercises actual V3 dispatch and NodeOutput normalization. A profiler checks
one original execute and the exact returned object. Original error identity is
also checked without replacing the real failing helper's container behavior.

A full `PromptExecutor` graph runs the actual tiny encoded conditioning through
the mapped original conditioner and both observed guider stages. A second prompt
reuses the actual executor's cached encoder and conditioner, changes a downstream
selection, and produces an unresolved current observation without re-encoding.
Parent stream, session and manifest implementations write only temporary files.

The proof's input-provider and sample nodes are explicit fixtures. CLIP
construction/residency and the CFG sampling shell remain the earlier bounded
fixture seams. The actual encoder scheduling, projection, connector, patchifier,
attention and parent observer methods execute with tiny random CPU tensors.
This is a bounded graph/executor integration test, not a production LTX render.
Trained weights are never loaded, network calls are forbidden, `args.cpu` is set,
`CUDA_VISIBLE_DEVICES` is empty, and CUDA remains uninitialized. The complete
source modules import successfully in that configuration; no 5090 is accessed.

Deliberate mutation evidence is recorded separately for copied return objects,
a duplicate original call, tensor-equality substitution for output identity,
trusting disk bytes without loaded helper verification, repeated transformation
acceptance, and cross-prompt cache acceptance. The successful proof and mutation
runs remain separate artifacts.

## Remaining boundaries

There is no production graph/package/configuration identity, installation,
GPU cost or parity result, typed attention receipt reader, or artist-facing map.
The later reader must bind accepted graph edges (encode → observed conditioner →
both guiders), current prompt and Run, both runtime-pack identities, pinned source
witnesses, exact indexed tensor bytes and frame-rate evidence. A generic parent
manifest alone does not establish those facts. Old parent parity cannot certify
this new pack. Contextual attention rows do not establish causal influence, word
meaning, face quality or character identity.

New source bytes change the proposed sidecar's identity; the prior bootstrap
pack's identity is historical and not relabeled. Existing observer/bridge bytes
and the installed parent pack remain unchanged. The frozen bootstrap overlay stays
as historical evidence. The existing sidecar proof entry point delegates to the
new conditioning proof for this current source tree; that proof reports its wider
and still bounded executor scope explicitly.
