/** Solver-neutral forensic geometry and browser-safe coordinate operations.
 * No filesystem, network, Node imports, or solver database dependency. */
export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [Vec3, Vec3, Vec3];

export type GeometryJson = null | boolean | string | number | readonly GeometryJson[] | { readonly [key: string]: GeometryJson };
export type GeometryChronology = "timed" | "ordered" | "unordered";
export interface GeometryCamera {
  readonly model: "SIMPLE_PINHOLE" | "PINHOLE" | "SIMPLE_RADIAL" | "RADIAL" | "OPENCV";
  readonly params: readonly number[];
  readonly intrinsicsSource: { readonly status: "known" | "estimated" | "assumed"; readonly source: string; readonly uncertainty: string };
  readonly worldToCameraR: Mat3;
  readonly worldToCameraT: Vec3 | null;
  readonly center: Vec3 | null;
  readonly trackCount: number;
  readonly reprojectionRmsPx: number | null;
}
export interface GeometryFeature {
  readonly id: string; readonly xy: Vec2; readonly scale: number | null; readonly orientation: number | null;
  readonly pointId: string | null; readonly reprojectionErrorPx: number | null;
}
export interface GeometryFrame {
  readonly id: string; readonly sourceEvidenceId: string; readonly streamIndex: number; readonly decodedOrdinal: number;
  readonly pts: string | null; readonly timeBaseNumerator: string | null; readonly timeBaseDenominator: string | null;
  readonly nativeSha256: string; readonly displayProxySha256: string; readonly width: number; readonly height: number;
  readonly ordering: number; readonly state: "registered" | "rejected" | "unregistered"; readonly reasons: readonly string[];
  readonly camera: GeometryCamera | null; readonly features: readonly GeometryFeature[];
  readonly sourceIdentity: { readonly [key: string]: GeometryJson };
}
export interface GeometryPoint {
  readonly id: string; readonly xyz: Vec3; readonly rgb: Vec3 | null; readonly trackLength: number;
  readonly reprojectionErrorPx: number | null; readonly flags: readonly string[];
}
export interface GeometryPair {
  readonly frameA: string; readonly frameB: string;
  readonly counts: { readonly candidate: number; readonly accepted: number; readonly inliers: number; readonly rejected: number };
  readonly models: readonly { readonly kind: "F" | "E" | "H"; readonly matrix: Mat3 | null; readonly inlierCount: number; readonly residualsPx: readonly number[]; readonly limitations: readonly string[] }[];
  readonly matches: readonly { readonly featureA: string; readonly featureB: string; readonly state: "candidate" | "accepted" | "inlier" | "rejected"; readonly residualPx: number | null; readonly reason: string | null }[];
}
export interface GeometryArtifact {
  readonly schema: "forensic-geometry/v1";
  readonly coordinateSystem: { readonly handedness: "right"; readonly cameraAxes: "x-right-y-down-z-forward"; readonly poseConvention: "world-to-camera"; readonly scale: "relative" };
  readonly chronology: GeometryChronology;
  readonly support: { readonly connectedComponents: number | null; readonly medianTriangulationAngleDegrees: number | null; readonly rotationOnly: boolean; readonly staticSceneSupport: "supported" | "insufficient" | "unknown"; readonly intrinsicsStable: boolean | null; readonly degeneracies: readonly string[] };
  readonly frames: readonly GeometryFrame[]; readonly points: readonly GeometryPoint[]; readonly pairs: readonly GeometryPair[];
  readonly diagnostics: readonly string[]; readonly limitations: readonly string[];
}
export interface PathAnalysisArtifact {
  readonly schema: "forensic-path-analysis/v1"; readonly sourceGeometrySha256: string;
  readonly frameIds: readonly string[]; readonly chronology: GeometryChronology;
  readonly classification: { readonly candidate: "rotation-dominant" | "linear" | "arc-like" | "general-curve" | "insufficient-evidence"; readonly label: "rotation-dominant" | "linear" | "arc-like" | "general-curve" | "insufficient-evidence"; readonly status: "provisional" | "qualified" | "unstable" | "insufficient"; readonly reasons: readonly string[] };
  readonly models: { readonly line: ({ readonly points: readonly Vec3[] } & { readonly [key: string]: GeometryJson }) | null; readonly plane: GeometryJson; readonly arc: ({ readonly points: readonly Vec3[] } & { readonly [key: string]: GeometryJson }) | null };
  readonly metrics: { readonly [key: string]: GeometryJson };
  readonly thresholds: GeometryJson; readonly scale: GeometryJson; readonly rotations: GeometryJson;
  readonly support: GeometryArtifact["support"];
  readonly observed: readonly { readonly frameId: string; readonly center: Vec3 | null; readonly worldToCameraR: Mat3 | null; readonly pts: string | null; readonly timeBaseNumerator: string | null; readonly timeBaseDenominator: string | null; readonly timeSeconds: number | null; readonly registered: boolean }[];
  readonly sensitivity: GeometryJson; readonly degeneracies: readonly string[]; readonly limitations: readonly string[];
}

