# ZeroBandwidth Riemann Engine — implementation blueprint

**State (2026-12-02): BUILT, SERVED AND ACCEPTED; in maintenance and research use.** The owner accepted the program's
engineering objectives on 2026-12-02. The current state, release disposition, capability matrix and open items are in
[riemann/13-closure-and-handoff.md](riemann/13-closure-and-handoff.md); task status and evidence are in
[the ledger](riemann/implementation-plan.json); what maintenance may not do is in
[riemann/12-maintenance-boundaries.md](riemann/12-maintenance-boundaries.md). The rest of this file is the blueprint as
planned. Its contracts still define the container and the API, but its status lines and plans are historical.

*Originally (2026-11-24):* **State: PLANNED / NOT BUILT.** This commit is a repository planning deliverable. It contains no implemented codec, encryption feature, local RH proof replay, benchmark result, deployment or performance claim.

> **Reconciliation, 2026-12-01 (implementation authorized).** The owner authorized implementation on `develop`
> (kickoff of 2026-12-01). This blueprint was imported unchanged from PR #287 (`d24d2bcb`); PR #287 stays unmerged.
> Current `main` was `6b6122d6` (564 commits after the planning base); the DGX served deploy 243 (slot-b, `ccc957c`),
> rollback 242, queue idle, planner up. What changed against the planning text:
> - Seams: [01 §7](riemann/01-repository-integration.md) re-verifies every integration point at the current tree.
>   Only `nav-links.tsx`, `render-job-server.ts`, `sqlite.ts` and `planner-residency.ts` moved, plus the new
>   `planner-restore-obligation.ts` (PR #349). Riemann takes its own planner workload label that records a restore;
>   it must not reuse the forensic-analysis branch, which clears any obligation.
> - Providers on the Spark: Zstd is present (Node `zlib` with libzstd 1.5.7; system `zstd`/libzstd 1.5.5), so P04 needs
>   no download. The official `age` binary is **not installed** and there is no Go/Rust toolchain: P05 is blocked on the
>   owner's decision to install a pinned `age` release. No Lean toolchain is installed; local proof replay is
>   `resource_blocked` for the concrete reasons in `lib/riemann/sources/registry.ts` (`LOCAL_REPLAY_BLOCKERS`).
> - Sources: all five pinned revisions exist; the original's Mathlib is `0df444a360eaa60ab8c11dca51a86af692955474`;
>   the Schoenfeld revision proves only the equivalence with RH (the unconditional bound is a reported composition).
> - Processing language: the v1 container is implemented in TypeScript over Node's zlib (one process owner, importable
>   offline), with an independent Python reference (ctypes libzstd) for cross-language vectors, instead of "Python
>   reference providers" first. Reason: the worker, offline CLI and UI share one validator; independence is kept by the
>   second implementation. Reversal cost: a provider swap behind the same container contract.
> - Status lives in [the ledger](riemann/implementation-plan.json); prose status lines elsewhere are historical.

**Repository:** the private development repository
**Planning source:** `main` at `946e28e19a337c72ad18ef999e9b00445bbcec8e`
**Prepared:** 2026-11-24, America/New_York
**Owner request:** develop a comprehensive feature plan in this repository, including all phases and enough detail for a sustained implementation run.

## 1. What we are building

Build **Riemann Lab**, a new R&D workspace inside ZeroBandwidth Studio, and **ZeroBandwidth Riemann Engine (ZRE)**, its governed processing domain. It will inspect mathematical sources, run reproducible compression experiments, compare real costs, produce exact-restoration archives and encrypt exports through an established provider. Qualified results can later support Studio archival/cache workflows and wrap existing Forensics export bundles.

The useful first delivery is an actual end-to-end workflow: select a safe source artifact, freeze its identity, compress or store it, optionally encrypt it, restore it, compare every original byte, and show the complete evidence. The research tracks then ask whether arithmetic bounds, reversible modular transforms, prime-informed predictors or finite zeta-derived bases improve a measured workload. A novel cryptographic primitive requires its own specification, attack analysis and independent review.

**The implementation must remain useful if every RH-inspired experiment loses.** A correct, measured negative result completes a research assessment. It does not justify inventing a win, hiding overhead, shipping an unreviewed cipher or marking missing evidence as passed.

