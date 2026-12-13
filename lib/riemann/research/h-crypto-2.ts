/**
 * H-CRYPTO-2 (2026-12-02/03): the cryptography follow-on questions after the program closure, and where their outcomes
 * are recorded. Pure data, browser-safe.
 *
 * Every outcome below was recorded by an OFFLINE qualification run of the research engines on the project's DGX Spark
 * (the command-line engines under scripts/riemann/research/, run from a git archive of a named commit), or decided at
 * the design stage. None is a Lab run: the Lab shows them as "recorded in qualification run … (offline)" with the
 * document, never as a measurement of this installation. H-ZK-4's certificates can be re-derived on this machine
 * through the governed key-space-certificate computation (POST /api/riemann/computations).
 *
 * Nothing here is a hardness, security-level or post-quantum claim, and no research cipher exists: the export
 * profiles stay age-x25519/v1 and age-mlkem768x25519/v1 (docs/riemann/12-maintenance-boundaries.md §4).
 *
 * The problem-first discovery rounds (2026-12-03) preregistered three further questions, H-PQ-1, H-MIKE-1 and EF-A; their
 * outcomes are DISCOVERY_RECORDS below, in the same form. Every record of both programmes is in OFFLINE_RECORDS, and
 * docs/riemann/research/RESEARCH-PROGRAMME-CLOSURE-2026-12-03.md indexes them with every candidate that was never
 * preregistered.
 */

/**
 * "incomplete" (added 2026-12-03 for H-MIKE-1): a frozen question discontinued by the owner before any part of it
 * reached a verdict. It is no outcome at all, neither positive nor negative.
 */
export type OfflineDisposition = "closed" | "rejected_before_measurement" | "recorded" | "incomplete";

export interface OfflineRecord {
  /** The programme that asked the question; absent for the H-CRYPTO-2 records (the first, and the default). */
  readonly programme?: string;
  readonly hypothesisId: string;
  /** The question's own name in the research documents (H-ZK-3′ carries a prime the lineage route's ids cannot). */
  readonly documentName: string;
  readonly disposition: OfflineDisposition;
  /** The offline qualification run that recorded the outcome; null when nothing was run. */
  readonly run: string | null;
  /** Where that run was made, in words. */
  readonly where: string | null;
  /** The document that holds the outcome (repository path). */
  readonly document: string;
  /** The outcome in one sentence. */
  readonly outcome: string;
}

