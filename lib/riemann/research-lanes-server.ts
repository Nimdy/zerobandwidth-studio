import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { createRiemannTaskJob } from "@/lib/projects/gpu-job-store";
import {
  RIEMANN_RUN_SPEC_SCHEMA,
  RiemannContractError,
  emptyMeasurements,
  isCount,
  isSha256,
  toCount,
  type VerificationEvidence,
} from "./contracts";
import { GiB, MiB, BASELINE_PROFILE, budgetProfile, proofProfile, type RiemannBudgetProfile } from "./limits";
import { assertOnlyFields } from "./http-server";
import {
  activeRunForSpec,
  allResearchRecordTexts,
  appendEvent,
  appendProtocolAccessEvent,
  canonicalJson,
  canonicalSha256,
  completedResearchRuns,
  countResearchRecords,
  ensureSpec,
  findAdmission,
  findProtocolExperimentByConfig,
  findRequestKey,
  getArtifact,
  getProtocolExperiment,
  getResearchReport,
  getResearchRun,
  getRun,
  insertAdmittedRun,
  insertProtocolExperiment,
  insertRequestKey,
  insertResearchRun,
  listResearchRecords,
  protocolAccessEvents,
  riemannWrite,
  runView,
  type ProtocolAccessEvent,
  type ProtocolExperimentRecord,
  type ResearchRunRecord,
  type ResearchSpecBinding,
  type RiemannRunSpec,
  type RiemannRunView,
} from "./store-server";
import { hashVerifiedFile, resolveLocator } from "./storage-server";
import { ageProviderRoot } from "./crypto/age-provider-server";
import { hostDeps, hostRefusal, implementationIdentity, riemannEnabled, type RiemannHostDependencies } from "./job-server";
import { ZETA_PROVIDER_VERSION, ZETA_ZEROS_MAX_COUNT, hypothesis, laneHarness, laneRefusal, type LaneHarness } from "./experiment-lanes";
import { zstdAvailable } from "./container/index";
import { unsupportedFormat } from "./compat";
import { H_ARITH_1_PROTOCOL, developmentGrid, heldOutSample } from "./research/arith/protocol";
import { H_PRIM_1_PROTOCOL } from "./research/primality/protocol";
import { H_SPEC_1_PROTOCOL } from "./research/spectral/protocol";
import { frozenScope, isConsequenceHypothesis, scopeWithinFrozen, type ConsequenceScope } from "./research/consequences/protocol";
import {
  ATLAS_LANES,
  ATLAS_RECORDS_NAME,
  ATLAS_RECORD_SCHEMA,
  ATLAS_REPORT_SCHEMA,
  atlasConfig,
  atlasDescriptor,
  atlasLayer,
  atlasPlannedRecords,
  atlasReportProblem,
  atlasSummary,
  isAtlasLane,
  zeroCountChecks,
  zeroListLayer,
  type AtlasConfig,
  type AtlasLane,
} from "./atlas-server";
import { LEAN_CHECKERS, LEAN_TOOLCHAIN_PIN, leanExportTarget, type LeanExportTarget } from "./research/proof/lean-route";
import { CUSTOM_CONFIG_SCHEMA } from "./custom-research";

/**
 * THE GOVERNED P08/P09 LANES: frozen-protocol experiments (H-ARITH-1, H-PRIM-1, H-SPEC-1, and the P08 follow-ons
 * H-NQR-1, H-GAP-1, H-APR-1) and the zeta-zero computation, admitted, executed and verified exactly like every Riemann
 * run.
 *
 *  - A FROZEN-PROTOCOL EXPERIMENT freezes {hypothesis, the research module's protocol record and its SHA-256, purpose,
 *    seed, budget profile} plus the lane parameters the protocol leaves to the descriptor (fixed here, never chosen by a
 *    request). Its configuration SHA-256 is its identity. A request carries only hypothesisId, purpose, seed and budget;
 *    any other field is UNKNOWN_FIELD. A TEST BUDGET (a narrowed grid) can be set only through this module's internal
 *    option, only inside a node:test process, and is frozen into the configuration and echoed in the report.
 *  - ITS RUN is operation "benchmark" (the closed operation set) with a research binding in its frozen spec; the worker
 *    launches arith-provider.mjs or spectral-provider.mjs under the same scope and limits. Development never reads a
 *    held-out point/band/file; a qualification run's access is recorded on the protocol's held-out ledger
 *    (riemann_protocol_access_events) in the launch-intent transaction, BEFORE the child exists. A second qualification
 *    of the same hypothesis version is allowed and its report says heldOutAccessedMoreThanOnce.
 *  - A ZETA-ZERO COMPUTATION (no hypothesis) computes the first `count` zeros with zeta-provider.mjs for the atlas.
 *  - THE ATLAS COMPUTATIONS ("zeta-domain", "hardy-z", "prime-counting"; atlas-server.ts) are computations of the same
 *    kind, run by the same provider under the same scope, with their own frozen configuration, records and report.
 *  - REPORTS are verified structurally (schema, run label, frozen identity, descriptor, every record's schema and split,
 *    record count and SHA-256, summary counts, the held-out ledger, and claims.performance = "none" unless the frozen
 *    promotion rule is met) before they are published and again before they are served. Unverifiable is 409.
 */

export type ProtocolPurpose = "development" | "qualification";
type ProviderKind = "arith" | "spectral" | "zeta" | "lean";

export const PROTOCOL_EXPERIMENT_FIELDS = ["hypothesisId", "purpose", "seed", "budget"] as const;
export const COMPUTATIONS_SCOPE = "POST /api/riemann/computations";
export const COMPUTATION_FIELDS = ["kind", "count", "sigma", "t", "width", "height", "samples", "xMax", "target", "checker", "setId", "p", "family"] as const;
/** The Lean export-check computation (P00-T04): one target from the closed set, and for a published export one checker. */
export const LEAN_LANE = "lean-export-check";
export const LEAN_PROVIDER_VERSION = "riemann-lean-provider/1.0.0";
const EXPERIMENTS_SCOPE = "POST /api/riemann/experiments";
const EXPERIMENT_RUNS_SCOPE = "POST /api/riemann/experiments/[id]/runs";

/** The provider seed field is 1–128 characters; the server's seed alphabet. */
const PROTOCOL_SEED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const GOVERNED_SCHEMA = "riemann-governed-job/v1";
const RESEARCH_WALL_MARGIN_SECONDS = 60;
const RESEARCH_MAX_OUTPUT_BYTES = 256 * MiB;
const REPORT_FILE_MAX_BYTES = 256 * MiB;
const ATLAS_ITEMS = 100;

/** Lane parameters the frozen protocols leave to the descriptor, frozen here (P08/P09 development values). */
export const ARITH_LANE_PARAMETERS = { prec: 64, segmentSize: 262144, chunkBits: 1024 } as const;
export const PRIM_PER_CLASS_PER_BAND = 20;
/** The zeta computation's fixed search (P09 Part A): t in [10, 10^4], 16 grid points per Gram interval, a check at 100. */
export const ZETA_COMPUTATION_PARAMETERS = { t0: 10, t1: 10000, gridPerGram: 16, checkHeights: [100] } as const;

const REPORT_SCHEMA: Readonly<Record<string, string>> = {
  "H-ARITH-1": "riemann-arith-report/v1", "H-PRIM-1": "riemann-arith-report/v1", "H-SPEC-1": "riemann-spectral-report/v1", "zeta-zeros": "riemann-zeta-report/v1",
  "H-NQR-1": "riemann-conseq-report/v1", "H-GAP-1": "riemann-conseq-report/v1", "H-APR-1": "riemann-conseq-report/v1",
  "lean-export-check": "riemann-lean-report/v1",
};
const RECORD_SCHEMA: Readonly<Record<string, string>> = {
  "H-ARITH-1": "riemann-arith-trial/v1", "H-PRIM-1": "riemann-prim-trial/v1", "H-SPEC-1": "riemann-spectral-trial/v1", "zeta-zeros": "riemann-zeta-zero/v1",
  "H-NQR-1": "riemann-conseq-trial/v1", "H-GAP-1": "riemann-conseq-trial/v1", "H-APR-1": "riemann-conseq-trial/v1",
  "lean-export-check": "riemann-lean-check/v1",
};
const PROVIDER_PIN: Readonly<Record<ProviderKind, string>> = { arith: "arith-provider/v1", spectral: "spectral-provider/v1", zeta: "zeta-provider/v1", lean: "lean-provider/v1" };
const DESCRIPTOR_NAME: Readonly<Record<ProviderKind, string>> = { arith: "arith.json", spectral: "spectral.json", zeta: "zeta.json", lean: "lean.json" };
const RECORDS_NAME: Readonly<Record<ProviderKind, string>> = { arith: "trials.ndjson", spectral: "trials.ndjson", zeta: "zeros.ndjson", lean: "checks.ndjson" };
const reportSchemaOf = (lane: string): string | undefined => (isAtlasLane(lane) ? ATLAS_REPORT_SCHEMA[lane] : REPORT_SCHEMA[lane]);
const recordSchemaOf = (lane: string): string | undefined => (isAtlasLane(lane) ? ATLAS_RECORD_SCHEMA[lane] : RECORD_SCHEMA[lane]);
/** The records file a research run's provider writes (per lane for the atlas computations). */
function recordsNameOf(research: ResearchRunRecord): string {
  return isAtlasLane(research.lane) ? ATLAS_RECORDS_NAME[research.lane] : RECORDS_NAME[researchProviderOf(research)];
}

function refuse(code: ConstructorParameters<typeof RiemannContractError>[0], message: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError(code, message, details);
}

