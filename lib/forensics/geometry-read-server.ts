import "server-only";
import { ForensicError, type ArtifactRef, type ExperimentSpec, type ForensicReceipt } from "./contracts";
import { canonicalForensicJson } from "./canonical";
import { readArtifactBytes } from "./storage";
import { getForensicReceipt, listCaseDerivations, readExperimentSpec } from "./store";
import { geometryRejectionNotice, parseGeometryArtifact, parsePathAnalysisArtifact, parseCameraTrajectoryArtifact, type GeometryArtifact } from "./geometry-types";
import { IncrementalRecordError, incrementalGeometryDigest, parseIncrementalGeometryArtifact, type IncrementalGeometryArtifact } from "./incremental-geometry-types";

const fail = (message: string): never => { throw new ForensicError(message, 409, "geometry-lineage"); };
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
async function json(artifact: ArtifactRef, geometry = false): Promise<unknown> {
  const bytes = await readArtifactBytes(artifact, (geometry ? 32 : 4) * 1024 ** 2);
  try { return JSON.parse(bytes.toString("utf8")); } catch { return fail("Geometry artifact is not supported JSON."); }
}
function named(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], name: string): ArtifactRef {
  const candidates = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === name);
  if (candidates.length !== 1) return fail(`Geometry receipt requires exactly one ${name}.`);
  const artifact = candidates[0].output;
  if (artifact.role !== "analysis-report" || !outputs.some(o => same(o, artifact))) return fail("Geometry output is outside the sealed result.");
  return artifact;
}
function input(spec: ExperimentSpec, role: string, sha: unknown): ArtifactRef {
  const item = spec.inputs.find(i => i.role === role && i.artifact.sha256 === sha);
  return item?.artifact ?? fail("Geometry source differs from its frozen input.");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("Geometry source is not an object.");
  return value as Record<string, unknown>;
}
function selection(value: unknown, expectedFrames?: unknown) {
  const r = record(value);
  if (r.schema !== "forensic-frame-selection/v1" || !["video", "ordered-images", "unordered-images"].includes(String(r.sourceMode)) || !Array.isArray(r.frames) || !r.frames.length || r.frames.length > 16) return fail("Unsupported sealed frame selection.");
  const frames = r.frames.map(record);
  if (record(r.policy).sourceMode !== r.sourceMode) fail("Selection chronology differs from its declared policy.");
  if (new Set(frames.map(f => record(f.sourceIdentity ?? f).id)).size !== frames.length) return fail("Repeated selection frame.");
  for (const f of frames) if (typeof f.selected !== "boolean" || !Array.isArray(f.rejectionReasons) || (!f.selected && !f.rejectionReasons.length) || (f.selected && f.rejectionReasons.length)) fail("Frame selection omits a decision or exclusion reason.");
  if (r.selectedCount !== frames.filter(f => f.selected).length) fail("Selection count differs from recorded decisions.");
  if (expectedFrames !== undefined) {
    if (!Array.isArray(expectedFrames) || expectedFrames.length !== frames.length) fail("Frame selection changed the candidate set.");
    for (const raw of expectedFrames as unknown[]) {
      const expected = record(raw), actual = frames.find(f => f.id === expected.id);
      if (!actual || !same(Object.fromEntries(Object.keys(expected).map(k => [k, actual[k]])), expected)) fail("Frame selection rewrote a native frame identity.");
    }
    const expectedOrder = (expectedFrames as unknown[]).map(record);
    if (r.sourceMode === "video") expectedOrder.sort((a, b) => {
      const left = BigInt(String(a.pts)) * BigInt(String(a.timeBaseNumerator)) * BigInt(String(b.timeBaseDenominator));
      const right = BigInt(String(b.pts)) * BigInt(String(b.timeBaseNumerator)) * BigInt(String(a.timeBaseDenominator));
      return left < right ? -1 : left > right ? 1 : Number(a.decodedOrdinal) - Number(b.decodedOrdinal);
    });
    if (!same(frames.map(f => f.id), expectedOrder.map(f => f.id)) || frames.some((f, index) => f.selectionOrder !== index)) fail("Frame selection changed the declared or exact presentation order.");
  }
  return { record: r, frames };
}
function checkGeometrySources(geometry: GeometryArtifact, selected: ReturnType<typeof selection>, spec: ExperimentSpec) {
  const mode = selected.record.sourceMode === "video" ? "timed" : selected.record.sourceMode === "ordered-images" ? "ordered" : "unordered";
  if (geometry.chronology !== mode || geometry.frames.length !== selected.frames.length) fail("Geometry changed source chronology or omitted candidate frames.");
  if (!same(geometry.frames.map(f => f.id), selected.frames.map(f => f.id))) fail("Geometry changed selection ordering.");
  for (const frame of geometry.frames) {
    const source = selected.frames.find(f => f.id === frame.id);
    if (!source) fail("Geometry introduced an unbound frame.");
    const identity = frame.sourceIdentity;
    if (!same(Object.fromEntries(Object.keys(identity).map(k => [k, source![k]])), identity)) fail("Geometry rewrote the sealed frame identity.");
    for (const field of ["id", "sourceEvidenceId", "receiptId", "streamIndex", "decodedOrdinal", "nativeSha256", "displaySha256", "nativeArtifactId", "displayArtifactId", "width", "height", "bitDepth", "nativePixelFormat", "decoderBuild", "conversionPath", "displayConversion", "statistics", "inputOrder", "pts", "timeBaseNumerator", "timeBaseDenominator"]) if (!(field in identity)) fail("Geometry omitted native frame provenance.");
    if (frame.nativeSha256 !== identity.nativeSha256 || frame.displayProxySha256 !== identity.displaySha256 || frame.sourceEvidenceId !== identity.sourceEvidenceId || frame.streamIndex !== identity.streamIndex || frame.decodedOrdinal !== identity.decodedOrdinal || frame.width !== identity.width || frame.height !== identity.height) fail("Geometry frame differs from its source identity.");
    if (mode === "timed" && ["pts", "timeBaseNumerator", "timeBaseDenominator"].some(k => frame[k as "pts"] !== identity[k])) fail("Geometry changed an exact source timestamp.");
    if (mode !== "timed" && [frame.pts, frame.timeBaseNumerator, frame.timeBaseDenominator].some(v => v !== null)) fail("Photo reconstruction invented a clock.");
    if (!source!.selected && (frame.state !== "rejected" || !same(frame.reasons, source!.rejectionReasons))) fail("Geometry resurrected or changed a rejected frame.");
    for (const [role, sha, id] of [["native-frame", frame.nativeSha256, identity.nativeArtifactId], ["geometry-display-input", frame.displayProxySha256, identity.displayArtifactId]]) if (!spec.inputs.some(i => i.role === role && i.artifact.sha256 === sha && i.artifact.id === id)) fail("Geometry frame bytes are outside its input ancestry.");
  }
}

