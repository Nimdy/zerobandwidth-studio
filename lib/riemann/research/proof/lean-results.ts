/**
 * LEAN EXPORT CHECKS: THE DEVELOPMENT RECORD, AND WHAT THIS INSTALLATION HAS RUN (P00-T04). Pure, browser-safe.
 *
 * RECORDED_LEAN_CHECKS is the program's own DEVELOPMENT RECORD (append-only): one row per (target, checker, subject)
 * the project ran on its DGX Spark, each with the governed run that produced it, the SHA-256 of its verified report and
 * what the checker printed. A row says exactly what the named binary did with the named file; nothing is extrapolated,
 * and a check that was not run has no row. Those runs live in the project's development data, NOT on another
 * installation: a fresh install has none of them, and nothing here may be shown as having run there. The Evidence view
 * draws this list separately, labelled as the development record. The full reports are durable evidence on the Spark
 * (docs/riemann/research/P00-lean-export-checks-2026-12-01.md).
 *
 * What THIS installation has run comes only from its own verified run records: GET /api/riemann/results?lane=
 * lean-export-check lists its lean-export-check computations, and GET /api/riemann/runs/[id]/report serves each one's
 * report only after it verifies. `localChecksFromReport` reads such a report; `verificationLadder` derives every "done
 * here" and "checked here" state from those local rows alone, so a fresh install reads "not run here" until it runs one.
 *
 * Scope of every "accepted": LOCALLY CHECKED PUBLISHED EXPORT. The export file's bytes equal the publisher's pinned
 * hash and the checker accepted every declaration in it. It is not a source rebuild, it does not show that the
 * publisher's export was produced from grh-lean@72fead10, and the challenge export's proofs are `sorry`.
 */

import { LEAN_CHECKERS, PERMITTED_AXIOMS, RH_STATEMENT_DECLARATIONS, leanExportTarget, type LeanCheckerId, type LeanTargetId } from "./lean-route.ts";

export type RecordedVerdict = "accepted" | "rejected" | "inconclusive" | "resource_exhausted" | "not_run";

export interface RecordedLeanCheck {
  targetId: LeanTargetId;
  checker: LeanCheckerId;
  subject: "export" | "corrupted";
  verdict: RecordedVerdict;
  /** What the checker printed as its verdict line (verbatim, trimmed). */
  verdictLine: string;
  acceptedDeclarations: number | null;
  /** The checker process's own wall time (the provider's per-check record). */
  wallSeconds: number | null;
  maxRssKiB: number | null;
  /** The whole run's wall time from its verified report (wallMs), where the row records it. */
  reportWallSeconds?: number;
  /** The governed run (riemann-task on the shared worker) and its verified report. */
  runId: string;
  /** Null only for a run that settled without a verified report (cancelled). */
  reportSha256: string | null;
  implementationCommit: string;
  observedAt: string;
}

export interface RefusedOrBlockedStep {
  step: string;
  state: "refused_by_preflight" | "failed" | "not_run";
  reason: string;
  observedAt: string;
}

const COMMIT = "ca6a1c96";
/** The source revision deploy 251 served for the follow-on runs (docs/riemann/implementation-plan.json, P00-T04). */
const LIVE_251 = "5bf9bcfa";
const FX = { runId: "8409449e-2588-4219-9a6d-251b4188b8e2", reportSha256: "c93df3982fd156cd6bbe574ec646778be1a3db854a42d8be9463d18280d6f2e2", implementationCommit: COMMIT, observedAt: "2026-12-01T21:56:50Z" };
const fx = (checker: LeanCheckerId, subject: "export" | "corrupted", verdict: RecordedVerdict, verdictLine: string, acceptedDeclarations: number | null, wallSeconds: number, maxRssKiB: number): RecordedLeanCheck =>
  ({ targetId: "fixture/v1", checker, subject, verdict, verdictLine, acceptedDeclarations, wallSeconds, maxRssKiB, ...FX });

