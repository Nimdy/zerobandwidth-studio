/** What the scene workspace can open, browser-safe. A source is either the retained LEGO 30K research scene (unchanged,
 * lib/forensics/scene-workspace.ts) or one case's sealed reconstruction: an F4 `scene-geometry` receipt or a
 * `scene-geometry-incremental` receipt, read through lib/forensics/scene-source-server.ts. Each source carries its identity
 * (method, receipt, hashes). Reconstructed geometry is an estimate from photographs in a relative, model-local gauge; nothing
 * here turns it into a measurement, merges two models, or fills an area the photographs do not support. */
import type { Mat3, Vec3 } from "./geometry-types";
import { RECONSTRUCTION_MAX_GAUSSIANS, RECONSTRUCTION_PLY_BYTES_PER_GAUSSIAN, RECONSTRUCTION_PLY_LIMIT } from "./reconstruction-limits";
import { browserCameraProjection, browserCameraWorld, browserViewportCalibration, browserWorldToResearch } from "./research-browser-camera";
import type { ResearchCameraPose, ResearchScene } from "./research-scene-types";
import { EVIDENCE_TIERS, type EvidenceTier } from "./scene-workspace";

export const SCENE_SOURCE_SCHEMA = "forensic-scene-source/v1";
export const RECONSTRUCTION_METHODS = Object.freeze(["scene-geometry", "scene-geometry-incremental", "learned-geometry"] as const);
export type ReconstructionMethod = (typeof RECONSTRUCTION_METHODS)[number];
export const RECONSTRUCTION_METHOD_LABEL: Readonly<Record<ReconstructionMethod, string>> = Object.freeze({
  "scene-geometry": "F4 reference geometry · scene-geometry/v1",
  "scene-geometry-incremental": "Incremental reconstruction · scene-geometry-incremental/v1",
  "learned-geometry": "DA3-BASE learned geometry · learned-geometry-da3-base/v1",
});
/** The workspace heading of each method. */
export const RECONSTRUCTION_METHOD_TITLE: Readonly<Record<ReconstructionMethod, string>> = Object.freeze({
  "scene-geometry": "F4 reference geometry", "scene-geometry-incremental": "Incremental reconstruction", "learned-geometry": "DA3-BASE learned geometry",
});
export function isReconstructionMethod(value: unknown): value is ReconstructionMethod { return typeof value === "string" && (RECONSTRUCTION_METHODS as readonly string[]).includes(value); }

/** A triangulated point observed in fewer than this many photographs is drawn as "inferred / weakly supported". The count
 * is the point's recorded track length (one observation per photograph), never a guess. */
export const WEAK_SUPPORT_MIN_PHOTOS = 3;
/** The workspace draws at most this many points of one model, longest tracks first; the sealed record keeps every point. */
export const MAX_DRAWN_POINTS_PER_MODEL = 50_000;

export const reconstructionListEndpoint = (caseId: string) => `/api/forensics/cases/${caseId}/reconstructions`;
export const reconstructionEndpoint = (caseId: string, receiptId: string) => `${reconstructionListEndpoint(caseId)}/${receiptId}`;
export const sceneViewsEndpoint = (caseId: string, receiptId: string) => `${reconstructionEndpoint(caseId, receiptId)}/views`;
/** The verified stream of the splat one settled `gaussian-reconstruction/v1` receipt trained from this reconstruction. */
export const reconstructionSplatEndpoint = (caseId: string, receiptId: string, splatReceiptId: string) => `${reconstructionEndpoint(caseId, receiptId)}/splat?receipt=${splatReceiptId}`;

/* ---------- The trained splat: its own evidence standing ---------- */

/** The layout the reconstruction job writes (forensics-server/reference_reconstruction/incremental.py PLY_LAYOUT): 62 float32
 * fields per Gaussian, SH degree 3; the same fields as the LEGO browser derivative, so the same decoder and renderer draw it. */
export const SPLAT_FORMAT = "inria-3dgs-ply-f32/v1";
export const SPLAT_PLY_FIELDS = RECONSTRUCTION_PLY_BYTES_PER_GAUSSIAN / 4;
/** The display bound is the job's own cap (reconstruction-limits.ts): any PLY a settled gaussian-reconstruction/v1 receipt can
 * seal is drawn in full, SH degree 3 included; a larger binding cannot have come from the job and is refused. */
export const SPLAT_MAX_BYTES = RECONSTRUCTION_PLY_LIMIT;
/** The most Gaussians a configuration the job's policy admits can export. */
export const SPLAT_MAX_GAUSSIANS = RECONSTRUCTION_MAX_GAUSSIANS;
/** How the workspace names what a splat is. It is neither the photographs nor the estimated geometry. */
export const SPLAT_STANDING = "Appearance at estimated poses, not a measurement";
/** The reconstruction workspace's ladder: the shared five tiers, with the splat's own standing between estimated geometry and
 * what is inferred. A splat is fitted to the photographs at the recovered cameras; it shows how the scene looks from those
 * poses, and measures no surface, position or distance. */
