import type { ForensicJsonObject } from "./contracts";
import { SpatialContractError, parseSpatialCamera, spatialArray, spatialNumber, spatialRecord, spatialText, spatialFrameId, spatialChoice, spatialSha, spatialUuid, type SpatialCamera } from "./spatial-types";

/** Public, browser-safe policy. Resource reservations and source byte identities
 * are resolved by the existing server owner, never accepted as caller policy. */
export const SPATIAL_ANALYZERS = ["spatial-dataset", "gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency"] as const;
export type SpatialAnalyzer = (typeof SPATIAL_ANALYZERS)[number];
export const isSpatialAnalyzer = (id: string): id is SpatialAnalyzer => (SPATIAL_ANALYZERS as readonly string[]).includes(id);
export const F5_BOUNDED_3DGS_V2_RECIPE_ID = "f5-bounded-3dgs/v2" as const;
export const F5_BOUNDED_3DGS_V3_RECIPE_ID = "f5-bounded-3dgs/v3" as const;
export const F5_CAPACITY_D2_V1_RECIPE_ID = "f5-capacity-d2/v1" as const;
export const PRODUCTION_MAX_GAUSSIANS = 131072;
export const F5_CAPACITY_ALLOWLIST = [131072, 196608, 262144, 524288, 1048576] as const;
export type F5CapacityAllowlisted = (typeof F5_CAPACITY_ALLOWLIST)[number];
export const F5_CAPACITY_EXECUTABLE_CAPS = [196608] as const;
export const F5_CAPACITY_FIRST_EXECUTABLE_CAP = 196608;
export const F5_CAPACITY_GROW_STOP_STEP = 4000;
export const CAPACITY_OPTIMIZER_UNCOMPRESSED_BYTES_PER_GAUSSIAN = 168;
export const CAPACITY_GAUSSIANS_UNCOMPRESSED_BYTES_PER_GAUSSIAN = 56;
export const CAPACITY_OPTIMIZER_COMPRESSED_TENTHS_PER_GAUSSIAN = 1531;
export const CAPACITY_GAUSSIANS_COMPRESSED_TENTHS_PER_GAUSSIAN = 473;
export const CAPACITY_CHECKPOINT_GROUPS = 4;
export const CAPACITY_AUXILIARY_SET_BYTES = 16 * 1024 ** 2;
export const CAPACITY_INITIAL_GAUSSIANS = 32768;
export const CAPACITY_FILE_BYTE_CAP = 32 * 1024 ** 2;
export const CAPACITY_SCRATCH_BYTES = 256 * 1024 ** 2;
export const CAPACITY_SCRATCH_RESERVE_BYTES = 4 * 1024 ** 2;
export const GAUSSIAN_TRAIN_POLICY_V1 = "gaussian-train-policy/v1" as const;
export const GAUSSIAN_TRAIN_POLICY_V2 = "gaussian-train-policy/v2" as const;
export const GAUSSIAN_TRAIN_POLICY_V3 = "gaussian-train-policy/v3" as const;
export const GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT = 27;
export const F5_BOUNDED_ANALYZER_REVISION = "1" as const;
export const F5_BOUNDED_RESOURCE_ENVELOPE = {
  deviceMemoryBudgetBytes: 8589934592,
  ramBytes: 17179869184,
  timeoutSeconds: 1800,
  maxFileBytes: 32 * 1024 ** 2,
  cpuEvaluateTimeoutSeconds: 120,
} as const;
export const F5_BOUNDED_3DGS_V2_POLICY = {
  version: GAUSSIAN_TRAIN_POLICY_V2,
  iterations: 7000,
  initialGaussians: 32768,
  maxGaussians: 131072,
  checkpointEvery: 2000,
  shDegree: 0,
  densification: "default-strategy-bounded-v2",
  initialization: "train-ray-knn-v2",
  loss: "masked-l1-ssim-v2",
  optimizer: "adam-per-family-v2",
} as const;
export const F5_BOUNDED_3DGS_V3_POLICY = {
  version: GAUSSIAN_TRAIN_POLICY_V3,
  iterations: 7000,
  initialGaussians: 32768,
  maxGaussians: 131072,
  checkpointEvery: 2000,
  shDegree: 0,
  densification: "default-strategy-prospective-budget-v3",
  initialization: "train-ray-knn-v2",
  loss: "masked-l1-ssim-v2",
  optimizer: "adam-per-family-v2",
} as const;
export const F5_CAPACITY_D2_V1_POLICY = {
  version: GAUSSIAN_TRAIN_POLICY_V3,
  iterations: 7000,
  initialGaussians: 32768,
  maxGaussians: 196608,
  checkpointEvery: 2000,
  shDegree: 0,
  densification: "default-strategy-prospective-budget-v3",
  initialization: "train-ray-knn-v2",
  loss: "masked-l1-ssim-v2",
  optimizer: "adam-per-family-v2",
} as const;
export function isF5CapacityAllowlisted(value: unknown): value is F5CapacityAllowlisted {
  return typeof value === "number" && Number.isSafeInteger(value) && (F5_CAPACITY_ALLOWLIST as readonly number[]).includes(value);
}
export function npyDimensionCap(policy: { readonly maxGaussians?: unknown } | Record<string, unknown>): number {
  const cap = (policy as { maxGaussians?: unknown }).maxGaussians;
  if (isF5CapacityAllowlisted(cap)) return cap;
  return PRODUCTION_MAX_GAUSSIANS;
}
export function capacityFreezeThreshold(maxGaussians: number): number {
  if (!isF5CapacityAllowlisted(maxGaussians)) throw new SpatialContractError("capacity maxGaussians is not on the characterization allowlist");
  return Math.trunc((maxGaussians * 90) / 100);
}
export function capacityOptimizerUncompressedBytes(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new SpatialContractError("capacity Gaussian count is invalid");
  return CAPACITY_OPTIMIZER_UNCOMPRESSED_BYTES_PER_GAUSSIAN * n;
}
export function capacityGaussiansCompressedBytes(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new SpatialContractError("capacity Gaussian count is invalid");
  return Math.trunc((CAPACITY_GAUSSIANS_COMPRESSED_TENTHS_PER_GAUSSIAN * n + 9) / 10);
}
export function capacityCheckpointSetWorstBytes(maxGaussians: number): number {
  if (!isF5CapacityAllowlisted(maxGaussians)) throw new SpatialContractError("capacity maxGaussians is not on the characterization allowlist");
  return CAPACITY_CHECKPOINT_GROUPS * (capacityOptimizerUncompressedBytes(maxGaussians) + capacityGaussiansCompressedBytes(maxGaussians))
    + CAPACITY_AUXILIARY_SET_BYTES
    + capacityGaussiansCompressedBytes(CAPACITY_INITIAL_GAUSSIANS);
}
export function capacityEnvelopeFailures(maxGaussians: number): readonly { readonly code: "file-byte-cap" | "scratch-limit"; readonly measured: number; readonly limit: number }[] {
  if (!isF5CapacityAllowlisted(maxGaussians)) throw new SpatialContractError("capacity maxGaussians is not on the characterization allowlist");
  const failures: { code: "file-byte-cap" | "scratch-limit"; measured: number; limit: number }[] = [];
  const opt = capacityOptimizerUncompressedBytes(maxGaussians);
  if (opt > CAPACITY_FILE_BYTE_CAP) failures.push({ code: "file-byte-cap", measured: opt, limit: CAPACITY_FILE_BYTE_CAP });
  const scratch = capacityCheckpointSetWorstBytes(maxGaussians);
  const scratchLimit = CAPACITY_SCRATCH_BYTES - CAPACITY_SCRATCH_RESERVE_BYTES;
  if (scratch > scratchLimit) failures.push({ code: "scratch-limit", measured: scratch, limit: scratchLimit });
  return failures;
}
const TRAIN_V1_KEYS = ["version", "seed", "iterations", "initialGaussians", "maxGaussians", "checkpointEvery", "learningRate", "shDegree", "densification"] as const;
const TRAIN_V2_KEYS = ["version", "seed", "iterations", "initialGaussians", "maxGaussians", "checkpointEvery", "shDegree", "densification", "initialization", "loss", "optimizer", "background"] as const;
const TRAIN_V3_KEYS = TRAIN_V2_KEYS;
export interface SpatialMask { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly reason: string }
export interface SpatialDatasetPolicy {
  readonly version: "spatial-dataset-policy/v1";
  readonly trainFrameIds: readonly string[]; readonly validationFrameIds: readonly string[]; readonly heldOutFrameIds: readonly string[];
  readonly seed: number; readonly masks: readonly (SpatialMask & { readonly frameId: string })[];
}
export interface SpatialRenderPolicy {
  readonly version: "spatial-render-policy/v1"; readonly mode: "held-out" | "validation" | "train" | "counterfactual";
  readonly frameIds: readonly string[]; readonly camera: (SpatialCamera & { readonly width: number; readonly height: number }) | null;
  readonly background: readonly [number, number, number];
}
export interface GaussianTrainPolicyV2 {
  readonly version: typeof GAUSSIAN_TRAIN_POLICY_V2;
  readonly seed: number; readonly iterations: number; readonly initialGaussians: number; readonly maxGaussians: number;
  readonly checkpointEvery: number; readonly shDegree: 0;
  readonly densification: "default-strategy-bounded-v2";
  readonly initialization: "train-ray-knn-v2";
  readonly loss: "masked-l1-ssim-v2";
  readonly optimizer: "adam-per-family-v2";
  readonly background: readonly [number, number, number];
}
export interface GaussianTrainPolicyV3 {
  readonly version: typeof GAUSSIAN_TRAIN_POLICY_V3;
  readonly seed: number; readonly iterations: number; readonly initialGaussians: number; readonly maxGaussians: number;
  readonly checkpointEvery: number; readonly shDegree: 0;
  readonly densification: "default-strategy-prospective-budget-v3";
  readonly initialization: "train-ray-knn-v2";
  readonly loss: "masked-l1-ssim-v2";
  readonly optimizer: "adam-per-family-v2";
  readonly background: readonly [number, number, number];
}
export function parseSpatialMask(value: unknown): SpatialMask {
  const m = spatialRecord(value, ["x", "y", "width", "height", "reason"]);
  spatialNumber(m.x, 0, 1); spatialNumber(m.y, 0, 1); spatialNumber(m.width, 0.0001, 1); spatialNumber(m.height, 0.0001, 1);
  if ((m.x as number) + (m.width as number) > 1 || (m.y as number) + (m.height as number) > 1) throw new SpatialContractError("Spatial mask exceeds the image.");
  spatialText(m.reason, 300); return structuredClone(value) as SpatialMask;
}
function ids(value: unknown, low: number, high: number) {
  const values = spatialArray(value, high); if (values.length < low) throw new SpatialContractError("Spatial split has too few selected frames.");
  values.forEach(spatialFrameId); if (new Set(values).size !== values.length) throw new SpatialContractError("Spatial frame selection contains duplicate identities.");
  return values as string[];
}
const defaults: Record<SpatialAnalyzer, Record<string, unknown>> = {
    "spatial-dataset": { version: "spatial-dataset-policy/v1", trainFrameIds: [], validationFrameIds: [], heldOutFrameIds: [], seed: 7, masks: [] },
    "gaussian-train": { version: "gaussian-train-policy/v1", seed: 7, iterations: 500, initialGaussians: 1024, maxGaussians: 4096, checkpointEvery: 250, learningRate: 0.01, shDegree: 0, densification: "disabled-v1" },
    "spatial-render": { version: "spatial-render-policy/v1", mode: "held-out", frameIds: [], camera: null, background: [0, 0, 0] },
    "spatial-evaluate": { version: "spatial-evaluation-policy/v1", metrics: "rgb-unit-range-v1", regionGrid: 4 },
    "scene-consistency": { version: "scene-consistency-policy/v1", thresholds: "descriptive-v1" },
};
export function spatialDefaultParameters(id: SpatialAnalyzer): ForensicJsonObject { return structuredClone(defaults[id]) as ForensicJsonObject; }
function parseGaussianTrainV1(raw: unknown): ForensicJsonObject {
  const r = spatialRecord(raw, TRAIN_V1_KEYS);
  if (r.version !== GAUSSIAN_TRAIN_POLICY_V1) throw new SpatialContractError("Unsupported spatial policy version.");
  spatialNumber(r.seed, 0, 2147483647, true); spatialNumber(r.iterations, 1, 5000, true);
  spatialNumber(r.initialGaussians, 16, 16384, true); spatialNumber(r.maxGaussians, 16, 65536, true);
  if ((r.initialGaussians as number) > (r.maxGaussians as number)) throw new SpatialContractError("Initial Gaussian count exceeds the maximum.");
  spatialNumber(r.checkpointEvery, 1, 5000, true); if ((r.checkpointEvery as number) > (r.iterations as number)) throw new SpatialContractError("Checkpoint interval exceeds training iterations.");
  if (Math.ceil((r.iterations as number) / (r.checkpointEvery as number)) > 4) throw new SpatialContractError("At most four checkpoints fit the bounded evidence manifest.");
  spatialNumber(r.learningRate, 0.000001, 0.1); spatialNumber(r.shDegree, 0, 0, true);
  spatialChoice(r.densification, ["disabled-v1"]);
  return structuredClone(r) as ForensicJsonObject;
}
function parseGaussianTrainV2(raw: unknown): ForensicJsonObject {
  const r = spatialRecord(raw, TRAIN_V2_KEYS);
  if (r.version !== GAUSSIAN_TRAIN_POLICY_V2) throw new SpatialContractError("Unsupported spatial policy version.");
  spatialNumber(r.seed, 0, 2147483647, true); spatialNumber(r.iterations, 1, 8000, true);
  spatialNumber(r.initialGaussians, 16, 65536, true); spatialNumber(r.maxGaussians, 16, 131072, true);
  if ((r.initialGaussians as number) > (r.maxGaussians as number)) throw new SpatialContractError("Initial Gaussian count exceeds the maximum.");
  spatialNumber(r.checkpointEvery, 1, r.iterations as number, true);
  if (Math.ceil((r.iterations as number) / (r.checkpointEvery as number)) > 4) throw new SpatialContractError("At most four checkpoints fit the bounded evidence manifest.");
  spatialNumber(r.shDegree, 0, 0, true);
  spatialChoice(r.densification, ["default-strategy-bounded-v2"]);
  spatialChoice(r.initialization, ["train-ray-knn-v2"]);
  spatialChoice(r.loss, ["masked-l1-ssim-v2"]);
  spatialChoice(r.optimizer, ["adam-per-family-v2"]);
  const background = spatialArray(r.background, 3); if (background.length !== 3) throw new SpatialContractError("Train background requires RGB.");
  background.forEach(v => spatialNumber(v, 0, 1));
  return structuredClone(r) as ForensicJsonObject;
}
function parseGaussianTrainV3(raw: unknown): ForensicJsonObject {
  const r = spatialRecord(raw, TRAIN_V3_KEYS);
  if (r.version !== GAUSSIAN_TRAIN_POLICY_V3) throw new SpatialContractError("Unsupported spatial policy version.");
  spatialNumber(r.seed, 0, 2147483647, true); spatialNumber(r.iterations, 1, 8000, true);
  spatialNumber(r.initialGaussians, 16, 65536, true); spatialNumber(r.maxGaussians, 16, 131072, true);
  if ((r.initialGaussians as number) > (r.maxGaussians as number)) throw new SpatialContractError("Initial Gaussian count exceeds the maximum.");
  spatialNumber(r.checkpointEvery, 1, r.iterations as number, true);
  if (Math.ceil((r.iterations as number) / (r.checkpointEvery as number)) > 4) throw new SpatialContractError("At most four checkpoints fit the bounded evidence manifest.");
  spatialNumber(r.shDegree, 0, 0, true);
  spatialChoice(r.densification, ["default-strategy-prospective-budget-v3"]);
  spatialChoice(r.initialization, ["train-ray-knn-v2"]);
  spatialChoice(r.loss, ["masked-l1-ssim-v2"]);
  spatialChoice(r.optimizer, ["adam-per-family-v2"]);
  const background = spatialArray(r.background, 3); if (background.length !== 3) throw new SpatialContractError("Train background requires RGB.");
  background.forEach(v => spatialNumber(v, 0, 1));
  return structuredClone(r) as ForensicJsonObject;
}
export function parseSpatialParameters(id: SpatialAnalyzer, input: unknown): ForensicJsonObject {
  const raw = input ?? defaults[id];
  const peek = spatialRecord(raw);
  if (id === "gaussian-train") {
    if (peek.version === GAUSSIAN_TRAIN_POLICY_V1) return parseGaussianTrainV1(raw);
    if (peek.version === GAUSSIAN_TRAIN_POLICY_V2) return parseGaussianTrainV2(raw);
    if (peek.version === GAUSSIAN_TRAIN_POLICY_V3) return parseGaussianTrainV3(raw);
    throw new SpatialContractError("Unsupported spatial policy version.");
  }
  if (id === "spatial-evaluate") {
    const r = spatialRecord(raw, ["version", "metrics", "regionGrid"]);
    if (r.version === "spatial-evaluation-policy/v1") {
      spatialChoice(r.metrics, ["rgb-unit-range-v1"]); if (r.regionGrid !== 4) throw new SpatialContractError("Unsupported evaluation region grid.");
      return structuredClone(r) as ForensicJsonObject;
    }
    if (r.version === "spatial-evaluation-policy/v2") {
      spatialChoice(r.metrics, ["rgb-unit-range-v1+geometry-coverage-v2"]); if (r.regionGrid !== 4) throw new SpatialContractError("Unsupported evaluation region grid.");
      return structuredClone(r) as ForensicJsonObject;
    }
    throw new SpatialContractError("Unsupported spatial policy version.");
  }
  if (id === "scene-consistency") {
    const r = spatialRecord(raw, ["version", "thresholds"]);
    if (r.version === "scene-consistency-policy/v1") { spatialChoice(r.thresholds, ["descriptive-v1"]); return structuredClone(r) as ForensicJsonObject; }
    if (r.version === "scene-consistency-policy/v2") { spatialChoice(r.thresholds, ["hierarchy-v2"]); return structuredClone(r) as ForensicJsonObject; }
    throw new SpatialContractError("Unsupported spatial policy version.");
  }
  const r = spatialRecord(raw, Object.keys(defaults[id]));
  if (r.version !== defaults[id].version) throw new SpatialContractError("Unsupported spatial policy version.");
  if (id === "spatial-dataset") {
    const train = ids(r.trainFrameIds, 3, 15), validation = ids(r.validationFrameIds, 0, 6), heldOut = ids(r.heldOutFrameIds, 1, 6), all = [...train, ...validation, ...heldOut];
    if (all.length > 16 || new Set(all).size !== all.length) throw new SpatialContractError("Spatial splits must be disjoint and bounded to sixteen frames.");
    spatialNumber(r.seed, 0, 2147483647, true);
    for (const rawMask of spatialArray(r.masks, 64)) {
      const mask = spatialRecord(rawMask, ["frameId", "x", "y", "width", "height", "reason"]); spatialFrameId(mask.frameId);
      if (!all.includes(mask.frameId as string)) throw new SpatialContractError("Spatial mask names an unassigned frame.");
      const { frameId: _frameId, ...rectangle } = mask; parseSpatialMask(rectangle);
    }
  } else if (id === "spatial-render") {
    spatialChoice(r.mode, ["held-out", "validation", "train", "counterfactual"]);
    ids(r.frameIds, r.mode === "counterfactual" ? 0 : 1, 6);
    const background = spatialArray(r.background, 3); if (background.length !== 3) throw new SpatialContractError("Render background requires RGB."); background.forEach(v => spatialNumber(v, 0, 1));
    if (r.mode === "counterfactual") {
      if ((r.frameIds as unknown[]).length) throw new SpatialContractError("A counterfactual camera cannot claim an observed frame.");
      const camera = spatialRecord(r.camera, ["model", "params", "worldToCameraR", "worldToCameraT", "center", "width", "height"]);
      const { width, height, ...pose } = camera; parseSpatialCamera(pose); spatialNumber(width, 16, 1024, true); spatialNumber(height, 16, 1024, true);
    } else if (r.camera !== null) throw new SpatialContractError("Observed-view render uses its frozen source camera only.");
  }
  return structuredClone(r) as ForensicJsonObject;
}

