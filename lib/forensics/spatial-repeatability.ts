import { canonicalIndexBytes, canonicalIndexSha256, INDEX_CANONICAL_VERSION } from "./index-canonical";
import { ForensicRecordError } from "./record-error";
import type { ForensicJsonObject } from "./canonical";

/** Prospective comparison rules. These do not change the measured F5 science. */
export const SPATIAL_REPEATABILITY_ID = "forensic-spatial-repeatability/v1";
export const SPATIAL_REPEATABILITY_POLICY = {
  schema: SPATIAL_REPEATABILITY_ID,
  canonicalizationVersion: INDEX_CANONICAL_VERSION,
  purpose: "matched-execution-repeatability-not-reconstruction-quality",
  repeatCount: 3,
  relativeSpread: { formula: "(max-min)/abs(arithmetic-mean)", allZero: 0, epsilon: null, rounding: "none" },
  measurements: {
    heldOut: "each-frozen-held-out-view-included-pixels-independently",
    psnrMaximumRangeDb: 0.25, ssimMaximumRange: 0.005,
    maeMaximumRelativeSpread: 0.05, p95MaximumRelativeSpread: 0.05,
    finalGaussianCountMaximumRelativeSpread: 0.05, finalTrainingLossMaximumRelativeSpread: 0.05,
    finalLoss: "last-training-history-iteration-loss-before-that-iteration-update",
    perfectPsnr: "all-three-perfect-null-range-zero; mixed-perfect-finite-unstable",
    missing: "unknown-never-pass",
  },
  residualRegions: {
    method: "model-depth-voxel-association/v1", residualStrictlyGreaterThan: 0.1,
    alphaAtLeast: 0.5, depthStrictlyGreaterThan: 0, minimumDistinctHeldOutViews: 2,
    origin: [0, 0, 0], cellSize: "unchanged-TRAIN-camera-baseline-divided-by-20",
    principal: "all-six-face-connected-components-of-persistent-voxel-keys",
    minimumSize: null, topK: null, registration: "none", smoothing: "none",
    comparison: "all-three-run-pairs; unique-one-to-one-matches-cover-every-component",
    minimumIoU: 0.8, allEmpty: "not-applicable-no-persistent-regions", oneEmpty: "unstable",
  },
  findings: {
    comparison: "exact-status-and-limitation-classification-equality",
    fields: ["appearance", "geometry", "cameras", "staticScene", "abstention", "unknown", "principalLocalizedInconsistency", "majorLimitations"],
    staticScene: "preserve-not-established; no-promotion-to-supported",
  },
  nonFinite: "stop-on-any-nan-or-infinity-in-scientific-state-loss-render-or-metric",
  artifactIdentity: "hash-and-preserve-each; output-hash-equality-not-required",
  operational: { durationRelativeSpreadReviewAbove: 0.2, scientificGate: false, resourceLimits: "existing-governed-limits-unchanged" },
  exactInvariants: ["F1-evidence", "F3-frames", "F4-cameras", "dataset", "split", "scientific-parameters", "implementation", "environment", "canonicalization", "analyzer-revision", "seed-contract"],
  negativeFixture: "honest-degradation-or-abstention; no-confident-positive; no-three-run-requirement",
} as const;

export const FROZEN_SPATIAL_SOURCE_PATHS = [
  "forensics-server/protocol.py", "forensics-server/spatial-tool-lock.json", "forensics-server/spatial_adapter.py",
  "forensics-server/spatial_child.py", "forensics-server/spatial_dataset.py", "forensics-server/spatial_gpu_child.py",
  "forensics-server/spatial_gpu_reference_probe.py", "forensics-server/spatial_io.py", "forensics-server/spatial_math.py",
  "forensics-server/spatial_policy.py", "lib/forensics/gpu-profile.ts", "lib/forensics/spatial-inputs.ts",
  "lib/forensics/spatial-parameters.ts", "lib/forensics/spatial-types.ts", "lib/projects/model-residency.ts",
  "scripts/forensics-qualify-spatial-sources.py", "scripts/forensics-qualify-spatial.py",
] as const;
export const QUALIFIED_SPATIAL_ANALYZERS = ["spatial-dataset", "gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency"] as const;