function requireEnabled(): void {
  if (!riemannEnabled()) refuse("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
}

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

function sameJson(a: unknown, b: unknown): boolean {
  try { return canonicalJson(a) === canonicalJson(b); } catch { return false; }
}

// ---------------------------------------------------------------------------------------------------------------
// Frozen-protocol configurations

export interface ArithLaneParameters { split: "development" | "held-out"; prec: number; segmentSize: number; chunkBits: number; heldOutCount: number }
export interface PrimLaneParameters { split: "development" | "held-out"; bands: number[]; perClassPerBand: number }
export interface SpectralLaneParameters { families: string[] | null; heldOutPass: boolean }
/** The P08 follow-on lanes: the split and the scope (the frozen scope, or a test budget's narrowing of it). */
export interface ConsequenceLaneParameters { split: "development" | "held-out"; scope: ConsequenceScope }
export type TestBudget =
  | { checkpoints: number[] }
  | { bands: number[]; perClassPerBand: number }
  | { families: string[]; filesPerSplit: number }
  | ConsequenceScope;

export interface ProtocolExperimentConfig {
  schema: "riemann-protocol-experiment-config/v1";
  kind: "frozen-protocol";
  hypothesisId: string;
  hypothesisVersion: number;
  harness: string;
  provider: "arith" | "spectral";
  protocolId: string;
  /** The research module's frozen protocol record, verbatim. */
  protocol: Record<string, unknown>;
  protocolSha256: string;
  purpose: ProtocolPurpose;
  /** What the run reads, in the dataset vocabulary: development, or held_out (H-SPEC-1 qualification reads both). */
  splits: ("development" | "held_out")[];
  ledgerPurpose: "development_evaluation" | "qualification";
  readsHeldOut: boolean;
  seed: string;
  lane: ArithLaneParameters | PrimLaneParameters | SpectralLaneParameters | ConsequenceLaneParameters;
  /** Null for every route-made experiment; set only by a test through the internal option. */
  testBudget: TestBudget | null;
  budget: { profileId: string };
}

/**
 * The registered operator a protocol configuration runs: its own hypothesis, or — for a CUSTOM research revision
 * (custom-research-server.ts, schema riemann-custom-experiment-config/v1) — the operator it names. A custom revision's
 * hypothesis id is the operator's own `U-…` id, which no lane, schema table or held-out ledger is keyed by.
 */
export function operatorIdOf(config: unknown): string {
  const c = (config ?? {}) as { schema?: unknown; operatorId?: unknown; hypothesisId?: unknown };
  if (c.schema === CUSTOM_CONFIG_SCHEMA) return typeof c.operatorId === "string" ? c.operatorId : "";
  return typeof c.hypothesisId === "string" ? c.hypothesisId : "";
}

/** The lane a research run's report and record schemas are read under (the operator, for a custom revision). */
function schemaLaneOf(research: ResearchRunRecord): string {
  return research.kind === "protocol-experiment" ? operatorIdOf(research.config) : research.lane;
}

/** The test-only budget knob: honoured only inside a node:test process, never reachable from a route body. */
export function testBudgetPermitted(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT);
}

function protocolRecord(h: LaneHarness): Record<string, unknown> {
  return JSON.parse(JSON.stringify(h.frozenProtocol)) as Record<string, unknown>;
}

function validTestBudget(hypothesisId: string, purpose: ProtocolPurpose, raw: unknown): TestBudget {
  const bad = (message: string): never => refuse("SPEC_INVALID", `testBudget: ${message}`, { reason: "test_budget" });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("must be an object.");
  const t = raw as Record<string, unknown>;
  const ints = (v: unknown, lo: number, hi: number) => Array.isArray(v) && v.length > 0 && v.every((x) => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi)
    && new Set(v).size === v.length && v.every((x, i) => i === 0 || (x as number) > (v[i - 1] as number));
  if (isConsequenceHypothesis(hypothesisId)) {
    assertOnlyFields(t, ["exhaustiveLimit", "samplesPerGroup"], "testBudget");
    const scope = { exhaustiveLimit: t.exhaustiveLimit as number, samplesPerGroup: t.samplesPerGroup as number };
    if (!scopeWithinFrozen(hypothesisId, purpose === "qualification" ? "held-out" : "development", scope)) bad("exhaustiveLimit and samplesPerGroup are integers that only narrow the split's frozen scope.");
    return scope;
  }
  if (hypothesisId === "H-ARITH-1") {
    assertOnlyFields(t, ["checkpoints"], "testBudget");
    const [lo, hi] = purpose === "development" ? [2, H_ARITH_1_PROTOCOL.developmentMax] : [H_ARITH_1_PROTOCOL.heldOutMinExclusive + 1, H_ARITH_1_PROTOCOL.heldOutMax];
    if (!ints(t.checkpoints, lo, hi) || (t.checkpoints as number[]).length > 64) bad("checkpoints are 1–64 ascending distinct integers inside the split's frozen range.");
    return { checkpoints: [...(t.checkpoints as number[])] };
  }
  if (hypothesisId === "H-PRIM-1") {
    assertOnlyFields(t, ["bands", "perClassPerBand"], "testBudget");
    const frozen: readonly number[] = purpose === "development" ? H_PRIM_1_PROTOCOL.developmentBands : H_PRIM_1_PROTOCOL.heldOutBands;
    if (!Array.isArray(t.bands) || !ints(t.bands, 1, 4096) || !(t.bands as number[]).every((b) => frozen.includes(b))) bad("bands are ascending distinct members of the split's frozen bands.");
    if (!Number.isInteger(t.perClassPerBand) || (t.perClassPerBand as number) < 1 || (t.perClassPerBand as number) > PRIM_PER_CLASS_PER_BAND) bad(`perClassPerBand is 1–${PRIM_PER_CLASS_PER_BAND}.`);
    return { bands: [...(t.bands as number[])], perClassPerBand: t.perClassPerBand as number };
  }
  assertOnlyFields(t, ["families", "filesPerSplit"], "testBudget");
  const families = t.families;
  if (!Array.isArray(families) || families.length < 1 || new Set(families).size !== families.length
    || !families.every((f) => typeof f === "string" && (H_SPEC_1_PROTOCOL.syntheticFamilies as readonly string[]).includes(f))) bad("families are distinct members of the frozen synthetic families.");
  if (!Number.isInteger(t.filesPerSplit) || (t.filesPerSplit as number) < 1 || (t.filesPerSplit as number) > H_SPEC_1_PROTOCOL.filesPerSplit) bad(`filesPerSplit is 1–${H_SPEC_1_PROTOCOL.filesPerSplit}.`);
  return { families: [...(families as string[])], filesPerSplit: t.filesPerSplit as number };
}

function laneParameters(hypothesisId: string, purpose: ProtocolPurpose, testBudget: TestBudget | null): ProtocolExperimentConfig["lane"] {
  const split = purpose === "qualification" ? "held-out" as const : "development" as const;
  if (isConsequenceHypothesis(hypothesisId)) {
    const narrowed = testBudget as ConsequenceScope | null;
    return { split, scope: narrowed ? { exhaustiveLimit: narrowed.exhaustiveLimit, samplesPerGroup: narrowed.samplesPerGroup } : frozenScope(hypothesisId, split) };
  }
  if (hypothesisId === "H-ARITH-1") {
    return { split, ...ARITH_LANE_PARAMETERS, heldOutCount: purpose === "qualification" ? H_ARITH_1_PROTOCOL.heldOutSampleSize : 0 };
  }
  if (hypothesisId === "H-PRIM-1") {
    const narrowed = testBudget as { bands: number[]; perClassPerBand: number } | null;
    return {
      split,
      bands: narrowed ? [...narrowed.bands] : [...(purpose === "qualification" ? H_PRIM_1_PROTOCOL.heldOutBands : H_PRIM_1_PROTOCOL.developmentBands)],
      perClassPerBand: narrowed ? narrowed.perClassPerBand : PRIM_PER_CLASS_PER_BAND,
    };
  }
  const narrowed = testBudget as { families: string[] } | null;
  return { families: narrowed ? [...narrowed.families] : null, heldOutPass: purpose === "qualification" };
}

export function protocolExperimentView(record: ProtocolExperimentRecord) {
  const c = record.config as unknown as ProtocolExperimentConfig;
  return {
    experimentRevisionId: record.experimentRevisionId, experimentId: record.experimentId, hypothesisId: record.hypothesisId,
    hypothesisVersion: record.hypothesisVersion, kind: "frozen-protocol" as const, harness: c.harness,
    protocolId: c.protocolId, protocolSha256: record.protocolSha256, configSha256: record.configSha256,
    purpose: record.purpose, splits: c.splits, seed: c.seed, budget: c.budget, testBudget: c.testBudget,
    config: c,
    // The dataset-arms members, null here: a frozen protocol binds no dataset revision and no arms.
    datasetRevisionId: null, manifestSha256: null, arms: [] as string[], baselineArmId: null, repetitions: null, warmup: null,
    chunkRawBytes: null, contention: null,
    createdAt: record.createdAt,
  };
}

/**
 * Freeze a frozen-protocol experiment revision. `body` is the route's parsed JSON (apiVersion included); the only
 * members a frozen protocol accepts are hypothesisId, purpose, seed and budget. `options.testBudget` is internal.
 */
