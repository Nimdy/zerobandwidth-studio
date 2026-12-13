# Mathematical foundation and evidence plan for the ZeroBandwidth Riemann Engine

Status: implementation blueprint; no local proof build, mathematical extraction, codec speedup, or cryptographic security result has been performed in preparing this section. Source review date: 2026-11-24, America/New_York. Supporting MATH work-item IDs map to P00, P08 and P09 in the primary implementation ledger; they do not create a separate completion board.

## 1. What the available sources establish

The Lean FRO and Mathlib Initiative published a joint statement on 2026-11-21 endorsing the correctness of the released RH statement and formal proof. They report statement comparison and independent kernel checking. This supports recording an externally verified mathematical development; it does not establish a useful compression or encryption algorithm. [M1]

The community repository names RH and GRH for **Dirichlet L-functions**, maintains an original release branch, and describes a comparator checking the intended statements and allowed axioms. It distinguishes cached compiled files from rebuilding and checking proofs locally. Its README says the original submission was published without a license. [M2]

Andrew Sutherland's MIT verification record, updated 2026-11-24 05:25 UTC, documents independent rebuild/export checks, axiom inspection, and multiple kernel results. It also distinguishes completed checks from an unfinished end-to-end comparator invocation. The original full export is about 61.6 billion bytes; some reported checking runs used more than 80 GiB of memory. These are reported external measurements, not forecasts for our hardware. [M3]

Alpöge's announcement attributes the work to collaboration with Claude and sketches a method involving theta lifts. It presents the full proof as a linked Lean archive and says a clearer mathematical explanation remains to be developed. [M4]

The nasqret atlas describes itself as an unofficial map and record, not a proof or referee report. The tamnd reconstruction site reports several of its own verification steps as not run and its written steps as not human checked. Use those sites to navigate; use pinned formal declarations and primary verification logs for evidentiary claims. [M5, M6]

### Provenance levels

These are independent fields, not one ambiguous badge:

| Field | Allowed values | Meaning |
| --- | --- | --- |
| `source_status` | `unresolved`, `located`, `pinned`, `withdrawn` | Whether the precise artifact and immutable identity are known |
| `statement_status` | `unreviewed`, `matched`, `mismatch` | Whether the formal statement equals the intended mathematics |
| `external_verification` | `none`, `reported`, `logs_archived` | Third-party checks, with their exact scopes |
| `local_verification` | `not_run`, `partial`, `passed`, `failed`, `resource_blocked` | What this project itself executed |
| `algorithm_status` | `none`, `specified`, `reference_checked`, `measured`, `rejected` | Whether a computational consequence has been implemented |
| `adoption_status` | `research_only`, `eligible`, `adopted`, `retired` | Whether an implementation is eligible for a production path |

No field automatically upgrades another. A passed proof check cannot upgrade `algorithm_status` from `none`. A codec round trip cannot establish a theorem about all inputs or a cryptographic security claim.

## 2. Computational boundaries

RH concerns the location of the nontrivial zeros of the Riemann zeta function. A claim about arbitrary L-functions is broader than the Dirichlet family in the named release and must not be silently substituted. The source statement's handling of poles, principal characters, primitive characters, domains, and analytic continuation must survive translation into prose and code. [M2, M7]

Two routes can lead from a theorem to usable software:

1. **Validate an existing conditional algorithm.** A proof need not itself be constructive to remove a previously assumed hypothesis from an already explicit algorithm. The task is to establish that the theorem proves the exact hypothesis required by that algorithm, then benchmark the implementation.
2. **Extract a new computational procedure.** A new lemma may provide a witness, bound, recurrence, finite transform, or search strategy. The task is to obtain effective constants, implementable precision requirements, and a cost model before claiming practical value.

Miller's original paper gives a primality-testing algorithm conditional on the hypothesis used there. Unconditional deterministic polynomial-time primality testing also predates this project, through AKS. Consequently, a plan must not describe the proof as the first way to decide primality efficiently. Practical speed remains an empirical question. [M8, M9]