const TRAIN_REQUEST_F4_KEYS = ["recipeId", "analyzerRevision", "expectedOutputNameCount", "cameraAuthority", "datasetSha256", "trainingSha256", "policy", "resources"] as const;
const TRAIN_REQUEST_GENERATOR_KEYS = ["recipeId", "analyzerRevision", "expectedOutputNameCount", "cameraAuthority", "datasetSha256", "trainingSha256", "qualificationAdmissionSha256", "policy", "resources"] as const;
const RESOURCE_ENVELOPE_KEYS = ["deviceMemoryBudgetBytes", "ramBytes", "timeoutSeconds", "maxFileBytes", "cpuEvaluateTimeoutSeconds"] as const;
export type F5BoundedCameraAuthority =
  | { readonly type: "F4_SOLVED" }
  | { readonly type: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string };
export interface F5BoundedTrainRequest {
  readonly recipeId: typeof F5_BOUNDED_3DGS_V2_RECIPE_ID;
  readonly analyzerRevision: typeof F5_BOUNDED_ANALYZER_REVISION;
  readonly expectedOutputNameCount: typeof GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT;
  readonly cameraAuthority: F5BoundedCameraAuthority;
  readonly datasetSha256: string; readonly trainingSha256: string;
  readonly qualificationAdmissionSha256?: string;
  readonly policy: GaussianTrainPolicyV2;
  readonly resources: typeof F5_BOUNDED_RESOURCE_ENVELOPE;
}
function parseFrozenV2Policy(value: unknown): GaussianTrainPolicyV2 {
  const policy = parseGaussianTrainV2(value) as unknown as GaussianTrainPolicyV2;
  if (policy.iterations !== F5_BOUNDED_3DGS_V2_POLICY.iterations) throw new SpatialContractError("v2 recipe iterations must be 7000.");
  if (policy.initialGaussians !== F5_BOUNDED_3DGS_V2_POLICY.initialGaussians) throw new SpatialContractError("v2 recipe initial Gaussian count must be 32768.");
  if (policy.maxGaussians !== F5_BOUNDED_3DGS_V2_POLICY.maxGaussians) throw new SpatialContractError("v2 recipe max Gaussian count must be 131072.");
  if (policy.checkpointEvery !== F5_BOUNDED_3DGS_V2_POLICY.checkpointEvery) throw new SpatialContractError("v2 recipe checkpoint interval must be 2000.");
  if (policy.shDegree !== 0) throw new SpatialContractError("v2 recipe is SH0 only.");
  if (policy.densification !== F5_BOUNDED_3DGS_V2_POLICY.densification) throw new SpatialContractError("Unknown topology policy.");
  if (policy.initialization !== F5_BOUNDED_3DGS_V2_POLICY.initialization) throw new SpatialContractError("Unknown initialization.");
  if (policy.loss !== F5_BOUNDED_3DGS_V2_POLICY.loss) throw new SpatialContractError("Unknown loss.");
  if (policy.optimizer !== F5_BOUNDED_3DGS_V2_POLICY.optimizer) throw new SpatialContractError("Unknown optimizer.");
  return policy;
}
function parseFrozenResources(value: unknown): typeof F5_BOUNDED_RESOURCE_ENVELOPE {
  const r = spatialRecord(value, RESOURCE_ENVELOPE_KEYS);
  for (const key of RESOURCE_ENVELOPE_KEYS) {
    if (r[key] !== F5_BOUNDED_RESOURCE_ENVELOPE[key]) throw new SpatialContractError("v2 resource envelope differs from the frozen 8 GiB / 16 GiB / 1800 s / 32 MiB / 120 s contract.");
  }
  return structuredClone(r) as typeof F5_BOUNDED_RESOURCE_ENVELOPE;
}
/** Closed v2 training request lineage. Schema/contract only; no GPU execution. */
export function parseF5BoundedTrainRequest(value: unknown): F5BoundedTrainRequest {
  const peek = spatialRecord(value);
  const authorityType = peek.cameraAuthority && typeof peek.cameraAuthority === "object" && !Array.isArray(peek.cameraAuthority)
    ? (peek.cameraAuthority as Record<string, unknown>).type : undefined;
  if (authorityType === "IMPORTED_EXTERNAL" || authorityType === "HISTORICAL_TRANSFER") throw new SpatialContractError("This camera authority has no implemented admission path.");
  if (authorityType === "GENERATOR_GROUND_TRUTH") {
    const r = spatialRecord(value, TRAIN_REQUEST_GENERATOR_KEYS);
    if (r.recipeId !== F5_BOUNDED_3DGS_V2_RECIPE_ID) throw new SpatialContractError("Unknown recipe identity.");
    if (r.analyzerRevision !== F5_BOUNDED_ANALYZER_REVISION) throw new SpatialContractError("v2 analyzer revision must remain 1.");
    if (r.expectedOutputNameCount !== GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT) throw new SpatialContractError("v2 GPU train output-name count must remain 27.");
    spatialSha(r.datasetSha256); spatialSha(r.trainingSha256); spatialSha(r.qualificationAdmissionSha256);
    const authority = spatialRecord(r.cameraAuthority, ["type", "admissionId", "admissionSha256"]);
    if (authority.type !== "GENERATOR_GROUND_TRUTH") throw new SpatialContractError("Generator training requires generator ground-truth camera authority.");
    spatialUuid(authority.admissionId); spatialSha(authority.admissionSha256);
    if (authority.admissionSha256 !== r.qualificationAdmissionSha256) throw new SpatialContractError("Generator training admission digest differs from camera authority.");
    const policy = parseFrozenV2Policy(r.policy), resources = parseFrozenResources(r.resources);
    return structuredClone({ ...r, cameraAuthority: authority, policy, resources }) as F5BoundedTrainRequest;
  }
  if (authorityType === "F4_SOLVED") {
    if ("qualificationAdmissionSha256" in peek) throw new SpatialContractError("F4_SOLVED training cannot carry a qualification admission digest.");
    const r = spatialRecord(value, TRAIN_REQUEST_F4_KEYS);
    if (r.recipeId !== F5_BOUNDED_3DGS_V2_RECIPE_ID) throw new SpatialContractError("Unknown recipe identity.");
    if (r.analyzerRevision !== F5_BOUNDED_ANALYZER_REVISION) throw new SpatialContractError("v2 analyzer revision must remain 1.");
    if (r.expectedOutputNameCount !== GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT) throw new SpatialContractError("v2 GPU train output-name count must remain 27.");
    spatialSha(r.datasetSha256); spatialSha(r.trainingSha256);
    const authority = spatialRecord(r.cameraAuthority, ["type"]);
    if (authority.type !== "F4_SOLVED") throw new SpatialContractError("Production v2 training requires F4_SOLVED camera authority.");
    const policy = parseFrozenV2Policy(r.policy), resources = parseFrozenResources(r.resources);
    return structuredClone({ ...r, cameraAuthority: authority, policy, resources }) as F5BoundedTrainRequest;
  }
  throw new SpatialContractError("unsupported camera authority");
}

