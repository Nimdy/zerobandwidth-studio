import { INDEX_CANONICAL_VERSION } from "./index-canonical";
import { spatialQualificationHash, spatialQualificationSame } from "./spatial-repeatability";
import type { AnalyzerRevision } from "./contracts";
import { ForensicRecordError } from "./record-error";

/** Additive operational authority. The frozen scientific policy is unchanged. */
export interface SpatialReplayBinding {
  readonly schema: "forensic-spatial-evaluator-replay-binding/v1";
  readonly eventId: string; readonly amendmentSha256: string;
}
export interface ReplayFile { readonly path: string; readonly sha256: string; readonly byteLength: number }
export interface ReplayReceipt { readonly receiptId: string; readonly receiptSha256: string; readonly specSha256: string }
export interface SpatialReplayAmendment {
  readonly schema: "forensic-spatial-evaluator-replay-amendment/v1";
  readonly canonicalizationVersion: typeof INDEX_CANONICAL_VERSION;
  readonly campaign: { readonly caseId: string; readonly campaignId: string; readonly policySha256: string; readonly freezeEventId: string; readonly planSha256: string; readonly planEventId: string };
  readonly original: { readonly train: ReplayReceipt; readonly render: ReplayReceipt; readonly failedEvaluation: ReplayReceipt };
  readonly evaluation: { readonly inputsSha256: string; readonly parametersSha256: string };
  readonly cpu: {
    readonly implementationSha256: string; readonly beforeEnvironmentSha256: string; readonly afterEnvironmentSha256: string;
    readonly beforeCapsule: ReplayFile; readonly afterCapsule: ReplayFile;
    readonly adapterSources: readonly (ReplayFile & { readonly repoPath: string })[];
  };
}
function fail(message: string): never { throw new ForensicRecordError(`Spatial replay: ${message}`); }
export function replayRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) fail("closed record differs");
  return value as Record<string, unknown>;
}
function sha(v: unknown) { if (typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v)) fail("invalid digest"); }
function id(v: unknown) { if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)) fail("invalid UUID"); }
function file(v: unknown, source = false) {
  const r = replayRecord(v, ["path", "sha256", "byteLength", ...(source ? ["repoPath"] : [])]); sha(r.sha256);
  if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.split("/").some(p => p === "." || p === "..") || !Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 1 || (r.byteLength as number) > 8 * 1024 ** 2) fail("invalid bounded file identity");
  if (source && (typeof r.repoPath !== "string" || !/^forensics-server\/(?!candidate\/)[a-z][a-z0-9_-]*\/[a-z][a-z0-9_-]*\.py$/.test(r.repoPath))) fail("adapter must be a separately pinned nested Python source");
}
export function parseSpatialReplayBinding(value: unknown): SpatialReplayBinding {
  const r = replayRecord(value, ["schema", "eventId", "amendmentSha256"]);
  if (r.schema !== "forensic-spatial-evaluator-replay-binding/v1") fail("unsupported binding");
  id(r.eventId); sha(r.amendmentSha256); return structuredClone(value) as SpatialReplayBinding;
}
export function parseSpatialReplayAmendment(value: unknown): SpatialReplayAmendment {
  const r = replayRecord(value, ["schema", "canonicalizationVersion", "campaign", "original", "evaluation", "cpu"]);
  if (r.schema !== "forensic-spatial-evaluator-replay-amendment/v1" || r.canonicalizationVersion !== INDEX_CANONICAL_VERSION) fail("unsupported amendment");
  const c = replayRecord(r.campaign, ["caseId", "campaignId", "policySha256", "freezeEventId", "planSha256", "planEventId"]);
  for (const k of ["caseId", "campaignId", "freezeEventId", "planEventId"]) id(c[k]);
  for (const k of ["policySha256", "planSha256"]) sha(c[k]);
  const originals = replayRecord(r.original, ["train", "render", "failedEvaluation"]);
  for (const value of Object.values(originals)) { const row = replayRecord(value, ["receiptId", "receiptSha256", "specSha256"]); id(row.receiptId); sha(row.receiptSha256); sha(row.specSha256); }
  if (new Set(Object.values(originals).map(v => (v as ReplayReceipt).receiptId)).size !== 3) fail("original receipt identities overlap");
  const evaluation = replayRecord(r.evaluation, ["inputsSha256", "parametersSha256"]); Object.values(evaluation).forEach(sha);
  const cpu = replayRecord(r.cpu, ["implementationSha256", "beforeEnvironmentSha256", "afterEnvironmentSha256", "beforeCapsule", "afterCapsule", "adapterSources"]);
  for (const k of ["implementationSha256", "beforeEnvironmentSha256", "afterEnvironmentSha256"]) sha(cpu[k]);
  file(cpu.beforeCapsule); file(cpu.afterCapsule);
  if (cpu.beforeEnvironmentSha256 === cpu.afterEnvironmentSha256 || (cpu.beforeCapsule as ReplayFile).path === (cpu.afterCapsule as ReplayFile).path) fail("immutable CPU capsule versions must differ");
  if (!Array.isArray(cpu.adapterSources) || !cpu.adapterSources.length || cpu.adapterSources.length > 4) fail("adapter source closure count");
  cpu.adapterSources.forEach(v => file(v, true));
  for (const key of ["path", "repoPath"]) if (new Set(cpu.adapterSources.map(v => v[key])).size !== cpu.adapterSources.length) fail("duplicate adapter source");
  spatialQualificationHash(value); return structuredClone(value) as SpatialReplayAmendment;
}
export function replayCpuRevision(amendment: SpatialReplayAmendment, id: string): AnalyzerRevision {
  if (!["spatial-evaluate", "scene-consistency"].includes(id)) fail("CPU revision exception outside evaluation/consistency");
  return { id, version: "1", implementationSha256: amendment.cpu.implementationSha256, environmentSha256: amendment.cpu.afterEnvironmentSha256 };
}