export const RECORDED_LEAN_CHECKS: readonly RecordedLeanCheck[] = [
  // Stage 1 — the fixture and its corrupted copy (2 + 2 = 5), one governed run, every checker.
  fx("leanchecker", "export", "accepted", "Lean default kernel accepts the solution", null, 0.03, 109020),
  fx("leanchecker", "corrupted", "rejected", "Lean default kernel rejects the solution: while replaying declaration 'zb_fixture_two_add_two': (kernel) declaration type mismatch … expected to have type Eq (HAdd.hAdd 2 2) 5", null, 0.04, 111164),
  fx("con-ron", "export", "accepted", "con-ron: accepted 39 declarations (--verified)", 39, 0.02, 59968),
  fx("con-ron", "corrupted", "rejected", "con-ron: rejected: type mismatch in theorem [at theorem zb_fixture_two_add_two, fold position 31] (--verified)", null, 0.02, 57880),
  fx("con-leche", "export", "accepted", "con-leche: accepted 39 declarations (--verified)", 39, 0.01, 29056),
  fx("con-leche", "corrupted", "rejected", "con-leche: invalid: type mismatch in theorem zb_fixture_two_add_two [at theorem zb_fixture_two_add_two, fold position 31] (--verified)", null, 0.01, 29040),
  fx("nanoda", "export", "accepted", "Checked 54 declarations with no errors", 54, 0, 2880),
  fx("nanoda", "corrupted", "rejected", "thread 'main' panicked at src/tc.rs:955:71: assertion failed: self.def_eq(u, v)", null, 0, 2704),
  fx("lean4lean", "export", "accepted", "checked 39 declarations", 39, 0.02, 30640),
  fx("lean4lean", "corrupted", "rejected", "uncaught exception: at zb_fixture_two_add_two: (kernel) declaration type mismatch", null, 0.02, 31656),

  // Stage 2 — the published challenge export (its proofs are sorry; acceptance means well-typed statements only).
  { targetId: "grh-compact-challenge@mit-20261125", checker: "leanchecker", subject: "export", verdict: "accepted", verdictLine: "Lean default kernel accepts the solution", acceptedDeclarations: null, wallSeconds: 33.29, maxRssKiB: 632892, runId: "91cc3836-d697-4528-a9cf-ed51099ecca0", reportSha256: "42d782641d3d7daed1bde071fcfac6f0f308d78bae3ca8262eee01dbb9f6f5ea", implementationCommit: COMMIT, observedAt: "2026-12-01T21:57:30Z" },
  { targetId: "grh-compact-challenge@mit-20261125", checker: "con-ron", subject: "export", verdict: "inconclusive", verdictLine: "con-ron: declined: use of the sorryAx axiom [at theorem riemannHypothesis, fold position 51679] (--verified)", acceptedDeclarations: null, wallSeconds: 6.8, maxRssKiB: 602476, runId: "6aea3e6a-4ec2-4328-9c37-08be457f9f72", reportSha256: "d4a04a52c68f1056841937f3e4ed6269fc708cd3b364b0ccb7619fb827c6e586", implementationCommit: COMMIT, observedAt: "2026-12-01T21:57:51Z" },
  { targetId: "grh-compact-challenge@mit-20261125", checker: "con-leche", subject: "export", verdict: "inconclusive", verdictLine: "con-leche: not implemented yet: use of the sorryAx axiom in value of riemannHypothesis [at theorem riemannHypothesis, fold position 51679] (--verified)", acceptedDeclarations: null, wallSeconds: 13.04, maxRssKiB: 485724, runId: "b5c209b9-abc5-4cc4-9d7f-8b1942e7158c", reportSha256: "1b53590eb70cb6e5b4dc5a21c1f08fb367262307f7f8c8aa883ca067aaa44160", implementationCommit: COMMIT, observedAt: "2026-12-01T21:58:21Z" },
  { targetId: "grh-compact-challenge@mit-20261125", checker: "nanoda", subject: "export", verdict: "inconclusive", verdictLine: "Error: incompatible config options: unsafe_permit_all_axioms && nonempty permitted_axioms list (our configuration error; fixed in 0811f2c7, not re-run)", acceptedDeclarations: null, wallSeconds: 0, maxRssKiB: 2540, runId: "f5544f4e-4669-435e-9cca-8e511fadbfa1", reportSha256: "a0ee16639caf5a87b2b2656c2df03f806f94e81c7dc83dc83139b9268330a6bf", implementationCommit: COMMIT, observedAt: "2026-12-01T21:58:41Z" },
  { targetId: "grh-compact-challenge@mit-20261125", checker: "lean4lean", subject: "export", verdict: "accepted", verdictLine: "checked 52170 declarations", acceptedDeclarations: 52170, wallSeconds: 38.43, maxRssKiB: 551616, runId: "9fb8e85d-2864-4a87-81cd-13271f1a0361", reportSha256: "8bd9d0475d48569ab2cc8c920772663337c76778f3aba08c11c78c3748142ed8", implementationCommit: COMMIT, observedAt: "2026-12-01T21:59:41Z" },

  // Stage 3 — the published compact solution export (5,172,274,528 bytes, sha256 ab7b4223…, verified as decompressed).
  { targetId: "grh-compact-solution@mit-20261125", checker: "con-ron", subject: "export", verdict: "accepted", verdictLine: "con-ron: accepted 204583 declarations (--verified)", acceptedDeclarations: 204583, wallSeconds: 190.34, maxRssKiB: 6189012, runId: "9c7d95d0-1f1c-4342-b86d-011cb1029ef9", reportSha256: "8963a944768c26e2a707666563ee5da2de6fa23fbffd2c3e3d1c87a3c95a7a75", implementationCommit: COMMIT, observedAt: "2026-12-01T22:04:23Z" },
  { targetId: "grh-compact-solution@mit-20261125", checker: "con-leche", subject: "export", verdict: "accepted", verdictLine: "con-leche: accepted 204583 declarations (--verified)", acceptedDeclarations: 204583, wallSeconds: 449.2, maxRssKiB: 6698060, runId: "0c2800d1-88d4-4043-83a1-df9c7012e259", reportSha256: "e20d736da89f020fc5f1d71733f34742c52b95f7a30767a297cb7ff1db3d3803", implementationCommit: COMMIT, observedAt: "2026-12-01T22:12:55Z" },
  // Cancelled by us at the owner's closure deadline after about 18 minutes (about 4.9 GB RSS) with no verdict; a
  // cancelled run publishes no report. Not a refusal; it is in the follow-on.
  { targetId: "grh-compact-solution@mit-20261125", checker: "nanoda", subject: "export", verdict: "not_run", verdictLine: "cancelled before a verdict (owner closure directive 2026-12-01); the worker confirmed the provider's termination", acceptedDeclarations: null, wallSeconds: null, maxRssKiB: null, runId: "5dcb232e-8750-414c-a284-54b5bd8ee5b6", reportSha256: null, implementationCommit: COMMIT, observedAt: "2026-12-01T22:31:50Z" },

  // Stage 3 follow-on: governed runs on the DGX Spark's Studio at deploy 251 (5bf9bcfa), one checker per job under
  // proof-export-cpu/v1, each report verified (Spark: qualification/riemann-20261201/evidence/lean-export/live-251/).
  // wallSeconds is the checker's own record; reportWallSeconds the run's (report wallMs). With con-ron and con-leche
  // above, all five bundled checkers accepted the solution export.
  { targetId: "grh-compact-solution@mit-20261125", checker: "leanchecker", subject: "export", verdict: "accepted", verdictLine: "Lean default kernel accepts the solution", acceptedDeclarations: null, wallSeconds: 1592.61, maxRssKiB: 7283084, reportWallSeconds: 1705.575, runId: "187fad56-6625-4acc-8a57-d310948c36ba", reportSha256: "11c237be9aa4f77238f7e33c2118b94d21a8d1150df6636aa94c30c4f3d74f4e", implementationCommit: LIVE_251, observedAt: "2026-12-02T00:15:04.353Z" },
  { targetId: "grh-compact-solution@mit-20261125", checker: "lean4lean", subject: "export", verdict: "accepted", verdictLine: "checked 204580 declarations", acceptedDeclarations: 204580, wallSeconds: 1562.18, maxRssKiB: 7255008, reportWallSeconds: 1683.954, runId: "eb748f22-dcb4-44e6-bbc6-28def1a367aa", reportSha256: "4225c14461230b7a01d004d86d05d9a35b2926badfea4ff00d6bf234224f6064", implementationCommit: LIVE_251, observedAt: "2026-12-02T00:43:13.443Z" },
  // The permitted-axiom list {propext, Classical.choice, Quot.sound} enforced by nanoda (report axiomPolicy.enforcedBy).
  { targetId: "grh-compact-solution@mit-20261125", checker: "nanoda", subject: "export", verdict: "accepted", verdictLine: "Checked 209643 declarations with no errors", acceptedDeclarations: 209643, wallSeconds: 1197.15, maxRssKiB: 7204072, reportWallSeconds: 1300.749, runId: "ec11d2cb-323a-446e-aec6-cc223c78ec4f", reportSha256: "6767b9bc1c0d3483c30c0d5da9b6c0db385bfa86f209b971981e849b02513de1", implementationCommit: LIVE_251, observedAt: "2026-12-02T01:05:20.629Z" },
  // Every axiom permitted (the challenge's proofs are sorry): well-typedness of its statements, not proof.
  { targetId: "grh-compact-challenge@mit-20261125", checker: "nanoda", subject: "export", verdict: "accepted", verdictLine: "Checked 54235 declarations with no errors", acceptedDeclarations: 54235, wallSeconds: 22.9, maxRssKiB: 358480, reportWallSeconds: 30.405, runId: "43074a30-006e-4ac3-958e-2a52da77844f", reportSha256: "80a0c6aa1af8bc72594f9ef6feb3bfd09177f98fffb39d350f7d89ba2bce8349", implementationCommit: LIVE_251, observedAt: "2026-12-02T01:06:10.582Z" },
];

