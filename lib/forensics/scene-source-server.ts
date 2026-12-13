import "server-only";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { canonicalForensicJson, type ForensicJsonObject } from "./canonical";
import { ForensicError, type ArtifactRef, type ForensicAuditEvent, type ForensicReceipt } from "./contracts";
import { normalizedPhotoFrame } from "./geometry-inputs";
import { readGeometryViewWithRecord, type GeometryViewParts } from "./geometry-read-server";
import { LEARNED_GEOMETRY_ARRAYS_LIMIT, LEARNED_GEOMETRY_REPORT_LIMIT } from "./learned-geometry-parameters";
import { frozenLearnedGeometry } from "./reconstruction-inputs";
import type { GeometryArtifact, Mat3, Vec3 } from "./geometry-types";
import { INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES, INCREMENTAL_GEOMETRY_OUTPUTS, incrementalOutcomeSummary, parseIncrementalGeometryArtifact, type IncrementalGeometryArtifact } from "./incremental-geometry-types";
import { ForensicHttpError, assertForensicKeys, forensicText } from "./http";
import { readReconstructionScene } from "./reconstruction-read-server";
import { RECIPE_GAUSSIAN, RECIPE_GAUSSIAN_DA3INIT, RECONSTRUCTION_ANALYZER, RECONSTRUCTION_LEARNED_ROLES, RECONSTRUCTION_REPORT_LIMIT, RECONSTRUCTION_ROLES } from "./reconstruction-parameters";
import { registeredBrowserAssetMetadata, verifiedBrowserAssetStream, type BoundBrowserFile } from "./research-browser-asset";
import { forensicRoots, readArtifactBytes, readVerifiedArtifactHead } from "./storage";
import { appendForensicAudit, getCaseArtifact, getForensicCase, getForensicReceipt, listCaseAudit, listCaseDerivations, listCaseReceipts, readExperimentSpec } from "./store";
import {
  MAX_DRAWN_POINTS_PER_MODEL, RECONSTRUCTION_METHOD_LABEL, SCENE_SOURCE_SCHEMA, SCENE_VIEW_SCHEMA, SPLAT_FORMAT, SPLAT_MAX_BYTES, SPLAT_PLY_FIELDS, SPLAT_STANDING, WEAK_SUPPORT_MIN_PHOTOS,
  isReconstructionMethod, isRotation, isSceneViewNote, parseSceneViewRecord, reconstructionSplatEndpoint, reconstructionWorkspaceRoute,
  type PhotoOutcome, type ReconstructionCamera, type ReconstructionMethod, type ReconstructionModel, type ReconstructionPhoto, type ReconstructionPoints,
  type ReconstructionSource, type SavedSceneView, type SceneViewRecord, type SplatBinding,
} from "./scene-source-types";

/* The scene workspace's case sources: one sealed F4 `scene-geometry` or `scene-geometry-incremental` receipt, re-verified
 * through the geometry read path (lib/forensics/geometry-read-server.ts) before anything is drawn, or one sealed DA3-BASE
 * `learned-geometry` run, re-verified through reconstruction-inputs.ts frozenLearnedGeometry. Reading writes nothing.
 * A saved view is the one write: a versioned record in the case's append-only audit log, never a change to evidence. */

const notFound = (message: string): never => { throw new ForensicError(message, 404, "scene-source-missing"); };
const conflict = (message: string): never => { throw new ForensicError(message, 409, "scene-source"); };
const MAX_VIEWS_PER_RECONSTRUCTION = 256;
const MAX_VIEW_NOTE_CHARACTERS = 8000;

function caseReceipt(caseId: string, receiptId: string) {
  const forensicCase = getForensicCase(caseId) ?? notFound("Case not found.");
  const receipt = getForensicReceipt(receiptId);
  if (!receipt || receipt.caseId !== caseId || receipt.completion !== "complete" || !isReconstructionMethod(receipt.analyzer.id))
    return notFound("Select a completed scene-geometry, scene-geometry-incremental or learned-geometry receipt of this case.");
  return { forensicCase, receipt, method: receipt.analyzer.id as ReconstructionMethod };
}

/** Every reconstruction in a case the workspace can open, newest last. Nothing is verified or drawn by listing. */
export function listCaseReconstructions(caseId: string) {
  if (!getForensicCase(caseId)) return notFound("Case not found.");
  return listCaseReceipts(caseId).filter(r => r.completion === "complete" && isReconstructionMethod(r.analyzer.id)).map(r => ({
    receiptId: r.id, method: r.analyzer.id, methodLabel: RECONSTRUCTION_METHOD_LABEL[r.analyzer.id as ReconstructionMethod], sealedAt: r.sealedAt,
    workspace: reconstructionWorkspaceRoute(caseId, r.id),
  }));
}

function pinhole(model: string, params: readonly number[]) {
  return model === "PINHOLE" || model === "OPENCV" ? { fx: params[0], fy: params[1], cx: params[2], cy: params[3] } : { fx: params[0], fy: params[0], cx: params[1], cy: params[2] };
}
/** Pixel position of a world point in one camera, or null when it falls behind it or outside its photograph. */
function project(camera: ReconstructionCamera, xyz: Vec3): [number, number] | null {
  const R = camera.worldToCameraR, t = camera.worldToCameraT;
  const p = [0, 1, 2].map(i => R[i][0] * xyz[0] + R[i][1] * xyz[1] + R[i][2] * xyz[2] + t[i]);
  if (!(p[2] > 1e-9)) return null;
  const x = camera.fx * p[0] / p[2] + camera.cx, y = camera.fy * p[1] / p[2] + camera.cy;
  return x >= 0 && y >= 0 && x < camera.width && y < camera.height ? [x, y] : null;
}

