import "server-only";

import { RiemannContractError, isUuid } from "./contracts";
import { assertOnlyFields } from "./http-server";
import { FORMAT_CHUNK_TARGET_DEFAULT, budgetProfile } from "./limits";
import { parseArmId, parseKernelArmId } from "./benchmarks/arms";
import {
  canonicalSha256,
  findExperimentRevisionByConfig,
  findProtocolExperimentByConfig,
  findRequestKey,
  getDatasetRevision,
  getExperimentRevision,
  getExperimentRun,
  getProtocolExperiment,
  getResearchRun,
  insertExperimentRevision,
  insertProtocolExperiment,
  insertRequestKey,
  riemannWrite,
  type ExperimentRevisionRecord,
  type ProtocolExperimentRecord,
} from "./store-server";
import { CUSTOM_BENCH_HARNESS, laneHarness } from "./experiment-lanes";
import { BENCH_SCOPE_MAX_BYTES, splitsForPurpose } from "./experiment-server";
import { ARITH_LANE_PARAMETERS } from "./research-lanes-server";
import { riemannEnabled } from "./job-server";
import { isConsequenceHypothesis } from "./research/consequences/protocol";
import { hypothesis } from "./research/hypotheses";
import {
  CUSTOM_CONFIG_SCHEMA,
  CUSTOM_CONTROL_ARMS_MAX,
  CUSTOM_REPETITIONS_MAX,
  checkCriteria,
  checkOperatorParameters,
  checkSweep,
  checkUserHypothesis,
  customOperator,
  evaluateCompressionCriteria,
  evaluateOperatorCriteria,
  isUserHypothesisId,
  type Criterion,
  type CustomVerdict,
  type OperatorParameters,
  type UserHypothesis,
  type VerdictTrial,
} from "./custom-research";

/**
 * CUSTOM RESEARCH REVISIONS (2026-12-01): an operator's own hypothesis frozen INSIDE an experiment revision's
 * configuration, in the experiment tables that already exist — no new registry, no new table, no new route.
 *
 *  - "dataset-arms": a riemann_experiment_revisions row (hypothesis_id = the U- id) whose configuration carries every
 *    member the benchmark harness reads (the dataset-arms ExperimentConfig members) plus the user hypothesis, the
 *    chosen candidate/baseline/controls and the criteria. Admitted, executed, verified and served by the unchanged
 *    benchmark path (experiment-server.ts), with the custom harness identity CUSTOM_BENCH_HARNESS. Its held-out
 *    evaluation follows the dataset revision's own split ledger exactly as before.
 *  - "operator": a riemann_protocol_experiments row (hypothesis_id = the U- id, protocol_sha256 = the operator's frozen
 *    protocol record) whose configuration carries every ProtocolExperimentConfig member the arithmetic provider path
 *    reads, with `operatorId` naming the registered operator and the operator's own descriptor knobs set from bounded
 *    parameters. It is DEVELOPMENT only: a custom experiment never reads a frozen protocol's held-out data, so it
 *    never appears on a protocol's held-out ledger and its verdict rule can never say "supported" (the frozen word is
 *    re-derived by the verifier and a development report is "inconclusive").
 *  - A user hypothesis id is `U-…`: no H-* record, qualification query or profile admission (which selects
 *    hypothesis_id = 'H-CMP-2') can ever match one.
 *  - PREVIEW returns the exact configurations and their SHA-256 values and writes nothing. FREEZE writes them (one per
 *    sweep point) in one transaction; an identical configuration replays its existing revision.
 *  - The verdict (`customVerdictOfReport`) is the pure function over the VERIFIED report, labelled "user-defined
 *    criterion", never "qualified".
 */