export function createProtocolExperiment(
  body: Record<string, unknown>,
  idempotencyKey: string | null,
  options: { testBudget?: unknown } = {},
): { experimentRevision: ReturnType<typeof protocolExperimentView>; replayed: boolean } {
  requireEnabled();
  assertOnlyFields(body, ["apiVersion", ...PROTOCOL_EXPERIMENT_FIELDS], "body");
  if (typeof body.hypothesisId !== "string" || !hypothesis(body.hypothesisId)) refuse("SPEC_INVALID", "hypothesisId names no frozen hypothesis.", { reason: "unknown_hypothesis" });
  const h = hypothesis(body.hypothesisId)!;
  const harness = laneHarness(h.hypothesisId);
  if (!harness) refuse("PROVIDER_UNAVAILABLE", laneRefusal(h.hypothesisId)!, { reason: "harness_not_built", hypothesisId: h.hypothesisId });
  if (harness.kind !== "frozen-protocol" || !harness.frozenProtocol || (harness.provider !== "arith" && harness.provider !== "spectral")) {
    refuse("SPEC_INVALID", `${h.hypothesisId} is a dataset-arms lane: it takes a dataset revision and arms.`, { reason: "lane_kind" });
  }
  if (body.purpose !== "development" && body.purpose !== "qualification") refuse("SPEC_INVALID", 'purpose must be "development" or "qualification".', { reason: "purpose" });
  if (typeof body.seed !== "string" || !PROTOCOL_SEED.test(body.seed)) refuse("SPEC_INVALID", "seed must be 1 to 128 characters of [A-Za-z0-9._:/-] (a decimal Count is fine).", { reason: "seed" });
  const budget = assertOnlyFields(body.budget, ["profileId"], "budget");
  if (typeof budget.profileId !== "string" || !budgetProfile(budget.profileId, "research")) refuse("SPEC_INVALID", "budget.profileId names no admitted profile.", { reason: "budget" });
  const purpose = body.purpose as ProtocolPurpose;
  let testBudget: TestBudget | null = null;
  if (options.testBudget !== undefined && options.testBudget !== null) {
    if (!testBudgetPermitted()) refuse("SPEC_INVALID", "A test budget exists only inside the test runner.", { reason: "test_budget" });
    testBudget = validTestBudget(h.hypothesisId, purpose, options.testBudget);
  }
  const protocol = protocolRecord(harness);
  const protocolSha256 = canonicalSha256(protocol);
  const qualification = purpose === "qualification";
  const config: ProtocolExperimentConfig = {
    schema: "riemann-protocol-experiment-config/v1",
    kind: "frozen-protocol",
    hypothesisId: h.hypothesisId, hypothesisVersion: h.version, harness: harness.harness, provider: harness.provider,
    protocolId: String(protocol.protocolId), protocol, protocolSha256,
    purpose,
    splits: qualification ? (harness.provider === "spectral" ? ["development", "held_out"] : ["held_out"]) : ["development"],
    ledgerPurpose: qualification ? "qualification" : "development_evaluation",
    readsHeldOut: qualification,
    seed: body.seed as string,
    lane: laneParameters(h.hypothesisId, purpose, testBudget),
    testBudget,
    budget: { profileId: budget.profileId },
  };
  const configSha256 = canonicalSha256(config);
  return riemannWrite(() => {
    if (idempotencyKey) {
      const prior = findRequestKey(EXPERIMENTS_SCOPE, idempotencyKey);
      if (prior) {
        if (prior.requestSha256 !== configSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already created a different record.");
        return { experimentRevision: protocolExperimentView(getProtocolExperiment(prior.subjectId)!), replayed: true };
      }
    }
    const same = findProtocolExperimentByConfig(configSha256);
    const record = same ?? insertProtocolExperiment({
      hypothesisId: h.hypothesisId, hypothesisVersion: h.version, protocolSha256, purpose, config: config as unknown as Record<string, unknown>,
    });
    if (idempotencyKey) insertRequestKey(EXPERIMENTS_SCOPE, idempotencyKey, configSha256, record.experimentRevisionId);
    return { experimentRevision: protocolExperimentView(record), replayed: Boolean(same) };
  });
}

/** Trials a frozen-protocol run will record when the count is known in advance (H-ARITH-1); null otherwise. */
function plannedRecords(config: ProtocolExperimentConfig): number | null {
  if (operatorIdOf(config) !== "H-ARITH-1") return null;
  if (config.testBudget && "checkpoints" in config.testBudget) return config.testBudget.checkpoints.length;
  const lane = config.lane as ArithLaneParameters;
  return lane.split === "development" ? developmentGrid().length : heldOutSample(lane.heldOutCount).length;
}

async function researchSpec(binding: ResearchSpecBinding, profile: RiemannBudgetProfile, provider: ProviderKind, experimentRevisionId: string | null): Promise<RiemannRunSpec> {
  const identity = await implementationIdentity();
  return {
    schema: RIEMANN_RUN_SPEC_SCHEMA,
    operation: "benchmark",
    input: null,
    datasetRevisionId: null,
    experimentRevisionId,
    codec: null,
    envelope: null,
    decryptionIdentityId: null,
    budget: {
      profileId: profile.profileId,
      maxExpandedBytes: toCount(profile.maxExpandedBytes),
      maxRssBytes: toCount(profile.maxRssBytes),
      // The records and the report only (no input is copied); a Lean export check also holds the decompressed export.
      maxScratchBytes: toCount(provider === "lean" ? profile.maxScratchBytes : BigInt(GiB)),
      maxElapsedSeconds: profile.maxElapsedSeconds,
      threads: profile.threads,
    },
    providers: identity.providers.filter((p) => p.providerId === PROVIDER_PIN[provider] || (provider === "spectral" && p.providerId === "node-zlib-zstd")),
    executionClass: "cpu",
    implementationCommit: identity.commit,
    implementationTreeSha: identity.treeSha,
    sourceManifestSha256: identity.sourceManifestSha256,
    research: binding,
  };
}

function admitResearch(input: {
  spec: RiemannRunSpec; scope: string; idempotencyKey: string; requestSha256: string; totalBytes: number | null;
  research: Omit<ResearchRunRecord, "runId" | "configSha256" | "createdAt">; activeMessage: string;
}): { runId: string; replayed: boolean } {
  return riemannWrite(() => {
    const raced = findAdmission(input.scope, input.idempotencyKey);
    if (raced) {
      if (raced.requestSha256 !== input.requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
      return { runId: raced.runId, replayed: true };
    }
    const specRecord = ensureSpec(input.spec);
    const active = activeRunForSpec(specRecord.id);
    if (active) refuse("RUN_ACTIVE", input.activeMessage, { runId: active.id });
    const runId = randomUUID();
    const attemptId = randomUUID();
    const jobId = randomUUID();
    createRiemannTaskJob({
      id: jobId, runId, attemptId, specSha256: specRecord.sha256,
      initialize: () => {
        insertAdmittedRun({
          runId, jobId, attemptId, specId: specRecord.id, operation: "benchmark", totalBytes: input.totalBytes,
          scope: input.scope, idempotencyKey: input.idempotencyKey, requestSha256: input.requestSha256,
        });
        insertResearchRun({ runId, ...input.research });
      },
    });
    return { runId, replayed: false };
  });
}

/**
 * Admit one run of a frozen-protocol experiment revision (the caller already replayed a known key and checked the
 * host). Refuses when the lane's harness changed since the configuration was frozen.
 */
export async function admitProtocolExperimentRun(
  record: ProtocolExperimentRecord,
  idempotencyKey: string,
  requestSha256: string,
  deps: RiemannHostDependencies,
): Promise<{ run: RiemannRunView; replayed: boolean }> {
  const config = record.config as unknown as ProtocolExperimentConfig;
  const operator = operatorIdOf(config);
  const harness = laneHarness(operator);
  if (!harness || harness.harness !== config.harness || !harness.frozenProtocol || canonicalSha256(protocolRecord(harness)) !== record.protocolSha256) {
    refuse("PROVIDER_UNAVAILABLE", laneRefusal(operator) ?? "This experiment's frozen harness or protocol is not the one installed.", { reason: "harness_not_built" });
  }
  // A custom revision is development only: it never reads a frozen protocol's held-out data.
  if ((config as { schema?: unknown }).schema === CUSTOM_CONFIG_SCHEMA && (config.readsHeldOut !== false || config.purpose !== "development" || record.purpose !== "development")) {
    refuse("SPEC_INVALID", "A custom research revision runs on the operator's development scope only.", { reason: "held_out_refused" });
  }
  if (harness.needsZstd && !zstdAvailable()) refuse("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support.", { reason: "zstd_unavailable" });
  if (config.readsHeldOut !== (config.purpose === "qualification")) refuse("SPEC_INVALID", "Held-out data is read only by a qualification experiment.", { reason: "held_out_refused" });
  const profile = budgetProfile(config.budget.profileId, "research");
  if (!profile) refuse("SPEC_INVALID", "The experiment's budget profile is no longer admitted.");
  const spec = await researchSpec({ kind: "protocol-experiment", lane: record.hypothesisId, configSha256: record.configSha256 }, profile, config.provider, record.experimentRevisionId);
  const result = admitResearch({
    spec, scope: EXPERIMENT_RUNS_SCOPE, idempotencyKey, requestSha256, totalBytes: plannedRecords(config),
    research: { kind: "protocol-experiment", lane: record.hypothesisId, protocolExperimentId: record.experimentRevisionId, purpose: record.purpose, config: record.config },
    activeMessage: "A run of this experiment revision is already active.",
  });
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

// ---------------------------------------------------------------------------------------------------------------
// Lean export checks (P00-T04, docs/riemann/00 §10)

/** What a frozen target pins: everything the provider will compare the bytes it runs against. */
export function leanTargetIdentity(target: LeanExportTarget): Record<string, unknown> {
  return {
    targetId: target.targetId, kind: target.kind, exportPath: target.exportPath, compressedSha256: target.compressedSha256,
    uncompressedSha256: target.uncompressedSha256, uncompressedBytes: target.uncompressedBytes,
    declarations: [...target.declarations], axiomPolicy: target.axiomPolicy, profileId: target.profileId,
  };
}

export interface LeanExportCheckConfig {
  schema: "riemann-computation-config/v1";
  kind: "lean-export-check";
  provider: string;
  targetId: string;
  target: Record<string, unknown>;
  checkers: string[];
  toolchain: { providerId: string; distManifestSha256: string; releaseCommit: string };
  budget: { profileId: string };
}

export const LEAN_REPAIR_INSTRUCTION =
  "Run scripts/riemann/providers/acquire-lean.sh (toolchain) and acquire-lean.sh --exports (published exports) on this host.";

/** Resolved paths of the route on this host (the provider re-verifies every byte; this only checks presence). */
function leanPaths(target: LeanExportTarget): { root: string; distDir: string; exportPath: string | null } {
  const root = ageProviderRoot();
  return { root, distDir: path.join(root, LEAN_TOOLCHAIN_PIN.distDir), exportPath: target.exportPath ? path.join(root, target.exportPath) : null };
}

async function leanInstalled(target: LeanExportTarget): Promise<string | null> {
  const { root, exportPath } = leanPaths(target);
  const exists = (p: string) => fs.lstat(p).then((st) => st.isFile(), () => false);
  if (!(await exists(path.join(root, path.dirname(LEAN_TOOLCHAIN_PIN.distDir), "provider.json")))) return "toolchain_not_installed";
  if (exportPath && !(await exists(exportPath))) return "export_not_acquired";
  return null;
}

/**
 * `{kind: "lean-export-check", target, checker?}`. The fixture runs every checker (on the export and on its corrupted
 * copy) in one job; a published target runs ONE named checker per job, so each step is admitted, preflighted and
 * recorded on its own and the expensive ones can be refused without losing the cheap ones.
 */
async function admitLeanExportCheck(body: Record<string, unknown>, idempotencyKey: string, deps: RiemannHostDependencies): Promise<{ run: RiemannRunView; replayed: boolean }> {
  assertOnlyFields(body, ["apiVersion", "kind", "target", "checker"], "body");
  const target = typeof body.target === "string" ? leanExportTarget(body.target) : null;
  if (!target) refuse("SPEC_INVALID", `target must be one of ${LEAN_EXPORT_TARGET_IDS.map((t) => `"${t}"`).join(", ")}.`, { reason: "target" });
  let checkers: string[];
  if (target.kind === "fixture") {
    if (body.checker !== undefined) refuse("SPEC_INVALID", "The fixture runs every checker; it takes no checker.", { reason: "checker" });
    checkers = LEAN_CHECKERS.map((c) => c.id);
  } else {
    if (typeof body.checker !== "string" || !LEAN_CHECKERS.some((c) => c.id === body.checker)) {
      refuse("SPEC_INVALID", `checker must be one of ${LEAN_CHECKERS.map((c) => `"${c.id}"`).join(", ")}.`, { reason: "checker" });
    }
    checkers = [body.checker];
  }
  const requestSha256 = canonicalSha256({ operation: "computation", kind: LEAN_LANE, target: target.targetId, checker: target.kind === "fixture" ? null : checkers[0] });
  const prior = findAdmission(COMPUTATIONS_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
    return { run: runView(getRun(prior.runId)!), replayed: true };
  }
  requireEnabled();
  const hostReason = hostRefusal(deps.hostProfileId());
  if (hostReason) refuse("HOST_UNQUALIFIED", hostReason, { reason: "host_profile" });
  const missing = await leanInstalled(target);
  if (missing) refuse("PROVIDER_UNAVAILABLE", `The Lean export-check route is not installed on this host. ${LEAN_REPAIR_INSTRUCTION}`, { reason: missing });
  const profile = proofProfile(target.profileId);
  if (!profile) refuse("SPEC_INVALID", "The target's budget profile is not admitted.", { reason: "budget" });
  const config: LeanExportCheckConfig = {
    schema: "riemann-computation-config/v1", kind: "lean-export-check", provider: LEAN_PROVIDER_VERSION,
    targetId: target.targetId, target: leanTargetIdentity(target), checkers,
    toolchain: { providerId: LEAN_TOOLCHAIN_PIN.providerId, distManifestSha256: LEAN_TOOLCHAIN_PIN.distManifestSha256, releaseCommit: LEAN_TOOLCHAIN_PIN.releaseCommit },
    budget: { profileId: profile.profileId },
  };
  const configSha256 = canonicalSha256(config);
  const spec = await researchSpec({ kind: "computation", lane: LEAN_LANE, configSha256 }, profile, "lean", null);
  const result = admitResearch({
    spec, scope: COMPUTATIONS_SCOPE, idempotencyKey, requestSha256, totalBytes: checkers.length * (target.kind === "fixture" ? 2 : 1),
    research: { kind: "computation", lane: LEAN_LANE, protocolExperimentId: null, purpose: "computation", config: config as unknown as Record<string, unknown> },
    activeMessage: "An identical Lean export check is already active.",
  });
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

const LEAN_EXPORT_TARGET_IDS = ["fixture/v1", "grh-compact-challenge@mit-20261125", "grh-compact-solution@mit-20261125"] as const;

/** The provider's descriptor: a pure function of the frozen configuration, the host's provider root and the budget. */
function leanDescriptor(config: LeanExportCheckConfig, configSha256: string, common: {
  runLabel: string; implementationCommit: string | null; budget: { maxWallSeconds: number; maxRssBytes: number; maxOutputBytes: number };
}): Record<string, unknown> {
  const target = leanExportTarget(config.targetId)!;
  const paths = leanPaths(target);
  return {
    schema: "riemann-lean-job/v1", runLabel: common.runLabel, implementationCommit: common.implementationCommit, budget: common.budget,
    governed: { schema: GOVERNED_SCHEMA, purpose: "computation", configSha256 },
    toolchain: { providerId: LEAN_TOOLCHAIN_PIN.providerId, distDir: paths.distDir, files: LEAN_TOOLCHAIN_PIN.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size })) },
    target: {
      targetId: target.targetId, kind: target.kind, axiomPolicy: target.axiomPolicy, declarations: [...target.declarations],
      export: target.kind === "fixture" ? null : { path: paths.exportPath, compressedSha256: target.compressedSha256, sha256: target.uncompressedSha256, bytes: target.uncompressedBytes },
    },
    checkers: [...config.checkers],
  };
}

const LEAN_VERDICTS = new Set(["accepted", "rejected", "inconclusive", "resource_exhausted", "not_run"]);

/** Structural checks of a Lean report against its frozen configuration and its records. */
function leanReportProblem(config: LeanExportCheckConfig, configSha256: string, report: Json, records: Json[], recordsSha256: string): string | null {
  const governed = obj(report.governed);
  const descriptor = obj(report.descriptor);
  if (!governed || governed.purpose !== "computation" || governed.configSha256 !== configSha256) return "governed";
  const target = obj(descriptor?.target);
  if (!descriptor || !target || target.targetId !== config.targetId || !sameJson(descriptor.checkers, config.checkers)
    || !sameJson(target.declarations, config.target.declarations) || target.axiomPolicy !== config.target.axiomPolicy) return "descriptor";
  const toolchain = obj(descriptor.toolchain);
  if (!toolchain || toolchain.providerId !== config.toolchain.providerId
    || !sameJson(toolchain.files, LEAN_TOOLCHAIN_PIN.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size })))) return "descriptor";
  if (config.target.kind === "published") {
    const exp = obj(target.export);
    if (!exp || exp.compressedSha256 !== config.target.compressedSha256 || exp.sha256 !== config.target.uncompressedSha256 || exp.bytes !== config.target.uncompressedBytes) return "descriptor";
  } else if (target.export !== null) return "descriptor";
  const checks = obj(report.checks);
  if (!checks || checks.count !== records.length || checks.ndjsonSha256 !== recordsSha256) return "record_digest";
  const outcome = String(report.outcome);
  if (!["completed", "completed_with_rejection", "inconclusive", "truncated", "refused_drift"].includes(outcome)) return "outcome";
  // A drift refusal runs nothing; every other outcome needs a verified toolchain and the pinned export bytes.
  const tool = obj(report.toolchain);
  if (outcome === "refused_drift") return records.length === 0 ? null : "record_count";
  if (!tool || tool.verified !== true) return "toolchain";
  const exp = obj(report.export);
  if (!exp) return "export";
  if (config.target.kind === "published" && (exp.compressedSha256 !== config.target.compressedSha256 || exp.sha256 !== config.target.uncompressedSha256 || exp.bytes !== config.target.uncompressedBytes)) return "export";
  const subjects = config.target.kind === "fixture" ? ["export", "corrupted"] : ["export"];
  const expected = config.checkers.flatMap((c) => subjects.map((subject) => ({ c, subject })));
  if (records.length !== expected.length) return "record_count";
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.index !== i || r.checker !== expected[i].c || r.subject !== expected[i].subject || !LEAN_VERDICTS.has(String(r.verdict))) return "check_record";
  }
  const exhausted = records.some((r) => r.verdict === "resource_exhausted" || r.verdict === "not_run");
  const refusedExport = records.some((r) => r.subject === "export" && r.verdict === "rejected");
  // A corrupted fixture must be REFUSED; an acceptance or a checker error on it does not qualify the pipeline.
  const unrefusedCorruption = records.some((r) => r.subject === "corrupted" && r.verdict !== "rejected");
  const errored = records.some((r) => r.verdict === "inconclusive");
  const derived = exhausted ? "truncated" : refusedExport || unrefusedCorruption ? "completed_with_rejection" : errored ? "inconclusive" : "completed";
  if (derived !== outcome) return "outcome";
  return null;
}

