/**
 * Frozen initial research hypotheses (P00-T07). Pure data, browser-safe.
 *
 * Each is a HYPOTHESIS with a finite budget and a stopping rule, not a measurement or a target. `derivation`
 * separates existing methods, RH-inspired heuristics and proof-derived candidates; "proof_derived" is only allowed
 * with a linked algorithm card (`cardId`), and none exists yet, so no hypothesis below may claim proof derivation.
 * A new budget, metric or hypothesis wording is a NEW version; these records are never edited in place.
 */

/**
 * "internal_lemma" (added 2026-12-03, owner review): the hypothesis rests on Theorem T, a paper proof written in this
 * repository and reviewed by one independent AI agent. It is NOT formally verified (no Lean) and NOT reviewed by an
 * external mathematician, and its novelty is unconfirmed. Its ingredients are published; the potential contribution
 * is the multi-prime formulation and its application to published parameter sets. It is not "proof_derived" (that
 * needs an algorithm card) and not "existing_method" (which mislabelled H-ZK-4 and H-ZK-5 in their first record).
 */
export type Derivation = "existing_method" | "conditional_algorithm_validation" | "rh_inspired_heuristic" | "proof_derived" | "internal_lemma";
export type Lane = "arithmetic" | "primality" | "compression" | "spectral" | "crypto";

export interface ResearchHypothesis {
  hypothesisId: string;
  version: 1;
  frozenAt: string;
  lane: Lane;
  /**
   * The blueprint phase, or "P10-follow-on" for a focused cryptography question asked after the program closure
   * (H-CRYPTO-2, and the problem-first discovery rounds' preregistered questions H-PQ-1 and H-MIKE-1, 2026-12-03;
   * docs/riemann/13 "individual hypotheses"); its outcome is recorded offline (research/h-crypto-2.ts).
   */
  phase: "P07" | "P08" | "P09" | "P10" | "P16" | "P10-follow-on";
  statement: string;
  derivation: Derivation;
  /** Required for proof_derived; must reference a card in the algorithm-card registry. */
  cardId: string | null;
  candidate: string;
  controls: readonly string[];
  primaryMetric: string;
  correctnessBoundary: string;
  dataPolicy: string;
  holdoutPolicy: string;
  budget: string;
  stoppingRule: string;
  /** Explicit statements the result must not be read as. */
  notAClaimOf: readonly string[];
  /**
   * Theorem records (lib/riemann/sources/theorems.ts) the hypothesis's frozen method uses as stated, without an
   * algorithm card (H-ZK-4 uses Theorem T). A declared registry link for the lineage ("uses-theorem"); never a proof
   * dependency and never a claim of proof derivation.
   */
  usesTheorems?: readonly string[];
}

const FROZEN = "2026-12-01";