The plan must separately record **mathematical validity**, **asymptotic complexity**, **constant factors**, **memory**, and **measured application benefit**. None is a substitute for another. A tighter bound can reduce a worst-case guarantee without improving observed throughput. Finding primes, testing primality, counting primes, and factoring composites are distinct computational tasks.

There is no established implication in the reviewed sources from this proof to efficient general integer factoring, a stronger block cipher, faster AES, or universal compression. A proposed construction needs its own argument and measurements. This is a scope statement about the evidence reviewed, not a proof that no future application exists.

For fixed-length binary inputs, an injective lossless encoder cannot map every n-bit string to a shorter bitstring: there are 2^n inputs and only 2^n-1 bitstrings of length below n. A practical codec therefore needs a raw fallback, handles incompressible data, and includes framing and model bytes in its size account. A bijective transform rearranges information; it can make a particular coder's modeling easier, but is not by itself a reduction in information.

## 3. Phase M0 — provenance and reproducibility

Objective: build a small, reproducible mathematical evidence package that permits useful engineering to continue even when full proof replay is expensive or no computational consequence is found.

### MATH-001 — source registry

Implement a versioned registry with one record per source. Required fields:

```json
{
  "schema_version": 1,
  "source_id": "rh-community-original",
  "kind": "formal_source",
  "url": "https://github.com/leanprover-community/riemann-hypothesis",
  "observed_at": null,
  "observed_at_note": "Populate with the actual retrieval time before sealing the source record",
  "revision": null,
  "sha256": null,
  "license_expression": null,
  "license_status": "unresolved",
  "verification_scope": "external_report_only",
  "local_verification": "not_run",
  "artifact_uri": null,
  "notes": "Do not infer a local replay or permission to redistribute from this entry."
}
```

The example is documentation, not a completed registry entry. `revision` must become a full immutable commit SHA before any dependent result is marked reproducible. Hashes must be computed from acquired bytes; never copy a displayed hash into a field named `locally_computed_sha256`. Preserve separately `publisher_claimed_hash` and `locally_computed_hash`.

Acceptance: missing immutable IDs are visible and fail only tasks requiring them; source refreshes create a new record instead of overwriting evidence; repository status never displays `verified` solely because a URL exists. No private Studio assets or secrets are included in source lookup requests.

### MATH-002 — exact theorem catalog

Catalog these published entry points using the source at the pinned revision:

| Declaration | Intended scope to verify |
| --- | --- |
| `riemannHypothesis` | Mathlib's RH statement |
| `riemannZeta_eq_zero_re` | Explicit zeta zero-location statement |
| `LFunction_ne_zero_of_half_lt_re` | Dirichlet L-function nonvanishing in the named right half-plane, with the statement's exception |
| `LFunction_eq_zero_re` | Dirichlet zeros within the critical strip |
| `LFunction_eq_zero_re_of_isPrimitive` | Primitive-character specialization |

For each declaration preserve the fully elaborated type, source permalink, namespace resolution, source hash, direct imports, transitive axiom set, target statement fingerprint, and a short human explanation. Follow aliases into their definitions. Do not equate an abbreviated alias with a mathematically reviewed statement.

Acceptance: an isolated challenge imports the intended foundation without importing the submission; comparison checks types and definition references, not names alone; any narrowed domain or extra hypothesis produces a mismatch. A source-text grep for `sorry` is a diagnostic only. Check the axioms of the actual target theorem and its dependency closure; deliberate placeholders in an isolated challenge must not be misreported as missing submission proofs.

### MATH-003 — acquisition and execution boundary

Keep large proof archives and compiled caches outside the Studio repository and outside the ordinary app installer. Store retrieval recipes, digests, manifests, and compact reports in git. Follow the repository's existing native DGX validation policy for actual runs.

Use a disposable build environment with pinned compilers and dependencies, no application secrets, no write access to the Studio checkout, and network disabled after dependency acquisition. Source compilation can execute metaprograms. The runner must impose explicit wall-time, memory, process, and disk budgets and preserve logs on cancellation or quota exhaustion. Exceeding a budget means `resource_blocked`, not `failed` and not `passed`.