export const LEAN_ROUTE_STEPS_NOT_VERIFIED: readonly RefusedOrBlockedStep[] = [
  // Listed here until 2026-12-02 and since run: leanchecker, lean4lean and nanoda on the solution export and nanoda on
  // the challenge export (runs 187fad56, eb748f22, ec11d2cb, 43074a30 in RECORDED_LEAN_CHECKS).
  { step: "Local source rebuild (Stage D) and both Schoenfeld projects", state: "not_run", reason: "Blocked: the judge needs bubblewrap user namespaces (AppArmor-restricted); no export of either Schoenfeld project is published.", observedAt: "2026-12-01T22:40:00Z" },
];

/** The statements nanoda printed from the solution export, keyed by declaration (empty until a run recorded them). */
export const PRINTED_STATEMENTS: Readonly<Record<string, { text: string; fromTarget: LeanTargetId; runId: string; matchesChallenge: boolean | null }>> = {};

export interface ExportCheckSummary {
  /** Checkers that accepted the solution export (which contains the declaration), by id. */
  acceptedBy: readonly LeanCheckerId[];
  rejectedBy: readonly LeanCheckerId[];
  notCompleted: readonly LeanCheckerId[];
  printedStatement: string | null;
  statementMatchesChallenge: boolean | null;
}

