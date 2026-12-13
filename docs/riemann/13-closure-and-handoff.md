# 13 — Program closure and handoff (2026-12-01)

The Riemann Engine blueprint (P00–P17) closed under the owner's engineering-closure directive of 2026-12-01. The
directive's terms: finish the current assignments, integrate, deploy, admit adaptive-pcm/v1 within its demonstrated
scope, and let optional research continue through the governed infrastructure without holding the program open.

**Accepted 2026-12-02.** The owner accepted the engineering objectives as complete within the authorized scope, with
Custom Research as the last major product requirement. Riemann Lab is now in maintenance and research use: future work
is individual hypotheses, experiments and extensions justified by a real need, never another engineering cycle,
redesign, feature expansion or qualification campaign. Deploy 255 and its rollback (254) are preserved. Licensing and
public-release preparation stay paused.

**Research programme closed 2026-12-03.** The advanced mathematics and cryptography research that followed the
acceptance (H-CRYPTO-2, the problem-first discovery rounds, A-C2, Theorem L, N1) is closed by the owner. **Riemann Lab
is in maintenance and research use only.** Every hypothesis and candidate, with its status, scope, document, DGX
evidence root and scripts, is indexed in
`research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md` (a private research record) (§10 below).

The ledger ([implementation-plan.json](implementation-plan.json)) owns every task's status and evidence. This page
gives a new operator or agent the state, the decisions and the next eligible work, without relying on chat history.

## 1. What is served (final, 2026-12-02)

| Item | State |
| --- | --- |
| Source | `main` f8d051eb (PR #363; validated tree `9d148945`) |
| Served build | Deploy 255, DGX Spark slot-b, build `f7BCoD9CAfQC2RnVWvOQy`, activated 2026-12-02 03:44:58 UTC |
| Rollback | Deploy 254, slot-a `ctzX5EBOaBDAebKJGnupo` (main ee1e4ed9), the same schema revision. Rolling back to 249 or earlier is covered by `deploy-249-under-2026120106` (rehearsed). |
| Deploy history of this pass | 250 (program closure), 251 (closure records), 252 (custom research mode), 253 (walkthrough fixes), 254 (lineage hit targets), 255 (profile eligibility from server state). 253–255 each fix a defect found by driving the SERVED app. |
| Schema | Revision 2026120106 (additive). Custom research added no table. On `develop` since 2026-12-03 (not yet deployed): revision 2026120201 adds `riemann_pq_recipients` for the `age-mlkem768x25519/v1` profile (additive, owner-approved; rollback record `deploy-b87f04a-under-2026120201`). |
| Defaults | raw/v1 and zstd/v1 (levels 1, 3, 9). The v1 codec allowlist is unchanged. |
| adaptive-pcm/v1 | ADMITTED on live as an explicit opt-in (decision `9a3394a1-…`, PCM WAV ≤ 16,777,216 bytes, citing H-CMP-2 run `5f6b3e56`). Eligibility is read only from the server's profile state. |
| Native sample kernel | ENABLED for adaptive-pcm/v1 encode/decode on linux/arm64 only. It is built into the served tree's ignored `native/riemann/build/` (sha256 `73a3d75f…`) and has survived every activation 250–255. The receipts name `native` (walkthrough pack `48b84faf`, receipts `0fbac52a`, `a49620ce`). The worker still verifies with the TypeScript reference before publishing. |
| Lean route | Lean v4.35.0 and the MIT GRH exports are pinned. The governed `lean-export-check` lane can be started from the Evidence view ("Run a check"). |

Not authorized and not done: public release, licensing, any 5090 change.

## 2. Release disposition (P16-T08)

- **Qualified baseline:** `.zre` v1.0 with raw/zstd, and the age-x25519/v1 envelope. This is what ships by default.
- **Admitted, opt-in, scope-limited:** adaptive-pcm/v1. It was supported twice: H-CMP-2 (9 held-out files, 0.507
  aggregate ratio) and H-CMP-3 (11 fresh held-out files, 0.756 of zstd-3). It is smaller than zstd on real PCM and
  larger than FLAC (1.205× FLAC-5). It is not a general codec.
- **The admission's caveat texts describe the H-CMP-2 qualification and stay as recorded** (a profile's caveats are
  part of its frozen identity). In particular, its "about 12× zstd" encode cost is the TypeScript figure. On the served
  host with the native kernel, the fresh-data figure is 1.8× zstd-3 to encode and 1.5× to decode
  (`research/P16-T05-result-2026-12-01.md`).