export type ReconstructionTier = EvidenceTier | "appearance";
export const RECONSTRUCTION_EVIDENCE_TIERS: readonly { readonly id: ReconstructionTier; readonly label: string; readonly definition: string }[] = Object.freeze([
  EVIDENCE_TIERS[0], EVIDENCE_TIERS[1],
  { id: "appearance", label: "Appearance", definition: `${SPLAT_STANDING}: a Gaussian splat fitted to the photographs at their estimated cameras. It shows how the scene looks from those poses; it measures no surface, position or distance.` },
  ...EVIDENCE_TIERS.slice(2),
]);

/** Reads the splat route's answer whole, within its bound, and refuses it unless its length and SHA-256 are the bound ones.
 * The server hashed the same bytes before and while sending them; this is the browser's own check before anything decodes. */
export async function readVerifiedSplat(response: Response, asset: { readonly sha256: string; readonly byteLength: number }, progress?: (fraction: number) => void): Promise<ArrayBuffer> {
  if (!response.ok || !response.body) throw new Error(`The splat is unavailable (${response.status}).`);
  if (response.headers.get("x-content-sha256") !== asset.sha256) throw new Error("The splat response names another SHA-256 than the one bound.");
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength; if (total > asset.byteLength) throw new Error("The splat exceeds its bound byte length.");
      chunks.push(value); progress?.(total / asset.byteLength);
    }
  } finally { reader.releaseLock(); }
  if (total !== asset.byteLength) throw new Error("The splat's byte length differs from the bound one.");
  const bytes = new Uint8Array(total); let at = 0; for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), n => n.toString(16).padStart(2, "0")).join("");
  if (digest !== asset.sha256) throw new Error("The splat's SHA-256 differs from the bound one; nothing is drawn.");
  return bytes.buffer;
}
export const reconstructionWorkspaceRoute = (caseId: string, receiptId: string) => `/rnd/forensics/scene/case/${caseId}/${receiptId}`;

/** Who made a source and from what: shown in the workspace's top bar for every source. */
export interface SceneSourceIdentity {
  readonly kind: "research-scene" | "case-reconstruction";
  readonly method: string; readonly methodLabel: string;
  /** The sealed receipt the source was read from; null when none was ever recorded (the retained research archive). */
  readonly receiptId: string | null; readonly caseId: string | null;
  readonly hashes: readonly { readonly label: string; readonly value: string }[];
  readonly note: string;
}

/** The retained LEGO 30K research scene as a source. Its process left no execution receipt; that is said, not invented. */
export function researchSceneIdentity(scene: Pick<ResearchScene, "id" | "checkpoint" | "configuration" | "provenance">): SceneSourceIdentity {
  return {
    kind: "research-scene", method: "retained-gaussian-research-checkpoint", methodLabel: "Retained Gaussian research reconstruction",
    receiptId: null, caseId: null, note: "A retained research archive: no execution receipt was recorded for it and no case cites it.",
    hashes: [{ label: "Checkpoint SHA-256", value: scene.checkpoint.sha256 }, { label: "Configuration SHA-256", value: scene.configuration.sha256 },
      { label: "Binding SHA-256", value: scene.provenance.bindingSha256 }],
  };
}

export type PhotoOutcome = "registered" | "registered-other-model" | "not-registered" | "rejected";
export interface ReconstructionPhoto {
  readonly frameId: string; readonly inputOrder: number; readonly sourceKind: string; readonly width: number; readonly height: number;
  readonly displaySha256: string; readonly nativeSha256: string;
  /** The display proxy the reconstruction read (a normalized derivative); the acquired original is never altered or served here. */
  readonly url: string;
  readonly outcome: PhotoOutcome; readonly models: readonly number[]; readonly reasons: readonly string[]; readonly guardFlagged: boolean;
}
export interface ReconstructionCamera {
  readonly frameId: string; readonly modelIndex: number; readonly cameraModel: string; readonly params: readonly number[];
  readonly fx: number; readonly fy: number; readonly cx: number; readonly cy: number; readonly width: number; readonly height: number;
  /** The intrinsics claim exactly as labelled by the method (assumed, metadata prior, estimated, calibration). */
  readonly intrinsicsLabel: string; readonly intrinsicsStatus: string;
  readonly worldToCameraR: Mat3; readonly worldToCameraT: Vec3; readonly center: Vec3;
  readonly reprojectionRmsPx: number | null; readonly observations: number | null;
  readonly guard: { readonly flagged: boolean; readonly reason: string | null } | null;
}
export interface ReconstructionPoints {
  /** Points the sealed model holds, and how many of them are drawn (longest tracks first). */
  readonly recorded: number; readonly drawn: number;
  readonly positions: readonly number[]; readonly trackLengths: readonly number[];
  /** Recorded colour per point (r, g, b in 0–255), or -1 triples where the record holds none. */
  readonly recordedRgb: readonly number[];
  /** Where each point can be read in a photograph of its own model: photo index (-1 none) and pixel x, y. The workspace reads
   * the display proxy there for a display colour; it is never presented as a measured colour. */
  readonly samplePhoto: readonly number[]; readonly sampleXY: readonly number[];
}
export interface ReconstructionModel {
  readonly index: number; readonly primary: boolean; readonly status: string; readonly gauge: string; readonly label: string;
  readonly cameras: readonly ReconstructionCamera[]; readonly orientationOnly: readonly string[];
  readonly points: ReconstructionPoints; readonly reprojectionRmsPx: number | null; readonly guardFlaggedFrameIds: readonly string[];
  /** The thresholds that started an incremental model (step 0 declared, 1–4 COLMAP's relaxation), as recorded; null for F4. */
  readonly initialization: ModelInitialization | null;
}
export interface ModelInitialization { readonly relaxationStep: number; readonly relaxed: boolean; readonly initMinNumInliers: number; readonly initMinTriAngleDegrees: number }
/** The splat drawn over a reconstruction, or why none is. Available only for a settled `gaussian-reconstruction/v1` receipt of
 * the same case trained from exactly this reconstruction's sealed geometry record, after its PLY's SHA-256 and length were
 * checked against the artifact, the job's report and the bytes on disk. It sits in the primary model's gauge. */