export const CUSTOM_FIELDS = [
  "hypothesis", "method", "datasetRevisionId", "candidateArmId", "baselineArmId", "controlArmIds", "evaluation", "repetitions",
  "operatorId", "parameters", "sweep", "seed", "criteria", "budget", "parentExperimentRevisionId",
] as const;
const DATASET_ARMS_FIELDS = ["hypothesis", "method", "datasetRevisionId", "candidateArmId", "baselineArmId", "controlArmIds", "evaluation", "repetitions", "seed", "criteria", "budget", "parentExperimentRevisionId"];
const OPERATOR_FIELDS = ["hypothesis", "method", "operatorId", "parameters", "sweep", "seed", "criteria", "budget", "parentExperimentRevisionId"];
const EXPERIMENTS_SCOPE = "POST /api/riemann/experiments";
const SEED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const BENCH_BOOTSTRAP_ITERATIONS = 2000;

function refuse(code: ConstructorParameters<typeof RiemannContractError>[0], message: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError(code, message, details);
}

function invalid(problems: readonly string[]): never {
  refuse("SPEC_INVALID", problems.slice(0, 6).join(" "), { reason: "custom_invalid", problems: problems.length });
}

/** The user-facing members every custom configuration carries, beside the harness members. */
interface CustomCommon {
  schema: typeof CUSTOM_CONFIG_SCHEMA;
  userHypothesis: UserHypothesis;
  /** SHA-256 of the user hypothesis block alone: one hypothesis tested by several revisions is recognisable. */
  userHypothesisSha256: string;
  criteria: Criterion[];
  parentExperimentRevisionId: string | null;
  /** Always the literal false: a user-defined criterion never qualifies a frozen hypothesis or admits a profile. */
  qualification: false;
}

export interface CustomBenchConfig extends CustomCommon {
  kind: "custom-dataset-arms";
  method: "dataset-arms";
  // The dataset-arms ExperimentConfig members the benchmark harness reads (experiment-server.ts), unchanged in meaning.
  hypothesisId: string;
  hypothesisVersion: 1;
  harness: string;
  datasetRevisionId: string;
  manifestSha256: string;
  purpose: "development" | "qualification";
  evaluation: "development" | "held_out";
  splits: string[];
  ledgerPurpose: "development_evaluation" | "qualification";
  arms: string[];
  baselineArmId: string;
  candidateArmId: string;
  controlArmIds: string[];
  repetitions: number;
  warmup: 0;
  seed: string;
  chunkRawBytes: number;
  contention: "contended";
  bootstrapIterations: number;
  budget: { profileId: string };
}

export interface CustomOperatorConfig extends CustomCommon {
  kind: "custom-operator";
  method: "operator";
  // The ProtocolExperimentConfig members the arithmetic provider path reads (research-lanes-server.ts).
  hypothesisId: string;
  hypothesisVersion: 1;
  operatorId: string;
  operatorHypothesisVersion: number;
  harness: string;
  provider: "arith";
  protocolId: string;
  protocol: Record<string, unknown>;
  protocolSha256: string;
  purpose: "development";
  splits: ["development"];
  ledgerPurpose: "development_evaluation";
  readsHeldOut: false;
  seed: string;
  lane: Record<string, unknown>;
  testBudget: null;
  parameters: OperatorParameters;
  sweep: { parameter: string; values: number[]; pointIndex: number; sweepSha256: string } | null;
  budget: { profileId: string };
}

export type CustomConfig = CustomBenchConfig | CustomOperatorConfig;

export function isCustomConfig(config: unknown): config is CustomConfig {
  return Boolean(config) && typeof config === "object" && (config as { schema?: unknown }).schema === CUSTOM_CONFIG_SCHEMA;
}

/** A revision of either table, read for lineage (a clone's parent) — null when unknown. */
function anyRevision(id: string): ExperimentRevisionRecord | ProtocolExperimentRecord | null {
  return getExperimentRevision(id) ?? getProtocolExperiment(id);
}

