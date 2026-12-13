/**
 * CUSTOM RESEARCH (2026-12-01): an operator's OWN hypothesis, frozen inside an experiment revision's configuration and
 * run on the registered, bounded operators the Lab already has. Pure data and pure functions, browser-safe: the
 * server (custom-research-server.ts) validates and freezes with these, the Lab renders the same catalogs and the same
 * verdict function.
 *
 *  - A USER HYPOTHESIS has an id in its own namespace, `U-<slug>`, which can never collide with a frozen `H-*`
 *    record, plus a title, a statement and a stopping rule. It is not a registry entry: it exists only inside the
 *    frozen configuration of the revision(s) that test it, and changing any word of it makes a new revision.
 *  - METHODS: "dataset-arms" (any registered compression arm as candidate, baseline and controls, over the operator's
 *    own dataset revision, run by the benchmark provider) or "operator" (one of the registered arithmetic operators,
 *    with numeric parameters inside the bounds below, run by the arithmetic provider on its DEVELOPMENT scope only).
 *  - CRITERIA are chosen from metrics the verified reports already record, each with a comparator and a threshold.
 *    The verdict is computed by `evaluateCompressionCriteria` / `evaluateOperatorCriteria` from the VERIFIED report;
 *    it is labelled "user-defined criterion" and is never a qualification: `qualified` is the constant false.
 *  - A SWEEP is a declared list of values for ONE operator parameter; each value is its own frozen revision (one run
 *    per point, the provider's own unit), at most SWEEP_MAX_POINTS of them.
 * Nothing here accepts code, an expression, a path or a URL: every member is an enumerated id or a bounded number.
 */

import { H_ARITH_1_PROTOCOL } from "./research/arith/protocol";
import { H_PRIM_1_PROTOCOL } from "./research/primality/protocol";
import { H_APR_1_PROTOCOL, H_GAP_1_PROTOCOL, H_NQR_1_PROTOCOL, gapDevelopmentCheckpoints } from "./research/consequences/protocol";

export const CUSTOM_CONFIG_SCHEMA = "riemann-custom-experiment-config/v1";
export const CUSTOM_VERDICT_SCHEMA = "riemann-custom-verdict/v1";
export const CUSTOM_VERDICT_LABEL = "user-defined criterion";
/** The deep-link value of the Experiments view's custom research mode. */
export const CUSTOM_RESEARCH_MODE = "custom";

/** `U-` then a lowercase slug of 2–48 characters: never an `H-*` id, never a path. */
export const USER_HYPOTHESIS_ID = /^U-[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;
export const TITLE_MAX = 120;
export const STATEMENT_MAX = 2000;
export const STOPPING_RULE_MAX = 600;
export const CRITERIA_MAX = 8;
export const SWEEP_MAX_POINTS = 8;
export const CUSTOM_REPETITIONS_MAX = 20;
export const CUSTOM_CONTROL_ARMS_MAX = 16;

export type CustomMethod = "dataset-arms" | "operator";
export type Comparator = "<=" | "<" | ">=" | ">" | "==";
export const COMPARATORS: readonly Comparator[] = ["<=", "<", ">=", ">", "=="];
export type CriterionScope = "aggregate" | "every_file";

export interface UserHypothesis {
  readonly id: string;
  readonly title: string;
  readonly statement: string;
  readonly stoppingRule: string;
}

export interface Criterion {
  readonly metric: string;
  readonly comparator: Comparator;
  readonly threshold: number;
  readonly scope: CriterionScope;
}

export function isUserHypothesisId(value: unknown): value is string {
  return typeof value === "string" && USER_HYPOTHESIS_ID.test(value);
}

/** Display text: no control characters, trimmed, 1..max characters. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (t.length < 1 || t.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(t)) return null;
  return t;
}

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problems: string[] };

export function checkUserHypothesis(raw: unknown): Checked<UserHypothesis> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!r) return { ok: false, problems: ["hypothesis must be an object."] };
  const problems: string[] = [];
  const extra = Object.keys(r).filter((k) => !["id", "title", "statement", "stoppingRule"].includes(k));
  if (extra.length) problems.push(`hypothesis has unknown fields: ${extra.slice(0, 4).join(", ")}.`);
  if (!isUserHypothesisId(r.id)) problems.push("hypothesis.id must be U- followed by 2–48 lowercase letters, digits or dashes (H-* ids belong to the frozen protocols).");
  const title = text(r.title, TITLE_MAX);
  if (!title) problems.push(`hypothesis.title must be 1–${TITLE_MAX} characters of text.`);
  const statement = text(r.statement, STATEMENT_MAX);
  if (!statement) problems.push(`hypothesis.statement must be 1–${STATEMENT_MAX} characters of text.`);
  const stoppingRule = text(r.stoppingRule, STOPPING_RULE_MAX);
  if (!stoppingRule) problems.push(`hypothesis.stoppingRule must be 1–${STOPPING_RULE_MAX} characters of text.`);
  if (problems.length) return { ok: false, problems };
  return { ok: true, value: { id: r.id as string, title: title!, statement: statement!, stoppingRule: stoppingRule! } };
}

// ---------------------------------------------------------------------------------------------------------------
// Metrics

export interface MetricSpec {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  /** Where in the verified report the value is read (for the evidence and the docs). */
  readonly source: string;
  readonly scopes: readonly CriterionScope[];
}

