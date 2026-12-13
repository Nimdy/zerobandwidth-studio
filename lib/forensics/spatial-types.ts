/** Solver-neutral spatial evidence DTOs. These parsers are browser safe and
 * perform no filesystem or network access. Binary tensors remain separate,
 * hash-bound artifacts; a scene prediction is never an observed image. */
import { cameraCenter, subtract3, type Mat3, type Vec3, type GeometryArtifact, type GeometryCamera, type GeometryJson } from "./geometry-types";
import { parseSpatialMask, parseSpatialParameters, parseCapacityGaussianTrainPolicy, isF5CapacityAllowlisted, PRODUCTION_MAX_GAUSSIANS, type SpatialDatasetPolicy, type SpatialMask } from "./spatial-parameters";

export const SPATIAL_SCOPE = "fixed-F4-camera-conditional-appearance-holdout" as const;
export const GENERATOR_SPATIAL_SCOPE = "generator-ground-truth-camera-conditional-appearance-holdout" as const;
export type SpatialClaimScope = typeof SPATIAL_SCOPE | typeof GENERATOR_SPATIAL_SCOPE;
export const SPATIAL_COORDINATES: GeometryArtifact["coordinateSystem"] = { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" };
export type SpatialSplit = "train" | "validation" | "held-out";
export interface SpatialCamera { readonly model: "PINHOLE"; readonly params: readonly [number, number, number, number]; readonly worldToCameraR: Mat3; readonly worldToCameraT: Vec3; readonly center: Vec3 }
export interface SpatialDatasetFrame { readonly frameId: string; readonly sourceIdentity: { readonly [key: string]: GeometryJson }; readonly camera: GeometryCamera; readonly split: SpatialSplit; readonly masks: readonly SpatialMask[] }
export interface SpatialDataset {
  readonly schema: "forensic-spatial-dataset/v1"; readonly sourceGeometrySha256: string; readonly sourceGeometryReceiptId: string;
  readonly coordinateSystem: GeometryArtifact["coordinateSystem"]; readonly scope: SpatialClaimScope; readonly policy: SpatialDatasetPolicy;
  readonly frames: readonly SpatialDatasetFrame[]; readonly excluded: readonly { readonly frameId: string; readonly reasons: readonly string[] }[];
  readonly cameraSupport: GeometryArtifact["support"]; readonly limitations: readonly string[];
}
export interface SpatialTrainingFrame {
  readonly frameId: string; readonly sourceEvidenceId: string; readonly nativeSha256: string; readonly displaySha256: string;
  readonly width: number; readonly height: number; readonly pts: string | null; readonly timeBaseNumerator: string | null; readonly timeBaseDenominator: string | null;
  readonly camera: SpatialCamera; readonly masks: readonly SpatialMask[];
}
export interface SpatialTraining {
  readonly schema: "forensic-spatial-training/v1"; readonly datasetSha256: string; readonly sourceGeometrySha256: string;
  readonly scope: SpatialClaimScope; readonly coordinateSystem: GeometryArtifact["coordinateSystem"]; readonly seed: number;
  readonly initialization: "train-camera-frustum-v1"; readonly frames: readonly SpatialTrainingFrame[]; readonly limitations: readonly string[];
}
export interface SpatialBlob { readonly basename: string; readonly sha256: string; readonly byteLength: number; readonly mediaType: string }
export interface SpatialTensor { readonly key: string; readonly dtype: "float32"; readonly shape: readonly number[] }
export interface GaussianState {
  readonly schema: "forensic-gaussian-state/v1"; readonly datasetSha256: string; readonly trainingSha256: string; readonly iteration: number;
  readonly coordinateSystem: GeometryArtifact["coordinateSystem"]; readonly count: number; readonly shDegree: 0;
  readonly covariance: "R diag(scales^2) R^T"; readonly quaternionOrder: "wxyz"; readonly colorDomain: "display-rgb-unit-range";
  readonly tensors: SpatialBlob; readonly preview: SpatialBlob; readonly localizationCellSize: number; readonly arrays: readonly SpatialTensor[]; readonly limitations: readonly string[];
}
export interface GaussianCheckpoint {
  readonly schema: "forensic-gaussian-checkpoint/v1"; readonly datasetSha256: string; readonly trainingSha256: string; readonly iteration: number;
  readonly stateSha256: string; readonly optimizer: "Adam"; readonly optimizerState: SpatialBlob; readonly rngState: SpatialBlob;
  readonly parentCheckpointSha256: string | null; readonly policy: { readonly [key: string]: GeometryJson }; readonly limitations: readonly string[];
}
export interface SpatialRenderView {
  readonly frameId: string | null; readonly split: SpatialSplit | "counterfactual"; readonly width: number; readonly height: number; readonly camera: SpatialCamera;
  readonly rgb: SpatialBlob; readonly layers: SpatialBlob;
}
export interface SpatialRender {
  readonly schema: "forensic-spatial-render/v1"; readonly datasetSha256: string; readonly stateSha256: string; readonly scope: SpatialClaimScope;
  readonly label: "reconstructed-synthesized-view"; readonly policy: { readonly [key: string]: GeometryJson };
  readonly renderer: { readonly name: "gsplat"; readonly version: string; readonly implementationSha256: string };
  readonly gaussianCount: number; readonly localizationCellSize: number; readonly views: readonly SpatialRenderView[]; readonly limitations: readonly string[];
}
export interface SpatialMetrics {
  readonly status: "measured" | "unavailable"; readonly reason: string | null; readonly pixelCount: number;
  readonly mse: number | null; readonly psnrDb: number | null; readonly perfect: boolean; readonly ssim: number | null; readonly ssimWindowCount: number;
  readonly mae: number | null; readonly p95Residual: number | null; readonly maxResidual: number | null; readonly highResidualFraction: number | null;
  readonly lumaMae: number | null; readonly chromaMae: number | null; readonly edgeMae: number | null; readonly edgeCount: number;
}
export interface SpatialDatasetCounts { readonly registered: number; readonly train: number; readonly validation: number; readonly heldOut: number; readonly rejected: number }
export interface SpatialEvaluation {
  readonly schema: "forensic-spatial-evaluation/v1"; readonly datasetSha256: string; readonly renderSha256: string; readonly stateSha256: string;
  readonly scope: SpatialClaimScope; readonly gaussianCount: number; readonly localizationCellSize: number; readonly datasetCounts: SpatialDatasetCounts; readonly policy: { readonly [key: string]: GeometryJson }; readonly metricDefinitions: { readonly [key: string]: GeometryJson };
  readonly views: readonly { readonly frameId: string; readonly split: SpatialSplit; readonly targetSha256: string; readonly predictionSha256: string;
    readonly width: number; readonly height: number; readonly metrics: { readonly unmasked: SpatialMetrics; readonly included: SpatialMetrics; readonly excluded: SpatialMetrics };
    readonly regions: readonly { readonly id: string; readonly boundsPixels: readonly [number, number, number, number]; readonly unmasked: SpatialMetrics; readonly included: SpatialMetrics }[];
    readonly residual: SpatialBlob; readonly residualValues: SpatialBlob; readonly localization: SpatialBlob; readonly mask: SpatialBlob }[];
  readonly limitations: readonly string[];
}
export interface SceneConsistency {
  readonly schema: "forensic-scene-consistency/v1"; readonly datasetSha256: string; readonly evaluationSha256s: readonly string[]; readonly scope: SpatialClaimScope;
  readonly appearance: { readonly status: "measured" | "unknown"; readonly reasons: readonly string[] };
  readonly geometry: { readonly status: "conditional" | "unknown"; readonly reasons: readonly string[] };
  readonly cameras: { readonly status: "conditional" | "unknown"; readonly reasons: readonly string[] };
  readonly staticScene: { readonly status: "not-established" | "unknown"; readonly reasons: readonly string[] };
  readonly observations: { readonly [key: string]: GeometryJson };
  readonly limitations: readonly string[];
}

export class SpatialContractError extends Error { readonly status = 400; readonly code = "invalid-spatial-contract"; }
function bad(message: string): never { throw new SpatialContractError(`Invalid forensic spatial artifact: ${message}`); }
export function spatialRecord(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad("expected a plain object");
  const r = value as Record<string, unknown>;
  if (keys && Object.keys(r).sort().join("\0") !== [...keys].sort().join("\0")) bad("missing or unknown fields");
  return r;
}
export function spatialArray(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) bad("array exceeds declared bounds"); return value; }
export function spatialText(value: unknown, max = 4096): asserts value is string { if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) bad("invalid text"); }
export function spatialNumber(value: unknown, minimum = -1e15, maximum = 1e15, integral = false): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || Object.is(value, -0) || value < minimum || value > maximum || integral && !Number.isSafeInteger(value)) bad("non-finite or out-of-bounds number"); }
export function spatialChoice(value: unknown, values: readonly string[]): void { if (typeof value !== "string" || !values.includes(value)) bad("unsupported enum"); }
export function spatialSha(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) bad("invalid SHA-256"); }
export function spatialUuid(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) bad("invalid forensic identifier"); }
export function spatialFrameId(value: unknown): asserts value is string { spatialText(value, 40); spatialUuid(value.slice(0, 36)); if (!/^:(0|[1-9][0-9]{0,2})$/.test(value.slice(36)) || Number(value.slice(37)) > 255) bad("invalid exact source frame identity"); }
function strings(value: unknown, max = 256) { spatialArray(value, max).forEach(v => spatialText(v)); }
function vector(value: unknown, length = 3): number[] { const a = spatialArray(value, length); if (a.length !== length) bad("wrong vector size"); a.forEach(v => spatialNumber(v)); return a as number[]; }
function rational(value: unknown, positive = false) { if (typeof value !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(value) || value === "-0" || value.length > 40 || positive && BigInt(value) <= BigInt(0)) bad("invalid exact rational timestamp"); }
function finiteJson(value: unknown) { let count = 0; const visit = (v: unknown, depth = 0): void => {
  if (++count > 100000 || depth > 20) bad("JSON exceeds bounds");
  if (v === null || typeof v === "boolean") return;
  if (typeof v === "number") { spatialNumber(v); return; } if (typeof v === "string") { if (v.length > 16000) bad("text exceeds bounds"); return; }
  if (Array.isArray(v)) { v.forEach(x => visit(x, depth + 1)); return; }
  Object.entries(spatialRecord(v)).forEach(([k, x]) => { if (k.length > 200) bad("key exceeds bounds"); visit(x, depth + 1); });
}; visit(value); }
function coordinates(value: unknown) { const c = spatialRecord(value, Object.keys(SPATIAL_COORDINATES)); for (const [key, expected] of Object.entries(SPATIAL_COORDINATES)) if (c[key] !== expected) bad("unsupported coordinate convention"); }
function common(r: Record<string, unknown>, schema: string) { if (r.schema !== schema) bad("unsupported schema"); if ("scope" in r && r.scope !== SPATIAL_SCOPE && r.scope !== GENERATOR_SPATIAL_SCOPE) bad("unsupported claim scope"); if ("coordinateSystem" in r) coordinates(r.coordinateSystem); strings(r.limitations); }
function distinct(frames: readonly unknown[], key: (v: unknown) => unknown) { if (new Set(frames.map(key)).size !== frames.length) bad("duplicate identity"); }
export function parseSpatialCamera(value: unknown): SpatialCamera {
  const c = spatialRecord(value, ["model", "params", "worldToCameraR", "worldToCameraT", "center"]);
  if (c.model !== "PINHOLE") bad("V1 supports the qualified PINHOLE projection only"); const p = vector(c.params, 4); spatialNumber(p[0], Number.MIN_VALUE); spatialNumber(p[1], Number.MIN_VALUE);
  const rows = spatialArray(c.worldToCameraR, 3); if (rows.length !== 3) bad("wrong rotation dimensions"); rows.forEach(row => vector(row)); const r = rows as unknown as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(r[i].reduce((s, v, k) => s + v * r[j][k], 0) - Number(i === j)) > 1e-4) bad("rotation is not orthonormal");
  const determinant = r[0][0] * (r[1][1] * r[2][2] - r[1][2] * r[2][1]) - r[0][1] * (r[1][0] * r[2][2] - r[1][2] * r[2][0]) + r[0][2] * (r[1][0] * r[2][1] - r[1][1] * r[2][0]); if (Math.abs(determinant - 1) > 1e-4) bad("rotation changes handedness");
  vector(c.worldToCameraT); vector(c.center); const center = cameraCenter(r, c.worldToCameraT as Vec3);
  if (Math.hypot(...subtract3(center, c.center as Vec3)) > 1e-5 * Math.max(1, Math.hypot(...center))) bad("camera center disagrees with -R^T t");
  return structuredClone(value) as SpatialCamera;
}
export function spatialCameraFromGeometry(camera: GeometryCamera): SpatialCamera {
  return parseSpatialCamera({ model: camera.model, params: camera.params, worldToCameraR: camera.worldToCameraR, worldToCameraT: camera.worldToCameraT, center: camera.center });
}
export function parseSpatialBlob(value: unknown): SpatialBlob {
  const r = spatialRecord(value, ["basename", "sha256", "byteLength", "mediaType"]); spatialText(r.basename, 120);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(r.basename) || r.basename.includes("..")) bad("unsafe output basename");
  spatialSha(r.sha256); spatialNumber(r.byteLength, 1, 512 * 1024 ** 2, true); spatialText(r.mediaType, 120); return structuredClone(value) as SpatialBlob;
}
function support(value: unknown) {
  const s = spatialRecord(value, ["connectedComponents", "medianTriangulationAngleDegrees", "rotationOnly", "staticSceneSupport", "intrinsicsStable", "degeneracies"]);
  if (s.connectedComponents !== null) spatialNumber(s.connectedComponents, 0, 64, true); if (s.medianTriangulationAngleDegrees !== null) spatialNumber(s.medianTriangulationAngleDegrees, 0, 180);
  if (typeof s.rotationOnly !== "boolean" || s.intrinsicsStable !== null && typeof s.intrinsicsStable !== "boolean") bad("invalid camera support"); spatialChoice(s.staticSceneSupport, ["supported", "insufficient", "unknown"]); strings(s.degeneracies);
}
export function requireSpatialCameraSupport(value: GeometryArtifact["support"]): void {
  support(value);
  if (value.connectedComponents !== 1 || value.rotationOnly || value.staticSceneSupport !== "supported" || value.intrinsicsStable === false || value.degeneracies.length) bad("camera support is insufficient or ambiguous for spatial training");
}
function sourceIdentity(value: unknown) {
  const r = spatialRecord(value, ["id", "sourceEvidenceId", "receiptId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator", "nativeSha256", "displaySha256", "nativeArtifactId", "displayArtifactId", "width", "height", "bitDepth", "nativePixelFormat", "decoderBuild", "conversionPath", "displayConversion", "statistics", "inputOrder"]);
  spatialFrameId(r.id); [r.sourceEvidenceId, r.receiptId, r.nativeArtifactId, r.displayArtifactId].forEach(spatialUuid);
  [r.nativeSha256, r.displaySha256, r.decoderBuild].forEach(spatialSha); spatialNumber(r.streamIndex, 0, 1000, true); spatialNumber(r.decodedOrdinal, 0, 255, true);
  if (r.id !== `${r.receiptId}:${r.decodedOrdinal}`) bad("source frame identity differs from its receipt/ordinal");
  rational(r.pts); rational(r.timeBaseNumerator, true); rational(r.timeBaseDenominator, true); spatialNumber(r.width, 1, 16384, true); spatialNumber(r.height, 1, 16384, true); spatialNumber(r.bitDepth, 1, 64, true);
  spatialNumber(r.inputOrder, 0, 15, true); spatialText(r.nativePixelFormat, 80); finiteJson(r.conversionPath); finiteJson(r.displayConversion); finiteJson(spatialRecord(r.statistics));
}
export function parseSpatialDataset(value: unknown): SpatialDataset {
  const r = spatialRecord(value, ["schema", "sourceGeometrySha256", "sourceGeometryReceiptId", "coordinateSystem", "scope", "policy", "frames", "excluded", "cameraSupport", "limitations"]);
  common(r, "forensic-spatial-dataset/v1"); spatialSha(r.sourceGeometrySha256); spatialUuid(r.sourceGeometryReceiptId); const policy = parseSpatialParameters("spatial-dataset", r.policy);
  support(r.cameraSupport); requireSpatialCameraSupport(r.cameraSupport as GeometryArtifact["support"]);
  const frames = spatialArray(r.frames, 16); if (frames.length < 4) bad("dataset requires train and held-out views"); distinct(frames, f => spatialRecord(f).frameId);
  const splits: Record<string, string> = {}; for (const [key, name] of [["trainFrameIds", "train"], ["validationFrameIds", "validation"], ["heldOutFrameIds", "held-out"]]) for (const id of policy[key] as string[]) splits[id] = name;
  if (frames.length !== Object.keys(splits).length) bad("split coverage differs from dataset frames");
  const byteSplits = new Map<string, string>();
  for (const raw of frames) {
    const f = spatialRecord(raw, ["frameId", "sourceIdentity", "camera", "split", "masks"]); spatialFrameId(f.frameId); sourceIdentity(f.sourceIdentity); const identity = spatialRecord(f.sourceIdentity);
    if (identity.id !== f.frameId || splits[f.frameId] !== f.split) bad("frame differs from its frozen split identity");
    const c = spatialRecord(f.camera, ["model", "params", "intrinsicsSource", "worldToCameraR", "worldToCameraT", "center", "trackCount", "reprojectionRmsPx"]);
    spatialCameraFromGeometry(c as unknown as GeometryCamera); const intrinsics = spatialRecord(c.intrinsicsSource, ["status", "source", "uncertainty"]); spatialChoice(intrinsics.status, ["known", "estimated", "assumed"]); spatialText(intrinsics.source); spatialText(intrinsics.uncertainty); spatialNumber(c.trackCount, 0, 1e7, true); if (c.reprojectionRmsPx !== null) spatialNumber(c.reprojectionRmsPx, 0);
    spatialArray(f.masks, 64).forEach(parseSpatialMask);
    for (const key of ["nativeSha256", "displaySha256"]) { const hash = `${key}:${identity[key]}`, split = f.split as string; if (byteSplits.has(hash) && byteSplits.get(hash) !== split) bad("identical observation bytes cross the frozen split"); byteSplits.set(hash, split); }
  }
  const excluded = spatialArray(r.excluded, 16); distinct(excluded, f => spatialRecord(f).frameId);
  for (const raw of excluded) { const f = spatialRecord(raw, ["frameId", "reasons"]); spatialFrameId(f.frameId); strings(f.reasons); if (!(f.reasons as unknown[]).length || f.frameId in splits) bad("excluded frame lacks a reason or is also assigned"); }
  if (frames.length + excluded.length > 16) bad("dataset omits its bounded candidate set"); return structuredClone(value) as SpatialDataset;
}
export function parseSpatialTraining(value: unknown): SpatialTraining {
  const r = spatialRecord(value, ["schema", "datasetSha256", "sourceGeometrySha256", "scope", "coordinateSystem", "seed", "initialization", "frames", "limitations"]);
  common(r, "forensic-spatial-training/v1"); spatialSha(r.datasetSha256); spatialSha(r.sourceGeometrySha256); spatialNumber(r.seed, 0, 2147483647, true); if (r.initialization !== "train-camera-frustum-v1") bad("unsupported or potentially leaking initializer");
  const frames = spatialArray(r.frames, 15); if (frames.length < 3) bad("training requires at least three views"); distinct(frames, f => spatialRecord(f).frameId);
  for (const raw of frames) {
    const f = spatialRecord(raw, ["frameId", "sourceEvidenceId", "nativeSha256", "displaySha256", "width", "height", "pts", "timeBaseNumerator", "timeBaseDenominator", "camera", "masks"]);
    spatialFrameId(f.frameId); spatialUuid(f.sourceEvidenceId); spatialSha(f.nativeSha256); spatialSha(f.displaySha256); spatialNumber(f.width, 16, 1024, true); spatialNumber(f.height, 16, 1024, true);
    if ([f.pts, f.timeBaseNumerator, f.timeBaseDenominator].some(v => v === null)) { if (![f.pts, f.timeBaseNumerator, f.timeBaseDenominator].every(v => v === null)) bad("partial timestamp"); } else { rational(f.pts); rational(f.timeBaseNumerator, true); rational(f.timeBaseDenominator, true); }
    parseSpatialCamera(f.camera); spatialArray(f.masks, 64).forEach(parseSpatialMask);
  }
  return structuredClone(value) as SpatialTraining;
}
export function parseGaussianState(value: unknown): GaussianState {
  const r = spatialRecord(value, ["schema", "datasetSha256", "trainingSha256", "iteration", "coordinateSystem", "count", "shDegree", "covariance", "quaternionOrder", "colorDomain", "tensors", "preview", "localizationCellSize", "arrays", "limitations"]);
  common(r, "forensic-gaussian-state/v1"); spatialSha(r.datasetSha256); spatialSha(r.trainingSha256); spatialNumber(r.iteration, 1, 5000, true); spatialNumber(r.count, 16, 65536, true);
  if (r.shDegree !== 0 || r.covariance !== "R diag(scales^2) R^T" || r.quaternionOrder !== "wxyz" || r.colorDomain !== "display-rgb-unit-range") bad("unsupported Gaussian parameter convention");
  parseSpatialBlob(r.tensors); parseSpatialBlob(r.preview); spatialNumber(r.localizationCellSize, Number.MIN_VALUE);
  const arrays = spatialArray(r.arrays, 5), expected: Record<string, number[]> = { positions: [r.count as number, 3], scales: [r.count as number, 3], rotations: [r.count as number, 4], opacities: [r.count as number], colors: [r.count as number, 3] };
  if (arrays.length !== 5) bad("Gaussian tensor columns missing"); distinct(arrays, a => spatialRecord(a).key);
  for (const raw of arrays) { const a = spatialRecord(raw, ["key", "dtype", "shape"]); if (a.dtype !== "float32" || typeof a.key !== "string" || !(a.key in expected) || JSON.stringify(a.shape) !== JSON.stringify(expected[a.key])) bad("Gaussian tensor descriptor shape differs"); }
  return structuredClone(value) as GaussianState;
}
export function parseGaussianCheckpoint(value: unknown): GaussianCheckpoint {
  const r = spatialRecord(value, ["schema", "datasetSha256", "trainingSha256", "iteration", "stateSha256", "optimizer", "optimizerState", "rngState", "parentCheckpointSha256", "policy", "limitations"]);
  common(r, "forensic-gaussian-checkpoint/v1"); [r.datasetSha256, r.trainingSha256, r.stateSha256].forEach(spatialSha);
  const policy = parseSpatialParameters("gaussian-train", r.policy);
  spatialNumber(r.iteration, 1, policy.version === "gaussian-train-policy/v1" ? 5000 : 8000, true);
  if (r.optimizer !== "Adam") bad("unsupported optimizer checkpoint"); parseSpatialBlob(r.optimizerState); parseSpatialBlob(r.rngState); if (r.parentCheckpointSha256 !== null) spatialSha(r.parentCheckpointSha256);
  return structuredClone(value) as GaussianCheckpoint;
}
export function parseSpatialRender(value: unknown): SpatialRender {
  const r = spatialRecord(value, ["schema", "datasetSha256", "stateSha256", "scope", "label", "policy", "renderer", "gaussianCount", "localizationCellSize", "views", "limitations"]);
  common(r, "forensic-spatial-render/v1"); spatialSha(r.datasetSha256); spatialSha(r.stateSha256); if (r.label !== "reconstructed-synthesized-view") bad("prediction must retain synthesized-view label");
  const policy = parseSpatialParameters("spatial-render", r.policy); const renderer = spatialRecord(r.renderer, ["name", "version", "implementationSha256"]); if (renderer.name !== "gsplat") bad("unsupported renderer"); spatialText(renderer.version, 100); spatialSha(renderer.implementationSha256); spatialNumber(r.localizationCellSize, Number.MIN_VALUE); spatialNumber(r.gaussianCount, 16, 65536, true);
  const views = spatialArray(r.views, 6); if (!views.length) bad("render has no views"); distinct(views, v => spatialRecord(v).frameId);
  for (const raw of views) {
    const v = spatialRecord(raw, ["frameId", "split", "width", "height", "camera", "rgb", "layers"]);
    if (v.frameId !== null) spatialFrameId(v.frameId); spatialChoice(v.split, ["train", "validation", "held-out", "counterfactual"]);
    if ((v.frameId === null) !== (v.split === "counterfactual") || v.split !== policy.mode) bad("render rewrote observed/counterfactual identity");
    spatialNumber(v.width, 16, 1024, true); spatialNumber(v.height, 16, 1024, true); parseSpatialCamera(v.camera); parseSpatialBlob(v.rgb); parseSpatialBlob(v.layers);
  }
  if (policy.mode === "counterfactual" ? views.length !== 1 : JSON.stringify(views.map(v => spatialRecord(v).frameId)) !== JSON.stringify(policy.frameIds)) bad("render omitted or reordered requested views");
  return structuredClone(value) as SpatialRender;
}
function metrics(value: unknown, maximumPixels: number): SpatialMetrics {
  const r = spatialRecord(value, ["status", "reason", "pixelCount", "mse", "psnrDb", "perfect", "ssim", "ssimWindowCount", "mae", "p95Residual", "maxResidual", "highResidualFraction", "lumaMae", "chromaMae", "edgeMae", "edgeCount"]);
  spatialChoice(r.status, ["measured", "unavailable"]); spatialNumber(r.pixelCount, 0, maximumPixels, true); spatialNumber(r.ssimWindowCount, 0, maximumPixels, true); spatialNumber(r.edgeCount, 0, 2 * maximumPixels, true); if (typeof r.perfect !== "boolean") bad("invalid perfect-match state");
  for (const key of ["mse", "mae", "p95Residual", "maxResidual", "highResidualFraction", "lumaMae", "chromaMae"]) if (r[key] !== null) spatialNumber(r[key], 0, 1);
  if (r.edgeMae !== null) spatialNumber(r.edgeMae, 0, 2); if (r.ssim !== null) spatialNumber(r.ssim, -1, 1); if (r.psnrDb !== null) spatialNumber(r.psnrDb, 0, 1000);
  if (r.pixelCount === 0) { if (r.status !== "unavailable" || r.perfect || r.ssimWindowCount !== 0 || r.edgeCount !== 0 || ["mse", "psnrDb", "ssim", "mae", "p95Residual", "maxResidual", "highResidualFraction", "lumaMae", "chromaMae", "edgeMae"].some(k => r[k] !== null)) bad("empty metric region claims measured support"); spatialText(r.reason); }
  else {
    if (r.status !== "measured" || r.reason !== null || ["mse", "mae", "p95Residual", "maxResidual", "highResidualFraction", "lumaMae", "chromaMae"].some(k => r[k] === null)) bad("measured region lacks statistics");
    if (r.perfect !== (r.mse === 0) || (r.psnrDb === null) !== r.perfect || (r.ssim === null) !== (r.ssimWindowCount === 0) || (r.edgeMae === null) !== (r.edgeCount === 0)) bad("metric availability is contradictory");
    if (r.mse !== 0 && Math.abs((r.psnrDb as number) + 10 * Math.log10(r.mse as number)) > 1e-6) bad("PSNR differs from recorded MSE");
  }
  return r as unknown as SpatialMetrics;
}
export function parseSpatialEvaluation(value: unknown): SpatialEvaluation {
  const r = spatialRecord(value, ["schema", "datasetSha256", "renderSha256", "stateSha256", "scope", "gaussianCount", "localizationCellSize", "datasetCounts", "policy", "metricDefinitions", "views", "limitations"]);
  common(r, "forensic-spatial-evaluation/v1"); [r.datasetSha256, r.renderSha256, r.stateSha256].forEach(spatialSha); const evalPolicy = parseSpatialParameters("spatial-evaluate", r.policy); if (evalPolicy.version !== "spatial-evaluation-policy/v1") bad("v1 evaluation cannot bind a v2 metric policy"); spatialNumber(r.gaussianCount, 16, 65536, true); spatialNumber(r.localizationCellSize, Number.MIN_VALUE); parseSpatialDatasetCounts(r.datasetCounts); finiteJson(spatialRecord(r.metricDefinitions)); if (!sameJson(r.metricDefinitions, SPATIAL_METRIC_SPEC)) bad("metric definition differs from its frozen version");
  const views = spatialArray(r.views, 6); if (!views.length) bad("evaluation has no views"); distinct(views, v => spatialRecord(v).frameId);
  for (const raw of views) {
    const v = spatialRecord(raw, ["frameId", "split", "targetSha256", "predictionSha256", "width", "height", "metrics", "regions", "residual", "residualValues", "localization", "mask"]);
    spatialFrameId(v.frameId); spatialChoice(v.split, ["train", "validation", "held-out"]); spatialSha(v.targetSha256); spatialSha(v.predictionSha256); spatialNumber(v.width, 16, 1024, true); spatialNumber(v.height, 16, 1024, true);
    const count = v.width * v.height, m = spatialRecord(v.metrics, ["unmasked", "included", "excluded"]), all = metrics(m.unmasked, count), included = metrics(m.included, count), excluded = metrics(m.excluded, count);
    if (all.pixelCount !== count || included.pixelCount + excluded.pixelCount !== count) bad("evaluation pixel coverage differs from image geometry");
    const regions = spatialArray(v.regions, 16); if (regions.length !== 16) bad("evaluation silently omitted regions");
    for (let i = 0; i < 16; i++) {
      const region = spatialRecord(regions[i], ["id", "boundsPixels", "unmasked", "included"]), ix = i % 4, iy = Math.floor(i / 4), x = Math.floor(ix * v.width / 4), y = Math.floor(iy * v.height / 4), w = Math.floor((ix + 1) * v.width / 4) - x, h = Math.floor((iy + 1) * v.height / 4) - y;
      if (region.id !== `${ix}:${iy}` || JSON.stringify(region.boundsPixels) !== JSON.stringify([x, y, w, h])) bad("evaluation region coverage/order changed");
      if (metrics(region.unmasked, w * h).pixelCount !== w * h) bad("region lacks full unmasked measurement"); metrics(region.included, w * h);
    }
    for (const k of ["residual", "residualValues", "localization", "mask"]) parseSpatialBlob(v[k]);
  }
  return structuredClone(value) as SpatialEvaluation;
}
export function parseSceneConsistency(value: unknown): SceneConsistency {
  const r = spatialRecord(value, ["schema", "datasetSha256", "evaluationSha256s", "scope", "appearance", "geometry", "cameras", "staticScene", "observations", "limitations"]);
  common(r, "forensic-scene-consistency/v1"); spatialSha(r.datasetSha256); const hashes = spatialArray(r.evaluationSha256s, 8); if (!hashes.length) bad("consistency needs evaluation evidence"); hashes.forEach(spatialSha); distinct(hashes, v => v);
  for (const [key, choices] of [["appearance", ["measured", "unknown"]], ["geometry", ["conditional", "unknown"]], ["cameras", ["conditional", "unknown"]], ["staticScene", ["not-established", "unknown"]]] as const) { const axis = spatialRecord(r[key], ["status", "reasons"]); spatialChoice(axis.status, choices); strings(axis.reasons); if (!(axis.reasons as unknown[]).length) bad("consistency axis needs its evidence scope"); }
  finiteJson(spatialRecord(r.observations));
  return structuredClone(value) as SceneConsistency;
}