interface RawPoint { id: string; xyz: Vec3; rgb: Vec3 | null; trackLength: number; frameIds: readonly string[] | null; observed: { frameId: string; xy: readonly [number, number] } | null }
const pointFailure = (): never => conflict("A reconstructed point is malformed in the sealed record.");
function rawPoint(value: unknown): RawPoint {
  if (!value || typeof value !== "object" || Array.isArray(value)) return pointFailure();
  const p = value as Record<string, unknown>, vec = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));
  if (typeof p.id !== "string" || !vec(p.xyz) || (p.rgb !== null && p.rgb !== undefined && !vec(p.rgb)) || !Number.isSafeInteger(p.trackLength) || (p.trackLength as number) < 0
    || (p.frameIds !== undefined && (!Array.isArray(p.frameIds) || p.frameIds.some(id => typeof id !== "string")))) return pointFailure();
  return { id: p.id, xyz: p.xyz as Vec3, rgb: (p.rgb ?? null) as Vec3 | null, trackLength: p.trackLength as number, frameIds: (p.frameIds as string[] | undefined) ?? null, observed: null };
}

/** The drawn points of one model, longest tracks first, each with where a photograph of its own model shows it. */
function modelPoints(points: RawPoint[], cameras: readonly ReconstructionCamera[], photos: readonly ReconstructionPhoto[], diagnostics: string[], label: string): ReconstructionPoints {
  const drawn = points.length > MAX_DRAWN_POINTS_PER_MODEL
    ? [...points].sort((a, b) => b.trackLength - a.trackLength || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MAX_DRAWN_POINTS_PER_MODEL) : points;
  if (drawn.length < points.length) diagnostics.push(`${label}: the workspace draws the ${drawn.length.toLocaleString("en-US")} longest-track points of ${points.length.toLocaleString("en-US")}; the sealed record keeps every point.`);
  const photoIndex = new Map(photos.map((p, i) => [p.frameId, i])), byFrame = new Map(cameras.map(c => [c.frameId, c]));
  const positions: number[] = [], trackLengths: number[] = [], recordedRgb: number[] = [], samplePhoto: number[] = [], sampleXY: number[] = [];
  for (const point of drawn) {
    positions.push(...point.xyz); trackLengths.push(point.trackLength); recordedRgb.push(...(point.rgb ?? [-1, -1, -1]));
    let sample: [number, number, number] | null = point.observed && photoIndex.has(point.observed.frameId) ? [photoIndex.get(point.observed.frameId)!, ...point.observed.xy] : null;
    for (const frameId of sample ? [] : point.frameIds ?? cameras.map(c => c.frameId)) {
      const camera = byFrame.get(frameId), xy = camera ? project(camera, point.xyz) : null;
      if (camera && xy) { sample = [photoIndex.get(frameId) ?? -1, xy[0], xy[1]]; break; }
    }
    samplePhoto.push(sample ? sample[0] : -1); sampleXY.push(sample ? sample[1] : 0, sample ? sample[2] : 0);
  }
  return { recorded: points.length, drawn: drawn.length, positions, trackLengths, recordedRgb, samplePhoto, sampleXY };
}

function f4Source(view: GeometryViewParts, diagnostics: string[]) {
  const geometry: GeometryArtifact = view.geometry;
  const photos: ReconstructionPhoto[] = geometry.frames.map((f, i) => ({
    frameId: f.id, inputOrder: i, sourceKind: "frame-selection", width: f.width, height: f.height, displaySha256: f.displayProxySha256, nativeSha256: f.nativeSha256,
    url: view.artifactUrls[f.displayProxySha256] ?? conflict("A source photograph is outside the receipt's lineage."),
    outcome: (f.state === "registered" ? "registered" : f.state === "rejected" ? "rejected" : "not-registered") as PhotoOutcome,
    models: f.state === "registered" ? [0] : [], reasons: f.state === "registered" ? [] : f.reasons.length ? [...f.reasons] : ["No reason was recorded."], guardFlagged: false,
  }));
  const cameras: ReconstructionCamera[] = [], orientationOnly: string[] = [];
  for (const f of geometry.frames) {
    if (f.state !== "registered" || !f.camera) continue;
    if (!f.camera.worldToCameraT || !f.camera.center) { orientationOnly.push(f.id); continue; }
    const k = pinhole(f.camera.model, f.camera.params);
    cameras.push({ frameId: f.id, modelIndex: 0, cameraModel: f.camera.model, params: [...f.camera.params], ...k, width: f.width, height: f.height,
      intrinsicsLabel: `${f.camera.intrinsicsSource.status}: ${f.camera.intrinsicsSource.source}`, intrinsicsStatus: f.camera.intrinsicsSource.status,
      worldToCameraR: f.camera.worldToCameraR, worldToCameraT: f.camera.worldToCameraT, center: f.camera.center,
      reprojectionRmsPx: f.camera.reprojectionRmsPx, observations: f.camera.trackCount, guard: null });
  }
  const observed = new Map<string, { frameId: string; xy: readonly [number, number] }>();
  for (const f of geometry.frames) for (const feature of f.features) if (feature.pointId && !observed.has(feature.pointId) && cameras.some(c => c.frameId === f.id)) observed.set(feature.pointId, { frameId: f.id, xy: feature.xy });
  const points = geometry.points.map(p => ({ id: p.id, xyz: p.xyz, rgb: p.rgb, trackLength: p.trackLength, frameIds: null, observed: observed.get(p.id) ?? null }));
  const registered = photos.filter(p => p.outcome === "registered").length;
  const model: ReconstructionModel = { index: 0, primary: true, status: "kept", gauge: "F4 solution: one relative similarity gauge", label: "F4 solution",
    cameras, orientationOnly, points: modelPoints(points, cameras, photos, diagnostics, "F4 solution"), reprojectionRmsPx: null, guardFlaggedFrameIds: [], initialization: null };
  return {
    photos, models: [model], guard: null, mergeReason: null,
    summary: `${registered} of ${photos.length} frames registered in the F4 solution; ${geometry.points.length.toLocaleString("en-US")} points triangulated.`,
    limitations: [...geometry.limitations], diagnostics: [...geometry.diagnostics, ...diagnostics],
  };
}