/** The receipt's localProof dimension for a verified Lean report (scope: a locally checked export, never a rebuild). */
export function leanLocalProof(report: Json, records: readonly Json[]): "passed" | "failed" | "not_run" {
  const outcome = String(report.outcome);
  if (outcome === "completed") return "passed";
  if (outcome === "completed_with_rejection") return "failed";
  void records;
  return "not_run";
}

// ---------------------------------------------------------------------------------------------------------------
// Computations (zeta zeros)

export interface ZetaComputationConfig {
  schema: "riemann-computation-config/v1";
  kind: "zeta-zeros";
  provider: string;
  count: number;
  t0: number;
  t1: number;
  gridPerGram: number;
  checkHeights: number[];
  budget: { profileId: string };
}

/**
 * POST /api/riemann/computations: `{kind: "zeta-zeros", count: Count 1..10000}` or one of the atlas computations
 * (atlas-server.ts: "zeta-domain", "hardy-z", "prime-counting"), admitted to the shared worker.
 */
export async function admitComputation(
  body: Record<string, unknown>,
  idempotencyKey: string,
  overrides: Partial<RiemannHostDependencies> = {},
): Promise<{ run: RiemannRunView; replayed: boolean }> {
  const deps = hostDeps(overrides);
  if (typeof body.kind === "string" && isAtlasLane(body.kind)) return admitAtlasComputation(body.kind, body, idempotencyKey, deps);
  if (body.kind === LEAN_LANE) return admitLeanExportCheck(body, idempotencyKey, deps);
  if (body.kind !== "zeta-zeros") refuse("SPEC_INVALID", `kind must be one of "zeta-zeros", ${ATLAS_LANES.map((l) => `"${l}"`).join(", ")}, "${LEAN_LANE}".`, { reason: "kind" });
  assertOnlyFields(body, ["apiVersion", "kind", "count"], "body");
  if (!isCount(body.count) || BigInt(body.count) < BigInt(1) || BigInt(body.count) > BigInt(ZETA_ZEROS_MAX_COUNT)) {
    refuse("SPEC_INVALID", `count must be a canonical decimal string from 1 to ${ZETA_ZEROS_MAX_COUNT}.`, { reason: "count", maxCount: ZETA_ZEROS_MAX_COUNT });
  }
  const count = Number(body.count);
  const requestSha256 = canonicalSha256({ operation: "computation", kind: "zeta-zeros", count: body.count });
  const prior = findAdmission(COMPUTATIONS_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
    return { run: runView(getRun(prior.runId)!), replayed: true };
  }
  requireEnabled();
  const hostReason = hostRefusal(deps.hostProfileId());
  if (hostReason) refuse("HOST_UNQUALIFIED", hostReason, { reason: "host_profile" });
  const config: ZetaComputationConfig = {
    schema: "riemann-computation-config/v1", kind: "zeta-zeros", provider: ZETA_PROVIDER_VERSION, count,
    t0: ZETA_COMPUTATION_PARAMETERS.t0, t1: ZETA_COMPUTATION_PARAMETERS.t1, gridPerGram: ZETA_COMPUTATION_PARAMETERS.gridPerGram,
    checkHeights: [...ZETA_COMPUTATION_PARAMETERS.checkHeights], budget: { profileId: BASELINE_PROFILE.profileId },
  };
  const configSha256 = canonicalSha256(config);
  const spec = await researchSpec({ kind: "computation", lane: "zeta-zeros", configSha256 }, BASELINE_PROFILE, "zeta", null);
  const result = admitResearch({
    spec, scope: COMPUTATIONS_SCOPE, idempotencyKey, requestSha256, totalBytes: count,
    research: { kind: "computation", lane: "zeta-zeros", protocolExperimentId: null, purpose: "computation", config: config as unknown as Record<string, unknown> },
    activeMessage: "An identical zeta-zero computation is already active.",
  });
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

async function admitAtlasComputation(kind: AtlasLane, body: Record<string, unknown>, idempotencyKey: string, deps: RiemannHostDependencies): Promise<{ run: RiemannRunView; replayed: boolean }> {
  const { config, request } = atlasConfig(kind, body, BASELINE_PROFILE.profileId);
  const requestSha256 = canonicalSha256({ operation: "computation", ...request });
  const prior = findAdmission(COMPUTATIONS_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
    return { run: runView(getRun(prior.runId)!), replayed: true };
  }
  requireEnabled();
  const hostReason = hostRefusal(deps.hostProfileId());
  if (hostReason) refuse("HOST_UNQUALIFIED", hostReason, { reason: "host_profile" });
  const configSha256 = canonicalSha256(config);
  const spec = await researchSpec({ kind: "computation", lane: kind, configSha256 }, BASELINE_PROFILE, "zeta", null);
  const result = admitResearch({
    spec, scope: COMPUTATIONS_SCOPE, idempotencyKey, requestSha256, totalBytes: atlasPlannedRecords(config),
    research: { kind: "computation", lane: kind, protocolExperimentId: null, purpose: "computation", config: config as unknown as Record<string, unknown> },
    activeMessage: `An identical ${kind} computation is already active.`,
  });
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

// ---------------------------------------------------------------------------------------------------------------
// The held-out ledger of the frozen protocols

/** Granted held-out accesses of this hypothesis version recorded before `event` (all of them when event is null). */
function grantedBefore(events: readonly ProtocolAccessEvent[], event: ProtocolAccessEvent | null): number {
  const granted = events.filter((e) => e.outcome === "granted" && e.heldOut);
  if (!event) return granted.length;
  const index = granted.findIndex((e) => e.protocolSha256 === event.protocolSha256 && e.sequence === event.sequence);
  return index < 0 ? granted.length : index;
}

/** The run's own granted held-out access and how many were granted before it (null when the ledger holds none). */
export function heldOutLedgerFor(runId: string, record: ProtocolExperimentRecord): { event: ProtocolAccessEvent; prior: number } | null {
  const events = protocolAccessEvents(record.hypothesisId, record.hypothesisVersion);
  const own = events.find((e) => e.runId === runId && e.outcome === "granted" && e.heldOut);
  return own ? { event: own, prior: grantedBefore(events, own) } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The worker side

export interface ResearchAttemptPlan {
  readonly research: ResearchRunRecord;
  readonly provider: ProviderKind;
  readonly experiment: ProtocolExperimentRecord | null;
  readonly readsHeldOut: boolean;
  /** Granted held-out accesses of this hypothesis version before this run (qualification only). */
  readonly priorHeldOutAccesses: number | null;
}

/** Preflight: the frozen identity again, the held-out guard, and the installed harness. */
export function planResearchAttempt(runId: string, spec: RiemannRunSpec): ResearchAttemptPlan {
  const research = getResearchRun(runId);
  if (!research || !spec.research || spec.research.configSha256 !== research.configSha256 || spec.research.kind !== research.kind || spec.research.lane !== research.lane) {
    refuse("SOURCE_CHANGED", "The run is not bound to the research configuration its spec names.", { reason: "research_binding" });
  }
  if (research.kind === "computation") {
    if (research.lane === LEAN_LANE) {
      // The frozen target must still be the installed route's; the provider re-checks every pin on the bytes it runs.
      const config = research.config as unknown as LeanExportCheckConfig;
      const target = leanExportTarget(config.targetId);
      if (!target || !sameJson(leanTargetIdentity(target), config.target) || config.toolchain.distManifestSha256 !== LEAN_TOOLCHAIN_PIN.distManifestSha256) {
        refuse("SOURCE_CHANGED", "The frozen Lean target no longer matches the installed route's pins.", { reason: "lean_target_changed" });
      }
      return { research, provider: "lean", experiment: null, readsHeldOut: false, priorHeldOutAccesses: null };
    }
    if (research.lane !== "zeta-zeros" && !isAtlasLane(research.lane)) refuse("SPEC_INVALID", "Unknown computation kind.", { reason: "computation_kind" });
    return { research, provider: "zeta", experiment: null, readsHeldOut: false, priorHeldOutAccesses: null };
  }
  const experiment = getProtocolExperiment(research.protocolExperimentId ?? "");
  if (!experiment || experiment.configSha256 !== research.configSha256 || spec.experimentRevisionId !== experiment.experimentRevisionId) {
    refuse("SOURCE_CHANGED", "The run's frozen experiment configuration differs from its record.", { reason: "experiment_identity" });
  }
  const config = experiment.config as unknown as ProtocolExperimentConfig;
  // THE HELD-OUT GUARD: only a qualification configuration may read held-out; a refusal is itself a ledger event.
  if (config.readsHeldOut && !(experiment.purpose === "qualification" && config.purpose === "qualification" && config.ledgerPurpose === "qualification")) {
    riemannWrite(() => appendProtocolAccessEvent({
      protocolSha256: experiment.protocolSha256, runId, protocolExperimentId: experiment.experimentRevisionId, hypothesisId: experiment.hypothesisId,
      hypothesisVersion: experiment.hypothesisVersion, purpose: "development_evaluation", heldOut: true, outcome: "refused", label: `run-${runId}`,
    }));
    refuse("SPEC_INVALID", "Held-out data is read only by a qualification experiment; this configuration is refused.", { reason: "held_out_refused" });
  }
  const harness = laneHarness(operatorIdOf(config));
  if (!harness || harness.harness !== config.harness) refuse("PROVIDER_UNAVAILABLE", "This experiment's harness version is not installed.", { reason: "harness_not_built" });
  const prior = config.readsHeldOut ? grantedBefore(protocolAccessEvents(experiment.hypothesisId, experiment.hypothesisVersion), null) : null;
  return { research, provider: config.provider, experiment, readsHeldOut: config.readsHeldOut, priorHeldOutAccesses: prior };
}

/** The descriptor the provider reads, a pure function of the frozen records, the run and its budget. */
function researchDescriptor(plan: ResearchAttemptPlan, launch: { runId: string; implementationCommit: string; maxElapsedSeconds: number; maxRssBytes: number; maxScratchBytes: number }): Record<string, unknown> {
  const budget = {
    maxWallSeconds: Math.max(1, Math.min(1800, launch.maxElapsedSeconds - RESEARCH_WALL_MARGIN_SECONDS)),
    // Self-monitored below the scope's hard MemoryMax, so a budget stop still writes its report.
    maxRssBytes: Math.max(64 * MiB, Math.min(512 * MiB, Math.floor((launch.maxRssBytes * 7) / 8))),
    maxOutputBytes: RESEARCH_MAX_OUTPUT_BYTES,
  };
  const common = {
    runLabel: `run-${launch.runId}`,
    implementationCommit: /^[0-9a-f]{7,64}$/.test(launch.implementationCommit) ? launch.implementationCommit : null,
    budget,
  };
  if (plan.provider === "lean") {
    return leanDescriptor(plan.research.config as unknown as LeanExportCheckConfig, plan.research.configSha256, {
      runLabel: common.runLabel, implementationCommit: common.implementationCommit,
      // A Lean check is sized by its own profile, not by the 1,800 s / 512 MiB research caps above.
      budget: { maxWallSeconds: Math.max(1, launch.maxElapsedSeconds - RESEARCH_WALL_MARGIN_SECONDS), maxRssBytes: launch.maxRssBytes, maxOutputBytes: launch.maxScratchBytes },
    });
  }
  if (plan.provider === "zeta" && isAtlasLane(plan.research.lane)) {
    return atlasDescriptor(plan.research.config as unknown as AtlasConfig, common, plan.research.configSha256);
  }
  if (plan.provider === "zeta") {
    const c = plan.research.config as unknown as ZetaComputationConfig;
    return {
      schema: "riemann-zeta-job/v1", ...common, t0: c.t0, t1: c.t1, maxZeros: c.count, gridPerGram: c.gridPerGram, checkHeights: [...c.checkHeights],
      governed: { schema: GOVERNED_SCHEMA, purpose: "computation", configSha256: plan.research.configSha256 },
    };
  }
  const experiment = plan.experiment!;
  const config = experiment.config as unknown as ProtocolExperimentConfig;
  const governed = {
    schema: GOVERNED_SCHEMA, purpose: config.purpose, experimentRevisionId: experiment.experimentRevisionId, configSha256: experiment.configSha256,
    priorHeldOutAccesses: config.readsHeldOut ? plan.priorHeldOutAccesses : null, testBudget: config.testBudget,
  };
  if (plan.provider === "spectral") {
    const lane = config.lane as SpectralLaneParameters;
    return { schema: "riemann-spectral-job/v1", ...common, families: lane.families, realInputs: null, governed };
  }
  const operator = operatorIdOf(config);
  if (isConsequenceHypothesis(operator)) {
    const lane = config.lane as ConsequenceLaneParameters;
    return {
      schema: "riemann-conseq-job/v1", ...common, hypothesisId: operator, split: lane.split, seed: config.seed,
      consequence: { exhaustiveLimit: lane.scope.exhaustiveLimit, samplesPerGroup: lane.scope.samplesPerGroup }, governed,
    };
  }
  if (operator === "H-ARITH-1") {
    const lane = config.lane as ArithLaneParameters;
    return {
      schema: "riemann-arith-job/v1", ...common, hypothesisId: "H-ARITH-1", split: lane.split, seed: config.seed,
      arith: { prec: lane.prec, segmentSize: lane.segmentSize, chunkBits: lane.chunkBits, heldOutCount: lane.heldOutCount }, primality: null, governed,
    };
  }
  const lane = config.lane as PrimLaneParameters;
  return {
    schema: "riemann-arith-job/v1", ...common, hypothesisId: "H-PRIM-1", split: lane.split, seed: config.seed,
    arith: null, primality: { bands: [...lane.bands], perClassPerBand: lane.perClassPerBand }, governed,
  };
}

/** Write the attempt's descriptor and launch record (exclusive create). */
export async function writeResearchAttempt(dir: string, plan: ResearchAttemptPlan, launch: {
  attemptId: string; launchToken: string; runId: string; implementationCommit: string; maxElapsedSeconds: number; maxRssBytes: number; maxScratchBytes?: number;
}): Promise<void> {
  const descriptor = researchDescriptor(plan, { ...launch, maxScratchBytes: launch.maxScratchBytes ?? GiB });
  await fs.writeFile(path.join(dir, DESCRIPTOR_NAME[plan.provider]), `${JSON.stringify(descriptor)}\n`, { flag: "wx", mode: 0o600 });
  await fs.writeFile(path.join(dir, "launch.json"), `${JSON.stringify({ schema: "riemann-provider-launch/v1", attemptId: launch.attemptId, launchToken: launch.launchToken })}\n`, { flag: "wx", mode: 0o600 });
}

/**
 * Record a qualification run's held-out access durably, inside the executor's fenced launch-intent transaction (so
 * it exists before the child that reads the held-out split can). The ledger must still hold exactly the prior count
 * the descriptor was written with.
 */
export function recordProtocolHeldOutAccess(plan: ResearchAttemptPlan, runId: string): void {
  if (!plan.readsHeldOut || !plan.experiment) return;
  const experiment = plan.experiment;
  const prior = grantedBefore(protocolAccessEvents(experiment.hypothesisId, experiment.hypothesisVersion), null);
  if (prior !== plan.priorHeldOutAccesses) refuse("STALE_REVISION", "The held-out ledger moved while this run was being prepared.", { reason: "held_out_ledger_moved" });
  const event = appendProtocolAccessEvent({
    protocolSha256: experiment.protocolSha256, runId, protocolExperimentId: experiment.experimentRevisionId, hypothesisId: experiment.hypothesisId,
    hypothesisVersion: experiment.hypothesisVersion, purpose: "qualification", heldOut: true, outcome: "granted", label: `run-${runId}`,
  });
  appendEvent(runId, "protocol.held_out_access", {
    stage: "preflight",
    message: `Held-out split of ${experiment.hypothesisId} v${experiment.hypothesisVersion} opened for qualification (ledger event ${event.sequence}${prior > 0 ? `; read ${prior} time${prior === 1 ? "" : "s"} before` : ""}).`,
  });
}

export function researchRecordsFile(research: ResearchRunRecord): string {
  return recordsNameOf(research);
}

export function researchProviderOf(research: ResearchRunRecord): ProviderKind {
  if (research.kind === "computation") return research.lane === LEAN_LANE ? "lean" : "zeta";
  return (research.config as unknown as ProtocolExperimentConfig).provider;
}

// ---------------------------------------------------------------------------------------------------------------
// Report verification (worker before publishing, route before serving)

interface VerifyContext {
  readonly runId: string;
  readonly research: ResearchRunRecord;
  readonly experiment: ProtocolExperimentRecord | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Json : null);

/**
 * Every structural check of one research report against its frozen records and its record texts (the canonical JCS
 * lines, in order). Returns the first problem's code, or null when the report verifies.
 */
export function researchReportProblem(reportValue: unknown, recordTexts: readonly string[], ctx: VerifyContext): string | null {
  const report = obj(reportValue);
  if (!report) return "report_shape";
  const lane = ctx.research.lane;
  const schemaLane = schemaLaneOf(ctx.research);
  if (report.schema !== reportSchemaOf(schemaLane)) return "report_schema";
  if (report.runLabel !== `run-${ctx.runId}`) return "run_label";
  const records: Json[] = [];
  for (const text of recordTexts) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return "record_json"; }
    const record = obj(parsed);
    if (!record || canonicalJson(record) !== text) return "record_not_canonical";
    records.push(record);
  }
  const recordsSha256 = sha256(recordTexts.map((t) => `${t}\n`).join(""));
  const descriptor = obj(report.descriptor);
  const governed = obj(report.governed);
  if (!descriptor || !governed || governed.schema !== GOVERNED_SCHEMA) return "governed";
  if (!records.every((r) => r.schema === recordSchemaOf(schemaLane))) return "record_schema";

  if (ctx.research.kind === "computation" && lane === LEAN_LANE) {
    return leanReportProblem(ctx.research.config as unknown as LeanExportCheckConfig, ctx.research.configSha256, report, records, recordsSha256);
  }
  if (ctx.research.kind === "computation" && isAtlasLane(lane)) {
    if (governed.purpose !== "computation" || governed.configSha256 !== ctx.research.configSha256) return "governed";
    const block = obj(report.records);
    if (!block || block.count !== records.length || block.ndjsonSha256 !== recordsSha256) return "record_digest";
    if (block.droppedForOutputBudget !== false && report.outcome !== "truncated") return "record_digest";
    return atlasReportProblem(ctx.research.config as unknown as AtlasConfig, report, records);
  }
  if (ctx.research.kind === "computation") {
    const config = ctx.research.config as unknown as ZetaComputationConfig;
    if (governed.purpose !== "computation" || governed.configSha256 !== ctx.research.configSha256) return "governed";
    if (descriptor.t0 !== config.t0 || descriptor.t1 !== config.t1 || descriptor.maxZeros !== config.count || descriptor.gridPerGram !== config.gridPerGram
      || !sameJson(descriptor.checkHeights, config.checkHeights)) return "descriptor";
    const zeros = obj(report.zeros);
    if (!zeros || zeros.count !== records.length || zeros.ndjsonSha256 !== recordsSha256) return "record_digest";
    if (zeros.droppedForOutputBudget !== false && report.outcome !== "truncated") return "record_digest";
    if (records.length > config.count) return "record_count";
    const counts = obj(report.counts);
    if (!counts || typeof counts.zerosReported !== "number" || counts.zerosReported < records.length || !Array.isArray(counts.checks)) return "counts";
    for (let i = 0; i < records.length; i++) {
      const z = records[i];
      if (z.index !== (records[0].index as number) + i || typeof z.t !== "number" || typeof z.lo !== "number" || typeof z.hi !== "number"
        || typeof z.uncertainty !== "number" || !((z.lo as number) <= (z.t as number) && (z.t as number) <= (z.hi as number)) || !((z.uncertainty as number) >= 0)) return "zero_record";
    }
    if (!["completed", "completed_with_mismatch", "truncated"].includes(String(report.outcome))) return "outcome";
    if (report.outcome !== "truncated" && records.length !== config.count) return "record_count";
    return null;
  }

  const experiment = ctx.experiment;
  if (!experiment) return "experiment";
  const config = experiment.config as unknown as ProtocolExperimentConfig;
  // The operator that ran (a custom revision's `operatorId`; otherwise the frozen hypothesis itself) and its version.
  const operator = operatorIdOf(config);
  const custom = (config as { schema?: unknown }).schema === CUSTOM_CONFIG_SCHEMA;
  const operatorVersion = custom ? (config as unknown as { operatorHypothesisVersion?: unknown }).operatorHypothesisVersion : experiment.hypothesisVersion;
  if (custom && (config.readsHeldOut !== false || config.purpose !== "development" || config.testBudget !== null)) return "governed";
  if (governed.configSha256 !== experiment.configSha256 || governed.experimentRevisionId !== experiment.experimentRevisionId
    || governed.purpose !== config.purpose || !sameJson(governed.testBudget, config.testBudget)) return "governed";
  const hyp = obj(report.hypothesis);
  if (!hyp || hyp.id !== operator || hyp.version !== operatorVersion) return "hypothesis";
  const trials = obj(report.trials);
  if (!trials || trials.count !== records.length || trials.ndjsonSha256 !== recordsSha256 || typeof trials.droppedForOutputBudget !== "boolean") return "record_digest";
  const summary = obj(report.summary);
  if (!summary) return "summary";
  const outcome = String(report.outcome);
  if (!["completed", "stopped_on_failure", "truncated"].includes(outcome)) return "outcome";
  // Records dropped at the output cap: the run is truncated and the summary may count more than were kept.
  const dropped = trials.droppedForOutputBudget === true;
  if (dropped && outcome !== "truncated") return "record_digest";

  if (config.provider === "arith") {
    if (!sameJson(report.protocol, config.protocol)) return "protocol";
    const laneParams = config.lane as ArithLaneParameters | PrimLaneParameters | ConsequenceLaneParameters;
    if (descriptor.hypothesisId !== operator || descriptor.split !== laneParams.split || descriptor.seed !== config.seed) return "descriptor";
    if (isConsequenceHypothesis(operator)) {
      const c = laneParams as ConsequenceLaneParameters;
      if (descriptor.schema !== "riemann-conseq-job/v1" || !sameJson(descriptor.consequence, c.scope) || "arith" in descriptor || "primality" in descriptor) return "descriptor";
      if (!dropped && summary.trialsRun !== records.length) return "summary_count";
      const problem = consequenceVerdictProblem(summary, outcome, config, report);
      if (problem) return problem;
    } else if (operator === "H-ARITH-1") {
      const a = laneParams as ArithLaneParameters;
      if (!sameJson(descriptor.arith, { prec: a.prec, segmentSize: a.segmentSize, chunkBits: a.chunkBits, heldOutCount: a.heldOutCount }) || descriptor.primality !== null) return "descriptor";
      if (!dropped && summary.checkpointsRun !== records.length) return "summary_count";
    } else {
      const p = laneParams as PrimLaneParameters;
      if (!sameJson(descriptor.primality, { bands: p.bands, perClassPerBand: p.perClassPerBand }) || descriptor.arith !== null) return "descriptor";
      if (!dropped && summary.trialsRun !== records.length) return "summary_count";
    }
    if (!records.every((r) => r.hypothesisId === operator && r.protocolId === config.protocolId && r.split === laneParams.split)) return "record_split";
    if (config.readsHeldOut ? !obj(report.heldOutAccess) : report.heldOutAccess !== null) return "held_out_access";
    if (obj(report.claims)?.performance !== "none") return "claims";
  } else {
    if (!sameJson(summary.protocol, config.protocol)) return "protocol";
    const s = config.lane as SpectralLaneParameters;
    if (!sameJson(descriptor.families, s.families) || descriptor.realInputs !== null) return "descriptor";
    const dev = obj(summary.development);
    const held = obj(summary.heldOut);
    if (!dev || !held || (!dropped && (dev.trials as number) + (held.trials as number) !== records.length)) return "summary_count";
    const phases = new Set(records.map((r) => r.phase));
    if (!records.every((r, i) => r.trialIndex === i)) return "record_order";
    if (!config.readsHeldOut && (phases.has("held-out") || held.trials !== 0 || (Array.isArray(summary.verdicts) && summary.verdicts.length > 0) || report.heldOutAccess !== null)) return "record_split";
    if (![...phases].every((p) => p === "development" || (config.readsHeldOut && p === "held-out"))) return "record_split";
    const claims = obj(report.claims);
    if (!claims) return "claims";
    if (claims.performance !== "none") {
      // THE FROZEN PROMOTION RULE: only a clean, first, full qualification that the frozen verdict supports.
      const promoted = config.purpose === "qualification" && config.testBudget === null && outcome === "completed"
        && summary.hypothesisResult === "supported_on_some_families" && report.heldOutAccessedMoreThanOnce === false;
      if (!promoted) return "claims";
    }
  }

  // The held-out ledger: development carries none; a qualification report must match the run's own granted event.
  if (!config.readsHeldOut) {
    if (report.heldOut !== null || report.heldOutAccessedMoreThanOnce !== false) return "held_out_ledger";
  } else {
    const ledger = heldOutLedgerFor(ctx.runId, experiment);
    const held = obj(report.heldOut);
    if (!ledger || !held || held.priorGrantedAccesses !== ledger.prior || held.grantedHeldOutAccesses !== ledger.prior + 1
      || report.heldOutAccessedMoreThanOnce !== ledger.prior > 0 || held.heldOutAccessedMoreThanOnce !== ledger.prior > 0) return "held_out_ledger";
  }
  return null;
}

/**
 * THE FOLLOW-ON VERDICT RULE (H-NQR-1, H-GAP-1, H-APR-1), re-derived from the report's own counts: a development run
 * decides nothing; "supported" needs a clean, complete, frozen-scope (no test budget) qualification whose every
 * instance was certified within the bound, read from held-out data for the first time; a recorded failure is
 * "not_supported". Any other word, or a word the counts do not justify, refuses the report.
 */
function consequenceVerdictProblem(summary: Json, outcome: string, config: ProtocolExperimentConfig, report: Json): string | null {
  const verdicts = obj(summary.verdicts);
  if (!verdicts) return "summary";
  const n = (k: string) => (typeof verdicts[k] === "number" ? verdicts[k] as number : -1);
  const [within, violated, undecided, disagree] = [n("within_bound"), n("bound_violated"), n("undecided"), n("method_disagreement")];
  if ([within, violated, undecided, disagree].some((v) => v < 0) || summary.instances !== within + violated + undecided + disagree) return "summary_count";
  const failed = violated + disagree > 0;
  if (failed !== (outcome === "stopped_on_failure")) return "outcome";
  const word = summary.hypothesisResult;
  if (word === "supported") {
    const clean = config.purpose === "qualification" && config.testBudget === null && outcome === "completed" && !failed && undecided === 0 && within > 0
      && report.heldOutAccessedMoreThanOnce === false;
    return clean ? null : "verdict";
  }
  if (word === "not_supported") return config.purpose === "qualification" && failed ? null : "verdict";
  if (word === "inconclusive") return config.purpose === "development" || !failed ? null : "verdict";
  return "verdict";
}

export interface VerifiedResearchOutput {
  readonly report: Json;
  readonly reportPath: string;
  readonly reportSha256: string;
  readonly reportBytes: bigint;
  readonly records: Json[];
  readonly recordsSha256: string;
  readonly reportSchema: string;
}

async function readBounded(file: string): Promise<Buffer | null> {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size > REPORT_FILE_MAX_BYTES) return null;
  return fs.readFile(file);
}