export function parseSpatialDatasetCounts(value: unknown): SpatialDatasetCounts {
  const r = spatialRecord(value, ["registered", "train", "validation", "heldOut", "rejected"]);
  for (const value of Object.values(r)) spatialNumber(value, 0, 16, true);
  if (r.registered !== (r.train as number) + (r.validation as number) + (r.heldOut as number) || (r.registered as number) + (r.rejected as number) > 16) bad("dataset counts disagree");
  return r as unknown as SpatialDatasetCounts;
}
export interface SpatialHistory {
  readonly schema: "forensic-spatial-history/v1"; readonly datasetSha256: string; readonly trainingSha256: string;
  readonly policy: { readonly [key: string]: GeometryJson }; readonly reference: { readonly [key: string]: GeometryJson }; readonly initialization: { readonly [key: string]: GeometryJson };
  readonly optimizer: { readonly [key: string]: GeometryJson }; readonly loss: { readonly [key: string]: GeometryJson };
  readonly iterations: readonly { readonly iteration: number; readonly frameId: string; readonly loss: number; readonly gaussianCount: number; readonly elapsedSeconds: number }[];
  readonly densityHistory: readonly { readonly iteration: 0; readonly count: number; readonly cloned: 0; readonly split: 0; readonly pruned: 0; readonly reason: "disabled-v1" }[];
  readonly checkpoints: readonly SpatialBlob[]; readonly finalStateSha256: string;
  readonly determinism: { readonly [key: string]: GeometryJson }; readonly resources: { readonly [key: string]: GeometryJson }; readonly limitations: readonly string[];
}
export function parseSpatialHistory(value: unknown): SpatialHistory {
  const r = spatialRecord(value, ["schema", "datasetSha256", "trainingSha256", "policy", "reference", "initialization", "optimizer", "loss", "iterations", "densityHistory", "checkpoints", "finalStateSha256", "determinism", "resources", "limitations"]);
  common(r, "forensic-spatial-history/v1"); [r.datasetSha256, r.trainingSha256, r.finalStateSha256].forEach(spatialSha); const policy = parseSpatialParameters("gaussian-train", r.policy);
  if (policy.version !== "gaussian-train-policy/v1") bad("v1 history cannot bind a v2 training policy");
  for (const key of ["reference", "initialization", "optimizer", "loss", "determinism", "resources"]) finiteJson(spatialRecord(r[key]));
  const initialization = spatialRecord(r.initialization, ["method", "seed", "initialStateSha256", "frameOrder", "depthPolicy", "depthBoundsByFrame", "maskedPixelsExcluded"]);
  if (initialization.method !== "train-camera-frustum-v1") bad("unapproved initializer"); spatialNumber(initialization.seed, 0, 2147483647, true); spatialSha(initialization.initialStateSha256); spatialArray(initialization.frameOrder, 15).forEach(spatialFrameId);
  const iterations = spatialArray(r.iterations, 5000); if (iterations.length !== policy.iterations) bad("training history omits iterations");
  for (const [i, raw] of iterations.entries()) { const row = spatialRecord(raw, ["iteration", "frameId", "loss", "gaussianCount", "elapsedSeconds"]); if (row.iteration !== i + 1) bad("training history iteration order changed"); spatialFrameId(row.frameId); spatialNumber(row.loss, 0, 1); spatialNumber(row.gaussianCount, 16, policy.maxGaussians as number, true); spatialNumber(row.elapsedSeconds, 0, 3600); }
  const density = spatialArray(r.densityHistory, 1); if (density.length !== 1) bad("fixed density policy missing"); const d = spatialRecord(density[0], ["iteration", "count", "cloned", "split", "pruned", "reason"]);
  if (d.iteration !== 0 || d.count !== policy.initialGaussians || d.cloned !== 0 || d.split !== 0 || d.pruned !== 0 || d.reason !== "disabled-v1") bad("density history differs from disabled policy");
  const checkpoints = spatialArray(r.checkpoints, 4); if (checkpoints.length !== Math.ceil((policy.iterations as number) / (policy.checkpointEvery as number))) bad("history omits checkpoints"); checkpoints.forEach(parseSpatialBlob);
  return structuredClone(value) as SpatialHistory;
}
/** Versioned metric definition, not a score selected after seeing a result. */
export const SPATIAL_METRIC_SPEC = {
  version: "rgb-unit-range-v1", domain: "exact decoded display RGB, uint8 divided by255; encoded values, not linear radiance",
  psnr: { range: 1, channels: "RGB pooled MSE", zeroMse: "psnrDb=null, perfect=true; positive infinity is not a JSON number" },
  ssim: { window: 11, sigma: 1.5, K1: 0.01, K2: 0.03, moments: "population", channels: "mean of RGB channels", boundary: "valid; no padding", scale: "original resolution; no downsampling", mask: "only windows wholly inside included pixels" },
  luma: { weights: [0.2126, 0.7152, 0.0722], domain: "weighted encoded RGB, not physical luminance" },
  chroma: { components: ["(B-Y)/1.8556", "(R-Y)/1.5748"], aggregation: "mean absolute component difference" },
  edge: { operator: "forward differences in x/y of encoded luma", aggregation: "mean absolute difference of signed gradients", mask: "both endpoints included" },
  highResidualThreshold: 0.1, lowCoverageAlphaThreshold: 0.5, regions: "4x4 image grid; every region retained, including empty masked regions",
  maskRasterization: "pixel centers at (x+.5)/width,(y+.5)/height; half-open normalized rectangles",
} as const;
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>; return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every(k => Object.prototype.hasOwnProperty.call(y, k) && sameJson(x[k], y[k]));
}