function incrementalSource(view: GeometryViewParts, record: IncrementalGeometryArtifact, diagnostics: string[]) {
  const flagged = new Set(record.guard.flaggedFrameIds);
  const photos: ReconstructionPhoto[] = record.frames.map(f => ({
    frameId: f.id, inputOrder: f.inputOrder, sourceKind: f.sourceKind, width: f.width, height: f.height, displaySha256: f.displaySha256, nativeSha256: f.nativeSha256,
    url: view.artifactUrls[f.displaySha256] ?? conflict("A source photograph is outside the receipt's lineage."),
    outcome: (f.outcome === "registered-primary" ? "registered" : f.outcome) as PhotoOutcome, models: [...f.models],
    reasons: f.outcome === "rejected" ? [...f.rejectionReasons] : f.reason ? [f.reason] : [], guardFlagged: flagged.has(f.id),
  }));
  const size = new Map(record.frames.map(f => [f.id, f]));
  const models: ReconstructionModel[] = record.models.map(m => {
    const raw = m as unknown as { cameras: (IncrementalGeometryArtifact["models"][number]["cameras"][number] & { model?: string })[]; points?: unknown };
    const cameras: ReconstructionCamera[] = raw.cameras.map(c => {
      const frame = size.get(c.frameId) ?? conflict("A camera names an unbound frame."), cameraModel = c.model ?? "PINHOLE";
      return { frameId: c.frameId, modelIndex: m.index, cameraModel, params: [...c.params], ...pinhole(cameraModel, c.params), width: frame.width, height: frame.height,
        intrinsicsLabel: c.intrinsicsClaim.claim, intrinsicsStatus: c.intrinsicsClaim.status, worldToCameraR: c.worldToCameraR, worldToCameraT: c.worldToCameraT, center: c.center,
        reprojectionRmsPx: c.reprojectionRmsPx, observations: c.observations, guard: { flagged: c.guard.flagged, reason: c.guard.reason } };
    });
    if (raw.points !== undefined && !Array.isArray(raw.points)) conflict("A model's points are not a list.");
    const points = ((raw.points as unknown[] | undefined) ?? []).map(rawPoint), label = `Model ${m.index}${m.primary ? " · primary" : ""}`;
    return { index: m.index, primary: m.primary, status: m.status, gauge: m.gauge, label, cameras, orientationOnly: [],
      points: modelPoints(points, cameras, photos, diagnostics, label), reprojectionRmsPx: m.reprojectionRmsPx, guardFlaggedFrameIds: [...m.guardFlaggedFrameIds],
      initialization: { relaxationStep: m.initialization.relaxationStep, relaxed: m.initialization.relaxed, initMinNumInliers: m.initialization.initMinNumInliers, initMinTriAngleDegrees: m.initialization.initMinTriAngleDegrees } };
  });
  // The analyzer writes the two thresholds beside the rule (and in the policy); a record without them keeps the rule only.
  const rawGuard = record.guard as unknown as Record<string, unknown>, policy = record.policy;
  const threshold = (...values: unknown[]) => { const v = values.find(x => typeof x === "number" && Number.isFinite(x) && x > 0); return typeof v === "number" ? v : null; };
  const guard = { rule: record.guard.rule, minSharedPoints: threshold(rawGuard.minSharedPoints, policy.guardMinSharedPoints),
    maxViewAngleDegrees: threshold(rawGuard.maxViewAngleDegrees, policy.guardMaxViewAngleDegrees), flaggedFrameIds: [...record.guard.flaggedFrameIds] };
  return {
    photos, models, guard, mergeReason: record.merge.reason,
    summary: incrementalOutcomeSummary(record), limitations: [...record.limitations],
    diagnostics: [...record.diagnostics, `Wide-baseline guard rule as recorded: ${record.guard.rule}`, ...diagnostics],
  };
}