Read and reconcile the pinned upstream instructions rather than hardcoding a compiler combination from an older blog post. The pinned manifest, toolchain file, checker revisions, command vector, container/environment identity, CPU model, RAM, free disk, and timestamp are part of every receipt. Check artifact authenticity before execution. A prebuilt-cache read is an inspection shortcut and must remain distinguishable from a clean local rebuild.

Acceptance: a tiny harmless fixture proves network/write isolation and resource accounting before a full job is enabled; interrupted runs are safely resumable from content-addressed completed steps; stale cached results cannot satisfy a changed proof digest; ordinary Studio startup, installation, and test suites do not trigger a proof download or build.

### MATH-004 — verification ladder

Implement separately invocable stages:

| Stage | Work | Success evidence |
| --- | --- | --- |
| A | Locate/pin archive and dependencies | Identity manifest, sizes, hashes, provenance |
| B | Inspect externally published checks | Source-linked external status record |
| C | Export an isolated intended statement | Challenge export digest and isolated import manifest |
| D | Build submission from pinned source | Full command receipt and clean build log |
| E | Inspect target axioms and statement fidelity | Per-theorem axiom list and comparator output |
| F | Export and replay proof | Export digest, independent checker identity, exit status |
| G | Reproduce on an independent environment when justified | Comparison report explaining all differences |

Do not report Stage D from a prebuilt cache. Do not require bit-identical intermediate compiled files if a documented compiler nondeterminism exists; compare the semantically relevant exported proof and record the exception. Do not turn an external check into a local check. Do not use a wrapper that returns success without running the claimed build step. A staged verification may finish with a truthful partial report; the engineering track can continue using implementations that do not rely on the uncompleted stage.

The initial allowed axiom set for a theorem mirroring the published checking policy is `propext`, `Quot.sound`, and `Classical.choice`. The source's exact policy must be pinned and reviewed. Unexpected axioms, a target mismatch, unaccounted checker changes, or parser rejection fail the relevant proof-adoption gate.

### MATH-005 — resource preflight

Before full replay, measure available disk/RAM and benchmark a representative **declared subset**, with no extrapolation presented as a completed full check. Reserve enough resources for the application workload and record the reservation. If the Spark is occupied with a film/render job, enqueue or defer the proof task according to existing scheduling rather than compete silently.

The full proof is a background research task, not a dependency of the interactive UI. Memory requirements for a CPU proof checker are distinct from GPU VRAM, and additional CUDA cores do not imply a faster Lean kernel. The project's proof runner must support CPU-only execution, checkpoints, artifact retention limits, and cancellation.

Acceptance: a preflight refusal reports the precise resource deficit and preserves the remainder of the plan as runnable; no attempt is made to allocate an unbounded proof graph into the web process; proof build dependencies do not become transitive production application dependencies.

## 4. Phase M1 — theorem-to-algorithm extraction

### MATH-006 — dependency explorer

Build a declaration-level index from formal metadata when available. Text search is an entry aid, not the authoritative dependency graph. Store nodes keyed by revision plus fully qualified declaration name; edges distinguish proof dependencies, type dependencies, imports, and source references. A graph display should page/filter on the server instead of loading a million declarations into the browser.

Start from the five top-level theorems, trace only reachable declarations, and rank candidate lemmas by type: explicit finite bound, constructive witness, recurrence, finite algebraic identity, positivity estimate, or nonconstructive existence. Record the ranking heuristic and its limitations. Repeated generated wrapper lemmas may be collapsed for navigation while preserving their complete paths for audit.

Acceptance: sampled edges are checked against the pinned elaborated environment; changing source revision creates a new index; every explanatory sentence generated by an LLM links back to a declaration or is labeled an interpretation. Navigation and retrieval do not imply a complete mathematical understanding of the proof.

### MATH-007 — lemma cards

Every proposed computational contribution gets a card with:

- Stable ID and full source permalink/hash.
- Exact theorem statement, domains, exceptions, and dependencies.
- RH/Dirichlet-GRH/other hypothesis scope; never use a bare `GRH` Boolean.
- Prior conditional result if applicable, and a statement-by-statement match.
- Explicit witness or construction, effective constants, finite cutoffs, and rounding rules.
- Input/output types; bit lengths; expected and worst-case operation and storage counts.
- Reference pseudocode; correctness proof obligation; numeric conditioning or interval enclosure strategy.
- Baseline algorithm and parameter matching.
- Estimated implementation effort and a predeclared experiment budget.
- Outcome: `no_algorithm`, `constant_unknown`, `specified`, `reference_pass`, `benchmark_fail`, or `candidate`.

No card is eligible for implementation merely because its vocabulary includes primes, Fourier analysis, spectral structure, or theta lifts. A construct must connect an actual workload input to an output with finite computation and a measurable reason it could help.

### MATH-008 — effective complexity audit

Convert every analytic bound into a bit-cost model. Record the magnitude of integers, accuracy of real/complex evaluations, number of zero terms, cost of acquiring those zeros, storage of tables, precision escalation, and memory movement. An oracle for an exact real number is not an implementation. A proof of existence without an effective cutoff is not a bounded search recipe.

For any use of an explicit prime-counting formula, define endpoint conventions, treatment of prime powers, truncation, and a rigorously justified remainder before making an exact integer claim. A truncated numerical plot is not a primality oracle. Never bypass an independent exact check solely because a floating-point approximation appears close to an integer.

Acceptance: complexity includes preprocessing and reusable-table amortization with the declared reuse count; all constants are either supplied or explicitly marked unknown; costs measured in bit operations are not compared directly with arithmetic-operation counts; the reference returns a certified answer or an explicit unknown/error state.

### MATH-009 — existing conditional algorithms lane

Select a small set of pre-existing algorithms whose required hypotheses can be mapped exactly to the pinned theorem. Potential first targets are bounded compositeness-witness searches and selected group-generation or residue problems. Selection is provisional until the cited algorithm's actual theorem has been read.

Maintain two separate claims: (a) `hypothesis_discharged`, which needs a valid logical mapping, and (b) `faster_on_workload`, which needs a benchmark. A formerly conditional algorithm may become a cleaner guarantee while remaining slower in practice. Preserve both facts. Never advertise primality testing as factorization, or a primality improvement as an encryption-throughput improvement.

Acceptance: at least one candidate is fully assessed even if rejected; a negative result contains the exact unmet scope, missing constant, or measured overhead. There is no minimum number of novel discoveries required for phase completion.

## 5. Phase M2 — bounded experimental candidates

These are **research hypotheses**. None is claimed to follow from the released proof unless its lemma card establishes that relationship. Their candidate streams remain research artifacts: the production [v1 container](05-container-format-v1.md) accepts only its specified raw/Zstd profiles, with no predictor, dictionary or transform extension. A useful research result does not change that wire contract.

| Candidate | Hypothesis | Reference experiment | Required controls | Stop/adopt rule |
| --- | --- | --- | --- | --- |
| Zeta-informed finite predictor | A finite, quantized basis inspired by zeros may predict a specific structured sequence | Store quantized coefficients/basis ID; encode exact integer residuals | Same-size ordinary spectral basis; random-frequency basis; delta/linear predictor; same entropy coder | Reject if total bytes including model and transform selection do not improve on held-out data at matched compute |
| Certified prime-search bound | A proved effective bound may reduce a task's certified search envelope | Generate candidates inside precisely specified interval; verify independently | Existing sieve/search and certification at same assurance level | Separate improved certificate from speed; reject unsupported interval assumptions |
| Modular reversible transform | An integer transform may expose coder-friendly correlations | Specify modulus, matrix or lifting steps, and exact inverse | Established reversible lifting/delta/byte-shuffle and NTT-like transforms | Require exact inverse proof and round-trip corpus; no benefit claim from transform name alone |
| Proof-derived finite inequality | A newly identified explicit bound may improve a pruning or parameter choice | Reference procedure with certificate for every pruned region | Existing bound at same correctness guarantee | Reject a bound whose constant/precision cost dominates the saved work |

