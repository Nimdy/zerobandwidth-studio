# Qualification, fault matrix and decisions

Status: acceptance specification. No row below is a completed test or measurement. All capability states begin **Not built**; the current planning delivery has only document/manifest checks.

## 1. Separate verdicts

| Axis | Evidence that can change it | Evidence that cannot |
| --- | --- | --- |
| Source/proof scope | Exact statement, pinned source, axiom/comparator evidence and explicit local/external scope | URL existence, cached files, an LLM explanation |
| Algorithm correctness | Exact inverse/certified computation, independent references and applicable proof obligations | Attractive output, speed, statistical randomness |
| Byte recovery | Matching original length and SHA-256 after full decode on exact fixtures/inputs | Approximate float equality, similar image/audio |
| Envelope integration | Official provider interoperability, complete authentication, secret-handling and failure checks | Merely producing ciphertext or an exit code |
| Measured efficiency | Frozen corpus, matched baselines, complete costs and saved raw trials | Targets, kernel-only timings, a cherry-picked file |
| Operational readiness | Durable ownership, recovery, bounded resource use and actual served workflow | A static page or independently green unit branches |
| Product acceptance | Applicable owner/operator judgment with exact scope | Engineering metrics or an agent's interpretation |
| Release qualification | Current required release evidence and authorization | Private branch availability or a planning document |

## 2. Mandatory fault coverage

| Boundary | Cases | Required result |
| --- | --- | --- |
| Source selection | Missing ID, cross-domain ID, stale revision, changed inode/content, symlink/hardlink | Refuse or create a new explicit revision; never process different bytes under the old identity |
| Upload | Too large, timeout, duplicated request, interrupted body, cross-site origin | Bounded refusal; no orphan adopted input; idempotent retry semantics |
| Container header | Bad magic/version/reserved bits, overflow, excessive lengths, mismatched counts | Reject before large allocation |
| Manifest | Duplicate keys, invalid UTF-8/surrogate, noncanonical JSON, unknown fields, unsafe advisory name | Reject consistently in both implementations |
| Chunk framing | Wrong order/index/offset, zero-length, extra frame, truncation, stored/raw mismatch | Reject and preserve unadopted output only |
| Entropy decoder | Window bomb, dictionary dependence, concatenated/skippable frames, wrong declared size | Bounded deterministic failure |
| Terminal | Missing/replaced terminal, recomputed but inconsistent totals, trailing bytes | Fail complete-file verification |
| Encryption | Wrong identity, mutated header/ciphertext, removed/reordered/final chunks, oversized header | No published plaintext; safe redacted reason |
| Authenticated malicious input | A valid age envelope containing a malicious `.zre` | Envelope can pass while inner parser refuses; both results remain distinct |
| Key handling | Error paths, child argv, traces, browser views, serialized job payload | No private key/passphrase/private locator leakage |
| Ownership | Duplicate enqueue, expired lease with live child, old worker generation, lost launch acknowledgement | Observe/reconcile same attempt; no second uncontrolled execution or stale publish |
| Cancellation | Queued/running/encrypting/finalizing, unresponsive child, child grandchildren | Confirm termination or explicit unresolved ownership before releasing shared reservation |
| Resource limits | ENOSPC, RAM/time quota, stdout flood, stalled consumer, oversized restoration | Bounded stop/refusal; exact source preserved; cleanup status truthful |
| Recovery | Restart before/after publish or DB commit, corrupt checkpoint, provider missing | Idempotent reconciliation; no missing or duplicate finalized artifact presented as complete |
| Compatibility | Old fixture, unknown codec/version, changed provider pin | Old supported data decodes; unknown data refuses; provenance changes create new evidence scope |
| Forensics | Omitted originals, changed parent bundle, failed original verifier | Wrapper cannot alter inclusion policy or report forensic integrity from envelope alone |
| UI | Refresh, back/forward, reconnect, keyboard cancel, mismatch compare, unavailable capability | Same durable run; reachable action; no fabricated comparison or result |

For selected malformed fixtures recompute all noncryptographic checksums and, when relevant, encrypt with a legitimate synthetic recipient. This ensures the parser's semantic boundary is exercised instead of only discovering a checksum mismatch.

## 3. Performance measurement contract

The compression/benchmark document owns the detailed protocol. The primary metrics use the delivered artifact, not only compressed payload bytes:

`ratio = final_artifact_bytes / original_bytes`

`reduction = 1 - ratio`

