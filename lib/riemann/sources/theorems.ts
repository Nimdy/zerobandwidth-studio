/**
 * Exact theorem catalog (P00-T03, MATH-002). Pure data, browser-safe.
 *
 * `statementSource` is the declaration's SOURCE TEXT as it appears in the pinned revision's Statements.lean /
 * Challenge.lean (read 2026-12-01). It is not the fully elaborated type: `elaboratedType` stays null until a local
 * Stage C/E run exports it (00 §3 MATH-004). Scope is RH and GRH for DIRICHLET L-functions only — never arbitrary
 * L-functions. External and local verification are separate fields and never derive from each other.
 *
 * One record is not a Lean declaration (2026-12-03): Theorem T of H-CRYPTO-2 / H-ZK-4, an elementary lemma about class
 * groups of Z[√−p] proved on paper in this repository's results document. Its `statementSource` is the statement as
 * that document writes it, it is NOT formalized in Lean, and no checker has seen it (externalVerification "none",
 * localVerification "not_run").
 *
 * Three more paper statements were added on 2026-12-03 (programme closure), about hash-chain one-time-signature
 * encodings, from docs/riemann/research/theorem-L/: Theorem L, which is CREDITED to PR #17 of the public repository
 * MuncleUscles/post-quantum-signatures (merged 2026-11-28) and is not this project's, and Theorems G and N, which this
 * project proved and which are stronger forms of statements in that note. None is formalized in Lean or checked by a
 * proof checker, none is externally peer-reviewed, and none is about RH, GRH or any L-function. Each carries its own
 * `paperClassification`, the words the views show for it.
 */

import type { ExternalVerification, LocalVerification, StatementStatus } from "./registry.ts";

export interface TheoremRecord {
  name: string;
  /** Prop alias the theorem proves, when the statement goes through one. */
  alias: string | null;
  statementSource: string;
  /** Where the alias/statement text was read: sourceId + path. */
  statementLocation: ReadonlyArray<{ sourceId: string; path: string }>;
  elaboratedType: null;
  /**
   * "csidh-class-groups": Theorem T (H-ZK-4), a statement about class groups of Z[√−p], nothing about L-functions.
   * "hash-chain-encodings": Theorems L, G and N (2026-12-03), statements about the verification cost of hash-chain
   * one-time-signature encodings, nothing about L-functions.
   */
  scope: "riemann-zeta" | "dirichlet-l-functions" | "primitive-dirichlet-l-functions" | "chebyshev-psi" | "csidh-class-groups" | "hash-chain-encodings";
  /** Plain statement, including every exception the formal text carries. */
  plainStatement: string;
  exceptions: readonly string[];
  /** What this statement is NOT. */
  notThis: readonly string[];
  permittedAxiomsReported: readonly string[];
  statementStatus: StatementStatus;
  externalVerification: ExternalVerification;
  externalVerificationScope: string;
  localVerification: LocalVerification;
  /** What a non-"not_run" local verification covered, in words (P00-T04); absent when nothing local ran. */
  localVerificationScope?: string;
  /**
   * A paper statement's attribution and review status in the views' words (2026-12-03): `label` is the badge, `detail`
   * the plain reading, `tested` what a computation did with it. Absent for the formal statements, and for Theorem T,
   * whose words the views carry themselves.
   */
  paperClassification?: { readonly label: string; readonly detail: string; readonly tested: string };
}

/** Statements proved on paper rather than in Lean: no proof checker has seen them. */
export const PAPER_PROOF_SCOPES: ReadonlySet<TheoremRecord["scope"]> = new Set<TheoremRecord["scope"]>(["csidh-class-groups", "hash-chain-encodings"]);

export function isPaperProof(record: TheoremRecord): boolean {
  return PAPER_PROOF_SCOPES.has(record.scope);
}