function bad(message: string): never { throw new ForensicRecordError(`Spatial qualification: ${message}`); }
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad("expected a closed object");
  if (Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) bad("missing or unknown fields");
  canonicalIndexBytes(value); return value as Record<string, unknown>;
}
function sha(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) bad("invalid SHA-256"); }
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) bad("invalid UUID"); }
export function spatialQualificationSame(a: unknown, b: unknown): boolean { return canonicalIndexBytes(a).equals(canonicalIndexBytes(b)); }
export function spatialQualificationHash(value: unknown): string { return canonicalIndexSha256(value); }
export function parseSpatialRepeatabilityPolicy(value: unknown): typeof SPATIAL_REPEATABILITY_POLICY {
  if (!spatialQualificationSame(value, SPATIAL_REPEATABILITY_POLICY)) bad("repeatability policy differs from prospective v1");
  return structuredClone(value) as typeof SPATIAL_REPEATABILITY_POLICY;
}

export interface SpatialQualificationBinding {
  readonly schema: "forensic-spatial-qualification-binding/v1";
  readonly policyId: typeof SPATIAL_REPEATABILITY_ID;
  readonly policySha256: string; readonly freezeEventId: string;
  readonly planSha256: string; readonly planEventId: string; readonly campaignId: string;
  readonly repeatIndex: 0 | 1 | 2; readonly repeatCount: 3;
  readonly canonicalizationVersion: typeof INDEX_CANONICAL_VERSION;
}
export function parseSpatialQualificationBinding(value: unknown): SpatialQualificationBinding {
  const r = record(value, ["schema", "policyId", "policySha256", "freezeEventId", "planSha256", "planEventId", "campaignId", "repeatIndex", "repeatCount", "canonicalizationVersion"]);
  if (r.schema !== "forensic-spatial-qualification-binding/v1" || r.policyId !== SPATIAL_REPEATABILITY_ID || r.canonicalizationVersion !== INDEX_CANONICAL_VERSION || r.repeatCount !== 3 || !Number.isInteger(r.repeatIndex) || ![0, 1, 2].includes(r.repeatIndex as number)) bad("unsupported binding");
  for (const k of ["policySha256", "planSha256"]) sha(r[k]);
  for (const k of ["freezeEventId", "planEventId", "campaignId"]) id(r[k]);
  if (r.policySha256 !== spatialQualificationHash(SPATIAL_REPEATABILITY_POLICY)) bad("unapproved policy digest");
  return structuredClone(value) as SpatialQualificationBinding;
}

