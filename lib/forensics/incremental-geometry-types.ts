/** scene-geometry-incremental/v1 records (forensics-server/geometry_incremental.py): browser-safe reader.
 * Every model is kept apart in its own similarity gauge; the primary (largest) model is also written as a
 * forensic-geometry/v1 view so the existing viewer draws it. Nothing here grants F5 camera authority. */
import { cameraCenter, parseGeometryArtifact, subtract3, type GeometryArtifact, type Mat3, type Vec3 } from "./geometry-types";

export const INCREMENTAL_GEOMETRY_METHOD = "scene-geometry-incremental/v1";
export const INCREMENTAL_GEOMETRY_SCHEMA = "forensic-geometry-incremental/v1";
export const INCREMENTAL_GEOMETRY_OUTPUTS = Object.freeze(["incremental-geometry.json", "solver-details.json", "matches.npz"] as const);
/** The adapter's own bound (incremental_adapter.MAX_REPORT). */
export const INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES = 32 * 1024 ** 2;
export const INCREMENTAL_FRAME_OUTCOMES = ["registered-primary", "registered-other-model", "not-registered", "rejected"] as const;
export type IncrementalFrameOutcome = (typeof INCREMENTAL_FRAME_OUTCOMES)[number];

export interface IncrementalFrame {
  readonly id: string; readonly sourceKind: "frame-selection" | "photo-normalization"; readonly inputOrder: number; readonly width: number; readonly height: number;
  readonly displaySha256: string; readonly nativeSha256: string; readonly usable: boolean; readonly rejectionReasons: readonly string[];
  readonly featureCount: number | null; readonly outcome: IncrementalFrameOutcome; readonly models: readonly number[]; readonly reason: string | null;
}
export interface IncrementalCamera {
  readonly frameId: string; readonly params: readonly number[]; readonly intrinsicsClaim: { readonly status: string; readonly claim: string; readonly source: string; readonly uncertainty: string };
  readonly worldToCameraR: Mat3; readonly worldToCameraT: Vec3; readonly center: Vec3; readonly observations: number; readonly reprojectionRmsPx: number | null;
  readonly guard: { readonly flagged: boolean; readonly reason: string | null };
}
export interface IncrementalModel {
  readonly index: number; readonly status: "kept" | "discarded-by-colmap-min-model-size"; readonly primary: boolean; readonly initialPair: readonly string[] | null;
  readonly registeredCount: number; readonly registeredFrameIds: readonly string[]; readonly pointCount: number; readonly reprojectionRmsPx: number | null;
  readonly medianTriangulationAngleDegrees: number | null; readonly guardFlaggedFrameIds: readonly string[]; readonly cameras: readonly IncrementalCamera[]; readonly gauge: string;
  /** The initialization thresholds that started this model: step 0 is the declared pair, steps 1–4 COLMAP's built-in relaxation. */
  readonly initialization: IncrementalInitialization;
}
export interface IncrementalInitialization { readonly relaxationStep: number; readonly relaxed: boolean; readonly initMinNumInliers: number; readonly initMinTriAngleDegrees: number }
/** COLMAP 3.13 IncrementalPipeline::Run: the declared thresholds, then two rounds each halving the inlier count, then the angle. */
export const INCREMENTAL_INIT_RELAXATION_STEPS = 4;
/** Recorded models across every pass: at most init_num_trials (200) per pass, five passes. */
export const INCREMENTAL_MAX_MODELS = 1000;
export interface IncrementalAttempt { readonly model: number; readonly phase: string; readonly frameIds: readonly string[]; readonly outcome: string; readonly reason: string | null }
export interface IncrementalGeometryArtifact {
  readonly schema: typeof INCREMENTAL_GEOMETRY_SCHEMA; readonly method: typeof INCREMENTAL_GEOMETRY_METHOD;
  readonly policy: { readonly [key: string]: unknown }; readonly intrinsics: { readonly mode: string };
  readonly frames: readonly IncrementalFrame[]; readonly models: readonly IncrementalModel[]; readonly primaryModelIndex: number | null;
  readonly merge: { readonly attempted: false; readonly reason: string }; readonly attempts: readonly IncrementalAttempt[];
  readonly guard: { readonly rule: string; readonly flaggedFrameIds: readonly string[] };
  readonly summary: { readonly inputFrames: number; readonly usableFrames: number; readonly modelCount: number; readonly keptModelCount: number; readonly registeredInPrimary: number; readonly registeredInAnyModel: number; readonly guardFlaggedCount: number };
  readonly execution: { readonly threads: number; readonly mapperThreads: number; readonly determinism: string };
  readonly primaryView: GeometryArtifact; readonly diagnostics: readonly string[]; readonly limitations: readonly string[];
}