const THEOREM_L_SOURCES = {
  pr17: "pqsig-pr17-note@150bce99",
  manuscript: "theorem-l-manuscript@81209dfd",
  review: "theorem-l-review@f328e01e",
} as const;
const THEOREM_L_COMMON_NOT = "Not formalized in Lean and not checked by any proof checker; not externally peer-reviewed; not about RH, GRH or any L-function.";
const THEOREM_L_SCOPE_NOT = "One generic, single-instance attack: nothing about multi-instance (XMSS, SLH-DSA hypertree) security, and no measured implementation.";

const RH_SOURCES = [
  { sourceId: "rh-community-original@40e56bab", path: "src/Statements.lean, src/Main.lean" },
  { sourceId: "grh-lean-condensed@72fead10", path: "grh-compact/src/Statements.lean, grh-compact/Challenge.lean" },
] as const;

const AXIOMS = ["propext", "Quot.sound", "Classical.choice"] as const;
/**
 * P00-T04 (2026-12-01/02): what the "partial" of the five entry points covers. It is the project's DEVELOPMENT RECORD
 * on its DGX Spark (lean-results.ts RECORDED_LEAN_CHECKS), never a statement about another installation: the Evidence
 * view labels it so, and derives this installation's own local state from its own verified runs.
 */
const LOCAL_EXPORT_SCOPE =
  "locally checked published export on the project's DGX Spark: compact-solution.ndjson.zst (decompressed sha256 ab7b4223…) accepted by all five bundled checkers — con-ron --verified and con-leche --verified (204,583 declarations each; governed runs 9c7d95d0, 0c2800d1; 2026-12-01), leanchecker, lean4lean and nanoda with only propext, Classical.choice and Quot.sound permitted (runs 187fad56, eb748f22, ec11d2cb; 2026-12-02); export declares only those three axioms. Not a source rebuild; not evidence that the export came from grh-lean@72fead10.";
const EXT_SCOPE =
  "Reported by the publishers' Comparator runs (comparator.json, permitted axioms as listed). Original and condensed editions are separate evidence environments; equality of the underlying Mathlib definitions between mathlib 0df444a3 and 56a00585 is not established.";