export interface SpatialCampaign {
  readonly schema: "forensic-spatial-campaign/v1"; readonly id: string; readonly caseId: string;
  readonly policySha256: string; readonly canonicalizationVersion: typeof INDEX_CANONICAL_VERSION; readonly repeatCount: 3;
  readonly dataset: {
    readonly receiptId: string; readonly receiptSha256: string; readonly datasetSha256: string; readonly trainingSha256: string;
    readonly geometrySha256: string; readonly splitSha256: string; readonly cameraSha256: string; readonly frameIdentitiesSha256: string;
    readonly sourceEvidence: readonly { readonly id: string; readonly sha256: string }[];
  };
  readonly scientificSources: Readonly<Record<string, string>>;
  readonly trainingPolicy: ForensicJsonObject; readonly renderPolicies: readonly ForensicJsonObject[];
  readonly evaluationPolicy: ForensicJsonObject; readonly consistencyPolicy: ForensicJsonObject;
  readonly analyzers: readonly { readonly id: string; readonly version: string; readonly implementationSha256: string; readonly environmentSha256: string }[];
}
export function parseSpatialCampaign(value: unknown): SpatialCampaign {
  const r = record(value, ["schema", "id", "caseId", "policySha256", "canonicalizationVersion", "repeatCount", "dataset", "scientificSources", "trainingPolicy", "renderPolicies", "evaluationPolicy", "consistencyPolicy", "analyzers"]);
  if (r.schema !== "forensic-spatial-campaign/v1" || r.canonicalizationVersion !== INDEX_CANONICAL_VERSION || r.repeatCount !== 3 || r.policySha256 !== spatialQualificationHash(SPATIAL_REPEATABILITY_POLICY)) bad("unsupported campaign");
  id(r.id); id(r.caseId);
  const d = record(r.dataset, ["receiptId", "receiptSha256", "datasetSha256", "trainingSha256", "geometrySha256", "splitSha256", "cameraSha256", "frameIdentitiesSha256", "sourceEvidence"]);
  id(d.receiptId); for (const k of ["receiptSha256", "datasetSha256", "trainingSha256", "geometrySha256", "splitSha256", "cameraSha256", "frameIdentitiesSha256"]) sha(d[k]);
  if (!Array.isArray(d.sourceEvidence) || !d.sourceEvidence.length || d.sourceEvidence.length > 16) bad("source evidence count");
  const evidenceIds = new Set<string>();
  for (const item of d.sourceEvidence) { const s = record(item, ["id", "sha256"]); id(s.id); sha(s.sha256); if (evidenceIds.has(s.id)) bad("duplicate evidence"); evidenceIds.add(s.id); }
  const sources = record(r.scientificSources, FROZEN_SPATIAL_SOURCE_PATHS); Object.values(sources).forEach(sha);
  for (const k of ["trainingPolicy", "evaluationPolicy", "consistencyPolicy"]) { if (!r[k] || typeof r[k] !== "object" || Array.isArray(r[k])) bad("missing stage policy"); canonicalIndexBytes(r[k]); }
  if (!Array.isArray(r.renderPolicies) || !r.renderPolicies.length || r.renderPolicies.length > 16 || new Set(r.renderPolicies.map(spatialQualificationHash)).size !== r.renderPolicies.length) bad("render policy count or duplication");
  r.renderPolicies.forEach(p => { if (!p || typeof p !== "object" || Array.isArray(p)) bad("render policy shape"); canonicalIndexBytes(p); });
  if (!Array.isArray(r.analyzers) || r.analyzers.length !== 5) bad("campaign requires all five spatial revisions");
  const names = new Set<string>();
  for (const value of r.analyzers) { const a = record(value, ["id", "version", "implementationSha256", "environmentSha256"]); if (typeof a.id !== "string" || !(QUALIFIED_SPATIAL_ANALYZERS as readonly string[]).includes(a.id) || names.has(a.id) || a.version !== "1") bad("unregistered or duplicate analyzer revision"); names.add(a.id); sha(a.implementationSha256); sha(a.environmentSha256); }
  return structuredClone(value) as SpatialCampaign;
}

/** No epsilon or result-dependent denominator convention. */
export function relativeSpread(values: readonly number[]): number {
  if (values.length !== 3 || values.some(v => !Number.isFinite(v) || v < 0)) bad("three finite nonnegative measurements required");
  if (values.every(v => v === 0)) return 0;
  const mean = values.reduce((sum, v) => sum + v / 3, 0);
  return (Math.max(...values) - Math.min(...values)) / Math.abs(mean);
}
type Voxel = readonly [number, number, number];
const voxelKey = (v: Voxel) => v.join(",");
function voxelComponents(voxels: readonly Voxel[]): Set<string>[] {
  if (voxels.length > 20000) bad("persistent voxel count exceeds frozen bound");
  const remaining = new Map<string, Voxel>();
  for (const v of voxels) {
    if (!Array.isArray(v) || v.length !== 3 || v.some(n => !Number.isSafeInteger(n))) bad("invalid persistent voxel");
    const key = voxelKey(v); if (remaining.has(key)) bad("duplicate persistent voxel"); remaining.set(key, v);
  }
  const output: Set<string>[] = [];
  for (const first of [...remaining.keys()].sort()) {
    if (!remaining.has(first)) continue;
    const queue = [remaining.get(first)!], component = new Set<string>(); remaining.delete(first);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const v = queue[cursor]; component.add(voxelKey(v));
      for (let axis = 0; axis < 3; axis++) for (const step of [-1, 1]) {
        const neighbor = [...v] as [number, number, number]; neighbor[axis] += step; const key = voxelKey(neighbor);
        if (remaining.has(key)) { queue.push(remaining.get(key)!); remaining.delete(key); }
      }
    }
    output.push(component);
  }
  return output;
}
export function comparePersistentRegions(runs: readonly (readonly Voxel[])[]) {
  if (runs.length !== 3) bad("three persistent-region sets required");
  const components = runs.map(voxelComponents), counts = components.map(x => x.length);
  if (counts.every(n => n === 0)) return { status: "not-applicable" as const, reason: "no-persistent-regions", componentCounts: counts, pairs: [] };
  const pairs = [];
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const right = new Map<string, number>(); components[b].forEach((c, i) => c.forEach(k => right.set(k, i)));
    const used = new Set<number>(); const matches: { left: number; right: number; intersection: number; union: number; iou: number }[] = [];
    for (const [i, c] of components[a].entries()) {
      const intersections = new Map<number, number>(); for (const k of c) { const j = right.get(k); if (j !== undefined) intersections.set(j, (intersections.get(j) ?? 0) + 1); }
      const eligible = [...intersections].map(([j, intersection]) => ({ left: i, right: j, intersection, union: c.size + components[b][j].size - intersection })).filter(m => 5 * m.intersection >= 4 * m.union);
      if (eligible.length !== 1 || used.has(eligible[0].right)) continue;
      used.add(eligible[0].right); const match = eligible[0]; matches.push({ ...match, iou: match.intersection / match.union });
    }
    pairs.push({ runs: [a, b], pass: matches.length === components[a].length && used.size === components[b].length && components[a].length > 0, matches });
  }
  return { status: pairs.every(p => p.pass) ? "stable" as const : "unstable" as const, reason: null, componentCounts: counts, pairs };
}

