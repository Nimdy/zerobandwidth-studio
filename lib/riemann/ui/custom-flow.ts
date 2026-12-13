/**
 * THE CUSTOM RESEARCH MODE'S READINGS AND REQUESTS (Experiments → Custom research). Pure and browser-safe; nothing here
 * fetches. The form is plain text fields; `buildCustomRequest` turns them into the exact `{apiVersion, custom}` body the
 * server freezes, refusing in words what the server would refuse (the same checks: lib/riemann/custom-research.ts).
 * Every value it sends is an enumerated id, a bounded integer or a finite number — never an expression or code.
 */

import { RIEMANN_API_VERSION, isSha256, isUuid, type RunState } from "@/lib/riemann/contracts";
import { describeRun } from "@/lib/riemann/ui/view-model";
import {
  COMPRESSION_METRICS,
  CUSTOM_REPETITIONS_MAX,
  SWEEP_MAX_POINTS,
  checkCriteria,
  checkOperatorParameters,
  checkSweep,
  checkUserHypothesis,
  customOperator,
  evaluateCompressionCriteria,
  evaluateOperatorCriteria,
  type Comparator,
  type CriterionScope,
  type CustomMethod,
  type CustomVerdict,
  type Criterion,
  type MetricSpec,
  type VerdictTrial,
} from "@/lib/riemann/custom-research";

export interface CriterionDraft { metric: string; comparator: Comparator; threshold: string; scope: CriterionScope }

export interface CustomForm {
  id: string;
  title: string;
  statement: string;
  stoppingRule: string;
  method: CustomMethod;
  // dataset-arms
  datasetRevisionId: string | null;
  candidateArmId: string;
  baselineArmId: string;
  controlArmIds: string[];
  evaluation: "development" | "held_out";
  repetitions: string;
  // operator
  operatorId: string;
  parameters: Record<string, string>;
  bands: number[];
  sweepOn: boolean;
  sweepParameter: string;
  sweepValues: string;
  // both
  seed: string;
  criteria: CriterionDraft[];
  profileId: string;
  parentExperimentRevisionId: string | null;
}

export function metricsFor(method: CustomMethod, operatorId: string): readonly MetricSpec[] {
  return method === "dataset-arms" ? COMPRESSION_METRICS : customOperator(operatorId)?.metrics ?? [];
}

export function defaultCriteria(method: CustomMethod, operatorId: string): CriterionDraft[] {
  if (method === "dataset-arms") {
    return [
      { metric: "size_ratio_vs_baseline", comparator: "<=", threshold: "0.95", scope: "aggregate" },
      { metric: "restoration_verified_fraction", comparator: ">=", threshold: "1", scope: "every_file" },
    ];
  }
  const ops = customOperator(operatorId);
  const out: CriterionDraft[] = [{ metric: "violations", comparator: "==", threshold: "0", scope: "aggregate" }];
  if (ops?.metrics.some((m) => m.id === "max_stop_ratio")) out.push({ metric: "max_stop_ratio", comparator: "<", threshold: "1", scope: "aggregate" });
  return out;
}

export function defaultParameters(operatorId: string): { parameters: Record<string, string>; bands: number[] } {
  const op = customOperator(operatorId);
  const parameters: Record<string, string> = {};
  let bands: number[] = [];
  for (const p of op?.parameters ?? []) {
    if (p.kind === "bands") bands = [...(p.defaultValue as readonly number[])];
    else parameters[p.name] = String(p.defaultValue);
  }
  return { parameters, bands };
}

export function emptyForm(): CustomForm {
  const op = "H-NQR-1";
  const { parameters, bands } = defaultParameters(op);
  return {
    id: "", title: "", statement: "", stoppingRule: "Stop after one run of this revision; a change to the question, a parameter or a criterion is a new revision.",
    method: "dataset-arms", datasetRevisionId: null, candidateArmId: "", baselineArmId: "zstd/v1@3", controlArmIds: ["raw/v1"], evaluation: "development", repetitions: "3",
    operatorId: op, parameters, bands, sweepOn: false, sweepParameter: "", sweepValues: "",
    seed: "1", criteria: defaultCriteria("dataset-arms", op), profileId: "baseline-cpu/v1", parentExperimentRevisionId: null,
  };
}

