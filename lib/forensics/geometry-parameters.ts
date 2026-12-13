import type { ForensicJsonObject } from "./contracts";

/** Public policy validation is shared with the browser. No Node/hash imports. */
class GeometryPolicyError extends Error { readonly status = 400; readonly code = "invalid-geometry-policy"; }
const ForensicError = GeometryPolicyError;
function forensicId(value: unknown): void {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) throw new GeometryPolicyError("Invalid forensic identifier.");
}
function forensicRecord(value: unknown, keys: readonly string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) throw new GeometryPolicyError(`${name} has missing or unknown fields.`);
  return value as Record<string, unknown>;
}

export const GEOMETRY_ANALYZERS = ["frame-selection", "scene-geometry", "arc-analysis", "scene-geometry-incremental"] as const;
export type GeometryAnalyzer = (typeof GEOMETRY_ANALYZERS)[number];
/** scene-geometry-incremental/v1 (forensics-server/incremental_policy.py): a separately versioned registration method.
 * 1024 px is the compatibility default shared with F4; up to 2048 px per axis is a declared option, not a claimed improvement. */
export const INCREMENTAL_THREADS = 4;
export const INCREMENTAL_MAX_FRAMES = 64;
/** The native service's registered input bound per geometry stage (forensics-server/protocol.py request()):
 * STAGE_MAX_INPUTS for F4's stages, incremental_policy.MAX_INPUTS for the incremental method. The incremental closure is
 * at most a display PNG and a normalization record per frame, one frame-selection report per source receipt (at most
 * INCREMENTAL_MAX_FRAMES receipts) and one calibration, so 64 photographs (128 inputs) fit. Pinned to the Python values
 * by tests/forensics-geometry-input-bound.test.mjs; Cockpit refuses above them before admission. */
export const GEOMETRY_STAGE_MAX_INPUTS = 64;
export const INCREMENTAL_MAX_INPUTS = 2 * INCREMENTAL_MAX_FRAMES + INCREMENTAL_MAX_FRAMES + 1;
export const INCREMENTAL_MAX_IMAGE_SIZE = 2048;
export const INCREMENTAL_INTRINSICS_MODES = ["assumed", "metadata-prior", "estimated", "analyst-calibration"] as const;
/** The default intrinsics mode is COLMAP's own default: 1.2 × the larger side, refined by bundle adjustment and labelled
 * an estimate. "assumed" (the same start, frozen) stays an explicit mode. */
export const INCREMENTAL_GEOMETRY_POLICY = Object.freeze({
  version: "incremental-geometry-policy/v1", cameraModel: "PINHOLE", intrinsicsMode: "estimated", calibrationEvidenceId: null,
  focalLengthFactor: 1.2, maxFeatures: 2048, maxImageSize: 1024, maxFrames: INCREMENTAL_MAX_FRAMES,
  matchRatio: 0.8, ransacMaxError: 4, randomSeed: 7, threads: INCREMENTAL_THREADS, thresholds: "colmap-3.13-default/v1",
  guardMinSharedPoints: 30, guardMaxViewAngleDegrees: 60,
});
export const isGeometryAnalyzer = (id: string): id is GeometryAnalyzer => (GEOMETRY_ANALYZERS as readonly string[]).includes(id);

function number(value: unknown, low: number, high: number, integral = false): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Object.is(value, -0) || value < low || value > high || integral && !Number.isSafeInteger(value)) throw new ForensicError("Geometry parameter is outside its declared bound.");
  return value;
}
function choice(value: unknown, choices: string[]): string {
  if (typeof value !== "string" || !choices.includes(value)) throw new ForensicError("Unknown geometry policy choice.");
  return value;
}
function frameId(value: unknown): void {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}:[0-9]{1,3}$/.test(value)) throw new ForensicError("Choose a frame from a sealed native measurement receipt.");
  forensicId(value.slice(0, 36));
  if (Number(value.slice(37)) > 255 || String(Number(value.slice(37))) !== value.slice(37)) throw new ForensicError("Frame ordinal is outside native inspection bounds.");
}

/** Public policy only. Source identities are resolved by Cockpit from sealed
 * receipts and appended after this closed validator, never accepted from UI. */
