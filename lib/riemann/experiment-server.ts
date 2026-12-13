import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";

import { createRiemannTaskJob } from "@/lib/projects/gpu-job-store";
import {
  RIEMANN_RUN_SPEC_SCHEMA,
  RiemannContractError,
  isCount,
  isSha256,
  isUuid,
  toCount,
  type ArtifactKind,
  type FrozenRunSpec,
  type ToolPin,
} from "./contracts";
import { KERNEL_ARM_BUILD_PATH, KERNEL_ARM_KERNEL_ID, parseArmId, parseKernelArmId } from "./benchmarks/arms";
import { FORMAT_CHUNK_TARGET_DEFAULT, GiB, MiB, budgetProfile, type RiemannBudgetProfile } from "./limits";
import { assertOnlyFields } from "./http-server";
import {
  activeRunForSpec,
  appendEvent,
  appendSplitAccessEvent,
  artifactRef,
  canonicalSha256,
  ensureSpec,
  findAdmission,
  findDatasetRevisionByManifest,
  findExperimentRevisionByConfig,
  findRequestKey,
  getArtifact,
  getArtifactProvenance,
  getBenchmarkReport,
  getDataset,
  getDatasetRevision,
  getExperimentRevision,
  getExperimentRun,
  getRun,
  insertAdmittedRun,
  insertArtifact,
  insertArtifactProvenance,
  insertDataset,
  insertDatasetRevision,
  insertExperimentRevision,
  insertExperimentRun,
  insertRequestKey,
  latestDatasetRevision,
  listDatasets,
  listAllExperimentRevisions,
  getProtocolExperiment,
  getResearchRun,
  listTrials,
  allTrials,
  countTrials,
  riemannWrite,
  runView,
  splitAccessEvents,
  type DatasetBinding,
  type DatasetRecord,
  type DatasetRevisionRecord,
  type ExperimentRevisionRecord,
  type ProtocolExperimentRecord,
  type RiemannRunView,
} from "./store-server";
import { hashVerifiedFile, initializeRiemannStorage, publishContentAddressed, resolveLocator, scratchAvailableBytes } from "./storage-server";
import { hostDeps, hostRefusal, implementationIdentity, riemannEnabled, type RiemannHostDependencies } from "./job-server";
import { CUSTOM_BENCH_HARNESS, fixtureMaxBytes, hypothesis, laneHarness, laneRefusal } from "./experiment-lanes";
import { CUSTOM_CONFIG_SCHEMA } from "./custom-research";
import { zstdAvailable } from "./container/index";
import { unsupportedFormat } from "./compat";
import {
  DATASET_MANIFEST_SCHEMA,
  SPLIT_RULE_SCHEMA,
  assignSplits,
  describeGenerator,
  generateFixture,
  isProjectRelativeId,
  manifestSha256,
  validateManifest,
  type AccessPurpose,
  type DatasetEntry,
  type DatasetManifest,
  type Split,
} from "./datasets/index";
import { parseTrialsNdjson, trialsNdjson, trialsSha256, verifyReport, type BenchReport, type TrialRecord } from "./benchmarks/index";
import {
  admitProtocolExperimentRun,
  createProtocolExperiment,
  protocolExperimentView,
  researchRecordsPage,
  verifiedResearchReport,
} from "./research-lanes-server";

/**
 * RIEMANN RESEARCH RECORDS AND BENCHMARK ADMISSION (P03 instrument wired to the P02 worker; the first P07 lane).
 *
 *  - FIXTURES: a registered generator (lib/riemann/datasets) is run HERE, deterministically, bounded per generator,
 *    written to a private staging file, published content-addressed and recorded as an immutable "opaque-source"
 *    artifact with its provenance {generatorId, version, seed, byteLength}. Same generator, version, seed and length
 *    give the same bytes, so the same SHA-256.
 *  - DATASETS: a label; REVISIONS are immutable manifests (lib/riemann/datasets/manifest) over registered artifacts,
 *    each entry drift-checked against its artifact's stored bytes, with splits assigned by the frozen split rule. Any
 *    change is a new revision whose expected parent must be the current head (one linear history, enforced by a
 *    unique index, not a precheck).
 *  - EXPERIMENTS: a frozen configuration for a hypothesis whose lane has a harness (experiment-lanes.ts), bound to one
 *    dataset revision; its SHA-256 is its identity. Purpose decides the evaluated splits: development evaluates
 *    train + development and can never see held_out; qualification evaluates held_out only, and every such access is
 *    an append-only ledger event.
 *  - EXPERIMENT RUNS: admitted like every Riemann run (one transaction with the shared-worker job, idempotent by key),
 *    executed by the same worker with scripts/riemann/providers/bench-provider.mjs as the owned child; its report is
 *    verified (verifyReport recompute against the manifest and the trial records) before it is published, and again
 *    before it is served.
 */

const LABEL_TEXT = /^[^\u0000-\u001f\u007f]{1,200}$/;
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SEED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

export const FIXTURES_SCOPE = "POST /api/riemann/fixtures";
export const DATASETS_SCOPE = "POST /api/riemann/datasets";
export const DATASET_REVISIONS_SCOPE = "POST /api/riemann/datasets/[id]/revisions";
export const EXPERIMENTS_SCOPE = "POST /api/riemann/experiments";
export const EXPERIMENT_RUNS_SCOPE = "POST /api/riemann/experiments/[id]/runs";

export const FIXTURE_FIELDS = ["generatorId", "seed", "byteLength"] as const;
export const DATASET_FIELDS = ["label", "purpose"] as const;
export const DATASET_REVISION_FIELDS = ["expectedParentRevisionId", "entries", "splitRule"] as const;
export const EXPERIMENT_FIELDS = ["hypothesisId", "datasetRevisionId", "arms", "repetitions", "seed", "purpose", "budget"] as const;

/**
 * In-scope bytes one benchmark may hold. The child keeps every in-scope file in memory and, per trial, a copy, the
 * artifact, its copy, the restoration and the independent re-verification: about 5x the largest file plus the total,
 * inside the 512 MiB RSS budget of baseline-cpu/v1 (whose V8 heap is capped at half of it).
 */
export const BENCH_SCOPE_MAX_BYTES = 64 * MiB;
const BENCH_MAX_OUTPUT_BYTES = "4294967296";
const BENCH_BOOTSTRAP_ITERATIONS = 2000;
/** Seconds the child stops short of its scope's RuntimeMaxSec, so a budget truncation still writes its report. */
const BENCH_WALL_MARGIN_SECONDS = 60;
const REPORT_FILE_MAX_BYTES = 256 * MiB;
const DATASET_ARTIFACT_KINDS: readonly ArtifactKind[] = ["opaque-source", "restored-file", "zre"];