/* ---------- A DA3-BASE learned-geometry run ---------- */

/** The workspace draws DA3-BASE's own per-pixel points at every LEARNED_POINT_STRIDE-th pixel of each view (offset half a
 * stride), so a learned run opens with a scene to orbit; every one is one view's model output (track length 1). */
const LEARNED_POINT_STRIDE = 20;
const zipFailure = (): never => conflict("The learned-geometry array archive is not the stored archive its manifest names.");
/** The stored (uncompressed) members of a ZIP archive, by name: the central directory's own sizes and offsets. */
function storedMembers(archive: Buffer): Map<string, Buffer> {
  const floor = Math.max(0, archive.length - 65557);
  let end = -1;
  for (let i = archive.length - 22; i >= floor; i--) if (archive.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return zipFailure();
  const count = archive.readUInt16LE(end + 10), members = new Map<string, Buffer>();
  let at = archive.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (at + 46 > archive.length || archive.readUInt32LE(at) !== 0x02014b50) return zipFailure();
    const method = archive.readUInt16LE(at + 10), size = archive.readUInt32LE(at + 20), stored = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28), extra = archive.readUInt16LE(at + 30), comment = archive.readUInt16LE(at + 32), local = archive.readUInt32LE(at + 42);
    const name = archive.toString("utf8", at + 46, at + 46 + nameLength);
    if (method !== 0 || size !== stored || local + 30 > archive.length || archive.readUInt32LE(local) !== 0x04034b50) return zipFailure();
    const data = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    if (data + size > archive.length || members.has(name)) return zipFailure();
    members.set(name, archive.subarray(data, data + size));
    at += 46 + nameLength + extra + comment;
  }
  return members;
}
/** A little-endian float32 C-order .npy of the given shape: its values. */
function float32Npy(raw: Buffer, shape: readonly number[]): Float32Array {
  if (raw.length < 10 || raw.toString("latin1", 0, 6) !== "\x93NUMPY") return zipFailure();
  const major = raw[6], headerLength = major === 1 ? raw.readUInt16LE(8) : raw.readUInt32LE(8), start = (major === 1 ? 10 : 12) + headerLength;
  const header = raw.toString("latin1", major === 1 ? 10 : 12, start);
  const shapeText = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? "";
  const parsed = shapeText.split(",").map(s => s.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  if (!/'descr':\s*'<f4'/.test(header) || !/'fortran_order':\s*False/.test(header) || parsed.join() !== shape.join() || raw.length !== start + 4 * count) return zipFailure();
  const values = new Float32Array(count), view = new DataView(raw.buffer, raw.byteOffset + start, 4 * count);
  for (let i = 0; i < count; i++) values[i] = view.getFloat32(4 * i, true);
  return values;
}

async function learnedSource(receipt: ForensicReceipt, diagnostics: string[]) {
  const learned = await frozenLearnedGeometry(receipt.caseId, receipt.id);
  const document = learned.document.value, gauge = String(((document.models as ForensicJsonObject[])[0] ?? {}).gauge ?? "DA3-BASE's own world frame for this run");
  const photos: ReconstructionPhoto[] = [];
  for (const [i, t] of learned.train.entries()) {
    const producer = listCaseDerivations(receipt.caseId).find(d => d.output.id === t.input.artifact.id)?.attemptId, source = producer ? getForensicReceipt(producer) : null;
    const nativeSha256 = source?.analyzer.id === "photo-normalization" ? (await normalizedPhotoFrame(source)).planes.artifact.sha256 : t.displaySha256;
    photos.push({ frameId: t.displaySha256, inputOrder: i, sourceKind: "photo-normalization", width: t.width, height: t.height, displaySha256: t.displaySha256, nativeSha256,
      url: `/api/forensics/artifacts/${t.input.artifact.id}?caseId=${receipt.caseId}&display=png`, outcome: "registered", models: [0], reasons: [], guardFlagged: false });
  }
  const cameras: ReconstructionCamera[] = learned.train.map(t => {
    const R = t.worldToCameraR as Mat3, tv = t.worldToCameraT as Vec3, center = [0, 1, 2].map(i => -(R[0][i] * tv[0] + R[1][i] * tv[1] + R[2][i] * tv[2])) as unknown as Vec3;
    return { frameId: t.displaySha256, modelIndex: 0, cameraModel: "PINHOLE", params: [...t.params], fx: t.params[0], fy: t.params[1], cx: t.params[2], cy: t.params[3], width: t.width, height: t.height,
      intrinsicsLabel: "estimated by DA3-BASE (model output, not a calibration)", intrinsicsStatus: "estimated", worldToCameraR: R, worldToCameraT: tv, center,
      reprojectionRmsPx: null, observations: null, guard: null };
  });
  const members = storedMembers(await readArtifactBytes(learned.arrays.artifact, LEARNED_GEOMETRY_ARRAYS_LIMIT));
  const files = (await readLearnedManifest(learned.manifest.artifact)).files as Record<string, ForensicJsonObject>;
  const points: RawPoint[] = [];
  for (const t of learned.train) {
    const name = `geometry/${t.displaySha256}.npy`, raw = members.get(name), row = files[name];
    if (!raw || !row || raw.length !== row.bytes || createHash("sha256").update(raw).digest("hex") !== row.sha256) return conflict(`The learned array ${name} differs from its manifest.`);
    const xyz = float32Npy(raw, [t.height, t.width, 3]), half = LEARNED_POINT_STRIDE >> 1;
    for (let y = half; y < t.height; y += LEARNED_POINT_STRIDE) for (let x = half; x < t.width; x += LEARNED_POINT_STRIDE) {
      const k = 3 * (y * t.width + x), p: Vec3 = [xyz[k], xyz[k + 1], xyz[k + 2]];
      if (p.every(Number.isFinite)) points.push({ id: `${t.displaySha256.slice(0, 12)}:${x},${y}`, xyz: p, rgb: null, trackLength: 1, frameIds: null, observed: { frameId: t.displaySha256, xy: [x + 0.5, y + 0.5] } });
    }
  }
  diagnostics.push(`The workspace draws DA3-BASE's own per-pixel points at every ${LEARNED_POINT_STRIDE}th pixel of each view (${points.length.toLocaleString("en-US")} points): predicted depth through predicted cameras, one view each, not triangulated.`);
  const model: ReconstructionModel = { index: 0, primary: true, status: "kept", gauge, label: "DA3-BASE run", cameras, orientationOnly: [],
    points: modelPoints(points, cameras, photos, diagnostics, "DA3-BASE run"), reprojectionRmsPx: null, guardFlaggedFrameIds: [], initialization: null };
  return {
    geometrySha256: learned.document.artifact.sha256,
    body: {
      photos, models: [model], guard: null, mergeReason: null,
      summary: `${photos.length} photographs, each with a DA3-BASE camera and dense depth in one forward pass; relative scale, the run's own frame.`,
      limitations: [String(document.scaleSource ?? "Relative scale."), `Confidence is ${String(document.confidenceLabel ?? "model output, not a calibrated probability")}.`,
        "Cameras and depth are DA3-BASE estimates, not measurements; nothing here was triangulated or bundle-adjusted."],
      diagnostics: [...diagnostics],
    },
  };
}
async function readLearnedManifest(artifact: ArtifactRef): Promise<ForensicJsonObject> {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(artifact, LEARNED_GEOMETRY_REPORT_LIMIT))) as ForensicJsonObject; } catch { return conflict("The learned-geometry manifest is not bounded JSON."); }
}