`speedup = baseline_total_seconds / candidate_total_seconds`

The ratio is undefined for an empty input. An output larger than its source has negative reduction and is not hidden. When encryption is chosen, final artifact includes its complete envelope. Separately show raw payload metrics for diagnosis.

The end-to-end timing includes the declared input read/hash, selection/fitting, transform, entropy coding, framing, encryption, output I/O, transfer when applicable, decryption, restoration and verification. Some user operations use only a subset; identify that operation precisely and apply the same boundary to the baseline. A load-time comparison includes loss of memory mapping and temporary decompression storage.

Randomize paired run order, separate cold/warm cache scenarios, save every trial and report central/tail behavior with uncertainty. Resample by source family/session/project rather than treating correlated chunks as independent samples. Freeze the strongest eligible comparator on development data. Adjust for multiple comparisons when making simultaneous inferential claims; do not tune on the final holdout.

A selection policy can favor size at a decode cost, or latency with a modest size cost, but must declare that tradeoff before qualification. The proposed thresholds in the master plan are policy choices, not scientific laws or a promise of a win. Report the complete Pareto set where useful.

## 4. Break-even analysis

For a one-way transfer of N original bytes, compression ratio r, link throughput B, compression throughput Ec and decompression throughput Dc, a simplified additional-work comparison is:

`N/Ec + r*N/B + N/Dc < N/B`.

Thus a useful first approximation is `1/Ec + 1/Dc < (1-r)/B`. The units must match. This deliberately omits setup, disk, encryption, hashing and streaming overlap; the actual measured model includes them and cannot double-count perfectly overlapping stages as sequential. Use the approximation to identify promising regimes, never as a replacement for application measurements.

For local NVMe/model loads, decompression may dominate the bytes saved. For remote transfer, the smaller payload may compensate for additional CPU work. Already-compressed/encrypted data commonly offer little exploitable redundancy; the required negative controls measure that behavior instead of assuming a particular gain.

## 5. Evidence bundle

Every qualification bundle identifies repository commit/tree, dirty status if any, served build where relevant, host profile, provider versions/source/executable hashes, corpus/split hashes, immutable run/attempt IDs, actual commands, complete test outcomes, raw trial records, screens, decisions and limitations. Keep private source data and key material outside portable reports.

Results with no local execution say `not_run`. External proof reports are marked external. Raw logs identify interrupted trials and excluded trials with the predeclared rule. A minimized failure fixture is retained when safe. SHA-256 protects byte identity within the stated trust model; a public report is not automatically signed or an independent audit.

The qualification report should be reconstructible from machine records without requiring chat history. Evidence export must not read arbitrary files from a path supplied by a browser. A trusted offline verifier comes from the trusted repository/provider installation; never execute a verifier extracted from an untrusted bundle.

## 6. Capability disposition template

Use the following fields for each capability. This is a template, not a filled result:

```json
{
  "capability": "opaque-file-zstd-v1",
  "implementation_status": "not_built",
  "source_revision": null,
  "served_build": null,
  "hardware_scope": [],
  "correctness": "not_run",
  "security_integration": "not_run",
  "performance": "not_measured",
  "research_outcome": "not_applicable",
  "operator_acceptance": "not_requested",
  "evidence": [],
  "limitations": [],
  "next_task": "P01-T01"
}
```

The same report separately lists spectral/arithmetic/cipher research, Forensics wrapping, model caches, adapters and accelerators. Do not turn those independent statuses into a single project green light.

## 7. Research and release decisions

An experiment closes with supported, unsupported or inconclusive findings after its planned work. A source/resource blocker is an unfinished task, with the blocker named. The program disposition records all of them without requiring success to prepare the baseline release.

Real-data encrypted exports always use the qualified standard provider. A new mathematical cipher cannot be promoted through a generic registry toggle; it needs a separate reviewed construction/security/adoption project. External review and public disclosure are separate actions that the agent does not initiate without the appropriate request.

Live Studio activation requires the current source/build/queue/rollback checks and applicable authorization. Do all reviewable engineering and prepare the exact candidate first. A publication or licensing decision already pending elsewhere in this repository is not silently resolved by adding this feature.

## 8. Planning-only validation

For the present documentation change, validate internal links, task IDs, dependency cycles, schema syntax, primary-task counts, contract consistency, exact repository seam references and whitespace. Run no Studio test suite or DGX benchmark merely to validate a document. Report these as document checks, not implementation tests.