/** Compression metrics, read from the verified report's timed trials of the candidate (and the baseline). */
export const COMPRESSION_METRICS: readonly MetricSpec[] = [
  { id: "candidate_bytes", label: "Total delivered bytes of the candidate", unit: "bytes", source: "report.trials[].outputBytes (timed, candidate)", scopes: ["aggregate", "every_file"] },
  { id: "size_ratio_vs_baseline", label: "Size ratio, candidate ÷ baseline", unit: "ratio", source: "Σ candidate outputBytes ÷ Σ baseline outputBytes (timed)", scopes: ["aggregate", "every_file"] },
  { id: "median_encode_ms", label: "Median encode time of the candidate", unit: "ms", source: "median of report.trials[].encodeNs (timed, candidate); aggregate = Σ per-file medians", scopes: ["aggregate", "every_file"] },
  { id: "median_decode_ms", label: "Median decode time of the candidate", unit: "ms", source: "median of report.trials[].decodeNs (timed, candidate); aggregate = Σ per-file medians", scopes: ["aggregate", "every_file"] },
  { id: "restoration_verified_fraction", label: "Restoration-verified fraction of the candidate's trials", unit: "fraction", source: "ok ∧ restorationVerified ∧ independentVerification = passed, over the candidate's timed trials", scopes: ["aggregate", "every_file"] },
];

const VIOLATIONS: MetricSpec = { id: "violations", label: "Correctness failures", unit: "count", source: "violations and method disagreements in report.summary", scopes: ["aggregate"] };
const UNDECIDED: MetricSpec = { id: "undecided", label: "Undecided comparisons", unit: "count", source: "report.summary.verdicts.undecided (consequence) or coverage.indeterminate (ψ enclosure)", scopes: ["aggregate"] };
const INSTANCES: MetricSpec = { id: "instances", label: "Instances checked (coverage)", unit: "count", source: "report.summary.instances / checkpointsRun / trialsRun", scopes: ["aggregate"] };
const STOP_RATIO: MetricSpec = { id: "max_stop_ratio", label: "Largest stop ÷ bound", unit: "ratio", source: "max of report.summary.groups[].maxRatioApprox", scopes: ["aggregate"] };
const WALL: MetricSpec = { id: "wall_seconds", label: "Provider wall time", unit: "s", source: "report.wallNs ÷ 10⁹", scopes: ["aggregate"] };

// ---------------------------------------------------------------------------------------------------------------
// Operators

export interface ParameterSpec {
  readonly name: string;
  readonly label: string;
  readonly kind: "integer" | "bands";
  /** integer: inclusive bounds; bands: the allowed members. */
  readonly min: number;
  readonly max: number;
  readonly members: readonly number[] | null;
  readonly defaultValue: number | readonly number[];
  readonly help: string;
  /** Whether a sweep may vary this parameter. */
  readonly sweepable: boolean;
}

export interface OperatorSpec {
  readonly operatorId: "H-ARITH-1" | "H-PRIM-1" | "H-NQR-1" | "H-GAP-1" | "H-APR-1";
  readonly label: string;
  readonly method: string;
  readonly controls: readonly string[];
  readonly parameters: readonly ParameterSpec[];
  readonly metrics: readonly MetricSpec[];
}