/* ---------- The trained splat ---------- */

const NO_SPLAT = "No settled gaussian-reconstruction/v1 receipt in this case was trained from this reconstruction. The workspace draws its recovered cameras and triangulated points; opening it trains nothing.";
const PLY_PROPERTIES = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", ...Array.from({ length: 45 }, (_, i) => `f_rest_${i}`),
  "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"];
/** reference_reconstruction/incremental.py ply_header(count), byte for byte. */
const plyHeader = (count: number) => Buffer.from(["ply", "format binary_little_endian 1.0", `element vertex ${count}`, ...PLY_PROPERTIES.map(p => `property float ${p}`), "end_header", ""].join("\n"), "ascii");
class SplatRefusal extends Error {}
function refuseSplat(message: string): never { throw new SplatRefusal(message); }

export interface SplatOutcome {
  /** False when the receipt is not a settled reconstruction of this case trained from this one: it is simply not this
   * reconstruction's splat. True once it is, whether or not it then binds. */
  readonly descends: boolean;
  readonly binding: SplatBinding;
  /** The verified file, for the stream route only: the content-addressed object in the case's derived storage. */
  readonly file: { readonly directory: string; readonly record: BoundBrowserFile } | null;
}

/** Binds one `gaussian-reconstruction/v1` receipt's PLY to the reconstruction being viewed, or says why it does not.
 * Refused: a receipt of another case; one not settled complete; one trained from any other geometry record (even with the
 * same bytes: descent is the sealed artifact itself, never a hash match); a PLY whose SHA-256 or length differs from its
 * artifact, from the job's report or from the bytes on disk; a PLY that is not the job's exact layout; one over the browser
 * display bound. The closure (frozen inputs, cameras, lineage) is re-read through readReconstructionScene. */