export function parseCapacityGaussianTrainPolicy(raw: unknown): ForensicJsonObject {
  const r = spatialRecord(raw, TRAIN_V3_KEYS);
  if (r.version !== GAUSSIAN_TRAIN_POLICY_V3) throw new SpatialContractError("Unsupported spatial policy version.");
  spatialNumber(r.seed, 0, 2147483647, true); spatialNumber(r.iterations, 1, 8000, true);
  spatialNumber(r.initialGaussians, 16, 65536, true);
  if (!isF5CapacityAllowlisted(r.maxGaussians)) throw new SpatialContractError("capacity maxGaussians is not on the characterization allowlist");
  if ((r.initialGaussians as number) > (r.maxGaussians as number)) throw new SpatialContractError("Initial Gaussian count exceeds the maximum.");
  spatialNumber(r.checkpointEvery, 1, r.iterations as number, true);
  if (Math.ceil((r.iterations as number) / (r.checkpointEvery as number)) > 4) throw new SpatialContractError("At most four checkpoints fit the bounded evidence manifest.");
  spatialNumber(r.shDegree, 0, 0, true);
  spatialChoice(r.densification, ["default-strategy-prospective-budget-v3"]);
  spatialChoice(r.initialization, ["train-ray-knn-v2"]);
  spatialChoice(r.loss, ["masked-l1-ssim-v2"]);
  spatialChoice(r.optimizer, ["adam-per-family-v2"]);
  const background = spatialArray(r.background, 3); if (background.length !== 3) throw new SpatialContractError("Train background requires RGB.");
  background.forEach(v => spatialNumber(v, 0, 1));
  return structuredClone(r) as ForensicJsonObject;
}