export const HYPOTHESES: readonly ResearchHypothesis[] = [
  {
    hypothesisId: "H-ARITH-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "arithmetic",
    phase: "P08",
    statement:
      "For a finite task — certify an interval containing ψ(x) for x in a declared range — the Schoenfeld bound gives a valid enclosure whose width and cost can be compared with computing ψ(x) exactly.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate: "Interval [x − √x·log²x/(8π), x + √x·log²x/(8π)] evaluated with outward-rounded interval arithmetic, x ≥ 73.2.",
    controls: ["Exact ψ(x) by prime-power sieve (exact integer/log-sum reference with certified rounding)", "Exact π(x) by sieve where the task is a prime count"],
    primaryMetric: "Correctness first: every certified interval contains the exact reference value at every tested x; then end-to-end time at identical certified output.",
    correctnessBoundary: "Outward rounding only; an enclosure that misses the exact value by any amount is a failure, not a near-miss.",
    dataPolicy: "Deterministic integer grids; no private data.",
    holdoutPolicy: "Range split frozen before running: development x ≤ 10^7, held-out sample in (10^7, 10^9].",
    budget: "One governed CPU job, baseline-cpu/v1 profile (4 threads, 512 MiB, 1,800 s).",
    stoppingRule: "Stop at budget or at the first enclosure failure.",
    notAClaimOf: ["An exact prime count", "A speedup over exact counting for any task that needs exactness", "Anything about ciphers"],
  },
  {
    hypothesisId: "H-PRIM-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "primality",
    phase: "P08",
    statement:
      "Miller's test with Bach's explicit witness bound (all bases a < 2·ln²n) is deterministic for every odd n if GRH holds for the Dirichlet L-functions it needs; the externally reported Dirichlet-GRH proof may remove that condition, subject to an exact hypothesis mapping.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate: "Miller–Bach deterministic test, bases 2..⌊2·ln²n⌋, exact big-integer arithmetic, bit-length budget.",
    controls: [
      "Range-proven deterministic Miller–Rabin base sets (valid below published bounds, no RH needed)",
      "Probabilistic Miller–Rabin (stated error bound)",
      "An unconditional deterministic method or a primality certificate where feasible",
    ],
    primaryMetric: "Agreement with the controls on every tested n, then cost per n by bit length, each method at its own assurance level (never mixed).",
    correctnessBoundary: "Any disagreement with a range-proven or certificate result is a failure.",
    dataPolicy: "Synthetic integers: primes, Carmichael numbers, strong pseudoprimes to small bases, random odd n by bit length.",
    holdoutPolicy: "Bit-length bands frozen; held-out band never used to pick parameters.",
    budget: "One governed CPU job, baseline-cpu/v1.",
    stoppingRule: "Stop at budget, at the first disagreement, or when the hypothesis mapping review finds the proven statement does not cover Bach's requirement (then: constant_unknown / no_algorithm).",
    notAClaimOf: ["Factoring", "RSA or any cipher weakness", "The first efficient deterministic primality test (AKS predates this)"],
  },
  {
    hypothesisId: "H-CMP-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "compression",
    phase: "P07",
    statement:
      "A reversible structured transform (delta, XOR-with-previous, byte shuffle, integer lifting or a modular map) before Zstd reduces COMPLETE delivered bytes on some frozen data family versus Zstd alone at the same level.",
    derivation: "existing_method",
    cardId: null,
    candidate: "Transform + Zstd (research container only; never a v1 production codec id).",
    controls: ["raw/v1 (store)", "zstd/v1 at levels 1, 3, 9", "The same coder without the transform"],
    primaryMetric: "Complete artifact bytes including all framing and transform parameters, per family, with paired intervals.",
    correctnessBoundary: "Byte-exact restoration of every file, verified by SHA-256.",
    dataPolicy: "Synthetic fixtures plus already-compressed and random negative controls; real Studio artifacts only where explicitly approved.",
    holdoutPolicy: "Train/development/held-out frozen per dataset revision before any arm runs.",
    budget: "One governed CPU job per experiment revision, baseline-cpu/v1.",
    stoppingRule: "Stop at budget; a loss to plain Zstd closes the hypothesis for that family as a measured negative result.",
    notAClaimOf: ["Compression of all data (impossible for an injective code)", "RH involvement — this lane is an existing-methods baseline"],
  },
  {
    // Added 2026-12-01 as a NEW hypothesis (not an edit of H-CMP-1 v1): it fixes the statistic H-CMP-1's real-data
    // qualification showed to be ambiguous (bytes-weighted aggregate vs equal-weight paired ratio) and declares the
    // near-constant-file handling BEFORE any held-out run. Frozen; a change is a new version.
    hypothesisId: "H-CMP-2",
    version: 1,
    frozenAt: FROZEN,
    lane: "compression",
    phase: "P07",
    statement:
      "A budgeted per-file adaptive selection among {zstd alone, byte shuffle, per-channel delta, integer LeGall 5/3 lifting, a unit affine map over Z/2^k plus delta} — all before zstd/v1@3 — is never more than 1% (or 64 bytes) worse than zstd/v1@3 on any held-out real PCM WAV file and is at least 5% smaller than zstd/v1@3 in bytes-weighted aggregate.",
    derivation: "existing_method",
    cardId: null,
    candidate:
      "research:adaptive.v1/pcm+zstd/v1@3: one choice per file from a single 262,144-byte prefix window (WAV sample data when the header parses, else the raw window), lowest Zstd-L3 estimate wins, ties to plain zstd; choice and sampled bytes in a counted 6-byte header (lib/riemann/benchmarks/adaptive.ts, ADAPTIVE_PCM_V1).",
    controls: [
      "zstd/v1@3 (the baseline of both statistics), zstd/v1@1, zstd/v1@9, raw/v1",
      "Each selectable candidate as a fixed arm: byte_shuffle w2, wav delta/planes, wav lift53x4/planes, wav modmat+delta/planes",
      "Ablations: the WAV adapter alone (metadata cost), byte planes alone, lifting without planes, the modular map without delta, format-blind delta_mod u16le",
    ],
    primaryMetric:
      "Both required, computed by evaluateHCmp2 (lib/riemann/benchmarks/h-cmp-2.ts) from verified timed trials: (A) bytes-weighted aggregate Σ A_f ≤ 0.95 · Σ Z_f over the held-out pcm-wav files, A_f/Z_f the complete artifact bytes of the candidate/zstd/v1@3 on file f; (B) per-file worst case A_f − Z_f ≤ max(⌈Z_f/100⌉, 64) on every held-out file. Near-constant files (32·Z_f ≤ input bytes) are included in (A) and (B) and listed; the 64-byte floor is their declared handling. At least 4 held-out files, every planned trial of both arms ok, sizes identical across repetitions; otherwise invalid. The paired bootstrap interval is reported but descriptive only.",
    correctnessBoundary: "Whole-file byte-exact restoration of every file (SHA-256 and the independent decoder); sample-exactness is reported separately and is not a substitute.",
    dataPolicy:
      "Real PCM WAV files as read-only copies in disposable storage, uploaded through Studio's routes; synthetic generator families for development. Unsupported WAV variants are stored opaque and still count.",
    holdoutPolicy:
      "A NEW dataset revision frozen before its one qualification run, whose held-out pcm-wav files were never read by any earlier measurement: none from any H-CMP-1 revision (its held-out was read once and informed this design) and none from the P07/P13 development measurement (digests in docs/riemann/research/P07-P13-development-2026-12-01.md). The selector has no learned parameters; its candidates, order, tie rule, window and level are frozen in code and nothing is tuned on held-out data.",
    budget: "One governed CPU job per experiment revision, baseline-cpu/v1; at most 64 MiB of evaluated files per run.",
    stoppingRule: "One held-out run. A failure of (A) or (B) closes H-CMP-2 v1 as a measured negative result; zstd stays the default either way, and no profile is admitted automatically.",
    notAClaimOf: ["A new compression method (every candidate is an existing technique)", "RH involvement", "Any result for non-PCM data", "A production codec or a v1 container change"],
  },
  {
    // Added 2026-12-01 for P16-T05 as a NEW hypothesis (H-CMP-2 v1 is unchanged): a fresh held-out replication of
    // H-CMP-2's size rule plus a pre-registered latency claim for the P14 native kernel. Frozen before the run
    // (docs/riemann/research/P16-T05-preregistration-2026-12-01.md); a change is a new version.
    hypothesisId: "H-CMP-3",
    version: 1,
    frozenAt: FROZEN,
    lane: "compression",
    phase: "P16",
    statement:
      "On fresh held-out real music PCM, adaptive-pcm/v1 (research:adaptive.v1/pcm+zstd/v1@3) again meets H-CMP-2 v1's size rule against zstd/v1@3, and the P14 native sample kernel (native:zbr_samples/abi1), writing byte-identical artifacts, makes that arm's encode at least 2× faster than the TypeScript reference in aggregate and faster on every file.",
    derivation: "existing_method",
    cardId: null,
    candidate:
      "research:adaptive.v1/pcm+zstd/v1@3 (the adaptive-pcm/v1 profile bytes) with the TypeScript reference, and the same arm with the native kernel installed for its encode and decode calls only (research:adaptive.v1/pcm+zstd/v1@3+native:zbr_samples/abi1).",
    controls: [
      "zstd/v1@3 (the size baseline), zstd/v1@1, zstd/v1@9, raw/v1",
      "The TypeScript reference arm (the latency baseline of the kernel arm)",
      "External baseline, recorded and never decided on: FLAC (ffmpeg's encoder) at levels 5 and 8 on the same files and host, in a scope with the worker's properties",
    ],
    primaryMetric:
      "Computed by evaluateHCmp3 (lib/riemann/benchmarks/h-cmp-3.ts) from one governed run's verified timed trials, 10 repetitions per arm: SIZE — H-CMP-2 v1's (A) Σ A_f ≤ 0.95 · Σ Z_f and (B) A_f − Z_f ≤ max(⌈Z_f/100⌉, 64) on every file, by the same function; LATENCY — R = Σ_f median(native encode) / Σ_f median(reference encode) with a seeded 95% two-level bootstrap interval: supported when its upper bound ≤ 0.50 and the native median is below the reference median on every file, not supported when its lower bound > 0.50 or a file is not faster, inconclusive otherwise; CONFORMANCE — every native artifact byte-identical to the reference's (a difference fails that trial and the latency claim). At least 4 held-out files; any other missing or failed trial makes the evaluation invalid.",
    correctnessBoundary: "Whole-file byte-exact restoration of every trial (SHA-256 and the trusted decoder), and every native artifact byte-identical to the TypeScript reference's artifact.",
    dataPolicy:
      "The 11 radio tracks shipped in public/ZeroBandwidth_Radio/ other than the two P14 development tracks, each decoded by ffmpeg 6.1.1 to s16le stereo 48 kHz and cut to the 30.000 s from 60.000 s (a resource/profile rule: 11 × 5,760,044 B fits the 64 MiB run bound and the 16 MiB profile bound). Decoded lossy music, band-limited: not original masters. Uploaded through Studio's routes into a disposable candidate.",
    holdoutPolicy:
      "One new dataset revision whose 11 fresh files are all held_out and whose only train entry is the same excerpt of a P14 development track (never read by the run). Freshness proven before the run: no source MP3, decoded track or excerpt matches any digest or same-sized file in prior Riemann evidence, stores or dataset manifests. Nothing is tuned; the selector, kernel and arms are frozen in code.",
    budget: "One governed CPU job, baseline-cpu/v1; at most one harness-caused rerun with the corpus, arms and statistic unchanged.",
    stoppingRule: "One held-out run. The verdicts stand as measured; no tuning, no second corpus under this version.",
    notAClaimOf: ["A general codec result (music decoded from MP3 only)", "A claim about other hosts or core types (DGX Spark, linux/arm64, unpinned scope)", "That the native kernel is enabled anywhere", "A FLAC comparison decided by rule (FLAC is descriptive)", "RH involvement"],
  },
  {
    hypothesisId: "H-SPEC-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "spectral",
    phase: "P09",
    statement:
      "A finite predictor whose basis frequencies are the imaginary parts of the first k zeta zeros reduces residual-coded bytes on held-out signals versus matched Fourier/DCT/linear predictors with the same coefficient budget.",
    derivation: "rh_inspired_heuristic",
    cardId: null,
    candidate: "Least-squares fit on a zeta-ordinate basis; exact integer residual coding.",
    controls: ["DCT basis, same k", "Fourier basis, same k", "Order-p linear prediction", "Plain Zstd of the raw signal"],
    primaryMetric: "Total bytes = coefficients + tables + residual + framing, on held-out data.",
    correctnessBoundary: "Byte-exact reconstruction; all floating-point steps either exactly reproducible or excluded from the decode path.",
    dataPolicy: "Synthetic signals plus approved audio/tensor families only.",
    holdoutPolicy: "Frozen held-out split; no k or basis tuning on it.",
    budget: "One governed CPU job per revision.",
    stoppingRule: "Stop at budget or on a held-out loss to any matched control.",
    notAClaimOf: ["A consequence of RH — zero locations do not imply predictive value", "A codec eligible for v1"],
  },
  {
    hypothesisId: "H-CRYPTO-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "crypto",
    phase: "P10",
    statement:
      "A proposed finite cryptographic construction can be fully specified and analysed against an explicit threat model; until it has a specification, assumptions, attack analysis and independent review, it is research-only.",
    derivation: "rh_inspired_heuristic",
    cardId: null,
    candidate: "None specified. 'No construction' is a valid outcome.",
    controls: ["Established constructions (age / X25519 / ChaCha20-Poly1305) as the reference, never replaced"],
    primaryMetric: "Security obligations met (spec, assumptions, reduction or attack analysis, review) before any performance figure.",
    correctnessBoundary: "Synthetic or public inputs only.",
    dataPolicy: "No real data, no export route.",
    holdoutPolicy: "Not applicable.",
    budget: "Analysis time only; no GPU.",
    stoppingRule: "Stop when no defensible hardness argument exists (record no_construction).",
    notAClaimOf: ["Security from statistical randomness tests", "RH encryption", "A product export option"],
  },
  // ── P08 focused follow-on experiments (added 2026-12-01 as NEW v1 records, frozen before any measurement). ──────────
  // Each asks what an explicit RH/GRH-conditional bound buys a finite search: a CERTIFIED STOP (a worst case proved
  // under the hypothesis), measured against where the search actually stops. None is a speed hypothesis. Their bounds
  // were read verbatim from the cited arXiv versions (cards CARD-LLS-NQR, CARD-CMS-GAP, CARD-LLS-AP); protocols in
  // lib/riemann/research/consequences/protocol.ts.
  {
    hypothesisId: "H-NQR-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "arithmetic",
    phase: "P08",
    statement:
      "For every prime q ≥ 5 in the frozen ranges, the least quadratic non-residue n(q) found by a deterministic search 2, 3, 4, … lies below (log q)² — the GRH-conditional bound of Lamzouri–Li–Soundararajan, Corollary 1.1 — so a search that stops at that bound is a deterministic procedure with a certified stop; the bounded and the unbounded search evaluate exactly the same symbols, and the measured quantity is where the search stops relative to the bound.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate:
      "Bounded search: Jacobi symbols (a/q) for a = 2, 3, … up to the largest integer below (log q)², the bound enclosed with outward-rounded interval arithmetic and compared exactly; stop at the first a with (a/q) = −1.",
    controls: [
      "Unbounded search 2, 3, … to the first non-residue (the same loop without a stopping bound)",
      "Independent verification of every n(q) by Euler's criterion: a^((q−1)/2) ≡ 1 (mod q) for every 2 ≤ a < n(q) and ≡ −1 for a = n(q)",
      "Randomised Las Vegas search (uniform a in [2, q − 1], seeded) — a different product with no worst-case bound",
      "Bach's bound 2·(log q)² as restated by LLS's introduction (provisional: Bach 1990 unread) — ratio reported, never a verdict",
    ],
    primaryMetric:
      "Correctness first: every certified comparison n(q) < (log q)² holds and every n(q) agrees with Euler's criterion; then the stop ratio n(q)/(log q)² (maximum and median per group) and the cost of the bound (its enclosure time) against the search itself.",
    correctnessBoundary: "A certified n(q) ≥ (log q)², or any disagreement between the Jacobi search and Euler's criterion, is a failure. An undecided comparison at the maximum precision is reported, never counted as a pass.",
    dataPolicy: "Deterministic integers only: every prime in [5, 10^7], and seeded samples of primes by bit length in two classes (uniform; forced-residue primes for which every prime up to a frozen limit is a quadratic residue). No private data.",
    holdoutPolicy: "Frozen before any run: development = every prime in [5, 10^7] plus 32- and 40-bit samples; held-out = 48-, 56- and 64-bit samples from a frozen seed. Nothing is tuned on held-out data (no parameter exists to tune).",
    budget: "One governed CPU job, baseline-cpu/v1 (4 threads, 512 MiB, 1,800 s).",
    stoppingRule: "Stop at budget or at the first correctness failure (a certified bound violation or a method disagreement).",
    notAClaimOf: [
      "A faster search: the bound never changes where the search stops, only what is proved about where it must stop",
      "Evidence for or against GRH from a finite range",
      "An unconditional bound (the unconditional state of the art is far weaker)",
    ],
  },
  {
    hypothesisId: "H-GAP-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "arithmetic",
    phase: "P08",
    statement:
      "For every real x ≥ 4 in the frozen ranges, the RH-conditional window [x, x + (22/25)·√x·log x] of Carneiro–Milinovich–Soundararajan, Theorem 5, contains a prime, and so does the window (x, x + h_S(x)] derived here from the catalog's strict Schoenfeld bound for x ≥ 74; a next-prime search bounded by either window has a certified worst case, and the measured quantity is the actual distance to the next prime relative to each window.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate:
      "Certified windows: W(x) = (22/25)·√x·log x enclosed outward; and h_S(x), the least fixed point found by iterating h ← ⌈B(x) + B(x+h) + log(x+h)·N(x,h)⌉ (B the Schoenfeld bound, N an exact over-count of perfect powers in (x, x+h]), which certifies a prime in (x, x+h] from schoenfeld_strict_bound alone.",
    controls: [
      "Plain next-prime search by exact primality (sieve below 2^24, trial division by every prime up to √n above) — the actual gap g(x)",
      "Exhaustive coverage: every pair of consecutive primes in the frozen coverage ranges, so the window claim is checked for EVERY real x there, not only at checkpoints",
      "log²x (Cramér's scale) as a display-only reference, never a verdict",
    ],
    primaryMetric:
      "Correctness first: g(x) ≤ W(x) certified at every checkpoint and on every coverage block, and the next prime above x within h_S(x) at every checkpoint ≥ 74; then the ratios g(x)/W(x) and g(x)/h_S(x) (maximum and median per group), and the time to compute each window against the search.",
    correctnessBoundary: "A certified g(x) > W(x) (or a next prime beyond h_S(x)) is a failure; an undecided comparison at the maximum precision is reported, never a pass.",
    dataPolicy: "Deterministic integers only. No private data.",
    holdoutPolicy:
      "Frozen before any run: development = every real x in [4, 10^8] (block coverage) plus log-spaced checkpoints; held-out = 256 log-uniform checkpoints in (10^8, 10^14] from a frozen seed plus block coverage of (10^12, 10^12 + 10^8].",
    budget: "One governed CPU job, baseline-cpu/v1 (4 threads, 512 MiB, 1,800 s).",
    stoppingRule: "Stop at budget or at the first correctness failure.",
    notAClaimOf: [
      "A faster next-prime search: the search stops at the first prime with or without a window",
      "Evidence about RH: below 4·10^18 the conclusion is already implied by verified maximal prime gaps (as CMS note)",
      "Anything about large prime gaps beyond the tested range",
    ],
  },
  {
    hypothesisId: "H-APR-1",
    version: 1,
    frozenAt: FROZEN,
    lane: "arithmetic",
    phase: "P08",
    statement:
      "For every modulus q > 3 and every reduced residue a (mod q) in the frozen ranges, the least prime P(a, q) ≡ a (mod q) satisfies P(a, q) ≤ (φ(q)·log q)² — the GRH-conditional bound of Lamzouri–Li–Soundararajan, Corollary 1.2 — so a progression search that stops at the bound has a certified worst case; the measured quantity is where the search stops relative to the bound and how many candidates the bound permits against how many are examined.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate: "Bounded progression search a, a + q, a + 2q, … ≤ (φ(q)·log q)², the bound enclosed outward and compared exactly; stop at the first prime.",
    controls: [
      "Unbounded progression search (the same loop without a stopping bound), exact primality (sieve below 2^24, trial division by every prime up to √n above)",
      "Bach–Sorenson's 2·(q·log q)² as restated by LLS (provisional: the 1996 paper is unread) — ratio reported, never a verdict",
    ],
    primaryMetric:
      "Correctness first: P(a, q) ≤ (φ(q)·log q)² certified for every class; then the stop ratio P(a, q)/(φ(q)·log q)² (maximum per modulus and group), candidates examined against candidates the bound permits, and the time to enclose the bound against the search.",
    correctnessBoundary: "A certified P(a, q) above the bound is a failure; an undecided comparison at the maximum precision is reported, never a pass.",
    dataPolicy: "Deterministic integers only. No private data.",
    holdoutPolicy:
      "Frozen before any run: development = every q in [4, 1000] with every reduced residue; held-out = 64 log-uniform moduli in (1000, 10^6] from a frozen seed, each with all reduced residues when φ(q) ≤ 2048 and otherwise 2048 residues drawn from the same seed.",
    budget: "One governed CPU job, baseline-cpu/v1 (4 threads, 512 MiB, 1,800 s).",
    stoppingRule: "Stop at budget or at the first correctness failure.",
    notAClaimOf: [
      "A faster search for a prime in a progression: the search stops at the first prime with or without the bound",
      "Evidence for or against GRH from a finite range",
      "An unconditional (Linnik-type) bound",
    ],
  },
  // ── H-CRYPTO-2 follow-on questions (added 2026-12-03 as NEW v1 records; H-CRYPTO-1 is unchanged). Each was frozen in
  // its own research documents before any measurement and its outcome was recorded OFFLINE by the command-line engines
  // on the DGX Spark (lib/riemann/research/h-crypto-2.ts names the runs and documents). No lane runs them in the Lab;
  // H-ZK-4's certificates can be re-derived here by the governed key-space-certificate computation. ──────────────────
  {
    hypothesisId: "H-ZK-1",
    version: 1,
    frozenAt: "2026-12-02",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "Invariants of the Dedekind zeta function and of the number field (Euler factors, discriminant, residual embedding geometry, h·R, subfield structure) predict the success of standard lattice attacks on toy Ring-LWE, Module-LWE and NTRU instances beyond the strongest conventional screening B⁺ (H-CRYPTO-2 preregistration v1–v3).",
    derivation: "rh_inspired_heuristic",
    cardId: null,
    candidate: "A frozen L2 logistic model on B⁺ plus the zeta and field invariants Z, fitted on development fields and scored once on held-out families (preregistration v2/v3, informativeness rule of v3 §1).",
    controls: [
      "B⁺ alone: required root-Hermite factors, cyclotomic, NTT split class, overstretch, the ABD16 subfield screen, Peikert's compliance ratio, the ELOS/CLS root screens and κ(V_f)",
      "NC-1 (Z permuted across fields) and NC-2 (Z replaced by Gaussian noise), each required to give an interval containing 0",
      "The kill experiment: f(x − c), c = 0…20, the same ring and zeta function with a different power basis",
    ],
    primaryMetric: "Tier-2 ΔAUC = AUC(B⁺ + Z) − AUC(B⁺) on held-out data with a 95 % field-cluster bootstrap interval, the conditional-permutation null and Δlog-loss (frozen decision rule, preregistration v2).",
    correctnessBoundary: "An endpoint is valid only when both negative controls give intervals containing 0; an endpoint without enough development fields of both outcomes is uninformative at the tested parameter scale, never a negative.",
    dataPolicy: "Synthetic toy instances only (n ≤ 32, module rank 2), chosen so class groups are computable. No real data and no deployed scheme.",
    holdoutPolicy: "Held-out families generated once, after v3 was recorded; one qualification build read them.",
    budget: "One offline qualification build on the DGX Spark (8 workers, about 80 minutes); no Lab lane.",
    stoppingRule: "One held-out read. No construction is specified unless a study returns a structural Tier-2 positive (v2 §G).",
    notAClaimOf: ["No hardness claim: toy sizes say nothing about any deployed scheme", "No post-quantum security claim", "A negative result (the design cannot establish one)", "A cipher or an export option"],
  },
  {
    hypothesisId: "H-ZK-2",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "Computing the exact smoothing parameter η_ε of ideal lattices (degree n ≤ 32, every ideal class) could provably tighten the error widths of the Ring-LWE and Module-LWE worst-case to average-case reductions (as proposed; rejected before measurement).",
    derivation: "existing_method",
    cardId: null,
    candidate: "None: the proposal was checked against the reductions' theorem statements before any preregistration or computation.",
    controls: ["The reductions' own statements (LPR Theorem 4.1, PRS17, Peikert 2008 Lemma 3.5), read in full text where available"],
    primaryMetric: "Not reached: the desk study decides whether η enters any width condition at all.",
    correctnessBoundary: "A payoff must follow from the theorem statements, not from a computed number.",
    dataPolicy: "Desk study only; nothing was computed on the Spark.",
    holdoutPolicy: "Not applicable: nothing was measured.",
    budget: "Analysis time only.",
    stoppingRule: "Stop if the width conditions contain no η (they do not: H-ZK-2 literature §2.4).",
    notAClaimOf: ["No hardness claim", "No post-quantum security claim", "A statement that exact η values are uninteresting in general"],
  },
  {
    // The research documents call this question H-ZK-3′; the lineage route admits ASCII identifiers only, so its id
    // here is H-ZK-3P (research/h-crypto-2.ts keeps the document's name beside it).
    hypothesisId: "H-ZK-3P",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "H-ZK-3′: on certified imaginary quadratic fields, the prime-ideal walk on the class group (the walk behind the ERH-conditional Ideal-SVP random self-reduction of de Boer–Ducas–Pellet-Mary–Wesolowski) mixes as fast as their bounds and de Boer's covering heuristic state; calibrate the implied constants and test the heuristic.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate: "The exact two-sided spectral bracket of the walk (FFT over the class group's characters), with N*(ε) and B*_mix against the stated bounds (preregistration fab146a3).",
    controls: ["C-1…C-5: brute-force Markov chain, an independent character route (gchar), exact rationals, B*_gen ≤ 12 log²|d|, a shuffled-label baseline", "An independent Python checker, and the lead's independent PARI binary-quadratic-form recomputation of six cells"],
    primaryMetric: "H3′-a: C*(B) ≤ 1 in every cell with B ≥ 10³; H3′-b: N*(1/4)/N_heur ≤ 2 in ≥ 80 % of cells above the mixing threshold; H3′-c descriptive; H3′-d and H3′-e exploratory or heuristic.",
    correctnessBoundary: "Any control failure voids the run; toy sizes cannot settle asymptotics and every theorem in reach is existential or stated in Õ.",
    dataPolicy: "60 certified imaginary quadratic fields, |d| from 1,227 to 5.7·10¹², generated deterministically. No real data.",
    holdoutPolicy: "A single P0 run after the preregistration and the protocol record; nothing tuned on it.",
    budget: "One offline run on the DGX Spark (261 s of a ~10 Spark-hour budget); no Lab lane.",
    stoppingRule: "One run. P1 (unit rank 1–3) needs its own preregistration and was not started.",
    notAClaimOf: ["No hardness claim", "No post-quantum security claim", "A change to any published theorem or deployed parameter", "A statement about CSIDH's own fields (the panel's discriminants differ)"],
  },
  {
    hypothesisId: "H-ZK-4",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "For every published CSIDH-family parameter set, distinct secret keys give distinct public keys whenever the norm certificate W(K) — the largest N(u(e − e′)) over distinct keys — is below p + 4 (Theorem T); certify which published sets pass, exactly, and measure how sharp the certificate is on exhaustively computed toy class groups.",
    derivation: "internal_lemma", // corrected 2026-12-03 (owner review): first recorded as existing_method
    cardId: null,
    candidate: "W(K) by an exact dynamic programme and, independently, by closed forms per block (perprime S, CTIDH 1-norm balls, WOMBat support ≤ M or = M); exhaustive class computation by reduced forms of discriminant −4p on toy panel T. Theorem T is this repository's own elementary lemma (results §1), not a cited theorem, so no proof derivation is claimed.",
    controls: [
      "Two independent certificate implementations (injcert.py DP and injcert-closed.gp) required to agree exactly on every set",
      "Brute-force enumeration of K − K on toy sets of at most 1,500 keys",
      "H4-a: certified toy sets have no collisions, and every colliding toy pair has N(u) ≥ p + 4",
      "Development mutation D-1 (bound p + 4 replaced by p²) must make the run INVALID",
    ],
    primaryMetric: "Per published set: W(K), its margin log₂(p + 4) − log₂ W in bits and the maximising 2-adic level (exact); on panel T, how far over the bound the uncertified sets with collisions lie.",
    correctnessBoundary: "Any disagreement between the two certificate implementations, or any toy violation of Theorem T, voids the run.",
    dataPolicy: "28 published schemes from the authors' code repositories (H-CRYPTO-2-H-ZK-4-params-2026-12-03.json) and 20 toy primes; public parameters only.",
    holdoutPolicy: "Not a statistical question: every published set is evaluated once; the toy panel was fixed in the preregistration.",
    budget: "One offline run on the DGX Spark (41 minutes); in the Lab, one set at a time through the governed key-space computations.",
    stoppingRule: "One run. The SQALE meet-in-the-middle extension needs its own preregistration line and was not started.",
    notAClaimOf: [
      "No hardness claim: injectivity of the key-to-curve map is not the hardness of the class-group action",
      "No post-quantum security claim and no security level",
      "Uniform sampling of keys over the class group",
      "That an uncertified set collides (only CSIDH-512's collisions are proved, by Onuki–Takagi)",
      "A parameter recommendation or a new construction",
    ],
    usesTheorems: ["theorem_T_principal_key_difference"],
  },
  {
    // Added 2026-12-03 as a NEW v1 record (H-ZK-4 is unchanged): parts A and B frozen at 157caf7e, amendment C at
    // 99a9db92, recorded by the offline run qual-d93db7b0 (research/h-crypto-2.ts).
    hypothesisId: "H-ZK-5",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "Certificate-driven key spaces: (A) SQALE's meet-in-the-middle “no spurious collision” and van Oorschot–Wiener's single golden collision follow from the H-ZK-4 injectivity certificate; (B) Theorem T, used as a constraint, changes the cost or the number of distinct keys of the published cost-optimal sets; (C) a commitment whose binding needs injectivity gains something at the deployed certified sets.",
    derivation: "internal_lemma", // corrected 2026-12-03 (owner review): first recorded as existing_method
    cardId: null,
    candidate: "(A) MITM certificates for every product split, with a relaxed certificate (radius 2m, support 2M) for splits through a CTIDH batch or a WOMBat, by DP and GP closed forms; (B) the dominance lemma and exact certified-capacity counts; (C) the certified-injective commitment c = (A([x]E₀), H(x) ⊕ m) with x from a certified K.",
    controls: [
      "The C-inj recomputation must equal H-ZK-4 on all 184 sets",
      "DP against GP closed forms on every relaxed set; capacity counts against brute force at p = 419 and 3359 and against a coarse GP cross-check",
      "Part C's toy reference must bind on certified toy sets and open one commitment to two messages on an uncertified control",
    ],
    primaryMetric: "(A) margins in bits, injectivity and every-split; (B) whether any certified set beats the published optimum in cost or distinct keys, and certified capacity per prime size; (C) criteria M(a), M(b) (mathematical) and P (practical cost), frozen in amendment C.",
    correctnessBoundary: "Any control failure voids the run; runs 1 and 2 were INVALID and are recorded, not reused.",
    dataPolicy: "The H-ZK-4 published parameter sets and synthetic toy inputs only.",
    holdoutPolicy: "Not a statistical question: every set is evaluated once; amendment C was frozen before its toy reference was built.",
    budget: "Offline runs on the DGX Spark (run 3: about 4 minutes); no Lab lane.",
    stoppingRule: "One VALID run. No candidate survived to implementation measurement (part B); part C stops at a research-only toy reference.",
    notAClaimOf: [
      "No hardness claim: cardinality, injectivity and binding are not hardness",
      "No post-quantum security claim",
      "Not practical: one dCTIDH-2048-194 group action costs about 1.4 billion cycles (a published benchmark used as an estimate, not a measured CIC), where lattice and hash commitments cost microseconds",
      "A cost or key-count improvement over any published set",
      "That no other representation, family, algorithm, distribution or protocol could improve on the published sets (the dominance lemma covers only each published optimisation)",
      "Originality of the generic injective-one-way-function-to-commitment step (established); only the certified class-group-action instantiation may be original",
      "A cipher, an export option or a production component (cic_toy.py is a research-only toy on synthetic inputs)",
    ],
    usesTheorems: ["theorem_T_principal_key_difference"],
  },
  // ── Problem-first discovery (2026-12-03/04): the three candidates that were PREREGISTERED (H-PQ-1, H-MIKE-1, EF-A),
  // added as NEW v1 records. Every other discovery candidate (rounds 1–3, A-C2, N1) was assessed or rejected without a
  // frozen hypothesis and is not a record here; docs/riemann/research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md lists each. ─
  {
    // Frozen at 2bd1c5b2 (docs/riemann/research/H-PQ-1-preregistration-2026-12-03.md), protocol record PQ-1..PQ-6 at
    // 80bff034 before the run; recorded by the offline run qual-80bff034 (research/h-crypto-2.ts). "existing_method":
    // a byte-identical reordering of FIPS 204 signing, not new cryptography and not derived from any theorem.
    hypothesisId: "H-PQ-1",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "In low-memory ML-DSA (FIPS 204) signing, which regenerates the public matrix Â on every attempt of the rejection loop, evaluating B consecutive FIPS-ordered candidates per streamed pass over Â and outputting the first accepted one in counter order gives byte-identical signatures with fewer Keccak-f permutations (P-2) and faster signing on the DGX Spark (P-3), at an exact stack price (P-4).",
    derivation: "existing_method",
    cardId: null,
    candidate:
      "STREAM-B, B ∈ {1, 2, 3, 4}: Â is never stored; each entry is regenerated by the reference's own poly_uniform and used for all B pending candidates before it is discarded; everything else is the pinned pq-crystals reference d35ba3fe, unchanged (harness scripts/riemann/research/hpq1/).",
    controls: [
      "REF: the unmodified pq-crystals reference, which expands Â once and stores it",
      "STREAM-1: the low-memory baseline, which regenerates Â on every attempt",
      "P-0 (voids the run): every STREAM-B signature byte-identical to REF, every signature verified by the reference verifier, REF reproducing upstream's test-vector hashes",
      "P-1 (voids the run): an independent cost model predicting each signature's Keccak-f count exactly from its attempt count (categories A and Y; protocol record PQ-1)",
    ],
    primaryMetric:
      "P-2: mean Keccak-f per signature, STREAM-3 ÷ STREAM-1 for ML-DSA-65, ≤ 0.65. P-3: ratio of median signing times STREAM-3 ÷ STREAM-1 for ML-DSA-65, ≤ 0.85 with the paired-bootstrap 95 % CI upper bound < 0.90 (statistic as implemented, protocol record PQ-5). P-4: extra stack of STREAM-B over STREAM-1 = (B − 1)(k + 2ℓ) KiB within 10 %. P-5: STREAM-3 against REF, reported.",
    correctnessBoundary: "P-0 and P-1 must hold exactly; otherwise the run is INVALID and its measurements are not reported as results.",
    dataPolicy: "Synthetic inputs only: N = 2,000 (key, message) pairs per parameter set (ML-DSA-44, -65, -87) generated deterministically from a fixed seed; every variant signs the same inputs.",
    holdoutPolicy: "Not a held-out question: one frozen run under the seed label frozen-2026-12-03. Development runs (N ≤ 50, other seed labels) were seen before the P-3 statistic was fixed and are disclosed in PQ-5; the rule was not changed.",
    budget: "One offline run on one pinned core of the DGX Spark (about 2 minutes); no Lab lane.",
    stoppingRule: "One frozen run. P-2 holds and P-3 fails: by the preregistered rule the mechanism is recorded as real in permutation counts and the practical claim as not supported on this CPU; a memory-lean follow-up is deferred.",
    notAClaimOf: [
      "No hardness claim: the signatures are byte-identical, so ML-DSA's security is unchanged",
      "No post-quantum security claim",
      "Not new cryptography: a standard-compatible implementation technique; close variants are published and the exact technique was only not found in the searched literature and code",
      "Not a practical advantage as measured: in this harness storing Â needs no more stack than batching at B ≥ 2 and is faster",
      "Cortex-M4 cycle counts (only Keccak-f counts transfer) or side-channel resistance (neither implementation is masked)",
      "A Studio component: the Studio does not sign with ML-DSA",
    ],
  },
  {
    // Frozen at 42f46f79 (docs/riemann/research/H-MIKE-1-preregistration-2026-12-03.md); discontinued by the owner the
    // same day (docs/riemann/research/H-MIKE-1-closure-2026-12-03.md). INCOMPLETE, no verdict: this record states only
    // what the closure record states. "existing_method" is the least-claiming class; nothing was constructed.
    hypothesisId: "H-MIKE-1",
    version: 1,
    frozenAt: "2026-12-03",
    lane: "crypto",
    phase: "P10-follow-on",
    statement:
      "H-MIKE-1: the investigation of MIKE frozen in docs/riemann/research/H-MIKE-1-preregistration-2026-12-03.md (frozen at 42f46f79), with parts M-0, M-1 and M-2, a toy-exhaustive run (H1) and a real-size probe (H2). Discontinued by the owner on 2026-12-03 before any part reached a verdict.",
    derivation: "existing_method",
    cardId: null,
    candidate: "Not reached: no part of the frozen preregistration was taken to a verdict.",
    controls: ["The M-0 control work of the frozen preregistration: started on the DGX Spark, not taken to a frozen verdict"],
    primaryMetric: "M-0, M-1 and M-2 as frozen in the preregistration. None has a recorded outcome.",
    correctnessBoundary: "No verdict exists, so none is reported.",
    dataPolicy: "As frozen in the preregistration. Only harness and control preparation ran.",
    holdoutPolicy: "Not applicable: the toy-exhaustive run (H1) and the real-size probe (H2) were not carried out.",
    budget: "Harness and control preparation on the DGX Spark only (the research venv was extended with a pinned passagemath, with pip reports kept as provenance); no Lab lane.",
    stoppingRule:
      "Discontinued by the owner (2026-12-03): the programme's objective is original construction, not the analysis of third-party algorithms; no further work is planned. INCOMPLETE, no verdict. The artefacts are preserved on the DGX Spark (qualification/mike-active-20261203/).",
    notAClaimOf: [
      "A verdict of any kind: the investigation is INCOMPLETE",
      "Anything about MIKE's security, positive or negative",
      "No hardness claim",
      "No post-quantum security claim",
    ],
  },
  {
    // Discovery round 3's selected candidate, preregistered (docs/riemann/research/EF-A/PREREGISTRATION.md, frozen
    // 2026-12-04T02:27:03Z; HYPOTHESES.md frozen before it) and recorded by the offline run in
    // qualification/ef-a-quadclassunit-20261203/ (research/h-crypto-2.ts). A NEW v1 record. Phase P08 and the
    // arithmetic lane, like the other conditional certified-stop questions (H-NQR-1, H-GAP-1, H-APR-1); it has no Lab
    // harness. "conditional_algorithm_validation": an existing conditional algorithm (Belabas–Friedman 2015)
    // validated, not original mathematics.
    hypothesisId: "EF-A",
    version: 1,
    frozenAt: "2026-12-04",
    lane: "arithmetic",
    phase: "P08",
    statement:
      "Replacing the heuristic stopping window of PARI's quadclassunit by the Belabas–Friedman certificate (a research build of PARI 2.19.1, one changed file, buch1.c) gives output byte-identical to stock quadclassunit, refuses every proper multiple and perturbation of the true class number it is given, ends certified on at least 99 % of runs, and costs at most 1 % of the run (median and 95th percentile) at 128, 160 and 192 bits. Under GRH for ζ and L(s, χ_{d_K}) only, which the lab's recorded Dirichlet-GRH proof covers, the certificate proves the stopping step.",
    derivation: "conditional_algorithm_validation",
    cardId: null,
    candidate:
      "Mode 1 of the research build: at each tentative T = h*·R*, accept iff [λ − E′, λ + E′] contains 0 and lies inside (−log 2, log 2), with λ = log(c_D T) − f_K(X) and E′ the Belabas–Friedman bound plus a floating-point allowance; X doubles from 1024 up to 2²⁴; undecided raises an error, never an acceptance (patch docs/riemann/research/EF-A/scripts/ef-a-buch1.diff).",
    controls: [
      "Stock quadclassunit (mode 0, the unchanged code path) on every input, in alternating order",
      "The lab's pinned PARI 2.19.1 provider, read-only, against the research build's mode 0 (C1b)",
      "Mutated inputs: proper multiples (2h, 3h) and perturbations (⌊h/2⌋, ⌊3h/2⌋, 2h ± 1) that must be refused (C2)",
      "R3's 38-digit GP evaluation of f_K at the same X (C5), and an A/A timing control at 128 bits",
    ],
    primaryMetric:
      "C1 byte identity of every output; C2 every mutated input refused; C3 median and p95 of certificate time ÷ whole-run time ≤ 1 % at 128, 160 and 192 bits; C4 ≥ 99 % of runs certified; C5 |f_C − f_GP| ≤ 10⁻⁹ and the standalone certificate on hR certified. EF-A passes if C1–C5 pass on the survey set S (948) and the fresh held-out set H (564).",
    correctnessBoundary: "An undecided certificate counts as not refused and never as an acceptance; a failure of C1, C2 or C5 is a defect, reported and not fixed in the same round.",
    dataPolicy: "Imaginary fundamental discriminants of 40–192 bits: R3's 948-discriminant survey and 564 freshly generated ones; secondary sets of 135 non-fundamental and 120 real discriminants. Public integers only.",
    holdoutPolicy: "The held-out set H was generated after the freeze from a seed namespace disjoint from R3's; the patch had touched only four development inputs before the freeze (disclosed).",
    budget: "About 6 DGX CPU-hours (used: about 2), no GPU; offline on the DGX Spark, no Lab lane.",
    stoppingRule: "One frozen run. All five criteria passed; one deviation (the legacy reconstruction's per-call limit 2 s instead of 20 s) recorded before the run, with no effect on the outcome.",
    notAClaimOf: [
      "Original mathematics: the theorem is Belabas–Friedman 2015, and Magma fixed the same gap in V2.29 (Elsenhans–Voight 2025)",
      "That quadclassunit's output equals h under the lab's Dirichlet-GRH proof alone: the generation step needs GRH for Hecke L-functions of odd-order class-group characters, which is not covered (the genus characters are)",
      "A change to the lab's pinned PARI provider, or anything submitted upstream: the certificate exists only in a research build",
      "A different answer: the certificate and the stock window decided the same way at every tentative value met",
      "A cryptographic claim of any kind",
    ],
    usesTheorems: ["LFunction_ne_zero_of_half_lt_re", "LFunction_eq_zero_re_of_isPrimitive"],
  },
];

export function hypothesis(id: string): ResearchHypothesis | null {
  return HYPOTHESES.find((h) => h.hypothesisId === id) ?? null;
}