const STATE_V1_KEYS = ["schema", "datasetSha256", "trainingSha256", "iteration", "coordinateSystem", "count", "shDegree", "covariance", "quaternionOrder", "colorDomain", "tensors", "preview", "localizationCellSize", "arrays", "limitations"] as const;
const RASTER_CONTRACT_KEYS = ["near", "far", "shDegree", "background", "policyVersion"] as const;
const HISTORY_V2_KEYS = ["schema", "datasetSha256", "trainingSha256", "policy", "reference", "initialization", "optimizer", "loss", "iterations", "densityHistory", "checkpoints", "finalStateSha256", "determinism", "resources", "growFrozenAt", "pruneFrozenAt", "limitations"] as const;
const HISTORY_V3_KEYS = HISTORY_V2_KEYS;
const HISTORY_V2_INIT_KEYS = ["method", "seed", "initialStateSha256", "frameOrder", "depthPolicy", "depthBoundsByFrame", "maskedPixelsExcluded", "knnK", "sceneScale", "focus", "baseline"] as const;
const DENSITY_V2_REASONS = ["refine-v2", "opacity-reset-v2", "grow-frozen-v2", "prune-only-v2"] as const;
const DENSITY_V3_REASONS = ["refine-v3", "refine-budgeted-v3", "opacity-reset-v3", "grow-frozen-v3", "prune-only-v3"] as const;
const DENSITY_V3_KEYS = ["iteration", "count", "cloned", "split", "pruned", "growFrozen", "reason", "plannedDupli", "plannedSplit", "admittedDupli", "admittedSplit", "remainingBefore", "budgeted", "runawayPlanned"] as const;
const DENSITY_V3_KEYS_RUNAWAY = [...DENSITY_V3_KEYS, "runawayCode"] as const;
const RESOURCE_ENVELOPE_KEYS = ["deviceMemoryBudgetBytes", "ramBytes", "timeoutSeconds", "maxFileBytes", "cpuEvaluateTimeoutSeconds"] as const;