export type SplatBinding =
  | { readonly available: false; readonly reason: string }
  | { readonly available: true; readonly receiptId: string; readonly sealedAt: string; readonly configId: string; readonly modelIndex: number;
      readonly gaussians: number; readonly shDegree: 3; readonly standing: "appearance"; readonly label: typeof SPLAT_STANDING;
      readonly asset: { readonly id: string; readonly format: typeof SPLAT_FORMAT; readonly sha256: string; readonly byteLength: number; readonly url: string } };
export interface ReconstructionSource {
  readonly schema: typeof SCENE_SOURCE_SCHEMA; readonly kind: "case-reconstruction";
  readonly caseId: string; readonly caseTitle: string; readonly receiptId: string; readonly method: ReconstructionMethod; readonly sealedAt: string;
  readonly identity: SceneSourceIdentity; readonly summary: string; readonly notice: string | null;
  readonly photos: readonly ReconstructionPhoto[]; readonly models: readonly ReconstructionModel[];
  /** The wide-baseline guard as recorded: its verbatim rule and the two declared thresholds (null when the record omits them). */
  readonly guard: { readonly rule: string; readonly minSharedPoints: number | null; readonly maxViewAngleDegrees: number | null; readonly flaggedFrameIds: readonly string[] } | null;
  readonly mergeReason: string | null; readonly weakSupportMinPhotos: number;
  readonly coordinateSystem: { readonly scale: "relative"; readonly poseConvention: "world-to-camera"; readonly cameraAxes: "x-right-y-down-z-forward" };
  readonly splat: SplatBinding; readonly limitations: readonly string[]; readonly diagnostics: readonly string[];
}

class SourceError extends Error { readonly status = 409; }
const bad = (what: string): never => { throw new SourceError(`The reconstruction source is invalid: ${what}.`); };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const vec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(finite);
const mat3 = (v: unknown): v is Mat3 => Array.isArray(v) && v.length === 3 && v.every(vec3);

/** The client's boundary: the route's answer is refused, not adapted, when its shape or its camera geometry is wrong. */
export function parseReconstructionSource(value: unknown): ReconstructionSource {
  if (!isObject(value) || value.schema !== SCENE_SOURCE_SCHEMA || value.kind !== "case-reconstruction" || !isReconstructionMethod(value.method)) return bad("schema, kind or method");
  if (!isObject(value.identity) || value.identity.receiptId !== value.receiptId || !Array.isArray(value.identity.hashes) || !value.identity.hashes.length) return bad("identity");
  if (!Array.isArray(value.photos) || !value.photos.length || !Array.isArray(value.models)) return bad("photos or models");
  const ids = new Set<string>();
  for (const p of value.photos as unknown[]) {
    if (!isObject(p) || typeof p.frameId !== "string" || ids.has(p.frameId) || !["registered", "registered-other-model", "not-registered", "rejected"].includes(p.outcome as string)
      || typeof p.url !== "string" || !p.url.startsWith("/api/forensics/artifacts/") || !Array.isArray(p.reasons)) return bad("a photograph");
    if (p.outcome !== "registered" && p.outcome !== "registered-other-model" && !(p.reasons as unknown[]).length) return bad("a photograph outside every model carries no reason");
    ids.add(p.frameId);
  }
  (value.models as unknown[]).forEach((m, index) => {
    if (!isObject(m) || m.index !== index || !Array.isArray(m.cameras) || !isObject(m.points)) return bad("a model");
    for (const c of m.cameras as unknown[]) {
      if (!isObject(c) || typeof c.frameId !== "string" || !ids.has(c.frameId) || c.modelIndex !== index || !mat3(c.worldToCameraR) || !vec3(c.worldToCameraT) || !vec3(c.center)
        || ![c.fx, c.fy, c.cx, c.cy, c.width, c.height].every(finite) || (c.fx as number) <= 0 || (c.fy as number) <= 0 || typeof c.intrinsicsLabel !== "string" || !c.intrinsicsLabel) return bad("a camera");
    }
    const pts = m.points as Record<string, unknown>, n = pts.drawn as number;
    if (!Number.isSafeInteger(n) || n < 0 || !Array.isArray(pts.positions) || pts.positions.length !== 3 * n || !Array.isArray(pts.trackLengths) || pts.trackLengths.length !== n
      || !Array.isArray(pts.recordedRgb) || pts.recordedRgb.length !== 3 * n || !Array.isArray(pts.samplePhoto) || pts.samplePhoto.length !== n || !Array.isArray(pts.sampleXY) || pts.sampleXY.length !== 2 * n
      || !(pts.positions as unknown[]).every(finite)) return bad("a model's points");
    const init = m.initialization;
    if (init !== null && (!isObject(init) || !Number.isSafeInteger(init.relaxationStep) || init.relaxed !== (init.relaxationStep as number) > 0
      || !Number.isSafeInteger(init.initMinNumInliers) || !finite(init.initMinTriAngleDegrees))) return bad("a model's initialization");
  });
  const guard = value.guard;
  if (guard !== null && (!isObject(guard) || typeof guard.rule !== "string" || !Array.isArray(guard.flaggedFrameIds)
    || ![guard.minSharedPoints, guard.maxViewAngleDegrees].every(v => v === null || (finite(v) && (v as number) > 0)))) return bad("the guard");
  const splat = value.splat;
  if (!isObject(splat) || (splat.available === false ? typeof splat.reason !== "string" || !splat.reason : splat.available !== true)) return bad("the splat binding");
  if (splat.available) {
    const asset = splat.asset, primary = (value.models as Record<string, unknown>[]).findIndex(m => m.primary === true);
    if (!isObject(asset) || typeof splat.receiptId !== "string" || asset.format !== SPLAT_FORMAT || typeof asset.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(asset.sha256)
      || !Number.isSafeInteger(asset.byteLength) || (asset.byteLength as number) < 1 || (asset.byteLength as number) > SPLAT_MAX_BYTES
      || asset.url !== reconstructionSplatEndpoint(value.caseId as string, value.receiptId as string, splat.receiptId)
      || !Number.isSafeInteger(splat.gaussians) || (splat.gaussians as number) < 1 || (splat.gaussians as number) > SPLAT_MAX_GAUSSIANS || (splat.gaussians as number) * SPLAT_PLY_FIELDS * 4 >= (asset.byteLength as number)
      || splat.shDegree !== 3 || splat.standing !== "appearance" || splat.label !== SPLAT_STANDING || primary < 0 || splat.modelIndex !== primary) return bad("the splat binding");
  }
  return value as unknown as ReconstructionSource;
}