export interface CameraTrajectoryArtifact {
  readonly schema: "camera-trajectory/v1";
  readonly sourceGeometrySha256: string;
  readonly chronology: GeometryChronology;
  readonly coordinateSystem: GeometryArtifact["coordinateSystem"];
  readonly frameIds: readonly string[];
  readonly registeredFrames: readonly { readonly frameId: string; readonly ordering: number; readonly pts: string | null; readonly timeBaseNumerator: string | null; readonly timeBaseDenominator: string | null; readonly worldToCameraR: Mat3; readonly worldToCameraT: Vec3 | null; readonly center: Vec3 | null; readonly support: { readonly trackCount: number; readonly reprojectionRmsPx: number | null } }[];
  readonly registrationGaps: readonly { readonly frameId: string; readonly ordering: number; readonly state: "rejected" | "unregistered"; readonly reasons: readonly string[] }[];
  readonly translationGaps: readonly string[];
  readonly metrics: { readonly [key: string]: GeometryJson };
  readonly rotations: GeometryJson;
  readonly scaleStatus: { readonly mode: "relative"; readonly externalAnchor: null; readonly physicalSpeedAvailable: false };
  readonly limitations: readonly string[];
}

function invalid(message: string): never { throw new Error(`Invalid forensic geometry: ${message}`); }
function object(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid("expected a plain object");
  const result = value as Record<string, unknown>;
  if (keys && Object.keys(result).sort().join("\0") !== [...keys].sort().join("\0")) invalid("missing or unknown fields");
  return result;
}
function array(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) invalid("array exceeds declared bounds"); return value; }
function text(value: unknown, max = 4096): asserts value is string { if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) invalid("invalid text"); }
function id(value: unknown): asserts value is string { text(value, 128); if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value)) invalid("invalid local identity"); }
function hash(value: unknown): void { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) invalid("invalid SHA-256"); }
function number(value: unknown, minimum = -1e15, maximum = 1e15): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || Object.is(value, -0) || value < minimum || value > maximum) invalid("non-finite or out-of-bounds measurement"); }
function integer(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): asserts value is number { number(value, minimum, maximum); if (!Number.isSafeInteger(value)) invalid("integer required"); }
function oneOf(value: unknown, choices: readonly string[]): void { if (typeof value !== "string" || !choices.includes(value)) invalid("unsupported enum"); }
function strings(value: unknown): void { array(value, 256).forEach(entry => text(entry)); }
function vector(value: unknown, size = 3): void { const entries = array(value, size); if (entries.length !== size) invalid("wrong vector dimensions"); entries.forEach(entry => number(entry)); }
function matrix(value: unknown): void { const rows = array(value, 3); if (rows.length !== 3) invalid("wrong matrix dimensions"); rows.forEach(row => vector(row)); }
function nullableMeasurement(value: unknown, minimum = 0): void { if (value !== null) number(value, minimum); }
function unique(values: readonly unknown[], key: (value: unknown) => unknown): void { const ids = values.map(key); if (new Set(ids).size !== ids.length) invalid("duplicate identity"); }
function finiteJson(value: unknown, maximum = 3000000): void {
  let cells = 0;
  function visit(v: unknown, depth = 0): void {
    if (++cells > maximum || depth > 24) invalid("report exceeds finite JSON bounds");
    if (v === null || typeof v === "boolean") return;
    if (typeof v === "number") { number(v); return; }
    if (typeof v === "string") { if (v.length > 16000) invalid("report text exceeds bounds"); return; }
    if (Array.isArray(v)) { v.forEach(x => visit(x, depth + 1)); return; }
    Object.entries(object(v)).forEach(([key, entry]) => { if (key.length > 200) invalid("report key exceeds bounds"); visit(entry, depth + 1); });
  }
  visit(value);
}
function rotation(value: unknown): asserts value is Mat3 {
  matrix(value); const r = value as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(dot3(r[i], r[j]) - Number(i === j)) > 1e-4) invalid("rotation is not orthonormal");
  const determinant = r[0][0] * (r[1][1] * r[2][2] - r[1][2] * r[2][1]) - r[0][1] * (r[1][0] * r[2][2] - r[1][2] * r[2][0]) + r[0][2] * (r[1][0] * r[2][1] - r[1][1] * r[2][0]);
  if (Math.abs(determinant - 1) > 1e-4) invalid("rotation changes handedness");
}
function parseCamera(value: unknown): void {
  const c = object(value, ["model", "params", "intrinsicsSource", "worldToCameraR", "worldToCameraT", "center", "trackCount", "reprojectionRmsPx"]);
  oneOf(c.model, ["SIMPLE_PINHOLE", "PINHOLE", "SIMPLE_RADIAL", "RADIAL", "OPENCV"]);
  const lengths: Record<string, number> = { SIMPLE_PINHOLE: 3, PINHOLE: 4, SIMPLE_RADIAL: 4, RADIAL: 5, OPENCV: 8 };
  const parameters = array(c.params, 8); if (parameters.length !== lengths[c.model as string]) invalid("camera model and parameter count disagree"); parameters.forEach(v => number(v));
  number(parameters[0], Number.MIN_VALUE); if (c.model === "PINHOLE" || c.model === "OPENCV") number(parameters[1], Number.MIN_VALUE);
  const source = object(c.intrinsicsSource, ["status", "source", "uncertainty"]); oneOf(source.status, ["known", "estimated", "assumed"]); text(source.source); text(source.uncertainty);
  rotation(c.worldToCameraR); integer(c.trackCount); nullableMeasurement(c.reprojectionRmsPx);
  if ((c.center === null) !== (c.worldToCameraT === null)) invalid("unobservable translation must not invent a camera center");
  if (c.center !== null) {
    vector(c.center); vector(c.worldToCameraT);
    const expected = cameraCenter(c.worldToCameraR, c.worldToCameraT as Vec3), actual = c.center as Vec3;
    if (Math.hypot(...subtract3(expected, actual)) > 1e-5 * Math.max(1, Math.hypot(...expected))) invalid("camera center disagrees with -R^T t");
  }
}