/**
 * What the DEVELOPMENT RECORD says about one declaration of the solution export. A checker whose later row accepted the
 * export is not also counted as not completed by an earlier cancelled row (the record is append-only: a follow-on run
 * adds a verdict, it rewrites nothing).
 */
export function exportCheckSummary(declaration: string, present: (name: string) => boolean = () => true): ExportCheckSummary | null {
  const rows = RECORDED_LEAN_CHECKS.filter((r) => r.targetId === "grh-compact-solution@mit-20261125" && r.subject === "export");
  if (rows.length === 0 || !present(declaration)) return null;
  const printed = PRINTED_STATEMENTS[declaration] ?? null;
  const unique = (ids: LeanCheckerId[]) => ids.filter((id, i) => ids.indexOf(id) === i);
  const acceptedBy = unique(rows.filter((r) => r.verdict === "accepted").map((r) => r.checker));
  const rejectedBy = unique(rows.filter((r) => r.verdict === "rejected" || r.verdict === "inconclusive").map((r) => r.checker));
  return {
    acceptedBy, rejectedBy,
    notCompleted: unique(rows.filter((r) => (r.verdict === "resource_exhausted" || r.verdict === "not_run") && !acceptedBy.includes(r.checker) && !rejectedBy.includes(r.checker)).map((r) => r.checker)),
    printedStatement: printed?.text ?? null,
    statementMatchesChallenge: printed?.matchesChallenge ?? null,
  };
}