export class IncrementalRecordError extends Error { readonly status = 409; readonly code = "incremental-geometry-record"; }
const invalid = (message: string): never => { throw new IncrementalRecordError(`Incremental geometry record is invalid: ${message}.`); };
const object = (value: unknown, what: string): Record<string, unknown> => (!value || typeof value !== "object" || Array.isArray(value) ? invalid(`${what} is not an object`) : value as Record<string, unknown>);
const list = (value: unknown, maximum: number, what: string): unknown[] => (!Array.isArray(value) || value.length > maximum ? invalid(`${what} is not a bounded list`) : value);
const count = (value: unknown, what: string, maximum = Number.MAX_SAFE_INTEGER) => { if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > maximum) invalid(`${what} is not a count`); return value as number; };
const finite = (value: unknown, what: string) => { if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${what} is not finite`); return value as number; };
const textList = (value: unknown, what: string) => list(value, 4096, what).map(x => (typeof x === "string" ? x : invalid(`${what} holds a non-text entry`)));
const vec = (value: unknown, what: string): Vec3 => { const v = list(value, 3, what); if (v.length !== 3) invalid(`${what} is not a 3-vector`); return v.map(x => finite(x, what)) as unknown as Vec3; };

/** Runtime boundary for adoption and the viewer. The primary view must parse as forensic-geometry/v1 and agree with the primary model. */
export function parseIncrementalGeometryArtifact(value: unknown): IncrementalGeometryArtifact {
  const r = object(value, "record");
  if (r.schema !== INCREMENTAL_GEOMETRY_SCHEMA || r.method !== INCREMENTAL_GEOMETRY_METHOD) invalid("unsupported schema or method");
  object(r.policy, "policy"); object(r.intrinsics, "intrinsics");
  const frames = list(r.frames, 64, "frames").map(raw => object(raw, "frame"));
  const ids = frames.map(f => f.id);
  if (!frames.length || ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length) invalid("frame identities are missing or repeated");
  frames.forEach((f, index) => {
    if (f.inputOrder !== index) invalid("frames are not in input order");
    if (!["frame-selection", "photo-normalization"].includes(f.sourceKind as string)) invalid("unknown source kind");
    if (!(INCREMENTAL_FRAME_OUTCOMES as readonly unknown[]).includes(f.outcome)) invalid("unknown frame outcome");
    const reasons = textList(f.rejectionReasons, "rejection reasons");
    if ((f.outcome === "rejected") !== (f.usable === false) || (f.usable === false) !== (reasons.length > 0)) invalid("a frame's usability, reasons and outcome disagree");
    if (f.outcome !== "registered-primary" && (typeof f.reason !== "string" || !f.reason.trim())) invalid("a frame outside the primary model has no reason");
    list(f.models, INCREMENTAL_MAX_MODELS, "frame models").forEach(m => count(m, "model index"));
  });
  const models = list(r.models, INCREMENTAL_MAX_MODELS, "models").map(raw => object(raw, "model"));
  models.forEach((m, index) => {
    if (m.index !== index || !["kept", "discarded-by-colmap-min-model-size"].includes(m.status as string)) invalid("model index or status");
    const init = object(m.initialization, "model initialization");
    const step = count(init.relaxationStep, "relaxation step", INCREMENTAL_INIT_RELAXATION_STEPS);
    if (init.relaxed !== step > 0 || count(init.initMinNumInliers, "initialization inliers") < 1 || finite(init.initMinTriAngleDegrees, "initialization angle") <= 0) invalid("a model does not say which initialization thresholds started it");
    const registered = textList(m.registeredFrameIds, "registered frames");
    if (registered.some(id => !ids.includes(id)) || new Set(registered).size !== registered.length || count(m.registeredCount, "registered count") !== registered.length) invalid("a model registers an unbound or repeated frame");
    const cameras = list(m.cameras, 64, "cameras").map(raw => object(raw, "camera"));
    if (cameras.length !== registered.length || cameras.some((c, i) => c.frameId !== registered[i])) invalid("model cameras and registered frames disagree");
    for (const c of cameras) {
      const rotation = list(c.worldToCameraR, 3, "rotation").map(row => vec(row, "rotation row")) as unknown as Mat3;
      const t = vec(c.worldToCameraT, "translation"), center = vec(c.center, "centre"), expected = cameraCenter(rotation, t);
      if (Math.hypot(...subtract3(expected, center)) > 1e-5 * Math.max(1, Math.hypot(...expected))) invalid("a camera centre disagrees with -R^T t");
      const claim = object(c.intrinsicsClaim, "intrinsics claim");
      if (typeof claim.claim !== "string" || !claim.claim.trim()) invalid("a camera carries no intrinsics claim label");
      if (typeof object(c.guard, "guard").flagged !== "boolean") invalid("a camera has no guard decision");
    }
    if (typeof m.gauge !== "string" || typeof m.primary !== "boolean") invalid("model gauge or primary flag");
  });
  const primaryIndex = r.primaryModelIndex;
  if (primaryIndex !== null) count(primaryIndex, "primary model index", models.length - 1);
  if (models.filter(m => m.primary === true).length !== (primaryIndex === null ? 0 : 1) || (primaryIndex !== null && (models[primaryIndex as number].primary !== true || models[primaryIndex as number].status !== "kept"))) invalid("primary model marking");
  if (object(r.merge, "merge").attempted !== false) invalid("models were merged; this method keeps components apart");
  list(r.attempts, 100000, "attempts").forEach(raw => { const a = object(raw, "attempt"); count(a.model, "attempt model"); textList(a.frameIds, "attempt frames"); });
  const guard = object(r.guard, "guard"); textList(guard.flaggedFrameIds, "guard flags");
  const summary = object(r.summary, "summary");
  for (const key of ["inputFrames", "usableFrames", "modelCount", "keptModelCount", "registeredInPrimary", "registeredInAnyModel", "guardFlaggedCount"]) count(summary[key], key);
  if (summary.inputFrames !== frames.length || summary.modelCount !== models.length) invalid("summary counts disagree with the record");
  const execution = object(r.execution, "execution"); count(execution.threads, "threads"); count(execution.mapperThreads, "mapper threads");
  textList(r.diagnostics, "diagnostics"); textList(r.limitations, "limitations");
  let view: GeometryArtifact;
  try { view = parseGeometryArtifact(r.primaryView); } catch (error) { return invalid(`primary view: ${error instanceof Error ? error.message : "unreadable"}`); }
  if (view.frames.length !== frames.length || view.frames.some((f, i) => f.id !== ids[i])) invalid("the primary view changes the frame set or order");
  const primary = primaryIndex === null ? null : models[primaryIndex as number];
  const inPrimary = new Set(primary ? primary.registeredFrameIds as string[] : []);
  for (const [i, f] of view.frames.entries()) {
    if ((f.state === "registered") !== inPrimary.has(f.id) || (frames[i].outcome === "registered-primary") !== inPrimary.has(f.id)) invalid("the primary view and the primary model register different frames");
    if (frames[i].displaySha256 !== f.displayProxySha256 || frames[i].nativeSha256 !== f.nativeSha256) invalid("the primary view changes a frame's bytes");
  }
  return structuredClone(value) as IncrementalGeometryArtifact;
}

/** The compact companion the geometry view carries for an incremental receipt (points stay in the sealed record). */
export interface IncrementalGeometryDigest {
  readonly method: typeof INCREMENTAL_GEOMETRY_METHOD; readonly line: string; readonly intrinsicsMode: string;
  readonly summary: IncrementalGeometryArtifact["summary"]; readonly guardRule: string; readonly mergeReason: string; readonly attemptCount: number;
  readonly execution: { readonly threads: number; readonly mapperThreads: number; readonly determinism: string };
  readonly models: readonly { readonly index: number; readonly status: string; readonly primary: boolean; readonly registeredCount: number; readonly pointCount: number; readonly reprojectionRmsPx: number | null; readonly guardFlaggedFrameIds: readonly string[]; readonly gauge: string; readonly initialization: IncrementalInitialization }[];
  readonly frames: readonly { readonly id: string; readonly sourceKind: string; readonly outcome: IncrementalFrameOutcome; readonly reason: string | null }[];
}
export function incrementalGeometryDigest(record: IncrementalGeometryArtifact): IncrementalGeometryDigest {
  return {
    method: record.method, line: incrementalOutcomeSummary(record), intrinsicsMode: record.intrinsics.mode, summary: record.summary,
    guardRule: record.guard.rule, mergeReason: record.merge.reason, attemptCount: record.attempts.length,
    execution: { threads: record.execution.threads, mapperThreads: record.execution.mapperThreads, determinism: record.execution.determinism },
    models: record.models.map(m => ({ index: m.index, status: m.status, primary: m.primary, registeredCount: m.registeredCount, pointCount: m.pointCount, reprojectionRmsPx: m.reprojectionRmsPx, guardFlaggedFrameIds: m.guardFlaggedFrameIds, gauge: m.gauge, initialization: m.initialization })),
    frames: record.frames.map(f => ({ id: f.id, sourceKind: f.sourceKind, outcome: f.outcome, reason: f.reason })),
  };
}

/** One plain line for the workbench: how many frames each model holds and why the rest are outside the primary model. */
export function incrementalOutcomeSummary(record: IncrementalGeometryArtifact): string {
  const s = record.summary;
  if (record.primaryModelIndex === null) return `No model was reconstructed from ${s.usableFrames} usable of ${s.inputFrames} frames; every registration attempt and its reason is in the record.`;
  const others = s.keptModelCount - 1;
  return `${s.registeredInPrimary} of ${s.inputFrames} frames registered in the largest model${others > 0 ? `; ${others} further model${others === 1 ? "" : "s"} kept apart in ${others === 1 ? "its" : "their"} own gauge (never merged)` : ""}${s.guardFlaggedCount ? `; ${s.guardFlaggedCount} registration${s.guardFlaggedCount === 1 ? "" : "s"} flagged by the wide-baseline guard` : ""}.`;
}
