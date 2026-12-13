/**
 * INDEX OF COMPUTATIONALLY RELEVANT DECLARATIONS (P00-T05, MATH-006 first slice). Pure data, browser-safe.
 *
 * PARTIAL BY CONSTRUCTION. It holds the declarations the two theorem-to-algorithm cards rely on (lib/riemann/research/
 * cards.ts) and the definitions their statements unfold to, each with its statement text read VERBATIM from the pinned
 * source file (git blob id recorded), its hypotheses as the statement binds them, its classification, and the direct
 * proof references written in the source. It is not a reachable-declaration dependency graph: no edge here was
 * computed from elaborated metadata, and the proof of the five entry points (204,583 declarations in the compact
 * export, per the publisher) is not indexed. Every edge names where it was read.
 *
 * What a local export check adds (lean-results.ts) is a separate field: whether a pinned kernel accepted an export
 * that contains the declaration, and the statement as the independent checker nanoda printed it from that export.
 */

export type DeclarationKind = "theorem" | "definition";
export type ComputationalClass =
  | "finite_explicit_bound"
  | "zero_location_statement"
  | "nonvanishing_statement"
  | "equivalence"
  | "definition_finite_sum"
  | "definition_arithmetic_function"
  | "definition_analytic_continuation"
  | "proposition_alias";

export interface SourceLocation {
  sourceId: string;
  repository: string;
  revision: string;
  path: string;
  /** Git blob id of the file at `revision`, read through the GitHub contents API on 2026-12-01. */
  blob: string;
  line: number | null;
}

export interface IndexedDeclaration {
  name: string;
  kind: DeclarationKind;
  /** Verbatim from `location` (whitespace as in the file; proof bodies omitted). */
  statementText: string;
  location: SourceLocation;
  /** The statement's own premises and binders, in order, as written. Empty for a closed proposition. */
  hypotheses: readonly string[];
  /** Constants the STATEMENT mentions (read from the text above; not elaborated). */
  statementMentions: readonly string[];
  /** Direct proof references written in the source (`:= …`), with where they were read; empty when not read. */
  proofReferences: readonly { names: readonly string[]; readFrom: string }[];
  computationalClass: ComputationalClass;
  /** Finite, effective content (explicit constants and cut-offs), or null. */
  effectiveContent: string | null;
  /** The cards that rely on it (cards.ts sourceStatements / hypothesisMapping) or on a statement that unfolds to it. */
  usedBy: readonly string[];
  note: string;
}

const GRH = "https://github.com/lsernau/grh-lean";
const GRH_REV = "72fead102f663d5c7a407964a13dc0cf9d977207";
const SCH = "https://github.com/AndrewVSutherland/schoenfeld-rh-lean";
const SCH_REV = "0e52d7b1a83fb548f6395546828a923a2e3d9627";
const ML = "https://github.com/leanprover-community/mathlib4";
const ML_REV = "56a005855ea17e0b0958f73ec801ae140b0a1679";

const STATEMENTS = { sourceId: "grh-lean-condensed@72fead10", repository: GRH, revision: GRH_REV, path: "grh-compact/src/Statements.lean", blob: "1cd1bce93344065936b2b392b23306254e0785ef" };
const MAIN = { sourceId: "grh-lean-condensed@72fead10", repository: GRH, revision: GRH_REV, path: "grh-compact/src/Main.lean", blob: "a5d8389131c985a0b54ce5b0e778ee5c8126a997" };
const MAIN_READ = "grh-compact/src/Main.lean @ 72fead10 (blob a5d83891)";

export const DECLARATION_INDEX_SCOPE =
  "Partial: the declarations the cards rely on and the definitions their statements unfold to, read from pinned source files. For the 11 that the acquired GRH export contains, the statement-level edges are also read from its elaborated metadata (ELABORATED_DEPENDENCIES: direct constants of each type and definition body, export sha256 pinned) and every source-text mention is among them. The Schoenfeld declarations and the Mathlib definitions they use are in no acquired export, so their edges stay source-text only. Proof dependencies are not indexed.";

