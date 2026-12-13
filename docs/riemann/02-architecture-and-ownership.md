# Architecture, ownership and execution contracts

Status: proposed implementation. Source baseline and planning scope are in the [master blueprint](../RIEMANN_ENGINE_PLAN.md). All paths below are targets unless identified as observed existing code.

## 1. Preserve Studio's owners

Riemann Lab is an application domain under `lib/riemann`, not a second runtime that coordinates by files, `pgrep` or a parallel queue. Existing HTTP routes own mutations; the existing `cockpit_jobs` worker owns admitted heavy execution; the existing guardian owns host/GPU resource safety. Riemann adds a typed specification, executor, artifact store and result validation behind those owners.

The repository review found that CPU forensic jobs deliberately use `job_class='gpu'`. That class selects shared serialization; it does not describe instruction execution. `claimNextGpuJob`, the worker pending predicate, `activeGpuJob` and external-child recovery predicates all contain filters that need an explicit `riemann-task` integration. Use `executionClass: cpu|cuda` in the immutable spec and UI. Do not rename the old classes or add a second scheduler in this feature. [Observed source seams](01-repository-integration.md).

## 2. Proposed source map

| Path | Owner and permitted dependencies |
| --- | --- |
| `lib/riemann/contracts.ts`, `limits.ts`, `errors.ts` | Pure types, bounds and reason codes; no Node/Next side effects in browser-safe exports |
| `lib/riemann/container/` | Pure format descriptions and bounded readers; importable by offline verification without Next, SQLite or ComfyUI |
| `lib/riemann/codecs/registry.ts` | Stable baseline codec IDs and decode requirements |
| `lib/riemann/codecs/experimental-registry.ts` | Research candidates; ineligible for normal export until a qualified immutable version is admitted |
| `lib/riemann/store.ts`, `storage.ts` | Server-only persistence and private artifact ownership; existing central SQLite migration owner |
| `lib/riemann/job-server.ts`, `execution-server.ts` | Validated admission, immutable spec freeze, existing-worker dispatch and strict lease writes |
| `lib/riemann/crypto/` | Official envelope provider, public recipient records and scoped host-side identity handles; no primitive implementations |
| `lib/riemann/datasets/`, `benchmarks/`, `research/` | Immutable corpora, trial records, source/lemma cards and qualification decisions |
| `lib/riemann/integrations/` | Adapters consuming actual Studio artifact and Forensics export owners |
| `app/api/riemann/` | Small HTTP adapters over the domain; browser-origin policy and bounded request validation |
| `app/rnd/riemann/`, `components/rnd/riemann/` | Existing theme, accessibility and navigation; pure view models rather than raw records with secrets |
| `scripts/riemann/cli.mjs` | Managed CLI: submits/polls HTTP operations, never edits runtime stores |
| `scripts/riemann/providers/` | Fixed child programs invoked only by the worker with owned staging handles and bounded arguments |
| `scripts/riemann/offline/` | Inspect/verify/unpack explicit operator files without app access, network or embedded-code execution |
| `research/riemann/` | Optional proof, spectral and cryptographic reference programs; no production runtime imports |
| `native/riemann/` | Optional acceleration only after profiling; same format and reference vectors |
| `tests/fixtures/riemann/` | Small synthetic vectors and invalid-input fixtures only |

If the implementation checkout already has an equivalent helper, use it. Avoid moving or extracting forensic code merely for aesthetic reuse: preserve its tested contracts and source pins. New root prefixes such as `research/riemann/` and `native/riemann/` need classification through the existing release policy when implemented; the planning docs are already under the documentation rules.

## 3. Durable records and identities

The exact schema is specified in [API and data contracts](06-api-and-data-contracts.md). The required logical entities are:

| Entity | Mutable portion | Immutable identity |
| --- | --- | --- |
| Dataset | Display label/current revision pointer | Revision manifest, source families and source-byte digests |
| Source or theorem record | Current observation pointer | URL/revision/statement/toolchain/checker scope and hashes |
| Algorithm/codec | Eligibility pointer | Versioned algorithm, parameters and decoder requirement |
| Run | State/progress under a fenced writer | Frozen request, spec hash, provider pins and input revisions |
| Attempt | Liveness under the same owner | Attempt ID, launch intent, child identity and checkpoint lineage |
| Artifact | Retention/reference counts | Exact bytes, byte count, content SHA-256 and parent identities |
| Trial | None after finalization | Input/config/provider/hardware identity and raw measurements |
| Qualification decision | Superseding decision pointer | Scope, gate version, evidence references and decision author/type |
| Public recipient | Label/retired state | Exact public recipient and stable fingerprint |

