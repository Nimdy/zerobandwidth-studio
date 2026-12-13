/**
 * EVIDENCE STATES OF THE THEOREM-TO-ALGORITHM CARDS (P00-T06; P08-T02). Pure data, browser-safe; additive to
 * cards.ts, whose v1 records are not rewritten.
 *
 * For every statement a card relies on and every row of its hypothesis mapping, the evidence that exists TODAY, each
 * dimension separate: what was reported externally, what this project checked locally (and in what scope), and what is
 * not run or blocked. An obligation is closed only by named evidence; nothing here upgrades a card's decision.
 */

import { exportCheckSummary } from "./proof/lean-results.ts";

export type StatementEvidenceState =
  | "external_reported"
  | "local_export_checked"
  | "local_not_run"
  | "local_blocked";

export interface StatementEvidence {
  theoremName: string;
  external: "reported";
  local: Exclude<StatementEvidenceState, "external_reported">;
  localDetail: string;
}

export interface MappingEvidence {
  /** Index into the card's hypothesisMapping. */
  row: number;
  state: "source_text_matched" | "provisional_unread_source" | "not_covered_by_catalog" | "read_and_matched";
  evidence: string;
}

export interface ObligationEvidence {
  /** The obligation's opening words in cards.ts (it is matched by prefix, never rewritten). */
  obligation: string;
  status: "open" | "closed";
  evidence: string;
}

export interface CardEvidence {
  cardId: string;
  observedAt: string;
  statements: readonly StatementEvidence[];
  mapping: readonly MappingEvidence[];
  obligations: readonly ObligationEvidence[];
}

const SOLUTION_SCOPE = "locally checked published export (compact-solution.ndjson.zst, pinned hash); not a source rebuild";

/** A statement of the compact edition: its local state follows the recorded export checks. */
function compactStatement(theoremName: string): StatementEvidence {
  const s = exportCheckSummary(theoremName);
  if (!s || s.acceptedBy.length === 0) {
    return { theoremName, external: "reported", local: "local_not_run", localDetail: "The export route is installed; no checker has yet accepted the solution export." };
  }
  return {
    theoremName, external: "reported", local: "local_export_checked",
    localDetail: `${SOLUTION_SCOPE}. Accepted by ${s.acceptedBy.join(", ")}${s.rejectedBy.length ? `; refused by ${s.rejectedBy.join(", ")}` : ""}${s.notCompleted.length ? `; not completed: ${s.notCompleted.join(", ")}` : ""}.`,
  };
}

const NO_EXPORT_SCHOENFELD = "No export of it is published; a local check needs the source build its judge runs under bubblewrap, which the Spark's AppArmor policy blocks (host security policy unchanged).";

