# Riemann Lab — interface and acceptance journeys

Status: proposed product behavior. Use Studio's existing styles, components and navigation. The feature lives at `/rnd/riemann`; the global R&D destination remains `/rnd`. This specification describes observable outcomes, not a request to build a separate dashboard app.

## 1. Workspace structure

Use the existing R&D workspace switch for Generation Lab, Forensics Lab and Riemann Lab. The switch currently exists in both `components/rnd/workspace-nav.tsx` and an inline section of `components/rnd/lab/lab-shell.tsx`; keep one shared definition once integrated. Match routes exactly or by a slash-delimited descendant, not a broad prefix that also matches unrelated names.

**Three ways in (owner, 2026-12-02).** The bare path `/rnd/riemann` opens **Discover**; the **Advanced** research workstation (Atlas, Data, Experiments, Compare, Exports) and **Evidence** sit beside it in the same mode switch, grouped that way.

- **Discover** (`?view=discover&guide=…`) has nine guided questions: prime numbers, the zeta function, its zeros, predicting primes, compression, the exact round trip, claims and proofs, whether two secret keys can give the same public key (H-CRYPTO-2 / H-ZK-4, added 2026-12-03), and the reader's own experiment.
- Each question shows the question and why it matters in ordinary words, then a live sketch to play with.
  - The sketch uses the Lab's own sieve, ζ and Z(t) evaluators in the browser, on a bounded range; the keys question uses the Lab's own key-space engine (reduced forms of discriminant −4p, the closed-form injectivity certificate) on small toy primes.
  - Each sketch is labelled as drawn in the browser, never as a recorded computation.
- An explicit **Run it on this machine** sends the existing governed request through the existing routes. These are:
  - `POST /api/riemann/computations`;
  - `/fixtures` and `/runs` for samples, packs and restores;
  - the custom-research preview, freeze and run for a guided design.

  The exact request is one disclosure away.
- Each question then shows what this installation measured, read from the run's verified record, and what that shows and does not show. Published reference values are named as published.
- The way into the Advanced view and Evidence that hold the same result is always one press away.
- Discover hides workstation detail: the arithmetic chip, the notebook "In:" line, request JSON and identifiers. All of it stays in the Advanced views.

Every earlier explicit link opens what it named (`?view=overview`, `?view=atlas`, `?view=evidence&…`). A link written before Discover became the default, which names no view but carries an Atlas parameter (`t0`, `t1`, `s1`, `sel`, `math` or `run`), still opens the Atlas. Every link written now names its view unless it is the bare default.

| View | Primary question | Main content and actions |
| --- | --- | --- |
| Discover (default) | What can I find out here? | Nine guided questions: live sketch, governed run, measured result, its meaning and limits, and the way into Advanced and Evidence |
| Overview (Atlas) | What can I do here now? | Baseline availability, current host, start a measured run, recent outcomes and concise limitations |
| Data | What exact data will I process? | Immutable dataset revisions, type/size/source family, preservation scope, source hash, split and upload/select actions |
| Experiments | What question am I testing? | Frozen hypothesis, method/baseline set, corpus split, limits, preview, queue/run/cancel |
| Compare | Did this help? | Total bytes and end-to-end timing, matched comparisons, raw trial detail, failures, uncertainty and eligibility |
| Exports | Can I recover these bytes? | Completed payload/envelope, recipients, recovery status, download and restore-to-new-destination |
| Evidence | What supports this result? | Source/proof scope, algorithm cards, immutable run/attempt/provider identities, decisions and reports |

Deep-link these views with validated query parameters and stable IDs. No initial page request starts a build, proof download, benchmark, model load or encryption. Return unavailable states from server capabilities rather than hiding failed dependencies behind an empty page.

## 2. Baseline operator journey

1. Open Riemann Lab. The first-run state explains the two immediately useful outcomes: measure compression and create a recoverable export. A synthetic fixture action supplies safe data for a first demonstration.
2. Select a file through the bounded upload or choose an existing authorized artifact. Show source bytes and the exact preservation boundary. Do not show server filesystem paths or a preview that executes a file parser unnecessarily.
3. Choose **Store**, **Zstd fast**, or **Zstd balanced** when available. Friendly names resolve to exact immutable settings in the preview. A research option is visually distinct and absent when the research capability is unavailable.
4. Preview the source hash, method, limits, expected resource lane and optional public recipients. Encrypted `age-x25519/v1` exports require the explicitly selected owner recovery recipient, matching retained identity and fresh scoped authorization so the full envelope can be decrypted/decoded before completion; the UI never inserts a recipient silently. Cost fields not yet measured say **Not measured**. The action is **Run measurement** or **Create export**, whichever operation was chosen.
5. Show queued/running progress with stages such as checking source, encoding, encrypting, verifying and finalizing. Byte progress is real and has a denominator only when known. Cancellation stays reachable.
6. Show the exact result: original size, payload size, final encrypted size if present, total elapsed time, encode/decode times, resource peak, byte-identity result and any limitation. Let the user open evidence and download only a finalized artifact.
7. Restore into a new destination. Verify the entire envelope and original bytes before exposing the restored artifact. A wrong identity or missing decoder returns a specific reason and never offers a partial file as recovered.

