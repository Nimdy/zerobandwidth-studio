# Phase work packages

**Status: specification only.** All 144 work items are planned; none is an implementation or benchmark result. The IDs in this document are generated from [implementation-plan.json](implementation-plan.json). Update that file and this rendering together.

## How to execute

Each phase lists its dependencies, concrete work, proposed source locations and exit gate. The listed paths are implementation targets, not a claim that they already exist. Read the architecture and format contracts before making code changes. Tasks are sequential by default to avoid hidden dependencies; use parallel worktrees only for independently owned modules after contracts are frozen.

A research phase can finish with a supported negative result. A missing hardware run, unavailable key, unknown theorem or failed test cannot be relabeled as success. Record blocked tasks precisely and continue independent work. Each item requires its exact source revision, verification scope, result and remaining limitations.

## P00 — Repository baseline and mathematical provenance

**Track:** foundation · **Depends on:** none · **Status:** planned

Freeze the actual implementation context and distinguish externally checked mathematics from locally reproduced evidence and useful algorithms.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `docs/riemann/`, `lib/riemann/sources/`, `scripts/riemann/proof/`.

**Exit gate:** A baseline record, source register and scoped theorem catalog exist; every missing proof replay is explicit. Engineering can proceed without a full proof build.

### P00-T01 — Reconcile the current Studio tree

**Task prerequisites:** phase entry conditions only.

Read AGENTS, both rig docs, SECURITY, the completion matrix and relevant issues. Record origin, branch, HEAD, dirty paths, protected lanes, current source/build identity when available, and the difference from the planning baseline. Use an isolated worktree for implementation.

**Acceptance:** No unrelated work is overwritten; each proposed seam is resolved against the current tree; stale path differences are documented before code changes.

### P00-T02 — Pin primary mathematical sources

**Task prerequisites:** P00-T01.

Create immutable source records for the community proof, target declarations, toolchain, comparator and primary verification reports. Separate publisher hashes from locally computed hashes and record license status.

**Acceptance:** Every algorithm-dependent source has an immutable identifier, retrieval scope and source URL; unknown identities stay null; no proof source is vendored by assumption.

### P00-T03 — Catalog exact hypotheses

**Task prerequisites:** P00-T02.

Resolve the five RH/Dirichlet-L-function entry points and aliases. Describe domains, exceptions, transitive axioms and exact hypotheses. Create independent external/local verification fields.

**Acceptance:** The catalog cannot silently label Dirichlet GRH as arbitrary-L-function GRH or turn third-party checking into a local pass.

### P00-T04 — Build a bounded proof inspection workflow

**Task prerequisites:** P00-T03.

Specify staged acquisition, challenge export, clean build, statement comparison, axiom audit and independent replay. Sandbox source execution; require disk/RAM/time preflight and preserve cancellation logs.

**Acceptance:** Ordinary Studio install/start/test does not download or build the proof; a small synthetic fixture exercises isolation and budget refusal; full replay may remain resource_blocked.

### P00-T05 — Index computationally relevant declarations

**Task prerequisites:** P00-T04.

Build a paged dependency-index prototype from pinned elaborated metadata, beginning with reachable declarations and classifying finite bounds, witnesses and nonconstructive steps.

**Acceptance:** Every displayed edge has an origin and version; sampled edges match metadata; a partial index is labeled partial; no huge graph loads into Next or the browser.

### P00-T06 — Create theorem-to-algorithm cards

**Task prerequisites:** P00-T05.

Implement cards recording exact source statements, effective constants, finite pseudocode, bit complexity, precision, baseline and experiment budget. Include the route of validating a formerly conditional algorithm.

**Acceptance:** At least one candidate is assessed in full even if the decision is no_algorithm or constant_unknown; citations identify the actual lemma rather than a broad proof URL.

### P00-T07 — Freeze the initial research hypotheses

**Task prerequisites:** P00-T01, P00-T02, P00-T03.

Register modular/lifting, prime-bound and zeta-predictor hypotheses with matched controls, holdout policy, stopping conditions and primary metrics. Classify existing, RH-inspired and RH-derived methods separately.

**Acceptance:** No experiment can claim proof derivation without a linked card; numerical and security targets are hypotheses, never baseline measurements.

### P00-T08 — Publish the foundation disposition

**Task prerequisites:** P00-T07.

Write a concise machine-readable and human-readable provenance report with unresolved questions, runnable tracks and precise blocked dependencies. List the exact state of optional indexing, local proof replay and algorithm extraction even when they are blocked; this disposition does not relabel them complete.

**Acceptance:** A local proof limitation blocks only the dependent claim/task; baseline implementation remains eligible; there is no invented discovery or proof result.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P01 — Domain contracts, limits and dependency locks

**Track:** foundation · **Depends on:** none · **Status:** planned

Make the new subsystem understandable to TypeScript, Python, the CLI, the UI and historical readers before adding execution.

**Hard task prerequisites:** P00-T01, P00-T02, P00-T03, P00-T08. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/contracts.ts`, `lib/riemann/limits.ts`, `lib/riemann/capabilities.ts`, `lib/riemann/codecs/registry.ts`, `scripts/riemann/dependency-lock.json`.

**Exit gate:** Versioned contracts, conservative limits, fixed providers and synthetic contract fixtures are reviewed and frozen for v1.

### P01-T01 — Define Riemann domain identities

**Task prerequisites:** phase entry conditions only.

Add types for DatasetRevision, ArtifactRef, CodecVersion, TransformSpec, ResearchHypothesis, BenchmarkRun, ExportRun and EvidenceRecord. Keep source identity, compressed identity and encrypted identity distinct.

**Acceptance:** IDs and hash syntax reject malformed values; byte counts use decimal strings at JSON boundaries where required; no float equality is used for byte integrity.

### P01-T02 — Define state machines and reason codes

**Task prerequisites:** P01-T01.

Define requested/queued/claimed/running/finalizing/completed/refused/failed/cancelled states with evidence substates and stable reasons. Distinguish candidate correctness from performance promotion.

**Acceptance:** Illegal transitions fail under concurrent updates; unknown/not_run has its own representation and cannot coerce to success.

### P01-T03 — Freeze v1 format scope

**Task prerequisites:** P01-T02.

Specify the raw-file payload, bounded chunk frames, exact metadata representation and terminal rolling commitment. Use a single declared raw or Zstd policy per v1 payload, with per-chunk RAW fallback; reserve experimental transform IDs outside the production allowlist.

**Acceptance:** Every integer has width/endian/bound rules; unknown major versions and unsupported required features refuse; absent metadata cannot be reconstructed by guessing.

### P01-T04 — Specify provider and decoder contracts

**Task prerequisites:** P01-T03.

Separate codec, predictor, envelope, dataset adapter and evidence writer interfaces. Give encode/decode cancellation, memory and output budget contracts; decoder works offline without proof sources or an LLM.

**Acceptance:** A fixed fixture is decoded with only the documented format dependencies; provider selection is fixed before a run and fully recorded.

### P01-T05 — Freeze dependency installation

**Task prerequisites:** P01-T04.

Pin Python compression packages and the official age implementation per supported architecture by version/source/hash/license. Keep research-only tooling separate from Studio runtime and current ComfyUI environments.

**Acceptance:** A missing provider returns unavailable with a repair instruction; no request downloads code or falls back to an unrecorded executable from PATH.

### P01-T06 — Define quotas and admission profiles

**Task prerequisites:** P01-T05.

Set initial chunk, metadata, entry-count, expanded-byte, elapsed-time, scratch-disk and RAM budgets with an operator-visible profile. Derive available capacity from existing owners.

**Acceptance:** Overflow, hostile declared sizes and budget exhaustion refuse before large allocation; policies do not lower existing guardian floors or silently claim 5090 support.

### P01-T07 — Create schema and canonicalization fixtures

**Task prerequisites:** P01-T06.

Add shared JSON fixtures for TS/Python validation, UTF-8 rules, signed-zero/NaN bit preservation and canonical receipt hashing. Exclude secrets and private filesystem paths.

**Acceptance:** Both implementations agree on valid/invalid examples; duplicate keys, nonfinite JSON numbers and unknown critical fields are handled exactly as documented.

### P01-T08 — Record architecture decisions

**Task prerequisites:** P01-T07.

Add decision records for existing-worker integration, Python first, age envelope, raw fallback, research quarantine and frozen decoder compatibility.

**Acceptance:** Every decision states alternatives and reversal cost; proposed files are not described as existing or implemented before their commits land.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P02 — Durable jobs, storage and recovery

**Track:** engineering · **Depends on:** P01 · **Status:** planned

Give all new work the same durable ownership and resource accounting as Studio so a benchmark cannot bypass rendering or disappear on restart.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/job-server.ts`, `lib/riemann/store.ts`, `lib/riemann/storage.ts`, `lib/projects/gpu-job-store.ts`, `lib/projects/render-job-server.ts`, `lib/projects/gpu-busy.ts`, `lib/projects/queue-admin.ts`, `lib/server/sqlite.ts`.