/** scene-geometry-incremental/v1: the record, its primary view and every frame must agree with the frozen request. */
async function incrementalRecord(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<{ artifact: ArtifactRef; record: IncrementalGeometryArtifact }> {
  const artifact = named(spec, attemptId, outputs, "incremental-geometry.json");
  let result: IncrementalGeometryArtifact;
  try { result = parseIncrementalGeometryArtifact(await json(artifact, true)); } catch (error) { if (error instanceof ForensicError) throw error; if (error instanceof IncrementalRecordError) return fail(`${error.message}`); console.error("Reading an incremental geometry record failed", error); return fail("Incremental geometry record is invalid."); }
  if (!same(result.policy, spec.parameters.policy)) fail("Incremental policy differs from the frozen specification.");
  const frames = (spec.parameters.frames as unknown[]).map(raw => record(raw));
  if (result.frames.length !== frames.length) fail("Incremental geometry changed the source frame set.");
  result.frames.forEach((frame, index) => {
    const source = frames[index], identity = record(source.sourceIdentity);
    if (frame.id !== source.id || frame.sourceKind !== source.sourceKind || frame.displaySha256 !== identity.displaySha256 || frame.nativeSha256 !== identity.nativeSha256 || frame.width !== identity.width || frame.height !== identity.height) fail("Incremental geometry rewrote a source frame identity.");
    const view = result.primaryView.frames[index];
    if (!same(view.sourceIdentity, identity)) fail("The primary view rewrote a sealed frame identity.");
    if ([view.pts, view.timeBaseNumerator, view.timeBaseDenominator].some(v => v !== null)) fail("Photo reconstruction invented a clock.");
    if (!spec.inputs.some(i => i.role === "geometry-display-input" && i.artifact.sha256 === identity.displaySha256 && i.artifact.id === identity.displayArtifactId)) fail("Incremental geometry frame bytes are outside its input closure.");
    if (source.recordSha256 !== null && !spec.inputs.some(i => i.role === "photo-normalization-record" && i.artifact.sha256 === source.recordSha256)) fail("A normalization record is outside the input closure.");
  });
  for (const name of ["solver-details.json", "matches.npz"]) named(spec, attemptId, outputs, name);
  return { artifact, record: result };
}

/** A successful service process is insufficient: normalized measurements and
 * every frame identity must agree with the frozen upstream evidence. */
export async function validateGeometryOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]) {
  if (spec.analyzer.id === "scene-geometry-incremental") { await incrementalRecord(spec, attemptId, outputs); return; }
  if (spec.analyzer.id === "frame-selection") {
    const selected = selection(await json(named(spec, attemptId, outputs, "selection.json")), spec.parameters.frames);
    if (!same(selected.record.policy, spec.parameters.policy)) fail("Selection policy differs from the frozen specification.");
    return;
  }
  const selectedInputs = spec.inputs.filter(i => i.role === "frame-selection");
  if (selectedInputs.length !== 1) fail("Geometry requires one exact bound selection.");
  const selectedArtifact = selectedInputs[0].artifact;
  if (spec.analyzer.id === "scene-geometry" && selectedArtifact.sha256 !== spec.parameters.selectionSha256) fail("Geometry selection differs from its frozen SHA-256.");
  const selected = selection(await json(selectedArtifact));
  const geometryArtifact = spec.analyzer.id === "scene-geometry" ? named(spec, attemptId, outputs, "geometry.json") : input(spec, "geometry-solution", spec.parameters.geometrySha256);
  const geometry = parseGeometryArtifact(await json(geometryArtifact, true));
  checkGeometrySources(geometry, selected, spec);
  if (spec.analyzer.id === "scene-geometry") {
    named(spec, attemptId, outputs, "solver-details.json"); named(spec, attemptId, outputs, "sensitivity.json");
    for (const name of ["features.npz", "matches.npz"]) if (!listCaseDerivations(spec.caseId).some(d => d.attemptId === attemptId && d.outputName === name && outputs.some(o => same(o, d.output)))) fail(`Geometry omitted ${name}.`);
    return;
  }
  const pathAnalysis = parsePathAnalysisArtifact(await json(named(spec, attemptId, outputs, "path-analysis.json")));
  const trajectory = parseCameraTrajectoryArtifact(await json(named(spec, attemptId, outputs, "trajectory.json")));
  for (const report of [pathAnalysis, trajectory]) if (report.sourceGeometrySha256 !== geometryArtifact.sha256 || report.chronology !== geometry.chronology || !same(report.frameIds, geometry.frames.map(f => f.id))) fail("Trajectory is bound to different geometry or frame ordering.");
  if (!same(pathAnalysis.support, geometry.support)) fail("Path analysis changed geometric support.");
  if (!same(pathAnalysis.observed.map(f => f.frameId), geometry.frames.map(f => f.id))) fail("Path analysis omitted a source frame.");
  for (const observation of pathAnalysis.observed) {
    const source = geometry.frames.find(f => f.id === observation.frameId)!;
    if (observation.registered !== (source.state === "registered") || !same(observation.center, source.camera?.center ?? null) || !same(observation.worldToCameraR, source.camera?.worldToCameraR ?? null) || ["pts", "timeBaseNumerator", "timeBaseDenominator"].some(k => observation[k as "pts"] !== source[k as "pts"])) fail("Path analysis changed recovered poses or time.");
  }
  if (!same(trajectory.registeredFrames.map(f => f.frameId), geometry.frames.filter(f => f.state === "registered").map(f => f.id))) fail("Trajectory omitted a registered camera.");
  if (!same(trajectory.registrationGaps, geometry.frames.filter(f => f.state !== "registered").map(f => ({ frameId: f.id, ordering: f.ordering, state: f.state, reasons: f.reasons })))) fail("Trajectory changed registration gaps.");
  if (!same(trajectory.metrics, pathAnalysis.metrics) || !same(trajectory.rotations, pathAnalysis.rotations)) fail("Trajectory and path measurements disagree.");
  for (const f of trajectory.registeredFrames) {
    const source = geometry.frames.find(g => g.id === f.frameId) ?? fail("Trajectory introduced a source frame.");
    const camera = source.camera ?? fail("Trajectory invented a registered camera.");
    if (source.state !== "registered" || !same(f.center, camera.center) || !same(f.worldToCameraR, camera.worldToCameraR) || !same(f.worldToCameraT, camera.worldToCameraT) || ["pts", "timeBaseNumerator", "timeBaseDenominator"].some(k => f[k as "pts"] !== source[k as "pts"])) fail("Trajectory changed recovered geometry or time.");
    if (f.ordering !== source.ordering || !same(f.support, { trackCount: camera.trackCount, reprojectionRmsPx: camera.reprojectionRmsPx })) fail("Trajectory changed camera ordering or support.");
  }
}