/** Integers separated by commas or spaces (digits only — never an expression), or null when one is not an integer. */
export function parseSweepValues(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (!parts.length || parts.length > SWEEP_MAX_POINTS) return null;
  if (!parts.every((p) => /^\d{1,15}$/.test(p))) return null;
  return parts.map(Number);
}

/** A threshold typed as a plain decimal (no exponent, no expression). */
function decimal(text: string): number | null {
  const t = text.trim();
  if (!/^-?\d{1,15}(\.\d{1,12})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type CustomRequest = { apiVersion: string; custom: Record<string, unknown> };

/** The exact body Preview and Freeze send, or the problems, in words. */
export function buildCustomRequest(form: CustomForm): { ok: true; request: CustomRequest } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const hypothesis = { id: form.id.trim(), title: form.title, statement: form.statement, stoppingRule: form.stoppingRule };
  const h = checkUserHypothesis(hypothesis);
  if (!h.ok) problems.push(...h.problems);
  const criteria: Criterion[] = [];
  form.criteria.forEach((c, i) => {
    const threshold = decimal(c.threshold);
    if (threshold === null) problems.push(`Criterion ${i + 1}: the threshold must be a plain number.`);
    else criteria.push({ metric: c.metric, comparator: c.comparator, threshold, scope: form.method === "dataset-arms" ? c.scope : "aggregate" });
  });
  const checked = checkCriteria(form.method, form.method === "operator" ? form.operatorId : null, criteria);
  if (!checked.ok && criteria.length === form.criteria.length) problems.push(...checked.problems);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(form.seed)) problems.push("The seed must be 1–128 characters of letters, digits and . _ : / -.");
  const common = {
    hypothesis: h.ok ? h.value : hypothesis, method: form.method, seed: form.seed, criteria,
    budget: { profileId: form.profileId }, parentExperimentRevisionId: form.parentExperimentRevisionId,
  };
  let custom: Record<string, unknown>;
  if (form.method === "dataset-arms") {
    if (!form.datasetRevisionId || !isUuid(form.datasetRevisionId)) problems.push("Choose a frozen dataset revision.");
    if (!form.candidateArmId) problems.push("Choose a candidate arm.");
    if (!form.baselineArmId) problems.push("Choose a baseline arm.");
    if (form.candidateArmId && form.candidateArmId === form.baselineArmId) problems.push("The candidate and the baseline must differ.");
    const controls = form.controlArmIds.filter((a) => a !== form.candidateArmId && a !== form.baselineArmId);
    const reps = /^\d{1,2}$/.test(form.repetitions) ? Number(form.repetitions) : NaN;
    if (!Number.isInteger(reps) || reps < 1 || reps > CUSTOM_REPETITIONS_MAX) problems.push(`Repetitions must be 1–${CUSTOM_REPETITIONS_MAX}.`);
    custom = {
      ...common, datasetRevisionId: form.datasetRevisionId, candidateArmId: form.candidateArmId, baselineArmId: form.baselineArmId,
      controlArmIds: [...controls].sort(), evaluation: form.evaluation, repetitions: reps,
    };
  } else {
    const op = customOperator(form.operatorId);
    if (!op) problems.push("Choose an operator.");
    const parameters: Record<string, number | number[]> = {};
    for (const p of op?.parameters ?? []) {
      if (p.kind === "bands") parameters[p.name] = [...form.bands].sort((a, b) => a - b);
      else {
        const text = (form.parameters[p.name] ?? "").trim();
        parameters[p.name] = /^\d{1,15}$/.test(text) ? Number(text) : NaN;
      }
    }
    let sweep: { parameter: string; values: number[] } | null = null;
    if (form.sweepOn) {
      const values = parseSweepValues(form.sweepValues);
      if (!values) problems.push(`Sweep values: 2–${SWEEP_MAX_POINTS} whole numbers separated by commas.`);
      else sweep = { parameter: form.sweepParameter, values };
    }
    if (op) {
      const pc = checkOperatorParameters(op, parameters);
      if (!pc.ok) problems.push(...pc.problems);
      if (sweep) { const sc = checkSweep(op, sweep); if (!sc.ok) problems.push(...sc.problems); }
    }
    custom = { ...common, operatorId: form.operatorId, parameters, sweep };
  }
  return problems.length ? { ok: false, problems } : { ok: true, request: { apiVersion: RIEMANN_API_VERSION, custom } };
}