/** How every view names RECORDED_LEAN_CHECKS: whose runs they are, where they ran, and that they did not run here. */
export const DEVELOPMENT_RECORD_LABEL = "The project's own development record on the DGX Spark: not run on this installation.";

/** The axiom policy a check ran under, in words: the target's frozen policy, and whether THIS checker enforced it. */
export function axiomPolicyText(targetId: LeanTargetId, checker: LeanCheckerId): string {
  const target = leanExportTarget(targetId);
  if (!target) return "Unknown target.";
  if (target.axiomPolicy === "all") return "Every axiom permitted: the challenge's proofs are sorry, so an acceptance shows well-typed statements, not proof.";
  const list = PERMITTED_AXIOMS.join(", ");
  return checker === "nanoda"
    ? `Permitted axioms only (${list}), enforced by nanoda: an unpermitted axiom is skipped and any use of it is a hard error.`
    : `The target's permitted list is ${list}; ${checker} does not enforce it (nanoda is the checker that does).`;
}

/** What one check's acceptance covers, in words (the route's result name; never a source rebuild). */
export function checkScopeText(targetId: LeanTargetId): string {
  const target = leanExportTarget(targetId);
  if (!target) return "Unknown target.";
  return target.kind === "fixture"
    ? "Pipeline qualification: our own fixture must be accepted and its corrupted copy (2 + 2 = 5) refused."
    : `Locally checked published export, not a source rebuild. ${target.note}`;
}

// ---------------------------------------------------------------------------------------------------------------
// What THIS installation has run: its own verified lean-export-check reports

/** One check this installation ran, read from its run's VERIFIED report (GET /api/riemann/runs/[id]/report). */
export interface LocalLeanCheck {
  runId: string;
  reportSha256: string;
  targetId: LeanTargetId;
  checker: LeanCheckerId;
  subject: "export" | "corrupted";
  verdict: RecordedVerdict;
  /** The frozen target's policy as the report's descriptor states it. */
  axiomPolicy: "permitted" | "all";
  /** The checker the report names as enforcing the permitted list (nanoda), or null. */
  axiomsEnforcedBy: LeanCheckerId | null;
  /** The run's wall time from the report (wallMs), in seconds. */
  reportWallSeconds: number | null;
  finishedAt: string | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Json : null);
const VERDICTS: readonly RecordedVerdict[] = ["accepted", "rejected", "inconclusive", "resource_exhausted", "not_run"];
const isChecker = (v: unknown): v is LeanCheckerId => LEAN_CHECKERS.some((c) => c.id === v);

/** The outcome the verifier derives from a report's verdicts (research-lanes-server.ts leanReportProblem). */
function derivedOutcome(verdicts: readonly { subject: string; verdict: RecordedVerdict }[]): string {
  if (verdicts.some((v) => v.verdict === "resource_exhausted" || v.verdict === "not_run")) return "truncated";
  if (verdicts.some((v) => (v.subject === "export" && v.verdict === "rejected") || (v.subject === "corrupted" && v.verdict !== "rejected"))) return "completed_with_rejection";
  if (verdicts.some((v) => v.verdict === "inconclusive")) return "inconclusive";
  return "completed";
}