- **Research only, off by default:** every other transform and arm, the spectral basis (not supported), the shuffle
  baselines, and the cipher research (no construction). No research result is marked complete-success to finish the
  roadmap.
- **No useful candidate:** a compressed model cache (P11-T06) and the second architecture items marked so.
- Application tradeoffs: `research/P16-T06-application-tradeoffs-2026-12-01.md` (a private research record).

## 3. Mathematical verification results

- **Lean (P00-T04):** the published compact GRH solution export (5,172,274,528 bytes decompressed, sha256 `ab7b4223…`)
  is ACCEPTED by all five bundled checkers:

  | Checker | Run | Time | Where |
  | --- | --- | --- | --- |
  | con-ron `--verified` | `9c7d95d0` | 190 s | private candidate |
  | con-leche `--verified` | `0c2800d1` | 449 s | private candidate |
  | leanchecker | `187fad56` | 1,706 s | live, governed |
  | lean4lean | `eb748f22` | 1,684 s | live, governed |
  | nanoda | `ec11d2cb` | 1,301 s | live, governed; axiom allowlist {propext, Classical.choice, Quot.sound} enforced |

  - On the challenge export, nanoda with every axiom permitted accepted it (`43074a30`, 30 s). Its proofs are `sorry`, so this is well-typedness, not proof.
  - Scope: a locally checked PUBLISHED export, not a source rebuild, and not proof that it came from grh-lean@72fead10.
  - The Evidence view shows this installation's own runs separately from this development record.
- **Declaration dependencies (P00-T05):** extracted from the export's elaborated metadata by
  `scripts/riemann/research/lean-export-deps.mjs`, statement level. 11 declarations are recorded, and all 13
  source-text mentions are confirmed. The 4 Schoenfeld/Mathlib declarations are in no acquired export and stay
  source-text only.
- **RH/GRH consequence lanes (live, governed):** all three hypotheses are **supported** on held-out data, with 0
  violations, 0 disagreements and 0 undecided. Every bound is a certified search stop under the conditional theorem
  as read in its arXiv version. It is not a speedup and not a proof of RH or GRH.

  | Hypothesis | Development instances | Qualification run | Qualification instances |
  | --- | --- | --- | --- |
  | H-NQR-1 | 665,601 | `b4b7a766` | 1,536 |
  | H-GAP-1 | 5,762,751 | `3ae98457` | 3,618,540 |
  | H-APR-1 | 304,188 | `467a63d1` | 118,024 |
- **Earlier program results** (unchanged):
  - The Schoenfeld enclosure holds to 10⁹.
  - Miller–Bach is correct and the slowest method.
  - The zeta spectral basis is not supported.
  - 1,000 zeta zeros were computed locally.
- **Model-sized restore (P11-T04):** the 21.5 GB int8 transformer archive was restored twice under
  `model-cache-cpu/v1`: byte-exact, scope peak at the 512 MiB cap, 0 OOM kills, dirty + writeback ≤ 64.8 MiB (the
  64 MiB `fdatasync` bound). It was OOM-killed before the fix.
- **Blosc comparison (P07-T02):** our byte shuffle + zstd-3 and Blosc's shuffle + zstd at identical 4 MiB boundaries
  are within 0.14 % in totals. Every round trip is byte-exact.

## 4. Rollout and rollback rehearsal (P17-T04)