const GAP_CHECKPOINTS = gapDevelopmentCheckpoints().length;

export const CUSTOM_OPERATORS: readonly OperatorSpec[] = [
  {
    operatorId: "H-NQR-1",
    label: "Least quadratic non-residue against (log q)²",
    method: "Bounded Jacobi-symbol search 2, 3, … below the GRH bound (log q)², certified by outward-rounded intervals.",
    controls: ["Unbounded search to the first non-residue", "Euler's criterion on every n(q)", "Randomised Las Vegas search (seeded)"],
    parameters: [
      { name: "exhaustiveLimit", label: "Every prime q up to", kind: "integer", min: 5, max: H_NQR_1_PROTOCOL.developmentExhaustiveMax, members: null, defaultValue: 100_000, help: `Every prime 5 ≤ q ≤ this value (at most ${H_NQR_1_PROTOCOL.developmentExhaustiveMax.toLocaleString("en-US")}).`, sweepable: true },
      { name: "samplesPerGroup", label: "Sampled primes per band and class", kind: "integer", min: 0, max: H_NQR_1_PROTOCOL.samplesPerClassPerBand, members: null, defaultValue: 16, help: `Seeded primes per class at ${H_NQR_1_PROTOCOL.developmentBands.join(" and ")} bits (0–${H_NQR_1_PROTOCOL.samplesPerClassPerBand}).`, sweepable: true },
    ],
    metrics: [VIOLATIONS, UNDECIDED, INSTANCES, STOP_RATIO, WALL],
  },
  {
    operatorId: "H-GAP-1",
    label: "Next prime against the RH window (22/25)·√x·log x",
    method: "Certified windows (CMS Theorem 5 and the Schoenfeld-derived window) against an exact next-prime search.",
    controls: ["Plain next-prime search by exact primality", "Exhaustive consecutive-prime coverage"],
    parameters: [
      { name: "exhaustiveLimit", label: "Every real x in [4, X] up to X", kind: "integer", min: 5, max: H_GAP_1_PROTOCOL.developmentCoverageMax, members: null, defaultValue: 1_000_000, help: `Coverage top X (at most ${H_GAP_1_PROTOCOL.developmentCoverageMax.toLocaleString("en-US")}).`, sweepable: true },
      { name: "samplesPerGroup", label: "Checkpoints kept", kind: "integer", min: 0, max: GAP_CHECKPOINTS, members: null, defaultValue: 200, help: `A prefix of the frozen development checkpoints (0–${GAP_CHECKPOINTS}).`, sweepable: true },
    ],
    metrics: [VIOLATIONS, UNDECIDED, INSTANCES, STOP_RATIO, WALL],
  },
  {
    operatorId: "H-APR-1",
    label: "Least prime in a progression against (φ(q)·log q)²",
    method: "Bounded progression search a, a + q, … below the GRH bound, compared exactly.",
    controls: ["Unbounded progression search with exact primality"],
    parameters: [
      { name: "exhaustiveLimit", label: "Every modulus q up to", kind: "integer", min: 4, max: H_APR_1_PROTOCOL.developmentMaxModulus, members: null, defaultValue: 200, help: `Every modulus 4 ≤ q ≤ this value with every reduced residue (at most ${H_APR_1_PROTOCOL.developmentMaxModulus}).`, sweepable: true },
    ],
    metrics: [VIOLATIONS, UNDECIDED, INSTANCES, STOP_RATIO, WALL],
  },
  {
    operatorId: "H-ARITH-1",
    label: "Schoenfeld enclosure of ψ(x)",
    method: "Interval [x − √x·log²x/(8π), x + √x·log²x/(8π)] in outward-rounded arithmetic at a chosen precision, against exact ψ(x) by sieve over the development grid.",
    controls: ["Exact ψ(x) by prime-power sieve"],
    parameters: [
      { name: "prec", label: "Interval precision (bits)", kind: "integer", min: 32, max: 256, members: null, defaultValue: 64, help: "Working precision of the outward-rounded enclosure, 32–256 bits.", sweepable: true },
    ],
    metrics: [VIOLATIONS, UNDECIDED, INSTANCES, WALL],
  },
  {
    operatorId: "H-PRIM-1",
    label: "Miller–Bach primality against established truth",
    method: "Miller's test with all bases below 2·ln²n, against range-proven base sets, a probabilistic test and exact truth.",
    controls: ["Range-proven deterministic base sets", "20-round probabilistic Miller–Rabin", "Exact reference / certificates"],
    parameters: [
      { name: "bands", label: "Bit-length bands", kind: "bands", min: 1, max: H_PRIM_1_PROTOCOL.developmentBands.length, members: H_PRIM_1_PROTOCOL.developmentBands, defaultValue: [16, 24, 32], help: `Any of the development bands ${H_PRIM_1_PROTOCOL.developmentBands.join(", ")}.`, sweepable: false },
      { name: "perClassPerBand", label: "Numbers per class and band", kind: "integer", min: 1, max: 100, members: null, defaultValue: 10, help: "1–100 per class (prime, random odd, Carmichael, base-2 strong pseudoprime, semiprime) and band.", sweepable: true },
    ],
    metrics: [VIOLATIONS, INSTANCES, WALL],
  },
];