function parseFrozenCapacityPolicy(value: unknown): GaussianTrainPolicyV3 {
  const policy = parseCapacityGaussianTrainPolicy(value) as unknown as GaussianTrainPolicyV3;
  if (policy.iterations !== F5_CAPACITY_D2_V1_POLICY.iterations) throw new SpatialContractError("capacity recipe iterations must be 7000.");
  if (policy.initialGaussians !== F5_CAPACITY_D2_V1_POLICY.initialGaussians) throw new SpatialContractError("capacity recipe initial Gaussian count must be 32768.");
  if (policy.checkpointEvery !== F5_CAPACITY_D2_V1_POLICY.checkpointEvery) throw new SpatialContractError("capacity recipe checkpoint interval must be 2000.");
  if (policy.shDegree !== 0) throw new SpatialContractError("capacity recipe is SH0 only.");
  if (policy.seed !== 7) throw new SpatialContractError("capacity recipe seed must remain 7.");
  if (policy.densification !== F5_CAPACITY_D2_V1_POLICY.densification) throw new SpatialContractError("Unknown topology policy.");
  if (policy.initialization !== F5_CAPACITY_D2_V1_POLICY.initialization) throw new SpatialContractError("Unknown initialization.");
  if (policy.loss !== F5_CAPACITY_D2_V1_POLICY.loss) throw new SpatialContractError("Unknown loss.");
  if (policy.optimizer !== F5_CAPACITY_D2_V1_POLICY.optimizer) throw new SpatialContractError("Unknown optimizer.");
  if (!isF5CapacityAllowlisted(policy.maxGaussians)) throw new SpatialContractError("capacity maxGaussians is not on the characterization allowlist");
  return policy;
}