This blueprint supports a single substantial kickoff followed by autonomous, dependency-ordered implementation. It cannot promise a mathematical discovery, a security proof, a hardware result without access, or completion of every gated research campaign in one model context. [The execution playbook](riemann/09-agent-execution-playbook.md) defines checkpointing, continuation and precise stopping conditions.

## 2. Mathematical evidence and limits

The Lean FRO and Mathlib Initiative published a joint statement endorsing the correctness of the released RH formal statement and proof. The community repository describes RH and GRH for **Dirichlet L-functions** and distinguishes cached inspection from rebuilding and rechecking the proof. Those are externally reported mathematical results. This planning work has not reproduced the proof locally, extracted a faster application algorithm or established a new cipher's security. [Primary verification statement](https://leanprover-community.github.io/blog/posts/riemann-hypothesis/), [community source](https://github.com/leanprover-community/riemann-hypothesis).

A proof can help by validating an existing algorithm previously conditional on the exact hypothesis, or by contributing a new effective construction. Neither route automatically improves practical speed. The plan therefore separates six questions: what was proved, what we checked, what finite algorithm follows, whether it is correct, whether it helps on the target data, and whether it is eligible for product use. [The mathematical foundation](riemann/00-mathematical-foundation.md) defines those records.

The earlier conversational 2x speed and 10–30% size ideas are **not requirements, forecasts or measurements**. The current acceptance thresholds are deliberately labeled proposed engineering selection policies, and every advertised gain must come from the frozen measurement protocol.

## 3. Product outcomes

| Outcome | Concrete capability | Completion evidence |
| --- | --- | --- |
| Reproducible research | Pinned sources, exact theorem scope, algorithm cards and finite experiments | Source records, actual check scope and recorded candidate decisions |
| Reliable compression | Raw/Zstd payloads, exact bytes, bounded streaming, raw fallback | Golden vectors, hostile-input checks and restored source hashes |
| Encrypted export | Official age envelope around the exact payload, explicit recipients and recovery | Upstream interoperability, full-stream completion and protected key handling |
| Honest comparison | Matched baselines, real corpora, full costs, paired trials and held-out results | Recomputable raw measurements and per-domain decisions |
| Studio integration | Explicit artifact archives and optional qualified cache profiles | Immutable source identity and full export/restore or load-path evidence |
| Forensics integration | Wrap an existing sealed export without changing it | Original bundle hash plus the existing offline verifier's result |
| Usable R&D workspace | Source, data, configuration, running, compare, export and evidence views | Actual UI -> API -> ledger -> worker -> artifact journeys |
| Maintainable delivery | Stable decoders, dependency pins, recovery, status and agent handoff | Exact-tree validation, compatibility fixtures and a reproducible task ledger |

Disk size, compressed size, resident model memory, GPU throughput, film generation time, cryptographic strength and forensic validity are separate measurements. No badge or aggregate score may conflate them.

## 4. Fixed implementation decisions

These decisions remove routine ambiguity; an implementation agent may refine details only by recording the cause and preserving the contracts.

| Decision | Initial implementation |
| --- | --- |
| Product placement | `/rnd/riemann`, a sibling of Generation Lab and Forensics Lab; existing top-level R&D navigation |
| Application stack | Current repository's Next/React/TypeScript/npm stack; pin actual versions from the implementation checkout |
| Planning runtime baseline | Node 22.22.2, npm 10.9.7, Next 16.4.3, React 19.2.4; Python 3.12.3 is the native script runtime identified by repository docs |
| Processing | Python reference providers behind fixed, owned subprocess calls; optimize measured bottlenecks later |
| Ownership | Existing `cockpit_jobs` worker, strict generation/lease fences, shared memory reservation and queue controls |
| Queue compatibility | `jobClass: gpu` selects the existing shared reservation lane; a separate `executionClass: cpu|cuda` truthfully describes computation |
| Runtime writes | Studio HTTP owners; a worker child writes only to its attempt-owned staging descriptors/directories |
| v1 payload | `.zre`: one opaque original byte stream, raw/Zstd chunks, strict terminal integrity; existing multi-file archives are opaque payloads |
| v1 encryption | `.zre.age`: official pinned age implementation, initially native X25519 recipients; no custom AEAD framing |
| Default codec | Deterministic explicit raw or Zstd profile; any adaptive/research selection is recorded and separately qualified |
| Lossless boundary | Whole-file byte identity; numeric/audio/tensor equivalence is a different labeled experiment |
| Research isolation | Versioned candidate registry, synthetic/public data and explicit experiment spec; no research cipher on a real-data export route |
| Hardware | Native DGX execution and validation; preserve the protected RTX 5090 lane and current guardian policy |
| Proof toolchain | Optional isolated research profile; no proof download/build on app startup, regular install or ordinary tests |
| Delivery | Documentation and task ledger now; implementation, measured qualification and authorized rollout are later observable states |