export function customOperator(operatorId: unknown): OperatorSpec | null {
  return CUSTOM_OPERATORS.find((o) => o.operatorId === operatorId) ?? null;
}

export function metricSpec(method: CustomMethod, metric: string, operatorId: string | null = null): MetricSpec | null {
  if (method === "dataset-arms") return COMPRESSION_METRICS.find((m) => m.id === metric) ?? null;
  return customOperator(operatorId)?.metrics.find((m) => m.id === metric) ?? null;
}

export type OperatorParameters = Record<string, number | number[]>;

/** One parameter value inside its declared bounds, or the problem. */
export function checkParameter(spec: ParameterSpec, value: unknown): string | null {
  if (spec.kind === "bands") {
    if (!Array.isArray(value) || value.length < spec.min || value.length > spec.max) return `${spec.name} must list ${spec.min}–${spec.max} bands.`;
    if (!value.every((v) => Number.isInteger(v) && (spec.members ?? []).includes(v as number))) return `${spec.name} must be members of ${(spec.members ?? []).join(", ")}.`;
    if (new Set(value).size !== value.length || !value.every((v, i) => i === 0 || (v as number) > (value[i - 1] as number))) return `${spec.name} must be ascending and distinct.`;
    return null;
  }
  if (!Number.isSafeInteger(value) || (value as number) < spec.min || (value as number) > spec.max) return `${spec.name} must be an integer from ${spec.min} to ${spec.max}.`;
  return null;
}

/** Every parameter of the operator, each present and inside its bounds (unknown names refused). */
export function checkOperatorParameters(operator: OperatorSpec, raw: unknown): Checked<OperatorParameters> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!r) return { ok: false, problems: ["parameters must be an object."] };
  const problems: string[] = [];
  const names = operator.parameters.map((p) => p.name);
  const extra = Object.keys(r).filter((k) => !names.includes(k));
  if (extra.length) problems.push(`Unknown parameters for ${operator.operatorId}: ${extra.slice(0, 4).join(", ")}.`);
  const value: OperatorParameters = {};
  for (const spec of operator.parameters) {
    const problem = checkParameter(spec, r[spec.name]);
    if (problem) problems.push(problem);
    else value[spec.name] = Array.isArray(r[spec.name]) ? [...(r[spec.name] as number[])] : (r[spec.name] as number);
  }
  return problems.length ? { ok: false, problems } : { ok: true, value };
}

export interface Sweep { readonly parameter: string; readonly values: readonly number[] }