export const DECLARATION_INDEX: readonly IndexedDeclaration[] = [
  {
    name: "riemannHypothesis", kind: "theorem",
    statementText: "theorem riemannHypothesis : RiemannHypothesis",
    location: { ...MAIN, line: 4 },
    hypotheses: [],
    statementMentions: ["RiemannHypothesis"],
    proofReferences: [{ names: ["New.zeta_zeros_on_line", "New.grh"], readFrom: MAIN_READ }],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: ["CARD-SCHOENFELD-INTERVAL", "CARD-MILLER-BACH"],
    note: "A closed proposition: no hypotheses. Its content is Mathlib's RiemannHypothesis (below).",
  },
  {
    name: "riemannZeta_eq_zero_re", kind: "theorem",
    statementText: "theorem riemannZeta_eq_zero_re : RiemannZetaZerosOnLine",
    location: { ...MAIN, line: 6 },
    hypotheses: [],
    statementMentions: ["RiemannZetaZerosOnLine"],
    proofReferences: [{ names: ["riemannHypothesis"], readFrom: MAIN_READ }],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: [],
    note: "Its proof term is riemannHypothesis itself, so a kernel that accepts it has checked that RiemannZetaZerosOnLine and RiemannHypothesis agree by unfolding (as the two definitions' texts suggest). That reading is ours, from the source.",
  },
  {
    name: "LFunction_ne_zero_of_half_lt_re", kind: "theorem",
    statementText: "theorem LFunction_ne_zero_of_half_lt_re : DirichletLNonvanishingRightOfHalf",
    location: { ...MAIN, line: 8 },
    hypotheses: [],
    statementMentions: ["DirichletLNonvanishingRightOfHalf"],
    proofReferences: [{ names: ["New.grh"], readFrom: MAIN_READ }],
    computationalClass: "nonvanishing_statement", effectiveContent: null,
    usedBy: ["CARD-MILLER-BACH"],
    note: "Offered for the zero-free half-plane requirement of Bach's bound (mapping row 2 of CARD-MILLER-BACH).",
  },
  {
    name: "LFunction_eq_zero_re", kind: "theorem",
    statementText: "theorem LFunction_eq_zero_re : DirichletLZerosOnLine",
    location: { ...MAIN, line: 10 },
    hypotheses: [],
    statementMentions: ["DirichletLZerosOnLine"],
    proofReferences: [{ names: ["New.zeros_on_line", "New.grh"], readFrom: MAIN_READ }],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: ["CARD-MILLER-BACH"],
    note: "Offered for ERH for the characters mod n (mapping row 1 of CARD-MILLER-BACH).",
  },
  {
    name: "LFunction_eq_zero_re_of_isPrimitive", kind: "theorem",
    statementText: "theorem LFunction_eq_zero_re_of_isPrimitive : PrimitiveDirichletLZerosOnLine",
    location: { ...MAIN, line: 12 },
    hypotheses: [],
    statementMentions: ["PrimitiveDirichletLZerosOnLine"],
    proofReferences: [{ names: ["LFunction_eq_zero_re"], readFrom: MAIN_READ }],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: [],
    note: "Specialisation of LFunction_eq_zero_re (its proof is `fun N _ χ _ ↦ LFunction_eq_zero_re N χ`).",
  },
  {
    name: "RiemannHypothesis", kind: "definition",
    statementText: "def RiemannHypothesis : Prop :=\n  ∀ (s : ℂ) (_ : riemannZeta s = 0) (_ : ¬∃ n : ℕ, s = -2 * (n + 1)) (_ : s ≠ 1), s.re = 1 / 2",
    location: { sourceId: "mathlib4@56a00585", repository: ML, revision: ML_REV, path: "Mathlib/NumberTheory/LSeries/RiemannZeta.lean", blob: "e95eeb3463f021e719c6318dc346dca28d9522b9", line: 185 },
    hypotheses: ["s : ℂ", "riemannZeta s = 0", "¬∃ n : ℕ, s = -2 * (n + 1)  (not a trivial zero)", "s ≠ 1  (not the pole)"],
    statementMentions: ["riemannZeta"],
    proofReferences: [],
    computationalClass: "proposition_alias", effectiveContent: null,
    usedBy: ["CARD-SCHOENFELD-INTERVAL", "CARD-MILLER-BACH"],
    note: "Mathlib's own statement; the conclusion is Re s = 1/2.",
  },
  {
    name: "RiemannZetaZerosOnLine", kind: "definition",
    statementText: "def RiemannZetaZerosOnLine : Prop :=\n  ∀ s : ℂ, riemannZeta s = 0 → (¬∃ n : ℕ, s = -2 * ((n : ℂ) + 1)) → s ≠ 1 → s.re = 1 / 2",
    location: { ...STATEMENTS, line: 3 },
    hypotheses: ["s : ℂ", "riemannZeta s = 0", "¬∃ n : ℕ, s = -2 * ((n : ℂ) + 1)", "s ≠ 1"],
    statementMentions: ["riemannZeta"],
    proofReferences: [],
    computationalClass: "proposition_alias", effectiveContent: null,
    usedBy: [],
    note: "Same premises as RiemannHypothesis with an explicit cast; the condensed edition's own alias.",
  },
  {
    name: "DirichletLNonvanishingRightOfHalf", kind: "definition",
    statementText: "def DirichletLNonvanishingRightOfHalf : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N) (s : ℂ),\n    1 / 2 < s.re → (χ ≠ 1 ∨ s ≠ 1) → DirichletCharacter.LFunction χ s ≠ 0",
    location: { ...STATEMENTS, line: 6 },
    hypotheses: ["N : ℕ", "[NeZero N]  (N ≥ 1)", "χ : DirichletCharacter ℂ N  (every character: principal, imprimitive, primitive)", "s : ℂ", "1 / 2 < s.re", "χ ≠ 1 ∨ s ≠ 1  (excludes only the principal character at its pole)"],
    statementMentions: ["DirichletCharacter", "DirichletCharacter.LFunction"],
    proofReferences: [],
    computationalClass: "nonvanishing_statement", effectiveContent: null,
    usedBy: ["CARD-MILLER-BACH"],
    note: "Dirichlet L-functions only. No Dedekind, Hecke or other L-function appears.",
  },
  {
    name: "DirichletLZerosOnLine", kind: "definition",
    statementText: "def DirichletLZerosOnLine : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N) (s : ℂ),\n    0 < s.re → s.re < 1 → DirichletCharacter.LFunction χ s = 0 → s.re = 1 / 2",
    location: { ...STATEMENTS, line: 10 },
    hypotheses: ["N : ℕ", "[NeZero N]", "χ : DirichletCharacter ℂ N", "s : ℂ", "0 < s.re", "s.re < 1", "DirichletCharacter.LFunction χ s = 0"],
    statementMentions: ["DirichletCharacter", "DirichletCharacter.LFunction"],
    proofReferences: [],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: ["CARD-MILLER-BACH"],
    note: "Constrains only zeros in the open strip 0 < Re s < 1, for every modulus and every character.",
  },
  {
    name: "PrimitiveDirichletLZerosOnLine", kind: "definition",
    statementText: "def PrimitiveDirichletLZerosOnLine : Prop :=\n  ∀ (N : ℕ) [NeZero N] (χ : DirichletCharacter ℂ N), χ.IsPrimitive →\n    ∀ s : ℂ, 0 < s.re → s.re < 1 → DirichletCharacter.LFunction χ s = 0 → s.re = 1 / 2",
    location: { ...STATEMENTS, line: 14 },
    hypotheses: ["N : ℕ", "[NeZero N]", "χ : DirichletCharacter ℂ N", "χ.IsPrimitive", "s : ℂ", "0 < s.re", "s.re < 1", "DirichletCharacter.LFunction χ s = 0"],
    statementMentions: ["DirichletCharacter", "DirichletCharacter.IsPrimitive", "DirichletCharacter.LFunction"],
    proofReferences: [],
    computationalClass: "zero_location_statement", effectiveContent: null,
    usedBy: [],
    note: "The primitive-character specialisation.",
  },
  {
    name: "DirichletCharacter.LFunction", kind: "definition",
    statementText: "noncomputable def LFunction (χ : DirichletCharacter ℂ N) (s : ℂ) : ℂ := ZMod.LFunction χ s",
    location: { sourceId: "mathlib4@56a00585", repository: ML, revision: ML_REV, path: "Mathlib/NumberTheory/LSeries/DirichletContinuation.lean", blob: "0d4d390c33b8c9fe14f4b832459bde9a77f5e87e", line: 60 },
    hypotheses: ["χ : DirichletCharacter ℂ N", "s : ℂ"],
    statementMentions: ["ZMod.LFunction"],
    proofReferences: [],
    computationalClass: "definition_analytic_continuation", effectiveContent: null,
    usedBy: ["CARD-MILLER-BACH"],
    note: "Its docstring: the analytic continuation, built from Hurwitz zeta functions; it agrees with the L-series where that converges, while Mathlib's LSeries χ s is 0 for Re s ≤ 1. Whether this matches the classical continuation in Bach's explicit formula is CARD-MILLER-BACH's open obligation; the text read here says it is the continuation.",
  },
  {
    name: "schoenfeld_strict_bound_iff_riemannHypothesis", kind: "theorem",
    statementText: "theorem schoenfeld_strict_bound_iff_riemannHypothesis :\n    (∀ x : ℝ, 73.2 ≤ x → |Chebyshev.psi x - x| < Real.sqrt x * Real.log x ^ 2 / (8 * Real.pi)) ↔\n      RiemannHypothesis",
    location: { sourceId: "schoenfeld-rh-lean@0e52d7b1", repository: SCH, revision: SCH_REV, path: "Challenge.lean", blob: "a72889562324b89fb98bceaf661c008244bdc070", line: 13 },
    hypotheses: [],
    statementMentions: ["Chebyshev.psi", "Real.sqrt", "Real.log", "Real.pi", "RiemannHypothesis"],
    proofReferences: [],
    computationalClass: "equivalence", effectiveContent: "73.2 (threshold), 8π (denominator)",
    usedBy: ["CARD-SCHOENFELD-INTERVAL"],
    note: "An equivalence; no export of it is published, so no local check here.",
  },
  {
    name: "schoenfeld_strict_bound", kind: "theorem",
    // Licence (owner decision D11, 2026-12-06): the end-to-end archive (schoenfeld-bound-end-to-end@mit-20261126-acquired,
    // BoundChallenge.lean line 11) carries no licence, so its declaration line is not quoted. The proposition is quoted
    // from the Apache-2.0 equivalence's left side, where it appears verbatim; the archive states the same proposition.
    statementText: "∀ x : ℝ, 73.2 ≤ x → |Chebyshev.psi x - x| < Real.sqrt x * Real.log x ^ 2 / (8 * Real.pi)",
    location: { sourceId: "schoenfeld-rh-lean@0e52d7b1", repository: SCH, revision: SCH_REV, path: "Challenge.lean", blob: "a72889562324b89fb98bceaf661c008244bdc070", line: 14 },
    hypotheses: ["x : ℝ", "73.2 ≤ x"],
    statementMentions: ["Chebyshev.psi", "Real.sqrt", "Real.log", "Real.pi"],
    proofReferences: [{ names: ["SchoenfeldRH.schoenfeldBoundStrict_iff_riemannHypothesis", "riemannHypothesis"], readFrom: "schoenfeld-bound/BoundSolution.lean in the acquired archive (`SchoenfeldRH.schoenfeldBoundStrict_iff_riemannHypothesis.mpr riemannHypothesis`)" }],
    computationalClass: "finite_explicit_bound", effectiveContent: "|ψ(x) − x| < √x·(ln x)²/(8π) for every real x ≥ 73.2: explicit constant 1/(8π), explicit cut-off 73.2",
    usedBy: ["CARD-SCHOENFELD-INTERVAL"],
    note: "The only declaration in this index with finite effective content an algorithm can use directly; it IS CARD-SCHOENFELD-INTERVAL's correctness claim.",
  },
  {
    name: "Chebyshev.psi", kind: "definition",
    statementText: "noncomputable def psi (x : ℝ) : ℝ :=\n  ∑ n ∈ Ioc 0 ⌊x⌋₊, Λ n",
    location: { sourceId: "mathlib4@56a00585", repository: ML, revision: ML_REV, path: "Mathlib/NumberTheory/Chebyshev.lean", blob: "ce7ba96acd239c3e1255305c68aef5c3fde8fae3", line: 70 },
    hypotheses: ["x : ℝ"],
    statementMentions: ["ArithmeticFunction.vonMangoldt", "Nat.floor"],
    proofReferences: [],
    computationalClass: "definition_finite_sum", effectiveContent: "a finite sum over n = 1 … ⌊x⌋₊",
    usedBy: ["CARD-SCHOENFELD-INTERVAL"],
    note: "Inside `namespace Chebyshev`. ⌊x⌋₊ is the natural-number floor (0 for x < 0). This is exactly the sum Σ_{n ≤ x} Λ(n) the H-ARITH-1 sieve computes for x ≥ 73.2 — CARD-SCHOENFELD-INTERVAL's open obligation to read the definition, now read (source text, not kernel-checked).",
  },
  {
    name: "ArithmeticFunction.vonMangoldt", kind: "definition",
    statementText: "noncomputable def vonMangoldt : ArithmeticFunction ℝ :=\n  ⟨fun n => if IsPrimePow n then Real.log (minFac n) else 0, ite_eq_right not_isPrimePow_zero⟩",
    location: { sourceId: "mathlib4@56a00585", repository: ML, revision: ML_REV, path: "Mathlib/NumberTheory/ArithmeticFunction/VonMangoldt.lean", blob: "cffb337fb9a98988f177b77da0be9c55b85b287d", line: 66 },
    hypotheses: [],
    statementMentions: ["IsPrimePow", "Real.log", "Nat.minFac"],
    proofReferences: [],
    computationalClass: "definition_arithmetic_function", effectiveContent: "Λ(n) = log p when n = p^k (p = the least prime factor), else 0",
    usedBy: ["CARD-SCHOENFELD-INTERVAL"],
    note: "The standard von Mangoldt function.",
  },
];