A private candidate (fresh data directory) at develop `9d706a14`, schema 2026120106, wrote these rows: a zeta
computation, a Lean fixture check, an upload, a pack, a restore and cleanups. Deploy 249's code then served that same
database:
- no response was a server error;
- the schema fingerprint and all 169 Riemann rows were unchanged after idle;
- 249 refuses the Lean report schema with a handled 409.

The result is recorded as `scripts/spark/rollback-compatibility.json` → `deploy-249-under-2026120106`. The evidence is
on the Spark under `<private development evidence>`. The activator's policy keeps
the database on a rollback only with such a record, takes a verified recovery snapshot first, and never restores an
older database automatically.

## 5. Qualification bundle: how to identify and rerun the declared work (P16-T07)

| Declared work | Source revision | Command / route | Evidence (DGX Spark, `<private development evidence>`) |
| --- | --- | --- | --- |
| Repository gates | tree `73f45336` (main 9da5d059) | `run-chain.sh riemann-close-250b` (npm test, test:research, 9 gates, tsc, scanners, traces, API reference) | `<private development evidence>` |
| H-CMP-2 qualification | ledger P07-T08 | `POST /api/riemann/experiments/[id]/runs` | live run `5f6b3e56`; `hcmp2-admission-20261201/` |
| H-CMP-3 fresh held-out (P16-T05) | `fa5b890d` (pre-registration) / `c9cafdcf` | governed run `978d9206` on a private candidate | `p16-t05-heldout/` (INDEX.md, SHA256SUMS over 114 files) |
| Native kernel profiling (P14) | merge `1aaae4a9` | `scripts/riemann/benchmarks/p14-profile.mjs`, `p14-baselines.mjs` | `p14-accel-20261201/` |
| Fuzz and lifecycle (P16-T02..T04) | merge `c70a7bab`, `12f5b9c1` | `tests/riemann-fuzz-*.test.mjs` (`RIEMANN_FUZZ_SCALE`, `RIEMANN_FUZZ_SEED`), `scripts/riemann/qualification/lifecycle-rehearsal.mjs` | `p16-adversarial/` |
| Studio artifacts (P11) | `9d072c43` | `POST /api/riemann/inputs/resolve` with `owner: "studio"` | `p11-studio/` |
| Model cache (P11-T04..T06) | `e0426136` | `scripts/riemann/model-cache/{governed.mjs,measure.py}` | `p11-model-cache/` |
| Lean export checks (P00-T04) | merge `76b2393a` | `POST /api/riemann/computations` `{kind: "lean-export-check", target, checker}` | `lean-export/s1/` |
| Rollback rehearsal (P17-T04) | `9d706a14` and `a2568646` | `drive.py`, `cont.py`, `probe.py` | `p17-rollback-rehearsal/` |
| Served interaction pass (P15-T05) | deploy 250 | `riemann-interact.mjs` (STEPS=a,b,c,d,f,m, COMPUTE=0) at 1920×1080 and 390 px | `deploy250-live/` (report.json, 24 screenshots) |
| P08 consequence lanes, live | deploy 251 | `conseq-runs.py` development, then qualification | `p08-followons/live-251/` |
| Remaining Lean checkers, live | deploy 251 | `lean-live.py` (POST /computations lean-export-check) | `lean-export/live-251/` |
| Declaration dependencies | `393dd11d` | `scripts/riemann/research/lean-export-deps.mjs` | `lean-export/deps/challenge-deps.json` |
| Full-size restore validation | `97198fb5` | `fixval.py` + `scope-sampler.py` on a private candidate | `p11-model-cache/fixval-full/` |
| Blosc comparison | `393dd11d` | `scripts/riemann/benchmarks/p07-blosc-compare.mjs` | `p07-blosc/p07-blosc-compare.json` |
| Custom research demonstration | `327cd8f0` | Playwright through the UI, fresh install | `custom-research/` |
| Operator walkthrough | deploy 252 | Playwright through the UI, live + fresh install | `operator-walkthrough/` |
| Served re-checks | deploys 253–255 | `riemann-interact.mjs`, node-click and profile probes | `deploy253-live/`, `deploy254-live/`, `deploy255-live/` |