### Exactness requirements for the predictor experiment

For integer samples define a predictor p_theta(i) whose evaluation is specified entirely in finite integer arithmetic. The serialized stream stores all data needed to reproduce p_theta and residuals r_i = x_i - p_theta(i), with overflow behavior explicitly excluded or defined. The inverse is x_i = p_theta(i) + r_i. If trigonometric or zero-derived values are used during fitting, quantize and serialize the decoder's actual finite representation. Do not recompute irrational constants independently on different machines and assume bit identity.

The compressed size is:

`container + model/basis + residual stream + optional dictionary + integrity/authentication overhead`.

A shared model may be excluded from a per-file measurement only when deployment truly already provides it; the report must also include first-use and amortized cost. Any float data experiment must state whether it preserves the original IEEE bit patterns, numeric values, or an error tolerance. Lossless and bounded-lossy results belong in different experiment families.

### Exactness requirements for modular transforms

For a linear transform modulo a prime q, require invertibility over the specified field. For composite moduli, require the appropriate unit/invertibility condition; a nonzero determinant alone is insufficient. State word width, carry handling, modular reduction, padding, signed interpretation, and the exact inverse. If multiple primes or CRT reconstruction are used, specify the dynamic range and ambiguity bound. A reversible transform does not itself supply confidentiality or authentication.

Acceptance of any candidate requires reference correctness, cross-platform deterministic decoding, held-out workload evaluation, ablation against simpler controls, and an application-relevant gain. A result on prime-number sequences alone cannot support a claim about arbitrary media, model weights, or Studio projects.

## 6. Gate definitions and completion states

| Gate | Conditions | Consequence |
| --- | --- | --- |
| M-G0: source readiness | Pinned artifact, source scope and provenance recorded | Evidence browser and source indexing allowed |
| M-G1: proof dependency readiness | Intended statement matched; axiom policy satisfied; required verification scope explicit | A theorem may be used within the declared confidence/scope |
| M-G2: algorithm readiness | Finite procedure, effective bounds, complexity and correctness obligations recorded | Reference implementation may enter experimental runner |
| M-G3: computational correctness | Independent checks and specified numeric behavior pass | Performance experiments allowed |
| M-G4: measured relevance | Held-out workload and matched baseline meet predeclared metric | Candidate may be proposed for engineering integration |
| M-G5: production admission | Repository's correctness/security/operational gates pass for exact implementation | Only the admitted version/configuration may be selected by production policy |

M-G1 is not required for baseline codecs or an openly heuristic predictor that does not depend on the proof. That path must be labeled `rh_inspired_heuristic`. `rh_derived_algorithm` requires a fully linked derivation. `existing_algorithm_newly_unconditional` requires the exact conditional-theorem mapping. These labels prevent an existing transform from being rebranded as a mathematical breakthrough.

M-G5 applies only within the reviewed format/provider allowlist and the separate qualification decisions. It cannot register a new executable, extend v1 framing or admit an experimental cipher. Cryptographic primitive research retains the isolation and independent-review requirements in [Security and encryption](04-security-and-encryption.md).

Allowed phase results include `complete_with_candidates`, `complete_no_useful_candidate`, `resource_blocked`, and `source_scope_unresolved`. The project can deliver a valuable evidence platform and benchmarked compressor even if it discovers no RH-specific acceleration. The execution agent must never fill an unknown theorem, security result, or benchmark with an invented success in order to complete a phase.

## 7. Deliverables and work-item completion contract

Minimum artifacts to map into the repo's chosen structure:

- Source registry and schema, with actual retrieval timestamps and immutable identities.
- Five-entry target theorem catalog plus any candidate lemma cards.
- Reproducible proof-run configuration and isolated challenge recipe.
- Verification report that distinguishes external evidence, local execution, and unfinished steps.
- Dependency-index format and a small deterministic fixture.
- Algorithm-card template and at least one fully assessed candidate.
- Experiment configurations for candidate, matched baseline, and ablation controls.
- A concise decision log with negative results and their evidence.