/** The OpenCV pose and pixel intrinsics of one recovered camera, in its own model's gauge. */
export function reconstructionCameraPose(camera: Pick<ReconstructionCamera, "fx" | "fy" | "cx" | "cy" | "width" | "height" | "worldToCameraR" | "worldToCameraT">): ResearchCameraPose {
  const R = camera.worldToCameraR, t = camera.worldToCameraT;
  return { width: camera.width, height: camera.height, K: [camera.fx, 0, camera.cx, 0, camera.fy, camera.cy, 0, 0, 1],
    w2c: [R[0][0], R[0][1], R[0][2], t[0], R[1][0], R[1][1], R[1][2], t[1], R[2][0], R[2][1], R[2][2], t[2], 0, 0, 0, 1] };
}

/** "Look through" a recovered camera: the browser camera's world matrix and projection, both row-major for THREE, so the
 * view matches that camera's pose and intrinsics exactly. Models are drawn apart, each moved by its display offset; the
 * offset is added here so the view lands where that model is drawn. The photograph's rectangle uses the same uniform
 * letterbox as the calibration. Lens distortion, where a model records it, is not drawn. */
/** A rectangle of the viewport, in its pixels, that nothing covers (the stage between the side panels, above the filmstrip). */
export interface ViewportArea { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** The browser camera that sits exactly on a recovered camera: its world matrix (plus the model's display offset), and a
 * projection that draws the photograph's frame uniformly scaled and centred in `area` (the whole viewport by default), so
 * the photograph laid over `photoRect` lines up with the drawn geometry and stays clear of whatever covers the rest. */
export function lookThroughView(camera: ReconstructionCamera, offset: Vec3, viewportWidth: number, viewportHeight: number, area?: ViewportArea) {
  const pose = reconstructionCameraPose(camera), world = browserCameraWorld(pose);
  const cameraToWorld = world.map((value, i) => i === 3 ? value + offset[0] : i === 7 ? value + offset[1] : i === 11 ? value + offset[2] : value);
  if (!area) {
    const calibration = browserViewportCalibration(pose, viewportWidth, viewportHeight), scale = Math.min(viewportWidth / camera.width, viewportHeight / camera.height);
    return {
      cameraToWorld, calibration, projection: browserCameraProjection(calibration, viewportWidth, viewportHeight),
      photoRect: { left: (viewportWidth - camera.width * scale) / 2, top: (viewportHeight - camera.height * scale) / 2, width: camera.width * scale, height: camera.height * scale },
    };
  }
  if (![area.left, area.top, area.width, area.height].every(Number.isFinite) || area.width <= 0 || area.height <= 0) throw new Error("Invalid viewport area.");
  const scale = Math.min(area.width / camera.width, area.height / camera.height), K = pose.K;
  const left = area.left + (area.width - camera.width * scale) / 2, top = area.top + (area.height - camera.height * scale) / 2;
  const calibration = [K[0] * scale, K[1] * scale, K[2] * scale + left, K[3] * scale, K[4] * scale, K[5] * scale + top, 0, 0, 1];
  return {
    cameraToWorld, calibration, projection: browserCameraProjection(calibration, viewportWidth, viewportHeight),
    photoRect: { left, top, width: camera.width * scale, height: camera.height * scale },
  };
}

/** Where the workspace opens when a trained splat is bound: inside the reconstructed scene, on one registered camera of the
 * splat's model, at its recorded pose and intrinsics, with no photograph laid over it. From outside every camera a real
 * splat is a ball of large background Gaussians with the scene buried inside; from a camera it trained on, it looks like the
 * place. `pivot` is where orbit and dolly turn, in that model's own gauge (the display offset is added where it is drawn). */
export interface OpeningView {
  readonly camera: ReconstructionCamera;
  /** Drawn points of the model in front of the camera and inside its photograph. */
  readonly visiblePoints: number;
  /** Along the camera's view axis: the median depth of those points, or, when it sees none, of the model's centre. */
  readonly pivotDepth: number; readonly pivot: Vec3;
}

/** The camera that sees the most of its model's drawn points wins (ties: the earliest photograph); the pivot sits on its view
 * axis at the median depth of the points it sees. Without a bound splat (or a camera) there is no opening view: the
 * workspace opens on Fit, as it always has. */
export function openingView(source: Pick<ReconstructionSource, "splat" | "models" | "photos">): OpeningView | null {
  if (!source.splat.available) return null;
  const model = source.models[source.splat.modelIndex];
  if (!model?.cameras.length) return null;
  const order = new Map(source.photos.map(p => [p.frameId, p.inputOrder])), pts = model.points.positions;
  const depthsSeenBy = (c: ReconstructionCamera) => {
    const R = c.worldToCameraR, t = c.worldToCameraT, depths: number[] = [];
    for (let i = 0; i + 2 < pts.length; i += 3) {
      const x = pts[i], y = pts[i + 1], z = pts[i + 2], zc = R[2][0] * x + R[2][1] * y + R[2][2] * z + t[2];
      if (!(zc > 1e-9)) continue;
      const u = c.fx * (R[0][0] * x + R[0][1] * y + R[0][2] * z + t[0]) / zc + c.cx, v = c.fy * (R[1][0] * x + R[1][1] * y + R[1][2] * z + t[1]) / zc + c.cy;
      if (u >= 0 && u < c.width && v >= 0 && v < c.height) depths.push(zc);
    }
    return depths;
  };
  let camera = model.cameras[0], depths = depthsSeenBy(camera), first = order.get(camera.frameId) ?? Infinity;
  for (const candidate of model.cameras.slice(1)) {
    const seen = depthsSeenBy(candidate), at = order.get(candidate.frameId) ?? Infinity;
    if (seen.length > depths.length || (seen.length === depths.length && at < first)) { camera = candidate; depths = seen; first = at; }
  }
  const R = camera.worldToCameraR, C = camera.center, forward: Vec3 = [R[2][0], R[2][1], R[2][2]];
  let pivotDepth: number;
  if (depths.length) {
    depths.sort((a, b) => a - b); const mid = depths.length >> 1;
    pivotDepth = depths.length % 2 ? depths[mid] : (depths[mid - 1] + depths[mid]) / 2;
  } else {
    // No drawn point in view: the model's centre (its points, else its cameras) along the view axis, kept in front.
    const centre = [0, 0, 0]; let n = 0;
    if (pts.length >= 3) { for (let i = 0; i + 2 < pts.length; i += 3) { centre[0] += pts[i]; centre[1] += pts[i + 1]; centre[2] += pts[i + 2]; n++; } }
    else for (const c of model.cameras) { centre[0] += c.center[0]; centre[1] += c.center[1]; centre[2] += c.center[2]; n++; }
    const d = centre.map((v, a) => v / n - C[a]), along = d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2];
    pivotDepth = along > 1e-6 ? along : Math.max(1e-3, Math.hypot(d[0], d[1], d[2]));
  }
  return { camera, visiblePoints: depths.length, pivotDepth, pivot: [C[0] + pivotDepth * forward[0], C[1] + pivotDepth * forward[1], C[2] + pivotDepth * forward[2]] };
}

/** The pixel intrinsics an OpenGL projection (row-major, as browserCameraProjection writes it or THREE's own perspective)
 * draws with on a viewport of this size. Skew is not carried. */
export function intrinsicsFromProjection(projection: readonly number[], width: number, height: number) {
  if (projection.length !== 16 || !projection.every(Number.isFinite) || !(width > 0 && height > 0)) throw new Error("Invalid browser projection.");
  return { width: Math.round(width), height: Math.round(height), fx: projection[0] * width / 2, fy: projection[5] * height / 2, cx: (1 - projection[2]) * width / 2, cy: (projection[6] + 1) * height / 2 };
}

/** The browser's current viewpoint, back in one model's gauge and the OpenCV convention, with the pinhole intrinsics the
 * viewport draws with. It is a viewpoint an analyst chose, not a recovered camera. */
export function viewpointFromBrowser(cameraToWorld: readonly number[], projection: readonly number[], offset: Vec3, width: number, height: number) {
  if (cameraToWorld.length !== 16 || !cameraToWorld.every(Number.isFinite)) throw new Error("Invalid browser camera matrix.");
  const intrinsics = intrinsicsFromProjection(projection, width, height);
  if (!(intrinsics.fx > 0 && intrinsics.fy > 0)) throw new Error("Invalid browser projection.");
  const m = cameraToWorld, position: Vec3 = [m[3] - offset[0], m[7] - offset[1], m[11] - offset[2]];
  // THREE camera-to-world [Rt | c] (row-major) → world-to-camera [R | -R c], then the camera Y/Z flip to OpenCV.
  const Rgl: Mat3 = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
  const tgl = Rgl.map(row => -(row[0] * position[0] + row[1] * position[1] + row[2] * position[2]));
  const cv = browserWorldToResearch([...Rgl[0], tgl[0], ...Rgl[1], tgl[1], ...Rgl[2], tgl[2], 0, 0, 0, 1]);
  return {
    worldToCameraR: [[cv[0], cv[1], cv[2]], [cv[4], cv[5], cv[6]], [cv[8], cv[9], cv[10]]] as Mat3,
    worldToCameraT: [cv[3], cv[7], cv[11]] as Vec3, center: position, intrinsics,
  };
}

/** Each model sits in its own similarity gauge, so models are drawn side by side, never on top of each other: the primary
 * (or first) model stays at the origin and every other model is moved along +X past the previous one. The offset is a
 * display placement only, stated in the workspace, and is removed again before any viewpoint is saved. */
export function modelDisplayOffsets(models: readonly Pick<ReconstructionModel, "cameras" | "points">[]): Vec3[] {
  const bounds = models.map(model => {
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (const c of model.cameras) { xs.push(c.center[0]); ys.push(c.center[1]); zs.push(c.center[2]); }
    for (let i = 0; i < model.points.positions.length; i += 3) { xs.push(model.points.positions[i]); ys.push(model.points.positions[i + 1]); zs.push(model.points.positions[i + 2]); }
    if (!xs.length) return { min: 0, max: 0, radius: 1 };
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs));
    return { min: Math.min(...xs), max: Math.max(...xs), radius: Math.max(span / 2, 1e-6) };
  });
  const offsets: Vec3[] = []; let edge = 0;
  bounds.forEach((b, i) => {
    if (i === 0) { offsets.push([0, 0, 0]); edge = b.max; return; }
    const gap = Math.max(b.radius, bounds[i - 1].radius) * .6, x = edge + gap - b.min;
    offsets.push([x, 0, 0]); edge = b.max + x;
  });
  return offsets;
}