function contextFor(runId: string): VerifyContext {
  const research = getResearchRun(runId);
  if (!research) refuse("NOT_FOUND", "This run is not a research run.", { reason: "not_research" });
  const experiment = research.protocolExperimentId ? getProtocolExperiment(research.protocolExperimentId) : null;
  return { runId, research, experiment };
}

/**
 * Verify what the child wrote, trusting nothing it says: report.json must hash to the result's reportSha256, the
 * records file must split into canonical JCS lines, and the report must pass every structural check. Null otherwise.
 */
export async function verifyResearchOutput(dir: string, runId: string, expectedReportSha256: unknown): Promise<VerifiedResearchOutput | null> {
  if (!isSha256(expectedReportSha256)) return null;
  const ctx = contextFor(runId);
  const reportPath = path.join(dir, "report.json");
  const reportBuffer = await readBounded(reportPath);
  const ndjson = await readBounded(path.join(dir, recordsNameOf(ctx.research)));
  if (!reportBuffer || !ndjson) return null;
  if (sha256(reportBuffer) !== expectedReportSha256) return null;
  let report: unknown;
  try { report = JSON.parse(reportBuffer.toString("utf8")); } catch { return null; }
  const text = ndjson.toString("utf8");
  if (text.length > 0 && !text.endsWith("\n")) return null;
  const lines = text.length ? text.slice(0, -1).split("\n") : [];
  if (researchReportProblem(report, lines, ctx) !== null) return null;
  return {
    report: report as Json, reportPath, reportSha256: expectedReportSha256, reportBytes: BigInt(reportBuffer.length),
    records: lines.map((l) => JSON.parse(l) as Json), recordsSha256: sha256(text), reportSchema: reportSchemaOf(schemaLaneOf(ctx.research))!,
  };
}