function common(c: Record<string, unknown>): Omit<CustomCommon, "criteria"> {
  const h = checkUserHypothesis(c.hypothesis);
  if (!h.ok) invalid(h.problems);
  const parent = c.parentExperimentRevisionId ?? null;
  if (parent !== null) {
    if (!isUuid(parent)) refuse("INVALID_ID", "parentExperimentRevisionId must be null or a canonical UUID v4.");
    if (!anyRevision(parent)) refuse("NOT_FOUND", "parentExperimentRevisionId names no experiment revision.", { reason: "parent_missing" });
  }
  return {
    schema: CUSTOM_CONFIG_SCHEMA, userHypothesis: h.value, userHypothesisSha256: canonicalSha256(h.value as unknown as Record<string, unknown>),
    parentExperimentRevisionId: parent as string | null, qualification: false,
  };
}

function budgetOf(raw: unknown, lane: "experiment" | "research"): { profileId: string } {
  const budget = assertOnlyFields(raw, ["profileId"], "custom.budget");
  if (typeof budget.profileId !== "string" || !budgetProfile(budget.profileId, lane)) refuse("SPEC_INVALID", "custom.budget.profileId names no admitted profile for this method.", { reason: "budget" });
  return { profileId: budget.profileId };
}

function seedOf(raw: unknown): string {
  if (typeof raw !== "string" || !SEED.test(raw)) refuse("SPEC_INVALID", "custom.seed must be 1 to 128 characters of [A-Za-z0-9._:/-].", { reason: "seed" });
  return raw;
}

/** A registered compression arm id (never a kernel arm: those belong to H-CMP-3's frozen lane). */
function armOf(raw: unknown, field: string): string {
  if (typeof raw !== "string" || raw.length > 120 || parseKernelArmId(raw) !== null || parseArmId(raw) === null) {
    refuse("CODEC_UNSUPPORTED", `custom.${field} names no registered compression arm.`, { reason: "arm_id", field });
  }
  return raw;
}

function benchConfig(c: Record<string, unknown>): CustomBenchConfig {
  assertOnlyFields(c, DATASET_ARMS_FIELDS, "custom");
  const base = common(c);
  if (!isUuid(c.datasetRevisionId)) refuse("INVALID_ID", "custom.datasetRevisionId must be a canonical UUID v4.");
  const revision = getDatasetRevision(c.datasetRevisionId);
  if (!revision) refuse("NOT_FOUND", "No Riemann dataset revision has that ID.");
  const candidate = armOf(c.candidateArmId, "candidateArmId");
  const baseline = armOf(c.baselineArmId, "baselineArmId");
  if (candidate === baseline) refuse("SPEC_INVALID", "The candidate and the baseline must be different arms.", { reason: "arms" });
  const rawControls = c.controlArmIds ?? [];
  if (!Array.isArray(rawControls) || rawControls.length > CUSTOM_CONTROL_ARMS_MAX) refuse("SPEC_INVALID", `custom.controlArmIds must list 0–${CUSTOM_CONTROL_ARMS_MAX} arms.`, { reason: "arms" });
  const controls = rawControls.map((a, i) => armOf(a, `controlArmIds[${i}]`));
  const all = [candidate, baseline, ...controls];
  if (new Set(all).size !== all.length) refuse("SPEC_INVALID", "Every arm (candidate, baseline, controls) must be distinct.", { reason: "arms" });
  const evaluation = c.evaluation;
  if (evaluation !== "development" && evaluation !== "held_out") refuse("SPEC_INVALID", 'custom.evaluation must be "development" or "held_out".', { reason: "evaluation" });
  const purpose = evaluation === "held_out" ? "qualification" as const : "development" as const;
  if (!Number.isInteger(c.repetitions) || (c.repetitions as number) < 1 || (c.repetitions as number) > CUSTOM_REPETITIONS_MAX) refuse("SPEC_INVALID", `custom.repetitions must be an integer from 1 to ${CUSTOM_REPETITIONS_MAX}.`, { reason: "repetitions" });
  const criteria = checkCriteria("dataset-arms", null, c.criteria);
  if (!criteria.ok) invalid(criteria.problems);
  const splits = [...splitsForPurpose(purpose)].sort();
  const scope = revision.manifest.entries.filter((e) => splits.includes(e.split));
  if (scope.length === 0) {
    refuse("SPEC_INVALID", evaluation === "held_out" ? "This dataset revision has no held_out entries to evaluate." : "This dataset revision has no train or development entries to evaluate.", { reason: "empty_scope" });
  }
  if (scope.reduce((s, e) => s + BigInt(e.byteLength), BigInt(0)) > BigInt(BENCH_SCOPE_MAX_BYTES)) refuse("PAYLOAD_LIMIT", `The evaluated entries exceed ${BENCH_SCOPE_MAX_BYTES} bytes, the in-memory bound of one benchmark run.`, { reason: "bench_scope" });
  return {
    ...base, criteria: criteria.value,
    kind: "custom-dataset-arms", method: "dataset-arms",
    hypothesisId: base.userHypothesis.id, hypothesisVersion: 1, harness: CUSTOM_BENCH_HARNESS,
    datasetRevisionId: revision.revisionId, manifestSha256: revision.manifestSha256,
    purpose, evaluation, splits, ledgerPurpose: purpose === "qualification" ? "qualification" : "development_evaluation",
    arms: [...all].sort(), baselineArmId: baseline, candidateArmId: candidate, controlArmIds: [...controls].sort(),
    repetitions: c.repetitions as number, warmup: 0, seed: seedOf(c.seed),
    chunkRawBytes: FORMAT_CHUNK_TARGET_DEFAULT, contention: "contended", bootstrapIterations: BENCH_BOOTSTRAP_ITERATIONS,
    budget: budgetOf(c.budget, "experiment"),
  };
}