export type ReconstructionLayerId = "splat" | "photos" | "cameras" | "points" | "weakPoints" | "guard";
export interface ReconstructionLayer { readonly id: ReconstructionLayerId; readonly label: string; readonly tier: ReconstructionTier; readonly description: string; readonly available: boolean; readonly reason: string | null; readonly defaultVisible: boolean }

/** What the stage draws. While the browser camera is aligned with a recovered camera, the photo quads and frustum lines
 * (and the selection outline) are hidden so the photograph is read against the points alone, which is what shows whether
 * the alignment holds. With no photograph laid over (the opening view over a splat) they stay hidden too: the camera's
 * own quad sits on its image plane and would cover the whole view. The layer switches apply again once the view leaves. */
export function stageVisibility(layers: Readonly<Record<ReconstructionLayerId, boolean>>, look: { aligned: boolean }) {
  return {
    photos: layers.photos && !look.aligned,
    cameras: layers.cameras && !look.aligned,
    selection: !look.aligned,
    points: layers.points,
    weakPoints: layers.weakPoints,
  };
}

/** How many drawn points each model holds at or above, and below, the declared support threshold. */
export function pointSupport(source: Pick<ReconstructionSource, "models" | "weakSupportMinPhotos">) {
  let strong = 0, weak = 0;
  for (const model of source.models) for (const length of model.points.trackLengths) { if (length >= source.weakSupportMinPhotos) strong++; else weak++; }
  return { strong, weak };
}