export async function bindReconstructionSplat(caseId: string, viewed: Pick<ForensicReceipt, "id" | "caseId" | "attemptId" | "analyzer" | "outputs">, splatReceiptId: string): Promise<SplatOutcome> {
  let descends = false;
  try {
    const candidate = getForensicReceipt(splatReceiptId) ?? refuseSplat("That splat receipt does not exist.");
    if (candidate.caseId !== caseId || viewed.caseId !== caseId) refuseSplat("That splat receipt belongs to another case.");
    if (candidate.analyzer.id !== RECONSTRUCTION_ANALYZER || candidate.completion !== "complete") refuseSplat("That receipt is not a settled gaussian-reconstruction/v1 receipt.");
    const spec = readExperimentSpec(candidate.experimentId);
    const learned = spec?.parameters.recipeId === RECIPE_GAUSSIAN_DA3INIT;
    if (!spec || spec.caseId !== caseId || spec.specSha256 !== candidate.specSha256 || (spec.parameters.recipeId !== RECIPE_GAUSSIAN && !learned)) refuseSplat("That receipt is not a settled gaussian-reconstruction/v1 receipt.");
    // Descent is the sealed model artifact itself: the incremental geometry record, or the DA3 run's reconstruction record.
    const geometry = spec!.inputs.filter(i => i.role === (learned ? RECONSTRUCTION_LEARNED_ROLES.document : RECONSTRUCTION_ROLES.geometry));
    const sealedRecord = listCaseDerivations(caseId).find(d => d.attemptId === viewed.attemptId && d.outputName === (learned ? "reconstruction.json" : INCREMENTAL_GEOMETRY_OUTPUTS[0]));
    if (viewed.analyzer.id !== (learned ? "learned-geometry" : "scene-geometry-incremental") || geometry.length !== 1 || !sealedRecord || sealedRecord.output.id !== geometry[0].artifact.id
      || sealedRecord.output.sha256 !== geometry[0].artifact.sha256 || !viewed.outputs.some(o => o.id === sealedRecord.output.id && o.sha256 === sealedRecord.output.sha256))
      refuseSplat("That splat was trained from another reconstruction, not from this one's sealed geometry record.");
    descends = true;
    const scene = await readReconstructionScene(candidate.id, caseId).catch((error: unknown) => refuseSplat(`Its reconstruction closure does not verify: ${error instanceof Error ? error.message : String(error)}`));
    const link = scene.ply ?? refuseSplat("The receipt holds no exported Gaussians.");
    const ply = getCaseArtifact(caseId, link.artifactId);
    if (!ply || ply.storage !== "derived" || ply.sha256 !== link.sha256 || ply.byteLength !== link.byteLength || !candidate.outputs.some(o => o.id === ply.id && o.sha256 === ply.sha256 && o.byteLength === ply.byteLength))
      refuseSplat("The exported Gaussians are not this receipt's sealed artifact in this case.");
    const reportLink = scene.artifacts.report ?? refuseSplat("The receipt holds no reconstruction report.");
    const reportArtifact = getCaseArtifact(caseId, reportLink.artifactId) ?? refuseSplat("The reconstruction report is not in this case.");
    let report: Record<string, unknown> | null = null;
    try { report = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(reportArtifact, RECONSTRUCTION_REPORT_LIMIT))); } catch { refuseSplat("The reconstruction report is not bounded JSON."); }
    const recorded = report?.ply as Record<string, unknown> | undefined;
    if (recorded?.sha256 !== ply!.sha256 || recorded?.byteLength !== ply!.byteLength) refuseSplat("The exported Gaussians' SHA-256 or length differs from what the reconstruction report recorded.");
    // The display bound is the job's own derived-artifact limit: every PLY the job can seal is drawn in full.
    if (ply!.byteLength > SPLAT_MAX_BYTES) refuseSplat(`The splat is ${(ply!.byteLength / 1024 ** 2).toFixed(1)} MiB, over the ${SPLAT_MAX_BYTES / 1024 ** 2} MiB the reconstruction job can seal; it is not drawn.`);
    const record: BoundBrowserFile = { basename: ply!.sha256, sha256: ply!.sha256, byteLength: ply!.byteLength };
    const directory = path.join(forensicRoots().derived, ply!.sha256.slice(0, 2));
    await registeredBrowserAssetMetadata(directory, record, { maxBytes: SPLAT_MAX_BYTES }).catch((error: unknown) => refuseSplat(error instanceof Error ? error.message : String(error)));
    // The whole file is hashed against the sealed identity while its first bytes are kept.
    const head = await readVerifiedArtifactHead(ply!, 16384).catch(() => refuseSplat("The splat's bytes on disk differ from their sealed SHA-256; nothing is drawn."));
    const count = /^ply\nformat binary_little_endian 1\.0\nelement vertex (0|[1-9]\d{0,8})\n/.exec(head.toString("latin1"));
    const gaussians = count ? Number(count[1]) : 0, header = plyHeader(gaussians);
    if (!gaussians || !head.subarray(0, header.length).equals(header) || ply!.byteLength !== header.length + gaussians * SPLAT_PLY_FIELDS * 4)
      refuseSplat("The exported Gaussians are not the job's 62-field SH3 PLY layout, or their length differs from their count.");
    return { descends, file: { directory, record }, binding: {
      available: true, receiptId: candidate.id, sealedAt: candidate.sealedAt, configId: scene.configId, modelIndex: learned ? 0 : await primaryModelIndex(sealedRecord!.output),
      gaussians, shDegree: 3, standing: "appearance", label: SPLAT_STANDING,
      asset: { id: ply!.id, format: SPLAT_FORMAT, sha256: ply!.sha256, byteLength: ply!.byteLength, url: reconstructionSplatEndpoint(caseId, viewed.id, candidate.id) },
    } };
  } catch (error) {
    if (!(error instanceof SplatRefusal)) throw error;
    return { descends, file: null, binding: { available: false, reason: descends ? `The splat of receipt ${splatReceiptId.slice(0, 8)}… is refused: ${error.message}` : error.message } };
  }
}
/** The model the job trained in: the sealed record's primary model (reconstruction_policy.training_frames). */
async function primaryModelIndex(record: ArtifactRef): Promise<number> {
  const parsed = parseIncrementalGeometryArtifact(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(record, INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES))));
  return parsed.primaryModelIndex ?? refuseSplat("The reconstruction has no primary model to place a splat in.");
}