/** The operator's descriptor knobs (development split) from validated parameters. */
function laneOf(operatorId: string, p: OperatorParameters): Record<string, unknown> {
  if (isConsequenceHypothesis(operatorId)) {
    return { split: "development", scope: { exhaustiveLimit: p.exhaustiveLimit as number, samplesPerGroup: operatorId === "H-APR-1" ? 0 : p.samplesPerGroup as number } };
  }
  if (operatorId === "H-ARITH-1") return { split: "development", prec: p.prec as number, segmentSize: ARITH_LANE_PARAMETERS.segmentSize, chunkBits: ARITH_LANE_PARAMETERS.chunkBits, heldOutCount: 0 };
  return { split: "development", bands: [...(p.bands as number[])], perClassPerBand: p.perClassPerBand as number };
}

function operatorConfigs(c: Record<string, unknown>): CustomOperatorConfig[] {
  assertOnlyFields(c, OPERATOR_FIELDS, "custom");
  const base = common(c);
  const operator = customOperator(c.operatorId);
  if (!operator) refuse("SPEC_INVALID", "custom.operatorId names no registered operator.", { reason: "operator" });
  const harness = laneHarness(operator.operatorId);
  if (!harness || harness.kind !== "frozen-protocol" || harness.provider !== "arith" || !harness.frozenProtocol) {
    refuse("PROVIDER_UNAVAILABLE", `The ${operator.operatorId} operator's harness is not installed on this host.`, { reason: "harness_not_built" });
  }
  const params = checkOperatorParameters(operator, c.parameters);
  if (!params.ok) invalid(params.problems);
  const sweep = checkSweep(operator, c.sweep ?? null);
  if (!sweep.ok) invalid(sweep.problems);
  const criteria = checkCriteria("operator", operator.operatorId, c.criteria);
  if (!criteria.ok) invalid(criteria.problems);
  const seed = seedOf(c.seed);
  const budget = budgetOf(c.budget, "research");
  const protocol = JSON.parse(JSON.stringify(harness.frozenProtocol)) as Record<string, unknown>;
  const protocolSha256 = canonicalSha256(protocol);
  const sweepSha256 = sweep.value ? canonicalSha256({ hypothesis: base.userHypothesisSha256, operatorId: operator.operatorId, parameters: params.value, sweep: sweep.value, seed, criteria: criteria.value, budget }) : null;
  const points = sweep.value ? sweep.value.values.map((v) => ({ ...params.value, [sweep.value!.parameter]: v })) : [params.value];
  return points.map((parameters, pointIndex) => ({
    ...base, criteria: criteria.value,
    kind: "custom-operator", method: "operator",
    hypothesisId: base.userHypothesis.id, hypothesisVersion: 1,
    operatorId: operator.operatorId, operatorHypothesisVersion: hypothesis(operator.operatorId)?.version ?? 1,
    harness: harness.harness, provider: "arith", protocolId: String(protocol.protocolId), protocol, protocolSha256,
    purpose: "development", splits: ["development"], ledgerPurpose: "development_evaluation", readsHeldOut: false,
    seed, lane: laneOf(operator.operatorId, parameters), testBudget: null, parameters,
    sweep: sweep.value && sweepSha256 ? { parameter: sweep.value.parameter, values: [...sweep.value.values], pointIndex, sweepSha256 } : null,
    budget,
  }));
}