/** The layers drawn over a user reconstruction, each at its evidence standing. Photographs are observed; cameras and
 * triangulated points are estimated from them; thinly supported points are inferred. A trained splat is its own standing:
 * appearance at estimated poses, drawn under the cameras and points, which stay switchable on top of it. */
export function reconstructionLayers(source: ReconstructionSource): ReconstructionLayer[] {
  const cameras = source.models.reduce((n, m) => n + m.cameras.length, 0), { strong, weak } = pointSupport(source), N = source.weakSupportMinPhotos;
  const flagged = source.guard?.flaggedFrameIds.length ?? 0, splat = source.splat;
  return [
    { id: "splat", label: "Gaussian splat", tier: "appearance", available: splat.available, reason: splat.available ? null : splat.reason, defaultVisible: true,
      description: splat.available ? `${splat.gaussians.toLocaleString("en-US")} Gaussians fitted to the training photographs at their estimated cameras (receipt ${splat.receiptId.slice(0, 8)}…). ${SPLAT_STANDING}: it shows how the scene looks from those poses and measures no surface, position or distance.`
        : SPLAT_STANDING },
    // Over a splat the photo quads start off: orbiting from the opening view puts them, opaque, right in front of the scene the
    // splat already shows. The switch stays; without a splat they start on, as before.
    { id: "photos", label: "Source photographs", tier: "observed", available: cameras > 0, reason: cameras ? null : "No photograph was registered, so none has a place in the scene.", defaultVisible: !splat.available,
      description: "Each registered photograph on its recovered frustum. The pixels are observed; where they sit is estimated." },
    { id: "cameras", label: "Recovered cameras", tier: "reconstructed", available: cameras > 0, reason: cameras ? null : "No camera was recovered.", defaultVisible: true,
      description: `${cameras} camera pose${cameras === 1 ? "" : "s"} estimated from the photographs, in relative scale. An estimate, not a surveyed position.` },
    { id: "points", label: "Triangulated points", tier: "reconstructed", available: strong > 0, reason: strong ? null : `No drawn point is seen in ${N} or more photographs.`, defaultVisible: true,
      description: `${strong.toLocaleString("en-US")} points seen in ${N} or more photographs. Positions are estimated, never measured; colour is read from a photograph for display.` },
    { id: "weakPoints", label: "Inferred · weakly supported points", tier: "inferred", available: weak > 0, reason: weak ? null : `Every drawn point is seen in ${N} or more photographs.`, defaultVisible: true,
      description: `${weak.toLocaleString("en-US")} points seen in fewer than ${N} photographs (declared threshold N = ${N}; each count is the point's recorded track length). Drawn faint.` },
    { id: "guard", label: "Wide-baseline guard flags", tier: "inferred", available: source.guard !== null, defaultVisible: true,
      reason: source.guard ? null : "This method records no wide-baseline guard.",
      description: flagged ? `${flagged} registration${flagged === 1 ? " is" : "s are"} flagged: no other camera shares enough points from a similar direction. Flags are reported, never used to move or delete a camera.`
        : "The guard flagged no registration." },
  ];
}