Source, `.zre` payload and `.zre.age` ciphertext hashes are different values. Encryption randomness means repeated exports need not have equal ciphertext hashes. A receipt ID, filename, timestamp, label or HTTP ETag is not the source-byte identity. A source path is a locator and must not be serialized as authority.

Use the existing central SQLite owner for additive tables and indexes; do not create a second database containing conflicting job state. A run plus its immutable spec, idempotency record and `cockpit_jobs` reference is created transactionally. Schema versioning must be compatible with a backup/rollback decision: never reset or destructively migrate `data/` to make tests pass.

## 4. Run lifecycle and publication

```mermaid
stateDiagram-v2
  [*] --> Requested
  Requested --> Refused: invalid or unavailable
  Requested --> Queued: frozen spec
  Queued --> Cancelled: stopped before launch
  Queued --> Claimed: fenced lease
  Claimed --> Running: durable launch intent
  Claimed --> Refused: admission refused
  Running --> Finalizing: all producers finished
  Running --> Cancelling: stop requested
  Cancelling --> Cancelled: child termination confirmed
  Running --> Failed: terminal failure
  Finalizing --> Completed: verified atomic publish
  Finalizing --> Failed: verification failure
  Completed --> [*]
  Refused --> [*]
  Failed --> [*]
  Cancelled --> [*]
```

The diagram's Cancelling node is a display state derived from `stopRequested=true` while the persisted RunState remains claimed/running/finalizing. The API contract owns that canonical mapping; do not add a second persisted cancelling enum. An expired lease is not a terminal state and does not prove an external child is dead. A successor uses durable launch intent and child ownership to observe, reattach or cancel the same attempt before considering a new launch. Generation fences prevent the old worker from publishing.

Public completion requires all of the following: input identity stayed valid; all producers and consumers exited successfully; declared byte counts and terminal frame checks match; the reconstructed source digest matches; any required envelope authentication/decryption verification passed; fsync/atomic publication completed; the database and object state can be reconciled after a crash. A wrapper process exit code alone is insufficient.

Every result includes `bitExactRoundTrip` separately from `envelopeAuthentication`. The fixed `age-x25519/v1` Studio product profile is self-recoverable: the owner explicitly selects a recovery recipient associated with a retained identity, supplies fresh scoped authorization, and the worker decrypts the complete envelope and decodes/hashes the exact source before publishing. The app never appends a recipient silently. An export addressed only to recipients whose private keys are unavailable locally is unavailable in this initial profile; external-recipient-only export needs a future explicit policy. This is a product verification choice, not a requirement of age itself. Tests use disposable identities, so missing real owner keys do not block engineering qualification or trigger automatic production-key creation.

## 5. Storage and I/O discipline

Proposed runtime root: `data/riemann/`, resolved server-side through a configured owner, with separate `inputs`, `artifacts`, `attempts` and `reports` directories. All are private and gitignored. Implementation must align that root with existing workspace maintenance/backup rules before use. Large corpora/proof caches can live in explicitly configured external storage; the registry stores opaque handles and real capacity checks, not arbitrary HTTP paths.

Use immutable object handles and same-descriptor streaming verification. Check symlinks, links, file type, inode/device, size and mutation indicators before/after reads under the existing contract. Hash the actual bytes streamed. A completed preflight hash does not authorize later changed bytes. Workers write only attempt-owned paths/FDs; exclusive creation and atomic rename prevent replacement of other jobs' output.

The v1 `.zre` contains one opaque byte stream. Multiple selected files become independent runs/group progress or an existing governed archive whose exact bytes are wrapped. The new decoder does not invent tar/ZIP extraction. Filename metadata is advisory and never a filesystem destination. An offline unpack chooses a new explicit destination and refuses overwrites and runtime roots.

Plan worst-case storage for source retention, compressed input, encrypted output, quarantine restoration and verification. Do not assume a compressed stream will be smaller. Backpressure applies to every pipe. Stalled readers, output growth, log flooding and disk exhaustion produce bounded failures. Cleanup can unlink only the attempt's owned temporary files; cancellation is not secure erasure and no SSD sanitization claim is made.