export interface GaussianRasterContract {
  readonly near: 0.01; readonly far: 1e10; readonly shDegree: 0;
  readonly background: readonly [number, number, number];
  readonly policyVersion: "gaussian-train-policy/v2" | "gaussian-train-policy/v3";
}
export interface GaussianStateV2 extends Omit<GaussianState, "schema"> {
  readonly schema: "forensic-gaussian-state/v2";
  readonly rasterContract: GaussianRasterContract;
}
export interface SpatialHistoryV2 {
  readonly schema: "forensic-spatial-history/v2"; readonly datasetSha256: string; readonly trainingSha256: string;
  readonly policy: { readonly [key: string]: GeometryJson }; readonly reference: { readonly [key: string]: GeometryJson };
  readonly initialization: { readonly [key: string]: GeometryJson };
  readonly optimizer: { readonly [key: string]: GeometryJson }; readonly loss: { readonly [key: string]: GeometryJson };
  readonly iterations: readonly { readonly iteration: number; readonly frameId: string; readonly loss: number; readonly gaussianCount: number; readonly elapsedSeconds: number }[];
  readonly densityHistory: readonly { readonly iteration: number; readonly count: number; readonly cloned: number; readonly split: number; readonly pruned: number; readonly growFrozen: boolean; readonly reason: (typeof DENSITY_V2_REASONS)[number] }[];
  readonly checkpoints: readonly SpatialBlob[]; readonly finalStateSha256: string;
  readonly determinism: { readonly [key: string]: GeometryJson }; readonly resources: { readonly [key: string]: GeometryJson };
  readonly growFrozenAt: number | null; readonly pruneFrozenAt: number | null; readonly limitations: readonly string[];
}
export interface SpatialHistoryV3 extends Omit<SpatialHistoryV2, "schema" | "densityHistory"> {
  readonly schema: "forensic-spatial-history/v3";
  readonly densityHistory: readonly {
    readonly iteration: number; readonly count: number; readonly cloned: number; readonly split: number; readonly pruned: number;
    readonly growFrozen: boolean; readonly reason: (typeof DENSITY_V3_REASONS)[number];
    readonly plannedDupli: number; readonly plannedSplit: number; readonly admittedDupli: number; readonly admittedSplit: number;
    readonly remainingBefore: number; readonly budgeted: boolean; readonly runawayPlanned: boolean; readonly runawayCode?: string;
  }[];
}
export interface SpatialRenderV2 extends Omit<SpatialRender, "schema"> {
  readonly schema: "forensic-spatial-render/v2";
  readonly rasterContract: GaussianRasterContract;
}
export interface SpatialEvaluationV2 extends Omit<SpatialEvaluation, "schema" | "views"> {
  readonly schema: "forensic-spatial-evaluation/v2";
  readonly geometryMetrics: { readonly [key: string]: GeometryJson };
  readonly views: readonly (SpatialEvaluation["views"][number] & { readonly coverageClass: "in-hull" | "near-hull" | "extra-arc" | "insufficient" })[];
}
export interface SpatialCoverageV2 {
  readonly schema: "forensic-spatial-coverage/v2";
  readonly sceneScale: number; readonly baseline: number; readonly focus: readonly [number, number, number];
  readonly pcaSingularValues: readonly number[]; readonly trainHull: readonly (readonly [number, number])[];
  readonly elevationDiversity: number;
  readonly perFrame: readonly { readonly frameId: string; readonly split: SpatialSplit; readonly coverageClass: "in-hull" | "near-hull" | "extra-arc" | "insufficient"; readonly dHullOverB: number; readonly minAngleDegToTrain: number }[];
  readonly limitations: readonly string[];
}
export interface SpatialInstrumentFindingV2 {
  readonly schema: "forensic-spatial-instrument-finding/v2";
  readonly datasetSha256: string; readonly evaluationSha256s: readonly string[];
  readonly recipeId: "f5-bounded-3dgs/v2";
  readonly authenticity: { readonly status: "ineligible"; readonly reason: string };
  readonly forensicClaimEligibility: { readonly status: "ineligible" };
  readonly geometryValidity: { readonly status: "valid" | "conditional" | "invalid" | "abstain"; readonly field: "surfaces" | "needles" | "unknown"; readonly reasons: readonly string[] };
  readonly photometricValidity: { readonly status: "valid" | "conditional" | "invalid" | "abstain"; readonly aggregate: string; readonly reasons: readonly string[] };
  readonly coverage: { readonly [key: string]: GeometryJson };
  readonly staticScene: { readonly status: "not-established"; readonly reasons: readonly string[] };
  readonly cameras: { readonly status: "conditional"; readonly authorityType: "F4_SOLVED" | "GENERATOR_GROUND_TRUTH" };
  readonly limitations: readonly string[];
}

