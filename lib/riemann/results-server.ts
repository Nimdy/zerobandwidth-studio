import "server-only";

import { RiemannContractError, TERMINAL_RUN_STATES, type RiemannError, type RunState } from "./contracts";
import {
  getBenchmarkReport,
  getExperimentRevision,
  getExperimentRun,
  getResearchReport,
  getResearchRun,
  listRuns,
  type RiemannRunView,
} from "./store-server";
import { verifiedRunReport } from "./experiment-server";
import { atlasHeadline } from "./atlas-server";
import { evaluateHCmp2 } from "./benchmarks/h-cmp-2";
import { evaluateHCmp3 } from "./benchmarks/h-cmp-3";
import type { TrialRecord } from "./benchmarks/trial";
import { customConfigOfRun, customVerdictOfReport } from "./custom-research-server";
import { CUSTOM_VERDICT_LABEL, type CustomVerdictWord } from "./custom-research";

/**
 * RESULTS (GET /api/riemann/results?limit=&cursor=): every run, newest first, as what it FOUND, so the Lab can open
 * the most recent meaningful result. Read-only.
 *
 *  - executionState is the run's state, nothing more. A run refused at preflight is listed with "refused" and its
 *    reason; failed and cancelled runs are listed too. (A request refused before admission creates no run and so no
 *    row: the route that refused it answered the request.)
 *  - hypothesisResult is READ from the run's report after that report verifies (verifiedRunReport: stored bytes
 *    re-hashed, records re-checked), through the lane's entry in VERDICT_READERS and the vocabulary table
 *    VERDICT_VOCABULARY. It is null when the lane's report carries no verdict, when the run has no report, or when the
 *    report does not verify — never inferred from execution success. A computation, pack, verify or restore tests no
 *    hypothesis: "not_applicable".
 *  - headline is at most four real numbers taken from the verified report by the lane's HEADLINES entry ([] when
 *    there is no verified report).
 * Only the reports of the page's own items are verified (≤ 100 per page).
 */

export type HypothesisResult = "supported" | "not_supported" | "inconclusive" | "not_applicable";
export interface Headline { label: string; value: number; unit: string }
export type HeadlineReader = (report: Record<string, unknown>) => Headline[];
export type ResultKind = "experiment" | "computation" | "pack" | "verify" | "restore" | "proof-check" | "benchmark";

export interface ResultItem {
  runId: string;
  kind: ResultKind;
  /** The hypothesis id (experiments) or the computation kind ("zeta-zeros", …); the operation otherwise. Additive. */
  lane: string;
  hypothesisId: string | null;
  purpose: "development" | "qualification" | null;
  executionState: RunState;
  hypothesisResult: HypothesisResult | null;
  /** Where hypothesisResult was read (a report field or the frozen decision rule over the report's trials); additive. */
  hypothesisResultBasis: string | null;
  /** Whether the run's report verified now (null: the run has no report). Additive. */
  reportVerified: boolean | null;
  headline: Headline[];
  completedAt: string | null;
  /** The run's recorded reason (refused, failed or cancelled); null otherwise. Additive. */
  reason: RiemannError | null;
  /**
   * Additive (custom research, 2026-12-01): true when the run tests an operator's OWN hypothesis (a `U-` id). Such a
   * run never carries a hypothesisResult (that vocabulary belongs to the frozen rules); its outcome is `userCriterion`,
   * the user-defined criterion re-derived from the verified report — never a qualification.
   */
  userDefined: boolean;
  userCriterion: { verdict: CustomVerdictWord; label: typeof CUSTOM_VERDICT_LABEL; qualified: false; basis: string } | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Json : null);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Report verdict words → the four results. Every word a frozen lane's report or frozen rule can produce is listed. */
export const VERDICT_VOCABULARY: Readonly<Record<string, HypothesisResult>> = {
  // H-SPEC-1 report.summary.hypothesisResult (lib/riemann/research/spectral/experiment.ts): the frozen verdict.
  supported_on_some_families: "supported",
  not_supported: "not_supported",
  inconclusive: "inconclusive",
  // H-CMP-2 frozen rule evaluateHCmp2(...).verdict (lib/riemann/benchmarks/h-cmp-2.ts).
  supported: "supported",
  invalid: "inconclusive",
};