function parseSupport(value: unknown): void {
  const support = object(value, ["connectedComponents", "medianTriangulationAngleDegrees", "rotationOnly", "staticSceneSupport", "intrinsicsStable", "degeneracies"]);
  if (support.connectedComponents !== null) integer(support.connectedComponents, 0, 64);
  nullableMeasurement(support.medianTriangulationAngleDegrees);
  if (typeof support.medianTriangulationAngleDegrees === "number" && support.medianTriangulationAngleDegrees > 180) invalid("invalid triangulation angle");
  oneOf(support.staticSceneSupport, ["supported", "insufficient", "unknown"]); strings(support.degeneracies);
  if (typeof support.rotationOnly !== "boolean" || (support.intrinsicsStable !== null && typeof support.intrinsicsStable !== "boolean")) invalid("invalid support observation");
}
function exactTimestamp(row: Record<string, unknown>, required: boolean): void {
  const time = [row.pts, row.timeBaseNumerator, row.timeBaseDenominator];
  if (time.some(x => x === null)) { if (!time.every(x => x === null) || required) invalid("incomplete timed identity"); return; }
  if (typeof row.pts !== "string" || !/^-?(0|[1-9][0-9]{0,29})$/.test(row.pts) || row.pts === "-0") invalid("integer PTS must be exact decimal text");
  for (const part of [row.timeBaseNumerator, row.timeBaseDenominator]) if (typeof part !== "string" || !/^[1-9][0-9]{0,19}$/.test(part)) invalid("positive rational time base required");
}
function coordinateSystem(value: unknown): void {
  const c = object(value, ["handedness", "cameraAxes", "poseConvention", "scale"]);
  if (c.handedness !== "right" || c.cameraAxes !== "x-right-y-down-z-forward" || c.poseConvention !== "world-to-camera" || c.scale !== "relative") invalid("unsupported coordinate or scale convention");
}