/** Read-only viewer DTO; image URLs are restricted to this receipt's ancestors. */
export async function readGeometryView(receiptId: string) {
  const { record: _record, receipt: _receipt, ...view } = await readGeometryViewWithRecord(receiptId);
  return view;
}

/** The same verified view, plus the receipt and, for scene-geometry-incremental, its whole validated record (every model
 * and its points), for the scene workspace's source (lib/forensics/scene-source-server.ts). */
export async function readGeometryViewWithRecord(receiptId: string): Promise<GeometryViewParts> {
  const receipt = getForensicReceipt(receiptId);
  if (!receipt || receipt.completion !== "complete" || !["scene-geometry", "arc-analysis", "scene-geometry-incremental"].includes(receipt.analyzer.id)) throw new ForensicError("Select a completed geometry or arc-analysis receipt.", 404);
  const spec = readExperimentSpec(receipt.experimentId) ?? fail("Geometry specification is unavailable.");
  // The incremental method is drawn through its primary model's forensic-geometry/v1 view; its other models and its log ride beside it.
  const incremental = receipt.analyzer.id === "scene-geometry-incremental" ? await incrementalRecord(spec, receipt.attemptId, receipt.outputs) : null;
  if (!incremental) await validateGeometryOutputs(spec, receipt.attemptId, receipt.outputs);
  const geometryArtifact = incremental ? incremental.artifact : receipt.analyzer.id === "scene-geometry" ? named(spec, receipt.attemptId, receipt.outputs, "geometry.json") : input(spec, "geometry-solution", spec.parameters.geometrySha256);
  const geometry = incremental ? incremental.record.primaryView : parseGeometryArtifact(await json(geometryArtifact, true));
  const pathAnalysis = receipt.analyzer.id === "arc-analysis" ? parsePathAnalysisArtifact(await json(named(spec, receipt.attemptId, receipt.outputs, "path-analysis.json"))) : null;
  const trajectory = receipt.analyzer.id === "arc-analysis" ? parseCameraTrajectoryArtifact(await json(named(spec, receipt.attemptId, receipt.outputs, "trajectory.json"))) : null;
  const artifactUrls: Record<string, string> = {};
  for (const frame of geometry.frames) {
    const artifact = spec.inputs.find(i => i.role === "geometry-display-input" && i.artifact.id === frame.sourceIdentity.displayArtifactId && i.artifact.sha256 === frame.displayProxySha256)?.artifact ?? fail("Viewer source image is outside receipt lineage.");
    artifactUrls[artifact.sha256] = `/api/forensics/artifacts/${artifact.id}?caseId=${receipt.caseId}&display=png`;
  }
  return { receiptId: receipt.id, method: receipt.analyzer.id, notice: geometryRejectionNotice(geometry), geometrySha256: geometryArtifact.sha256, geometry, pathAnalysis, trajectory, artifactUrls, incremental: incremental ? incrementalGeometryDigest(incremental.record) : null,
    receipt, record: incremental ? incremental.record : null };
}
export interface GeometryViewParts {
  receiptId: string; method: string; notice: string | null; geometrySha256: string; geometry: GeometryArtifact;
  pathAnalysis: ReturnType<typeof parsePathAnalysisArtifact> | null; trajectory: ReturnType<typeof parseCameraTrajectoryArtifact> | null;
  artifactUrls: Record<string, string>; incremental: ReturnType<typeof incrementalGeometryDigest> | null;
  receipt: ForensicReceipt; record: IncrementalGeometryArtifact | null;
}