export const H_CRYPTO_2_RECORDS: readonly OfflineRecord[] = [
  {
    hypothesisId: "H-ZK-1",
    documentName: "H-ZK-1",
    disposition: "closed",
    run: "qual-0408e416",
    where: "DGX Spark, one qualification build of commit 0408e416 with the pinned PARI/GP 2.19.1 provider, 2026-12-02/03",
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-1-results-2026-12-03.md",
    outcome: "No added value detected anywhere it could be measured: three endpoints uninformative at the tested parameter scale, two invalid by the frozen negative-control rule, one valid verdict of no added value (underpowered, at a ceiling); the kill experiment confirms no invariant of ζ_K alone can certify a ring.",
  },
  {
    hypothesisId: "H-ZK-2",
    documentName: "H-ZK-2",
    disposition: "rejected_before_measurement",
    run: null,
    where: null,
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-2-literature-2026-12-03.md",
    outcome: "Rejected before measurement: the Ring-LWE and Module-LWE width conditions contain no smoothing parameter η, so exact η values could not tighten them; nothing was computed or preregistered.",
  },
  {
    hypothesisId: "H-ZK-3P",
    documentName: "H-ZK-3′",
    disposition: "recorded",
    run: "P0-1 (commit dc57e3d2)",
    where: "DGX Spark, single P0 run with PARI/GP 2.19.1 on 60 bnfcertify-certified imaginary quadratic fields, 2026-12-03",
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-3-results-2026-12-03.md",
    outcome: "Descriptive calibration: Proposition 3.8's constant is at most 0.042 on the panel, the covering heuristic holds above the mixing threshold and fails by about 10⁴ below it (a cycle-walk counterexample), and the mixing threshold is 1–9 % of Bach's bound; no theorem or parameter changes.",
  },
  {
    hypothesisId: "H-ZK-4",
    documentName: "H-ZK-4",
    disposition: "recorded",
    run: "qual-80e1f2d8",
    where: "DGX Spark, single run from a git archive of 80e1f2d8, 2026-12-03 12:39–13:20 UTC",
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-4-results-2026-12-03.md",
    outcome: "Theorem T proved; every quantum-oriented published parameter set (Campos et al. dCSIDH and CTIDH builds, dCTIDH, Hardened CTIDH, CTIDH-2048, SQALE m = 1 at ≥ 2048 or ≥ 3072 bits) is certified injective; the 512- and 1024-bit sets are not certified; on 616 toy sets the certificate is essentially sharp.",
  },
  {
    hypothesisId: "H-ZK-5",
    documentName: "H-ZK-5",
    disposition: "recorded",
    run: "qual-d93db7b0",
    where: "DGX Spark, run 3 from a git archive of d93db7b0 (runs 1 and 2 were INVALID and are recorded as such), 2026-12-03 14:39–14:43 UTC",
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-5-results-2026-12-03.md",
    outcome: "Part A: SQALE's meet-in-the-middle “no spurious collision” claim follows from the injectivity certificate for every product split, and every certified batch set stays certified under every split. Part B (narrowed after owner review): within each published cost optimisation, adding the certificate as a constraint cannot lower the optimum cost, because those optima are already certified. This does not rule out gains from other representations, parameter families, evaluation algorithms, distributions or protocols, and the cardinality version needs a Pareto (maximal-cardinality) condition that was not checked. Certified capacity ≥ 2²²¹ already at the 1020-bit prime. Part C: a certified-injective commitment, a research construction. The generic step from an injective one-way function to a commitment is established; only its certified restricted class-group-action instantiation may be original. Perfect binding follows from the certificate under the stated encoding assumptions; hiding is conditional on one-wayness, and the exact QROM reduction was not independently derived. 1.41 Gcycles is a published dCTIDH group-action benchmark used as an estimate, not a measured CIC. Research-only toy: scripts/riemann/research/cic_toy.py.",
  },
];

const DISCOVERY = "problem-first discovery";

/** The problem-first discovery rounds' preregistered questions (2026-12-03), recorded exactly as their documents say. */
export const DISCOVERY_RECORDS: readonly OfflineRecord[] = [
  {
    programme: DISCOVERY,
    hypothesisId: "H-PQ-1",
    documentName: "H-PQ-1",
    disposition: "recorded",
    run: "qual-80bff034",
    where: "DGX Spark, a single frozen run from a git archive of 80bff034 on core 19 (Cortex-X925), 2026-12-03 16:06–16:08 UTC",
    document: "docs/riemann/research/H-PQ-1-results-2026-12-03.md",
    outcome: "VALID: P-0 and P-1 hold exactly (30,000 STREAM-B signatures byte-identical to the FIPS 204 reference; the cost model exact). P-2 holds: Keccak-f −46 % for ML-DSA-65 at B = 3 (ratio 0.542, predicted ≈ 0.54). P-3 FAILS: the ratio of median signing times is 0.915 [0.913, 0.918] against the frozen ≤ 0.85 (ratio of means 0.820). In this harness batching needs as much stack as storing Â, and storing Â is faster, so there is no practical advantage as measured. A standard-compatible implementation technique, not new cryptography: close variants are published and the exact technique was not found in the searched literature and code.",
  },
  {
    programme: DISCOVERY,
    hypothesisId: "H-MIKE-1",
    documentName: "H-MIKE-1",
    disposition: "incomplete",
    run: null,
    where: "DGX Spark, harness and control preparation only; the artefacts are preserved in qualification/mike-active-20261203/",
    document: "docs/riemann/research/H-MIKE-1-closure-2026-12-03.md",
    outcome: "Discontinued by the owner (2026-12-03). INCOMPLETE, no verdict: M-0, M-1 and M-2 of the frozen preregistration have no recorded outcome, and the toy-exhaustive run (H1) and the real-size probe (H2) were not carried out. Nothing about MIKE's security, positive or negative, follows.",
  },
  {
    programme: `${DISCOVERY} round 3`,
    hypothesisId: "EF-A",
    documentName: "EF-A",
    disposition: "recorded",
    run: "ef-a-quadclassunit-20261203",
    where: "DGX Spark, one frozen run of a research build of PARI 2.19.1 (native kernel), 1,767 jobs, 2026-12-04; documents committed at 28adbf7c",
    document: "docs/riemann/research/EF-A/RESULTS.md",
    outcome: "VALID; every preregistered criterion passes (C1–C5) on the survey and held-out sets. Output byte-identical to stock quadclassunit on all 1,512 imaginary fundamental discriminants (40–192 bits); all 9,072 required mutated inputs refused; certified 1,512/1,512; overhead a median 0.0024 % at 128 bits and at most 0.0067 % (p95) at ≥ 128 bits. Under the lab's recorded Dirichlet-GRH proof alone the certificate proves the stopping step: no proper multiple, and no ratio ≤ 1/2 or ≥ 2, is accepted. It does not prove h* = h: the full class number and structure need GRH for Hecke L-functions of odd-order class-group characters, which is not covered (the genus characters are). An established technique (Belabas–Friedman 2015), not original mathematics; a research build, not adopted into the lab's pinned PARI, nothing submitted upstream.",
  },
];