/**
 * ELABORATED DIRECT DEPENDENCIES (P00-T05, 2026-12-01), read from the pinned challenge export by
 * scripts/riemann/research/lean-export-deps.mjs: each declaration's type (and a definition's value) walked to its
 * const leaves, never unfolding another declaration. The challenge export carries the same statements and definitions
 * as the solution export (its proofs are `sorry`), so statement-level edges are the same; proof dependencies are not
 * indexed. Declarations no acquired export contains (the Schoenfeld project publishes none) have no entry here and
 * stay source-text only.
 */
export const ELABORATED_DEPENDENCY_ORIGIN = {
  exportTarget: "grh-compact-challenge@mit-20261125",
  exportSha256: "ddc9f046c1f4f60954fad7e903075016488385fdccd3f571495a6250b7a15a05",
  exporter: "lean4export 3.1.0",
  formatVersion: "3.1.0",
  leanGithash: "eb6cafb7290e8bd5f2937522d8d804f58f02bafc",
  tool: "scripts/riemann/research/lean-export-deps.mjs",
  observedAt: "2026-12-01",
  counts: { lines: 6568062, expressions: 6182041, declarations: 52173 },
} as const;

export interface ElaboratedDependencies {
  fullName: string;
  declKind: string;
  /** Constants the elaborated TYPE mentions directly. */
  typeConstants: readonly string[];
  /** Constants a definition's elaborated VALUE mentions directly; null for a theorem (proofs are not indexed). */
  valueConstants: readonly string[] | null;
}