/**
 * The checks one VERIFIED Lean report records, from the report route's body `{report, reportSha256}`. Anything that is
 * not a riemann-lean-report/v1 for a known target, or whose verdict list disagrees with its own count or outcome, gives
 * no rows: a local "done" is never read from a report this page cannot account for.
 */
export function localChecksFromReport(runId: string, body: unknown): LocalLeanCheck[] {
  const b = obj(body);
  const report = obj(b?.report);
  const reportSha256 = typeof b?.reportSha256 === "string" && /^[0-9a-f]{64}$/.test(b.reportSha256) ? b.reportSha256 : null;
  if (!report || !reportSha256 || report.schema !== "riemann-lean-report/v1") return [];
  const target = obj(obj(report.descriptor)?.target);
  const known = typeof target?.targetId === "string" ? leanExportTarget(target.targetId) : null;
  const policy = target?.axiomPolicy;
  if (!known || (policy !== "permitted" && policy !== "all")) return [];
  const checks = obj(report.checks);
  const raw = checks && Array.isArray(checks.verdicts) ? checks.verdicts as unknown[] : null;
  if (!checks || !raw || checks.count !== raw.length) return [];
  const typed = raw.flatMap((value) => {
    const v = obj(value);
    return v && isChecker(v.checker) && (v.subject === "export" || v.subject === "corrupted") && VERDICTS.includes(v.verdict as RecordedVerdict)
      ? [{ checker: v.checker, subject: v.subject as "export" | "corrupted", verdict: v.verdict as RecordedVerdict }] : [];
  });
  if (typed.length !== raw.length || typed.length === 0 || report.outcome !== derivedOutcome(typed)) return [];
  const enforcedBy = obj(report.axiomPolicy)?.enforcedBy;
  const wallMs = typeof report.wallMs === "number" && Number.isFinite(report.wallMs) ? report.wallMs : null;
  return typed.map((v) => ({
    runId, reportSha256, targetId: known.targetId, checker: v.checker, subject: v.subject, verdict: v.verdict,
    axiomPolicy: policy, axiomsEnforcedBy: isChecker(enforcedBy) ? enforcedBy : null,
    reportWallSeconds: wallMs === null ? null : wallMs / 1000,
    finishedAt: typeof report.finishedAt === "string" ? report.finishedAt : null,
  }));
}

export type LadderState = "done_external" | "done_local" | "partial_local" | "not_run" | "blocked";
export interface LadderStep { step: string; label: string; state: LadderState; detail: string }

const runsOf = (rows: readonly LocalLeanCheck[]) => rows.map((r) => r.runId.slice(0, 8)).filter((id, i, all) => all.indexOf(id) === i).join(", ");
const acceptedCheckers = (rows: readonly LocalLeanCheck[]) => rows.filter((r) => r.verdict === "accepted").map((r) => r.checker).filter((id, i, all) => all.indexOf(id) === i);

/**
 * The MATH-004 verification ladder for THIS installation. Every "done here" and "checked here" state is derived from
 * `local` (this installation's verified Lean reports) and nothing else: with no local run nothing reads as done here.
 * The development record is drawn separately and never feeds a step.
 */