/** Every configuration the custom request freezes (one per sweep point), validated, in sweep order. */
export function customConfigs(raw: unknown): CustomConfig[] {
  const c = assertOnlyFields(raw, CUSTOM_FIELDS, "custom");
  if (c.method === "dataset-arms") return [benchConfig(c)];
  if (c.method === "operator") return operatorConfigs(c);
  return refuse("SPEC_INVALID", 'custom.method must be "dataset-arms" or "operator".', { reason: "method" });
}

function existing(config: CustomConfig, sha: string): ExperimentRevisionRecord | ProtocolExperimentRecord | null {
  return config.kind === "custom-dataset-arms" ? findExperimentRevisionByConfig(sha) : findProtocolExperimentByConfig(sha);
}

/** The listing view of a custom revision of either table (its frozen configuration included, for clone and export). */
export function customExperimentView(record: ExperimentRevisionRecord | ProtocolExperimentRecord) {
  const c = record.config as unknown as CustomConfig;
  const bench = c.kind === "custom-dataset-arms" ? c : null;
  const op = c.kind === "custom-operator" ? c : null;
  return {
    experimentRevisionId: record.experimentRevisionId, experimentId: record.experimentId, hypothesisId: record.hypothesisId,
    hypothesisVersion: 1, kind: "custom" as const, method: c.method, userDefined: true as const, qualification: false as const,
    userHypothesis: c.userHypothesis, userHypothesisSha256: c.userHypothesisSha256,
    configSha256: record.configSha256, purpose: record.purpose, evaluation: bench ? bench.evaluation : "development", splits: c.splits,
    harness: c.harness, criteria: c.criteria, budget: c.budget, seed: c.seed, parentExperimentRevisionId: c.parentExperimentRevisionId,
    datasetRevisionId: bench?.datasetRevisionId ?? null, manifestSha256: bench?.manifestSha256 ?? null,
    arms: bench ? [...bench.arms] : [] as string[], candidateArmId: bench?.candidateArmId ?? null, baselineArmId: bench?.baselineArmId ?? null,
    controlArmIds: bench ? [...bench.controlArmIds] : [] as string[], repetitions: bench?.repetitions ?? null, warmup: bench ? 0 : null,
    chunkRawBytes: bench ? String(bench.chunkRawBytes) : null, contention: bench?.contention ?? null,
    operatorId: op?.operatorId ?? null, parameters: op?.parameters ?? null, sweep: op?.sweep ?? null,
    protocolId: op?.protocolId ?? null, protocolSha256: op?.protocolSha256 ?? null, testBudget: null,
    config: c,
    createdAt: record.createdAt,
  };
}

export interface CustomPreview {
  method: "dataset-arms" | "operator";
  hypothesisId: string;
  revisions: { configSha256: string; config: CustomConfig; existingRevisionId: string | null }[];
}