The planning deliverable may define all of these without executing a multi-day proof check. The implementation handoff should say exactly which artifacts are specifications and which have actually been produced. Code generation can complete infrastructure; mathematical discovery is an open-ended research outcome.

## 8. Primary sources and navigation aids

The sources below were opened or retrieved during this review; they are not assertions that local verification was performed.

- **M1 — Lean FRO/Mathlib joint verification statement (2026-11-21):** https://leanprover-community.github.io/blog/posts/riemann-hypothesis/
- **M2 — Community formal source and README:** https://github.com/leanprover-community/riemann-hypothesis and https://github.com/leanprover-community/riemann-hypothesis/blob/main/README.md
- **M3 — Andrew Sutherland's MIT verification record (updated 2026-11-24):** https://math.mit.edu/~drew/grh/
- **M4 — Levent Alpöge's release announcement:** https://alpo.ge/remark.pdf
- **M5 — Unofficial map and check record:** https://nasqret.github.io/riemann-rev/
- **M6 — Reconstruction project's own verification status:** https://riemann.tamnd.com/
- **M7 — NIST DLMF, zeta-zero definitions:** https://dlmf.nist.gov/25.10 (definition reference; this older exposition is not used to contradict a later proof announcement).
- **M8 — Gary L. Miller, Riemann's Hypothesis and Tests for Primality, 1976:** https://www.cs.cmu.edu/~glmiller/Publications/Papers/Mi76.pdf
- **M9 — Agrawal, Kayal, Saxena, PRIMES is in P, 2004 journal record:** https://annals.math.princeton.edu/2004/160-2/p12

The primary paper by Eric Bach, *Explicit bounds for primality testing and related problems*, DOI 10.1090/S0025-5718-1990-1023756-8, is a potential conditional-algorithm source. The publisher fetch returned HTTP 403 during this review, so its exact bound and hypotheses are not adopted here from secondary snippets. Retrieve and read the original before adding that specific algorithm to the executable plan.

## 9. Foundation disposition (P00-T08, 2026-12-01)

Records: `lib/riemann/sources/registry.ts` (sources, MATH-001), `lib/riemann/sources/theorems.ts` (catalog, MATH-002),
`lib/riemann/research/hypotheses.ts` (frozen hypotheses, P00-T07), `lib/riemann/sources/reference-data.ts` (atlas
tables). `tests/riemann-provenance.test.mjs` holds their invariants (no local pass without acquired bytes, no widened
scope, no proof-derived hypothesis without a card, and an exact sieve re-derivation of every prime count marked checked).

| Question | State on 2026-12-01 |
| --- | --- |
| Sources pinned | Five revisions pinned by full SHA and tree object from GitHub metadata; no bytes acquired, `locallyComputedSha256` null |
| Statement fidelity | `unreviewed`. Statement source text recorded verbatim; original and condensed `Statements.lean` are textually identical; elaborated types not exported |
| External verification | `reported` (publisher Comparator runs, MIT reports, Lean FRO/Mathlib statement) |
| Local verification | `resource_blocked` for the source-rebuild route (bubblewrap user namespaces are restricted by AppArmor and stay restricted). The export route in §10 was authorized, installed and run on 2026-12-01 (P00-T04); see §10 for its scope. *Corrected 2026-12-01: an earlier line said the recipe was x86_64-only; Lean v4.35.0 publishes a native aarch64 toolchain.* |
| Algorithms | None specified. H-ARITH-1 and H-PRIM-1 are conditional-algorithm validations awaiting cards; H-CMP-1 is an existing-methods lane; H-SPEC-1 and H-CRYPTO-1 are RH-inspired, research-only |
| Effect on engineering | None. The baseline (P01–P06) depends on no proof result. P00-T04 to T06 continue as research tasks; their blockers block only the local-verification and proof-derivation claims |

## 10. Native ARM64 export-check route (P00-T04, installed and run 2026-12-01)