export interface TierEntry { readonly label: string; readonly detail: string }
/** What a user reconstruction holds at each standing. The hypothetical tier stays empty and says "none". */
/** The wide-baseline guard in words, with the thresholds the record declared. The verbatim rule stays on record under
 * limitations and diagnostics; when a threshold is missing the sentence says "the declared" rather than inventing one. */
export function guardRuleInWords(guard: NonNullable<ReconstructionSource["guard"]>): string {
  const points = guard.minSharedPoints !== null ? `at least ${guard.minSharedPoints}` : "the declared number of";
  const angle = guard.maxViewAngleDegrees !== null ? `${guard.maxViewAngleDegrees} degrees` : "the declared angle";
  return `A registered photograph is flagged when no other photograph in its model shares ${points} 3D points with it while looking within ${angle} of its direction. Flags are reported, never used to move or delete a camera.`;
}

export function reconstructionTierInventory(source: ReconstructionSource): Record<ReconstructionTier, TierEntry[]> {
  const registered = source.photos.filter(p => p.outcome === "registered" || p.outcome === "registered-other-model").length;
  const outside = source.photos.length - registered, cameras = source.models.reduce((n, m) => n + m.cameras.length, 0), { strong, weak } = pointSupport(source);
  const kept = source.models.filter(m => m.status === "kept").length, N = source.weakSupportMinPhotos;
  return {
    observed: [{ label: `${source.photos.length} source photograph${source.photos.length === 1 ? "" : "s"}`, detail: "The display proxies the method read. The acquired originals are kept unaltered in the case." }],
    reconstructed: [
      { label: `${cameras} estimated camera pose${cameras === 1 ? "" : "s"}`, detail: "Recovered from the photographs alone, in relative scale; not surveyed and not a calibration." },
      { label: `${strong.toLocaleString("en-US")} triangulated points`, detail: `Seen in ${N} or more photographs. Estimated positions.` },
      ...(kept > 1 ? [{ label: `${kept} separate models`, detail: source.mergeReason ?? "Each model has its own gauge; they are never merged or aligned." }] : []),
    ],
    appearance: source.splat.available ? [{ label: `Gaussian splat · ${source.splat.gaussians.toLocaleString("en-US")} Gaussians`,
      detail: `${SPLAT_STANDING}. Fitted to the training photographs at their estimated cameras by receipt ${source.splat.receiptId.slice(0, 8)}…; research reconstruction, unqualified, relative scale.` }] : [],
    inferred: [
      { label: `${weak.toLocaleString("en-US")} weakly supported points`, detail: `Seen in fewer than ${N} photographs.` },
      ...(source.guard?.flaggedFrameIds.length ? [{ label: `${source.guard.flaggedFrameIds.length} guard-flagged registrations`, detail: guardRuleInWords(source.guard) }] : []),
    ],
    hypothetical: [],
    unknown: [
      { label: "Every area without photographic support", detail: "Nothing is drawn, filled or completed where no photograph saw the scene." },
      { label: "Physical scale, units and true positions", detail: "The gauge is relative; nothing ties it to metres." },
      ...(outside ? [{ label: `Poses of ${outside} photograph${outside === 1 ? "" : "s"} outside every model`, detail: "Not registered or rejected; each reason is listed with the photograph." }] : []),
    ],
  };
}

/* ---------- Saved views ---------- */