// ── Reading the revisions ─────────────────────────────────────────────────────────────────────────────────────────

export interface CustomRevision {
  readonly experimentRevisionId: string;
  readonly hypothesisId: string;
  readonly method: CustomMethod;
  readonly title: string;
  readonly statement: string;
  readonly stoppingRule: string;
  readonly configSha256: string;
  readonly evaluation: string;
  readonly operatorId: string | null;
  readonly parameters: Record<string, number | number[]> | null;
  readonly sweep: { readonly parameter: string; readonly values: readonly number[]; readonly pointIndex: number; readonly sweepSha256: string } | null;
  readonly datasetRevisionId: string | null;
  readonly candidateArmId: string | null;
  readonly baselineArmId: string | null;
  readonly controlArmIds: readonly string[];
  readonly repetitions: number | null;
  readonly seed: string | null;
  readonly criteria: readonly Criterion[];
  readonly parentExperimentRevisionId: string | null;
  readonly createdAt: string | null;
  /** The frozen configuration as served (for export and clone). */
  readonly config: Record<string, unknown>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function parseCustomRevisions(body: unknown): CustomRevision[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  return (Array.isArray(items) ? items : []).flatMap((value) => {
    const r = value && typeof value === "object" ? value as Record<string, unknown> : null;
    if (!r || r.kind !== "custom" || !isUuid(r.experimentRevisionId) || !isSha256(r.configSha256)) return [];
    const h = r.userHypothesis && typeof r.userHypothesis === "object" ? r.userHypothesis as Record<string, unknown> : {};
    const config = r.config && typeof r.config === "object" ? r.config as Record<string, unknown> : {};
    const sweep = r.sweep && typeof r.sweep === "object" ? r.sweep as Record<string, unknown> : null;
    return [{
      experimentRevisionId: r.experimentRevisionId, hypothesisId: String(r.hypothesisId ?? ""), method: r.method === "operator" ? "operator" : "dataset-arms",
      title: str(h.title) ?? "", statement: str(h.statement) ?? "", stoppingRule: str(h.stoppingRule) ?? "",
      configSha256: r.configSha256, evaluation: str(r.evaluation) ?? "development", operatorId: str(r.operatorId),
      parameters: r.parameters && typeof r.parameters === "object" ? r.parameters as Record<string, number | number[]> : null,
      sweep: sweep && typeof sweep.parameter === "string" && Array.isArray(sweep.values) && typeof sweep.pointIndex === "number" && typeof sweep.sweepSha256 === "string"
        ? { parameter: sweep.parameter, values: (sweep.values as unknown[]).filter((v): v is number => typeof v === "number"), pointIndex: sweep.pointIndex, sweepSha256: sweep.sweepSha256 } : null,
      datasetRevisionId: isUuid(r.datasetRevisionId) ? r.datasetRevisionId : null, candidateArmId: str(r.candidateArmId), baselineArmId: str(r.baselineArmId),
      controlArmIds: Array.isArray(r.controlArmIds) ? r.controlArmIds.filter((a): a is string => typeof a === "string") : [],
      repetitions: typeof r.repetitions === "number" ? r.repetitions : null, seed: str(r.seed),
      criteria: Array.isArray(r.criteria) ? r.criteria as Criterion[] : [],
      parentExperimentRevisionId: isUuid(r.parentExperimentRevisionId) ? r.parentExperimentRevisionId : null,
      createdAt: str(r.createdAt), config,
    }];
  });
}

/** CLONE: the form prefilled from a frozen revision, with its id as the new revision's parent. */
export function formFromRevision(rev: CustomRevision): CustomForm {
  const base = emptyForm();
  const parameters: Record<string, string> = {};
  let bands = base.bands;
  for (const [name, value] of Object.entries(rev.parameters ?? {})) {
    if (Array.isArray(value)) bands = [...value];
    else parameters[name] = String(value);
  }
  return {
    ...base,
    id: rev.hypothesisId, title: rev.title, statement: rev.statement, stoppingRule: rev.stoppingRule, method: rev.method,
    datasetRevisionId: rev.datasetRevisionId, candidateArmId: rev.candidateArmId ?? "", baselineArmId: rev.baselineArmId ?? base.baselineArmId,
    controlArmIds: [...rev.controlArmIds], evaluation: rev.evaluation === "held_out" ? "held_out" : "development", repetitions: String(rev.repetitions ?? base.repetitions),
    operatorId: rev.operatorId ?? base.operatorId, parameters: Object.keys(parameters).length ? parameters : base.parameters, bands,
    sweepOn: Boolean(rev.sweep), sweepParameter: rev.sweep?.parameter ?? "", sweepValues: rev.sweep ? rev.sweep.values.join(", ") : "",
    seed: rev.seed ?? base.seed,
    criteria: rev.criteria.map((c) => ({ metric: c.metric, comparator: c.comparator, threshold: String(c.threshold), scope: c.scope })),
    profileId: typeof (rev.config.budget as { profileId?: unknown } | undefined)?.profileId === "string" ? (rev.config.budget as { profileId: string }).profileId : base.profileId,
    parentExperimentRevisionId: rev.experimentRevisionId,
  };
}

/** The verdict re-derived on the page from a verified report (the server's results index carries the same reading). */
export function verdictOf(rev: CustomRevision, report: Record<string, unknown> | null): CustomVerdict | null {
  if (!report) return null;
  if (rev.method === "dataset-arms") {
    const trials = Array.isArray(report.trials) ? report.trials as VerdictTrial[] : [];
    return evaluateCompressionCriteria(trials, { candidateArmId: rev.candidateArmId ?? "", baselineArmId: rev.baselineArmId ?? "", criteria: rev.criteria });
  }
  return evaluateOperatorCriteria(report, { operatorId: rev.operatorId ?? "", criteria: rev.criteria });
}

export const CUSTOM_EXPORT_SCHEMA = "riemann-custom-export/v1";

/**
 * EXPORT: the frozen configuration and its SHA-256, the run's verified report as served with its SHA-256, every trial
 * record, and the verdict re-derived from them. Built from GET responses only.
 */
export function exportBundle(input: {
  revision: CustomRevision; runId: string | null; report: unknown; reportSha256: string | null; trials: readonly unknown[]; exportedAt: string;
}): Record<string, unknown> {
  const report = input.report && typeof input.report === "object" ? input.report as Record<string, unknown> : null;
  const verdict = verdictOf(input.revision, report);
  return {
    schema: CUSTOM_EXPORT_SCHEMA,
    exportedAt: input.exportedAt,
    note: "A user-defined research record: its criterion is the operator's own, never a qualification of a frozen hypothesis or a profile admission.",
    experimentRevisionId: input.revision.experimentRevisionId,
    configSha256: input.revision.configSha256,
    config: input.revision.config,
    runId: input.runId,
    reportSha256: input.reportSha256,
    report: report ?? null,
    trialCount: input.trials.length,
    trials: input.trials,
    verdict,
  };
}

/**
 * The status line after Run / Run every sweep point: it follows the admitted run's recorded state, so "Run admitted."
 * does not outlive a run that has since been cancelled, failed or completed. `run` is the last admitted run as the
 * Lab last read it (null until it is read: the admission message stands).
 */
export function admittedRunLine(message: string, count: number, run: { readonly runId: string; readonly state: RunState; readonly stopRequested?: boolean } | null): string {
  if (!run) return message;
  const display = describeRun({ state: run.state, stopRequested: run.stopRequested ?? false });
  const id = run.runId.slice(0, 8);
  if (display.active && !run.stopRequested) return count > 1 ? `${message} Latest run ${id}: ${display.label}.` : `Run ${id} admitted: ${display.label}.`;
  return count > 1 ? `${count} runs admitted; latest run ${id}: ${display.label}.` : `Run ${id}: ${display.label}.`;
}