**Exit gate:** A bounded synthetic job can enqueue, run, cancel, recover and publish exactly once under the existing worker; no second claim loop or untracked child exists.

### P02-T01 — Map every worker discriminator

**Task prerequisites:** phase entry conditions only.

Find all JobKind switches, SQL predicates, busy checks, lease rules, restart blockers and queue labels. Add riemann-task using the existing owner, including forensic-only shared-memory predicates that otherwise omit it. Keep jobClass=gpu for the existing shared scheduling lane and store executionClass=cpu|cuda separately. Cover activeGpuJob, claimNextGpuJob recovery-owner filters and all direct/worker/maintenance shared-memory predicates; exclude the active job itself and queued followers in worker admission.

**Acceptance:** A deliberate competing render/forensic/riemann claim demonstrates mutual exclusion; a new job kind cannot evade stop/sync guards or be mislabeled as GPU execution.

### P02-T02 — Add additive persistence

**Task prerequisites:** P02-T01.

Add versioned Riemann tables through the existing SQLite migration owner for immutable specs, runs, events, artifacts and decisions. Include foreign keys, unique idempotency constraints and attempt numbering.

**Acceptance:** Fresh and upgraded disposable databases work; old readers tolerate new tables; rollback reports schema effects without restoring over new data silently.

### P02-T03 — Implement immutable input resolution

**Task prerequisites:** P02-T02.

Resolve Studio artifact IDs through current owners, open no-follow file descriptors, record size/hash and verify bytes while streaming. Never accept an arbitrary browser-supplied server path.

**Acceptance:** Missing, replaced, truncated, hard-linked or symlinked inputs fail with named reasons; a hash mismatch cannot create a successful receipt.

### P02-T04 — Implement private staging and publish

**Task prerequisites:** P02-T03.

Create per-attempt 0700 directories and 0600 files; stream bounded output to exclusive .part names, fsync as required, then atomically publish completed objects under content identity. Reserve simultaneous worst-case compressed, encrypted, restored and verification staging bytes; disk pressure never permits publishing decrypted prefixes early.

**Acceptance:** Disk-full and kill-during-finalize leave no adopted partial output; retained diagnostics and cleanup ownership are explicit; existing originals are never modified.

### P02-T05 — Implement owned subprocesses

**Task prerequisites:** P02-T04.

Use fixed executable paths and argv with shell disabled, sanitized environment, bounded stdout/stderr, process group termination and parent-death behavior. Extend the existing ownership mechanism rather than cloning a competing scheduler. Process supervision is not a sandbox: verify the required filesystem/network/resource containment for each runner separately; the Prism bounded_cpu wrapper alone does not establish it.

**Acceptance:** Timeout, parent death and cancel terminate the entire child tree; child output cannot select a new executable, write arbitrary paths or grow memory without a bound.

### P02-T06 — Implement idempotency and checkpoints

**Task prerequisites:** P02-T05.

Bind idempotency to immutable input/spec/provider versions. Checkpoint only completed verified chunks; stale worker generations cannot publish. A failed encryption attempt starts a fresh envelope. V1 has one execution attempt per run: recovery observes that attempt; a confirmed dead incomplete execution becomes failed/interrupted. Reuse of verified compression checkpoints occurs in a new linked retry run after full source/spec/provider revalidation, never by resurrecting an old encryption attempt.

**Acceptance:** Duplicate request does not double-run; changed input/spec with the same key returns conflict; resumed encode validates chunk digests and never appends to old encrypted output.

### P02-T07 — Connect events and queue lifecycle

**Task prerequisites:** P02-T06.

Expose structured progress by stage, byte counts and heartbeat; use existing queue snapshot and cancellation flow. Detect stalled ownership using durable leases, not process-name matching.

**Acceptance:** Restart and stale-generation fixtures reach a truthful terminal/recoverable state; queue emptiness cannot be reported while a governed child still runs.

### P02-T08 — Exercise recovery faults

**Task prerequisites:** P02-T07.

Run targeted faults: killed worker, lease loss, network-disconnected UI, source drift, ENOSPC, corrupt checkpoint, provider exit and interrupted finalize on disposable data.

**Acceptance:** Every fault preserves source bytes and produces a retrievable reason; no success is inferred from a file existing or an exit wrapper returning zero.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P03 — Corpus registry and reproducible measurement

**Track:** engineering · **Depends on:** P02 · **Status:** planned

Create the evidence system that can answer faster than what, on which data, under which limits, before novel candidates are selected.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/datasets/`, `lib/riemann/benchmarks/`, `scripts/riemann/benchmark.py`, `tests/fixtures/riemann/`.

**Exit gate:** Pinned baseline runs on development fixtures produce auditable bytes, timing and resource records; performance promotion is disabled until held-out qualification.

### P03-T01 — Build a dataset manifest

**Task prerequisites:** phase entry conditions only.

Record dataset ownership/license, immutable file hashes, source family, dimensions/dtype, byte order, split, expected size and allowed adapters. Store private payloads outside git.

**Acceptance:** Manifest drift invalidates a run; all fixtures are synthetic or appropriately sourced; project-relative IDs replace private paths in exported reports.

### P03-T02 — Generate positive and negative controls

**Task prerequisites:** P03-T01.

Create deterministic fixtures for text/JSON, smooth integer sequences, float bit patterns, random bytes, precompressed PNG/JPEG/MP4, encrypted bytes, sparse and high-entropy tensors and point records.

**Acceptance:** Generators record seeds and versions; negative controls show overhead honestly; float fixtures cover all special bit patterns supported by the codec.

### P03-T03 — Freeze train/dev/held-out splits

**Task prerequisites:** P03-T02.

Split by project/session/model family rather than adjacent chunks. Reserve final holdouts and track every tuning access. Include dictionary/model training time and size.

**Acceptance:** A final holdout cannot be used to tune selection thresholds; reports disclose repeated access or create a fresh qualification set.

### P03-T04 — Implement matched baselines

**Task prerequisites:** P03-T03.

Measure raw, Zstd levels 1/3/9, LZ4, byte-shuffle+Zstd and bit-shuffle+Zstd where applicable; add domain baselines only at their exact reconstruction boundary.

**Acceptance:** Every method sees identical byte inputs, chunk sizes, core budget and I/O boundary; FLAC samples are not compared as though preserving whole WAV files.

### P03-T05 — Implement honest timing

**Task prerequisites:** P03-T04.

Use monotonic clocks, warmup policy, paired randomized run order, repeated trials, cache-state labels and CPU frequency/power context. Separate codec, disk, encryption, transfer and reconstruction timings.

**Acceptance:** Median/p95 and paired uncertainty are computed from saved trial records; truncated, cancelled and failed trials remain visible instead of disappearing.

### P03-T06 — Capture resource and provider provenance

**Task prerequisites:** P03-T05.

Record source/build identity, hardware profile, architecture, OS, provider hashes, thread count, RSS, scratch usage and GPU transfer/sync cost if used.

**Acceptance:** No theoretical CUDA throughput is presented as measured; idle and contended runs are separate and respect existing workload authority.

### P03-T07 — Produce comparable reports

**Task prerequisites:** P03-T06.

Emit JSON/CSV and a report showing full byte accounting, throughput, encode/decode tradeoffs and Pareto candidates. Include all configurations and failures.

**Acceptance:** An external reader can recompute headline metrics from raw trials; the report cannot select only winning files or silently exclude metadata.

### P03-T08 — Validate measurement instruments

**Task prerequisites:** P03-T07.

Use known-size streams, a deliberately slowed provider, incompressible inputs and clock/byte-count sanity checks to prove harness sensitivity.

**Acceptance:** The harness catches injected decode error, missing overhead and excluded preprocessing; this is instrumentation qualification, not a speedup claim.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P04 — Byte-exact reference codec and container

**Track:** engineering · **Depends on:** P03 · **Status:** planned

Deliver a useful lossless payload format with raw fallback, reproducible decoding and complete integrity accounting before adding mathematical transforms.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/container/`, `scripts/riemann/codecs/`, `lib/riemann/codecs/registry.ts`, `tests/riemann-container.test.mjs`.

