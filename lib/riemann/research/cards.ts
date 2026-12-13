/**
 * Theorem-to-algorithm cards (P00-T06 / MATH-007 shape; P08). Pure data, browser-safe.
 *
 * A card connects an exact catalog statement (by theorem record name in lib/riemann/sources/theorems.ts) to a
 * finite algorithm with explicit constants, rounding rules, cost model, baselines and budget, and records ONE
 * decision. Validity of a hypothesis mapping and usefulness on a workload are separate fields (MATH-009): a
 * formerly conditional algorithm can become a cleaner guarantee while remaining slower in practice.
 *
 * Citation discipline: every citation names the item it relies on. Anything not read from the primary source in
 * this repository's review is marked "unverified citation"; such an item is never load-bearing for a decision
 * without an open obligation that says so.
 */

export type CardDecision =
  | "no_algorithm"
  | "constant_unknown"
  | "conditional_validated_by_published_implication"
  | "proof_derived_candidate"
  | "rejected";

export const CARD_DECISIONS: readonly CardDecision[] = [
  "no_algorithm",
  "constant_unknown",
  "conditional_validated_by_published_implication",
  "proof_derived_candidate",
  "rejected",
];

export type CitationStatus = "catalog" | "read-in-repository" | "unverified citation";

export interface Citation {
  id: string;
  /** Names the exact item: theorem/corollary/section/equation, or the catalog record. */
  text: string;
  status: CitationStatus;
}

export interface SourceStatementRef {
  /** Must be a `name` in THEOREMS (lib/riemann/sources/theorems.ts). */
  theoremName: string;
  role: string;
}

export type MappingMatch = "exact" | "covers" | "partial" | "not_covered" | "unknown";

export interface HypothesisMappingRow {
  /** What the algorithm's correctness needs, in the algorithm source's own terms. */
  required: string;
  /** Catalog theorem(s) offered for it, or null. */
  providedBy: readonly string[];
  match: MappingMatch;
  reasoning: string;
}

export interface EffectiveConstant {
  name: string;
  value: string;
  status: "explicit-in-source-statement" | "unverified citation" | "derived-here" | "unknown";
  note: string;
}

export interface AlgorithmCard {
  cardId: string;
  version: 1;
  createdAt: string;
  phase: "P08";
  hypothesisIds: readonly string[];
  title: string;
  sourceStatements: readonly SourceStatementRef[];
  priorConditionalResult: { statement: string; citationId: string } | null;
  hypothesisMapping: readonly HypothesisMappingRow[];
  /** Steps of the correctness chain that are NOT part of any pinned formal source. */
  notFormalized: readonly string[];
  effectiveConstants: readonly EffectiveConstant[];
  inputOutput: { input: string; output: string; assurance: string };
  /** Finite reference pseudocode; every step terminates. */
  pseudocode: readonly string[];
  bitComplexity: readonly string[];
  precision: string;
  correctnessObligation: string;
  baselines: readonly { name: string; assurance: string; note: string }[];
  experimentBudget: string;
  implementation: { files: readonly string[]; tests: readonly string[]; provider: string };
  assessment: readonly string[];
  decision: CardDecision;
  decisionStatus: "final" | "provisional";
  decisionMeans: string;
  decisionDoesNotMean: readonly string[];
  /** Work that must happen before the decision can be final or before any stronger claim. */
  openObligations: readonly string[];
  citations: readonly Citation[];
}

const CREATED = "2026-12-01";