/** The receipt's research block and evidence for a verified output. */
export function researchReceipt(output: VerifiedResearchOutput, research: ResearchRunRecord): Record<string, unknown> {
  const experiment = research.protocolExperimentId ? getProtocolExperiment(research.protocolExperimentId) : null;
  const config = experiment?.config as unknown as ProtocolExperimentConfig | undefined;
  const spectral = research.lane === "H-SPEC-1";
  const failed = spectral && output.records.some((r) => r.outcome !== "ok");
  const lean = research.lane === LEAN_LANE;
  const evidence: VerificationEvidence = {
    integrity: "passed", envelopeAuthentication: "not_applicable", authorSignature: "not_applicable",
    // H-SPEC-1 trials are recorded only after an independent decode restores the identical SHA-256.
    bitExactRoundTrip: spectral ? (failed ? "failed" : output.records.length ? "passed" : "not_run") : "not_applicable",
    // A Lean export check's own scope: the named checkers on the pinned export file (never a source rebuild).
    externalProof: "not_applicable", localProof: lean ? leanLocalProof(output.report, output.records) : "not_applicable",
  };
  return {
    evidence,
    measurements: { ...emptyMeasurements(), timingScope: "provider child: wall and CPU time inside the report; no byte throughput is claimed" },
    research: {
      kind: research.kind, lane: research.lane, purpose: research.purpose, configSha256: research.configSha256,
      experimentRevisionId: experiment?.experimentRevisionId ?? null, protocolSha256: experiment?.protocolSha256 ?? null,
      testBudget: config ? config.testBudget !== null : false,
      reportSchema: output.reportSchema, reportSha256: output.reportSha256, recordsSha256: output.recordsSha256, recordCount: output.records.length,
      outcome: typeof output.report.outcome === "string" ? output.report.outcome : null,
      heldOutAccessedMoreThanOnce: output.report.heldOutAccessedMoreThanOnce === true,
    },
  };
}