export interface VerdictReading { word: string; basis: string }
/** Per lane, where its verdict is written. A lane absent here has no verdict in its report: hypothesisResult null. */
export const VERDICT_READERS: Readonly<Record<string, (report: Json, purpose: "development" | "qualification" | null) => VerdictReading | null>> = {
  "H-SPEC-1": (report) => {
    const word = obj(report.summary)?.hypothesisResult;
    return typeof word === "string" ? { word, basis: "report.summary.hypothesisResult" } : null;
  },
  // The P08 follow-ons: the provider writes the frozen word; the verifier re-derives it from the report's counts
  // (research-lanes-server.ts consequenceVerdictProblem). A development run decides nothing.
  ...Object.fromEntries(["H-NQR-1", "H-GAP-1", "H-APR-1"].map((id) => [id, (report: Json, purpose: "development" | "qualification" | null) => {
    const word = obj(report.summary)?.hypothesisResult;
    return purpose === "qualification" && typeof word === "string" ? { word, basis: "report.summary.hypothesisResult (frozen follow-on rule, re-derived by the verifier)" } : null;
  }])),
  // H-CMP-2's report (a riemann-bench-report) carries its trials, and the hypothesis's frozen primary metric names
  // evaluateHCmp2 over those verified timed trials as the decision. It decides only on held_out: a development run's
  // report decides nothing (null).
  "H-CMP-2": (report, purpose) => {
    if (purpose !== "qualification" || !Array.isArray(report.trials)) return null;
    const evaluation = evaluateHCmp2(report.trials as TrialRecord[]);
    return evaluation.decides ? { word: evaluation.verdict, basis: "frozen rule evaluateHCmp2 over the verified report's held_out trials" } : null;
  },
  // H-CMP-3 (P16-T05): the same report shape; evaluateHCmp3's combined verdict (size, latency, conformance).
  "H-CMP-3": (report, purpose) => {
    if (purpose !== "qualification" || !Array.isArray(report.trials)) return null;
    const evaluation = evaluateHCmp3(report.trials as TrialRecord[]);
    return evaluation.decides ? { word: evaluation.verdict, basis: "frozen rule evaluateHCmp3 over the verified report's held_out trials" } : null;
  },
};

function h(label: string, value: unknown, unit: string): Headline[] {
  return finite(value) ? [{ label, value, unit }] : [];
}

function benchFailures(report: Json): number | null {
  const outcomes = obj(obj(report.derived)?.outcomes);
  if (!outcomes) return null;
  const n = (k: string) => (finite(outcomes[k]) ? outcomes[k] as number : 0);
  return n("failed") + n("timeout") + n("cancelled");
}