export function verificationLadder(local: readonly LocalLeanCheck[]): readonly LadderStep[] {
  const exportsOf = (id: LeanTargetId) => local.filter((r) => r.targetId === id && r.subject === "export");
  const fixture = local.filter((r) => r.targetId === "fixture/v1");
  const fixtureQualified = LEAN_CHECKERS.every((c) => fixture.some((r) => r.checker === c.id && r.subject === "export" && r.verdict === "accepted")
    && fixture.some((r) => r.checker === c.id && r.subject === "corrupted" && r.verdict === "rejected"));
  const solution = exportsOf("grh-compact-solution@mit-20261125");
  const challenge = exportsOf("grh-compact-challenge@mit-20261125");
  const solutionAccepted = acceptedCheckers(solution);
  const challengeAccepted = acceptedCheckers(challenge);
  const published = [...solution, ...challenge];
  const nanodaEnforced = solution.filter((r) => r.checker === "nanoda" && r.verdict === "accepted" && r.axiomPolicy === "permitted" && r.axiomsEnforcedBy === "nanoda");
  return [
    {
      step: "A", label: "Source revision located",
      state: published.length > 0 ? "done_local" : "not_run",
      detail: published.length > 0
        ? `Five git revisions are pinned by commit and tree in the source registry; this installation's provider hashed the published export bytes against their pins (runs ${runsOf(published)})`
        : "Five git revisions are pinned by commit and tree in the source registry; this installation has not hashed a published export yet",
    },
    { step: "B", label: "External check reports", state: "done_external", detail: "Reported by publishers; linked, not archived" },
    {
      step: "C", label: "Statement review",
      state: challengeAccepted.length > 0 ? "partial_local" : "not_run",
      detail: challenge.length
        ? `The published challenge export was checked here: ${challengeAccepted.length} of ${new Set(challenge.map((r) => r.checker)).size} checkers run here accepted it (runs ${runsOf(challenge)}). Its proofs are sorry: well-typed statements, not proof. Our own challenge export (needs Mathlib oleans) and a full definitional comparison are not offered`
        : "Not run on this installation",
    },
    { step: "D", label: "Local build", state: "blocked", detail: "Not offered: the source-rebuild judge needs bubblewrap user namespaces, which the DGX Spark's AppArmor policy restricts; the proof-check (source replay) operation is unavailable" },
    {
      step: "E", label: "Axiom check",
      state: nanodaEnforced.length > 0 ? "partial_local" : "not_run",
      detail: nanodaEnforced.length > 0
        ? `nanoda accepted the published solution export here with only ${PERMITTED_AXIOMS.join(", ")} permitted (runs ${runsOf(nanodaEnforced)}): the published export, not a source rebuild`
        : solutionAccepted.length > 0 ? "Only nanoda enforces the permitted-axiom list, and it has not accepted the solution export here" : "Not run on this installation",
    },
    {
      step: "F", label: "Kernel replay of the published export",
      state: solutionAccepted.length === LEAN_CHECKERS.length ? "done_local" : solutionAccepted.length > 0 ? "partial_local" : "not_run",
      detail: solutionAccepted.length > 0
        ? `${solutionAccepted.length} of ${LEAN_CHECKERS.length} checkers accepted compact-solution.ndjson.zst here (${solutionAccepted.join(", ")}; runs ${runsOf(solution.filter((r) => r.verdict === "accepted"))})${fixtureQualified ? "; pipeline qualified here on the fixture and its corrupted copy" : ""}`
        : fixtureQualified ? "Pipeline qualified here on the fixture and its corrupted copy; the published export not yet checked here" : "Not run on this installation",
    },
    { step: "G", label: "Independent reproduction", state: "not_run", detail: "Not run" },
  ];
}

/**
 * The theorem catalog's "Local verification" for one declaration on THIS installation, from its local checks only:
 * which checkers accepted the published solution export that holds it, or "Not run on this installation".
 */
export function localDeclarationCheck(name: string, local: readonly LocalLeanCheck[]): string {
  if (!(RH_STATEMENT_DECLARATIONS as readonly string[]).includes(name)) return "Not checkable by the export route: no published export holds this declaration";
  const accepted = local.filter((r) => r.targetId === "grh-compact-solution@mit-20261125" && r.subject === "export" && r.verdict === "accepted");
  if (!accepted.length) return "Not run on this installation";
  return `partial — locally checked published export on this installation: compact-solution.ndjson.zst (pinned hash) accepted by ${acceptedCheckers(accepted).join(", ")} (runs ${runsOf(accepted)}). Not a source rebuild; not evidence that the export came from grh-lean@72fead10.`;
}