/**
 * A research run's report, verified BEFORE it is served: the stored bytes re-hash to the published artifact record,
 * the stored records match the recorded count and digest, and the report passes every structural check against them
 * and the held-out ledger. Unverifiable is 409 SOURCE_CHANGED ("report_unverifiable").
 */
export async function verifiedResearchReport(runId: string): Promise<{ report: Json; reportSha256: string; artifactId: string; trialCount: number }> {
  const { report, reportSha256, artifactId, trialCount } = await verifiedStoredResearch(runId);
  return { report, reportSha256, artifactId, trialCount };
}

/** verifiedResearchReport plus the verified record texts (canonical JCS, in order), for the atlas layers. */
async function verifiedStoredResearch(runId: string): Promise<{ report: Json; reportSha256: string; artifactId: string; trialCount: number; texts: string[] }> {
  const ctx = contextFor(runId);
  const stored = getResearchReport(runId);
  if (!stored) refuse("NOT_FOUND", "This run has no verified report (yet).", { reason: "report_absent" });
  const unverifiable = (problem: string): never => refuse("SOURCE_CHANGED", "The stored report failed verification and is not served.", { reason: "report_unverifiable", problem });
  const artifact = getArtifact(stored.artifactId);
  if (!artifact) return unverifiable("report_artifact");
  let bytes: Buffer;
  try {
    const chunks: Buffer[] = [];
    await hashVerifiedFile(resolveLocator(artifact.locator), { byteLength: BigInt(artifact.byteLength), sha256: artifact.sha256 }, (chunk) => { chunks.push(Buffer.from(chunk)); });
    bytes = Buffer.concat(chunks);
  } catch {
    return unverifiable("report_digest");
  }
  let report: unknown;
  try { report = JSON.parse(bytes.toString("utf8")); } catch { return unverifiable("report_json"); }
  // Its bytes are the recorded ones (digest above). A lane or report schema this version does not know (a newer
  // installation's record, read after a rollback) is named with the supported schemas, not called corrupt (P15-T04).
  const schema = (report as { schema?: unknown } | null)?.schema;
  const expected = reportSchemaOf(schemaLaneOf(ctx.research));
  if (typeof schema === "string" && schema !== expected && /^riemann-[a-z0-9-]+-report\/v\d+$/.test(schema)) {
    throw unsupportedFormat("report", schema, expected ? "report_schema_unsupported" : "report_lane_unsupported");
  }
  const texts = allResearchRecordTexts(runId);
  if (texts.length !== stored.recordCount || sha256(texts.map((t) => `${t}\n`).join("")) !== stored.recordsSha256) unverifiable("record_rows");
  const problem = researchReportProblem(report, texts, ctx);
  if (problem) unverifiable(problem);
  return { report: report as Json, reportSha256: artifact.sha256, artifactId: artifact.artifactId, trialCount: stored.recordCount, texts };
}