/** A sweep: one sweepable integer parameter of the operator and 2..SWEEP_MAX_POINTS distinct ascending values in bounds. */
export function checkSweep(operator: OperatorSpec, raw: unknown): Checked<Sweep | null> {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!r) return { ok: false, problems: ["sweep must be null or an object."] };
  const extra = Object.keys(r).filter((k) => k !== "parameter" && k !== "values");
  if (extra.length) return { ok: false, problems: [`sweep has unknown fields: ${extra.slice(0, 4).join(", ")}.`] };
  const spec = operator.parameters.find((p) => p.name === r.parameter);
  if (!spec || !spec.sweepable || spec.kind !== "integer") return { ok: false, problems: [`sweep.parameter must be one of ${operator.parameters.filter((p) => p.sweepable).map((p) => p.name).join(", ")}.`] };
  const values = r.values;
  if (!Array.isArray(values) || values.length < 2 || values.length > SWEEP_MAX_POINTS) return { ok: false, problems: [`sweep.values must list 2–${SWEEP_MAX_POINTS} values.`] };
  for (const v of values) { const p = checkParameter(spec, v); if (p) return { ok: false, problems: [`sweep.values: ${p}`] }; }
  if (!values.every((v, i) => i === 0 || (v as number) > (values[i - 1] as number))) return { ok: false, problems: ["sweep.values must be ascending and distinct."] };
  return { ok: true, value: { parameter: spec.name, values: [...(values as number[])] } };
}

export function checkCriteria(method: CustomMethod, operatorId: string | null, raw: unknown): Checked<Criterion[]> {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CRITERIA_MAX) return { ok: false, problems: [`criteria must list 1–${CRITERIA_MAX} criteria.`] };
  const problems: string[] = [];
  const out: Criterion[] = [];
  raw.forEach((c, i) => {
    const r = c && typeof c === "object" && !Array.isArray(c) ? c as Record<string, unknown> : null;
    if (!r) { problems.push(`criteria[${i}] must be an object.`); return; }
    const extra = Object.keys(r).filter((k) => !["metric", "comparator", "threshold", "scope"].includes(k));
    if (extra.length) { problems.push(`criteria[${i}] has unknown fields: ${extra.slice(0, 4).join(", ")}.`); return; }
    const spec = typeof r.metric === "string" ? metricSpec(method, r.metric, operatorId) : null;
    if (!spec) { problems.push(`criteria[${i}].metric is not a supported metric of this method.`); return; }
    if (!COMPARATORS.includes(r.comparator as Comparator)) { problems.push(`criteria[${i}].comparator must be one of ${COMPARATORS.join(" ")}.`); return; }
    if (typeof r.threshold !== "number" || !Number.isFinite(r.threshold) || Math.abs(r.threshold) > 1e15) { problems.push(`criteria[${i}].threshold must be a finite number within ±10¹⁵.`); return; }
    const scope = r.scope ?? "aggregate";
    if (!spec.scopes.includes(scope as CriterionScope)) { problems.push(`criteria[${i}].scope must be ${spec.scopes.join(" or ")}.`); return; }
    out.push({ metric: spec.id, comparator: r.comparator as Comparator, threshold: r.threshold, scope: scope as CriterionScope });
  });
  return problems.length ? { ok: false, problems } : { ok: true, value: out };
}

// ---------------------------------------------------------------------------------------------------------------
// The verdict (pure; re-derivable from a verified report)

export type CustomVerdictWord = "met" | "not_met" | "undetermined";

export interface CriterionResult extends Criterion {
  readonly label: string;
  readonly unit: string;
  /** The aggregate value, or for every_file the worst file's value (null: not measurable). */
  readonly observed: number | null;
  readonly met: boolean | null;
  readonly perFile: readonly { readonly fileId: string; readonly value: number | null; readonly met: boolean | null }[] | null;
  readonly reason: string | null;
}

export interface CustomVerdict {
  readonly schema: typeof CUSTOM_VERDICT_SCHEMA;
  readonly label: typeof CUSTOM_VERDICT_LABEL;
  /** Always false: a user-defined criterion is never a qualification of a frozen hypothesis or an admission. */
  readonly qualified: false;
  readonly verdict: CustomVerdictWord;
  readonly criteria: readonly CriterionResult[];
  readonly reasons: readonly string[];
}

export function compare(value: number, comparator: Comparator, threshold: number): boolean {
  switch (comparator) {
    case "<=": return value <= threshold;
    case "<": return value < threshold;
    case ">=": return value >= threshold;
    case ">": return value > threshold;
    default: return value === threshold;
  }
}

function overall(results: readonly CriterionResult[], reasons: string[]): CustomVerdictWord {
  if (reasons.length || results.some((r) => r.met === null)) return "undetermined";
  return results.every((r) => r.met === true) ? "met" : "not_met";
}