export function parseGeometryParameters(id: GeometryAnalyzer, input: unknown): ForensicJsonObject {
  const defaults: ForensicJsonObject = id === "frame-selection" ? {
    version: "frame-selection-policy/v1", sourceMode: "video", maxFrames: 16,
    minSharpness: 0, duplicateDifference: 0.002, minTemporalDistanceSeconds: 0,
    sceneChangeThreshold: 0.6, sceneSegment: 0, excludedFrames: [], masks: [],
  } : id === "scene-geometry" ? {
    version: "reference-geometry-policy/v1", cameraModel: "PINHOLE", intrinsicsMode: "assumed",
    calibrationEvidenceId: null, focalLengthFactor: 1.2, maxFeatures: 1024,
    matchRatio: 0.8, ransacMaxError: 2, randomSeed: 7, sensitivity: "bounded-v1",
  } : id === "scene-geometry-incremental" ? { ...INCREMENTAL_GEOMETRY_POLICY } : { version: "arc-analysis-policy/v1", thresholds: "trajectory-thresholds/v1" };
  if (input === undefined) return defaults;
  const r = forensicRecord(input, Object.keys(defaults), "Geometry policy");
  if (r.version !== defaults.version) throw new ForensicError("Geometry policy version is not supported.");
  if (id === "frame-selection") {
    choice(r.sourceMode, ["video", "ordered-images", "unordered-images"]);
    number(r.maxFrames, 2, 16, true); number(r.minSharpness, 0, 1e12);
    number(r.duplicateDifference, 0, 0.1); number(r.minTemporalDistanceSeconds, 0, 60);
    number(r.sceneChangeThreshold, 0, 1); number(r.sceneSegment, 0, 15, true);
    if (!Array.isArray(r.excludedFrames) || r.excludedFrames.length > 16 || new Set(r.excludedFrames).size !== r.excludedFrames.length) throw new ForensicError("Manual frame exclusions must be distinct and bounded.");
    r.excludedFrames.forEach(frameId);
    if (!Array.isArray(r.masks) || r.masks.length > 64) throw new ForensicError("At most 64 explicit rectangular masks are supported.");
    for (const raw of r.masks) {
      const mask = forensicRecord(raw, ["frameId", "x", "y", "width", "height", "reason"], "Analyst mask");
      frameId(mask.frameId); number(mask.x, 0, 1); number(mask.y, 0, 1);
      number(mask.width, 0.0001, 1); number(mask.height, 0.0001, 1);
      if ((mask.x as number) + (mask.width as number) > 1 || (mask.y as number) + (mask.height as number) > 1) throw new ForensicError("Mask lies outside the normalized image.");
      if (typeof mask.reason !== "string" || !mask.reason.trim() || mask.reason.length > 300) throw new ForensicError("A bounded reason is required for every excluded region.");
    }
  } else if (id === "scene-geometry") {
    choice(r.cameraModel, ["PINHOLE"]); choice(r.intrinsicsMode, ["assumed", "estimated", "analyst-calibration"]);
    if (r.calibrationEvidenceId !== null) forensicId(r.calibrationEvidenceId);
    if ((r.intrinsicsMode === "analyst-calibration") !== (r.calibrationEvidenceId !== null)) throw new ForensicError("Provided calibration requires its acquired calibration evidence identity.");
    number(r.focalLengthFactor, 0.25, 5); number(r.maxFeatures, 128, 1024, true);
    number(r.matchRatio, 0.5, 0.95); number(r.ransacMaxError, 0.25, 8);
    number(r.randomSeed, 0, 2147483647, true); choice(r.sensitivity, ["bounded-v1"]);
  } else if (id === "scene-geometry-incremental") {
    choice(r.cameraModel, ["PINHOLE"]); choice(r.intrinsicsMode, [...INCREMENTAL_INTRINSICS_MODES]); choice(r.thresholds, ["colmap-3.13-default/v1"]);
    if (r.calibrationEvidenceId !== null) forensicId(r.calibrationEvidenceId);
    if ((r.intrinsicsMode === "analyst-calibration") !== (r.calibrationEvidenceId !== null)) throw new ForensicError("Provided calibration requires its acquired calibration evidence identity.");
    number(r.focalLengthFactor, 0.25, 5); number(r.maxFeatures, 128, 4096, true); number(r.maxImageSize, 256, INCREMENTAL_MAX_IMAGE_SIZE, true);
    number(r.maxFrames, 2, INCREMENTAL_MAX_FRAMES, true); number(r.matchRatio, 0.5, 0.95); number(r.ransacMaxError, 0.25, 8);
    number(r.randomSeed, 0, 2147483647, true); number(r.threads, 1, INCREMENTAL_THREADS, true);
    number(r.guardMinSharedPoints, 5, 1000, true); number(r.guardMaxViewAngleDegrees, 5, 180);
  } else choice(r.thresholds, ["trajectory-thresholds/v1"]);
  return structuredClone(r) as ForensicJsonObject;
}