/** The splat drawn over one reconstruction: the newest settled receipt trained from it decides. If that receipt does not
 * verify, its refusal is shown; an older splat is never substituted for it. */
export async function reconstructionSplat(caseId: string, viewed: ForensicReceipt): Promise<SplatBinding> {
  if (viewed.analyzer.id !== "scene-geometry-incremental" && viewed.analyzer.id !== "learned-geometry") return { available: false, reason: "Splats are trained only from an incremental reconstruction or a DA3-BASE learned-geometry run; this F4 solution has none." };
  for (const candidate of [...listCaseReceipts(caseId)].reverse()) {
    if (candidate.analyzer.id !== RECONSTRUCTION_ANALYZER) continue;
    const outcome = await bindReconstructionSplat(caseId, viewed, candidate.id);
    if (outcome.descends) return outcome.binding;
  }
  return { available: false, reason: NO_SPLAT };
}

/** The verified bytes of one bound splat, for GET .../reconstructions/[receiptId]/splat?receipt=. Every binding check runs
 * again; then the same descriptor-bound reader as the LEGO research asset hashes before and while it streams. */
export async function openReconstructionSplat(caseId: string, receiptId: string, splatReceiptId: string, signal?: AbortSignal) {
  const { receipt } = caseReceipt(caseId, receiptId);
  const outcome = await bindReconstructionSplat(caseId, receipt, splatReceiptId);
  if (!outcome.binding.available || !outcome.file) throw new ForensicError(outcome.binding.available ? "The splat has no verified file." : outcome.binding.reason, 409, "splat-refused");
  return { stream: await verifiedBrowserAssetStream(outcome.file.directory, outcome.file.record, signal, { maxBytes: SPLAT_MAX_BYTES }), sha256: outcome.file.record.sha256, byteLength: outcome.file.record.byteLength };
}

/** One case reconstruction as a workspace source, after the receipt's outputs and every frame's lineage are re-verified. */
export async function readCaseReconstructionSource(caseId: string, receiptId: string): Promise<ReconstructionSource & { geometrySha256: string }> {
  const { forensicCase, receipt, method } = caseReceipt(caseId, receiptId);
  const diagnostics: string[] = [];
  let body, geometrySha256: string, notice: string | null;
  if (method === "learned-geometry") {
    ({ body, geometrySha256 } = await learnedSource(receipt, diagnostics)); notice = null;
  } else {
    const view = await readGeometryViewWithRecord(receiptId);
    if (view.receipt.id !== receipt.id) conflict("The geometry view names a different receipt.");
    body = method === "scene-geometry-incremental" ? incrementalSource(view, view.record ?? conflict("The incremental record is unavailable."), diagnostics) : f4Source(view, diagnostics);
    geometrySha256 = view.geometrySha256; notice = view.notice;
  }
  return {
    schema: SCENE_SOURCE_SCHEMA, kind: "case-reconstruction", caseId, caseTitle: forensicCase.title, receiptId, method, sealedAt: receipt.sealedAt, geometrySha256,
    identity: { kind: "case-reconstruction", method, methodLabel: RECONSTRUCTION_METHOD_LABEL[method], receiptId, caseId,
      note: "Read from this sealed receipt after its outputs and every photograph's lineage were re-verified. Opening it writes nothing.",
      hashes: [{ label: "Receipt SHA-256", value: receipt.receiptSha256 }, { label: "Specification SHA-256", value: receipt.specSha256 },
        { label: method === "learned-geometry" ? "Learned-geometry record SHA-256" : "Geometry record SHA-256", value: geometrySha256 }, { label: "Analyzer implementation SHA-256", value: receipt.analyzer.implementationSha256 },
        { label: "Environment SHA-256", value: receipt.environmentSha256 }] },
    notice, weakSupportMinPhotos: WEAK_SUPPORT_MIN_PHOTOS,
    coordinateSystem: { scale: "relative", poseConvention: "world-to-camera", cameraAxes: "x-right-y-down-z-forward" },
    splat: await reconstructionSplat(caseId, receipt), ...body,
  };
}

/* ---------- Saved views ---------- */

const VIEW_KEYS = ["name", "origin", "modelIndex", "frameId", "worldToCameraR", "worldToCameraT", "intrinsics"];
const FREE_VIEW_CLAIM = "Virtual viewpoint chosen in the workspace: the browser view's pinhole intrinsics, not a recovered camera.";
const plain = (n: number) => n || 0;
const vec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));

/** The saved views of one reconstruction, from the case's audit log. A record that does not match its event is refused. */
export function listSceneViews(caseId: string, receiptId: string): SavedSceneView[] {
  caseReceipt(caseId, receiptId);
  return listCaseAudit(caseId).flatMap(event => {
    if (event.kind !== "human-note" || !isSceneViewNote(event.details.note)) return [];
    const record = parseSceneViewRecord(JSON.parse(event.details.note as string));
    if (event.actor !== "local-analyst" || event.subjectId !== caseId || event.details.supersedes !== null || record.caseId !== caseId || record.createdAt !== event.at
      || canonicalForensicJson(record) !== event.details.note) return conflict("A saved scene view differs from the audit event that records it.");
    return record.source.receiptId === receiptId ? [{ id: event.id, at: event.at, record }] : [];
  });
}