## 6. Initial resource policy

These are **proposed configuration defaults**, not measured optimum settings. The format document owns byte-level ceilings. This registry is the single implementation policy source consumed by admission, parsing and UI.

| Limit | Initial policy | Rule |
| --- | --- | --- |
| Raw chunk target | 4 MiB | Research sweep can include 64 KiB, 256 KiB and 1 MiB |
| Decoded chunk hard ceiling | 16 MiB | Reject before allocation |
| Encoded chunk hard ceiling | 32 MiB | Never trust a frame-declared size alone |
| Zstd decoder window | 16 MiB | Enforce through the selected provider |
| Container manifest | 1 MiB | Strict bounded UTF-8 with agreed canonical representation |
| Dictionary | None in production v1; 8 MiB maximum in a separately versioned research profile | Embed and charge all required bytes; unknown dictionary profile refuses |
| Expanded original bytes | 4 GiB default | Explicit profile may increase within format maximum and actual capacity admission; no limit is inferred from ciphertext size |
| Age header | 64 KiB | Apply before expensive recipient processing |
| Age recipients | 32 | Native allowlisted profile only |
| Codec worker RSS budget | 512 MiB initial | Includes all live buffers, interpreter and provider overhead; if unavailable report/refuse rather than claim enforcement |
| Initial worker CPU allocation | At most 4 threads, explicitly pinned | Total nested library/BLAS threads count; no hidden core oversubscription |
| Initial task duration | 1,800 seconds for baseline worker profile | Long experiments are explicit versioned profiles with current guardian admission |
| Concurrent heavy Riemann jobs | One within existing shared lane | No concurrency to evade current serialization |
| Proof replay | Separate explicit profile, initially unavailable until independently admitted | Never widen Forensics' 8 GiB/16 GiB/four-thread/1,800-second profile |

The encoded transport allowance is a checked function of original-byte bounds plus exact container and envelope overhead. A valid raw-fallback file at the original-size ceiling must not be rejected simply because framing adds bytes. Compute that function from the normative format and pinned provider; cap unauthenticated input independently. For any unknown or unsupported bound, refuse the proposed operation rather than allocate optimistically.

The existing Prism `bounded_cpu.py` provides a specific Python owner lock and parent-death behavior. It does not alone provide wall-time, RSS, disk, filesystem or syscall containment. Do not call it a general sandbox or silently change its pinned bytes. Use an explicit process owner/resource mechanism for each provider under existing policy. Proof metaprograms need stronger isolation than ordinary codec calls.

## 7. Dependency and host policy

Use the repository's pinned npm/Node setup. Do not install a new package manager, change render environments, upgrade ComfyUI, download model weights or add a Rust/Go toolchain to Studio startup. Pin optional binaries/venvs in explicit setup stages with exact sources, licenses, build/archive hashes and executable verification. Runtime requests never run a package manager or fetch a decoder.

DGX ARM64 is the initial executed qualification target. x86 decoder portability can be demonstrated in a separate allowed test environment without running the owner's 5090 stack. A feature can be DGX-only and still complete. Public 5090 qualification remains a different existing requirement; do not claim it from Spark tests or hold all DGX research indefinitely for owner-run 5090 work.

Crypto/codec failure never causes a model swap, a guardian-floor reduction, a fallback to a research cipher, a service restart or a public network listener. All provider changes create a new reproducible identity and invalidate only evidence tied to the changed implementation.

## 8. Feature flags and eligibility

Use one server-resolved capability model. Proposed settings are `ZB_RIEMANN_ENABLED` for the workspace, `ZB_RIEMANN_RESEARCH_ENABLED` for registered experiments, and per-provider qualifications keyed to exact hardware/configuration. Names are proposed; reconcile with the repository's current flag conventions in P01.

Flags determine whether a route/action is offered. They do not constitute a result. Separate `installed`, `supported`, `correctnessVerified`, `performanceQualified`, `operatorAccepted` and `releaseQualified`. Missing provider evidence returns a stable unavailability reason. Unknown codec IDs are never interpreted as raw. Decryption cannot fall back to ignoring authentication.

The default `raw/v1` and `zstd/v1` profiles do not depend on RH. A proof-derived algorithm requires an algorithm card with exact derivation. A heuristic retains its `rh_inspired_heuristic` label even if it is useful. New cipher candidates remain unreachable by production routes.