Do not create a separate web app, cloud service, database stack, account system or LLM dependency for this feature. Do not revive the retired `/api/experiments`, `/one-shot` or unattended artist-approval routes. `AGENTS.md`, `SECURITY.md` and current owner instructions continue to govern implementation.

## 5. Architecture

```mermaid
flowchart TD
  UI["Riemann Lab and Studio actions"] --> API["Scoped Riemann HTTP API"]
  CLI["Managed CLI"] --> API
  API --> SPEC["Frozen spec and durable ledger"]
  SPEC --> OWNER["Existing worker and resource owners"]
  OWNER --> BASE["Reference codecs and age provider"]
  OWNER --> RND["Bounded research providers"]
  BASE --> OUT["Private staging and verified artifacts"]
  RND --> OUT
  OUT --> REC["Receipts and comparison reports"]
  REC --> UI
  OUT --> VERIFY["Standalone offline verification"]
```

The worker is the only execution owner. Mathematical sources, benchmark inputs, codec artifacts, encrypted artifacts and evidence records have different identities and separate retention policies. A source SHA-256 identifies bytes; an envelope integrity result does not authenticate the sender or the historical acquisition. The source integration audit and data contracts below define those distinctions.

## 6. The complete phase sequence

Every phase has eight detailed work packages: **18 phases, 144 primary tasks**. The authoritative machine ledger starts with all tasks `planned` and an empty evidence list. [Full work packages](riemann/08-phase-work-packages.md), [task ledger](riemann/implementation-plan.json).

| Phase | Deliverable | Dependencies | Exit condition |
| --- | --- | --- | --- |
| P00 | Repo baseline, source/proof register, theorem and algorithm cards | None | Provenance/scope recorded; missing local replay explicit |
| P01 | Types, formats, limits, provider pins and design decisions | P00 baseline tasks/disposition | Contracts and v1 boundaries fixed |
| P02 | Jobs, ownership, staging, immutable inputs and recovery | P01 | Governed synthetic job survives cancel/restart/failure |
| P03 | Corpora, strong baselines, timing and evidence instruments | P02 | Metrics are reproducible and falsifiable |
| P04 | Exact raw/Zstd container and offline decoder | P03 | Bit-exact golden vectors and hostile parsing pass |
| P05 | Standard encrypted export and recovery | P04 | age interoperability and safe finalization demonstrated |
| P06 | First usable Riemann Lab/UI/API journey | P05 | End-to-end baseline is demonstrated on isolated data |
| P07 | Delta/XOR/shuffle/lifting/modular codec experiments | P06 | Every candidate has an evidence-backed disposition |
| P08 | Exact prime/arithmetic computation research | P03 and exact source scope; P07 optional | Finite scoped experiment or precise unmet prerequisite |
| P09 | Finite zeta-informed predictor experiments | P00, P07 | Matched controls, total costs and honest outcome |
| P10 | New cryptographic-object research | P05; P08 optional | Specification/attack assessment or no construction; research only |
| P11 | Studio artifacts and disposable model-cache experiments | P06; P07 optional | Exact restoration and actual application-path measurements |
| P12 | Forensic sealed-bundle wrapping | P05, P06 | Exact original bundle and original verifier preserved |
| P13 | Optional audio/tensor/point-record adapters | P06; P07/P11 optional | Each supported domain meets its explicit lossless boundary |
| P14 | Profile-driven CPU/native/GPU optimization | P07; P09/P13 optional | Keep only bit-exact, measured, host-qualified accelerators |
| P15 | Complete UI, history, selection policy and help | P06; available integration outcomes | Reachable, truthful, accessible workflows |
| P16 | Adversarial/operational/held-out qualification | P15; scope advanced checks to available capabilities | Separate evidence-backed verdict per capability |
| P17 | Packaging, source integration, rollout preparation and handoff | BASELINE_ENGINEERING + PROGRAM_DISPOSITION | Exact deliverable and recovery record; activation only as authorized |