export function cardEvidence(): readonly CardEvidence[] {
  return [
    {
      cardId: "CARD-SCHOENFELD-INTERVAL",
      observedAt: "2026-12-01",
      statements: [
        { theoremName: "schoenfeld_strict_bound", external: "reported", local: "local_blocked", localDetail: NO_EXPORT_SCHOENFELD },
        { theoremName: "schoenfeld_strict_bound_iff_riemannHypothesis", external: "reported", local: "local_blocked", localDetail: NO_EXPORT_SCHOENFELD },
        compactStatement("riemannHypothesis"),
      ],
      mapping: [
        { row: 0, state: "source_text_matched", evidence: "The statement text of schoenfeld_strict_bound in the acquired archive's BoundChallenge.lean (sha256 0c1fcdea… archive) equals the catalog's, and Chebyshev.psi at mathlib 56a00585 (Chebyshev.lean blob ce7ba96a, line 70) is ∑ n ∈ Ioc 0 ⌊x⌋₊, Λ n with Λ the von Mangoldt function (VonMangoldt.lean blob cffb337f): the sum the H-ARITH-1 sieve computes. A source-text match, not kernel-checked." },
      ],
      obligations: [
        { obligation: "Local verification of schoenfeld_strict_bound", status: "open", evidence: `Archive acquired and hashed (2,727 bytes, sha256 0c1fcdea…, equal to the page's SHA256SUMS line). ${NO_EXPORT_SCHOENFELD}` },
        { obligation: "Read Mathlib's Chebyshev.psi definition", status: "closed", evidence: "Read at mathlib 56a00585 (Mathlib/NumberTheory/Chebyshev.lean blob ce7ba96a…, line 70): `noncomputable def psi (x : ℝ) : ℝ := ∑ n ∈ Ioc 0 ⌊x⌋₊, Λ n`; Λ = ArithmeticFunction.vonMangoldt (blob cffb337f…, line 66): log of the least prime factor on prime powers, 0 elsewhere. Matches the sieve's Σ_{n ≤ x} Λ(n). statementStatus stays 'unreviewed' in the catalog: this is a source reading, not an exported elaborated type." },
        { obligation: "Qualification: the frozen held-out sample", status: "open", evidence: "Owned by P08 qualification (docs/riemann/research/qualification-governed-2026-12-01.md); not part of this task." },
      ],
    },
    {
      cardId: "CARD-MILLER-BACH",
      observedAt: "2026-12-01",
      statements: [compactStatement("LFunction_eq_zero_re"), compactStatement("LFunction_ne_zero_of_half_lt_re"), compactStatement("riemannHypothesis")],
      mapping: [
        { row: 0, state: "provisional_unread_source", evidence: "DirichletLZerosOnLine (grh-compact/src/Statements.lean blob 1cd1bce9, line 10) quantifies over every N ≥ 1 and every χ : DirichletCharacter ℂ N in the open strip. Bach's own theorem statement is still unread: the publisher's abstract (verbatim, Crossref deposit) names only 'the Extended Riemann Hypothesis (ERH)' without its L-function family, and in the same paper also treats prime ideals of abelian number-field extensions. 'covers' stays provisional." },
        { row: 1, state: "provisional_unread_source", evidence: "DirichletLNonvanishingRightOfHalf (Statements.lean line 6) excludes only the principal character at s = 1. Whether Bach's explicit formula needs exactly this is part of the unread statement." },
        { row: 2, state: "not_covered_by_catalog", evidence: "Neither statement constrains Re s ≤ 0; as recorded in cards.ts." },
        { row: 3, state: "not_covered_by_catalog", evidence: "Dedekind/Hecke L-functions are outside the catalog (Dirichlet only). The abstract confirms the paper ALSO proves number-field bounds (least prime ideal not splitting completely in an abelian extension); those stay conditional. Whether the (Z/mZ)* witness bound needs only Dirichlet characters is not verified from a verbatim statement." },
      ],
      obligations: [
        { obligation: "Retrieve and read Bach 1990", status: "open", evidence: "Publisher PDF not retried (HTTP 403 to automated fetches; no workaround used). Verbatim, from the publisher's own abstract deposited with Crossref (api.crossref.org/works/10.1090/S0025-5718-1990-1023756-8, read 2026-12-01): 'The bounds imply that if the ERH holds, a composite number m has a witness for its compositeness (in the sense of Miller or Solovay-Strassen) that is at most 2 log² m.' That supports the constant 2 and log² m at the level of the abstract; it does NOT give the theorem number, the definition of ERH (which L-functions), the logarithm base, or the range of m. zbMATH Zbl 0701.11075 (review by H. Cohn) and the arXiv papers that cite Bach paraphrase rather than quote; none is a verbatim theorem statement. The mapping stays provisional (P08-T02 review_pending)." },
        { obligation: "Record the precise statement of the liar-subgroup lemma", status: "open", evidence: "Not done in this task." },
        { obligation: "Qualification: frozen held-out bands", status: "open", evidence: "Owned by P08 qualification; not part of this task." },
      ],
    },
    // The P08 follow-on cards (H-NQR-1, H-GAP-1, H-APR-1; added at integration). Their papers were read on arXiv, not in
    // the journal versions; none of their frozen runs has executed yet, so every qualification obligation is open.
    {
      cardId: "CARD-LLS-NQR",
      observedAt: "2026-12-01",
      statements: [compactStatement("LFunction_eq_zero_re"), compactStatement("LFunction_eq_zero_re_of_isPrimitive"), compactStatement("riemannHypothesis")],
      mapping: [
        { row: 0, state: "read_and_matched", evidence: "LLS §2's GRH assumption (arXiv:1309.3595v3, PDF sha256 692b7fe3…) read and compared with the catalog's Dirichlet statements: 'covers' at the statement level; Mathlib's LFunction is not checked against the classical continuation (no elaborated types exported)." },
        { row: 1, state: "not_covered_by_catalog", evidence: "Dedekind/Hecke L-functions are outside the catalog; Corollary 1.1 does not use them." },
      ],
      obligations: [
        { obligation: "Compare arXiv v3 with the published version", status: "open", evidence: "The journal text (Math. Comp. 84, 2015) was not read." },
        { obligation: "Qualification: the frozen held-out bands", status: "open", evidence: "H-NQR-1's frozen development and qualification runs have not executed (recorded governed follow-on, docs/riemann/research/H-NQR-1-least-nonresidue-2026-12-01.md)." },
      ],
    },
    {
      cardId: "CARD-CMS-GAP",
      observedAt: "2026-12-01",
      statements: [
        compactStatement("riemannHypothesis"),
        { theoremName: "schoenfeld_strict_bound", external: "reported", local: "local_blocked", localDetail: NO_EXPORT_SCHOENFELD },
      ],
      mapping: [
        { row: 0, state: "read_and_matched", evidence: "CMS Theorem 5 ('Assume the Riemann hypothesis', arXiv:1708.04122v2, PDF sha256 45b6c7f9…) read; the catalog's riemannHypothesis is Mathlib's RiemannHypothesis. 'Covers' at the statement level only." },
        { row: 1, state: "read_and_matched", evidence: "h_S(x) uses the catalog's schoenfeld_strict_bound verbatim (bounds.ts schoenfeldDerivedWindow); the derivation is tested against the next prime, not proved." },
      ],
      obligations: [
        { obligation: "Compare arXiv v2 with the published version", status: "open", evidence: "The journal text (Comment. Math. Helv. 94, 2019) was not read." },
        { obligation: "Formalise or independently review the h_S derivation", status: "open", evidence: "Tested only (tests/riemann-consequences.test.mjs)." },
        { obligation: "Qualification: the frozen held-out sample", status: "open", evidence: "H-GAP-1's frozen runs have not executed (recorded governed follow-on)." },
      ],
    },
    {
      cardId: "CARD-LLS-AP",
      observedAt: "2026-12-01",
      statements: [compactStatement("LFunction_eq_zero_re"), compactStatement("LFunction_eq_zero_re_of_isPrimitive")],
      mapping: [
        { row: 0, state: "read_and_matched", evidence: "As for CARD-LLS-NQR: LLS's GRH (arXiv v3) against the catalog's Dirichlet statements, 'covers' at the statement level." },
      ],
      obligations: [
        { obligation: "Compare arXiv v3 with the published version", status: "open", evidence: "The journal text was not read." },
        { obligation: "Qualification: the frozen held-out moduli", status: "open", evidence: "H-APR-1's frozen runs have not executed (recorded governed follow-on)." },
      ],
    },
  ];
}