/** Runtime boundary used by both the server adoption path and the diagnostic view. */
export function parseGeometryArtifact(value: unknown): GeometryArtifact {
  finiteJson(value);
  const r = object(value, ["schema", "coordinateSystem", "chronology", "support", "frames", "points", "pairs", "diagnostics", "limitations"]);
  if (r.schema !== "forensic-geometry/v1") invalid("unsupported schema");
  coordinateSystem(r.coordinateSystem);
  oneOf(r.chronology, ["timed", "ordered", "unordered"]); strings(r.diagnostics); strings(r.limitations);
  parseSupport(r.support);
  const frames = array(r.frames, 64), points = array(r.points, 50000), pairs = array(r.pairs, 2016);
  unique(frames, f => object(f).id); unique(points, p => object(p).id);
  let featureCount = 0, matchCount = 0;
  const byFrame = new Map<string, Record<string, unknown>>(), pointIds = new Set(points.map(p => object(p).id));
  frames.forEach((value, index) => {
    const f = object(value, ["id", "sourceEvidenceId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator", "nativeSha256", "displayProxySha256", "width", "height", "ordering", "state", "reasons", "camera", "features", "sourceIdentity"]);
    id(f.id); if (typeof f.sourceEvidenceId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(f.sourceEvidenceId)) invalid("invalid source evidence identity");
    integer(f.streamIndex, 0, 31); integer(f.decodedOrdinal, 0); integer(f.width, 1, 65536); integer(f.height, 1, 65536); hash(f.nativeSha256); hash(f.displayProxySha256);
    const source = object(f.sourceIdentity, ["id", "sourceEvidenceId", "receiptId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator", "nativeSha256", "displaySha256", "nativeArtifactId", "displayArtifactId", "width", "height", "bitDepth", "nativePixelFormat", "decoderBuild", "conversionPath", "displayConversion", "statistics", "inputOrder"]);
    for (const key of ["id", "sourceEvidenceId", "streamIndex", "decodedOrdinal", "nativeSha256", "width", "height"]) if (source[key] !== f[key]) invalid("display frame disagrees with exact source identity");
    if (source.displaySha256 !== f.displayProxySha256) invalid("display proxy disagrees with source identity");
    for (const key of ["receiptId", "nativeArtifactId", "displayArtifactId"]) if (typeof source[key] !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(source[key] as string)) invalid("invalid source artifact/receipt identity");
    integer(source.bitDepth, 1, 64); text(source.nativePixelFormat, 100); hash(source.decoderBuild); strings(source.conversionPath); strings(source.displayConversion); integer(source.inputOrder, 0, 255); object(source.statistics);
    for (const part of ["pts", "timeBaseNumerator", "timeBaseDenominator"]) if (f[part] !== null && f[part] !== source[part]) invalid("frame time disagrees with exact source identity");
    if (f.ordering !== index) invalid("frame ordering disagrees with array order");
    exactTimestamp(f, r.chronology === "timed"); exactTimestamp(source, false);
    oneOf(f.state, ["registered", "rejected", "unregistered"]); strings(f.reasons);
    if (f.state === "registered" && f.camera === null) invalid("registered frame has no camera");
    if (f.state !== "registered" && (f.camera !== null || !(f.reasons as unknown[]).length)) invalid("unregistered/rejected frame requires reasons and no pose");
    if (f.camera !== null) parseCamera(f.camera);
    const features = array(f.features, 20000); featureCount += features.length; if (featureCount > 200000) invalid("feature budget exceeded"); unique(features, x => object(x).id);
    features.forEach(value => { const feature = object(value, ["id", "xy", "scale", "orientation", "pointId", "reprojectionErrorPx"]); id(feature.id); vector(feature.xy, 2); const xy = feature.xy as Vec2; if (xy[0] < 0 || xy[1] < 0 || xy[0] > (f.width as number) || xy[1] > (f.height as number)) invalid("feature lies outside source coordinates"); nullableMeasurement(feature.scale); nullableMeasurement(feature.orientation, -1e15); nullableMeasurement(feature.reprojectionErrorPx); if (feature.pointId !== null && !pointIds.has(feature.pointId)) invalid("feature refers to absent point"); });
    byFrame.set(f.id, f);
  });
  points.forEach(value => { const p = object(value, ["id", "xyz", "rgb", "trackLength", "reprojectionErrorPx", "flags"]); id(p.id); vector(p.xyz); if (p.rgb !== null) { vector(p.rgb); (p.rgb as number[]).forEach(v => integer(v, 0, 255)); } integer(p.trackLength, 0); nullableMeasurement(p.reprojectionErrorPx); strings(p.flags); });
  unique(pairs, p => { const pair = object(p); return `${pair.frameA}\0${pair.frameB}`; });
  pairs.forEach(value => {
    const p = object(value, ["frameA", "frameB", "counts", "models", "matches"]); id(p.frameA); id(p.frameB); const a = byFrame.get(p.frameA), b = byFrame.get(p.frameB); if (!a || !b || a === b) invalid("pair references missing or identical frames");
    const counts = object(p.counts, ["candidate", "accepted", "inliers", "rejected"]); Object.values(counts).forEach(v => integer(v)); if ((counts.accepted as number) > (counts.candidate as number) || (counts.inliers as number) > (counts.accepted as number) || (counts.rejected as number) > (counts.candidate as number)) invalid("inconsistent match counts");
    const models = array(p.models, 3); unique(models, x => object(x).kind); models.forEach(value => { const model = object(value, ["kind", "matrix", "inlierCount", "residualsPx", "limitations"]); oneOf(model.kind, ["F", "E", "H"]); if (model.matrix !== null) matrix(model.matrix); integer(model.inlierCount, 0, counts.candidate as number); array(model.residualsPx, 200000).forEach(v => number(v, 0)); strings(model.limitations); });
    const aIds = new Set((a.features as GeometryFeature[]).map(f => f.id)), bIds = new Set((b.features as GeometryFeature[]).map(f => f.id));
    const matches = array(p.matches, 200000); matchCount += matches.length; if (matchCount > 200000) invalid("match budget exceeded");
    matches.forEach(value => { const match = object(value, ["featureA", "featureB", "state", "residualPx", "reason"]); if (!aIds.has(match.featureA as string) || !bIds.has(match.featureB as string)) invalid("match refers to absent feature"); oneOf(match.state, ["candidate", "accepted", "inlier", "rejected"]); nullableMeasurement(match.residualPx); if (match.reason !== null) text(match.reason); if (match.state === "rejected" && match.reason === null) invalid("rejected match requires reason"); });
  });
  return structuredClone(value) as GeometryArtifact;
}