**Exit gate:** Raw and Zstd v1 payloads round-trip exact bytes, reject malformed inputs and preserve bounded memory across empty, tiny and multichunk files.

### P04-T01 — Implement raw framing

**Task prerequisites:** phase entry conditions only.

Implement magic/version, bounded header and chunk frames with exact integer encoding, lengths and terminal metadata according to the format document.

**Acceptance:** Golden byte fixtures cover empty, single-byte, chunk-boundary and multichunk cases; trailing garbage, premature EOF and duplicate indexes refuse.

### P04-T02 — Implement Zstd provider

**Task prerequisites:** P04-T01.

Stream independent bounded Zstd frames with explicit provider version, level and window policy. Disable unrecorded dictionaries and unrestricted automatic codec choice.

**Acceptance:** Each chunk decodes to its declared size within the memory/output budget; truncated and concatenated unexpected frames cannot bypass limits.

### P04-T03 — Implement total-size raw fallback

**Task prerequisites:** P04-T02.

Choose raw at the declared granularity when compressed representation plus metadata is not smaller; record the decision and include its computation cost.

**Acceptance:** Random and already-compressed fixtures remain byte exact; reports allow small framing expansion and never claim every file shrinks.

### P04-T04 — Implement terminal integrity record

**Task prerequisites:** P04-T03.

Bind header, ordered chunk descriptors, total original bytes, total payload bytes and original SHA-256. Keep accidental corruption hashes separate from cryptographic sender authentication.

**Acceptance:** Deleted, duplicated, reordered or modified chunks fail verification; a fully rewritten unsigned container is explicitly outside authenticity claims.

### P04-T05 — Implement bounded decoder

**Task prerequisites:** P04-T04.

Parse untrusted metadata before allocation, enforce absolute expanded size/entry/time limits, checked arithmetic and allowed codec IDs; validate unknown versions.

**Acceptance:** Adversarial metadata and compression-bomb fixtures terminate within configured budgets; no decoder fetches external tables, executes embedded code or falls back silently.

### P04-T06 — Implement offline inspect and verify

**Task prerequisites:** P04-T05.

Provide documented standalone read-only inspect/verify/decode behavior that needs pinned decoders and explicit outputs, without a running Studio or proof source.

**Acceptance:** A clean offline environment reconstructs fixtures and compares source SHA-256; verification never executes a verifier carried inside an untrusted archive.

### P04-T07 — Build cross-language vectors

**Task prerequisites:** P04-T06.

Publish synthetic framing/manifest vectors and a Python reference with TypeScript contract checks. Keep platform endianness, text normalization and file metadata rules explicit.

**Acceptance:** TS/Python agree on every vector; decoding opaque file payloads never normalizes text, floats or filenames inside the payload.

### P04-T08 — Freeze format v1 compatibility

**Task prerequisites:** P04-T07.

Document compatibility rules and retain a decoder fixture corpus. Never reuse a released codec or transform ID with different semantics.

**Acceptance:** Every future encoder must decode prior v1 vectors; rejected experimental formats remain recognizable and fail clearly without pretending to support them.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P05 — Standard encrypted export envelope

**Track:** engineering · **Depends on:** P04 · **Status:** planned