/** Exact capsule delta: new script, original script/dependency leaf reads, and
 * one truthful version suffix. No directory, device, resource or other tool delta. */
export function validateSpatialReplayCapsules(before: unknown, after: unknown, amendment: SpatialReplayAmendment): void {
  const a = structuredClone(before) as { tools?: Record<string, Record<string, unknown>> }, b = structuredClone(after) as typeof a;
  const old = a?.tools?.spatial_cpu, next = b?.tools?.spatial_cpu;
  if (!old || !next || !Array.isArray(old.readFiles) || !Array.isArray(next.readFiles) || typeof old.versionOutput !== "string" || next.versionOutput !== old.versionOutput + "; output adapter write-only/v1") fail("CPU adapter capsule shape/version differs");
  const sources = amendment.cpu.adapterSources.map(({ repoPath: _repoPath, ...source }) => source);
  if (!sources.some(r => spatialQualificationSame(r, next.script)) || spatialQualificationSame(old.script, next.script)) fail("new entrypoint is outside pinned adapter sources");
  file(old.script); file(next.script);
  const expected = [...old.readFiles] as ReplayFile[];
  for (const row of [old.script as ReplayFile, ...sources.filter(r => !spatialQualificationSame(r, next.script))]) {
    const prior = expected.find(v => v.path === row.path);
    if (prior && !spatialQualificationSame(prior, row)) fail("read file identity conflict");
    if (!prior) expected.push(row);
  }
  if (new Set((next.readFiles as ReplayFile[]).map(r => r.path)).size !== next.readFiles.length || !spatialQualificationSame([...expected].sort((x, y) => x.path.localeCompare(y.path)), [...next.readFiles as ReplayFile[]].sort((x, y) => x.path.localeCompare(y.path)))) fail("CPU readFiles expands beyond exact adapter/original script leaves");
  next.script = old.script; next.readFiles = old.readFiles; next.versionOutput = old.versionOutput;
  if (!spatialQualificationSame(a, b)) fail("CPU capsule changes unrelated authority or tool bytes");
}