Dependencies in this summary are expanded into hard phase/task prerequisites, optional inputs and release gates in the JSON ledger. A disposition records a missing result without turning it into a pass. The execution playbook defines a baseline milestone at P06 and an independent baseline release path if later research is blocked. An optional missing proof replay cannot hold ordinary compression hostage. A research-dependent claim, however, remains blocked until its actual evidence exists.

## 7. Features by user journey

**Inspect the mathematics.** Open source status, distinguish external checks from local replay, read exact hypothesis scope, inspect a paged dependency slice and follow a candidate's algorithm card. A status of `not_run` is visible and is not converted into a pass by a cached build.

**Measure a file or data family.** Select a synthetic fixture or authorized immutable artifact, choose a frozen baseline/candidate set, preview cost and limits, submit one governed job and watch durable progress. Results show failed and losing configurations alongside wins, with total bytes and the exact timing boundary.

**Create a recoverable export.** Choose raw or an eligible codec, optionally select public recipients, export a `.zre` or `.zre.age`, restore it into a new location and verify original byte identity. No original is overwritten or deleted by compression.

**Use results in Studio.** Offer explicit archive actions and, only after full-path measurements, an opt-in cache profile for a specific artifact family. Restore exact source bytes before handing them to existing model/media owners. Compression must not silently alter model locks, accepted takes or creative intent.

**Share a forensic bundle.** Generate the existing sealed bundle first; wrap those bytes; restore and compare its parent hash before running the existing trusted verifier. The wrapper does not upgrade source authenticity, chain-of-custody, trusted-time or analyzer qualification claims.

**Recover from failure.** Refresh or reconnect to the same run, request cancel, see a specific refusal, retry through a new linked run with a fresh encryption attempt, inspect a retained error record, and clean only owned partial data through an explicit preview.

### Walkthrough of what is live (2026-12-01)

The journeys above were written as plans; this is how the live Lab (`/rnd/riemann`) does them. The route list is
[docs/API.md](API.md) (generated); contracts are [06](riemann/06-api-and-data-contracts.md) §3a.

1. **Data** — upload a file, create a seeded fixture or choose a Studio artifact. Each input is identified by the
   SHA-256 of its exact bytes. The landscape plots every source by size and byte entropy.