/** A reconstruction that registered nothing must not read as a success. The sealed receipt is unchanged; the view
 * says plainly that every frame was rejected (or none registered) and why, frame by frame. Null when any frame registered. */
export function geometryRejectionNotice(geometry: Pick<GeometryArtifact, "frames">): string | null {
  const frames = geometry.frames;
  if (!frames.length) return "No frame reached the reconstruction: the sealed selection bound no frames.";
  if (frames.some(f => f.state === "registered")) return null;
  const why = frames.map(f => `${f.id}: ${f.reasons.length ? f.reasons.join("; ") : "no reason recorded"}`).join(" | ");
  return frames.every(f => f.state === "rejected")
    ? `Every frame was rejected (${frames.length} of ${frames.length}); no camera was recovered. ${why}`
    : `No frame was registered (${frames.length} of ${frames.length} outside any model); no camera was recovered. ${why}`;
}

export function geometryCameraProjection(camera: GeometryCamera): { focal: Vec2; principal: Vec2 } {
  return camera.model === "PINHOLE" || camera.model === "OPENCV" ? { focal: [camera.params[0], camera.params[1]], principal: [camera.params[2], camera.params[3]] } : { focal: [camera.params[0], camera.params[0]], principal: [camera.params[1], camera.params[2]] };
}