Acceptance: use the actual browser, HTTP owner, ledger, process provider, storage and evidence reader against isolated synthetic data. A mocked screenshot or a direct file writer is not an end-to-end result.

## 3. Research journey

The experiment editor requires one hypothesis, one primary metric, declared data family, corpus version/split, candidate configuration, baseline set, resource/time budget and stopping rule. It is a structured editor over an immutable record; arbitrary executable code is not a form field.

The preview makes three classifications visible: **Established method**, **RH-inspired experiment**, and **Derived from a cited theorem**. The last requires an algorithm card with exact effective derivation. It does not follow from selecting a zeta-frequency table or typing a paper URL.

A run shows every arm and its outcome. The compare view does not hide timeouts, failures or larger artifacts. A rejected candidate has a useful result page: the question, evidence, reason it lost, applicable scope and next hypothesis if any. Inconclusive means the evidence does not resolve the question; it is never a near-pass color.

**Custom research (2026-12-01).** The Experiments rail's first entry, "Custom research" (`?view=experiments&hypothesis=custom`), opens a structured designer for the operator's own `U-` hypothesis beside the guided frozen protocols: method, data or bounded parameters (with an optional sweep), criteria from recorded metrics, seed and budget; Preview shows the server's exact configuration SHA-256 before anything is created; Freeze, Run, Reproduce, Clone (a new revision naming its parent) and Export (configuration, verified report and trials) follow. Its outcome is always labelled "user-defined criterion" and is never shown as a qualification.

For cryptographic research, use **Research primitive — not available for exports**. Never put experimental ciphers in the same normal encryption menu as age, even behind a warning checkbox. A randomness score or performance graph cannot produce a security-strength badge.

**H-CRYPTO-2 (2026-12-03).** The follow-on questions H-ZK-1, H-ZK-2, H-ZK-3′ (registered as `H-ZK-3P`), H-ZK-4 and H-ZK-5 are frozen hypotheses in the crypto lane with no Lab harness. Their outcomes were recorded by offline qualification runs of the command-line engines on the DGX Spark, so the Experiments view shows each as "recorded in qualification run … (offline)" with its document, never as a measurement of this installation. H-ZK-4's workbench lists the recorded certificates of every published parameter set (run `qual-80e1f2d8`), with H-ZK-5's every-split margin for the batch sets (run `qual-d93db7b0`), and compares key-set styles across prime sizes; a row's **Verify here** re-derives that set's certificate on this machine through the governed `key-space-certificate` computation. Theorem T is in the theorem catalog as a paper proof, not formalized in Lean, with its independent review (correct; equality at p = 23) and novelty status recorded, linked from H-ZK-4 and H-ZK-5 by declared `uses-theorem` edges. None of it is a hardness, uniformity or post-quantum security claim.

**Research programme closure (2026-12-03).** Three more preregistered questions are frozen hypotheses with no Lab harness: H-PQ-1 (crypto lane, recorded in run `qual-80bff034`), H-MIKE-1 (crypto lane, discontinued by the owner) and EF-A (arithmetic lane, recorded in the run root `ef-a-quadclassunit-20261203`). A question recorded offline is closed in the workbench whatever its lane, and its method cell shows its candidate rather than the lane's generic contract. A discontinued question is shown as **incomplete · no verdict**, never as closed with an outcome. H-ZK-5's result cell also shows its 1020-bit follow-up closure beside the recorded outcome. Discover → Claims lists every frozen hypothesis with its offline disposition (recorded, closed, rejected before measurement, incomplete) instead of "Not run here". The theorem catalog adds Theorems L, G and N (hash-chain encodings) as paper statements, each with its own attribution label: Theorem L is credited to PR #17 of `MuncleUscles/post-quantum-signatures`, and Theorems G and N are this project's, with Theorem N marked not independently reviewed. The index of every outcome is `research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md`.

## 4. Comparison and visualization

The primary table is exact and exportable:

| Column | Definition |
| --- | --- |
| Input identity | Dataset revision/source SHA and byte count |
| Method | Exact codec/transform/envelope versions and settings |
| Original bytes | Full preservation boundary |
| Payload bytes | Entire `.zre`, including framing/metadata |
| Final bytes | Actual delivered encrypted or plain artifact |
| Reduction | `1 - final_bytes / original_bytes`; undefined for empty input |
| Encode/decode | Defined measured boundaries, both shown |
| Total operation | Actual user operation from admitted start to completed verification/adoption |
| Memory and disk | Observed peaks plus declared budgets |
| Exact recovery | Passed, failed, not run, or unavailable |
| Qualification | Scope-specific decision tied to evidence |

Use a size-versus-latency scatterplot to show tradeoffs when several methods are compared. Color identifies methods or eligibility, not a vague quality score. Axes have units and are stable across matched runs; zero and missing values are distinct. A row/table remains available for keyboard and screen-reader access.

Require matched corpus, preservation scope, hardware, provider identity, resource profile and timing boundary before computing a headline speedup. An unmatched comparison can still be inspected side by side, but states exactly why no aggregate result is valid. Show trial counts, distribution summaries, paired uncertainty and whether data were used for tuning.

For a single file, a percentage is descriptive only. Do not attach a corpus-wide confidence claim to one run. For encrypted data, compare the same envelope profile and recipient count when measuring total bytes. Show first-use costs separately from a declared reuse scenario.

## 5. States and copy

| Condition | Required behavior |
| --- | --- |
| Feature disabled | No mutating action is reachable; capability explains how the operator enables the feature |
| Provider absent or hash mismatch | Name the exact unavailable provider and repair/check action; do not try another executable silently |
| No data | Offer bounded upload, existing artifact selection or synthetic fixture |
| Unsupported data type | Offer opaque byte wrapping if supported; do not silently quantize/reformat |
| Queue busy | Name the durable waiting reason; do not promise an ETA or treat another workload as dead |
| Resource refusal | Show required versus available/allowed values and preserved source state |
| Stopping | Keep stopping visible until child termination and cleanup are confirmed |
| Lost connection | Preserve run ID and resume event reading; no duplicate submission on reconnect |
| Source changed | Refuse with source-integrity reason and let the user create a new revision |
| Missing private identity | Restore is unavailable; compression/encryption-to-public-recipient can remain available under its selected policy |
| Wrong key/tampered/truncated | Generic safe user error plus a structured diagnostic; no source/key/plaintext leak |
| No useful improvement | Display the full result and baseline recommendation; the research record is still valuable |
| Partial proof checking | Show completed stages and missing scope; do not show “RH verified here” |
| Old unknown format | Explain supported versions; do not guess a decoder or download one |
| Cleanup failed | Preserve the failure record and show owned retained bytes; do not report cleanup success |

Logs and diagnostics should explain operational causes without private keys, absolute private paths, prompts, model content, sensitive filenames or raw plaintext. Error IDs link to bounded redacted details.

## 6. Studio and Forensics entry points

Studio archive actions appear only on supported selected artifacts and create a derivative with a new identity. The user must be able to see exactly which source bytes were archived and where the original remains. An archive action does not adopt a still/clip, change a Shot or choose a creative result.

Forensics offers the wrapper on a **completed sealed export**, with the original bundle's inclusion options already fixed. The result view has separate rows for transport-envelope verification, restored parent-bundle SHA-256 and the existing forensic verifier outcome. Avoid a single green “evidence authentic” badge.

Model cache experiments remain explicit and disposable until qualified. The UI must distinguish disk storage from model RAM/VRAM and show actual time-to-load measurements. It never offers to delete a model's ordinary file merely because a compressed copy exists.

Signal3 is a proposed integration boundary, not a presumed installed service. If no adapter is connected, display that state and allow supported artifact handoff without inventing a live control.

## 7. Visual and accessibility acceptance

Inspect the real served page at 1920×1080 as required by current repo practice, and at a smaller viewport that exercises wrapping. Reuse the current type scale, color tokens and spacing; do not introduce a competing neon brand system. Large result tables need visible column definitions and horizontal overflow that keeps actions reachable.

Exercise keyboard-only upload/select/configure/run/cancel/compare/download; focus moves to validation summaries and returns sensibly after dialogs. Progress updates are announced without flooding assistive technology. Reduced motion works. Status meaning does not rely on color alone. Empty/error/loading states are reviewed as part of the feature rather than left to defaults.

Capture actual screenshots and the served build/run IDs for the baseline journey, refused job, cancelled job, negative research result, export/restore and historical result. This proves UI behavior. It does not substitute for byte checks, security review or the owner's product/artistic acceptance.