export const CARDS: readonly AlgorithmCard[] = [
  {
    cardId: "CARD-SCHOENFELD-INTERVAL",
    version: 1,
    createdAt: CREATED,
    phase: "P08",
    hypothesisIds: ["H-ARITH-1"],
    title: "Certified ψ(x) enclosure from the strict Schoenfeld bound",
    sourceStatements: [
      { theoremName: "schoenfeld_strict_bound", role: "The correctness claim itself: ∀ x : ℝ, 73.2 ≤ x → |ψ(x) − x| < √x·log²x/(8π). Composed, externally reported (MIT condensed page), local verification not run." },
      { theoremName: "schoenfeld_strict_bound_iff_riemannHypothesis", role: "The equivalence the composition uses (bound ↔ RiemannHypothesis)." },
      { theoremName: "riemannHypothesis", role: "The compact edition's theorem the composition feeds into the equivalence." },
    ],
    priorConditionalResult: {
      statement: "Assuming RH, |ψ(x) − x| < (1/(8π))·√x·ln²x for x ≥ 73.2.",
      citationId: "schoenfeld-1976",
    },
    hypothesisMapping: [
      {
        required: "The bound |ψ(x) − x| < √x·ln²x/(8π) at the real x being enclosed, x ≥ 73.2.",
        providedBy: ["schoenfeld_strict_bound"],
        match: "exact",
        reasoning:
          "The catalog statement IS the algorithm's correctness claim, with no further hypothesis: same function (Chebyshev.psi), same constants (8, Real.pi), same threshold (73.2), real x. No GRH or L-function family enters. The match is textual at the source level; elaborated types are not exported (elaboratedType null) and Mathlib's Chebyshev.psi definition at the pinned revision has not been read here, so 'exact' is a source-text match, not a kernel-checked one.",
      },
    ],
    notFormalized: [
      "This implementation: outward rounding of B(x), the ψ sieve and their comparison are tested (tests/riemann-arith.test.mjs), not proved.",
      "That Mathlib's Chebyshev.psi x equals Σ_{n ≤ ⌊x⌋} Λ(n) (the von Mangoldt sum the sieve computes) — expected, but the definition at the pinned Mathlib revision was not read in this review.",
    ],
    effectiveConstants: [
      { name: "8π", value: "8·π, π enclosed by Machin's formula with a proved remainder", status: "explicit-in-source-statement", note: "8 * Real.pi in the statement." },
      { name: "threshold", value: "73.2 = 366/5 (exact rational)", status: "explicit-in-source-statement", note: "Below it the statement says nothing; the implementation returns out_of_scope." },
      { name: "log", value: "natural logarithm (Real.log), squared", status: "explicit-in-source-statement", note: "Real.log x ^ 2 = (ln x)²." },
    ],
    inputOutput: {
      input: "A real x ≥ 73.2 (integer or rational in this implementation) and a precision p in bits.",
      output: "An interval [x − B_hi, x + B_hi] with B_hi ≥ B(x), which contains ψ(x) if schoenfeld_strict_bound holds. Width 2·B_hi.",
      assurance: "Conditional only on the correctness of the externally reported theorem (no RH or GRH assumption remains) and of this implementation.",
    },
    pseudocode: [
      "if x < 366/5: return out_of_scope",
      "X ← [x, x] at p+16 bits (exact rational, outward)",
      "S ← sqrt(X) by verified integer Newton (lo floor, hi ceil)",
      "L ← ln(x): x = 2^k·r, r ∈ [2/3, 4/3]; 2·atanh((r−1)/(r+1)) series + geometric remainder; k·[ln 2], ln 2 = 2·atanh(1/3)",
      "P ← 16·atan(1/5) − 4·atan(1/239) with the same remainder bound",
      "B ← S·L² / (8·P), every operation rounded outward; round to p bits outward",
      "return [x − B.hi, x + B.hi]",
    ],
    bitComplexity: [
      "O(1) interval operations in x: one sqrt (Newton on a (p + log₂x)-bit integer), one ln (≈ p/4.6 series terms at p + O(log log x) bits), π cached per precision; total O(p·M(p + log x)) bit operations, M = multiplication cost. At p = 64 the measured median is ≈ 8 µs per x on the Spark (P08 development record).",
      "Control (exact ψ by segmented sieve): Θ(x log log x) word operations for marking plus one certified logarithm per ≈ chunkBits bits of prime-power product; memory O(√x + segment) words. It is a different product: width ≈ 2^-p-scale instead of 2·B(x).",
    ],
    precision: "Default 64 bits for B; the certified interval is widened by at most 2^-64-scale beyond the theorem's interval. Precision never needs to grow with x for this task (B(x) ≫ 1 for x ≥ 73.2).",
    correctnessObligation:
      "Every certified interval must contain the exact control enclosure of ψ(x) at every tested x (H-ARITH-1 correctness boundary); additionally the real-x sweep certifies the theorem's strict inequality on every block of [73.2, X].",
    baselines: [
      { name: "Exact ψ(x) by prime-power sieve", assurance: "certified enclosure, width ≈ 2^-64·(number of logs)", note: "The only route to an exact-quality value; cost grows linearly in x." },
      { name: "Exact π(x) by the same sieve", assurance: "exact integer", note: "The candidate cannot produce a prime count at all." },
      { name: "Unconditional explicit bounds (Rosser–Schoenfeld 1962/1975, Dusart)", assurance: "unconditional", note: "Not implemented; their constants are not transcribed here (unverified citation), so no width comparison is claimed." },
    ],
    experimentBudget: "H-ARITH-1: one governed CPU job, baseline-cpu/v1 (4 threads, 512 MiB, 1,800 s). Development run on 2026-12-01: single thread, ≤ 400 MiB, ≤ 600 s.",
    implementation: {
      files: ["lib/riemann/research/arith/interval.ts", "lib/riemann/research/arith/psi.ts", "lib/riemann/research/arith/schoenfeld.ts"],
      tests: ["tests/riemann-arith.test.mjs"],
      provider: "scripts/riemann/providers/arith-provider.mjs (hypothesis H-ARITH-1)",
    },
    assessment: [
      "Validity: the enclosure follows from the reported theorem at every real x ≥ 73.2 with no remaining RH assumption. A finite grid cannot confirm or refute RH, and below about 10^19 the Schoenfeld inequality was reportedly established unconditionally from verified zeros (Büthe — unverified citation), so the development range is purely an implementation and transcription check.",
      "It never yields an exact count. Width 2B(x) grows like √x·ln²x: measured 15,188.8 at 10^6, 65,375.9 at 10^7 and 1,080,703.4 at 10^9 (P08 development record) — far wider than the gaps between consecutive ψ values, so it cannot locate a single prime or decide anything a count would decide.",
      "Against the exact control there is no matched certified output (P08-T05): the candidate cannot reach the control's width at any cost, so 'end-to-end time at identical certified output' has no candidate entry. The honest comparison is a width-versus-cost frontier: microseconds for a width-2B(x) interval versus a sieve whose time grows linearly in x for a ~2^-60-wide one.",
      "Where it is useful: as an O(1) plausibility bound on ψ(x) for x far beyond any sieve (e.g. x = 10^30), or as a certified input inside a larger interval argument. Neither use exists in Studio; it touches no codec, encryption or render path (P08-T07).",
      "A rounding defect cannot be caught by the containment grid: the theorem's slack (measured minimum 0.592, on the block [89, 97); typically thousands) dwarfs any rounding error. Rounding soundness is held by the interval tests against independently known constants, not by the grid.",
    ],
    decision: "conditional_validated_by_published_implication",
    decisionStatus: "final",
    decisionMeans:
      "The bound's former RH condition is discharged by a published, externally reported formal theorem whose statement is literally this algorithm's correctness claim; the implementation's outward rounding makes its output a superset of the theorem's interval.",
    decisionDoesNotMean: [
      "Local verification of the theorem (localVerification: not_run).",
      "An exact ψ(x) or π(x), or any speedup for a task that needs exactness.",
      "Evidence for or against RH from the finite grid.",
      "Any effect on ciphers, codecs or Studio render paths.",
    ],
    openObligations: [
      "Local verification of schoenfeld_strict_bound (the end-to-end project archive is not acquired; no published hash).",
      "Read Mathlib's Chebyshev.psi definition at the pinned revision and record the match (statementStatus is 'unreviewed').",
      "Qualification: the frozen held-out sample in (10^7, 10^9] through the governed worker.",
    ],
    citations: [
      { id: "catalog-schoenfeld", text: "THEOREMS record 'schoenfeld_strict_bound' (statementSource verbatim, scope chebyshev-psi).", status: "catalog" },
      { id: "catalog-iff", text: "THEOREMS record 'schoenfeld_strict_bound_iff_riemannHypothesis' (Challenge.lean / Solution.lean at schoenfeld-rh-lean@0e52d7b1).", status: "catalog" },
      { id: "schoenfeld-1976", text: "L. Schoenfeld, 'Sharper bounds for the Chebyshev functions θ(x) and ψ(x). II', Math. Comp. 30 (1976) 337–360, the conditional ψ bound (stated there as a corollary under RH; corollary number not re-checked).", status: "unverified citation" },
      { id: "buthe", text: "J. Büthe, unconditional verification of the Schoenfeld-type bound for x up to about 10^19 (Math. Comp. 2016/2018); range and item not re-checked.", status: "unverified citation" },
      { id: "machin", text: "Machin's formula π/4 = 4·atan(1/5) − atan(1/239); identity checked from tan(4·atan(1/5)) = 120/119.", status: "read-in-repository" },
    ],
  },
  {
    cardId: "CARD-MILLER-BACH",
    version: 1,
    createdAt: CREATED,
    phase: "P08",
    hypothesisIds: ["H-PRIM-1"],
    title: "Miller's test with Bach's explicit witness bound 2·ln²n",
    sourceStatements: [
      { theoremName: "LFunction_eq_zero_re", role: "DirichletLZerosOnLine: for every N ≥ 1 and every χ mod N, zeros with 0 < Re s < 1 have Re s = 1/2. The hypothesis Bach's bound needs, as that hypothesis is standardly stated." },
      { theoremName: "LFunction_ne_zero_of_half_lt_re", role: "DirichletLNonvanishingRightOfHalf: L(χ, s) ≠ 0 for Re s > 1/2 except χ principal at s = 1. The zero-free half-plane form of the same hypothesis." },
      { theoremName: "riemannHypothesis", role: "ζ's zeros (the principal character's L-function in the strip); subsumed by the Dirichlet statements." },
    ],
    priorConditionalResult: {
      statement:
        "Under ERH, every proper subgroup of (Z/nZ)* omits a positive integer < 2·(ln n)²; hence an odd composite n has a strong (Miller) witness a < 2·ln²n (as widely reported for Bach 1990; Miller 1976 gave O(ln²n) with an inexplicit constant).",
      citationId: "bach-1990",
    },
    hypothesisMapping: [
      {
        required: "For the n tested: every zero of L(s, χ) with 0 < Re s < 1 has Re s = 1/2, for the Dirichlet characters χ mod n the explicit-formula argument uses (a non-principal χ trivial on the liar subgroup, and the principal character mod n).",
        providedBy: ["LFunction_eq_zero_re"],
        match: "covers",
        reasoning:
          "DirichletLZerosOnLine quantifies over EVERY modulus N ≥ 1 and EVERY χ : DirichletCharacter ℂ N — principal, imprimitive and primitive — and constrains exactly the zeros in the open strip 0 < Re s < 1. That is at least the standard statement of ERH for characters mod n. For the principal character mod n, L(s, χ₀) = ζ(s)·Π_{p | n}(1 − p^-s); the Euler factors vanish only on Re s = 0, so its strip zeros are ζ's nontrivial zeros, also covered. 'Covers' rather than 'exact' because Bach's own wording has not been read (see open obligations).",
      },
      {
        required: "No zeros with Re s ≥ 1 (and none with 1/2 < Re s < 1).",
        providedBy: ["LFunction_ne_zero_of_half_lt_re"],
        match: "covers",
        reasoning:
          "DirichletLNonvanishingRightOfHalf asserts L(χ, s) ≠ 0 for all Re s > 1/2 except (χ = 1, s = 1), where Mathlib's `χ = 1` is the principal character mod N and s = 1 is its pole (Mathlib assigns a junk value there; excluding it is correct). Nonvanishing on Re s = 1 is in any case classical and unconditional.",
      },
      {
        required: "Zeros on Re s = 0 and at non-positive integers (trivial zeros; the Euler-factor zeros of imprimitive characters on Re s = 0) and the pole at s = 1.",
        providedBy: [],
        match: "not_covered",
        reasoning:
          "Neither formal statement says anything about Re s ≤ 0 (DirichletLZerosOnLine is restricted to the open strip). This matches the standard formulation, where those zeros are trivial and are handled explicitly in the explicit formula rather than assumed away; it is not a gap in the hypothesis, but whether Bach's proof treats them exactly this way is part of the unread-source obligation.",
      },
      {
        required: "If any step of the Miller application used ERH for Dedekind zeta functions or Hecke L-functions of number fields (Bach 1990 also treats such 'related problems').",
        providedBy: [],
        match: "not_covered",
        reasoning:
          "The catalog's scope is Dirichlet L-functions only (P08-T02: a broader ERH/GRH requirement cannot be marked discharged by Dirichlet GRH alone). The subgroup-of-(Z/nZ)* result is expected to need only Dirichlet characters mod n, but that expectation is not verified from the paper. Any Dedekind/Hecke use stays conditional.",
      },
    ],
    notFormalized: [
      "Bach's implication 'ERH for characters mod n ⇒ every proper subgroup of (Z/nZ)* omits some a < 2·ln²n' and the derivation of its constant 2 (natural log) — a published informal theorem, not part of any pinned Lean source.",
      "The lemma that the strong liars of an odd composite n lie in a proper subgroup of (Z/nZ)* (standard: for p² | n, a^(n−1) ≡ 1 mod p² cuts out a proper subgroup since p ∤ n − 1; for squarefree n with ≥ 2 prime factors, with 2^r maximal such that some liar b has b^(d·2^r) ≡ −1, all liars lie in {a : a^(d·2^r) ≡ ±1}, proper by a CRT element ≡ b mod p, ≡ 1 mod q). Proof sketch only, not formalized.",
      "That Mathlib's DirichletCharacter.LFunction agrees with the classical analytic continuation used in Bach's explicit formula (statementStatus 'unreviewed'; elaborated types not exported).",
      "This implementation's base loop and its certified ⌊2·ln²n⌋ (tested, not proved).",
    ],
    effectiveConstants: [
      { name: "witness bound coefficient", value: "2 (bases a < 2·(ln n)², natural log)", status: "unverified citation", note: "As widely reported for Bach 1990; the primary paper could not be retrieved (HTTP 403 on 2026-12-01, here and in the foundation review)." },
      { name: "base range", value: "2..⌊2·ln²n⌋, capped at n − 1", status: "derived-here", note: "⌊2·ln²n⌋ is computed from a certified enclosure whose floor is unambiguous (2·ln²n is transcendental, never an integer), so no base is skipped." },
    ],
    inputOutput: {
      input: "An integer n ≥ 2 (any bit length; cost grows ~b³ modular multiplications for primes).",
      output: "prime | composite, bases tried, modular multiplications, time. 'composite' is always unconditional (a failing base proves it); 'prime' is conditional as stated below.",
      assurance: "conditional-on-GRH-unless-proof: a 'prime' verdict is a proof iff the Dirichlet GRH statement is true and Bach's implication holds as transcribed; when the bound reaches n − 1 the test is exhaustive and unconditional.",
    },
    pseudocode: [
      "if n ∈ {2, 3}: prime; if n even: composite",
      "B ← ⌊2·ln²n⌋ from an outward enclosure, raising precision until ⌊lo⌋ = ⌊hi⌋",
      "write n − 1 = d·2^s, d odd",
      "for a in 2..min(B, n − 1): if not strongProbablePrime(n, a): return composite (witness a)",
      "return prime (conditional; unconditional when min(B, n − 1) = n − 1)",
    ],
    bitComplexity: [
      "Bases ≈ 2·(b·ln 2)² ≈ 0.96·b² for a b-bit prime; each strong test ≈ b modular squarings (plus ≈ b/2 multiplications) of b-bit residues. Total ≈ 1.4·b³ modmuls → O(b³·M(b)) bit operations. b = 128: 15,498–15,743 bases depending on n; measured mean 15,600 bases and median 2.99 million modmuls per prime (P08 development record).",
      "A composite usually stops at a = 2; worst case for composites is a strong pseudoprime to many small bases.",
      "No tables, no preprocessing; memory O(b).",
    ],
    precision: "The only real-number step is ⌊2·ln²n⌋: enclosed at 32 bits first and doubled until its floor is unambiguous (32 bits sufficed for every n tested).",
    correctnessObligation: "Agreement with the exact reference (sieve/trial division), the range-proven sets and Pocklington certificates wherever they answer; any disagreement is a failure (H-PRIM-1).",
    baselines: [
      { name: "Range-proven deterministic sets (first k prime bases below ψ_k, k ≤ 13)", assurance: "proof, unconditional given the published ψ_k computations", note: "Only n < ψ_13 ≈ 3.3·10^24 (≈ 81.5 bits); refuses above. ≤ 13 bases." },
      { name: "Probabilistic Miller–Rabin, k rounds", assurance: "error ≤ 4^-k for a fixed composite n", note: "A different product: not a proof." },
      { name: "Pocklington certificate (constructed primes)", assurance: "proof, unconditional", note: "Feasible only when n − 1 has a known large factor; used for synthetic primes above the exact limit." },
      { name: "AKS / ECPP / APR-CL", assurance: "unconditional proofs", note: "Not implemented. AKS (2004) predates this work: Miller–Bach is not the first deterministic polynomial test." },
    ],
    experimentBudget: "H-PRIM-1: one governed CPU job, baseline-cpu/v1. Development run on 2026-12-01: single thread, ≤ 400 MiB, ≤ 600 s, bands 16..128 bits.",
    implementation: {
      files: ["lib/riemann/research/primality/modular.ts", "lib/riemann/research/primality/methods.ts", "lib/riemann/research/primality/certificates.ts"],
      tests: ["tests/riemann-primality.test.mjs"],
      provider: "scripts/riemann/providers/arith-provider.mjs (hypothesis H-PRIM-1)",
    },
    assessment: [
      "Hypothesis mapping: the catalog's DirichletLZerosOnLine is at least as strong as ERH for characters mod n as standardly stated (all moduli, all characters, open strip), so IF Bach's theorem needs only that, the externally reported proof removes its condition. Two links are not formal: Bach's implication and constant (published, informal, unread here), and the liar-subgroup lemma (standard, sketched).",
      "Cost: Miller–Bach is the most expensive method in every band. Where the range-proven sets apply (n < ψ_13) they give an unconditional proof with ≤ 13 bases versus ≈ 0.96·b² bases. Above ψ_13 its competitors are a probabilistic test (not a proof) or a certificate (a proof, but needing structure or heavy machinery). Its only niche is a deterministic, structure-free verdict above 81 bits whose proof status equals that of the Dirichlet GRH proof plus Bach's theorem.",
      "Relevance to Studio (P08-T07): no Studio path runs primality tests; age/X25519/ChaCha20-Poly1305 do not generate primes. Nothing here is a cipher or factoring result.",
    ],
    decision: "conditional_validated_by_published_implication",
    decisionStatus: "provisional",
    decisionMeans:
      "IF the externally reported LFunction_eq_zero_re is correct (local verification resource_blocked) AND Bach's published informal theorem holds with the constant 2 as transcribed and needs only Dirichlet characters mod n, THEN a 'prime' verdict from this implementation is a proof of primality. The validation is by published implication: formal theorem (reported) + informal published theorem (unread) + standard lemma (sketched).",
    decisionDoesNotMean: [
      "A locally verified result, or a formally verified chain from the Lean statement to the algorithm.",
      "That the constant 2 or the hypothesis wording was checked against Bach's paper.",
      "Faster primality testing: it is the slowest method measured in every band.",
      "The first efficient deterministic primality test (AKS 2004), factoring, or any cipher weakness.",
    ],
    openObligations: [
      "Retrieve and read Bach 1990 (Math. Comp. 55, no. 191, 355–380): record the exact theorem number, its hypothesis wording, whether the subgroup result needs only Dirichlet characters mod n, and the constant with its logarithm base. If the review finds a wider requirement (Dedekind/Hecke) or a different constant, the H-PRIM-1 stopping rule moves this card to constant_unknown or no_algorithm.",
      "Record the precise statement of the liar-subgroup lemma from a primary source.",
      "Qualification: frozen held-out bands through the governed worker.",
    ],
    citations: [
      { id: "catalog-dirichlet-line", text: "THEOREMS record 'LFunction_eq_zero_re' (alias DirichletLZerosOnLine; grh-lean-condensed@72fead10 grh-compact/src/Statements.lean).", status: "catalog" },
      { id: "catalog-dirichlet-halfplane", text: "THEOREMS record 'LFunction_ne_zero_of_half_lt_re' (alias DirichletLNonvanishingRightOfHalf).", status: "catalog" },
      { id: "bach-1990", text: "E. Bach, 'Explicit bounds for primality testing and related problems', Math. Comp. 55 (1990), no. 191, 355–380, DOI 10.1090/S0025-5718-1990-1023756-8 — the theorem bounding the least non-member of a proper subgroup of (Z/nZ)* by 2·ln²n under ERH; theorem number and hypothesis wording NOT read (publisher returned HTTP 403).", status: "unverified citation" },
      { id: "miller-1976", text: "G. L. Miller, 'Riemann's hypothesis and tests for primality', J. Comput. System Sci. 13 (1976) 300–317 (foundation source M8).", status: "unverified citation" },
      { id: "aks-2004", text: "Agrawal, Kayal, Saxena, 'PRIMES is in P', Ann. of Math. 160 (2004) 781–793 (foundation source M9).", status: "unverified citation" },
      { id: "psi-k", text: "ψ_k strong-pseudoprime bounds: Pomerance–Selfridge–Wagstaff 1980 (k ≤ 4), Jaeschke 1993 (k ≤ 8), Jiang–Deng 2014 (k ≤ 11), Sorenson–Webster 2017 (k = 12, 13); values as OEIS A014233. Each value re-checked locally to be composite and to pass its own base set; minimality not re-derived beyond ψ_1.", status: "unverified citation" },
      { id: "rabin-monier", text: "Rabin 1980 (J. Number Theory 12, 128–138) and Monier 1980 (Theoret. Comput. Sci. 12, 97–108): at most φ(n)/4 strong liars for odd composite n > 9.", status: "unverified citation" },
    ],
  },
  // ── P08 follow-on cards (2026-12-01): explicit GRH/RH-conditional bounds as CERTIFIED STOPS for finite searches. ──
  {
    cardId: "CARD-LLS-NQR",
    version: 1,
    createdAt: CREATED,
    phase: "P08",
    hypothesisIds: ["H-NQR-1"],
    title: "A certified stop for the least quadratic non-residue: n(q) < (log q)² under GRH",
    sourceStatements: [
      { theoremName: "LFunction_eq_zero_re", role: "DirichletLZerosOnLine: every zero of every Dirichlet L-function in the open strip has Re s = 1/2 — the hypothesis LLS call GRH, as their §2 uses it (zeros of ξ(s, χ) on Re s = 1/2)." },
      { theoremName: "LFunction_eq_zero_re_of_isPrimitive", role: "The primitive-character form; LLS's lemmas are stated for primitive χ and pass to the inducing character." },
      { theoremName: "riemannHypothesis", role: "ζ (the principal character's L-function), subsumed by the Dirichlet statements." },
    ],
    priorConditionalResult: {
      statement: "Corollary 1.1. Assume GRH. If q ≥ 5 is prime, the least quadratic non-residue (mod q) lies below (log q)².",
      citationId: "lls-2015",
    },
    hypothesisMapping: [
      {
        required: "GRH as LLS use it: for the Dirichlet characters χ (mod q) (via their primitive inducing characters), every nontrivial zero of L(s, χ) — every zero of the completed ξ(s, χ) — has real part 1/2.",
        providedBy: ["LFunction_eq_zero_re", "LFunction_eq_zero_re_of_isPrimitive"],
        match: "covers",
        reasoning:
          "LLS §2: 'letting ρ_χ = 1/2 + iγ_χ denote such a zero (throughout the paper we assume the truth of the GRH)', the zeros of ξ(s, χ) being the nontrivial zeros of L(s, χ) for primitive χ. The catalog's statements constrain every zero with 0 < Re s < 1 of every Dirichlet L-function (and separately of primitive ones), which contains every nontrivial zero. 'Covers', not 'exact': the papers' GRH is informal prose; Mathlib's LFunction is not checked against the classical continuation here (elaborated types not exported).",
      },
      {
        required: "Any L-function beyond Dirichlet L-functions (Dedekind, Hecke).",
        providedBy: [],
        match: "not_covered",
        reasoning: "None is used by Corollary 1.1 as stated (a quadratic character mod a prime is a Dirichlet character); recorded so a wider use elsewhere in the paper is never read as discharged.",
      },
    ],
    notFormalized: [
      "LLS's Theorem 1.1 and Corollary 1.1 (published, informal; read in arXiv:1309.3595v3, not the journal version).",
      "The computer calculation for primes below 3000 that Corollary 1.1 combines with Theorem 1.1 — re-checked here exhaustively (every prime 5 ≤ q ≤ 10^7 in H-NQR-1's development range), not proved.",
      "This implementation's Jacobi search, Euler check and certified comparison (tested, not proved).",
    ],
    effectiveConstants: [
      { name: "bound", value: "(log q)², natural log, strict, q ≥ 5 prime", status: "derived-here", note: "Read verbatim from LLS Corollary 1.1 (arXiv v3); enclosed outward here. Not a catalog statement." },
      { name: "Bach's 2·(log q)² (control)", value: "2·(log q)² for the least prime outside a proper subgroup", status: "unverified citation", note: "LLS's introduction: 'Thus Bach showed, on GRH, that the least prime p that does not lie in H is less than 2(log q)²'. Bach 1990 itself is unread; display ratio only." },
    ],
    inputOutput: {
      input: "A prime q ≥ 5.",
      output: "n(q), the number of symbols evaluated, the certified comparison with (log q)², and the bounded search's stop.",
      assurance: "n(q) itself is exact (Jacobi search, confirmed by Euler's criterion). The stop is certified only if GRH for Dirichlet L-functions holds (externally reported proved) AND LLS's Corollary 1.1 is correct as transcribed.",
    },
    pseudocode: [
      "S ← ⌊lower((log q)²)⌋ from an outward enclosure",
      "for a in 2..S: if (a/q) = −1: return a (certified: the loop cannot run past S under the hypothesis)",
      "return 'no non-residue below the bound' (would refute the transcription or the hypothesis)",
    ],
    bitComplexity: [
      "Search: n(q) − 1 Jacobi symbols, each O(log² q) bit operations; n(q) is a few on average and at most (log q)² under GRH.",
      "Bound: one ln enclosure at 64 bits (≈ tens of µs), once per q — more than the typical search itself.",
    ],
    precision: "64 bits, then 256 and 1024 only when a comparison is undecided (frozen ladder).",
    correctnessObligation: "Every n(q) confirmed by Euler's criterion and certified below (log q)² (H-NQR-1).",
    baselines: [
      { name: "Unbounded search", assurance: "exact n(q); terminates because a non-residue exists below q", note: "Evaluates exactly the same symbols as the bounded search." },
      { name: "Las Vegas random search", assurance: "exact when it stops; expected 2 symbols; no worst case", note: "The practical method when any non-residue will do (e.g. Tonelli–Shanks)." },
      { name: "Unconditional bounds (Burgess-type)", assurance: "unconditional", note: "Not implemented; far weaker (a power of q)." },
    ],
    experimentBudget: "H-NQR-1: one governed CPU job, baseline-cpu/v1.",
    implementation: {
      files: ["lib/riemann/research/consequences/nqr.ts", "lib/riemann/research/consequences/bounds.ts", "lib/riemann/research/consequences/common.ts"],
      tests: ["tests/riemann-consequences.test.mjs"],
      provider: "scripts/riemann/providers/arith-provider.mjs (hypothesis H-NQR-1)",
    },
    assessment: [
      "What the bound buys is a worst case, not speed: it turns 'search until found' into a deterministic polynomial-time procedure whose stop is proved under GRH. The bounded and unbounded searches evaluate the same symbols on every input where the theorem holds.",
      "No Studio path needs a quadratic non-residue. The natural consumer (deterministic modular square roots) is outside the product.",
    ],
    decision: "conditional_validated_by_published_implication",
    decisionStatus: "provisional",
    decisionMeans: "IF the externally reported Dirichlet GRH statements are correct AND LLS Corollary 1.1 holds as read, the bounded search's stop is a proof that a non-residue exists below (log q)².",
    decisionDoesNotMean: [
      "A faster search for a non-residue.",
      "Local verification of the GRH proof or of LLS's argument.",
      "Evidence about GRH from the finite range.",
    ],
    openObligations: [
      "Compare arXiv v3 with the published version (Math. Comp. 84 (2015)) for Corollary 1.1's wording.",
      "Qualification: the frozen held-out bands through the governed worker.",
    ],
    citations: [
      { id: "lls-2015", text: "Y. Lamzouri, X. Li, K. Soundararajan, 'Conditional bounds for the least quadratic non-residue and related problems', Math. Comp. 84 (2015); read in arXiv:1309.3595v3 (8 Dec 2016), PDF sha256 692b7fe38d883cf3503e247b0ebcd0c092c7e7267b06488adb9f40d45095b5a8: Corollary 1.1 and §2's statement of the GRH assumed.", status: "read-in-repository" },
      { id: "bach-1990", text: "E. Bach, 'Explicit bounds for primality testing and related problems', Math. Comp. 55 (1990) 355–380 — only as restated in LLS's introduction.", status: "unverified citation" },
      { id: "catalog-dirichlet-line", text: "THEOREMS record 'LFunction_eq_zero_re' (alias DirichletLZerosOnLine).", status: "catalog" },
    ],
  },
  {
    cardId: "CARD-CMS-GAP",
    version: 1,
    createdAt: CREATED,
    phase: "P08",
    hypothesisIds: ["H-GAP-1"],
    title: "Certified windows for the next prime: (22/25)·√x·log x under RH, and a window derived from the strict Schoenfeld bound",
    sourceStatements: [
      { theoremName: "riemannHypothesis", role: "The hypothesis of Carneiro–Milinovich–Soundararajan's Theorem 5 ('Assume the Riemann hypothesis')." },
      { theoremName: "schoenfeld_strict_bound", role: "The ONLY input of the window h_S(x) derived here: |ψ(x) − x| < √x·log²x/(8π) for real x ≥ 73.2." },
    ],
    priorConditionalResult: {
      statement: "Theorem 5. Assume the Riemann hypothesis. Then, for x ≥ 4, there is always a prime number in the interval [x, x + (22/25)√x log x].",
      citationId: "cms-2019",
    },
    hypothesisMapping: [
      {
        required: "RH for ζ, as CMS use it (the explicit formula over the nontrivial zeros of ζ).",
        providedBy: ["riemannHypothesis"],
        match: "covers",
        reasoning: "The catalog's riemannHypothesis is Mathlib's RiemannHypothesis (nontrivial zeros of riemannZeta on Re s = 1/2, trivial zeros and the pole excluded). 'Covers' at the statement level; Mathlib's definition is not checked against the classical one here.",
      },
      {
        required: "For h_S: the strict bound at every real x ≥ 73.2.",
        providedBy: ["schoenfeld_strict_bound"],
        match: "exact",
        reasoning: "The derivation (bounds.ts, schoenfeldDerivedWindow) uses the catalog statement at x and x + h verbatim and nothing else beyond elementary facts: log p ≤ log(x+h) for p^k ≤ x+h, and the prime powers p^k, k ≥ 2, in (x, x+h] are counted by a per-exponent count of perfect powers.",
      },
    ],
    notFormalized: [
      "CMS Theorem 5 (published, informal; read in arXiv:1708.04122v2).",
      "The derivation of h_S(x) from the Schoenfeld bound (written out in bounds.ts and checked against the next prime for every x in [74, 2000] and a grid to 20,000 in tests, not proved formally).",
      "This implementation's sieve, trial division and certified comparisons (tested, not proved).",
    ],
    effectiveConstants: [
      { name: "CMS window", value: "(22/25)·√x·log x, closed interval [x, x + W], x ≥ 4", status: "derived-here", note: "Read verbatim from CMS Theorem 5 (arXiv v2); not a catalog statement." },
      { name: "h_S(x)", value: "least fixed point of h = ⌈B(x) + B(x+h) + log(x+h)·N(x,h)⌉ from ⌈2B(x)⌉", status: "derived-here", note: "B as in schoenfeld_strict_bound (8π, threshold 73.2)." },
    ],
    inputOutput: {
      input: "An integer x ≥ 4 (h_S: x ≥ 74).",
      output: "W(x) and h_S(x) as certified windows; the exact next prime and its distance; certified comparisons.",
      assurance: "g(x) is exact. A window is a guarantee only if RH holds (externally reported proved) and CMS Theorem 5 is correct as read; h_S additionally needs only the reported schoenfeld_strict_bound and the derivation here.",
    },
    pseudocode: [
      "W ← (22/25)·√x·log x enclosed outward",
      "for n in x, x+1, …, x + ⌊lower(W)⌋: if n is prime: return n (certified to stop inside the window under RH)",
      "h ← ⌈2B(x)⌉; repeat h ← ⌈upper(B(x) + B(x+h) + log(x+h)·N(x,h))⌉ until it stops growing: a prime lies in (x, x+h]",
    ],
    bitComplexity: [
      "Search: g(x) + 1 primality tests (≈ log x on average); window: O(1) interval operations.",
      "Coverage: a segmented sieve over the range — the cost of the control, not of the window.",
    ],
    precision: "64 bits, then 256 and 1024 when undecided.",
    correctnessObligation: "Every gap within W and within h_S at the checkpoints; every consecutive prime pair in the coverage ranges within W at its start (H-GAP-1).",
    baselines: [
      { name: "Plain next-prime search", assurance: "exact", note: "Terminates (Bertrand) and stops at the first prime regardless of any window." },
      { name: "Verified maximal prime gaps (Oliveira e Silva–Herzog–Pardi, cited by CMS)", assurance: "computational", note: "p_{n+1} − p_n < log²p_n for 11 ≤ p_n ≤ 4·10^18, which already implies Theorem 5's conclusion in that range (as CMS note)." },
    ],
    experimentBudget: "H-GAP-1: one governed CPU job, baseline-cpu/v1.",
    implementation: {
      files: ["lib/riemann/research/consequences/gaps.ts", "lib/riemann/research/consequences/bounds.ts", "lib/riemann/research/consequences/common.ts"],
      tests: ["tests/riemann-consequences.test.mjs"],
      provider: "scripts/riemann/providers/arith-provider.mjs (hypothesis H-GAP-1)",
    },
    assessment: [
      "Within every range a computer can test, the conclusion is already known unconditionally from verified prime gaps; the experiment is a transcription and implementation check plus a measurement of slack.",
      "A window bounds the worst case of a next-prime search; it never shortens the search, which stops at the first prime.",
      "h_S is the first consequence in this repository derived from a catalog statement alone; it is wider than CMS's window by roughly a factor log x / 11.",
    ],
    decision: "conditional_validated_by_published_implication",
    decisionStatus: "provisional",
    decisionMeans: "IF RH (reported proved) and CMS Theorem 5 as read hold, W(x) is a proved search window; h_S(x) rests only on the reported strict Schoenfeld bound and the derivation here.",
    decisionDoesNotMean: ["A faster next-prime search.", "Evidence about RH from a finite range.", "Local verification of any proof."],
    openObligations: [
      "Compare arXiv v2 with the published version (Comment. Math. Helv. 94 (2019)) for Theorem 5's wording.",
      "Formalise or independently review the h_S derivation.",
      "Qualification: the frozen held-out sample and coverage through the governed worker.",
    ],
    citations: [
      { id: "cms-2019", text: "E. Carneiro, M. B. Milinovich, K. Soundararajan, 'Fourier optimization and prime gaps', Comment. Math. Helv. 94 (2019) 533–568; read in arXiv:1708.04122v2 (14 Sep 2018), PDF sha256 45b6c7f991831a2dc456c10285206cb17a53ef46c6ae15e43cfa5671554b0dce: Theorem 5 and the remark on (1.15).", status: "read-in-repository" },
      { id: "catalog-schoenfeld", text: "THEOREMS record 'schoenfeld_strict_bound'.", status: "catalog" },
      { id: "ohp-2014", text: "T. Oliveira e Silva, S. Herzog, S. Pardi, verification of maximal prime gaps to 4·10^18 — only as cited by CMS.", status: "unverified citation" },
    ],
  },
  {
    cardId: "CARD-LLS-AP",
    version: 1,
    createdAt: CREATED,
    phase: "P08",
    hypothesisIds: ["H-APR-1"],
    title: "A certified stop for the least prime in an arithmetic progression: P(a, q) ≤ (φ(q)·log q)² under GRH",
    sourceStatements: [
      { theoremName: "LFunction_eq_zero_re", role: "DirichletLZerosOnLine — the GRH LLS assume (zeros of ξ(s, χ) on Re s = 1/2)." },
      { theoremName: "LFunction_eq_zero_re_of_isPrimitive", role: "The primitive-character form LLS's lemmas use." },
    ],
    priorConditionalResult: {
      statement: "Corollary 1.2. Assume GRH. Let q > 3, and let a (mod q) be a reduced residue class. The least prime in the arithmetic progression a (mod q) satisfies P(a, q) ≤ (φ(q) log q)².",
      citationId: "lls-2015",
    },
    hypothesisMapping: [
      {
        required: "GRH for the Dirichlet characters mod q (via primitive inducing characters).",
        providedBy: ["LFunction_eq_zero_re", "LFunction_eq_zero_re_of_isPrimitive"],
        match: "covers",
        reasoning: "As for CARD-LLS-NQR: the catalog constrains every strip zero of every Dirichlet L-function. Corollary 1.2 uses the trivial subgroup H = {1}, all characters mod q.",
      },
    ],
    notFormalized: [
      "LLS Theorem 1.4 and Corollary 1.2 (published, informal; arXiv:1309.3595v3).",
      "LLS's computer check of Corollary 1.2 for q ≤ 20000 (§4.3) — partly re-checked here (every q ≤ 1000, every class), not proved.",
      "This implementation (tested, not proved).",
    ],
    effectiveConstants: [
      { name: "bound", value: "(φ(q)·log q)², natural log, q > 3, gcd(a, q) = 1", status: "derived-here", note: "Read verbatim from LLS Corollary 1.2 (arXiv v3)." },
      { name: "Bach–Sorenson 2·(q·log q)² (control)", value: "P(a, q) ≤ 2(q log q)²", status: "unverified citation", note: "As restated in LLS (1.2); the 1996 paper is unread. Display ratio only." },
    ],
    inputOutput: {
      input: "A modulus q > 3 and a reduced residue a.",
      output: "P(a, q), the candidates examined, the certified comparison, and how many candidates the bound permits.",
      assurance: "P(a, q) is exact. The stop is certified only under GRH (reported proved) and LLS Corollary 1.2 as read.",
    },
    pseudocode: [
      "S ← ⌊lower((φ(q)·log q)²)⌋",
      "for n = a, a + q, … ≤ S: if n is prime: return n",
      "return 'no prime below the bound' (would refute the transcription or the hypothesis)",
    ],
    bitComplexity: [
      "Search: ≈ (φ(q)/q)·log P candidates on average, each an exact primality test.",
      "The bound permits ≈ φ(q)²·log²q / q candidates — orders of magnitude more than are examined.",
    ],
    precision: "64 bits, then 256 and 1024 when undecided.",
    correctnessObligation: "Every P(a, q) prime, ≡ a (mod q), and certified ≤ (φ(q)·log q)² (H-APR-1).",
    baselines: [
      { name: "Unbounded progression search", assurance: "exact; terminates by Dirichlet's theorem", note: "Examines the same candidates as the bounded search." },
      { name: "Linnik-type unconditional bounds", assurance: "unconditional", note: "Not implemented; P(a, q) ≪ q^L with L ≈ 5 (as cited by LLS)." },
    ],
    experimentBudget: "H-APR-1: one governed CPU job, baseline-cpu/v1.",
    implementation: {
      files: ["lib/riemann/research/consequences/apr.ts", "lib/riemann/research/consequences/bounds.ts", "lib/riemann/research/consequences/common.ts"],
      tests: ["tests/riemann-consequences.test.mjs"],
      provider: "scripts/riemann/providers/arith-provider.mjs (hypothesis H-APR-1)",
    },
    assessment: [
      "The bound turns 'search until found' into a proved worst case, which matters for a deterministic procedure (e.g. choosing an NTT-friendly prime p ≡ 1 mod 2^k); it never shortens the search.",
      "No Studio path searches for primes in progressions.",
    ],
    decision: "conditional_validated_by_published_implication",
    decisionStatus: "provisional",
    decisionMeans: "IF the externally reported Dirichlet GRH statements are correct AND LLS Corollary 1.2 holds as read, the bounded search's stop is a proof that a prime ≡ a (mod q) exists below the bound.",
    decisionDoesNotMean: ["A faster search.", "Local verification of any proof.", "Evidence about GRH from the finite range."],
    openObligations: [
      "Compare arXiv v3 with the published version for Corollary 1.2's wording.",
      "Qualification: the frozen held-out moduli through the governed worker.",
    ],
    citations: [
      { id: "lls-2015", text: "Lamzouri–Li–Soundararajan, Math. Comp. 84 (2015); read in arXiv:1309.3595v3, PDF sha256 692b7fe38d883cf3503e247b0ebcd0c092c7e7267b06488adb9f40d45095b5a8: Corollary 1.2, §4.3.", status: "read-in-repository" },
      { id: "bach-sorenson-1996", text: "E. Bach, J. Sorenson, 'Explicit bounds for primes in residue classes', Math. Comp. 65 (1996) — only as restated in LLS (1.1)–(1.2).", status: "unverified citation" },
      { id: "catalog-dirichlet-line", text: "THEOREMS record 'LFunction_eq_zero_re'.", status: "catalog" },
    ],
  },
];

export function card(id: string): AlgorithmCard | null {
  return CARDS.find((c) => c.cardId === id) ?? null;
}