export function parsePathAnalysisArtifact(value: unknown): PathAnalysisArtifact {
  // Statistical subrecords are solver-neutral finite JSON. Rendered geometry and
  // inference labels still receive explicit structural validation below.
  finiteJson(value, 500000);
  const r = object(value, ["schema", "sourceGeometrySha256", "frameIds", "chronology", "classification", "models", "metrics", "thresholds", "scale", "rotations", "observed", "sensitivity", "support", "degeneracies", "limitations"]);
  if (r.schema !== "forensic-path-analysis/v1") invalid("unsupported path schema"); hash(r.sourceGeometrySha256); const frameIds = array(r.frameIds, 64); frameIds.forEach(id); unique(frameIds, x => x); oneOf(r.chronology, ["timed", "ordered", "unordered"]);
  const c = object(r.classification, ["label", "candidate", "status", "reasons"]); oneOf(c.label, ["rotation-dominant", "linear", "arc-like", "general-curve", "insufficient-evidence"]); oneOf(c.candidate, ["rotation-dominant", "linear", "arc-like", "general-curve", "insufficient-evidence"]); oneOf(c.status, ["provisional", "qualified", "unstable", "insufficient"]); strings(c.reasons);
  if (r.chronology === "unordered" && c.label !== "insufficient-evidence") invalid("unordered frames cannot establish a path classification");
  const models = object(r.models, ["line", "plane", "arc"]); for (const key of ["line", "arc"]) if (models[key] !== null) array(object(models[key]).points, 2048).forEach(point => vector(point));
  object(r.metrics); parseSupport(r.support); const scale = object(r.scale); if (scale.mode !== "relative") invalid("unanchored path cannot claim metric scale"); strings(r.degeneracies); strings(r.limitations);
  const observed = array(r.observed, 64); unique(observed, x => object(x).frameId);
  if (observed.length !== frameIds.length) invalid("path observations omit source frames");
  observed.forEach((value, index) => {
    const row = object(value, ["frameId", "center", "worldToCameraR", "pts", "timeBaseNumerator", "timeBaseDenominator", "timeSeconds", "registered"]);
    if (row.frameId !== frameIds[index]) invalid("path observation has different frame order");
    if (row.center !== null) vector(row.center); if (row.worldToCameraR !== null) rotation(row.worldToCameraR);
    exactTimestamp(row, r.chronology === "timed"); nullableMeasurement(row.timeSeconds, -1e15);
    if (typeof row.registered !== "boolean" || row.registered !== (row.worldToCameraR !== null) || (!row.registered && row.center !== null) || (row.timeSeconds !== null && r.chronology !== "timed")) invalid("invalid observation or invented timing");
  });
  return structuredClone(value) as PathAnalysisArtifact;
}

/** First-class camera trajectory retains poses, rational times and explicit gaps. */
export function parseCameraTrajectoryArtifact(value: unknown): CameraTrajectoryArtifact {
  finiteJson(value, 500000);
  const r = object(value, ["schema", "sourceGeometrySha256", "chronology", "coordinateSystem", "frameIds", "registeredFrames", "registrationGaps", "translationGaps", "metrics", "rotations", "scaleStatus", "limitations"]);
  if (r.schema !== "camera-trajectory/v1") invalid("unsupported trajectory schema");
  hash(r.sourceGeometrySha256); coordinateSystem(r.coordinateSystem); oneOf(r.chronology, ["timed", "ordered", "unordered"]);
  const frameIds = array(r.frameIds, 64); frameIds.forEach(id); unique(frameIds, x => x);
  const registered = array(r.registeredFrames, 64), gaps = array(r.registrationGaps, 64), translations = array(r.translationGaps, 64);
  unique([...registered, ...gaps], x => object(x).frameId); unique(translations, x => x);
  if (registered.length + gaps.length !== frameIds.length) invalid("trajectory omits source frames");
  const expectedTranslationGaps = new Set<string>();
  for (const value of registered) {
    const row = object(value, ["frameId", "ordering", "pts", "timeBaseNumerator", "timeBaseDenominator", "worldToCameraR", "worldToCameraT", "center", "support"]);
    id(row.frameId); integer(row.ordering, 0, 63); if (frameIds[row.ordering] !== row.frameId) invalid("trajectory frame order differs");
    exactTimestamp(row, r.chronology === "timed"); rotation(row.worldToCameraR);
    if ((row.worldToCameraT === null) !== (row.center === null)) invalid("trajectory invents a translation");
    if (row.center === null) expectedTranslationGaps.add(row.frameId);
    else { vector(row.center); vector(row.worldToCameraT); const expected = cameraCenter(row.worldToCameraR, row.worldToCameraT as Vec3); if (Math.hypot(...subtract3(expected, row.center as Vec3)) > 1e-5 * Math.max(1, Math.hypot(...expected))) invalid("trajectory center disagrees with -R^T t"); }
    const support = object(row.support, ["trackCount", "reprojectionRmsPx"]); integer(support.trackCount); nullableMeasurement(support.reprojectionRmsPx);
  }
  for (const value of gaps) {
    const row = object(value, ["frameId", "ordering", "state", "reasons"]); id(row.frameId); integer(row.ordering, 0, 63);
    if (frameIds[row.ordering] !== row.frameId) invalid("trajectory gap has different frame order");
    oneOf(row.state, ["rejected", "unregistered"]); strings(row.reasons); if (!(row.reasons as unknown[]).length) invalid("registration gap needs a reason"); expectedTranslationGaps.add(row.frameId);
  }
  translations.forEach(id); if (translations.length !== expectedTranslationGaps.size || translations.some(frameId => !expectedTranslationGaps.has(frameId as string))) invalid("translation gap list is incomplete or invented");
  const scale = object(r.scaleStatus, ["mode", "externalAnchor", "physicalSpeedAvailable"]);
  if (scale.mode !== "relative" || scale.externalAnchor !== null || scale.physicalSpeedAvailable !== false) invalid("trajectory cannot invent a metric scale anchor");
  object(r.metrics); strings(r.limitations);
  return structuredClone(value) as CameraTrajectoryArtifact;
}