export const ELABORATED_DEPENDENCIES: Readonly<Record<string, ElaboratedDependencies>> = {
  "riemannHypothesis": { fullName: "riemannHypothesis", declKind: "thm", typeConstants: ["RiemannHypothesis"], valueConstants: null },
  "riemannZeta_eq_zero_re": { fullName: "riemannZeta_eq_zero_re", declKind: "thm", typeConstants: ["RiemannZetaZerosOnLine"], valueConstants: null },
  "LFunction_ne_zero_of_half_lt_re": { fullName: "LFunction_ne_zero_of_half_lt_re", declKind: "thm", typeConstants: ["DirichletLNonvanishingRightOfHalf"], valueConstants: null },
  "LFunction_eq_zero_re": { fullName: "LFunction_eq_zero_re", declKind: "thm", typeConstants: ["DirichletLZerosOnLine"], valueConstants: null },
  "LFunction_eq_zero_re_of_isPrimitive": { fullName: "LFunction_eq_zero_re_of_isPrimitive", declKind: "thm", typeConstants: ["PrimitiveDirichletLZerosOnLine"], valueConstants: null },
  "RiemannHypothesis": { fullName: "RiemannHypothesis", declKind: "def", typeConstants: [], valueConstants: ["Complex", "Complex.instAdd", "Complex.instMul", "Complex.instNatCast", "Complex.instNeg", "Complex.instOne", "Complex.instZero", "Complex.re", "DivInvMonoid.toDiv", "Eq", "Exists", "HAdd.hAdd", "HDiv.hDiv", "HMul.hMul", "Nat", "Nat.cast", "Ne", "Neg.neg", "Not", "OfNat.ofNat", "One.toOfNat1", "Real", "Real.instDivInvMonoid", "Real.instNatCast", "Real.instOne", "RiemannHypothesis._proof_1", "Zero.toOfNat0", "instHAdd", "instHDiv", "instHMul", "instOfNatAtLeastTwo", "riemannZeta"] },
  "RiemannZetaZerosOnLine": { fullName: "RiemannZetaZerosOnLine", declKind: "def", typeConstants: [], valueConstants: ["Complex", "Complex.instAdd", "Complex.instMul", "Complex.instNatCast", "Complex.instNeg", "Complex.instOne", "Complex.instZero", "Complex.re", "DivInvMonoid.toDiv", "Eq", "Exists", "HAdd.hAdd", "HDiv.hDiv", "HMul.hMul", "Nat", "Nat.cast", "Ne", "Neg.neg", "Not", "OfNat.ofNat", "One.toOfNat1", "Real", "Real.instDivInvMonoid", "Real.instNatCast", "Real.instOne", "RiemannZetaZerosOnLine._proof_1", "Zero.toOfNat0", "instHAdd", "instHDiv", "instHMul", "instOfNatAtLeastTwo", "riemannZeta"] },
  "DirichletLNonvanishingRightOfHalf": { fullName: "DirichletLNonvanishingRightOfHalf", declKind: "def", typeConstants: [], valueConstants: ["CommGroupWithZero.toCommMonoidWithZero", "CommRing.toCommMonoid", "Complex", "Complex.instField", "Complex.instOne", "Complex.instZero", "Complex.re", "DirichletCharacter", "DirichletCharacter.LFunction", "DivInvMonoid.toDiv", "Field.toSemifield", "HDiv.hDiv", "LT.lt", "MulChar.hasOne", "MulZeroClass.toZero", "Nat", "Nat.instMulZeroClass", "Ne", "NeZero", "OfNat.ofNat", "One.toOfNat1", "Or", "Real", "Real.instDivInvMonoid", "Real.instLT", "Real.instNatCast", "Real.instOne", "RiemannZetaZerosOnLine._proof_1", "Semifield.toCommGroupWithZero", "ZMod", "ZMod.commRing", "Zero.toOfNat0", "instHDiv", "instOfNatAtLeastTwo"] },
  "DirichletLZerosOnLine": { fullName: "DirichletLZerosOnLine", declKind: "def", typeConstants: [], valueConstants: ["CommGroupWithZero.toCommMonoidWithZero", "Complex", "Complex.instField", "Complex.instZero", "Complex.re", "DirichletCharacter", "DirichletCharacter.LFunction", "DivInvMonoid.toDiv", "Eq", "Field.toSemifield", "HDiv.hDiv", "LT.lt", "MulZeroClass.toZero", "Nat", "Nat.instMulZeroClass", "NeZero", "OfNat.ofNat", "One.toOfNat1", "Real", "Real.instDivInvMonoid", "Real.instLT", "Real.instNatCast", "Real.instOne", "Real.instZero", "RiemannZetaZerosOnLine._proof_1", "Semifield.toCommGroupWithZero", "Zero.toOfNat0", "instHDiv", "instOfNatAtLeastTwo"] },
  "PrimitiveDirichletLZerosOnLine": { fullName: "PrimitiveDirichletLZerosOnLine", declKind: "def", typeConstants: [], valueConstants: ["CommGroupWithZero.toCommMonoidWithZero", "Complex", "Complex.instField", "Complex.instZero", "Complex.re", "DirichletCharacter", "DirichletCharacter.IsPrimitive", "DirichletCharacter.LFunction", "DivInvMonoid.toDiv", "Eq", "Field.toSemifield", "HDiv.hDiv", "LT.lt", "MulZeroClass.toZero", "Nat", "Nat.instMulZeroClass", "NeZero", "OfNat.ofNat", "One.toOfNat1", "Real", "Real.instDivInvMonoid", "Real.instLT", "Real.instNatCast", "Real.instOne", "Real.instZero", "RiemannZetaZerosOnLine._proof_1", "Semifield.toCommGroupWithZero", "Zero.toOfNat0", "instHDiv", "instOfNatAtLeastTwo"] },
  "DirichletCharacter.LFunction": { fullName: "DirichletCharacter.LFunction", declKind: "def", typeConstants: ["CommGroupWithZero.toCommMonoidWithZero", "Complex", "Complex.instField", "DirichletCharacter", "Field.toSemifield", "MulZeroClass.toZero", "Nat", "Nat.instMulZeroClass", "NeZero", "Semifield.toCommGroupWithZero"], valueConstants: ["CommGroupWithZero.toCommMonoidWithZero", "CommRing.toCommMonoid", "Complex", "Complex.instField", "DFunLike.coe", "DirichletCharacter", "Field.toSemifield", "MulChar.instFunLike", "MulZeroClass.toZero", "Nat", "Nat.instMulZeroClass", "NeZero", "Semifield.toCommGroupWithZero", "ZMod", "ZMod.LFunction", "ZMod.commRing"] },
};