/** At most four real numbers per lane, read from the verified report. Extend by adding a lane key. */
export const HEADLINES: Record<string, HeadlineReader> = {
  "zeta-domain": (r) => atlasHeadline("zeta-domain", r),
  "hardy-z": (r) => atlasHeadline("hardy-z", r),
  "prime-counting": (r) => atlasHeadline("prime-counting", r),
  "key-space-certificate": (r) => atlasHeadline("key-space-certificate", r),
  "key-space-toy": (r) => atlasHeadline("key-space-toy", r),
  "zeta-zeros": (r) => [
    ...h("Zeros computed", obj(r.zeros)?.count, "zeros"),
    ...h("Largest uncertainty", obj(r.accuracy)?.uncertaintyMax, "t"),
    ...h("Count mismatches", Array.isArray(obj(r.counts)?.mismatches) ? (obj(r.counts)!.mismatches as unknown[]).length : null, "checks"),
    ...h("Highest ordinate", obj(obj(r.accuracy)?.lastZero)?.t, "t"),
  ],
  "H-ARITH-1": (r) => {
    const s = obj(r.summary);
    const verdicts = obj(s?.verdicts);
    return [
      ...h("Checkpoints run", s?.checkpointsRun, "checkpoints"),
      ...h("Enclosures contained", verdicts ? (verdicts.contained ?? 0) : null, "checkpoints"),
      ...h("Enclosures violated", verdicts ? (verdicts.violated ?? 0) : null, "checkpoints"),
      ...h("Certified blocks", obj(s?.coverage)?.certified, "blocks"),
    ];
  },
  "H-PRIM-1": (r) => {
    const s = obj(r.summary);
    return [...h("Trials run", s?.trialsRun, "trials"), ...h("Failures", s?.failures, "trials")];
  },
  ...Object.fromEntries(["H-NQR-1", "H-GAP-1", "H-APR-1"].map((id) => [id, (r: Json) => {
    const s = obj(r.summary);
    const v = obj(s?.verdicts);
    const groups = Array.isArray(s?.groups) ? (s!.groups as unknown[]).map(obj) : [];
    const ratios = groups.map((g) => g?.maxRatioApprox).filter(finite);
    return [
      ...h("Instances checked", s?.instances, "instances"),
      ...h("Within the bound", v?.within_bound, "instances"),
      ...h("Failures", v ? (finite(v.bound_violated) ? v.bound_violated : 0) + (finite(v.method_disagreement) ? v.method_disagreement : 0) : null, "instances"),
      ...h("Largest stop ÷ bound", ratios.length ? Math.max(...ratios) : null, "ratio"),
    ];
  }])),
  "H-SPEC-1": (r) => {
    const s = obj(r.summary);
    const dev = obj(s?.development);
    const held = obj(s?.heldOut);
    return [
      ...h("Development trials", dev?.trials, "trials"),
      ...h("Held-out trials", held?.trials, "trials"),
      ...h("Held-out losses", s?.heldOutLosses, "comparisons"),
      ...h("Failed trials", finite(dev?.failed) && finite(held?.failed) ? (dev!.failed as number) + (held!.failed as number) : null, "trials"),
    ];
  },
  "H-CMP-1": (r) => {
    const plan = obj(r.plan);
    return [
      ...h("Trials", r.trialCount, "trials"),
      ...h("Failed trials", benchFailures(r), "trials"),
      ...h("Arms", Array.isArray(plan?.armIds) ? (plan!.armIds as unknown[]).length : null, "arms"),
      ...h("Files", Array.isArray(plan?.fileIds) ? (plan!.fileIds as unknown[]).length : null, "files"),
    ];
  },
  "H-CMP-2": (r) => {
    const evaluation = Array.isArray(r.trials) ? evaluateHCmp2(r.trials as TrialRecord[]) : null;
    return [
      ...h("Aggregate size vs zstd/v1@3", evaluation?.aggregate.ratio, "ratio"),
      ...h("Trials", r.trialCount, "trials"),
      ...h("Failed trials", benchFailures(r), "trials"),
      ...h("Worst per-file excess", evaluation?.worstCase.worstExcessBytes, "bytes"),
    ];
  },
  "H-CMP-3": (r) => {
    const evaluation = Array.isArray(r.trials) ? evaluateHCmp3(r.trials as TrialRecord[]) : null;
    return [
      ...h("Aggregate size vs zstd/v1@3", evaluation?.size.aggregate.ratio, "ratio"),
      ...h("Native ÷ TypeScript encode", evaluation?.latency.aggregate.ratio, "ratio"),
      ...h("Trials", r.trialCount, "trials"),
      ...h("Failed trials", benchFailures(r), "trials"),
    ];
  },
};

function hasReport(runId: string): boolean {
  return getResearchReport(runId) !== null || getBenchmarkReport(runId) !== null;
}