function verdictOf(results: CriterionResult[], reasons: string[]): CustomVerdict {
  return { schema: CUSTOM_VERDICT_SCHEMA, label: CUSTOM_VERDICT_LABEL, qualified: false, verdict: overall(results, reasons), criteria: results, reasons };
}

/** The trial fields the compression verdict reads (a riemann-bench-trial/v1 record satisfies it). */
export interface VerdictTrial {
  readonly fileId: string;
  readonly armId: string;
  readonly phase: string;
  readonly outcome: string;
  readonly outputBytes: string | null;
  readonly encodeNs: string | null;
  readonly decodeNs: string | null;
  readonly restorationVerified: boolean;
  readonly independentVerification: string;
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const verifiedOk = (t: VerdictTrial) => t.outcome === "ok" && t.restorationVerified === true && t.independentVerification === "passed";

/**
 * A compression revision's criteria over a VERIFIED report's trials (timed cells only). Sizes are per file and must be
 * identical across repetitions of a verified ok trial, as in the frozen rules; a missing or failed cell leaves the
 * size metrics of that file undetermined rather than guessed. Times are per-file medians in milliseconds.
 */
export function evaluateCompressionCriteria(trials: readonly VerdictTrial[], plan: { candidateArmId: string; baselineArmId: string; criteria: readonly Criterion[] }): CustomVerdict {
  const timed = trials.filter((t) => t.phase === "timed");
  const files = [...new Set(timed.map((t) => t.fileId))].sort();
  const reasons: string[] = [];
  if (!files.length) reasons.push("The report has no timed trials.");
  const cells = (fileId: string, armId: string) => timed.filter((t) => t.fileId === fileId && t.armId === armId);
  const sizeOf = (fileId: string, armId: string): number | null => {
    const mine = cells(fileId, armId);
    if (!mine.length || !mine.every(verifiedOk) || mine.some((t) => t.outputBytes === null)) return null;
    const sizes = new Set(mine.map((t) => t.outputBytes));
    return sizes.size === 1 ? Number(mine[0].outputBytes) : null;
  };
  const timeOf = (fileId: string, field: "encodeNs" | "decodeNs"): number | null => {
    const ok = cells(fileId, plan.candidateArmId).filter(verifiedOk).map((t) => t[field]).filter((v): v is string => v !== null).map(Number);
    const m = median(ok);
    return m === null ? null : m / 1e6;
  };
  const restoredOf = (fileId: string): number | null => {
    const mine = cells(fileId, plan.candidateArmId);
    return mine.length ? mine.filter(verifiedOk).length / mine.length : null;
  };
  if (files.length && !timed.some((t) => t.armId === plan.candidateArmId)) reasons.push(`The candidate ${plan.candidateArmId} has no timed trial.`);
  const perFileValue = (metric: string, fileId: string): number | null => {
    if (metric === "candidate_bytes") return sizeOf(fileId, plan.candidateArmId);
    if (metric === "size_ratio_vs_baseline") {
      const a = sizeOf(fileId, plan.candidateArmId);
      const z = sizeOf(fileId, plan.baselineArmId);
      return a === null || z === null || z === 0 ? null : a / z;
    }
    if (metric === "median_encode_ms") return timeOf(fileId, "encodeNs");
    if (metric === "median_decode_ms") return timeOf(fileId, "decodeNs");
    return restoredOf(fileId);
  };
  const aggregateValue = (metric: string, perFile: readonly (number | null)[]): number | null => {
    if (!perFile.length || perFile.some((v) => v === null)) return null;
    const vals = perFile as number[];
    if (metric === "size_ratio_vs_baseline") {
      const a = files.map((f) => sizeOf(f, plan.candidateArmId) as number).reduce((s, v) => s + v, 0);
      const z = files.map((f) => sizeOf(f, plan.baselineArmId) as number).reduce((s, v) => s + v, 0);
      return z > 0 ? a / z : null;
    }
    if (metric === "restoration_verified_fraction") {
      const mine = timed.filter((t) => t.armId === plan.candidateArmId);
      return mine.length ? mine.filter(verifiedOk).length / mine.length : null;
    }
    return vals.reduce((s, v) => s + v, 0);
  };
  const results: CriterionResult[] = plan.criteria.map((c) => {
    const spec = metricSpec("dataset-arms", c.metric);
    const values = files.map((f) => perFileValue(c.metric, f));
    const perFile = files.map((fileId, i) => ({ fileId, value: values[i], met: values[i] === null ? null : compare(values[i] as number, c.comparator, c.threshold) }));
    if (c.scope === "every_file") {
      const missing = perFile.some((p) => p.met === null) || !perFile.length;
      const failing = perFile.filter((p) => p.met === false);
      const worst = failing[0] ?? perFile.find((p) => p.met === null) ?? perFile[perFile.length - 1] ?? null;
      return {
        ...c, label: spec?.label ?? c.metric, unit: spec?.unit ?? "", observed: worst ? worst.value : null, perFile,
        met: missing ? null : failing.length === 0, reason: missing ? "A file has no verified measurement for this metric." : failing.length ? `${failing.length} of ${perFile.length} files outside` : null,
      };
    }
    const observed = aggregateValue(c.metric, values);
    return {
      ...c, label: spec?.label ?? c.metric, unit: spec?.unit ?? "", observed, perFile,
      met: observed === null ? null : compare(observed, c.comparator, c.threshold), reason: observed === null ? "Not every file has a verified measurement for this metric." : null,
    };
  });
  return verdictOf(results, reasons);
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One operator metric read from a VERIFIED arithmetic-provider report (null when the report does not record it). */
export function operatorMetric(operatorId: string, metric: string, report: Record<string, unknown>): number | null {
  const s = obj(report.summary);
  if (!s) return null;
  const v = obj(s.verdicts);
  const consequence = operatorId === "H-NQR-1" || operatorId === "H-GAP-1" || operatorId === "H-APR-1";
  switch (metric) {
    case "violations":
      if (consequence) return v ? (num(v.bound_violated) ?? 0) + (num(v.method_disagreement) ?? 0) : null;
      if (operatorId === "H-ARITH-1") return v ? num(v.violated) ?? 0 : null;
      return num(s.failures);
    case "undecided":
      if (consequence) return v ? num(v.undecided) ?? 0 : null;
      if (operatorId === "H-ARITH-1") return num(obj(s.coverage)?.indeterminate);
      return null;
    case "instances":
      if (consequence) return num(s.instances);
      if (operatorId === "H-ARITH-1") return num(s.checkpointsRun);
      return num(s.trialsRun);
    case "max_stop_ratio": {
      if (!consequence || !Array.isArray(s.groups)) return null;
      const ratios = (s.groups as unknown[]).map((g) => num(obj(g)?.maxRatioApprox)).filter((x): x is number => x !== null);
      return ratios.length ? Math.max(...ratios) : null;
    }
    case "wall_seconds": {
      const w = num(report.wallNs);
      return w === null ? null : w / 1e9;
    }
    default: return null;
  }
}

/**
 * An operator revision's criteria over a VERIFIED report. A run that was truncated by its budget is undetermined (the
 * counts cover only part of the declared scope); one that stopped at a correctness failure is measured as recorded.
 */
export function evaluateOperatorCriteria(report: Record<string, unknown>, plan: { operatorId: string; criteria: readonly Criterion[] }): CustomVerdict {
  const reasons: string[] = [];
  if (report.outcome === "truncated") reasons.push("The run was truncated by its budget; its counts cover part of the declared scope only.");
  const results: CriterionResult[] = plan.criteria.map((c) => {
    const spec = metricSpec("operator", c.metric, plan.operatorId);
    const observed = operatorMetric(plan.operatorId, c.metric, report);
    return {
      ...c, label: spec?.label ?? c.metric, unit: spec?.unit ?? "", observed, perFile: null,
      met: observed === null ? null : compare(observed, c.comparator, c.threshold), reason: observed === null ? "The verified report does not record this metric." : null,
    };
  });
  return verdictOf(results, reasons);
}

/** The words a verdict is shown with: never "supported", "qualified" or "admitted". */
export function customVerdictLabel(word: CustomVerdictWord | null): string {
  if (word === "met") return "Criterion met (user-defined)";
  if (word === "not_met") return "Criterion not met (user-defined)";
  if (word === "undetermined") return "Undetermined (user-defined)";
  return "No verdict yet";
}