export const THEOREMS: readonly TheoremRecord[] = [
  {
    name: "riemannHypothesis",
    alias: "RiemannHypothesis",
    statementSource: "theorem riemannHypothesis : RiemannHypothesis",
    statementLocation: RH_SOURCES,
    elaboratedType: null,
    scope: "riemann-zeta",
    plainStatement: "Mathlib's own `RiemannHypothesis` proposition: every nontrivial zero of the Riemann zeta function has real part 1/2.",
    exceptions: ["Exactly as Mathlib's RiemannHypothesis definition at the pinned Mathlib revision states them (trivial zeros and the pole excluded there)."],
    notThis: ["Not GRH for arbitrary L-functions.", "Not an algorithm, a bound or an exact prime count."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: EXT_SCOPE,
    localVerification: "partial",
    localVerificationScope: LOCAL_EXPORT_SCOPE,
  },
  {
    name: "riemannZeta_eq_zero_re",
    alias: "RiemannZetaZerosOnLine",
    statementSource:
      "def RiemannZetaZerosOnLine : Prop :=\n  ∀ s : ℂ, riemannZeta s = 0 → (¬∃ n : ℕ, s = -2 * ((n : ℂ) + 1)) → s ≠ 1 → s.re = 1 / 2",
    statementLocation: RH_SOURCES,
    elaboratedType: null,
    scope: "riemann-zeta",
    plainStatement: "Every zero s of ζ that is not a trivial zero −2(n+1) and is not s = 1 has Re(s) = 1/2.",
    exceptions: ["Trivial zeros s = −2, −4, −6, … (s = −2(n+1), n ∈ ℕ).", "s = 1 (Mathlib's riemannZeta takes a junk value at the pole)."],
    notThis: ["Not a statement about any L-function other than ζ."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: EXT_SCOPE,
    localVerification: "partial",
    localVerificationScope: LOCAL_EXPORT_SCOPE,
  },
  {
    name: "LFunction_ne_zero_of_half_lt_re",
    alias: "DirichletLNonvanishingRightOfHalf",
    statementSource:
      "def DirichletLNonvanishingRightOfHalf : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N) (s : ℂ),\n    1 / 2 < s.re → (χ ≠ 1 ∨ s ≠ 1) → DirichletCharacter.LFunction χ s ≠ 0",
    statementLocation: RH_SOURCES,
    elaboratedType: null,
    scope: "dirichlet-l-functions",
    plainStatement: "For every modulus N ≥ 1 and every complex Dirichlet character χ mod N, L(χ, s) ≠ 0 whenever Re(s) > 1/2, except the principal character at s = 1.",
    exceptions: ["χ = 1 (principal) together with s = 1 is excluded."],
    notThis: ["Dirichlet L-functions only — not Dedekind, Hecke, automorphic or arbitrary L-functions."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: EXT_SCOPE,
    localVerification: "partial",
    localVerificationScope: LOCAL_EXPORT_SCOPE,
  },
  {
    name: "LFunction_eq_zero_re",
    alias: "DirichletLZerosOnLine",
    statementSource:
      "def DirichletLZerosOnLine : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N) (s : ℂ),\n    0 < s.re → s.re < 1 → DirichletCharacter.LFunction χ s = 0 → s.re = 1 / 2",
    statementLocation: RH_SOURCES,
    elaboratedType: null,
    scope: "dirichlet-l-functions",
    plainStatement: "For every Dirichlet character χ mod N ≥ 1, every zero of L(χ, s) inside the open strip 0 < Re(s) < 1 has Re(s) = 1/2.",
    exceptions: ["Only zeros with 0 < Re(s) < 1 are constrained (zeros outside the open strip are not addressed by this statement)."],
    notThis: ["Dirichlet L-functions only."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: EXT_SCOPE,
    localVerification: "partial",
    localVerificationScope: LOCAL_EXPORT_SCOPE,
  },
  {
    name: "LFunction_eq_zero_re_of_isPrimitive",
    alias: "PrimitiveDirichletLZerosOnLine",
    statementSource:
      "def PrimitiveDirichletLZerosOnLine : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N), χ.IsPrimitive →\n    ∀ s : ℂ, 0 < s.re → s.re < 1 → DirichletCharacter.LFunction χ s = 0 → s.re = 1 / 2",
    statementLocation: RH_SOURCES,
    elaboratedType: null,
    scope: "primitive-dirichlet-l-functions",
    plainStatement: "The same critical-strip statement specialised to primitive Dirichlet characters.",
    exceptions: ["Primitive characters only; zeros in the open strip 0 < Re(s) < 1 only."],
    notThis: ["Dirichlet L-functions only."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: EXT_SCOPE,
    localVerification: "partial",
    localVerificationScope: LOCAL_EXPORT_SCOPE,
  },
  {
    name: "schoenfeld_strict_bound_iff_riemannHypothesis",
    alias: null,
    statementSource:
      "theorem schoenfeld_strict_bound_iff_riemannHypothesis :\n    (∀ x : ℝ, 73.2 ≤ x → |Chebyshev.psi x - x| < Real.sqrt x * Real.log x ^ 2 / (8 * Real.pi)) ↔\n      RiemannHypothesis",
    statementLocation: [{ sourceId: "schoenfeld-rh-lean@0e52d7b1", path: "Challenge.lean, Solution.lean" }],
    elaboratedType: null,
    scope: "chebyshev-psi",
    plainStatement: "The strict Schoenfeld bound |ψ(x) − x| < √x · log²x / (8π) for all real x ≥ 73.2 holds if and only if RH holds.",
    exceptions: ["x ≥ 73.2 only (the threshold is Schoenfeld's and is not sharp)."],
    notThis: [
      "An equivalence, not the bound by itself: the unconditional bound needs this composed with a proof of RiemannHypothesis.",
      "A bound on ψ(x), not an exact prime count, not a faster algorithm and not a cipher.",
    ],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: "Reported by the repository's VERIFY.md / MIT condensed report (lake comparator --paranoid). Not observed locally.",
    localVerification: "resource_blocked",
  },
  {
    name: "schoenfeld_strict_bound",
    alias: null,
    // Licence (owner decision D11, 2026-12-06): the end-to-end project's challenge file carries no licence, so its
    // declaration line is not quoted; the proposition is quoted verbatim from the Apache-2.0 equivalence's left side.
    statementSource:
      "∀ x : ℝ, 73.2 ≤ x → |Chebyshev.psi x - x| < Real.sqrt x * Real.log x ^ 2 / (8 * Real.pi)",
    statementLocation: [
      { sourceId: "schoenfeld-rh-lean@0e52d7b1", path: "Challenge.lean (left side of schoenfeld_strict_bound_iff_riemannHypothesis)" },
    ],
    elaboratedType: null,
    scope: "chebyshev-psi",
    plainStatement: "The unconditional strict Schoenfeld bound, proved in the separately published end-to-end project from the equivalence and the compact edition's riemannHypothesis.",
    exceptions: ["x ≥ 73.2 only."],
    notThis: ["A bound on ψ(x), not an exact prime count, a faster algorithm or a cipher."],
    permittedAxiomsReported: AXIOMS,
    statementStatus: "unreviewed",
    externalVerification: "reported",
    externalVerificationScope: "MIT condensed page: lake comparator --paranoid exit 0, 2026-11-26 19:51:20 UTC (archive not acquired here).",
    localVerification: "resource_blocked",
    localVerificationScope: "No export of the end-to-end project is published; its judge rebuilds the source under bubblewrap, which the Spark blocks (archive acquired and read, 2026-12-01).",
  },
  {
    // H-CRYPTO-2 / H-ZK-4 (2026-12-03): proved on paper in the results document; not a Lean declaration.
    name: "theorem_T_principal_key_difference",
    alias: null,
    statementSource:
      "Setting: p > 3 prime, p ≡ 3 (mod 4); O = Z[π], π = √−p (discriminant −4p, conductor 2); ℓ_1, …, ℓ_n distinct odd primes dividing p + 1; l_i = (ℓ_i, π − 1).\nFor v ∈ Zⁿ ∖ {0}: k = min_{v_i≠0} ν₂(v_i), u = v/2^k, N(u) = ∏ ℓ_i^{|u_i|}.\nTheorem T. If [∏ l_i^{v_i}] = 1 in cl(O), then N(u) ≥ p + 4.\nCorollary (certificate). If W(K) = max_{e≠e′∈K} N(u(e − e′)) < p + 4, the floor curves [∏ l_i^{e_i}]·E₀, e ∈ K, are pairwise non-isomorphic over F_p.",
    statementLocation: [
      { sourceId: "h-crypto-2-h-zk-4-results@87081eb2", path: "docs/riemann/research/H-CRYPTO-2-H-ZK-4-results-2026-12-03.md §1 (statement, proof and corollary, as first recorded)" },
      { sourceId: "h-crypto-2-theorem-t-note@99a9db92", path: "docs/riemann/research/H-CRYPTO-2-theorem-T-note-2026-12-03.md (the proof as revised after review, §8 verification and novelty)" },
    ],
    elaboratedType: null,
    scope: "csidh-class-groups",
    plainStatement: "In the class group of Z[√−p], a nonzero difference of two CSIDH-style secret exponent vectors can be principal only if its normalised norm N(u) is at least p + 4; so when every difference of a key set stays below p + 4, distinct keys give distinct public curves.",
    exceptions: [
      "Only p > 3 prime with p ≡ 3 (mod 4), and only keyed primes that are distinct odd divisors of p + 1.",
      "The step from distinct floor curves to distinct public-key encodings is cited, not proved here: CSIDH Prop. 8 (p ≡ 3 mod 8) and Castryck–Decru CSURF Prop. 3 (p ≡ 7 mod 8).",
    ],
    notThis: [
      "A sufficient condition only: a set that is not certified may still be injective, and only CSIDH-512's collisions are proved (Onuki–Takagi).",
      "Nothing about the distribution of keys over cl(O), the hardness of the class-group action, or quantum attacks; not a post-quantum security claim.",
      "Not formalized in Lean and not checked by any proof checker; not about RH, GRH or any L-function.",
      "Every keyed prime must be odd: key spaces that use the ideal above 2 or 2-isogenies are outside its scope.",
    ],
    permittedAxiomsReported: [],
    statementStatus: "unreviewed",
    externalVerification: "none",
    externalVerificationScope: "Classification: internally proved · independently ai-reviewed · novelty unconfirmed. Distinguish: the mathematical ingredients are published (cited below); the multi-prime, 2-adic formulation is ours; its application to published parameter sets is ours; one independent AI-agent review; computational tests of its consequences; NO formal verification (no Lean); NO external mathematical peer review. No external party has checked this proof. Independent AI-agent review (2026-12-03, docs/riemann/research/H-CRYPTO-2-theorem-T-review-2026-12-03.md, by a reviewer agent that did not share the derivation): correct, no counterexample, and the bound is attained with equality at p = 23, ℓ = 3 ((2 + √−23) has norm 27 = p + 4). Novelty: every ingredient is published in some form (closest prior art Hedayat–Arpin–Scheidler 2025 for one prime, Onuki–Aikawa–Takagi 2020); the multi-prime certificate and its application to deployed parameter sets were not found. The H-ZK-4 run (qual-80e1f2d8, offline on the DGX Spark) tested its consequences: 210 certified toy sets have no collision and none of 332,916,805 colliding toy pairs has N(u) < p + 4. A review and a test are not a formal proof check.",
    localVerification: "not_run",
  },
  {
    // Programme closure (2026-12-03): CREDITED, not ours. PR #17 of MuncleUscles/post-quantum-signatures states and
    // proves it as Theorem 2; this project derived it independently and later (discovery round 2) and found the note
    // during its prior-art search. docs/riemann/research/theorem-L/PR17-COMPARISON.md §3.1: SAME.
    name: "theorem_L_incomparable_encoding_floor",
    alias: null,
    statementSource:
      "Setting: P a product of v chains of arbitrary lengths with rank (layer) sizes ℓ_d; an encoding f whose output distribution p is supported on an antichain of P (any strictly incomparable encoding), with layer masses p_d; g_d = ℓ_d^{−1/2}, ĝ its piecewise-linear interpolation, D*_P(b) = min{x : ĝ(x) ≤ 2^{−b/2}}, d*_P(b) = min{d : ℓ_d ≥ 2^b}.\nLemma 5.1 [first stated in PQS17, Thm 2]. Σ_x p(x)² ≥ (Σ_d p_d ℓ_d^{−1/2})².\nTheorem 5.2 (Theorem L). If µ_ℓ2(f) ≤ 2^{−b} with 2^b ≤ max_d ℓ_d, then E[layer(f(m, r))] ≥ D*_P(b) ≥ D*_v(b), and d*_P(b) − 1 < D*_P(b) ≤ d*_P(b): no incomparable encoding beats the best single layer by one hash or more.",
    statementLocation: [
      { sourceId: THEOREM_L_SOURCES.pr17, path: "research/notes/average-cost-dominance-security-limits.md §3, Theorem 2 (the first statement, with proof)" },
      { sourceId: THEOREM_L_SOURCES.manuscript, path: "docs/riemann/research/theorem-L/MANUSCRIPT.md §5 (Lemma 5.1, Theorem 5.2) and PR17-COMPARISON.md §3.1" },
      { sourceId: THEOREM_L_SOURCES.review, path: "docs/riemann/research/theorem-L/REVIEW-independent.md (the independent review of this project's derivation)" },
    ],
    elaboratedType: null,
    scope: "hash-chain-encodings",
    plainStatement: "For a hash-chain one-time-signature encoding whose codewords are pairwise incomparable, the expected verification cost is at least an explicit floor set by its collision metric, so no such encoding beats the best single layer by one hash or more. First stated and proved in PR #17 of MuncleUscles/post-quantum-signatures (merged 2026-11-28): credited there, not ours.",
    exceptions: [
      "Antichain (strictly incomparable) supports only: codes that are not antichains can beat the floor (certified counterexamples in small products, MANUSCRIPT.md §9.1).",
      "G = 1 (no grinding or aborts; Theorem G covers G > 1), with the collision metric µ_ℓ2 as a necessary condition, as strong as KKW25 Theorem 1.",
    ],
    notThis: [
      "Not ours: the inequality and the floor are [PQS17, Thm 2], an unrefereed note that says it is not Lean-checked. Priority is not claimed.",
      "Ours around it (MANUSCRIPT.md §1.2, PR17-COMPARISON.md §4): the observation that it answers the open problem of KKW25 §1.2 in KKW's own model, the proof that the floor dominates KKW25 Theorem 1, the w-cap finding in KKW's published script, and the non-antichain counterexamples.",
      "Not a new encoding and no prototype: published TSL is already within one hash of the floor (CONSTRUCTIVE-ASSESSMENT.md).",
      THEOREM_L_SCOPE_NOT,
      THEOREM_L_COMMON_NOT,
    ],
    permittedAxiomsReported: [],
    statementStatus: "unreviewed",
    externalVerification: "none",
    externalVerificationScope: "Classification: credited to PR #17 of MuncleUscles/post-quantum-signatures · independently ai-reviewed here · priority not claimed. The note (by Amarudinn; merge commit 150bce99, head 9f7f226d, 2026-11-28; research/notes/average-cost-dominance-security-limits.md, Theorem 2) states the same inequality, hypotheses and floor formula with a proof; it is unrefereed and not Lean-checked. This project's derivation was independent and later (discovery round 2, 2026-12-03). Independent AI-agent review of that derivation (2026-12-03, docs/riemann/research/theorem-L/REVIEW-independent.md, by a reviewer agent mandated to try to break the claim): correct with three small repairs (an inequality in step 1, convexity on the whole rank range, a pinned LYM citation), and no counterexample among strictly incomparable codes (every antichain of 12 small products checked exhaustively, including all 7,828,354 antichains of B6). NO formal verification (no Lean); NO external mathematical peer review. A review is not a formal proof check.",
    localVerification: "not_run",
    paperClassification: {
      label: "Credited to PR #17 of post-quantum-signatures · Independently AI-reviewed · Priority not claimed",
      detail: "This inequality was first stated, with a proof, in an unrefereed public note: PR #17 of the GitHub repository MuncleUscles/post-quantum-signatures, merged on 2026-11-28. This project derived it independently a few days later and credits it there. One independent AI reviewer agent checked this project's proof and found it correct after three small repairs. No external mathematician and no proof checker has checked it. What this project adds around it is the link to the open problem of Khovratovich–Kudinov–Wagner (CRYPTO 2025), the proof that the floor dominates their Theorem 1, and the counterexamples for codes that are not antichains.",
      tested: "It is a proof on paper, not a formal statement. This Lab runs no computation for it; its tables were computed offline on the DGX Spark by the scripts in docs/riemann/research/theorem-L/scripts/.",
    },
  },
  {
    // Programme closure (2026-12-03): ours. PR17-COMPARISON.md §3.2: WEAKER IN THE NOTE (the note's target-sum retry
    // identity is the equality instance for one signer).
    name: "theorem_G_grinding_floor",
    alias: null,
    statementSource:
      "Model (MANUSCRIPT.md §8.1): a signer makes N random-oracle queries on fresh inputs with E[N] = G, stops adaptively and outputs one of the images it obtained; p is its output distribution, q the per-query image distribution, ε₁ the generic attack's per-query success.\nLemma 8.1 (Wald). p(x) ≤ G·q(x) for every x.\nTheorem 8.2 (Theorem G). ε₁ ≥ µ_ℓ2(p)/G ≥ (Σ_d p_d ℓ_d^{−1/2})²/G. Hence, if ε₁ ≤ 2^{−κ}, then E_p[layer] ≥ D*_P(κ − log₂ G) ≥ D*_v(κ − log₂ G). Equality in the first inequality holds iff q = p/G on supp(p) (rejection sampling); the bound is attained to within one hash by an unranking map with rejection.",
    statementLocation: [
      { sourceId: THEOREM_L_SOURCES.manuscript, path: "docs/riemann/research/theorem-L/MANUSCRIPT.md §8 (Lemma 8.1, Theorem 8.2) and PR17-COMPARISON.md §3.2" },
      { sourceId: THEOREM_L_SOURCES.review, path: "docs/riemann/research/theorem-L/REVIEW-independent.md §1.2 (the Wald inequality, as the review's repair of an identity)" },
    ],
    elaboratedType: null,
    scope: "hash-chain-encodings",
    plainStatement: "With grinding or aborts (a signer that makes G random-oracle queries in expectation and keeps one result), the floor of Theorem L moves by exactly log₂ G bits of security, for every fresh-query signer strategy. PR #17's target-sum retry identity is its equality instance for one signer; the inequality for every other signer and the floor under grinding are this project's.",
    exceptions: [
      "Fresh, independent oracle answers only: if the signer may re-query an input, or the hash is not a random oracle, Lemma 8.1 can fail.",
      "E[N] finite (otherwise the statement is vacuous); antichain supports, as in Theorem L.",
    ],
    notThis: [
      "Not a new encoding or a measured implementation.",
      THEOREM_L_SCOPE_NOT,
      THEOREM_L_COMMON_NOT,
    ],
    permittedAxiomsReported: [],
    statementStatus: "unreviewed",
    externalVerification: "none",
    externalVerificationScope: "Classification: internally proved · key inequality independently ai-reviewed · stronger than PR #17's retry identity. The key inequality ε₁ ≥ µ_ℓ2/G (Wald) was derived by the independent AI-agent review as its repair of the round-2 identity ε₁ = µ_ℓ2/G, which it showed false for selection signers (REVIEW-independent.md §1.2). Theorem G as stated in the manuscript (the floor, the equality condition, attainment within one hash) was written after that review and was not reviewed again. Against PR #17 (PR17-COMPARISON.md §3.2, WEAKER IN THE NOTE): the note's target-sum retry identity log₂T_r + λ_d = Σ log₂ w_i is the equality instance for plain target sum; it states no inequality for other signers, no Wald argument and no floor under grinding. NO formal verification (no Lean); NO external mathematical peer review.",
    localVerification: "not_run",
    paperClassification: {
      label: "Internally proved · Key inequality independently AI-reviewed · Stronger than PR #17's retry identity",
      detail: "Proved in this project's manuscript. Its key step, that a grinding signer can only help the forger in proportion to its expected number of oracle calls, was derived by the independent AI reviewer when it found that the earlier identity fails for signers that pick the best of several tries. The theorem as finally stated was written after that review and has not been reviewed again. The public note PR #17 has only the special case for plain target sum. No external mathematician and no proof checker has checked it.",
      tested: "It is a proof on paper, not a formal statement. This Lab runs no computation for it; its grinding rows were computed offline on the DGX Spark (MANUSCRIPT.md §10.3).",
    },
  },
  {
    // Programme closure (2026-12-03): ours, written after the independent review and NOT independently reviewed.
    // PR17-COMPARISON.md §3.3: WEAKER IN THE NOTE (implies the note's Thm 3A(1), stronger than its Thm 3A(2)).
    name: "theorem_N_nonantichain_floor",
    alias: null,
    statementSource:
      "Setting: P a graded poset with a normalized chain measure (any product of chains), rank sizes ℓ_d, g_d = ℓ_d^{−1/2}; µ_dom(p) = Σ_y p(y)·p({x : x ⪯ y}), the dominance metric.\nTheorem 9.1 (Theorem N). For every probability distribution p on P: 2·µ_dom(p) ≥ (Σ_x p(x) ℓ_{r(x)}^{−1/2})² + Σ_x p(x)² ≥ (Σ_d p_d g_d)² + Σ_d p_d² g_d².\nCorollary 9.2. If µ_dom(p) ≤ 2^{−b}, then E_p[layer] ≥ D**_P(b), with D*_P(b − 1) ≤ D**_P(b) ≤ D*_P(b): leaving the antichain class gains less than one bit of security in expected cost.",
    statementLocation: [
      { sourceId: THEOREM_L_SOURCES.manuscript, path: "docs/riemann/research/theorem-L/MANUSCRIPT.md §9.2 (Theorem 9.1, Corollary 9.2) and PR17-COMPARISON.md §3.3" },
    ],
    elaboratedType: null,
    scope: "hash-chain-encodings",
    plainStatement: "For every hash-chain encoding, incomparable or not, the dominance metric bounds the expected verification cost from below, so giving up incomparability gains less than one bit of security in expectation (at KKW's parameters, 0.11 to 10.0 hashes of room). It implies PR #17's worst-case one-bit cap (its Thm 3A(1), credited there) with the same constants, and is stronger than its expected-cost bound (Thm 3A(2)) at every point compared.",
    exceptions: [
      "A bound, not a construction: no code that is not an antichain is known to beat the antichain floor at any cryptographic size; whether one does at v ≥ 25 and b ≥ 128 is open.",
      "The one-bit constant is sharp only for v = 1 (a single chain).",
    ],
    notThis: [
      "Not a construction: the codes that beat the antichain floor were found only in small products (v ≤ 5), none at v ≥ 6.",
      THEOREM_L_SCOPE_NOT,
      THEOREM_L_COMMON_NOT,
    ],
    permittedAxiomsReported: [],
    statementStatus: "unreviewed",
    externalVerification: "none",
    externalVerificationScope: "Classification: internally proved · not independently reviewed · stronger than PR #17's Thm 3A. Theorem N was written after the independent AI-agent review, which had shown only that the antichain floor fails for non-antichain codes (REVIEW-independent.md §3.3); no reviewer has checked its proof. Its inequality held for every certified code of MANUSCRIPT.md §9.1 and §9.5 (14 certified counterexamples, exact rationals: scripts thmL_nonantichain.py and thmL_extras.py), and D** was computed by an exact KKT solver (thmL_tables.py), on the DGX Spark; a computation is not a check of the proof. Against PR #17 (PR17-COMPARISON.md §3.3, WEAKER IN THE NOTE): Theorem N implies the note's Thm 3A(1) with the same constants and beats its Thm 3A(2) by 0.14 to 21.6 hashes where compared; only Theorem N gives a one-bit guarantee in expectation. NO formal verification (no Lean); NO external mathematical peer review.",
    localVerification: "not_run",
    paperClassification: {
      label: "Internally proved · Not independently reviewed · Stronger than PR #17's Thm 3A",
      detail: "Proved in this project's manuscript after the independent review, so no reviewer has checked it; no external mathematician and no proof checker has either. It bounds how much a code can gain by giving up incomparability: less than one bit of security in expectation. Its worst-case form is in the public note PR #17 (credited there); its expected-cost form is stronger than the note's.",
      tested: "It is a proof on paper, not a formal statement. This Lab runs no computation for it; its inequality was checked offline on the DGX Spark against 14 exactly certified counterexample codes, which is evidence, not a check of the proof.",
    },
  },
];