The owner directed (2026-12-01) that full local replay must not block the baseline and that host security controls
stay as they are, then authorized this route ("Proceed with the proposed ARM64 Lean toolchain and bounded
export-verification route. Pin and verify all acquired artifacts."). The source-rebuild route needs bubblewrap with
user namespaces, so it stays blocked on the Spark. The MIT condensed page publishes the **exported proof objects** of
the compact edition; a kernel can check those without building the source or running any metaprogram.

| Item | Identity, verified on the acquired bytes (2026-12-01) |
| --- | --- |
| Toolchain | `lean-4.35.0-linux_aarch64.tar.zst`, 594,868,592 bytes, sha256 `c8f0f8a3920e839718b1343e6781fd80a3e9b1024fbcd7078eb30f54e806b028` = the GitHub release asset digest (leanprover publishes no signature); release commit `eb6cafb7`; 17,925 installed files pinned by one manifest hash `58030a94…` |
| Compact solution export | `compact-solution.ndjson.zst`, 664,051,500 bytes, sha256 `d558294b0c2c659b76118cc8af8aa24c42464a22e1c0180440fa46997a4518c3` (the page's SHA256SUMS); decompressed 5,172,274,528 bytes, sha256 `ab7b4223b9bd748a1aa68bdb63afb6d6264121fc834aadba7ba3d3796c32115b` (the page's exports.sha256) |
| Challenge export | `challenge.ndjson.zst`, 46,679,352 bytes, sha256 `ddc9f046c1f4f60954fad7e903075016488385fdccd3f571495a6250b7a15a05`; decompressed 354,827,875 bytes, sha256 `20eb99a04b40f6afe1b44931e7ee82b15208542517dc588ace9634acffc41694` (same for both editions) |
| Checkers | All five ship prebuilt in the release's `bin/`: `leanchecker` (Lean's kernel, `--from-export`), `lean4lean` (`--import`), `con-leche` and `con-ron` (`--verified`), and `nanoda_bin` 0.4.19 (config file; permitted axioms enforced). None was built here. |
| Reported scale | Lean's kernel on the readable export in about 30 min under 8 GB; compact lean4lean about 7 GB. Not Spark forecasts. |

*Corrected 2026-12-01: the earlier table gave `ab7b4223…` and `20eb99a0…` as the hashes of the `.zst` files; they are
the hashes of the decompressed exports. It also said nanoda had no build path on the Spark; the release ships it.*

Implementation: `scripts/riemann/providers/acquire-lean.sh` (acquisition and re-verification),
`lib/riemann/research/proof/lean-route.ts` (pins, closed checker and target sets, fixture),
`scripts/riemann/providers/lean-provider.mjs` (the child), computation kind `lean-export-check` on
`POST /api/riemann/computations` (one governed `riemann-task` per target and checker), budget profiles
`proof-fixture-cpu/v1` (2 GiB, 600 s) and `proof-export-cpu/v1` (20 GiB, 14,400 s, 8 GiB scratch) in the residency
preflight's closed table, which refuses unless available host memory covers the profile plus its 8 GiB reserve.
Recorded results: `lib/riemann/research/proof/lean-results.ts`; the run record:
P00 Lean export checks (`research/P00-lean-export-checks-2026-12-01.md`, a private research record).

Every check runs inside the Riemann owned-process scope (`systemd-run --user`, with memory, task and time limits).
That is the existing approved mechanism; no new sandbox is introduced. The result's name is **locally checked
published export**. It is distinct from "source inspected", "externally verified" and "full local replay", and it
does not establish that the published export was produced from the pinned source revision, nor that the published
challenge export matches the challenge source; that requires exporting the challenge ourselves against Mathlib.

The end-to-end Schoenfeld project (`schoenfeld-bound.tar.gz`, 2,727 bytes, sha256 `0c1fcdea…`, listed in the page's
SHA256SUMS) and the equivalence repository are separate records. Neither has a published export, so neither can be
checked by this route; both stay `resource_blocked` here (their judge rebuilds the source under bubblewrap).