## 9. Review order

Before writing shared-worker code, review every discriminator and claim/recovery query listed in the integration review. Before shipping binary readers, review the exact format and hostile parser cases. Before admitting encryption, review identity access, logging, provider pins and finalization. Before claiming a gain, review the corpus split, full cost model and held-out protocol. Before source promotion or service control, read current repo authority and actual queue/build/rollback evidence.

These reviews answer concrete risks. They are not repeated permission prompts for ordinary implementation that is already authorized.

## 10. Architecture decision records (P01-T08, 2026-12-01)

Each record describes code that has landed on `develop`. The commit is given where the decision first took effect.

| # | Decision | Alternatives considered | Why | Reversal cost |
| --- | --- | --- | --- | --- |
| ADR-1 | Riemann runs on the existing `cockpit_jobs` worker as kind `riemann-task`, with `job_class='gpu'` selecting the shared serialized lane and `executionClass` naming the hardware (`72dd25f7`) | A second scheduler; a new `cpu` job class | A second scheduler could run beside a render and evade the guardian. A new class would leave the fixed claim, recovery and busy predicates blind to it (01 §2). | A class redesign needs its own migration and the predicate tests in `riemann-worker`. |
| ADR-2 | The v1 container is implemented in TypeScript over Node's `zlib` zstd, cross-checked by an independent Python/ctypes reference (`6b1e7489`) | Python reference providers first (blueprint default) | One validator is shared by the worker, the offline CLI and the UI. Independence is kept by a second implementation that agrees on every vector and all 110 malformed inputs. | A provider swap behind `lib/riemann/container`. The golden vectors pin the bytes. |
| ADR-3 | Encryption is the official age v1.3.2 binary, pinned by hash and Sigsum proof, called with fixed argv, an empty environment and descriptors only (`c59e166a`, `ce97859e`) | A library AEAD; a custom streaming format; apt's age 1.1.1 | The owner approved the official release. No home-grown cryptography, and no path or secret reaches argv or stderr. | Re-pin a new release with `acquire-age.sh` and the lock. |
| ADR-4 | Encrypted export is self-recoverable: the worker decrypts and fully verifies before publishing; decryption output is staged and adopted only after exit 0 and inner verification (`ce97859e`) | Trust the encryption exit code; stream plaintext directly | age writes an authenticated prefix before failing on truncation (measured). | Low. A future external-recipient-only profile is additive. |
| ADR-5 | Identity secrets live outside `data/`, in a per-instance private registry; authorization handles exist only in process memory (`ce97859e`) | Store identities under `data/riemann`; persist handles | Workspace archives and data backups must not copy secret keys. A candidate must not share the live registry. A persisted handle would outlive its authority. | Moving the root is one function plus a documented migration of operator files. |
| ADR-6 | Raw fallback is per chunk, by complete frame size; the v1 codec allowlist is raw/zstd only; transforms are research arms in their own counted envelope (`6b1e7489`, `db8dd065`) | Whole-file fallback; transforms inside v1 | Exact bounds per chunk, and no format extension without a reviewed version. | A format v1.1 with its own decoder identity and fixtures. |
| ADR-7 | The decoder is frozen: v1.0 accepts only major 1, minor 0, zero flags and reserved bytes; golden vectors are retained forever (`6b1e7489`) | Lenient decoding of future minors | Guessing at unknown semantics is a silent-corruption risk. | None for readers; writers must version. |
| ADR-8 | Research is quarantined: experiment lanes are admitted only through `/experiments` with frozen hypotheses; no research id can map to a production codec id; `admit_profile` was not implemented (`ea83c4cd`) and is now the operator-only decision of 06 §5 for the one pinned profile `adaptive-pcm/v1` (11), never a codec id | A registry flag that promotes a research codec | Promotion must be an explicit, evidence-backed operator decision (06 §5). | Implementing `admit_profile` later is additive. |
| ADR-9 | The baseline profile never releases the planner or touches ComfyUI; it admits only on the guardian's own memory and scratch readings (`72dd25f7`) | Reuse the forensic CPU admission, which releases the planner | A private candidate shares the live planner (observed 2026-12-01). A 512 MiB job has no need to evict a 22 GB model. | A larger profile can release the planner under the `riemann-task` label, which records a restore. |