/**
 * PREVIEW (`preview: true`) or FREEZE a custom research request: `{apiVersion, custom: {...}, preview?}`. Preview
 * writes nothing. Freeze writes every configuration in ONE transaction (a sweep is all or nothing); an identical
 * configuration replays its revision; a repeated Idempotency-Key replays the same request or is refused for another.
 */
export function customExperiment(body: Record<string, unknown>, idempotencyKey: string | null): {
  preview: CustomPreview | null; experimentRevisions: ReturnType<typeof customExperimentView>[]; replayed: boolean;
} {
  assertOnlyFields(body, ["apiVersion", "custom", "preview"], "body");
  if (body.preview !== undefined && typeof body.preview !== "boolean") refuse("SPEC_INVALID", "preview must be true or false.", { reason: "preview" });
  if (!riemannEnabled()) refuse("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
  const configs = customConfigs(body.custom);
  const shas = configs.map((c) => canonicalSha256(c as unknown as Record<string, unknown>));
  if (body.preview === true) {
    return {
      preview: {
        method: configs[0].method, hypothesisId: configs[0].hypothesisId,
        revisions: configs.map((config, i) => ({ configSha256: shas[i], config, existingRevisionId: existing(config, shas[i])?.experimentRevisionId ?? null })),
      },
      experimentRevisions: [], replayed: false,
    };
  }
  const requestSha256 = canonicalSha256({ custom: shas });
  return riemannWrite(() => {
    if (idempotencyKey) {
      const prior = findRequestKey(EXPERIMENTS_SCOPE, idempotencyKey);
      if (prior && prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already created a different record.");
    }
    let replayed = true;
    const records = configs.map((config, i) => {
      const same = existing(config, shas[i]);
      if (same) return same;
      replayed = false;
      return config.kind === "custom-dataset-arms"
        ? insertExperimentRevision({ hypothesisId: config.hypothesisId, datasetRevisionId: config.datasetRevisionId, purpose: config.purpose, config: config as unknown as Record<string, unknown> })
        : insertProtocolExperiment({ hypothesisId: config.hypothesisId, hypothesisVersion: 1, protocolSha256: config.protocolSha256, purpose: "development", config: config as unknown as Record<string, unknown> });
    });
    if (idempotencyKey && !findRequestKey(EXPERIMENTS_SCOPE, idempotencyKey)) insertRequestKey(EXPERIMENTS_SCOPE, idempotencyKey, requestSha256, records[0].experimentRevisionId);
    return { preview: null, experimentRevisions: records.map(customExperimentView), replayed };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The verdict of a run (read from its VERIFIED report)

/** The custom configuration a run froze, or null when the run is not a custom experiment's. */
export function customConfigOfRun(runId: string): CustomConfig | null {
  const research = getResearchRun(runId);
  if (research) {
    if (research.kind !== "protocol-experiment" || !isUserHypothesisId(research.lane)) return null;
    const record = getProtocolExperiment(research.protocolExperimentId ?? "");
    return record && isCustomConfig(record.config) && record.configSha256 === research.configSha256 ? record.config : null;
  }
  const experimentRun = getExperimentRun(runId);
  const record = experimentRun ? getExperimentRevision(experimentRun.experimentRevisionId) : null;
  return record && isCustomConfig(record.config) ? record.config : null;
}

/** The user-defined criterion over a run's verified report (the caller verified it). */
export function customVerdictOfReport(config: CustomConfig, report: Record<string, unknown>): CustomVerdict {
  if (config.kind === "custom-dataset-arms") {
    const trials = Array.isArray(report.trials) ? report.trials as VerdictTrial[] : [];
    return evaluateCompressionCriteria(trials, { candidateArmId: config.candidateArmId, baselineArmId: config.baselineArmId, criteria: config.criteria });
  }
  return evaluateOperatorCriteria(report, { operatorId: config.operatorId, criteria: config.criteria });
}