export const REPEATABILITY_INVARIANT_KEYS = ["evidence", "frames", "cameras", "dataset", "split", "scientificParameters", "implementation", "environment", "canonicalization", "analyzerRevision", "seedContract"] as const;
export interface SpatialRepeatabilityRun {
  readonly attemptId: string; readonly receiptSha256: string;
  readonly invariants: ForensicJsonObject;
  readonly heldOut: readonly { readonly frameId: string; readonly psnrDb: number | null; readonly perfect: boolean; readonly ssim: number | null; readonly mae: number | null; readonly p95Residual: number | null }[];
  readonly finalGaussianCount: number; readonly finalTrainingLoss: number;
  readonly localizationCellSize: number; readonly persistentVoxels: readonly Voxel[];
  readonly findings: ForensicJsonObject;
  readonly finiteAudit: { readonly gaussianState: number | null; readonly trainingLosses: number | null; readonly heldOutRenders: number | null; readonly evaluationMetrics: number | null };
  readonly runtimeSeconds: number | null;
}
/** Inputs are projections of independently validated receipts/artifacts, not
 * replacement evidence. The caller must preserve their source joins and scans. */
export function judgeSpatialRepeatability(runs: readonly SpatialRepeatabilityRun[], heldOutFrameIds: readonly string[]) {
  const result = (status: "PASS" | "EXPERIMENT_DRIFT" | "UNSTABLE" | "UNKNOWN" | "FAIL_NONFINITE", reason: string, observations: object = {}) => ({
    schema: "forensic-spatial-repeatability-result/v1", policyId: SPATIAL_REPEATABILITY_ID,
    policySha256: spatialQualificationHash(SPATIAL_REPEATABILITY_POLICY), canonicalizationVersion: INDEX_CANONICAL_VERSION,
    status, pass: status === "PASS", reconstructionQualityQualified: false, reason,
    attempts: runs.map(r => ({ attemptId: r.attemptId, receiptSha256: r.receiptSha256 })), observations,
  });
  if (runs.length !== 3 || heldOutFrameIds.length !== 4 || new Set(heldOutFrameIds).size !== 4) return result("UNKNOWN", "Exactly three attempts and the four frozen held-out views are required.");
  runs.forEach(r => { id(r.attemptId); sha(r.receiptSha256); record(r.invariants, REPEATABILITY_INVARIANT_KEYS); record(r.findings, SPATIAL_REPEATABILITY_POLICY.findings.fields); record(r.finiteAudit, ["gaussianState", "trainingLosses", "heldOutRenders", "evaluationMetrics"]); });
  if (new Set(runs.map(r => r.attemptId)).size !== 3 || new Set(runs.map(r => r.receiptSha256)).size !== 3) return result("EXPERIMENT_DRIFT", "Repeated receipt/attempt identity is not an independent execution.");
  if (runs.some(r => REPEATABILITY_INVARIANT_KEYS.some(k => r.invariants[k] === null))) return result("UNKNOWN", "Required invariant identity is missing.");
  if (runs.some(r => !spatialQualificationSame(r.invariants, runs[0].invariants))) return result("EXPERIMENT_DRIFT", "Exact experimental invariant changed.");
  if (runs.some(r => !spatialQualificationSame(r.heldOut.map(v => v.frameId), heldOutFrameIds))) return result("EXPERIMENT_DRIFT", "Held-out membership or order changed.");
  const scientific = runs.flatMap(r => [r.finalGaussianCount, r.finalTrainingLoss, r.localizationCellSize, ...r.heldOut.flatMap(v => [v.psnrDb, v.ssim, v.mae, v.p95Residual]).filter(v => v !== null)]) as number[];
  const counts = runs.flatMap(r => Object.values(r.finiteAudit));
  if (scientific.some(v => !Number.isFinite(v)) || counts.some(v => v !== null && (!Number.isInteger(v) || v < 0))) return result("FAIL_NONFINITE", "Scientific values or finite-audit counts are invalid.");
  if (counts.some(v => v !== null && v > 0)) return result("FAIL_NONFINITE", "A source-bound finite audit found non-finite scientific state.");
  if (counts.some(v => v === null)) return result("UNKNOWN", "A required scientific finite scan is missing.");
  if (runs.some(r => r.localizationCellSize !== runs[0].localizationCellSize)) return result("EXPERIMENT_DRIFT", "Fixed localization grid scale changed.");
  if (runs.some(r => Object.values(r.findings).some(v => v === null))) return result("UNKNOWN", "A required finding classification is missing.");
  if (runs.some(r => !Number.isSafeInteger(r.finalGaussianCount) || r.finalGaussianCount <= 0 || r.finalTrainingLoss < 0 || r.localizationCellSize <= 0 || r.heldOut.some(v => typeof v.perfect !== "boolean" || (v.psnrDb === null) !== v.perfect || v.ssim !== null && (v.ssim < -1 || v.ssim > 1) || [v.mae, v.p95Residual].some(x => x !== null && (x < 0 || x > 1))))) return result("UNKNOWN", "Scientific measurement shape/range is inconsistent.");
  if (runs.some(r => r.heldOut.some(v => v.ssim === null || v.mae === null || v.p95Residual === null))) return result("UNKNOWN", "A held-out measurement is unavailable.");
  const views = heldOutFrameIds.map((frameId, i) => {
    const rows = runs.map(r => r.heldOut[i]), allPerfect = rows.every(v => v.perfect), mixedPerfect = !allPerfect && rows.some(v => v.perfect);
    const spread = (k: "psnrDb" | "ssim") => Math.max(...rows.map(v => v[k] as number)) - Math.min(...rows.map(v => v[k] as number));
    const psnrRangeDb = allPerfect ? 0 : mixedPerfect ? null : spread("psnrDb"), ssimRange = spread("ssim");
    const maeRelativeSpread = relativeSpread(rows.map(v => v.mae as number)), p95RelativeSpread = relativeSpread(rows.map(v => v.p95Residual as number));
    return { frameId, allPerfect, mixedPerfect, psnrRangeDb, ssimRange, maeRelativeSpread, p95RelativeSpread,
      pass: psnrRangeDb !== null && psnrRangeDb <= 0.25 && ssimRange <= 0.005 && maeRelativeSpread <= 0.05 && p95RelativeSpread <= 0.05 };
  });
  const finalGaussianCountRelativeSpread = relativeSpread(runs.map(r => r.finalGaussianCount)), finalTrainingLossRelativeSpread = relativeSpread(runs.map(r => r.finalTrainingLoss));
  const regions = comparePersistentRegions(runs.map(r => r.persistentVoxels));
  const findingsStable = runs.every(r => spatialQualificationSame(r.findings, runs[0].findings));
  const durations = runs.map(r => r.runtimeSeconds), durationRelativeSpread = durations.every(v => v !== null && Number.isFinite(v) && v >= 0) ? relativeSpread(durations as number[]) : null;
  const observations = { views, finalGaussianCountRelativeSpread, finalTrainingLossRelativeSpread, regions, findingsStable, operational: { durationRelativeSpread, review: durationRelativeSpread === null ? "unavailable" : durationRelativeSpread > 0.2 ? "required" : "not-flagged", scientificGate: false } };
  const stable = views.every(v => v.pass) && finalGaussianCountRelativeSpread <= 0.05 && finalTrainingLossRelativeSpread <= 0.05 && regions.status !== "unstable" && findingsStable;
  return result(stable ? "PASS" : "UNSTABLE", stable ? "Prospective repeatability criteria met; reconstruction quality remains separate." : "Numerical, principal-region or finding repeatability failed.", observations);
}