export const SCENE_VIEW_SCHEMA = "forensic-scene-view/v1";
export const SCENE_VIEW_ORIGINS = Object.freeze(["recovered-camera", "free-viewpoint"] as const);
export type SceneViewOrigin = (typeof SCENE_VIEW_ORIGINS)[number];
export interface SceneViewIntrinsics { readonly width: number; readonly height: number; readonly fx: number; readonly fy: number; readonly cx: number; readonly cy: number; readonly claim: string }
/** A named viewpoint saved in the case: where to look from, in one model's gauge. It is the analyst's choice of viewpoint,
 * not evidence about the scene. Later these become Film location references (not wired). */
export interface SceneViewRecord {
  readonly schema: typeof SCENE_VIEW_SCHEMA; readonly caseId: string; readonly name: string; readonly origin: SceneViewOrigin; readonly frameId: string | null;
  readonly source: { readonly receiptId: string; readonly method: ReconstructionMethod; readonly geometrySha256: string; readonly modelIndex: number; readonly gauge: string };
  readonly pose: { readonly convention: "world-to-camera; x-right-y-down-z-forward"; readonly worldToCameraR: Mat3; readonly worldToCameraT: Vec3; readonly center: Vec3 };
  readonly intrinsics: SceneViewIntrinsics; readonly standing: "ANALYST_VIEWPOINT"; readonly createdAt: string;
}
export interface SavedSceneView { readonly id: string; readonly at: string; readonly record: SceneViewRecord }

const RECORD_KEYS = ["schema", "caseId", "name", "origin", "frameId", "source", "pose", "intrinsics", "standing", "createdAt"];
const closed = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(k => k in value);

/** True when a note's text claims to be a saved view (the ordinary-note writer refuses those). */
export function isSceneViewNote(note: unknown): boolean {
  if (typeof note !== "string" || !note.trimStart().startsWith("{")) return false;
  try { const value = JSON.parse(note); return isObject(value) && value.schema === SCENE_VIEW_SCHEMA; } catch { return false; }
}

/** The name of a saved view a note carries, for activity lists; null for any other note. */
export function sceneViewNoteName(note: unknown): string | null {
  if (!isSceneViewNote(note)) return null;
  const name = (JSON.parse(note as string) as Record<string, unknown>).name;
  return typeof name === "string" ? name : null;
}

/** A rotation the record can carry: finite, orthonormal, right-handed. */
export function isRotation(R: unknown): R is Mat3 {
  if (!mat3(R)) return false;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const dot = R[i][0] * R[j][0] + R[i][1] * R[j][1] + R[i][2] * R[j][2];
    if (Math.abs(dot - (i === j ? 1 : 0)) > 1e-6) return false;
  }
  const det = R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) - R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) + R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]);
  return Math.abs(det - 1) < 1e-6;
}

export function parseSceneViewRecord(value: unknown): SceneViewRecord {
  const fail = (what: string): never => { throw new SourceError(`Saved scene view is invalid: ${what}.`); };
  if (!isObject(value) || !closed(value, RECORD_KEYS) || value.schema !== SCENE_VIEW_SCHEMA || value.standing !== "ANALYST_VIEWPOINT") return fail("schema");
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 120 || typeof value.caseId !== "string" || typeof value.createdAt !== "string") return fail("name, case or time");
  if (!(SCENE_VIEW_ORIGINS as readonly unknown[]).includes(value.origin) || (value.origin === "recovered-camera") !== (typeof value.frameId === "string") || (value.frameId !== null && typeof value.frameId !== "string")) return fail("origin");
  const s = value.source;
  if (!isObject(s) || !closed(s, ["receiptId", "method", "geometrySha256", "modelIndex", "gauge"]) || typeof s.receiptId !== "string" || !isReconstructionMethod(s.method)
    || typeof s.geometrySha256 !== "string" || !/^[a-f0-9]{64}$/.test(s.geometrySha256) || !Number.isSafeInteger(s.modelIndex) || (s.modelIndex as number) < 0 || typeof s.gauge !== "string") return fail("source");
  const p = value.pose;
  if (!isObject(p) || !closed(p, ["convention", "worldToCameraR", "worldToCameraT", "center"]) || p.convention !== "world-to-camera; x-right-y-down-z-forward" || !isRotation(p.worldToCameraR) || !vec3(p.worldToCameraT) || !vec3(p.center)) return fail("pose");
  const R = p.worldToCameraR as Mat3, t = p.worldToCameraT as Vec3, c = p.center as Vec3;
  for (let i = 0; i < 3; i++) { const expected = -(R[0][i] * t[0] + R[1][i] * t[1] + R[2][i] * t[2]); if (Math.abs(expected - c[i]) > 1e-6 * Math.max(1, Math.abs(expected))) return fail("centre differs from -R^T t"); }
  const k = value.intrinsics;
  if (!isObject(k) || !closed(k, ["width", "height", "fx", "fy", "cx", "cy", "claim"]) || ![k.width, k.height].every(n => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= 16384)
    || ![k.fx, k.fy, k.cx, k.cy].every(finite) || (k.fx as number) <= 0 || (k.fy as number) <= 0 || typeof k.claim !== "string" || !k.claim) return fail("intrinsics");
  return value as unknown as SceneViewRecord;
}