function rgb01(value: unknown): [number, number, number] {
  const background = spatialArray(value, 3); if (background.length !== 3) bad("background requires RGB");
  background.forEach(v => spatialNumber(v, 0, 1)); return background as [number, number, number];
}
export function parseGaussianRasterContract(value: unknown): GaussianRasterContract {
  const r = spatialRecord(value, RASTER_CONTRACT_KEYS);
  if (r.near !== 0.01 || r.far !== 1e10 || r.shDegree !== 0) bad("unsupported raster contract");
  spatialChoice(r.policyVersion, ["gaussian-train-policy/v2", "gaussian-train-policy/v3"]);
  rgb01(r.background); return structuredClone(value) as GaussianRasterContract;
}
function parseGaussianArrays(r: Record<string, unknown>, count: number): void {
  parseSpatialBlob(r.tensors); parseSpatialBlob(r.preview); spatialNumber(r.localizationCellSize, Number.MIN_VALUE);
  const arrays = spatialArray(r.arrays, 5), expected: Record<string, number[]> = { positions: [count, 3], scales: [count, 3], rotations: [count, 4], opacities: [count], colors: [count, 3] };
  if (arrays.length !== 5) bad("Gaussian tensor columns missing"); distinct(arrays, a => spatialRecord(a).key);
  for (const raw of arrays) { const a = spatialRecord(raw, ["key", "dtype", "shape"]); if (a.dtype !== "float32" || typeof a.key !== "string" || !(a.key in expected) || JSON.stringify(a.shape) !== JSON.stringify(expected[a.key])) bad("Gaussian tensor descriptor shape differs"); }
}
export function parseGaussianStateV2(value: unknown, maxCount = PRODUCTION_MAX_GAUSSIANS): GaussianStateV2 {
  if (maxCount !== PRODUCTION_MAX_GAUSSIANS && !isF5CapacityAllowlisted(maxCount)) bad("capacity maxGaussians is not on the characterization allowlist");
  const r = spatialRecord(value, [...STATE_V1_KEYS, "rasterContract"]);
  common(r, "forensic-gaussian-state/v2"); spatialSha(r.datasetSha256); spatialSha(r.trainingSha256);
  spatialNumber(r.iteration, 1, 8000, true); spatialNumber(r.count, 16, maxCount, true);
  if (r.shDegree !== 0 || r.covariance !== "R diag(scales^2) R^T" || r.quaternionOrder !== "wxyz" || r.colorDomain !== "display-rgb-unit-range") bad("unsupported Gaussian parameter convention");
  parseGaussianArrays(r, r.count as number); parseGaussianRasterContract(r.rasterContract);
  return structuredClone(value) as GaussianStateV2;
}
export function parseGaussianStateCapacity(value: unknown, admittedCap: number): GaussianStateV2 {
  if (!isF5CapacityAllowlisted(admittedCap)) bad("capacity maxGaussians is not on the characterization allowlist");
  return parseGaussianStateV2(value, admittedCap);
}
export function parseGaussianStateArtifact(value: unknown): GaussianState | GaussianStateV2 {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-gaussian-state/v1") return parseGaussianState(value);
  if (peek.schema === "forensic-gaussian-state/v2") return parseGaussianStateV2(value);
  bad("unsupported schema");
}
export function parseF5BoundedResourceEnvelope(value: unknown): Record<string, number> {
  const r = spatialRecord(value, RESOURCE_ENVELOPE_KEYS);
  if (r.deviceMemoryBudgetBytes !== 8589934592 || r.ramBytes !== 17179869184 || r.timeoutSeconds !== 1800 || r.maxFileBytes !== 32 * 1024 ** 2 || r.cpuEvaluateTimeoutSeconds !== 120) bad("v2 resource envelope differs from the frozen 8 GiB / 16 GiB / 1800 s / 32 MiB / 120 s contract");
  for (const key of RESOURCE_ENVELOPE_KEYS) spatialNumber(r[key], 0, 1e16, true);
  return r as Record<string, number>;
}
export function parseSpatialHistoryV2(value: unknown): SpatialHistoryV2 {
  const r = spatialRecord(value, HISTORY_V2_KEYS);
  common(r, "forensic-spatial-history/v2"); [r.datasetSha256, r.trainingSha256, r.finalStateSha256].forEach(spatialSha);
  const policy = parseSpatialParameters("gaussian-train", r.policy);
  if (policy.version !== "gaussian-train-policy/v2") bad("v2 history must bind gaussian-train-policy/v2");
  for (const key of ["reference", "optimizer", "loss", "determinism"]) finiteJson(spatialRecord(r[key]));
  parseF5BoundedResourceEnvelope(r.resources);
  const reference = spatialRecord(r.reference); spatialText(reference.name, 100); spatialText(reference.version, 100); if ("implementationSha256" in reference) spatialSha(reference.implementationSha256);
  const initialization = spatialRecord(r.initialization, HISTORY_V2_INIT_KEYS);
  if (initialization.method !== "train-ray-knn-v2") bad("unapproved v2 initializer");
  spatialNumber(initialization.seed, 0, 2147483647, true); spatialSha(initialization.initialStateSha256);
  spatialArray(initialization.frameOrder, 15).forEach(spatialFrameId);
  finiteJson(initialization.depthPolicy); finiteJson(initialization.depthBoundsByFrame); spatialNumber(initialization.maskedPixelsExcluded, 0, 1e12, true);
  if (initialization.knnK !== 4) bad("v2 knnK must be 4"); spatialNumber(initialization.sceneScale, Number.MIN_VALUE); vector(initialization.focus); spatialNumber(initialization.baseline, 1e-8, 1e15); if ((initialization.baseline as number) <= 1e-8) bad("v2 baseline must be greater than 1e-8");
  const loss = spatialRecord(r.loss); if (loss.name !== "masked-l1-ssim-v2") bad("v2 history loss identity differs");
  const optimizer = spatialRecord(r.optimizer); if (optimizer.name !== "adam-per-family-v2") bad("v2 history optimizer identity differs");
  const iterations = spatialArray(r.iterations, 8000); if (iterations.length !== policy.iterations) bad("training history omits iterations");
  const seen = new Set<number>();
  for (const [i, raw] of iterations.entries()) {
    const row = spatialRecord(raw, ["iteration", "frameId", "loss", "gaussianCount", "elapsedSeconds"]);
    if (row.iteration !== i + 1 || seen.has(row.iteration as number)) bad("training history iteration order changed"); seen.add(row.iteration as number);
    spatialFrameId(row.frameId); spatialNumber(row.loss, 0, 1); spatialNumber(row.gaussianCount, 16, policy.maxGaussians as number, true); spatialNumber(row.elapsedSeconds, 0, 3600);
  }
  const density = spatialArray(r.densityHistory, 128); if (!density.length) bad("v2 density history missing");
  for (const raw of density) {
    const d = spatialRecord(raw, ["iteration", "count", "cloned", "split", "pruned", "growFrozen", "reason"]);
    spatialNumber(d.iteration, 1, policy.iterations as number, true); spatialNumber(d.count, 16, policy.maxGaussians as number, true);
    spatialNumber(d.cloned, 0, policy.maxGaussians as number, true); spatialNumber(d.split, 0, policy.maxGaussians as number, true); spatialNumber(d.pruned, 0, policy.maxGaussians as number, true);
    if (typeof d.growFrozen !== "boolean") bad("density growFrozen must be boolean"); spatialChoice(d.reason, DENSITY_V2_REASONS);
  }
  if (r.growFrozenAt !== null) spatialNumber(r.growFrozenAt, 1, policy.iterations as number, true);
  if (r.pruneFrozenAt !== null) spatialNumber(r.pruneFrozenAt, 1, policy.iterations as number, true);
  const checkpoints = spatialArray(r.checkpoints, 4); if (checkpoints.length !== Math.ceil((policy.iterations as number) / (policy.checkpointEvery as number))) bad("history omits checkpoints"); checkpoints.forEach(parseSpatialBlob);
  return structuredClone(value) as SpatialHistoryV2;
}
export function parseSpatialHistoryV3(value: unknown): SpatialHistoryV3 {
  const r = spatialRecord(value, HISTORY_V3_KEYS);
  common(r, "forensic-spatial-history/v3"); [r.datasetSha256, r.trainingSha256, r.finalStateSha256].forEach(spatialSha);
  const peekPolicy = spatialRecord(r.policy);
  const policy = typeof peekPolicy.maxGaussians === "number" && peekPolicy.maxGaussians > PRODUCTION_MAX_GAUSSIANS
    ? parseCapacityGaussianTrainPolicy(r.policy)
    : parseSpatialParameters("gaussian-train", r.policy);
  if (policy.version !== "gaussian-train-policy/v3") bad("v3 history must bind gaussian-train-policy/v3");
  for (const key of ["reference", "optimizer", "loss", "determinism"]) finiteJson(spatialRecord(r[key]));
  parseF5BoundedResourceEnvelope(r.resources);
  const reference = spatialRecord(r.reference); spatialText(reference.name, 100); spatialText(reference.version, 100); if ("implementationSha256" in reference) spatialSha(reference.implementationSha256);
  const initialization = spatialRecord(r.initialization, HISTORY_V2_INIT_KEYS);
  if (initialization.method !== "train-ray-knn-v2") bad("unapproved v3 initializer");
  spatialNumber(initialization.seed, 0, 2147483647, true); spatialSha(initialization.initialStateSha256);
  spatialArray(initialization.frameOrder, 15).forEach(spatialFrameId);
  finiteJson(initialization.depthPolicy); finiteJson(initialization.depthBoundsByFrame); spatialNumber(initialization.maskedPixelsExcluded, 0, 1e12, true);
  if (initialization.knnK !== 4) bad("v3 knnK must be 4"); spatialNumber(initialization.sceneScale, Number.MIN_VALUE); vector(initialization.focus); spatialNumber(initialization.baseline, 1e-8, 1e15); if ((initialization.baseline as number) <= 1e-8) bad("v3 baseline must be greater than 1e-8");
  const loss = spatialRecord(r.loss); if (loss.name !== "masked-l1-ssim-v2") bad("v3 history loss identity differs");
  const optimizer = spatialRecord(r.optimizer); if (optimizer.name !== "adam-per-family-v2") bad("v3 history optimizer identity differs");
  const iterations = spatialArray(r.iterations, 8000); if (iterations.length !== policy.iterations) bad("training history omits iterations");
  const seen = new Set<number>();
  for (const [i, raw] of iterations.entries()) {
    const row = spatialRecord(raw, ["iteration", "frameId", "loss", "gaussianCount", "elapsedSeconds"]);
    if (row.iteration !== i + 1 || seen.has(row.iteration as number)) bad("training history iteration order changed"); seen.add(row.iteration as number);
    spatialFrameId(row.frameId); spatialNumber(row.loss, 0, 1); spatialNumber(row.gaussianCount, 16, policy.maxGaussians as number, true); spatialNumber(row.elapsedSeconds, 0, 3600);
  }
  const density = spatialArray(r.densityHistory, 128); if (!density.length) bad("v3 density history missing");
  for (const raw of density) {
    const peek = spatialRecord(raw);
    const keys = "runawayCode" in peek ? DENSITY_V3_KEYS_RUNAWAY : DENSITY_V3_KEYS;
    const d = spatialRecord(raw, keys);
    spatialNumber(d.iteration, 1, policy.iterations as number, true); spatialNumber(d.count, 16, policy.maxGaussians as number, true);
    spatialNumber(d.cloned, 0, policy.maxGaussians as number, true); spatialNumber(d.split, 0, policy.maxGaussians as number, true); spatialNumber(d.pruned, 0, policy.maxGaussians as number, true);
    if (typeof d.growFrozen !== "boolean") bad("density growFrozen must be boolean"); spatialChoice(d.reason, DENSITY_V3_REASONS);
    spatialNumber(d.plannedDupli, 0, 1e12, true); spatialNumber(d.plannedSplit, 0, 1e12, true);
    spatialNumber(d.admittedDupli, 0, policy.maxGaussians as number, true); spatialNumber(d.admittedSplit, 0, policy.maxGaussians as number, true);
    spatialNumber(d.remainingBefore, 0, policy.maxGaussians as number, true);
    if (typeof d.budgeted !== "boolean") bad("density budgeted must be boolean");
    if (typeof d.runawayPlanned !== "boolean") bad("density runawayPlanned must be boolean");
    if (d.runawayPlanned) {
      if (d.runawayCode !== "gaussian-runaway-planned-budgeted") bad("runaway density row must record gaussian-runaway-planned-budgeted");
    } else if ("runawayCode" in d) bad("non-runaway density row cannot carry runawayCode");
  }
  if (r.growFrozenAt !== null) spatialNumber(r.growFrozenAt, 1, policy.iterations as number, true);
  if (r.pruneFrozenAt !== null) spatialNumber(r.pruneFrozenAt, 1, policy.iterations as number, true);
  const checkpoints = spatialArray(r.checkpoints, 4); if (checkpoints.length !== Math.ceil((policy.iterations as number) / (policy.checkpointEvery as number))) bad("history omits checkpoints"); checkpoints.forEach(parseSpatialBlob);
  return structuredClone(value) as SpatialHistoryV3;
}
export function parseSpatialHistoryArtifact(value: unknown): SpatialHistory | SpatialHistoryV2 | SpatialHistoryV3 {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-spatial-history/v1") return parseSpatialHistory(value);
  if (peek.schema === "forensic-spatial-history/v2") return parseSpatialHistoryV2(value);
  if (peek.schema === "forensic-spatial-history/v3") return parseSpatialHistoryV3(value);
  bad("unsupported schema");
}
export function parseSpatialRenderV2(value: unknown, maxCount = PRODUCTION_MAX_GAUSSIANS): SpatialRenderV2 {
  if (maxCount !== PRODUCTION_MAX_GAUSSIANS && !isF5CapacityAllowlisted(maxCount)) bad("capacity maxGaussians is not on the characterization allowlist");
  const r = spatialRecord(value, ["schema", "datasetSha256", "stateSha256", "scope", "label", "policy", "renderer", "gaussianCount", "localizationCellSize", "views", "limitations", "rasterContract"]);
  common(r, "forensic-spatial-render/v2"); spatialSha(r.datasetSha256); spatialSha(r.stateSha256); if (r.label !== "reconstructed-synthesized-view") bad("prediction must retain synthesized-view label");
  const policy = parseSpatialParameters("spatial-render", r.policy); const renderer = spatialRecord(r.renderer, ["name", "version", "implementationSha256"]); if (renderer.name !== "gsplat") bad("unsupported renderer"); spatialText(renderer.version, 100); spatialSha(renderer.implementationSha256); spatialNumber(r.localizationCellSize, Number.MIN_VALUE); spatialNumber(r.gaussianCount, 16, maxCount, true);
  const raster = parseGaussianRasterContract(r.rasterContract);
  if (!sameJson(policy.background, raster.background)) bad("render background differs from the frozen train raster contract");
  const views = spatialArray(r.views, 6); if (!views.length) bad("render has no views"); distinct(views, v => spatialRecord(v).frameId);
  for (const raw of views) {
    const v = spatialRecord(raw, ["frameId", "split", "width", "height", "camera", "rgb", "layers"]);
    if (v.frameId !== null) spatialFrameId(v.frameId); spatialChoice(v.split, ["train", "validation", "held-out", "counterfactual"]);
    if ((v.frameId === null) !== (v.split === "counterfactual") || v.split !== policy.mode) bad("render rewrote observed/counterfactual identity");
    spatialNumber(v.width, 16, 1024, true); spatialNumber(v.height, 16, 1024, true); parseSpatialCamera(v.camera); parseSpatialBlob(v.rgb); parseSpatialBlob(v.layers);
  }
  if (policy.mode === "counterfactual" ? views.length !== 1 : JSON.stringify(views.map(v => spatialRecord(v).frameId)) !== JSON.stringify(policy.frameIds)) bad("render omitted or reordered requested views");
  return structuredClone(value) as SpatialRenderV2;
}
export function parseSpatialRenderCapacity(value: unknown, admittedCap: number): SpatialRenderV2 {
  if (!isF5CapacityAllowlisted(admittedCap)) bad("capacity maxGaussians is not on the characterization allowlist");
  return parseSpatialRenderV2(value, admittedCap);
}
export function parseSpatialRenderArtifact(value: unknown): SpatialRender | SpatialRenderV2 {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-spatial-render/v1") return parseSpatialRender(value);
  if (peek.schema === "forensic-spatial-render/v2") return parseSpatialRenderV2(value);
  bad("unsupported schema");
}
export function parseSpatialEvaluationV2(value: unknown, maxCount = PRODUCTION_MAX_GAUSSIANS): SpatialEvaluationV2 {
  if (maxCount !== PRODUCTION_MAX_GAUSSIANS && !isF5CapacityAllowlisted(maxCount)) bad("capacity maxGaussians is not on the characterization allowlist");
  const r = spatialRecord(value, ["schema", "datasetSha256", "renderSha256", "stateSha256", "scope", "gaussianCount", "localizationCellSize", "datasetCounts", "policy", "metricDefinitions", "views", "limitations", "geometryMetrics"]);
  common(r, "forensic-spatial-evaluation/v2"); [r.datasetSha256, r.renderSha256, r.stateSha256].forEach(spatialSha);
  const evalPolicy = parseSpatialParameters("spatial-evaluate", r.policy); if (evalPolicy.version !== "spatial-evaluation-policy/v2") bad("v2 evaluation must bind spatial-evaluation-policy/v2");
  spatialNumber(r.gaussianCount, 16, maxCount, true); spatialNumber(r.localizationCellSize, Number.MIN_VALUE); parseSpatialDatasetCounts(r.datasetCounts); finiteJson(spatialRecord(r.metricDefinitions)); finiteJson(spatialRecord(r.geometryMetrics));
  const views = spatialArray(r.views, 6); if (!views.length) bad("evaluation has no views"); distinct(views, v => spatialRecord(v).frameId);
  for (const raw of views) {
    const v = spatialRecord(raw, ["frameId", "split", "targetSha256", "predictionSha256", "width", "height", "metrics", "regions", "residual", "residualValues", "localization", "mask", "coverageClass"]);
    spatialFrameId(v.frameId); spatialChoice(v.split, ["train", "validation", "held-out"]); spatialChoice(v.coverageClass, ["in-hull", "near-hull", "extra-arc", "insufficient"]);
    spatialSha(v.targetSha256); spatialSha(v.predictionSha256); spatialNumber(v.width, 16, 1024, true); spatialNumber(v.height, 16, 1024, true);
    const count = (v.width as number) * (v.height as number), m = spatialRecord(v.metrics, ["unmasked", "included", "excluded"]), all = metrics(m.unmasked, count), included = metrics(m.included, count), excluded = metrics(m.excluded, count);
    if (all.pixelCount !== count || included.pixelCount + excluded.pixelCount !== count) bad("evaluation pixel coverage differs from image geometry");
    const regions = spatialArray(v.regions, 16); if (regions.length !== 16) bad("evaluation silently omitted regions");
    for (let i = 0; i < 16; i++) {
      const region = spatialRecord(regions[i], ["id", "boundsPixels", "unmasked", "included"]), ix = i % 4, iy = Math.floor(i / 4), x = Math.floor(ix * (v.width as number) / 4), y = Math.floor(iy * (v.height as number) / 4), w = Math.floor((ix + 1) * (v.width as number) / 4) - x, h = Math.floor((iy + 1) * (v.height as number) / 4) - y;
      if (region.id !== `${ix}:${iy}` || JSON.stringify(region.boundsPixels) !== JSON.stringify([x, y, w, h])) bad("evaluation region coverage/order changed");
      if (metrics(region.unmasked, w * h).pixelCount !== w * h) bad("region lacks full unmasked measurement"); metrics(region.included, w * h);
    }
    for (const k of ["residual", "residualValues", "localization", "mask"]) parseSpatialBlob(v[k]);
  }
  return structuredClone(value) as SpatialEvaluationV2;
}
export function parseSpatialEvaluationCapacity(value: unknown, admittedCap: number): SpatialEvaluationV2 {
  if (!isF5CapacityAllowlisted(admittedCap)) bad("capacity maxGaussians is not on the characterization allowlist");
  return parseSpatialEvaluationV2(value, admittedCap);
}
export function parseSpatialEvaluationArtifact(value: unknown): SpatialEvaluation | SpatialEvaluationV2 {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-spatial-evaluation/v1") return parseSpatialEvaluation(value);
  if (peek.schema === "forensic-spatial-evaluation/v2") return parseSpatialEvaluationV2(value);
  bad("unsupported schema");
}
export function parseSpatialCoverageV2(value: unknown): SpatialCoverageV2 {
  const r = spatialRecord(value, ["schema", "sceneScale", "baseline", "focus", "pcaSingularValues", "trainHull", "elevationDiversity", "perFrame", "limitations"]);
  if (r.schema !== "forensic-spatial-coverage/v2") bad("unsupported schema"); spatialNumber(r.sceneScale, Number.MIN_VALUE); spatialNumber(r.baseline, 1e-8, 1e15); if ((r.baseline as number) <= 1e-8) bad("v2 baseline must be greater than 1e-8"); vector(r.focus);
  const singular = spatialArray(r.pcaSingularValues, 3); if (singular.length !== 3) bad("coverage PCA is incomplete"); singular.forEach(v => spatialNumber(v, 0));
  const hull = spatialArray(r.trainHull, 16); if (hull.length < 3) bad("train hull is degenerate"); hull.forEach(v => { const p = spatialArray(v, 2); if (p.length !== 2) bad("hull vertex is incomplete"); p.forEach(n => spatialNumber(n)); });
  spatialNumber(r.elevationDiversity, 0, 180); strings(r.limitations);
  const frames = spatialArray(r.perFrame, 16); if (!frames.length) bad("coverage omitted frames"); distinct(frames, f => spatialRecord(f).frameId);
  for (const raw of frames) {
    const f = spatialRecord(raw, ["frameId", "split", "coverageClass", "dHullOverB", "minAngleDegToTrain"]);
    spatialFrameId(f.frameId); spatialChoice(f.split, ["train", "validation", "held-out"]); spatialChoice(f.coverageClass, ["in-hull", "near-hull", "extra-arc", "insufficient"]);
    spatialNumber(f.dHullOverB, 0); spatialNumber(f.minAngleDegToTrain, 0, 180);
  }
  return structuredClone(value) as SpatialCoverageV2;
}
export function parseSpatialInstrumentFindingV2(value: unknown): SpatialInstrumentFindingV2 {
  const r = spatialRecord(value, ["schema", "datasetSha256", "evaluationSha256s", "recipeId", "authenticity", "forensicClaimEligibility", "geometryValidity", "photometricValidity", "coverage", "staticScene", "cameras", "limitations"]);
  if (r.schema !== "forensic-spatial-instrument-finding/v2") bad("unsupported schema");
  if (r.recipeId !== "f5-bounded-3dgs/v2") bad("unknown recipe identity");
  spatialSha(r.datasetSha256); const hashes = spatialArray(r.evaluationSha256s, 8); if (!hashes.length) bad("finding needs evaluation evidence"); hashes.forEach(spatialSha); distinct(hashes, v => v);
  const authenticity = spatialRecord(r.authenticity, ["status", "reason"]);
  if (authenticity.status !== "ineligible") bad("F5 authenticity classification is ineligible");
  spatialText(authenticity.reason);
  const eligibility = spatialRecord(r.forensicClaimEligibility, ["status"]); if (eligibility.status !== "ineligible") bad("forensic claim eligibility is ineligible");
  const geometry = spatialRecord(r.geometryValidity, ["status", "field", "reasons"]); spatialChoice(geometry.status, ["valid", "conditional", "invalid", "abstain"]); spatialChoice(geometry.field, ["surfaces", "needles", "unknown"]); strings(geometry.reasons);
  const photo = spatialRecord(r.photometricValidity, ["status", "aggregate", "reasons"]); spatialChoice(photo.status, ["valid", "conditional", "invalid", "abstain"]); spatialText(photo.aggregate); strings(photo.reasons);
  finiteJson(spatialRecord(r.coverage));
  const scene = spatialRecord(r.staticScene, ["status", "reasons"]); if (scene.status !== "not-established") bad("static scene remains not-established"); strings(scene.reasons);
  const cameras = spatialRecord(r.cameras, ["status", "authorityType"]); if (cameras.status !== "conditional") bad("camera authority remains conditional"); spatialChoice(cameras.authorityType, ["F4_SOLVED", "GENERATOR_GROUND_TRUTH"]);
  strings(r.limitations);
  return structuredClone(value) as SpatialInstrumentFindingV2;
}