/** Every offline outcome record the Lab shows, H-CRYPTO-2's first. */
export const OFFLINE_RECORDS: readonly OfflineRecord[] = [...H_CRYPTO_2_RECORDS, ...DISCOVERY_RECORDS];

/**
 * A later bounded look at a recorded question, kept beside its record rather than rewriting the record's outcome.
 * H-ZK-5's "certified capacity ≥ 2²²¹ at the 1020-bit prime" was examined once more for a practical use (2026-12-03).
 */
export interface OfflineFollowUp {
  readonly hypothesisId: string;
  readonly title: string;
  readonly document: string;
  readonly outcome: string;
}

export const OFFLINE_FOLLOW_UPS: readonly OfflineFollowUp[] = [
  {
    hypothesisId: "H-ZK-5",
    title: "The 1020-bit certified norm ball",
    document: "docs/riemann/research/H-CRYPTO-2-H-ZK-5-1020-closure-2026-12-03.md",
    outcome: "Closed, no prototype, for three independent reasons: at 1020 bits the security is not comparable to the 2048-bit sets (the literature places CSIDH-1024 below NIST level 1, and the key distribution does not enter the quantum attack cost); in the classical-only regime smaller primes dominate; and no batched constant-time structure is certifiable at 2²²¹ keys at 1020 bits (an upper bound of 2^207.5, scripts/riemann/research/ctidh_cert_max.py). The 2^227.6 keys exist only in the global weighted ball, which no constant-time CTIDH-type evaluator implements.",
  },
];

export function offlineRecord(hypothesisId: string): OfflineRecord | null {
  return OFFLINE_RECORDS.find((r) => r.hypothesisId === hypothesisId) ?? null;
}

export function offlineFollowUps(hypothesisId: string): readonly OfflineFollowUp[] {
  return OFFLINE_FOLLOW_UPS.filter((f) => f.hypothesisId === hypothesisId);
}

/** The disposition in a few words, as the Lab's chips show it. */
export function offlineDispositionLabel(record: OfflineRecord): string {
  switch (record.disposition) {
    case "recorded": return "recorded offline";
    case "closed": return "closed";
    case "rejected_before_measurement": return "rejected before measurement";
    case "incomplete": return "incomplete · no verdict";
  }
}

/** The lane's closed reason, in the form the Lab shows: recorded offline in a named run, with its document. */
export function offlineReason(record: OfflineRecord): string {
  const head = record.disposition === "recorded" ? "Recorded" : record.disposition === "closed" ? "Closed"
    : record.disposition === "incomplete" ? "Incomplete: discontinued by the owner, no verdict" : "Closed: rejected before measurement";
  const where = record.run ? `recorded in qualification run ${record.run} (offline), see ${record.document}`
    : record.disposition === "incomplete" ? `no frozen outcome was recorded, see ${record.document}` : `nothing was run, see ${record.document}`;
  return `${head} (${record.programme ?? "H-CRYPTO-2"} / ${record.documentName}, ${where}). Not a Lab run on this installation; no lane is offered.`;
}