export interface F5CapacityTrainRequest {
  readonly recipeId: typeof F5_CAPACITY_D2_V1_RECIPE_ID;
  readonly analyzerRevision: typeof F5_BOUNDED_ANALYZER_REVISION;
  readonly expectedOutputNameCount: typeof GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT;
  readonly cameraAuthority: F5BoundedCameraAuthority;
  readonly datasetSha256: string; readonly trainingSha256: string;
  readonly qualificationAdmissionSha256?: string;
  readonly policy: GaussianTrainPolicyV3;
  readonly resources: typeof F5_BOUNDED_RESOURCE_ENVELOPE;
}

/** Closed f5-capacity-d2/v1 training request. Characterization only; no GPU execution. */
export function parseF5CapacityTrainRequest(value: unknown): F5CapacityTrainRequest {
  const peek = spatialRecord(value);
  const authorityType = peek.cameraAuthority && typeof peek.cameraAuthority === "object" && !Array.isArray(peek.cameraAuthority)
    ? (peek.cameraAuthority as Record<string, unknown>).type : undefined;
  if (authorityType === "IMPORTED_EXTERNAL" || authorityType === "HISTORICAL_TRANSFER") throw new SpatialContractError("This camera authority has no implemented admission path.");
  if (authorityType === "GENERATOR_GROUND_TRUTH") {
    const r = spatialRecord(value, TRAIN_REQUEST_GENERATOR_KEYS);
    if (r.recipeId !== F5_CAPACITY_D2_V1_RECIPE_ID) throw new SpatialContractError("Unknown characterization recipe.");
    if (r.analyzerRevision !== F5_BOUNDED_ANALYZER_REVISION) throw new SpatialContractError("capacity analyzer revision must remain 1.");
    if (r.expectedOutputNameCount !== GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT) throw new SpatialContractError("GPU train output-name count must remain 27.");
    spatialSha(r.datasetSha256); spatialSha(r.trainingSha256); spatialSha(r.qualificationAdmissionSha256);
    const authority = spatialRecord(r.cameraAuthority, ["type", "admissionId", "admissionSha256"]);
    if (authority.type !== "GENERATOR_GROUND_TRUTH") throw new SpatialContractError("Generator training requires generator ground-truth camera authority.");
    spatialUuid(authority.admissionId); spatialSha(authority.admissionSha256);
    if (authority.admissionSha256 !== r.qualificationAdmissionSha256) throw new SpatialContractError("Generator training admission digest differs from camera authority.");
    const policy = parseFrozenCapacityPolicy(r.policy), resources = parseFrozenResources(r.resources);
    return structuredClone({ ...r, cameraAuthority: authority, policy, resources }) as F5CapacityTrainRequest;
  }
  if (authorityType === "F4_SOLVED") {
    if ("qualificationAdmissionSha256" in peek) throw new SpatialContractError("F4_SOLVED training cannot carry a qualification admission digest.");
    const r = spatialRecord(value, TRAIN_REQUEST_F4_KEYS);
    if (r.recipeId !== F5_CAPACITY_D2_V1_RECIPE_ID) throw new SpatialContractError("Unknown characterization recipe.");
    if (r.analyzerRevision !== F5_BOUNDED_ANALYZER_REVISION) throw new SpatialContractError("capacity analyzer revision must remain 1.");
    if (r.expectedOutputNameCount !== GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT) throw new SpatialContractError("GPU train output-name count must remain 27.");
    spatialSha(r.datasetSha256); spatialSha(r.trainingSha256);
    const authority = spatialRecord(r.cameraAuthority, ["type"]);
    if (authority.type !== "F4_SOLVED") throw new SpatialContractError("Characterization training requires F4_SOLVED camera authority.");
    const policy = parseFrozenCapacityPolicy(r.policy), resources = parseFrozenResources(r.resources);
    return structuredClone({ ...r, cameraAuthority: authority, policy, resources }) as F5CapacityTrainRequest;
  }
  throw new SpatialContractError("unsupported camera authority");
}