function refuse(code: ConstructorParameters<typeof RiemannContractError>[0], message: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError(code, message, details);
}

/** Idempotency for a record-creating mutation: replay the subject, refuse a different request under the same key. */
function priorSubject(scope: string, key: string | null, requestSha256: string): string | null {
  if (!key) return null;
  const prior = findRequestKey(scope, key);
  if (!prior) return null;
  if (prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already created a different record.");
  return prior.subjectId;
}

function requireEnabled(): void {
  if (!riemannEnabled()) refuse("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
}

// ---------------------------------------------------------------------------------------------------------------
// Fixtures

export interface FixtureArtifactView {
  artifactId: string; sha256: string; byteLength: string; kind: ArtifactKind; owner: string;
  provenance: { generatorId: string; version: number; seed: string; byteLength: string };
}

function fixtureView(artifactId: string): FixtureArtifactView {
  const record = getArtifact(artifactId);
  const provenance = getArtifactProvenance(artifactId);
  if (!record || !provenance) refuse("NOT_FOUND", "The fixture artifact is not recorded.");
  return { ...artifactRef(record), provenance: provenance.provenance as FixtureArtifactView["provenance"] };
}

export async function createFixture(body: Record<string, unknown>, idempotencyKey: string): Promise<{ artifact: FixtureArtifactView; replayed: boolean }> {
  requireEnabled();
  const generator = typeof body.generatorId === "string" ? describeGenerator(body.generatorId) : null;
  if (!generator) refuse("SPEC_INVALID", "generatorId names no registered fixture generator.", { reason: "unknown_generator" });
  if (!isCount(body.seed) || body.seed.length > 200) refuse("SPEC_INVALID", "seed must be a canonical decimal string.", { reason: "seed" });
  if (!isCount(body.byteLength)) refuse("SPEC_INVALID", "byteLength must be a canonical decimal string.", { reason: "byte_length" });
  const max = fixtureMaxBytes(generator.generatorId);
  if (BigInt(body.byteLength) > BigInt(max)) refuse("PAYLOAD_LIMIT", `byteLength exceeds this generator's ${max}-byte fixture bound.`, { maxBytes: String(max) });
  const provenance = { generatorId: generator.generatorId, version: generator.version, seed: body.seed, byteLength: body.byteLength };
  const requestSha256 = canonicalSha256(provenance);
  const prior = priorSubject(FIXTURES_SCOPE, idempotencyKey, requestSha256);
  if (prior) return { artifact: fixtureView(prior), replayed: true };
  if (generator.dtype === "zstd-frame" && !zstdAvailable()) refuse("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support, which this generator needs.");
  const length = Number(body.byteLength);
  const roots = await initializeRiemannStorage();
  if (BigInt(await scratchAvailableBytes()) < BigInt(length) * BigInt(2) + BigInt(GiB)) {
    refuse("UPLOAD_CAPACITY", "Scratch space cannot hold this fixture and its published copy with the protected reserve.");
  }
  let bytes: Uint8Array;
  try {
    bytes = generateFixture(generator.generatorId, generator.version, provenance.seed, length).bytes;
  } catch (error) {
    if (error instanceof RiemannContractError) refuse(error.code === "PROVIDER_UNAVAILABLE" ? "PROVIDER_UNAVAILABLE" : "SPEC_INVALID", "The generator refused these parameters.", { reason: String(error.details.reason ?? "generator") });
    throw error;
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  // Stream the generated bytes into a private staging file (exclusive create), then the shared publication path.
  const staging = path.join(roots.inputs, `fixture-${randomUUID()}.part`);
  let locator: string;
  try {
    const handle = await fs.open(staging, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      for (let offset = 0; offset < bytes.length; offset += MiB) {
        const slice = bytes.subarray(offset, Math.min(bytes.length, offset + MiB));
        let written = 0;
        while (written < slice.length) written += (await handle.write(slice, written, slice.length - written)).bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    locator = await publishContentAddressed(staging, { sha256, byteLength: BigInt(bytes.length) });
  } catch (error) {
    await fs.unlink(staging).catch(() => undefined);
    throw error;
  }
  const label = `${generator.generatorId} v${generator.version} · seed ${provenance.seed} · ${provenance.byteLength} B`;
  const artifactId = riemannWrite(() => {
    const raced = priorSubject(FIXTURES_SCOPE, idempotencyKey, requestSha256);
    if (raced) return raced;
    const record = insertArtifact({ sha256, byteLength: BigInt(bytes.length), kind: "opaque-source", locator });
    insertArtifactProvenance(record.artifactId, label, provenance);
    insertRequestKey(FIXTURES_SCOPE, idempotencyKey, requestSha256, record.artifactId);
    return record.artifactId;
  });
  return { artifact: fixtureView(artifactId), replayed: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Datasets

export function datasetView(record: DatasetRecord): { datasetId: string; label: string; purpose: "benchmark"; createdAt: string } {
  return { datasetId: record.datasetId, label: record.label, purpose: record.purpose, createdAt: record.createdAt };
}

export function createDataset(body: Record<string, unknown>, idempotencyKey: string | null): { dataset: ReturnType<typeof datasetView>; replayed: boolean } {
  requireEnabled();
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (!LABEL_TEXT.test(label)) refuse("SPEC_INVALID", "label must be 1 to 200 characters of text.", { reason: "label" });
  if (body.purpose !== "benchmark") refuse("SPEC_INVALID", 'purpose must be "benchmark".', { reason: "purpose" });
  const requestSha256 = canonicalSha256({ label, purpose: "benchmark" });
  return riemannWrite(() => {
    const prior = priorSubject(DATASETS_SCOPE, idempotencyKey, requestSha256);
    if (prior) return { dataset: datasetView(getDataset(prior)!), replayed: true };
    const record = insertDataset(label, "benchmark");
    if (idempotencyKey) insertRequestKey(DATASETS_SCOPE, idempotencyKey, requestSha256, record.datasetId);
    return { dataset: datasetView(record), replayed: false };
  });
}

export interface RevisionEntryView {
  artifactId: string; expectedSha256: string; family: string; sourceGroup: string; split: Split; fileId: string; byteLength: string;
}

export function revisionView(revision: DatasetRevisionRecord): {
  revisionId: string; datasetId: string; parentRevisionId: string | null; manifestSha256: string;
  splitRule: { seed: string; heldOutFraction: number; developmentFraction: number };
  entries: RevisionEntryView[]; createdAt: string;
} {
  const byFile = new Map(revision.bindings.map((b) => [b.fileId, b.artifactId]));
  const rule = revision.manifest.splitRule;
  return {
    revisionId: revision.revisionId, datasetId: revision.datasetId, parentRevisionId: revision.parentRevisionId, manifestSha256: revision.manifestSha256,
    splitRule: { seed: rule.seed, heldOutFraction: rule.permille.held_out / 1000, developmentFraction: rule.permille.development / 1000 },
    entries: revision.manifest.entries.map((e) => ({
      artifactId: byFile.get(e.fileId) ?? "", expectedSha256: e.sha256, family: e.family, sourceGroup: e.sourceGroup, split: e.split, fileId: e.fileId, byteLength: e.byteLength,
    })),
    createdAt: revision.createdAt,
  };
}

function fractionPermille(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value >= 1) refuse("SPEC_INVALID", `splitRule.${field} must be a number from 0 to below 1.`, { reason: "split_rule" });
  const permille = Math.round(value * 1000);
  if (Math.abs(value * 1000 - permille) > 1e-6) refuse("SPEC_INVALID", `splitRule.${field} must be a multiple of 0.001.`, { reason: "split_rule" });
  return permille;
}

/** The named drift refusal for one manifest entry whose artifact is missing, changed or unreadable. */
function driftRefusal(fileId: string, artifactId: string, kind: "missing" | "sha256" | "byte_length", status: "SOURCE_CHANGED" = "SOURCE_CHANGED"): never {
  refuse(status, `Manifest drift: ${fileId} (${kind}); artifact ${artifactId} no longer holds the bytes this revision names.`, {
    reason: "manifest_drift", fileId, artifactId, kind,
  });
}

/** Re-hash the stored bytes of one bound artifact against the manifest entry. */
async function assertEntryBytes(entry: Pick<DatasetEntry, "fileId" | "sha256" | "byteLength">, artifactId: string): Promise<string> {
  const artifact = getArtifact(artifactId);
  if (!artifact) driftRefusal(entry.fileId, artifactId, "missing");
  if (artifact.sha256 !== entry.sha256) driftRefusal(entry.fileId, artifactId, "sha256");
  if (artifact.byteLength !== entry.byteLength) driftRefusal(entry.fileId, artifactId, "byte_length");
  let file: string;
  try { file = resolveLocator(artifact.locator); } catch { driftRefusal(entry.fileId, artifactId, "missing"); }
  try {
    await hashVerifiedFile(file, { byteLength: BigInt(entry.byteLength), sha256: entry.sha256 });
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException)?.code === "ENOENT";
    const sized = error instanceof RiemannContractError && /size/.test(error.message);
    driftRefusal(entry.fileId, artifactId, missing ? "missing" : sized ? "byte_length" : "sha256");
  }
  return file;
}

export async function createDatasetRevision(datasetId: string, body: Record<string, unknown>, idempotencyKey: string | null): Promise<{ revision: ReturnType<typeof revisionView>; replayed: boolean }> {
  requireEnabled();
  if (!isUuid(datasetId)) refuse("INVALID_ID", "Dataset ID must be a canonical UUID v4.");
  const dataset = getDataset(datasetId);
  if (!dataset) refuse("NOT_FOUND", "No Riemann dataset has that ID.");
  if (!("expectedParentRevisionId" in body)) refuse("SPEC_INVALID", "expectedParentRevisionId is required (null for the first revision).", { reason: "expected_parent" });
  const expectedParent = body.expectedParentRevisionId;
  if (expectedParent !== null && !isUuid(expectedParent)) refuse("INVALID_ID", "expectedParentRevisionId must be null or a canonical UUID v4.");
  if (!Array.isArray(body.entries) || body.entries.length < 1 || body.entries.length > 1024) refuse("SPEC_INVALID", "entries must hold 1 to 1024 entries.", { reason: "entries" });
  const rule = assertOnlyFields(body.splitRule, ["seed", "heldOutFraction", "developmentFraction"], "splitRule");
  if (typeof rule.seed !== "string" || !SEED.test(rule.seed)) refuse("SPEC_INVALID", "splitRule.seed must be 1 to 200 characters of [A-Za-z0-9._:/-].", { reason: "split_rule" });
  const heldOut = fractionPermille(rule.heldOutFraction, "heldOutFraction");
  const development = fractionPermille(rule.developmentFraction, "developmentFraction");
  if (heldOut + development >= 1000) refuse("SPEC_INVALID", "splitRule fractions must leave a nonempty train share.", { reason: "split_rule" });
  const splitRule = { schema: SPLIT_RULE_SCHEMA, seed: rule.seed, permille: { train: 1000 - heldOut - development, development, held_out: heldOut } };

  const seen = new Set<string>();
  const drafts: { entry: Omit<DatasetEntry, "split">; artifactId: string }[] = [];
  for (const raw of body.entries as unknown[]) {
    const e = assertOnlyFields(raw, ["artifactId", "expectedSha256", "family", "sourceGroup"], "entries[]");
    if (!isUuid(e.artifactId)) refuse("INVALID_ID", "entries[].artifactId must be a canonical UUID v4.");
    if (!isSha256(e.expectedSha256)) refuse("SPEC_INVALID", "entries[].expectedSha256 must be lowercase SHA-256 hex.", { artifactId: e.artifactId });
    if (typeof e.family !== "string" || !FAMILY.test(e.family)) refuse("SPEC_INVALID", "entries[].family must be a short label of [A-Za-z0-9._-].", { artifactId: e.artifactId });
    if (!isProjectRelativeId(e.sourceGroup)) refuse("SPEC_INVALID", "entries[].sourceGroup must be a project-relative identifier.", { artifactId: e.artifactId });
    if (seen.has(e.artifactId)) refuse("SPEC_INVALID", "An artifact may appear once per revision.", { artifactId: e.artifactId });
    seen.add(e.artifactId);
    const artifact = getArtifact(e.artifactId);
    if (!artifact) refuse("NOT_FOUND", `No published Riemann artifact has ID ${e.artifactId}.`, { reason: "artifact_missing", artifactId: e.artifactId });
    if (artifact.sha256 !== e.expectedSha256) refuse("SOURCE_CHANGED", `Artifact ${e.artifactId} does not have the expected SHA-256.`, { reason: "expected_sha256", artifactId: e.artifactId });
    if (!DATASET_ARTIFACT_KINDS.includes(artifact.kind)) refuse("SPEC_INVALID", `Artifact ${e.artifactId} is a ${artifact.kind}, not dataset bytes.`, { artifactId: e.artifactId });
    const fileId = `${e.family}/${e.artifactId}`;
    await assertEntryBytes({ fileId, sha256: artifact.sha256, byteLength: artifact.byteLength }, e.artifactId);
    const fixture = getArtifactProvenance(e.artifactId)?.provenance as { generatorId?: unknown; version?: unknown; seed?: unknown; byteLength?: unknown } | undefined;
    const generator = fixture && typeof fixture.generatorId === "string" ? describeGenerator(fixture.generatorId) : null;
    const synthetic = generator && fixture?.version === generator.version && typeof fixture.seed === "string" && isCount(fixture.byteLength);
    drafts.push({
      artifactId: e.artifactId,
      entry: {
        fileId, family: e.family, sourceGroup: e.sourceGroup, sha256: artifact.sha256, byteLength: artifact.byteLength,
        layout: generator ? { dtype: generator.dtype, byteOrder: /le$/.test(generator.dtype) ? "little" : "none" } : { dtype: "opaque", byteOrder: "none" },
        provenance: synthetic
          ? { kind: "synthetic", generatorId: generator.generatorId, generatorVersion: generator.version, seed: fixture!.seed as string, length: Number(fixture!.byteLength) }
          : { kind: "registered", owner: artifact.owner, license: "operator-supplied", acquisition: `artifact:${artifact.kind}` },
        reconstructionBoundary: "whole_file",
      },
    });
  }
  const splits = assignSplits(splitRule, drafts.map((d) => d.entry));
  const entries: DatasetEntry[] = drafts
    .map((d) => ({ ...d.entry, split: splits.get(`${d.entry.family}\u0000${d.entry.sourceGroup}`) as Split }))
    .sort((a, b) => (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0));
  const manifest: DatasetManifest = { schema: DATASET_MANIFEST_SCHEMA, datasetId, splitRule, entries };
  validateManifest(manifest);
  const sha = manifestSha256(manifest);
  const bindings: DatasetBinding[] = drafts.map((d) => ({ fileId: d.entry.fileId, artifactId: d.artifactId })).sort((a, b) => (a.fileId < b.fileId ? -1 : 1));
  const requestSha256 = canonicalSha256({ datasetId, expectedParentRevisionId: expectedParent, manifestSha256: sha });
  try {
    return riemannWrite(() => {
      const prior = priorSubject(DATASET_REVISIONS_SCOPE, idempotencyKey, requestSha256);
      if (prior) return { revision: revisionView(getDatasetRevision(prior)!), replayed: true };
      // Identical content is the same immutable revision: replay it rather than mint a duplicate.
      const same = findDatasetRevisionByManifest(datasetId, sha);
      if (same) return { revision: revisionView(same), replayed: true };
      const head = latestDatasetRevision(datasetId);
      if ((head?.revisionId ?? null) !== expectedParent) {
        refuse("STALE_REVISION", "expectedParentRevisionId is not this dataset's current revision; read the dataset and extend its latest revision.", { latestRevisionId: head?.revisionId ?? null });
      }
      const revision = insertDatasetRevision({ datasetId, parentRevisionId: expectedParent as string | null, manifest, manifestSha256: sha, bindings });
      if (idempotencyKey) insertRequestKey(DATASET_REVISIONS_SCOPE, idempotencyKey, requestSha256, revision.revisionId);
      return { revision: revisionView(revision), replayed: false };
    });
  } catch (error) {
    if (!(error instanceof RiemannContractError) && /UNIQUE constraint failed/.test(String((error as Error)?.message))) {
      refuse("STALE_REVISION", "Another revision extended this dataset first; read it and extend the latest revision.");
    }
    throw error;
  }
}

export function datasetsPage(input: { cursor?: string | null; limit?: number }) {
  const page = listDatasets(input);
  return {
    items: page.items.map((d) => {
      const latest = latestDatasetRevision(d.datasetId);
      return { dataset: datasetView(d), latestRevision: latest ? revisionView(latest) : null };
    }),
    nextCursor: page.nextCursor,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Experiments

export interface ExperimentConfig {
  schema: "riemann-experiment-config/v1";
  hypothesisId: string;
  hypothesisVersion: number;
  harness: string;
  datasetRevisionId: string;
  manifestSha256: string;
  purpose: "development" | "qualification";
  /** What the run evaluates: development -> train + development; qualification -> held_out only. */
  splits: Split[];
  ledgerPurpose: AccessPurpose;
  arms: string[];
  baselineArmId: string;
  repetitions: number;
  warmup: number;
  seed: string;
  chunkRawBytes: number;
  contention: "idle" | "contended";
  bootstrapIterations: number;
  budget: { profileId: string };
}

const BASELINE_PREFERENCE = ["zstd/v1@3", "zstd/v1@1", "zstd/v1@9", "raw/v1"];

export function splitsForPurpose(purpose: "development" | "qualification"): Split[] {
  return purpose === "qualification" ? ["held_out"] : ["development", "train"];
}

export function experimentView(record: ExperimentRevisionRecord) {
  const c = record.config as unknown as ExperimentConfig;
  return {
    experimentRevisionId: record.experimentRevisionId, experimentId: record.experimentId, hypothesisId: record.hypothesisId,
    hypothesisVersion: c.hypothesisVersion, kind: "dataset-arms" as const, harness: c.harness, datasetRevisionId: record.datasetRevisionId, manifestSha256: c.manifestSha256,
    configSha256: record.configSha256, purpose: record.purpose, splits: c.splits, arms: c.arms, baselineArmId: c.baselineArmId,
    repetitions: c.repetitions, warmup: c.warmup, seed: c.seed, budget: c.budget, chunkRawBytes: toCount(c.chunkRawBytes),
    contention: c.contention, createdAt: record.createdAt,
  };
}

function inScope(revision: DatasetRevisionRecord, splits: readonly string[]): DatasetEntry[] {
  return revision.manifest.entries.filter((e) => splits.includes(e.split));
}

function scopeBytes(entries: readonly DatasetEntry[]): bigint {
  return entries.reduce((sum, e) => sum + BigInt(e.byteLength), BigInt(0));
}

export function createExperiment(body: Record<string, unknown>, idempotencyKey: string | null): {
  experimentRevision: ReturnType<typeof experimentView> | ReturnType<typeof protocolExperimentView>; replayed: boolean;
} {
  requireEnabled();
  if (typeof body.hypothesisId !== "string" || !hypothesis(body.hypothesisId)) refuse("SPEC_INVALID", "hypothesisId names no frozen hypothesis.", { reason: "unknown_hypothesis" });
  const h = hypothesis(body.hypothesisId)!;
  const harness = laneHarness(h.hypothesisId);
  if (!harness) refuse("PROVIDER_UNAVAILABLE", laneRefusal(h.hypothesisId)!, { reason: "harness_not_built", hypothesisId: h.hypothesisId });
  // A frozen-protocol lane takes exactly {hypothesisId, purpose, seed, budget}: no dataset revision, arms or repetitions.
  if (harness.kind === "frozen-protocol") return createProtocolExperiment(body, idempotencyKey);
  if (!isUuid(body.datasetRevisionId)) refuse("INVALID_ID", "datasetRevisionId must be a canonical UUID v4.");
  const revision = getDatasetRevision(body.datasetRevisionId);
  if (!revision) refuse("NOT_FOUND", "No Riemann dataset revision has that ID.");
  if (!Array.isArray(body.arms) || body.arms.length < 1 || body.arms.length > 32 || !body.arms.every((a) => typeof a === "string")) {
    refuse("SPEC_INVALID", "arms must list 1 to 32 arm ids.", { reason: "arms" });
  }
  const arms = [...new Set(body.arms as string[])].sort();
  if (arms.length !== (body.arms as string[]).length) refuse("SPEC_INVALID", "Arm ids must be unique.", { reason: "arms" });
  for (const armId of arms) if (!harness.allowsArm(armId)) refuse("CODEC_UNSUPPORTED", `Arm ${armId.slice(0, 80)} is not part of the ${h.hypothesisId} harness.`, { reason: "arm_id", armId: armId.slice(0, 80) });
  if (!Number.isInteger(body.repetitions) || (body.repetitions as number) < 1 || (body.repetitions as number) > 20) refuse("SPEC_INVALID", "repetitions must be an integer from 1 to 20.", { reason: "repetitions" });
  if (typeof body.seed !== "string" || !SEED.test(body.seed)) refuse("SPEC_INVALID", "seed must be 1 to 200 characters of [A-Za-z0-9._:/-] (a decimal Count is fine).", { reason: "seed" });
  if (body.purpose !== "development" && body.purpose !== "qualification") refuse("SPEC_INVALID", 'purpose must be "development" or "qualification".', { reason: "purpose" });
  const budget = assertOnlyFields(body.budget, ["profileId"], "budget");
  if (typeof budget.profileId !== "string" || !budgetProfile(budget.profileId, "experiment")) refuse("SPEC_INVALID", "budget.profileId names no admitted profile.", { reason: "budget" });
  const purpose = body.purpose;
  const splits = splitsForPurpose(purpose);
  const scope = inScope(revision, splits);
  if (scope.length === 0) {
    refuse("SPEC_INVALID", purpose === "qualification"
      ? "This dataset revision has no held_out entries, so there is nothing to qualify on."
      : "This dataset revision has no train or development entries to evaluate.", { reason: "empty_scope" });
  }
  if (scopeBytes(scope) > BigInt(BENCH_SCOPE_MAX_BYTES)) refuse("PAYLOAD_LIMIT", `The evaluated entries exceed ${BENCH_SCOPE_MAX_BYTES} bytes, the in-memory bound of one benchmark run.`, { reason: "bench_scope" });
  const config: ExperimentConfig = {
    schema: "riemann-experiment-config/v1",
    hypothesisId: h.hypothesisId, hypothesisVersion: h.version, harness: harness.harness,
    datasetRevisionId: revision.revisionId, manifestSha256: revision.manifestSha256,
    purpose, splits: [...splits].sort(), ledgerPurpose: purpose === "qualification" ? "qualification" : "development_evaluation",
    arms, baselineArmId: BASELINE_PREFERENCE.find((a) => arms.includes(a)) ?? arms[0],
    repetitions: body.repetitions as number, warmup: 0, seed: body.seed,
    chunkRawBytes: FORMAT_CHUNK_TARGET_DEFAULT,
    // The shared lane serializes Riemann work, but the host is not reserved for it: never declared idle.
    contention: "contended",
    bootstrapIterations: BENCH_BOOTSTRAP_ITERATIONS,
    budget: { profileId: budget.profileId },
  };
  const configSha256 = canonicalSha256(config);
  return riemannWrite(() => {
    const prior = priorSubject(EXPERIMENTS_SCOPE, idempotencyKey, configSha256);
    if (prior) return { experimentRevision: experimentView(getExperimentRevision(prior)!), replayed: true };
    // A frozen configuration IS the experiment revision: the same configuration is never minted twice.
    const same = findExperimentRevisionByConfig(configSha256);
    const record = same ?? insertExperimentRevision({ hypothesisId: h.hypothesisId, datasetRevisionId: revision.revisionId, purpose, config: config as unknown as Record<string, unknown> });
    if (idempotencyKey) insertRequestKey(EXPERIMENTS_SCOPE, idempotencyKey, configSha256, record.experimentRevisionId);
    return { experimentRevision: experimentView(record), replayed: Boolean(same) };
  });
}

/** Whether a stored configuration is a custom research revision's (custom-research-server.ts). */
export function isCustomExperimentConfig(config: unknown): boolean {
  return Boolean(config) && typeof config === "object" && (config as { schema?: unknown }).schema === CUSTOM_CONFIG_SCHEMA;
}

/**
 * Experiment revisions of every kind, newest first; each carries its `kind` ("dataset-arms", "frozen-protocol", or
 * "custom" for an operator's own hypothesis, rendered by `customView` from custom-research-server.ts).
 */
export function experimentsPage(input: { cursor?: string | null; limit?: number }, customView: (record: ExperimentRevisionRecord | ProtocolExperimentRecord) => object) {
  const page = listAllExperimentRevisions(input);
  return {
    items: page.items.map((item) => isCustomExperimentConfig(item.record.config) ? customView(item.record)
      : item.kind === "frozen-protocol" ? protocolExperimentView(item.record) : experimentView(item.record)),
    nextCursor: page.nextCursor,
  };
}

/**
 * THE HELD-OUT GUARD. A frozen configuration may name held_out only for qualification. A refusal is itself recorded on
 * the manifest's access ledger (03 §6.1: a refused request is an event too), then thrown.
 */
export function assertHeldOutPolicy(experiment: ExperimentRevisionRecord, runId: string | null): void {
  const c = experiment.config as unknown as ExperimentConfig;
  const namesHeldOut = Array.isArray(c.splits) && c.splits.includes("held_out");
  const qualification = experiment.purpose === "qualification" && c.purpose === "qualification" && c.ledgerPurpose === "qualification";
  if (namesHeldOut && !qualification) {
    riemannWrite(() => appendSplitAccessEvent({
      manifestSha256: c.manifestSha256, runId, experimentRevisionId: experiment.experimentRevisionId,
      purpose: c.ledgerPurpose === "qualification" ? "development_evaluation" : c.ledgerPurpose, splits: c.splits, heldOut: true, outcome: "refused",
      label: `experiment ${experiment.experimentRevisionId}`,
    }));
    refuse("SPEC_INVALID", "Held-out data is evaluated only by a qualification experiment; this development configuration names held_out and is refused.", { reason: "held_out_refused" });
  }
}

/** Load the experiment, its revision and in-scope entries, checking every stored identity. */
export function benchmarkContext(experimentRevisionId: string) {
  const experiment = getExperimentRevision(experimentRevisionId);
  if (!experiment) refuse("NOT_FOUND", "No Riemann experiment revision has that ID.");
  const config = experiment.config as unknown as ExperimentConfig;
  const revision = getDatasetRevision(experiment.datasetRevisionId);
  if (!revision) refuse("NOT_FOUND", "The experiment's dataset revision is not recorded.");
  if (revision.manifestSha256 !== config.manifestSha256 || config.datasetRevisionId !== revision.revisionId) {
    refuse("SOURCE_CHANGED", "The experiment's frozen manifest identity differs from its dataset revision.", { reason: "manifest_identity" });
  }
  const scope = inScope(revision, config.splits);
  const bindings = new Map(revision.bindings.map((b) => [b.fileId, b.artifactId]));
  return { experiment, config, revision, scope, bindings };
}

/** Every in-scope entry's artifact must still hold exactly its manifest bytes; the refusal names the entry. */
export async function assertNoBindingDrift(context: ReturnType<typeof benchmarkContext>): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of context.scope) {
    const artifactId = context.bindings.get(entry.fileId);
    if (!artifactId) driftRefusal(entry.fileId, "unbound", "missing");
    files.set(entry.fileId, await assertEntryBytes(entry, artifactId));
  }
  return files;
}

// ---------------------------------------------------------------------------------------------------------------
// Experiment-run admission

/**
 * P16-T05: an experiment that names a kernel arm runs the native sample kernel built at the application's fixed path.
 * Admission pins that exact file (its SHA-256) into the frozen run spec, and refuses when it is not built: the
 * provider never times the TypeScript reference under the kernel arm's name.
 */
async function nativeKernelPin(identity: Awaited<ReturnType<typeof implementationIdentity>>): Promise<ToolPin> {
  let sha256: string;
  try {
    const file = path.join(process.cwd(), KERNEL_ARM_BUILD_PATH);
    const stat = await fs.lstat(file);
    if (!stat.isFile()) throw new Error("not a regular file");
    sha256 = createHash("sha256").update(await fs.readFile(file)).digest("hex");
  } catch {
    refuse("PROVIDER_UNAVAILABLE", `This experiment names the ${KERNEL_ARM_KERNEL_ID} kernel, which is not built on this host.`, { reason: "native_kernel_not_built" });
  }
  const bench = identity.providers.find((p) => p.providerId === "bench-provider/v1");
  return {
    providerId: KERNEL_ARM_KERNEL_ID, version: "abi1", sourceRevision: identity.commit, executableSha256: sha256,
    environmentSha256: bench?.environmentSha256 ?? "0".repeat(64),
  };
}

export async function admitExperimentRun(
  experimentRevisionId: string,
  idempotencyKey: string,
  overrides: Partial<RiemannHostDependencies> = {},
): Promise<{ run: RiemannRunView; replayed: boolean }> {
  const deps = hostDeps(overrides);
  if (!isUuid(experimentRevisionId)) refuse("INVALID_ID", "Experiment revision ID must be a canonical UUID v4.");
  const requestSha256 = canonicalSha256({ operation: "benchmark", experimentRevisionId });
  // A lost response is recovered by replay before any host or input check, so it never re-decides.
  const prior = findAdmission(EXPERIMENT_RUNS_SCOPE, idempotencyKey);
  if (prior) {
    if (prior.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
    return { run: runView(getRun(prior.runId)!), replayed: true };
  }
  requireEnabled();
  const hostReason = hostRefusal(deps.hostProfileId());
  if (hostReason) refuse("HOST_UNQUALIFIED", hostReason, { reason: "host_profile" });
  // A frozen-protocol experiment revision: the research lanes admit it (same scope, key and request digest).
  const protocolExperiment = getProtocolExperiment(experimentRevisionId);
  if (protocolExperiment) return admitProtocolExperimentRun(protocolExperiment, idempotencyKey, requestSha256, deps);
  if (!zstdAvailable()) refuse("PROVIDER_UNAVAILABLE", "This Node runtime has no zlib Zstd support.", { reason: "zstd_unavailable" });
  const context = benchmarkContext(experimentRevisionId);
  // A custom research revision runs the same harness under its own identity, over operator-chosen registered arms.
  const custom = isCustomExperimentConfig(context.config);
  const harnessId = custom ? CUSTOM_BENCH_HARNESS : laneHarness(context.experiment.hypothesisId)?.harness ?? null;
  if (harnessId === null || harnessId !== context.config.harness) refuse("PROVIDER_UNAVAILABLE", laneRefusal(context.experiment.hypothesisId) ?? "This experiment's harness version is not installed.", { reason: "harness_not_built" });
  if (custom && !context.config.arms.every((a) => parseArmId(a) !== null && parseKernelArmId(a) === null)) {
    refuse("CODEC_UNSUPPORTED", "An arm this custom revision froze is no longer registered.", { reason: "arm_id" });
  }
  assertHeldOutPolicy(context.experiment, null);
  if (context.scope.length === 0) refuse("SPEC_INVALID", "The experiment evaluates no entries.", { reason: "empty_scope" });
  await assertNoBindingDrift(context);
  const profile = budgetProfile(context.config.budget.profileId, "experiment") as RiemannBudgetProfile;
  if (!profile) refuse("SPEC_INVALID", "The experiment's budget profile is no longer admitted.");
  const bytes = scopeBytes(context.scope);
  if (bytes > BigInt(BENCH_SCOPE_MAX_BYTES)) refuse("PAYLOAD_LIMIT", "The evaluated entries exceed the in-memory bound of one benchmark run.", { reason: "bench_scope" });
  const registered = scopeBytes(context.scope.filter((e) => e.provenance.kind === "registered"));
  const identity = await implementationIdentity();
  const kernelPin = context.config.arms.some((a) => parseKernelArmId(a) !== null) ? await nativeKernelPin(identity) : null;
  const spec: FrozenRunSpec = {
    schema: RIEMANN_RUN_SPEC_SCHEMA,
    operation: "benchmark",
    input: null,
    datasetRevisionId: context.revision.revisionId,
    experimentRevisionId: context.experiment.experimentRevisionId,
    codec: null,
    envelope: null,
    decryptionIdentityId: null,
    budget: {
      profileId: profile.profileId,
      maxExpandedBytes: toCount(profile.maxExpandedBytes),
      maxRssBytes: toCount(profile.maxRssBytes),
      // The copied registered inputs, plus the trial records and the report.
      maxScratchBytes: toCount(registered + BigInt(GiB)),
      maxElapsedSeconds: profile.maxElapsedSeconds,
      threads: profile.threads,
    },
    providers: [
      ...identity.providers.filter((p) => p.providerId === "bench-provider/v1" || p.providerId === "node-zlib-zstd"),
      ...(kernelPin ? [kernelPin] : []),
    ],
    executionClass: "cpu",
    implementationCommit: identity.commit,
    implementationTreeSha: identity.treeSha,
    sourceManifestSha256: identity.sourceManifestSha256,
  };
  // Bytes every timed cell encodes (warmup is 0 in v1 configurations).
  const totalBytes = Number(bytes * BigInt(context.config.arms.length) * BigInt(context.config.repetitions + context.config.warmup));
  const result = riemannWrite(() => {
    const raced = findAdmission(EXPERIMENT_RUNS_SCOPE, idempotencyKey);
    if (raced) {
      if (raced.requestSha256 !== requestSha256) refuse("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already admitted a different request.");
      return { runId: raced.runId, replayed: true };
    }
    const specRecord = ensureSpec(spec);
    const active = activeRunForSpec(specRecord.id);
    if (active) refuse("RUN_ACTIVE", "A run of this experiment revision is already active.", { runId: active.id });
    const runId = randomUUID();
    const attemptId = randomUUID();
    const jobId = randomUUID();
    createRiemannTaskJob({
      id: jobId, runId, attemptId, specSha256: specRecord.sha256,
      initialize: () => {
        insertAdmittedRun({
          runId, jobId, attemptId, specId: specRecord.id, operation: "benchmark", totalBytes,
          scope: EXPERIMENT_RUNS_SCOPE, idempotencyKey, requestSha256,
        });
        insertExperimentRun({ runId, experimentRevisionId: context.experiment.experimentRevisionId, purpose: context.experiment.purpose, splits: context.config.splits });
      },
    });
    return { runId, replayed: false };
  });
  if (!result.replayed) await Promise.resolve(deps.wakeWorker()).catch(() => undefined);
  return { run: runView(getRun(result.runId)!), replayed: result.replayed };
}

// ---------------------------------------------------------------------------------------------------------------
// The worker side: the attempt's inputs and descriptor, and verification of what the child wrote

export interface BenchmarkAttemptPlan {
  readonly context: ReturnType<typeof benchmarkContext>;
  readonly files: Map<string, string>;
  readonly heldOut: boolean;
}

/** Preflight for the executor: the held-out guard again, then the drift check of every in-scope artifact. */
export async function planBenchmarkAttempt(runId: string, experimentRevisionId: string): Promise<BenchmarkAttemptPlan> {
  const context = benchmarkContext(experimentRevisionId);
  const experimentRun = getExperimentRun(runId);
  if (!experimentRun || experimentRun.experimentRevisionId !== experimentRevisionId) refuse("SOURCE_CHANGED", "The run is not bound to this experiment revision.", { reason: "experiment_run" });
  assertHeldOutPolicy(context.experiment, runId);
  const files = await assertNoBindingDrift(context);
  return { context, files, heldOut: context.config.splits.includes("held_out") };
}

/**
 * Write the attempt: `inputs/<sha256>` copies of the registered in-scope entries (synthetic ones are regenerated by the
 * child from their recorded provenance), `bench.json` (exact riemann-bench-job/v1 keys) and `launch.json`.
 */
export async function writeBenchmarkAttempt(dir: string, plan: BenchmarkAttemptPlan, launch: {
  attemptId: string; launchToken: string; runId: string; implementationCommit: string; maxElapsedSeconds: number;
}): Promise<void> {
  const { config, revision, scope } = plan.context;
  const registered = scope.filter((e) => e.provenance.kind === "registered");
  if (registered.length > 0) {
    const inputs = path.join(dir, "inputs");
    await fs.mkdir(inputs, { mode: 0o700 });
    const copied = new Set<string>();
    for (const entry of registered) {
      if (copied.has(entry.sha256)) continue;
      const target = path.join(inputs, entry.sha256);
      await fs.copyFile(plan.files.get(entry.fileId)!, target, constants.COPYFILE_EXCL);
      await fs.chmod(target, 0o400);
      await hashVerifiedFile(target, { byteLength: BigInt(entry.byteLength), sha256: entry.sha256 });
      copied.add(entry.sha256);
    }
  }
  const descriptor = {
    schema: "riemann-bench-job/v1",
    runLabel: `run-${launch.runId}`,
    datasetManifest: revision.manifest,
    splits: config.splits,
    purpose: config.ledgerPurpose,
    priorAccessEvents: splitAccessEvents(revision.manifestSha256),
    arms: config.arms,
    baselineArmId: config.baselineArmId,
    repetitions: config.repetitions,
    warmup: config.warmup,
    seed: config.seed,
    chunkRawBytes: config.chunkRawBytes,
    contention: config.contention,
    implementationCommit: /^[0-9a-f]{7,64}$/.test(launch.implementationCommit) ? launch.implementationCommit : null,
    budget: { maxWallSeconds: Math.max(1, launch.maxElapsedSeconds - BENCH_WALL_MARGIN_SECONDS), maxOutputBytes: BENCH_MAX_OUTPUT_BYTES, trialTimeoutSeconds: null },
    bootstrapIterations: config.bootstrapIterations,
  };
  await fs.writeFile(path.join(dir, "bench.json"), `${JSON.stringify(descriptor)}\n`, { flag: "wx", mode: 0o600 });
  await fs.writeFile(path.join(dir, "launch.json"), `${JSON.stringify({ schema: "riemann-provider-launch/v1", attemptId: launch.attemptId, launchToken: launch.launchToken })}\n`, { flag: "wx", mode: 0o600 });
}

/** Record a granted held-out access durably (called inside the executor's fenced launch-intent transaction). */
export function recordHeldOutAccess(plan: BenchmarkAttemptPlan, runId: string): void {
  if (!plan.heldOut) return;
  const c = plan.context.config;
  const event = appendSplitAccessEvent({
    manifestSha256: c.manifestSha256, runId, experimentRevisionId: plan.context.experiment.experimentRevisionId,
    purpose: c.ledgerPurpose, splits: c.splits, heldOut: true, outcome: "granted", label: `run-${runId}`,
  });
  appendEvent(runId, "dataset.held_out_access", { stage: "preflight", message: `Held-out entries of manifest ${c.manifestSha256.slice(0, 12)} opened for qualification (ledger event ${event.sequence}).` });
}

export interface VerifiedBenchmarkOutput {
  readonly report: BenchReport;
  readonly reportPath: string;
  readonly reportSha256: string;
  readonly reportBytes: bigint;
  readonly trials: TrialRecord[];
  readonly trialsSha256: string;
}

async function readBounded(file: string): Promise<Buffer | null> {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size > REPORT_FILE_MAX_BYTES) return null;
  return fs.readFile(file);
}

/**
 * Verify what the child wrote, trusting nothing it says: report.json must hash to the result's reportSha256, verify
 * (verifyReport: plan coverage, byte/timing ledgers, restoration, a recompute of every derived metric) against the
 * frozen manifest and trials.ndjson, and match the frozen experiment plan exactly. Null when absent or unverifiable.
 */
export async function verifyBenchmarkOutput(dir: string, experimentRevisionId: string, expectedReportSha256: unknown, runId: string): Promise<VerifiedBenchmarkOutput | null> {
  if (!isSha256(expectedReportSha256)) return null;
  const { config, revision, scope } = benchmarkContext(experimentRevisionId);
  const reportPath = path.join(dir, "report.json");
  const reportBuffer = await readBounded(reportPath);
  const ndjson = await readBounded(path.join(dir, "trials.ndjson"));
  if (!reportBuffer || !ndjson) return null;
  if (createHash("sha256").update(reportBuffer).digest("hex") !== expectedReportSha256) return null;
  let report: BenchReport;
  let trials: TrialRecord[];
  try {
    report = JSON.parse(reportBuffer.toString("utf8")) as BenchReport;
    trials = parseTrialsNdjson(ndjson.toString("utf8"));
  } catch {
    return null;
  }
  if (!verifyReport(report, { manifest: revision.manifest, ndjson: new Uint8Array(ndjson) }).ok) return null;
  const planned = scope.length * config.arms.length * (config.repetitions + config.warmup);
  const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
  const matches = report.runLabel === `run-${runId}` && report.dataset.manifestSha256 === revision.manifestSha256
    && sameList(report.dataset.splits, config.splits) && report.dataset.purpose === config.ledgerPurpose
    && sameList(report.plan.armIds, config.arms) && report.plan.repetitions === config.repetitions && report.plan.warmup === config.warmup
    && report.plan.seed === config.seed && report.plan.plannedTrials === planned && report.trialCount === planned && trials.length === planned;
  if (!matches) return null;
  return {
    report, reportPath, reportSha256: expectedReportSha256, reportBytes: BigInt(reportBuffer.length), trials, trialsSha256: trialsSha256(trials),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a run's report and trials

function benchmarkRun(runId: string) {
  if (!isUuid(runId)) refuse("INVALID_ID", "Run ID must be a canonical UUID v4.");
  const run = getRun(runId);
  if (!run) refuse("NOT_FOUND", "No Riemann run has that ID.");
  const experimentRun = getExperimentRun(runId);
  if (run.operation !== "benchmark" || !experimentRun) refuse("NOT_FOUND", "This run is not a benchmark run and has no report or trials.", { reason: "not_benchmark" });
  return { run, experimentRun };
}

/**
 * The run's report, verified BEFORE it is served: the stored bytes must re-hash to the published artifact record,
 * then verifyReport must pass against the frozen manifest and the run's recorded trial rows. Unverifiable is 409.
 */
export async function verifiedRunReport(runId: string): Promise<{ report: BenchReport | Record<string, unknown>; reportSha256: string; artifactId: string; trialCount: number }> {
  // A frozen-protocol experiment or a computation: its own report schema, verified structurally before it is served.
  if (isUuid(runId) && getResearchRun(runId)) return verifiedResearchReport(runId);
  const { experimentRun } = benchmarkRun(runId);
  const stored = getBenchmarkReport(runId);
  if (!stored) refuse("NOT_FOUND", "This run has no verified report (yet).", { reason: "report_absent" });
  const artifact = getArtifact(stored.artifactId);
  if (!artifact) refuse("SOURCE_CHANGED", "The report artifact is not recorded.", { reason: "report_unverifiable" });
  const unverifiable = (problem: string): never => refuse("SOURCE_CHANGED", "The stored report failed verification and is not served.", { reason: "report_unverifiable", problem });
  let bytes: Buffer;
  try {
    const chunks: Buffer[] = [];
    await hashVerifiedFile(resolveLocator(artifact.locator), { byteLength: BigInt(artifact.byteLength), sha256: artifact.sha256 }, (chunk) => { chunks.push(Buffer.from(chunk)); });
    bytes = Buffer.concat(chunks);
  } catch {
    return unverifiable("report_digest");
  }
  let report: BenchReport;
  try { report = JSON.parse(bytes.toString("utf8")) as BenchReport; } catch { return unverifiable("report_json"); }
  // A report written under another schema version (a newer installation's, read after a rollback) is not corrupt and
  // is not re-read as this version's: it is named with the supported schemas (P15-T04).
  const schema = (report as { schema?: unknown } | null)?.schema;
  if (typeof schema === "string" && schema !== "riemann-bench-report/v1" && /^riemann-[a-z0-9-]+-report\/v\d+$/.test(schema)) {
    throw unsupportedFormat("report", schema, "report_schema_unsupported");
  }
  const { revision } = benchmarkContext(experimentRun.experimentRevisionId);
  const rows = allTrials(runId) as unknown as TrialRecord[];
  const ndjson = trialsNdjson(rows);
  if (rows.length !== stored.trialCount || trialsSha256(rows) !== stored.trialsSha256) unverifiable("trial_rows");
  const check = verifyReport(report, { manifest: revision.manifest, ndjson });
  if (!check.ok) unverifiable(check.problems[0]?.code ?? "verify_report");
  return { report, reportSha256: artifact.sha256, artifactId: artifact.artifactId, trialCount: stored.trialCount };
}

/** Trials after the exclusive trial index `after` (default -1: from the first), in trial order. */
export function runTrialsPage(runId: string, after: number, limit: number): { items: Record<string, unknown>[]; nextAfter: number | null; trialCount: number } {
  if (isUuid(runId) && getResearchRun(runId)) return researchRecordsPage(runId, after, limit);
  benchmarkRun(runId);
  const items = listTrials(runId, after, limit);
  const trialCount = countTrials(runId);
  const last = items.length ? (items[items.length - 1].trialIndex as number) : null;
  return { items, nextAfter: last !== null && last < trialCount - 1 ? last : null, trialCount };
}