2. **Exports** — choose Store, Zstd fast, balanced or high (each option's exact codec is written under it), optionally
   recipients for an `age` envelope, press *Preview request* to see exactly what will be sent, then *Create export*.
   While the run is queued or running, *Request cancellation* stays in the monitor; *Stopping* shows until the worker
   confirms the provider is gone. A finished export downloads, and *Restore to a new file* verifies the whole
   container and the original's digest before anything is published.
3. **Experiments / Compare / Evidence** — run a frozen hypothesis as one governed CPU job, read its report (execution
   and hypothesis are separate verdicts, losing and failed arms stay visible) and trace it to its receipt and lineage.
4. **Old or foreign files** — a container of another ZRE version, a profile file this installation did not make, or a
   report or receipt written by a newer release is refused or labelled with what was found and what this version
   reads (for example "ZRE container version is 2.0; this installation reads 1.0 only"). Nothing is converted or
   guessed, and stored records are shown as recorded.
5. **Storage** — Data → *Storage on this server* → *Measure storage* shows recorded artifacts by kind, objects with
   no record, upload staging, and the partial `output.zre` / `restored.bin` and staging files that a cancelled or
   failed run left in its own attempt folder. Nothing is removed automatically. *Remove N files* lists the exact files
   and asks again; *Confirm removal* removes only those, only for a settled run, and reports each removed file with its
   size and SHA-256. The run's receipt is unchanged; the removal is recorded beside it. Artifacts, inputs and
   originals are never removed this way.

## 8. Acceptance and research decision rules

### Mandatory engineering conditions

- Every supported input restores its claimed bytes exactly, including float special representations, metadata and tails when those are in scope.
- No partial, unauthenticated, truncated or budget-exceeding output becomes an adopted artifact.
- Input identity, source/build identity, provider pins, limits and failure states are traceable.
- Real encrypted exports use the pinned established provider; secrets never enter job payloads, logs, browser state or git.
- The existing worker owns execution and cancellation, with no duplicate external child after a lease loss.
- The current supported-product gates remain intact; new work does not rewrite expected failures to manufacture success.
- Existing originals, approved creative work, forensic evidence, model locks and the protected hardware lane retain their current owners.

### Proposed performance selection policies

These are starting policy choices, not expected gains:

| Profile | Proposed primary gate | Other required evidence |
| --- | --- | --- |
| Size first | At least 5% smaller **complete** artifacts than the strongest eligible frozen baseline on the claimed held-out family | Paired source-level interval excludes no improvement; decode time and peak memory within the declared tradeoff, initially at most 10% worse |
| Latency first | At least 10% faster measured end-to-end operation | Paired interval excludes no improvement; at most 2% artifact-size regression and a declared resource budget |
| GPU provider | Improvement in the actual full operation on the qualified host | All transfers, synchronization, allocation and resource contention included; exact reference parity |
| Arithmetic | Exact scope/assurance and an effective finite algorithm | Same-problem, same-assurance comparison; no automatic cipher-throughput claim |
| New cipher | No product-promotion gate in this initial program | Separate specification, attack analysis, security argument and independent review/adoption task |

Do not apply per-family findings to all media. Existing encoded/encrypted data are required negative controls. Compression often trades encode work for fewer bytes; [the benchmark plan](riemann/03-compression-and-benchmarks.md) includes the actual break-even equation and first-use costs.

## 9. Read order and authoritative contracts

| Read | Document | Purpose |
| --- | --- | --- |
| 1 | This master blueprint | Scope, decisions, phases and outcome |
| 2 | [Repository integration](riemann/01-repository-integration.md) | Exact worker, memory, route and UI seams found in current code |
| 3 | [Architecture and ownership](riemann/02-architecture-and-ownership.md) | Module boundaries, states, storage, budgets and compatibility |
| 4 | [API and data contracts](riemann/06-api-and-data-contracts.md) | Requests, responses, idempotency, error contracts and schema ownership |
| 5 | [Container v1](riemann/05-container-format-v1.md) | Normative payload bytes, parse rules and decoder limits |
| 6 | [Security and encrypted export](riemann/04-security-and-encryption.md) | Envelope, identities, finalization and threat model |
| 7 | [Compression and benchmarks](riemann/03-compression-and-benchmarks.md) | Candidates, corpora, measurements and selection policy |
| 8 | [Mathematical foundation](riemann/00-mathematical-foundation.md) | Sources, theorem extraction, exactness and research gates |
| 9 | [UI and acceptance journeys](riemann/07-ui-and-acceptance.md) | Screens, interactions, observable evidence and failure handling |
| 10 | [Phase work packages](riemann/08-phase-work-packages.md) | Every implementation unit and acceptance criterion |
| 11 | [Agent execution playbook](riemann/09-agent-execution-playbook.md) | Single kickoff, work allocation, gates, continuation and handoff |
| 12 | [Qualification and decisions](riemann/10-qualification-and-decisions.md) | Release matrix, fault cases, blockers and evidence scope |
| 13 | [Start prompt](riemann/START_HERE.md) | Copy-ready implementation instruction |

Within this planning package, the exact v1 container document owns wire semantics; API contracts own transport/schema semantics; architecture owns job/resource decisions; security owns envelope and key handling. The phase/task ledger references those contracts. Supporting MATH/CMP/SEC work-package IDs are detail cross-references, not a second task status source. If a detail conflicts with a governing contract, record and reconcile it before implementation; do not silently select the more convenient behavior.

Current repository instructions and the owner's continuing authorization take precedence over this blueprint. Re-check the actual tree at implementation time. The baseline recorded above is not a claim about the currently served DGX build.

## 10. What finishing means

The final engineering report must state which code exists, what was exercised, on which exact source/build and hardware, what improved or lost, what remains research-only, and what requires an external decision. It must include the filled task ledger and a one-page next-agent handoff. A finished research platform with no useful new mathematical candidate is a valid outcome. A supposedly revolutionary cipher with no security argument is not.

The present deliverable is this blueprint. All runtime features remain **Not built** until implementation evidence changes their state.