Protect completed compression payloads with an established streaming encryption implementation while keeping cryptographic research off real-data export paths.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/crypto/age-provider.ts`, `lib/riemann/crypto/recipient-store.ts`, `scripts/riemann/dependency-lock.json`, `tests/riemann-encryption.test.mjs`.

**Exit gate:** The official pinned age provider encrypts/decrypts v1 payloads interoperably; malformed/truncated envelopes and wrong identities fail without adopting plaintext.

### P05-T01 — Pin the official envelope implementation

**Task prerequisites:** phase entry conditions only.

Select and verify the official age release, source identity, build method, architecture, license and executable hash. Restrict v1 recipients to native X25519 and disallow arbitrary plugins.

**Acceptance:** Provider diagnostics show actual version/hash; substitution and missing binaries refuse; no home-grown streaming AEAD format is substituted.

### P05-T02 — Implement public recipient management

**Task prerequisites:** P05-T01.

Store only public recipients with operator labels and fingerprints. Require explicit selection and an owner recovery recipient in a frozen export request. The fixed age-x25519/v1 product profile is self-recoverable: the owner explicitly includes the matching recovery recipient; never append one silently. External-recipient-only export is a future profile.

**Acceptance:** Duplicate/invalid recipients fail; replacing a recipient creates a new spec; public keys are not mistaken for verified real-world identity.

### P05-T03 — Define private identity handling

**Task prerequisites:** P05-T02.

Use owner-selected protected identity references or a dedicated input descriptor for the official provider. Never send private keys to the browser, arguments, telemetry, SQLite or git. Only nonsecret identity registry references may persist in the spec, ledger or browser history; ephemeral scoped authorization handles are consumed host-side and never persisted or traced. Resolve private material and any private locator host-side immediately before launch. The existing job tracer sees the whole payload.

**Acceptance:** Secret-leak regressions examine errors/logs/receipts; unavailable identities report unavailable; exported envelopes do not contain plaintext key material.

### P05-T04 — Implement streaming encryption

**Task prerequisites:** P05-T03.

Pipe the exact completed payload through the provider under an owned child with bounded buffers; record input/output digests and public suite identity. Before a completed v1 encrypted export is published, use a freshly authorized retained recovery identity to decrypt the complete envelope and decode/hash the exact source. No optional verification flag may skip this profile requirement.

**Acceptance:** Equivalent encrypted files differ because of fresh randomness; decrypt recovers the exact payload; completed output requires provider exit success and full finalization.

### P05-T05 — Implement fail-closed decryption

**Task prerequisites:** P05-T04.

Decrypt into private staging, verify complete envelope and payload before exposing or importing any output, and enforce size/disk/time limits throughout.

**Acceptance:** Early decrypted chunks never reach an adopted artifact or browser download before final integrity; wrong key, wrong format and truncation leave no published plaintext.

### P05-T06 — Handle retry and cleanup

**Task prerequisites:** P05-T05.

Restart failed encryption with fresh provider randomness; reuse only verified immutable plaintext input. Bound scratch retention and report cleanup failures honestly.

**Acceptance:** No encrypted stream append/resume exists in v1; cancellation kills children and quarantines/deletes attempt-owned partials; no secure-erasure promise is made for SSDs.

### P05-T07 — Qualify interoperable failure behavior

**Task prerequisites:** P05-T06.

Use official independent decryption plus tamper, truncation, reordered-chunk, altered-header and cancellation fixtures, including empty payloads.

**Acceptance:** Known valid exports interoperate; malformed envelopes cannot report success; test passes are labeled integration checks rather than a proof of cipher security.

### P05-T08 — Document exact security scope

**Task prerequisites:** P05-T07.

Describe recipient confidentiality/integrity, length leakage, absence of sender authentication, key recovery and local no-login trust boundaries. Separate later signatures and PQ recipients.

**Acceptance:** UI/report language does not say RH encryption, 256-bit end-to-end age security, authenticated sender or enterprise protection without the corresponding evidence.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P06 — First usable Riemann Lab and API

**Track:** engineering · **Depends on:** P05 · **Status:** planned

Let an operator import a safe fixture, choose a baseline, run it, inspect evidence, export and recover exact bytes through the actual application.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `app/rnd/riemann/`, `components/rnd/riemann/`, `app/api/riemann/`, `components/rnd/workspace-nav.tsx`, `components/rnd/lab/lab-shell.tsx`.

**Exit gate:** The baseline journey works through browser -> shared API -> ledger -> worker -> artifact -> report, including refresh, refusal, cancel and offline verification.

### P06-T01 — Add the sibling workspace

**Task prerequisites:** phase entry conditions only.

Add Riemann Lab under existing R&D navigation; preserve Generation and Forensics layout and update active-route matching in every breadcrumb owner.

**Acceptance:** Deep links and browser back/forward select one active workspace; no accidental relabeling of /rnd/riemann as Generation Lab; current theme and accessibility remain intact.

### P06-T02 — Implement capability and source screens

**Task prerequisites:** P06-T01.

Show installed codecs, envelope availability, host scope, source/proof statuses and an empty first-run state that can create synthetic controls.

**Acceptance:** Unavailable providers have a precise repair path; no fake benchmark cards, prefilled victory scores or proof-verified badge from URL presence.

### P06-T03 — Implement bounded ingestion

**Task prerequisites:** P06-T02.

Allow safe uploads or selection of existing approved artifact IDs, with declared byte limits, validation and immutable dataset revision creation through HTTP.

**Acceptance:** Raw-body routes use the repository browser-origin exception pattern correctly; arbitrary paths, symlinks and cross-site writes are refused.

### P06-T04 — Implement configuration preview

**Task prerequisites:** P06-T03.

Preview immutable input selection, codec/level, limits, recipients, expected resource class and costs before submitting a run. Offer a simple baseline preset.

**Acceptance:** The submitted spec hash equals the previewed spec; changing an input/recipient requires a new request; no hidden dictionary training or proof build is triggered.

### P06-T05 — Implement run monitoring

**Task prerequisites:** P06-T04.

Display queue position where known, current stage, byte progress, elapsed time, cancellation and explicit reason codes. Poll bounded durable events with reconnect cursors.

**Acceptance:** Refresh/reconnect preserves the same run identity; progress never reaches completed before finalization; unknown ETA remains unknown.

### P06-T06 — Implement results and compare

**Task prerequisites:** P06-T05.

Show original/payload/envelope bytes, encode/decode time, end-to-end time, resource peak, exact round-trip status and evidence links. Compare selected runs only when manifest and metric boundaries match.

**Acceptance:** Unmatched runs show incompatibility reasons; failure rows remain visible; throughput denominators and overhead are accessible.

### P06-T07 — Implement download and recovery

**Task prerequisites:** P06-T06.

Download finalized artifacts only, select a private identity through the documented host mechanism, decrypt and restore to a new destination with exact-hash verification.

**Acceptance:** An interrupted download can be retried without changing the artifact; restoring never overwrites an original or changes the selected Studio asset silently.

### P06-T08 — Demonstrate the complete baseline flow

**Task prerequisites:** P06-T07.

Record a live isolated UI/API run on synthetic data, export, offline decrypt/decode and original hash comparison, plus one refusal and one cancel.

**Acceptance:** Screenshots and run identities match served build; this is a demonstrated baseline product, not a promoted novel algorithm or human artistic acceptance.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P07 — Reversible structured compression candidates

**Track:** research · **Depends on:** P06 · **Status:** planned

Test low-cost reversible transforms before expensive spectral ideas and establish whether they beat strong matched domain baselines.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `scripts/riemann/transforms/`, `lib/riemann/codecs/experimental-registry.ts`, `tests/fixtures/riemann/`.

**Exit gate:** Each candidate has exact inverse behavior, full metadata accounting, matched controls and a promote/reject disposition on the frozen development corpus.

### P07-T01 — Implement integer delta and XOR baselines

**Task prerequisites:** phase entry conditions only.

Build fixed-width modular delta and bitwise XOR predictors with explicit first-value/chunk reset rules and signed interpretation; never perform float arithmetic on opaque words.

**Acceptance:** Extremes and wrap boundaries reconstruct every original bit; results separate delta benefits from any prime/RH attribution.

### P07-T02 — Implement shuffle baselines

**Task prerequisites:** P07-T01.

Add byte and bit shuffle providers for supported element widths with exact tail handling and original-byte-order metadata.

**Acceptance:** Nonaligned lengths and unsupported dtypes refuse or use documented raw fallback; compare against established implementations at identical boundaries.

### P07-T03 — Implement reversible lifting

**Task prerequisites:** P07-T02.

Specify and implement integer lifting steps with defined rounding, overflow behavior, boundary treatment and exact inverse.

**Acceptance:** Property tests over supported bounded domains and fixed vectors pass; no floating-point inverse approximation is allowed in lossless mode.

### P07-T04 — Implement a finite modular candidate

**Task prerequisites:** P07-T03.

Choose a small, explicit invertible transform or modular predictor; prove the inverse for its modulus and account for padding/remainder/carry data.

**Acceptance:** Composite-modulus invertibility uses a unit condition, not just a nonzero determinant; all side information is charged to the encoded size.

### P07-T05 — Build adaptive selection with a budget

**Task prerequisites:** P07-T04.

Choose among a closed set using a bounded development-calibrated sample/cost model; record sampled bytes, decision time and per-chunk method IDs.

**Acceptance:** Selection cannot train on held-out results, repeatedly scan entire large inputs for free, or choose an unsupported historical decoder.

### P07-T06 — Run matched ablations

**Task prerequisites:** P07-T05.

Compare no transform, delta/XOR, shuffle, lifting and modular candidate under the same entropy coder, core count, memory and chunk sizes.

**Acceptance:** A benefit attributed to the mathematical candidate survives a simpler predictor and metadata/fit-time ablation; all losing arms are retained.

### P07-T07 — Perform deterministic decoder checks

**Task prerequisites:** P07-T06.

Check exact vectors and reference/native parity, including empty chunks, boundaries, tails, dtype changes and unsupported IDs.

**Acceptance:** A decoder needs no external model, transcendental recomputation or architecture-specific floating-point agreement.

### P07-T08 — Record candidate disposition

**Task prerequisites:** P07-T07.

Score size-first and latency-first profiles against predeclared gates; publish qualified experimental candidates or a no-useful-candidate conclusion.

**Acceptance:** Baseline remains default when no candidate wins; research completion is allowed with rejection and never relabels an old transform as a new discovery.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P08 — Prime and certified arithmetic research

**Track:** research · **Depends on:** P03 · **Status:** planned

Investigate exact computational consequences of proved bounds without conflating primality, prime counting, factoring and encryption throughput.

**Hard task prerequisites:** P00-T03. **Entry gates:** none. **Optional inputs:** P07.

**Proposed implementation locations:** `scripts/riemann/arithmetic/`, `lib/riemann/research/algorithm-cards.ts`, `docs/riemann/results/`.

**Exit gate:** At least one exact hypothesis-to-algorithm mapping and a matched finite experiment are assessed, or the missing mathematical prerequisite is documented precisely.

### P08-T01 — Select a narrowly scoped arithmetic problem

**Task prerequisites:** phase entry conditions only.

Choose primality certification, bounded witness search, prime interval search or a related finite problem with an exact published theorem.

**Acceptance:** The selected problem has explicit inputs/outputs and assurance level; factoring and arbitrary RSA attacks are not implied.

### P08-T02 — Match the exact hypothesis

**Task prerequisites:** P08-T01.

Read the original algorithm theorem and map every required L-function family/constant to the pinned proof catalog.

**Acceptance:** A broader ERH/GRH requirement cannot be marked discharged by Dirichlet GRH alone; unresolved scope blocks only this claim.

### P08-T03 — Implement a correctness reference

**Task prerequisites:** P08-T02.

Build the finite procedure with certified arithmetic and independent exact verification of every reported prime/witness/output.

**Acceptance:** Small exhaustive ranges and adversarial composites agree with trusted reference results; unknown is an explicit result where certification cannot finish.

### P08-T04 — Account for effective constants

**Task prerequisites:** P08-T03.

Record bit lengths, number of modular operations, precision, preprocessing, tables, memory and bounds; reject impractically implicit constants.

**Acceptance:** No unit-cost arithmetic or exact-real oracle is used to claim practical complexity; setup and reusable-table cost are disclosed.

### P08-T05 — Create matched assurance baselines

**Task prerequisites:** P08-T04.

Compare the chosen problem with current sieve/primality/certificate methods at the same confidence/certification target.

**Acceptance:** A probabilistic test and deterministic certificate are labeled different products; any timing comparison states the assurance difference.

### P08-T06 — Measure across input classes

**Task prerequisites:** P08-T05.

Use stratified bit lengths and adversarial/composite classes, bounded trial counts, deterministic seeds and resource limits.

**Acceptance:** No cherry-picked prime gaps or only favorable numbers support a general claim; crossover ranges and failures are reported.

### P08-T07 — Assess relevance to Studio

**Task prerequisites:** P08-T06.

Measure whether any arithmetic work is actually on a critical path for the chosen encryption provider, codec or model pipeline.

**Acceptance:** An arithmetic microbenchmark is not called an AES, age or film-render speedup when those paths do not use it.

### P08-T08 — Close the arithmetic research decision

**Task prerequisites:** P08-T07.

Write the derivation, implementation result, benchmark evidence and whether it yields a useful standalone tool or no product integration.

**Acceptance:** The phase terminates under its declared budget; an honest no-go leaves core functionality complete and all proof assumptions visible.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P09 — Zeta-inspired spectral prediction research

**Track:** research · **Depends on:** P07, P00 · **Status:** planned

Test whether finite zeta-derived features predict a specific structured workload better than equal-cost ordinary spectral and local predictors.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `scripts/riemann/spectral/`, `lib/riemann/research/`, `tests/fixtures/riemann/`.

**Exit gate:** Every spectral experiment includes serialized finite decoder parameters and matched controls; numerical curiosity cannot pass as exact compression or proof-derived novelty.

### P09-T01 — Freeze a workload and hypothesis

**Task prerequisites:** phase entry conditions only.

Pick one supported structured dataset family and define the expected correlation, selection criteria, fitting budget and primary objective before running.

**Acceptance:** A claim about prime-number data stays scoped to it; audio/tensor/media claims require those actual held-out workloads.

### P09-T02 — Acquire finite basis data

**Task prerequisites:** P09-T01.

Pin zero tables or compute them with specified precision and independent checks; record generation cost, license, range and whether values are illustrative or certified.

**Acceptance:** Tables have byte identities and finite bounds; a decoder never downloads them or derives them from a web page.

### P09-T03 — Design deterministic fixed-point prediction

**Task prerequisites:** P09-T02.

Fit research coefficients, quantize the actual decoder model and encode exact residuals; serialize every basis/table parameter required for reconstruction.

**Acceptance:** Different CPU architectures recover the original bits without recomputing irrational values; saturation/overflow is explicitly excluded or reversible.

### P09-T04 — Build equal-capacity controls

**Task prerequisites:** P09-T03.

Compare zeta features with fixed/random Fourier frequencies, ordinary transforms, delta/lifting and a matched parameter-count predictor.

**Acceptance:** Model size, fitting time, entropy coder and parameter count are equalized or reported; no advantage is created by unequal budgets.

### P09-T05 — Measure total description length

**Task prerequisites:** P09-T04.

Count fitting metadata, basis bytes, coefficients, residuals, dictionaries, chunk descriptors and encryption/container overhead.

**Acceptance:** The chosen metric cannot omit a preloaded large table; first-use and amortized scenarios are both shown when relevant.

### P09-T06 — Check robustness and generalization

**Task prerequisites:** P09-T05.

Run on unseen projects/families and perturb sequence order, sampling and chunking; measure decode cost and worst-case fallback.

**Acceptance:** Performance gains survive the frozen holdout or remain development-only; identical/similar assets are not present in both splits.

### P09-T07 — Audit mathematical attribution

**Task prerequisites:** P09-T06.

Link any claimed proof-derived feature to an effective algorithm card; otherwise label it RH-inspired heuristic or existing mathematical technique.

**Acceptance:** The UI never treats basis frequency provenance as a security or efficiency theorem.

### P09-T08 — Publish a finite research outcome

**Task prerequisites:** P09-T07.

End with candidate/negative/inconclusive disposition and full trials within the allocated budget, then continue to integration with qualified codecs only.

**Acceptance:** No indefinite search blocks the deliverable; changing the hypothesis or holdout starts a new version and does not rewrite prior failure.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P10 — Cryptographic primitive research track

**Track:** research · **Depends on:** P05 · **Status:** planned

Explore genuine mathematical cryptography questions under explicit adversary models while real exports remain on the established envelope.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P08.

**Proposed implementation locations:** `research/riemann/crypto/`, `docs/riemann/research-cipher-spec.md`, `scripts/riemann/research-crypto/`.

**Exit gate:** A falsifiable construction or a documented absence of one is produced; no new primitive becomes a real-data encryption choice on the basis of statistical tests or a code-generation pass.

### P10-T01 — Define the intended cryptographic object

**Task prerequisites:** phase entry conditions only.

Choose one object such as a key-generation improvement, permutation family, KEM candidate or security reduction. Specify adversary, correctness, threat model, assumptions and target security notion.

**Acceptance:** Mathematical complexity, prime distribution and visual randomness are not accepted as security assumptions; confidentiality and authenticity remain separate.

### P10-T02 — State a formal construction before coding

**Task prerequisites:** P10-T01.

Specify key/nonce/message domains, algorithms, invertibility, error behavior, domain separation and claimed reduction. Explain exactly where the RH-related lemma enters.

**Acceptance:** A reviewer can implement from the specification; unknown hardness is labeled unknown; no secret-dependent unbounded prime search is hidden in an interface.

### P10-T03 — Run inexpensive falsification first

**Task prerequisites:** P10-T02.

Analyze obvious algebraic structure, equivalent keys, low-entropy key spaces, fixed points, linear relations and chosen-input behavior before performance tuning.

**Acceptance:** Any break is recorded with a minimal reproducible fixture; the candidate is retired rather than patched ad hoc while preserving its old security claim.

### P10-T04 — Prototype only in an isolated harness

**Task prerequisites:** P10-T03.

Use public/synthetic data, reference arithmetic and a clearly experimental namespace that is unreachable from production export/provider registries.

**Acceptance:** Dependency/reachability checks prove real encryption routes cannot select the research primitive; no production keys or originals enter the harness.

### P10-T05 — Assess classical and quantum attacks

**Task prerequisites:** P10-T04.

Record known attack classes relevant to the proposed object, parameter costs, oracle models and assumptions. Review whether the proposal offers a real hardness basis at all.

**Acceptance:** Quantum resistance is never inferred from unfamiliar mathematics or an RH proof; stated work factors have derivations and independent sources.

### P10-T06 — Examine implementation leakage

**Task prerequisites:** P10-T05.

If the construction survives the first review, inspect variable-time arithmetic, key-dependent memory access, RNG use, side channels and parameter failure cases.

**Acceptance:** Timing plots or statistical suites are diagnostic evidence only; they do not prove constant-time behavior or cryptographic strength.

### P10-T07 — Prepare independent review material

**Task prerequisites:** P10-T06.

Produce the specification, test vectors, attack notes, proof obligations and benchmark code without secret keys or a production claim.

**Acceptance:** External/public review is a separate authorized action; the implementation agent does not contact reviewers or publish on behalf of the owner.

### P10-T08 — Record research gate outcome

**Task prerequisites:** P10-T07.

Use rejected, no-construction, review-pending or research-only; require a separate reviewed adoption decision for any new cryptographic primitive.

**Acceptance:** Engineering can finish without a novel cipher; the default suite remains the official envelope; no placeholder 128-bit or 256-bit security badge appears.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P11 — Studio artifact and model-cache integration

**Track:** integration · **Depends on:** P06 · **Status:** planned

Apply qualified compression only where Studio can benefit, preserving artifact identities, accepted media and byte-locked model behavior.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P07.

**Proposed implementation locations:** `lib/riemann/integrations/studio.ts`, `lib/riemann/integrations/model-cache.ts`, `lib/projects/`, `lib/receipts/`.

**Exit gate:** A selected artifact can be archived/restored exactly and a disposable cache experiment demonstrates its full loading cost without replacing live models or accepted assets.

### P11-T01 — Inventory real storage hot spots

**Task prerequisites:** phase entry conditions only.

Read-only inventory of authorized projects, generated media, model cache and transient tensors; group by source format and reuse pattern without uploading content.

**Acceptance:** The report distinguishes already-compressed media, disk storage and resident RAM/VRAM; no scan is presented as a performance result.

### P11-T02 — Add explicit artifact export actions

**Task prerequisites:** P11-T01.

Offer archive/export on selected immutable artifacts through the shared Riemann API with frozen source hashes and new output identities.

**Acceptance:** Selection does not mutate a shot, adopt a take or overwrite an original; completion links back to the exact source artifact.

### P11-T03 — Preserve all format bytes

**Task prerequisites:** P11-T02.

Treat safetensors/files as opaque bytes first; structured adapters preserve header/padding/metadata and float bit patterns if they claim file-level losslessness.

**Acceptance:** A tensor-value round trip is labeled separately from whole-file equivalence; original model lock SHA-256 is restored exactly before a loader sees it.

### P11-T04 — Build a disposable model-cache experiment

**Task prerequisites:** P11-T03.

Measure cold/warm load from compressed cache -> decode -> hash verify -> normal loader using a copied authorized model or synthetic model fixture.

**Acceptance:** No live weight replacement, new model download, alternate quantization or ComfyUI loader patch occurs without its own scoped work; first-use costs are included.

### P11-T05 — Add cache lifecycle metadata

**Task prerequisites:** P11-T04.

Track logical artifact identity, physical representation, codec version, last verification and refcounts; keep deletion preview separate from completion.

**Acceptance:** Losing cache metadata cannot destroy originals; active jobs/readers pin artifacts; garbage collection touches only owned recoverable derivatives.

### P11-T06 — Measure end-to-end usefulness

**Task prerequisites:** P11-T05.

Compare disk saved and time-to-usable artifact/model under actual I/O and memory limits, including decompression scratch and loss of memory mapping.

**Acceptance:** A smaller disk object cannot be sold as a smaller loaded model or faster generation without measuring those separate outcomes.

### P11-T07 — Expose a manual opt-in policy

**Task prerequisites:** P11-T06.

Allow a qualified data class/profile to use compressed cache or archival output, with exact eligibility reasons and easy fallback to raw.

**Acceptance:** No automatic migration of existing projects; a failure restores the ordinary read path or refuses safely without substituting model bytes.

### P11-T08 — Close the Studio integration evidence

**Task prerequisites:** P11-T07.

Record a complete controlled export/restore and, if feasible, isolated model-load experiment with served/source identities.

**Acceptance:** Human artistic acceptance stays with the owner; codec success does not qualify existing film quality, Director autonomy or latent interventions.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P12 — Forensics sealed-bundle wrapping

**Track:** integration · **Depends on:** P05, P06 · **Status:** planned

Compress and encrypt exact existing forensic export bytes as a transport derivative while preserving the original evidence and verification contracts.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** none.

**Proposed implementation locations:** `lib/riemann/integrations/forensics.ts`, `lib/forensics/export.ts`, `app/api/forensics/exports/`, `scripts/verify-forensic-bundle.py`.

**Exit gate:** An existing valid forensic bundle round-trips through the wrapper byte-for-byte and passes its original offline verifier; the wrapper makes no new authenticity or forensic-science claim.

### P12-T01 — Map the existing sealed export contract

**Task prerequisites:** phase entry conditions only.

Read export/storage/archive-path/receipt/verifier code and the current 4 GiB/20,000-member export bound; document exact bytes and integrity scope.

**Acceptance:** The integration references actual functions and limits, not a replacement archive design; existing bound changes are outside this phase.

### P12-T02 — Wrap finalized bundles only

**Task prerequisites:** P12-T01.

Accept an existing finalized forensic export identity and stream its bytes into the baseline payload/envelope. Do not invoke analyzers or reacquire originals.

**Acceptance:** No partial export can be wrapped; changing receipt contents requires a new source export; all original and receipt hashes remain untouched.

### P12-T03 — Define derivative lineage

**Task prerequisites:** P12-T02.

Store parent bundle SHA-256, wrapper SHA-256, envelope SHA-256, codec/provider versions and transformation receipt in the Riemann domain.

**Acceptance:** Compression is a storage/transport transformation, not a new forensic observation, source acquisition or change to chain-of-custody assertions.

### P12-T04 — Preserve privacy choices

**Task prerequisites:** P12-T03.

Honor includeOriginals and existing report selections already frozen in the source bundle. Redact source paths/recipient details appropriately in portable wrapper reports.

**Acceptance:** A wrapper cannot silently include omitted originals or add private runtime records; recipient choice is explicit and recorded.

### P12-T05 — Restore before original verification

**Task prerequisites:** P12-T04.

Decrypt/decode into a new bounded quarantine destination, compare the exact parent hash, then run the trusted existing offline verifier.

**Acceptance:** A successful envelope check alone cannot mark the forensic bundle valid; the original verifier still reports its original limitations.

### P12-T06 — Keep untrusted archive extraction separate

**Task prerequisites:** P12-T05.

Verification inspects bytes without extracting archive members; any future extract action uses the existing safe path model and forbids links, traversal and special files.

**Acceptance:** Embedded executables/verifiers are never run automatically; compressed input limits do not replace expanded-byte and member-count limits.

### P12-T07 — Demonstrate tamper and interruption outcomes

**Task prerequisites:** P12-T06.

Test wrong recipient, altered wrapper, truncation, payload corruption, source drift, quota refusal and cancelled restore with synthetic case fixtures.

**Acceptance:** Each failure leaves case originals and receipts byte-identical; no partial restored bundle is adopted or presented as verified.

### P12-T08 — Publish a scoped Forensics disposition

**Task prerequisites:** P12-T07.

Update only new wrapper capability status and help text; record interoperability proof and unsupported cases.

**Acceptance:** F5 remains experimental/unqualified; transport encryption does not upgrade acquisition authenticity, trusted timestamps, legal compliance or any analyzer qualification.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P13 — Audio, tensors and point-cloud adapters

**Track:** integration · **Depends on:** P06 · **Status:** planned

Provide optional domain adapters with explicit reconstruction boundaries and domain baselines, without forcing integrations into unrelated projects.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P07, P11.

**Proposed implementation locations:** `lib/riemann/adapters/`, `scripts/riemann/adapters/`, `tests/fixtures/riemann/`.

**Exit gate:** Each offered adapter either reconstructs its claimed byte boundary exactly with a matched benchmark or is unavailable with a precise reason.

### P13-T01 — Define adapter capability contracts

**Task prerequisites:** phase entry conditions only.

Describe accepted versions, dimensions, dtypes, layout, metadata, maximum sizes and reconstructed boundary for PCM, tensor blocks and point records.

**Acceptance:** Unsupported inputs are refused or wrapped as opaque bytes; format detection does not silently coerce values or strip metadata.

### P13-T02 — Implement PCM research adapter

**Task prerequisites:** P13-T01.

Support a narrow PCM/WAV profile with reversible sample transforms and preservation of ancillary bytes when claiming whole-file losslessness.

**Acceptance:** Sample-exact and whole-file-exact results are distinct; FLAC comparison counts wrapper/header restoration costs and does not conflate PCM with MP3 re-encoding.

### P13-T03 — Implement tensor-block adapter

**Task prerequisites:** P13-T02.

Support explicit fixed-width dtype/shape/stride/endianness records and raw-bit transforms; keep sparse/index metadata exact.

**Acceptance:** NaNs, signed zero, infinities, subnormals and alignment/tails round-trip; lossy quantization is a separate opt-in research family and cannot enter forensic/original lanes.

### P13-T04 — Implement a bounded point-record adapter

**Task prerequisites:** P13-T03.

Start with a precisely declared point format and stable record ordering; preserve coordinates, attributes and metadata without implicit quantization.

**Acceptance:** A sorted/reordered point cloud stores the exact inverse permutation if file/record order is claimed; LAS comparisons use an appropriate LASzip baseline when supported.

### P13-T05 — Add Signal handoff boundary

**Task prerequisites:** P13-T04.

Define import/export of artifact descriptors that a future Signal3 integration can call through existing APIs; do not invent a reachable Signal3 service in this repository.

**Acceptance:** Absent integrations show not connected; no cross-repository code or runtime store is changed without a separate task.

### P13-T06 — Compare domain-specific controls

**Task prerequisites:** P13-T05.

Benchmark each adapter against raw Zstd, strong reversible transforms and established domain codecs at equal losslessness and resource limits.

**Acceptance:** A gain on decoded float arrays is not reported as a gain on already-compressed MP4/MP3; all metadata and model cost is counted.

### P13-T07 — Test adapter safety and compatibility

**Task prerequisites:** P13-T06.

Use malformed header, extreme dimensions, integer overflow, invalid stride and excessive allocation fixtures plus decoder golden vectors.

**Acceptance:** No adapter loads executable/pickle-like model data; shape products are checked before allocation and total output remains bounded.

### P13-T08 — Record per-domain eligibility

**Task prerequisites:** P13-T07.

Publish separate availability, correctness and measured-benefit decisions for audio, tensors and point records.

**Acceptance:** A failed domain does not prevent supported ones from shipping; no generic compresses-everything claim is created.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P14 — Native and GPU acceleration

**Track:** optimization · **Depends on:** P07 · **Status:** planned

Optimize only measured bottlenecks, preserving the reference format and counting memory movement and Studio contention.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P09, P13.

**Proposed implementation locations:** `native/riemann/`, `scripts/riemann/benchmarks/`, `lib/riemann/capabilities.ts`, `lib/system/hardware/`.

**Exit gate:** Any enabled accelerator is bit-exact with the reference and improves a declared end-to-end metric on its qualified host; otherwise the CPU reference remains the implementation.

### P14-T01 — Profile the actual hot path

**Task prerequisites:** phase entry conditions only.

Profile baseline and best candidate encode/decode/load under declared chunk sizes and core budgets. Identify transform, entropy, copies, disk or encryption as the bottleneck.

**Acceptance:** No native/GPU work is justified only by theoretical throughput or GPU availability; the bottleneck has captured evidence.

### P14-T02 — Define a stable native ABI

**Task prerequisites:** P14-T01.

Specify bounded buffers, alignment, ownership, cancellation, error returns and versioned codec identity for a native provider only if profiling justifies it.

**Acceptance:** The ABI cannot change decoder semantics or leak uninitialized bytes; the Python/TS integration retains a tested CPU path.

### P14-T03 — Implement CPU optimization first

**Task prerequisites:** P14-T02.

Evaluate vectorization, reduced copies, batched transforms and concurrency within the existing resource budget before adding CUDA complexity.

**Acceptance:** Output bytes/decoding match the reference; faster results include startup and provider-call cost and do not consume undeclared cores.

### P14-T04 — Prototype a DGX-only accelerator

**Task prerequisites:** P14-T03.

Implement the single promising transform/decode stage under existing GPU/heavy-memory ownership, with explicit host admission and no new daemon.

**Acceptance:** The 5090 lane and frozen flags remain unchanged; no source path can submit direct ComfyUI jobs or bypass the guardian.

### P14-T05 — Measure transfer and synchronization

**Task prerequisites:** P14-T04.

Record host/device staging, pinned memory if allowed, synchronization, allocation, unified-memory residency and full encode/decode time.

**Acceptance:** Kernel-only timings are separate from product claims; unified memory is not assumed to make transfer/pressure free.

### P14-T06 — Test contention and resource refusal

**Task prerequisites:** P14-T05.

Use isolated controlled workloads and current reservations to assess render/planner impact, memory pressure, cancellation and OOM prevention.

**Acceptance:** A guardian refusal is honored without automatic floor changes, model eviction tricks or retry loops; no live production job is disrupted.

### P14-T07 — Qualify architecture parity

**Task prerequisites:** P14-T06.

Compare deterministic decoder vectors on DGX ARM64 and a read-only or separately authorized x86 environment; record actual execution scope.

**Acceptance:** No 5090 runtime qualification is inferred from ARM tests; unavailable platforms remain unsupported and do not block a DGX-only candidate.

### P14-T08 — Keep or reject the accelerator

**Task prerequisites:** P14-T07.

Apply the declared end-to-end benefit/resource gate, package only the qualified provider and preserve fallback/diagnostics.

**Acceptance:** A slower GPU implementation is retained only as labeled research or removed from selectable providers; the plan completes without a CUDA speedup.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P15 — Product polish and qualified selection policy

**Track:** integration · **Depends on:** P06 · **Status:** planned

Make the complete feature useful to a creator or investigator without exposing implementation trivia or hiding scientific uncertainty.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P11, P12, P13.

**Proposed implementation locations:** `components/rnd/riemann/`, `app/rnd/riemann/`, `lib/riemann/selection-policy.ts`, `docs/API.md`.

**Exit gate:** Every visible action reaches a working handler, historical results remain readable, and selecting a method is driven by qualified evidence for the actual data class.

### P15-T01 — Finish the workspace information design

**Task prerequisites:** phase entry conditions only.

Provide Overview, Data, Experiments, Compare, Exports and Evidence views with deep links and consistent operator language.

**Acceptance:** Users can answer what ran, what changed, what was verified and how to recover bytes without reading source code.

### P15-T02 — Implement comparable result visualization

**Task prerequisites:** P15-T01.

Show exact bytes in tables and size/latency tradeoffs in plots; filter by corpus/hardware/provider while retaining failure counts.

**Acceptance:** Charts have units, sample counts and uncertainty where applicable; zero/unknown are visually distinct and axes cannot imply unsupported improvement.

### P15-T03 — Implement eligibility explanations

**Task prerequisites:** P15-T02.

For every candidate show why it is baseline, research-only, qualified for a class, retired or unavailable, and what default will be used.

**Acceptance:** Policy consumes immutable qualification records rather than UI flags; missing evidence means ineligible, not a quiet fallback to an experimental method.

### P15-T04 — Implement history and compatibility UX

**Task prerequisites:** P15-T03.

Open past run specs, provider identities, negative outcomes and old supported artifacts; explain missing decoder/version repair paths.

**Acceptance:** A newer app never rewrites old evidence to match current defaults; unknown formats fail with a precise supported-version response.

### P15-T05 — Complete accessibility and responsiveness

**Task prerequisites:** P15-T04.

Verify keyboard flow, focus after errors, progress announcements, contrast, motion preferences and the repository 1920x1080 inspection target plus small windows.

**Acceptance:** No action depends only on color/hover; cancel remains reachable during long runs; visual proof is captured on the served build.

### P15-T06 — Add storage and recovery controls

**Task prerequisites:** P15-T05.

Show disk quota, owned scratch, incomplete attempts, retained results and explicit deletion previews using the existing maintenance boundaries.

**Acceptance:** There is no automatic deletion of originals, accepted media, model weights or protected forensic evidence; cleanup reports exactly what it removed.

### P15-T07 — Update generated API and user docs

**Task prerequisites:** P15-T06.

Document actual routes and contracts through the repository generator, add concise walkthroughs and revise capability matrices only for observed implementation state.

**Acceptance:** API freshness checks pass; no endpoint is documented as live before it exists; the plan itself does not become a runtime truth source.

### P15-T08 — Run an operator acceptance rehearsal

**Task prerequisites:** P15-T07.

Walk the baseline, failure/recovery, compare, encrypted export and, when FORENSICS_WRAPPER is eligible, forensic wrapper journeys on synthetic data and capture remaining usability gaps. If an optional capability is not eligible, demonstrate its exact unavailable state instead of requiring or faking that journey for baseline acceptance.

**Acceptance:** Engineering readiness is reported separately from the owner's product/artistic acceptance and public release authorization.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P16 — Adversarial qualification and performance decision

**Track:** qualification · **Depends on:** P15 · **Status:** planned

Produce a defensible release verdict with exact source/build evidence, hostile-input behavior, interoperability and honest performance conclusions.

**Hard task prerequisites:** none. **Entry gates:** none. **Optional inputs:** P07, P08, P09, P10, P11, P12, P13, P14.

**Proposed implementation locations:** `tests/riemann-*.test.mjs`, `tests/fixtures/riemann/`, `scripts/riemann/qualification/`, `docs/riemann/results/`.

**Exit gate:** The supported baseline meets all correctness/security-integration/operational gates; each optional research feature has a recorded outcome, and no unsupported claim is promoted.

### P16-T01 — Run the required repository gates

**Task prerequisites:** phase entry conditions only.

On DGX run the current supported product suite, research suite with recorded failures named, bare typecheck, five scanners, package hashes and diff checks. Add relevant traces only if affected.

**Acceptance:** Exact commands, source revision and results are retained; no skip/expected-failure list is edited to make a regression disappear.

### P16-T02 — Fuzz parsers and boundaries

**Task prerequisites:** P16-T01.

Fuzz container, manifests, transform metadata and API inputs with explicit time/size limits; retain minimized regressions. Include validly encrypted malformed inner payloads, so successful envelope authentication cannot bypass hostile decoder limits.

**Acceptance:** Malformed inputs fail safely without unbounded allocation, path escape, hangs or partially adopted output.

### P16-T03 — Rehearse lifecycle adversaries

**Task prerequisites:** P16-T02.

Exercise leases, duplicate requests, stale workers, mutation during read, killed processes, disconnected UI, wrong key, out-of-disk and restart at each durable boundary.

**Acceptance:** There is exactly one terminal artifact per completed attempt and no orphan capable of publishing after losing ownership.

### P16-T04 — Qualify cryptographic integration

**Task prerequisites:** P16-T03.

Run pinned official provider interoperability and tamper/finalization checks; review key handling and metadata exposure with a written threat-model checklist.

**Acceptance:** No home-grown primitive is included; verification scope says integration reviewed/tested and does not imply external audit or formal cryptographic proof.

### P16-T05 — Run frozen held-out performance trials

**Task prerequisites:** P16-T04.

Execute preregistered size-first and latency-first evaluations with paired trials, confidence bounds, full overhead, declared hardware and no tuning.

**Acceptance:** Raw trial records support every conclusion; inconclusive outcomes stay inconclusive; the same corpus is not re-tuned and rebranded as untouched.

### P16-T06 — Review application-level tradeoffs

**Task prerequisites:** P16-T05.

Assess first-use and repeated-use total time, disk savings, peak memory, restore latency and interference with Studio workloads.

**Acceptance:** Results state where compression helps, loses or breaks even; a local kernel win cannot stand in for model-load or transfer improvement.

### P16-T07 — Assemble exact qualification bundle

**Task prerequisites:** P16-T01, P16-T02, P16-T03, P16-T04.

Bind git source, build, provider hashes, corpus manifests, raw trials, tests, screenshots, decisions and limitations into a portable report without private payloads/secrets. Include unavailable held-out performance and optional capability checks as explicitly missing; never fabricate them to create the core evidence bundle.

**Acceptance:** Another operator can identify and rerun the declared work; source and served build are not confused; unavailable evidence is named.

### P16-T08 — Make the release disposition

**Task prerequisites:** P16-T07.

Classify core engineering, each codec profile, arithmetic/spectral/crypto research, GPU provider and product acceptance separately.

**Acceptance:** A no-novelty result still permits a qualified baseline; unqualified research stays off by default and cannot be marked complete-success merely to finish the roadmap.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

## P17 — Packaging, rollout and agent handoff

**Track:** delivery · **Depends on:** none · **Status:** planned

Leave a maintainable feature, reproducible execution record and concrete rollout package while respecting current production and publication authority.

**Hard task prerequisites:** none. **Entry gates:** BASELINE_ENGINEERING, PROGRAM_DISPOSITION. **Optional inputs:** none.

**Proposed implementation locations:** `docs/riemann/`, `docs/README.md`, `docs/COMPLETION_MATRIX.md`, `scripts/spark/`, `scripts/riemann/`.

**Exit gate:** Documentation and artifacts match the delivered tree, rollback/recovery is rehearsed in isolation, and the next operator can continue from a single handoff without reconstructing the research.

### P17-T01 — Package optional providers

**Task prerequisites:** phase entry conditions only.

Add pinned installation/doctor diagnostics for eligible providers with architecture detection and offline recovery instructions; leave ordinary render dependencies untouched.

**Acceptance:** Fresh isolated installation and idempotent rerun work; provider absence degrades to unavailable rather than preventing unrelated Studio use.

### P17-T02 — Review release classification and notices

**Task prerequisites:** P17-T01.

Classify all tracked paths through the existing release-tree policy and preserve third-party license notices. Keep private datasets, proof exports and identities out of the candidate.

**Acceptance:** No policy wildcard is loosened just to include data; unresolved source licenses remain scoped; this task does not publish or settle existing owner licensing decisions.

### P17-T03 — Prepare source integration

**Task prerequisites:** P17-T02.

Create focused commits/PRs with why/what/result/evidence, resolve conflicts against current main and revalidate the combined tree where required.

**Acceptance:** No force push over another writer; changed-path manifest is exact; draft/proposed work is distinguished from integrated code.

### P17-T04 — Rehearse rollout and rollback

**Task prerequisites:** P17-T03.

Use a disposable slot and the current documented activation procedure, feature flags off by default and additive-migration rollback handling.

**Acceptance:** Rollback preserves originals and new data; the plan does not assume the activator is qualified merely because a historical doc names it.

### P17-T05 — Prepare the concrete activation decision

**Task prerequisites:** P17-T04.

Produce the candidate source/build IDs, flags, queue/drift checks, backup identities and rollback plan; deploy only under the applicable standing/current authorization.

**Acceptance:** If authorization or a live safety precondition is absent, stop only activation and provide the exact prepared decision; completed engineering stays complete.

### P17-T06 — Update completion and measured records

**Task prerequisites:** P17-T05.

Update current capability statuses and link actual evidence while preserving historical records. Give baseline and every experimental lane independent statuses.

**Acceptance:** Nothing is Human accepted or Release qualified without its evidence/authority; benchmark targets are not copied into measured tables.

### P17-T07 — Produce the final implementation handoff

**Task prerequisites:** P17-T06.

Write the one-page outcome, task ledger, commits, tests, measured benefits/losses, unknowns, retained data locations and next action.

**Acceptance:** A new agent can resume the next eligible task from the ledger without relying on chat memory; blocked tasks name causes and owner decisions.

### P17-T08 — Set maintenance boundaries

**Task prerequisites:** P17-T07.

Document format compatibility, dependency update tests, regression corpus retention, key recovery and future research proposals. Do not create scheduled automation unless asked.

**Acceptance:** Routine maintenance cannot silently change codec identities, invalidate old decryptability, promote a research cipher or start an unattended campaign.

**Required phase evidence:** implementation commits; actual gate commands and results; applicable fixture/corpus/provider identities; one explicit outcome per optional experiment; blockers with causes; next eligible work item.