async function resultOf(run: RiemannRunView): Promise<ResultItem> {
  const research = getResearchRun(run.runId);
  const experimentRun = research ? null : getExperimentRun(run.runId);
  let kind: ResultKind;
  let lane: string;
  let hypothesisId: string | null = null;
  let purpose: "development" | "qualification" | null = null;
  if (research?.kind === "computation") { kind = "computation"; lane = research.lane; }
  else if (research) { kind = "experiment"; lane = research.lane; hypothesisId = research.lane; purpose = research.purpose === "computation" ? null : research.purpose; }
  else if (experimentRun) {
    kind = "experiment";
    hypothesisId = getExperimentRevision(experimentRun.experimentRevisionId)?.hypothesisId ?? run.hypothesisId;
    lane = hypothesisId ?? "benchmark";
    purpose = experimentRun.purpose;
  } else { kind = run.operation; lane = run.operation; }

  let report: Json | null = null;
  let reportVerified: boolean | null = null;
  if (hasReport(run.runId)) {
    try { report = (await verifiedRunReport(run.runId)).report as Json; reportVerified = true; }
    catch (error) { if (!(error instanceof RiemannContractError)) throw error; reportVerified = false; }
  }

  let hypothesisResult: HypothesisResult | null = null;
  let hypothesisResultBasis: string | null = null;
  const custom = kind === "experiment" ? customConfigOfRun(run.runId) : null;
  let userCriterion: ResultItem["userCriterion"] = null;
  let customHeadline: Headline[] = [];
  if (custom) {
    // A custom revision: the user-defined criterion over the verified report, and no frozen-vocabulary verdict at all.
    if (report) {
      const verdict = customVerdictOfReport(custom, report);
      userCriterion = { verdict: verdict.verdict, label: CUSTOM_VERDICT_LABEL, qualified: false, basis: "user-defined criterion over the verified report (lib/riemann/custom-research.ts)" };
      customHeadline = verdict.criteria.flatMap((c) => (finite(c.observed) ? [{ label: c.label, value: c.observed, unit: c.unit }] : []));
    }
  } else if (kind !== "experiment") { hypothesisResult = "not_applicable"; hypothesisResultBasis = "not a hypothesis test"; }
  else if (report) {
    const reader = VERDICT_READERS[lane];
    const reading = reader ? reader(report, purpose) : null;
    const mapped = reading ? VERDICT_VOCABULARY[reading.word] : undefined;
    if (reading && mapped) { hypothesisResult = mapped; hypothesisResultBasis = reading.basis; }
  }
  const reader = custom ? null : HEADLINES[lane];
  const headline = (custom ? customHeadline : report && reader ? reader(report) : []).filter((x) => finite(x.value)).slice(0, 4);
  return {
    runId: run.runId, kind, lane, hypothesisId, purpose, executionState: run.state,
    hypothesisResult, hypothesisResultBasis, reportVerified, headline,
    completedAt: TERMINAL_RUN_STATES.has(run.state) ? run.updatedAt : null,
    reason: run.reason,
    userDefined: custom !== null,
    userCriterion,
  };
}

// A results cursor wraps the run list's own keyset cursor, so it cannot be replayed against /runs or vice versa.
function wrapCursor(inner: string | null): string | null {
  return inner === null ? null : Buffer.from(JSON.stringify({ v: 1, tag: "results", inner })).toString("base64url");
}

function unwrapCursor(cursor: string | null | undefined): string | null {
  if (!cursor) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { parsed = null; }
  const c = obj(parsed);
  if (!c || c.v !== 1 || c.tag !== "results" || typeof c.inner !== "string") {
    throw new RiemannContractError("SPEC_INVALID", "The cursor is malformed or belongs to a different list.");
  }
  return c.inner;
}

/** A research lane name a results filter may carry (a frozen hypothesis, a U- hypothesis or a computation kind). */
export const RESULTS_LANE = /^[A-Za-z0-9][A-Za-z0-9-]{0,47}$/;

/**
 * `lane` (additive): only runs bound to that research lane, e.g. "lean-export-check" — so an installation can list
 * every check it ran without paging its whole history. The cursor is bound to the lane like any run filter.
 */
export async function resultsPage(input: { cursor?: string | null; limit?: number; lane?: string | null }): Promise<{ items: ResultItem[]; nextCursor: string | null }> {
  if (input.lane !== undefined && input.lane !== null && !RESULTS_LANE.test(input.lane)) throw new RiemannContractError("SPEC_INVALID", "lane must name a research lane.");
  const page = listRuns({ cursor: unwrapCursor(input.cursor), limit: input.limit, filter: input.lane ? { lane: input.lane } : {} });
  const items: ResultItem[] = [];
  for (const run of page.items) items.push(await resultOf(run));
  return { items, nextCursor: wrapCursor(page.nextCursor) };
}