export function add3(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function subtract3(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale3(a: Vec3, factor: number): Vec3 { return [a[0] * factor, a[1] * factor, a[2] * factor]; }
export function dot3(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function multiply3(matrix: Mat3, point: Vec3): Vec3 { return [dot3(matrix[0], point), dot3(matrix[1], point), dot3(matrix[2], point)]; }
export function transpose3(matrix: Mat3): Mat3 { return [[matrix[0][0], matrix[1][0], matrix[2][0]], [matrix[0][1], matrix[1][1], matrix[2][1]], [matrix[0][2], matrix[1][2], matrix[2][2]]]; }
/** COLMAP convention: x_camera = R * x_world + t. Stored t is not position. */
export function cameraCenter(rotation: Mat3, translation: Vec3): Vec3 { return scale3(multiply3(transpose3(rotation), translation), -1); }
export function worldToCamera(point: Vec3, rotation: Mat3, translation: Vec3): Vec3 { return add3(multiply3(rotation, point), translation); }
export function cameraToWorld(point: Vec3, rotation: Mat3, translation: Vec3): Vec3 { return multiply3(transpose3(rotation), subtract3(point, translation)); }

export interface GeometryOrbit {
  readonly yaw: number;
  readonly pitch: number;
  readonly zoom: number;
  readonly pan: Vec2;
}
export const DEFAULT_GEOMETRY_ORBIT: GeometryOrbit = { yaw: 0.55, pitch: 0.35, zoom: 1, pan: [0, 0] };
/** Orthographic diagnostic projection. World axes are arbitrary, not compass/up claims. */
export function projectGeometryPoint(point: Vec3, origin: Vec3, radius: number, orbit: GeometryOrbit, width = 720, height = 420): Vec3 {
  const p = subtract3(point, origin), cy = Math.cos(orbit.yaw), sy = Math.sin(orbit.yaw), cp = Math.cos(orbit.pitch), sp = Math.sin(orbit.pitch);
  const x = cy * p[0] + sy * p[2], z = -sy * p[0] + cy * p[2];
  const y = cp * p[1] - sp * z, depth = sp * p[1] + cp * z;
  const scale = Math.min(width, height) * 0.42 / Math.max(radius, Number.EPSILON) * orbit.zoom;
  return [width / 2 + scale * x + orbit.pan[0], height / 2 - scale * y + orbit.pan[1], depth];
}

export function geometryBounds(points: readonly Vec3[]): { center: Vec3; radius: number } {
  if (!points.length) return { center: [0, 0, 0], radius: 1 };
  const low = [...points[0]], high = [...points[0]];
  for (const point of points) for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], point[axis]); high[axis] = Math.max(high[axis], point[axis]); }
  const center: Vec3 = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2];
  let radius = 0;
  for (const point of points) radius = Math.max(radius, Math.hypot(...subtract3(point, center)));
  return { center, radius: radius > 0 ? radius : 1 };
}

/** Undistorted frustum diagram; corners do not claim to render lens distortion. */
export function cameraFrustum(rotation: Mat3, translation: Vec3, focal: Vec2, principal: Vec2, width: number, height: number, depth: number): readonly Vec3[] {
  if (focal.some(value => !Number.isFinite(value) || value <= 0) || depth <= 0) throw new Error("A frustum requires positive focal lengths and display depth.");
  return [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => cameraToWorld([(x - principal[0]) / focal[0] * depth, (y - principal[1]) / focal[1] * depth, depth], rotation, translation));
}