**Unavailable evidence, named:**
- leanchecker, lean4lean and nanoda on the solution export (not run).
- Bach 1990's text (no legitimate copy obtained).
- A second CPU architecture (P09-T03).
- Network transfer measurements.
- Lossless PCM masters as fresh data.
- An at-scale re-check of the `fdatasync` OOM fix for `model-cache-cpu/v1` restores above a few GB. Treat those
  restores as unqualified.

Source and served build are distinct: the gates ran on the tree, and the served build is the deploy above, built from
that same tree.

## 6. Remaining limitations (explicit)

| Task | Status | Cause | What closes it |
| --- | --- | --- | --- |
| P08-T02 | resource_blocked | Bach 1990's theorem statement is unread. One legitimate retrieval attempt (2026-12-01) got 403; no workaround. The H-PRIM-1 mapping and CARD-MILLER-BACH stay PROVISIONAL. | A legitimate copy supplied by the owner |
| P09-T03 | resource_blocked | Bit-identical decoding is shown on linux/arm64 only; the second architecture is owner-deferred. | An authorized x86 host |
| P17-T02 | planned (owner-paused) | Licensing and public release are paused. | The owner's decision |

These three are blocked on things outside engineering (a paper, a host, an owner decision). They stay open in the
ledger, and no gate treats them as passed.

**Restore size: demonstrated versus configured.** These are different numbers, and only the first is evidence.

| | Bytes | Source |
| --- | --- | --- |
| Demonstrated | 21,504,034,224 (21.5 GB, 20.03 GiB) | Two byte-exact restores under `model-cache-cpu/v1`, peak at the 512 MiB cap, 0 OOM kills (§3) |
| Configured maximum | 51,539,607,552 (48 GiB) | `model-cache-cpu/v1` `maxExpandedBytes` in `lib/riemann/limits.ts` |

The profile admits inputs between 20.03 GiB and 48 GiB, but no restore in that range has been measured. The memory
bound is designed to be size-independent (a fixed 64 MiB `fdatasync` interval and a 512 MiB RSS cap), but that
design claim is untested above 20.03 GiB. Measuring it is a research task to run only when a real need appears.

Also limited:
- The consequence-lane papers were read in their arXiv versions.
- No network transfer measurement exists.
- In the operator walkthrough, one Studio "Use as input" stalled once and was not reproduced; the retry passed.
- `tests/director-disclosure-reexposure.test.mjs` failed once under full-suite load (chain `riemann-final-253`) and
  passed 3/3 alone and in the full rerun. It is recorded as a load-dependent flake in an unrelated Director test.

## 7. Operator walkthrough (deploy 252, fixes through 255)

The whole lab was driven through its UI with real computations on live, plus a fresh install as a new researcher.
Evidence is on the DGX Spark under `<private development evidence>` (192 files,
SHA256SUMS); the custom-research demonstration is under `custom-research/`.
- Every capability in §9 works through the UI with real runs.
- Part A (live, 77 steps): 0 console errors, 0 page errors, 0 HTTP ≥ 400.
- Part B (fresh install, 32 steps): 0 / 0 / 0.
- The defects it found were fixed and redeployed, and each was re-checked on the served build:
  - Lean evidence presented as local fact;
  - export results that labelled the container as the source;
  - no way to start a Lean check from the UI;
  - custom-run labels;
  - Studio-copy previews;
  - the missing U- lineage node;
  - the two found afterwards on the served build: overlapping lineage hit targets, and profile eligibility inferred
    from a results page.

## 8. Maintenance

The boundaries routine maintenance may not cross are listed in
[12-maintenance-boundaries.md](12-maintenance-boundaries.md), and each is enforced by a named test. A new research
question is a focused experiment with a frozen hypothesis and fresh held-out data, never a new roadmap.

All research evidence, historical qualification records and measured negative outcomes are preserved as recorded:
- the unsupported spectral basis;
- Miller–Bach as the slowest method;
- the cancelled and failed runs;
- the custom sweep that did not meet its own criterion;
- the immutable profile caveats.