/** Save a recovered camera, or the current free viewpoint, as a named view of one model. A recovered camera's pose and
 * intrinsics are taken from the verified record, never from the request; a free viewpoint must be a proper rotation. */
export async function saveSceneView(caseId: string, receiptId: string, body: Record<string, unknown>): Promise<SavedSceneView> {
  assertForensicKeys(body, VIEW_KEYS);
  const { forensicCase } = caseReceipt(caseId, receiptId);
  if (forensicCase.status !== "open") throw new ForensicHttpError("This case is not open; no view is saved.", 409);
  const name = forensicText(body.name, "View name", 120).trim();
  if (body.origin !== "recovered-camera" && body.origin !== "free-viewpoint") throw new ForensicHttpError("Origin must be recovered-camera or free-viewpoint.");
  if (!Number.isSafeInteger(body.modelIndex) || (body.modelIndex as number) < 0) throw new ForensicHttpError("modelIndex must name a model.");
  const source = await readCaseReconstructionSource(caseId, receiptId);
  const model = source.models[body.modelIndex as number] ?? conflict("This reconstruction has no such model.");
  let pose: { R: Mat3; t: Vec3 }, intrinsics: SceneViewRecord["intrinsics"], frameId: string | null = null;
  if (body.origin === "recovered-camera") {
    if (body.worldToCameraR !== undefined || body.worldToCameraT !== undefined || body.intrinsics !== undefined) throw new ForensicHttpError("A recovered camera's pose and intrinsics come from the sealed record; send only its frameId.");
    frameId = forensicText(body.frameId, "frameId", 200);
    const camera = model.cameras.find(c => c.frameId === frameId) ?? conflict("That photograph has no recovered camera in this model.");
    pose = { R: camera.worldToCameraR, t: camera.worldToCameraT };
    intrinsics = { width: camera.width, height: camera.height, fx: camera.fx, fy: camera.fy, cx: camera.cx, cy: camera.cy, claim: camera.intrinsicsLabel };
  } else {
    if (body.frameId !== undefined && body.frameId !== null) throw new ForensicHttpError("A free viewpoint names no photograph.");
    if (!isRotation(body.worldToCameraR) || !vec3(body.worldToCameraT)) throw new ForensicHttpError("A free viewpoint needs an orthonormal right-handed rotation and a finite translation.");
    const k = body.intrinsics as Record<string, unknown> | undefined;
    if (!k || typeof k !== "object" || Array.isArray(k)) throw new ForensicHttpError("A free viewpoint needs its intrinsics.");
    assertForensicKeys(k, ["width", "height", "fx", "fy", "cx", "cy"]);
    if (![k.width, k.height].every(n => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= 16384) || ![k.fx, k.fy, k.cx, k.cy].every(n => typeof n === "number" && Number.isFinite(n)) || (k.fx as number) <= 0 || (k.fy as number) <= 0)
      throw new ForensicHttpError("Intrinsics need whole pixel dimensions and positive focal lengths.");
    pose = { R: body.worldToCameraR as Mat3, t: body.worldToCameraT as Vec3 };
    intrinsics = { width: k.width as number, height: k.height as number, fx: k.fx as number, fy: k.fy as number, cx: k.cx as number, cy: k.cy as number, claim: FREE_VIEW_CLAIM };
  }
  if (listSceneViews(caseId, receiptId).length >= MAX_VIEWS_PER_RECONSTRUCTION) throw new ForensicHttpError(`This reconstruction already holds ${MAX_VIEWS_PER_RECONSTRUCTION} saved views.`, 413);
  const R = pose.R.map(row => row.map(plain)) as unknown as Mat3, t = pose.t.map(plain) as unknown as Vec3;
  const center = [0, 1, 2].map(i => plain(-(R[0][i] * t[0] + R[1][i] * t[1] + R[2][i] * t[2]))) as unknown as Vec3;
  const at = new Date().toISOString();
  const record = parseSceneViewRecord({
    schema: SCENE_VIEW_SCHEMA, caseId, name, origin: body.origin, frameId,
    source: { receiptId, method: source.method, geometrySha256: source.geometrySha256, modelIndex: model.index, gauge: model.gauge },
    pose: { convention: "world-to-camera; x-right-y-down-z-forward", worldToCameraR: R, worldToCameraT: t, center },
    intrinsics: { ...intrinsics, fx: plain(intrinsics.fx), fy: plain(intrinsics.fy), cx: plain(intrinsics.cx), cy: plain(intrinsics.cy) },
    standing: "ANALYST_VIEWPOINT", createdAt: at,
  });
  const note = canonicalForensicJson(record);
  if (note.length > MAX_VIEW_NOTE_CHARACTERS) throw new ForensicHttpError("The saved view exceeds the 8,000-character note bound.", 413);
  const event: ForensicAuditEvent = { id: randomUUID(), caseId, kind: "human-note", actor: "local-analyst", at, subjectId: caseId, details: { note, supersedes: null } };
  appendForensicAudit(event);
  return { id: event.id, at, record };
}

/** The ordinary note writer keeps this schema for the workspace, so a hand-written note cannot pose as a saved view. */
export function assertOrdinarySceneViewNote(note: string): void {
  if (isSceneViewNote(note)) throw new ForensicHttpError("Save scene views from the scene workspace; a note cannot carry one.", 400);
}