/** A research run's records (trials or zeros) after the exclusive index `after`, in order. */
export function researchRecordsPage(runId: string, after: number, limit: number): { items: Record<string, unknown>[]; nextAfter: number | null; trialCount: number } {
  contextFor(runId);
  const rows = listResearchRecords(runId, after, limit);
  const total = countResearchRecords(runId);
  const last = rows.length ? rows[rows.length - 1].index : null;
  return { items: rows.map((r) => r.record), nextAfter: last !== null && last < total - 1 ? last : null, trialCount: total };
}

// ---------------------------------------------------------------------------------------------------------------
// The atlas's computed layer

export interface ComputedZeros {
  runId: string;
  completedAt: string;
  count: number;
  maxT: number | null;
  method: string;
  maxUncertainty: number | null;
  countChecks: { T: number; formulaN: number; foundN: number; ok: boolean }[];
  items: { index: number; t: number; uncertainty: number }[];
  artifactId: string;
}

const ZETA_METHOD = "Sign changes of Hardy's Z(t): Euler–Maclaurin below t = 200, Riemann–Siegel (C0..C4) above; separating intervals with estimated rounding errors (not interval arithmetic), counts checked against N(T).";

export interface ComputedAtlasLayer {
  runId: string;
  completedAt: string;
  layerUrl: string;
  [key: string]: unknown;
}

/** The latest completed zeta-zero computation whose report verifies, or null. */
async function latestZeros(): Promise<ComputedZeros | null> {
  for (const { run } of completedResearchRuns("zeta-zeros", 25)) {
    let verified: Awaited<ReturnType<typeof verifiedResearchReport>>;
    try { verified = await verifiedResearchReport(run.id); }
    catch (error) { if (error instanceof RiemannContractError) continue; throw error; }
    const report = verified.report;
    const accuracy = obj(report.accuracy);
    const records = listResearchRecords(run.id, -1, ATLAS_ITEMS).map((r) => r.record);
    const last = obj(accuracy?.lastZero);
    return {
      runId: run.id,
      completedAt: run.updatedAt,
      count: verified.trialCount,
      maxT: typeof last?.t === "number" ? last.t : null,
      method: ZETA_METHOD,
      maxUncertainty: typeof accuracy?.uncertaintyMax === "number" ? accuracy.uncertaintyMax : null,
      countChecks: zeroCountChecks(report),
      items: records.map((z) => ({ index: z.index as number, t: z.t as number, uncertainty: z.uncertainty as number })),
      artifactId: verified.artifactId,
    };
  }
  return null;
}

/** The latest COMPLETED run of one atlas lane whose report verifies (stored bytes, records and structure), or null. */
async function latestAtlas(lane: AtlasLane): Promise<ComputedAtlasLayer | null> {
  for (const { run, research } of completedResearchRuns(lane, 25)) {
    let verified: Awaited<ReturnType<typeof verifiedResearchReport>>;
    try { verified = await verifiedResearchReport(run.id); }
    catch (error) { if (error instanceof RiemannContractError) continue; throw error; }
    return {
      runId: run.id, completedAt: run.updatedAt,
      ...atlasSummary(research.config as unknown as AtlasConfig, verified.report, verified.trialCount),
      layerUrl: `/api/riemann/atlas/layers/${run.id}`,
    };
  }
  return null;
}

/**
 * The atlas's computed layer: the latest COMPLETED, VERIFIED run of each computation kind, or null each. Writes
 * nothing. `primeCounts` is kept (always null) for readers of the earlier shape; `primeCounting` supersedes it.
 * `keySpaceCertificate` and `keySpaceToy` (2026-12-03, additive) are the latest verified H-ZK-4 key-space runs.
 */
export async function computedAtlas(): Promise<{
  zeros: ComputedZeros | null; domain: ComputedAtlasLayer | null; hardyZ: ComputedAtlasLayer | null; primeCounting: ComputedAtlasLayer | null; primeCounts: null;
  keySpaceCertificate: ComputedAtlasLayer | null; keySpaceToy: ComputedAtlasLayer | null;
}> {
  const [zeros, domain, hardyZ, primeCounting, keySpaceCertificate, keySpaceToy] = await Promise.all([
    latestZeros(), latestAtlas("zeta-domain"), latestAtlas("hardy-z"), latestAtlas("prime-counting"), latestAtlas("key-space-certificate"), latestAtlas("key-space-toy"),
  ]);
  return { zeros, domain, hardyZ, primeCounting, primeCounts: null, keySpaceCertificate, keySpaceToy };
}

/**
 * One atlas computation's layer — or a zeta-zero computation's full zero list — built from its VERIFIED records
 * (re-verified on every read): 404 when the run is not an atlas or zero computation or ended without completing, 409 RUN_ACTIVE while it runs, 409 SOURCE_CHANGED when its stored
 * report or records fail verification. The run is immutable once completed, so the route may let the browser cache it.
 */
export async function atlasLayerFor(runId: string): Promise<{ lane: AtlasLane | "zeta-zeros"; layer: Record<string, unknown> }> {
  const research = getResearchRun(runId);
  if (!research || research.kind !== "computation" || (research.lane !== "zeta-zeros" && !isAtlasLane(research.lane))) refuse("NOT_FOUND", "No atlas computation run has that ID.", { reason: "not_atlas_computation" });
  const run = getRun(runId);
  if (!run || run.state !== "completed") {
    const active = run !== null && !["completed", "failed", "cancelled", "refused"].includes(run.state);
    refuse(active ? "RUN_ACTIVE" : "NOT_FOUND", active ? "This computation is still running; it has no layer yet." : "This computation did not complete; it has no layer.", { reason: "not_completed", state: run?.state ?? null });
  }
  const verified = await verifiedStoredResearch(runId);
  const records = verified.texts.map((t) => JSON.parse(t) as Json);
  if (research.lane === "zeta-zeros") return { lane: "zeta-zeros", layer: { runId, ...zeroListLayer(verified.report, records) } };
  const lane = research.lane as AtlasLane;
  return { lane, layer: { runId, ...atlasLayer(research.config as unknown as AtlasConfig, verified.report, records) } };
}