Maintenance does not delete, re-label or re-run any of them to change a verdict. A changed question is a new revision
with its own record.

## 9. Capability matrix (owner acceptance, 2026-12-02)

What a researcher can do through the Riemann Lab UI on the served Studio, without changing source code, and what still
needs a developer. "Demonstrated" names a real run, made through the UI in the operator walkthrough or a demo (DGX
Spark `<private development evidence>` and `custom-research/`).

| Capability | Researcher configures | Researcher executes | Needs a developer to extend | Demonstrated |
| --- | --- | --- | --- | --- |
| ζ visualisation (domain colouring, Hardy Z, zeros, π(x)) | Window σ, t (domain colouring \|t\| ≤ 1000; Hardy Z up to 10⁴), grid, sample counts, x range | Computes new layers through the Atlas buttons; zero navigator, zoom/drag/reset, layer toggles | New mathematical functions or layers | t ∈ [940, 990]: 39 sign changes = N(T); ρ₁₀₀ = ½ + 236.5242296… i |
| Frozen research protocols (H-ARITH-1, H-PRIM-1, H-SPEC-1, H-NQR-1, H-GAP-1, H-APR-1, H-CMP-1/2/3) | Purpose, seed, budget; dataset revision for compression lanes | Development and one-time qualification runs, monitor, cancel, Compare | New protocols (frozen hypothesis records) | H-ARITH-1 development run c6e1c370; P08 lanes supported on held-out |
| **Custom research: own hypothesis** | Id (U-…), title, statement, stopping rule | Preview (exact config + SHA), freeze, run, reproduce, clone with parent lineage, export config + report + trials | — | U-meter-accel-shuffle (met, 0.8693), U-apr-stop-margin (not met) |
| Custom compression method | Own uploaded or generated data; any registered transform/codec arm as candidate, baseline and controls; repetitions, seed, budget; held-out split of the user's OWN dataset | Bench runs through the worker; per-arm sizes, times, restoration verified | New transforms or codecs (registered arms) | runs c8b7238d, d6d3c935 (clone) |
| Custom mathematical method | One of the registered operators (least quadratic non-residue, prime gap window, least prime in an AP, Schoenfeld ψ(x) enclosure, Miller–Bach primality) with bounded integer parameters and a 2–8-point sweep | One run per sweep point; reproduce | New operators; reading the frozen protocols' held-out samples; criteria over the Atlas computations | sweep 73302aab / f59aba24 / df189f15 |
| Success criteria | Comparator + threshold over recorded metrics (compression: bytes, ratio vs baseline, median encode/decode, restoration fraction; operators: violations, undecided, instances, max stop ÷ bound, wall time); aggregate or every file | Verdict re-derived from the verified report, labelled user-defined, never "qualified" | New metrics | — |
| Exports and exact restoration | Source (own inputs, Studio artifact, finalized Forensics export), codec raw/zstd 1/3/9, the admitted adaptive-pcm/v1 profile for eligible PCM WAV ≤ 16 MiB | Pack, verify, restore to a new file; byte equality checked before publication | New codecs or profiles (versioned contract + independent decoder + operator admission) | zstd 7106e52b → b8a613a2 exact; adaptive-pcm 48b84faf → 8171128f exact, native kernel in the receipts |
| Native acceleration | — (automatic for adaptive-pcm/v1 on linux/arm64 when built; the receipt names it) | — | Kernel on other hosts or other paths | receipts 0fbac52a, a49620ce: native, 73a3d75f |
| Encryption (age X25519) | Recipients (public keys in the browser), recovery identity choice | Encrypted export and restore, both byte-exact and authenticated | — | Fresh install: 07e00c69 → 03d02eeb exact |
| Studio / Forensics integration | Pick a named Studio still, clip, take, master, song or receipt, or a finalized Forensics export | Archive, restore, verify; originals only read | Other Studio kinds (models are refused by design) | Studio still 6890b19a → 7e9c2fb7 = ComfyUI file; Forensics f6c9ac56 exact |
| Lean verification | Target (fixture, challenge, solution export) and checker | Governed check through the worker (guardian decides; ~20–30 min per checker on this host); results from this installation's own runs, the project's development record shown separately | Other exports or a source rebuild (blocked: no published export; AppArmor blocks the source build's judge) | 5/5 checkers accepted the GRH solution export |
| Monitoring, cancellation, evidence | — | Live progress, Cancel (where a run lasts long enough), attempt timeline, receipts, trials, lineage | — | cancelled 3d9eafde, 8e5ac955 (390 px) |
| Storage and recovery | — | Storage report, explicit cleanup of settled runs' leftovers | — | — |

**Needs shell access on the serving host (deliberately, not from the browser):**
- registering a PRIVATE recovery identity (no endpoint ever receives a secret key);
- admitting or retiring an export profile (operator decision);
- installing providers (age, Lean, Blosc, the native kernel build).

**Not available, and not claimed:**
- arbitrary user code or expressions;
- experimental Riemann-inspired cryptography (research only; no construction found);
- the zeta spectral basis (not supported);
- proof replay from source;
- a second CPU architecture;
- Bach 1990's exact statement (unread; the mapping stays provisional).

## 10. Research programme closure (2026-12-03)

After the acceptance, the Lab hosted a focused research programme: the H-CRYPTO-2 cryptography follow-ons
(2026-12-02/03), then three problem-first discovery rounds and the studies they selected. The owner closed it on
2026-12-03. **Status: maintenance and research use only.** No new engineering cycle, research engine or feature
expansion follows from it.

The closure index is `research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md` (a private research record).
For every hypothesis and candidate it gives the status, verified scope, document, DGX evidence root and scripts. It also
records the research library (`qualification/research-library-20261203/`), the research providers (the `pyresearch`
venv and its provenance, PARI/GP, mlkem-native, the pq-crystals ML-DSA reference) and the open mathematical questions
worth revisiting.

In short:
- **Preregistered, recorded:** H-ZK-1 (no added value detected), H-ZK-2 (rejected before measurement), H-ZK-3′
  (calibration, positive), H-ZK-4 (Theorem T; published sets certified), H-ZK-5 (mathematical, not practical; its
  1020-bit follow-up closed), H-PQ-1 (VALID: −46 % Keccak-f with byte-identical FIPS 204 output, but the frozen timing
  test failed and there is no practical advantage over storing Â).
- **Incomplete:** H-MIKE-1, discontinued by the owner with no verdict.
- **Theorems on paper:** Theorem T (ours); Theorem L, credited to PR #17 of `MuncleUscles/post-quantum-signatures`;
  Theorems G and N (ours, stronger forms of statements in that note). None is Lean-checked or externally peer-reviewed;
  no prototype was built.
- **Rejected:** A-C1, A-C2 (proved modulo H_wrap, too loose), E-C1, E-C2, N1 (exact unconditional sampling already
  published), and the round-2 and round-3 candidates the index lists.
- **EF-A** (round 3, preregistered, VALID): a certified stopping test for PARI's `quadclassunit` in a research build.
  All five criteria pass; output byte-identical to stock on 1,512/1,512; every wrong multiple refused; overhead
  ≤ 0.007 % at ≥ 128 bits. Under the lab's recorded Dirichlet-GRH proof alone it proves the stopping step, not
  h* = h (that needs GRH for Hecke L-functions of odd-order class-group characters). An established technique
  (Belabas–Friedman 2015); the lab's pinned PARI is unchanged and nothing went upstream.

In the Lab these are registry records only: frozen hypotheses with no harness (EF-A in the arithmetic lane, the rest
in the crypto lane), offline outcome
records naming their runs, and theorem records with exact attribution. Experiments, Discover → Claims and Evidence →
Theorem catalog show them as recorded offline, never as measurements of this installation. Nothing touched the
production export or encryption paths.
