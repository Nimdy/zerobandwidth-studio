import "server-only";
import { ForensicError, forensicId, forensicJsonObject as assertJsonObject, forensicSha, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt, type ArtifactRef } from "./contracts";
import { getForensicReceipt, listCaseDerivations, readExperimentSpec, readEvidenceItem } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { GEOMETRY_STAGE_MAX_INPUTS, INCREMENTAL_MAX_FRAMES, INCREMENTAL_MAX_INPUTS, type GeometryAnalyzer } from "./geometry-parameters";
import { parseGeometryArtifact } from "./geometry-types";
import { PHOTO_NORMALIZATION_METHOD, PHOTO_NORMALIZATION_OUTPUTS, PHOTO_NORMALIZATION_SCHEMA } from "./photo-normalization-types";

/** The exact source identity an F4 frame carries (forensics-server/geometry_child.py SOURCE_KEYS). */
const SOURCE_KEYS = ["id", "sourceEvidenceId", "receiptId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator",
  "nativeSha256", "displaySha256", "nativeArtifactId", "displayArtifactId", "width", "height", "bitDepth", "nativePixelFormat",
  "decoderBuild", "conversionPath", "displayConversion", "statistics", "inputOrder"] as const;

type Input = ExperimentSpec["inputs"][number];
function forensicJsonObject(value: unknown): ForensicJsonObject { assertJsonObject(value); return value; }
function receiptInCase(id: string, caseId: string, analyzer: string | readonly string[]): ForensicReceipt {
  forensicId(id);
  const receipt = getForensicReceipt(id), allowed = typeof analyzer === "string" ? [analyzer] : analyzer;
  if (!receipt || receipt.caseId !== caseId || receipt.completion !== "complete" || !allowed.includes(receipt.analyzer.id)) throw new ForensicError(`Select a completed ${allowed.join(" or ")} receipt in this case.`, 409);
  return receipt;
}
/** The one frame of a sealed photo-normalization receipt, in the same shape image-measurements frames carry.
 * The rgb24 planes are adopted with role "other" (a declared derivative, not a native decode); the PNG is the display proxy. */
export async function normalizedPhotoFrame(receipt: ForensicReceipt): Promise<{ record: { artifact: ArtifactRef; evidenceId: string }; frame: ForensicJsonObject; planes: { artifact: ArtifactRef; evidenceId: string }; png: { artifact: ArtifactRef; evidenceId: string } }> {
  const source = await report(receipt, PHOTO_NORMALIZATION_OUTPUTS.record);
  const value = source.value, f = forensicJsonObject(value.frame), outputs = forensicJsonObject(value.outputs);
  const pngRecord = forensicJsonObject(outputs.png), planeRecord = forensicJsonObject(outputs.planes);
  if (value.schema !== PHOTO_NORMALIZATION_SCHEMA || value.method !== PHOTO_NORMALIZATION_METHOD) throw new ForensicError("The sealed photo normalization record has an unsupported schema.", 409);
  const derived = listCaseDerivations(receipt.caseId).filter(d => d.attemptId === receipt.attemptId);
  const planes = derived.find(d => d.outputName === PHOTO_NORMALIZATION_OUTPUTS.planes && d.output.role === "other");
  const png = derived.find(d => d.outputName === PHOTO_NORMALIZATION_OUTPUTS.png && d.output.role === "display-proxy");
  const display = forensicJsonObject(f.displayProxy);
  if (!planes || !png || f.basename !== PHOTO_NORMALIZATION_OUTPUTS.planes || display.basename !== PHOTO_NORMALIZATION_OUTPUTS.png
      || planes.output.sha256 !== f.outputSha256 || planeRecord.sha256 !== f.outputSha256 || png.output.sha256 !== pngRecord.sha256 || png.output.sha256 !== display.sha256
      || f.sourceEvidenceId !== source.evidenceId || f.decodedOrdinal !== 0 || f.streamIndex !== 0
      || !receipt.outputs.some(o => o.id === planes.output.id) || !receipt.outputs.some(o => o.id === png.output.id)) throw new ForensicError("Normalized photograph identities disagree with sealed derivative lineage.", 409);
  return { record: source, frame: f, planes: { artifact: planes.output, evidenceId: planes.evidenceId }, png: { artifact: png.output, evidenceId: png.evidenceId } };
}
async function report(receipt: ForensicReceipt, basename: string): Promise<{ artifact: ArtifactRef; value: ForensicJsonObject; evidenceId: string }> {
  const derivation = listCaseDerivations(receipt.caseId).find(d => d.attemptId === receipt.attemptId && d.outputName === basename);
  if (!derivation || !receipt.outputs.some(o => o.id === derivation.output.id && o.sha256 === derivation.output.sha256)) throw new ForensicError(`The sealed receipt has no ${basename} artifact.`, 409);
  const bytes = await readArtifactBytes(derivation.output, (basename === "geometry.json" ? 32 : 4) * 1024 ** 2);
  let value: unknown;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { throw new ForensicError("The sealed report is not supported JSON.", 409); }
  if (basename === "geometry.json") parseGeometryArtifact(value);
  else assertJsonObject(value);
  return { artifact: derivation.output, value: value as ForensicJsonObject, evidenceId: derivation.evidenceId };
}
function exactInteger(value: unknown, positive = false): string {
  if (typeof value !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(value) || value.length > 40 || value === "-0" || positive && BigInt(value) <= BigInt(0)) throw new ForensicError("Frame report lacks an exact rational timestamp.", 409);
  return value;
}
/** One bound candidate frame, from its sealed frame record and adopted native/display derivatives. */
function sourceFrame(receiptId: string, sourceEvidenceId: string, f: ForensicJsonObject, native: ArtifactRef, proxy: ArtifactRef, inputOrder: number): ForensicJsonObject {
  const display = forensicJsonObject(f.displayProxy);
  if (f.sourceEvidenceId !== sourceEvidenceId) throw new ForensicError("Frame identities disagree with sealed derivative lineage.", 409);
  for (const key of ["width", "height", "bitDepth", "streamIndex", "decodedOrdinal"] as const) if (!Number.isSafeInteger(f[key]) || (f[key] as number) < 0) throw new ForensicError("Native frame geometry is not supported.", 409);
  if (!(f.width as number) || !(f.height as number) || (f.width as number) * (f.height as number) > 16777216 || (f.decodedOrdinal as number) > 255) throw new ForensicError("Native frame exceeds its recorded bounds.", 409);
  if (typeof f.nativePixelFormat !== "string" || !Array.isArray(f.conversionPath)) throw new ForensicError("Native frame conversion identity is incomplete.", 409);
  forensicSha(f.decoderBuild);
  return {
    id: `${receiptId}:${f.decodedOrdinal}`, sourceEvidenceId, receiptId,
    streamIndex: f.streamIndex, decodedOrdinal: f.decodedOrdinal,
    pts: exactInteger(f.pts), timeBaseNumerator: exactInteger(f.timeBaseNumerator, true), timeBaseDenominator: exactInteger(f.timeBaseDenominator, true),
    nativeSha256: native.sha256, displaySha256: proxy.sha256,
    nativeArtifactId: native.id, displayArtifactId: proxy.id,
    width: f.width, height: f.height, bitDepth: f.bitDepth, nativePixelFormat: f.nativePixelFormat,
    decoderBuild: f.decoderBuild, conversionPath: f.conversionPath, displayConversion: display.conversion ?? [],
    statistics: forensicJsonObject(f.statistics), inputOrder,
  };
}

/** The native service's registered input bound for the stage, checked before admission so Cockpit never admits a
 * request the service must refuse (TUM stop, 2026-12-11: 60 photographs were 120 inputs against a 64-input bound). */
export function geometryInputBound(id: GeometryAnalyzer): number {
  return id === "scene-geometry-incremental" ? INCREMENTAL_MAX_INPUTS : GEOMETRY_STAGE_MAX_INPUTS;
}
export function assertGeometryInputBound(id: GeometryAnalyzer, inputCount: number, frameCount: number | null): void {
  const bound = geometryInputBound(id);
  if (inputCount <= bound) return;
  const frames = frameCount === null ? "" : ` for ${frameCount} frame${frameCount === 1 ? "" : "s"}`;
  throw new ForensicError(`This ${id} run needs ${inputCount} inputs${frames}; the forensic service accepts at most ${bound} for this stage. Nothing was submitted; choose fewer sources.`, 409, "geometry-input-bound");
}

/** scene-geometry-incremental/v1 sources: sealed photo-normalization receipts (one frame each) and/or sealed
 * frame-selection receipts (their selected frames, masks kept). Only display PNGs and normalization records are
 * scoped; the method reads nothing else. A frame reached twice is refused rather than silently deduplicated. */
async function resolveIncrementalInputs(caseId: string, sourceReceiptIds: readonly string[], policy: ForensicJsonObject, inputs: Input[], add: (artifact: ArtifactRef, evidenceId: string, role: string) => void): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  const frames: ForensicJsonObject[] = [];
  const push = (sourceKind: string, identity: ForensicJsonObject, recordSha256: string | null, masks: ForensicJsonObject[]) => {
    if (frames.some(other => other.id === identity.id)) throw new ForensicError("The same frame is selected twice; choose each photograph or frame once.");
    const inputOrder = frames.length;
    frames.push({ id: identity.id, sourceKind, sourceIdentity: { ...Object.fromEntries(SOURCE_KEYS.map(key => [key, identity[key]])), inputOrder } as ForensicJsonObject, recordSha256, masks, inputOrder });
  };
  for (const receiptId of sourceReceiptIds) {
    const receipt = receiptInCase(receiptId, caseId, ["photo-normalization", "frame-selection"]);
    if (receipt.analyzer.id === "photo-normalization") {
      const photo = await normalizedPhotoFrame(receipt);
      add(photo.png.artifact, photo.png.evidenceId, "geometry-display-input");
      add(photo.record.artifact, photo.record.evidenceId, "photo-normalization-record");
      push("photo-normalization", sourceFrame(receipt.id, photo.record.evidenceId, photo.frame, photo.planes.artifact, photo.png.artifact, 0), photo.record.artifact.sha256, []);
      continue;
    }
    const selection = await report(receipt, "selection.json");
    const spec = readExperimentSpec(receipt.experimentId);
    if (!spec) throw new ForensicError("Upstream frozen specification is unavailable.", 409);
    if (!Array.isArray(selection.value.frames)) throw new ForensicError("The sealed frame selection has no frames.", 409);
    add(selection.artifact, selection.evidenceId, "frame-selection");
    for (const raw of selection.value.frames) {
      const f = forensicJsonObject(raw);
      if (f.selected !== true) continue;
      const display = spec.inputs.find(i => i.artifact.id === f.displayArtifactId && i.role === "geometry-display-input");
      if (!display || display.artifact.sha256 !== f.displaySha256 || typeof f.receiptId !== "string") throw new ForensicError("A selected frame differs from its frozen frame-selection inputs.", 409);
      let recordSha256: string | null = null;
      if (getForensicReceipt(f.receiptId)?.analyzer.id === "photo-normalization") {
        const photo = await normalizedPhotoFrame(receiptInCase(f.receiptId, caseId, "photo-normalization"));
        if (photo.png.artifact.sha256 !== f.displaySha256) throw new ForensicError("A selected photograph differs from its normalization record.", 409);
        add(photo.record.artifact, photo.record.evidenceId, "photo-normalization-record");
        recordSha256 = photo.record.artifact.sha256;
      }
      add(display.artifact, display.evidenceId, "geometry-display-input");
      for (const key of SOURCE_KEYS) if (f[key] === undefined) throw new ForensicError("A selected frame lacks its source identity.", 409);
      push("frame-selection", f, recordSha256, Array.isArray(f.masks) ? f.masks.map(m => forensicJsonObject(m)) : []);
    }
  }
  if (frames.length < 2) throw new ForensicError(`Incremental registration needs at least two frames; these receipts provide ${frames.length}.`, 409, "geometry-no-usable-frames");
  if (frames.length > (policy.maxFrames as number)) throw new ForensicError(`These receipts provide ${frames.length} frames; this run declares at most ${policy.maxFrames}.`);
  if (policy.intrinsicsMode === "metadata-prior" && frames.some(f => f.recordSha256 === null)) throw new ForensicError("The metadata-prior intrinsics mode needs every frame to come from a normalized photograph, whose record carries the declared focal length.", 409, "geometry-intrinsics");
  const parameters: ForensicJsonObject = { policy, frames };
  if (policy.calibrationEvidenceId !== null) {
    const calibration = readEvidenceItem(policy.calibrationEvidenceId as string);
    if (!calibration || calibration.caseId !== caseId) throw new ForensicError("Calibration evidence is not in this case.", 409);
    add(calibration.original, calibration.id, "camera-calibration");
    parameters.calibrationSha256 = calibration.original.sha256;
  }
  assertGeometryInputBound("scene-geometry-incremental", inputs.length, frames.length);
  for (const item of inputs) await verifyArtifact(item.artifact);
  return { inputs, parameters };
}

/** Sources are selected by sealed receipt IDs. Neither a path nor a caller's
 * reconstruction of the frame metadata can replace its recorded evidence. */
export async function resolveGeometryInputs(caseId: string, id: GeometryAnalyzer, sourceReceiptIds: readonly string[], policy: ForensicJsonObject): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  const receiptLimit = id === "scene-geometry-incremental" ? INCREMENTAL_MAX_FRAMES : 16;
  if (!Array.isArray(sourceReceiptIds) || !sourceReceiptIds.length || sourceReceiptIds.length > receiptLimit || new Set(sourceReceiptIds).size !== sourceReceiptIds.length) throw new ForensicError(receiptLimit === 16 ? "Select one to sixteen distinct source receipts." : `Select one to ${receiptLimit} distinct source receipts.`);
  const inputs: Input[] = [];
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => {
    const existing = inputs.find(i => i.artifact.id === artifact.id);
    if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length });
  };
  if (id === "frame-selection") {
    const frames: ForensicJsonObject[] = [];
    for (const receiptId of sourceReceiptIds) {
      const receipt = receiptInCase(receiptId, caseId, ["image-measurements", "photo-normalization"]);
      type Lineage = { output: ArtifactRef; evidenceId: string };
      let source: { artifact: ArtifactRef; evidenceId: string }, rows: { f: ForensicJsonObject; native: Lineage; proxy: Lineage }[];
      if (receipt.analyzer.id === "photo-normalization") {
        // A normalized photograph enters F4 unchanged in method: its record carries the image-measurements frame shape,
        // its conversion path names every declared transform, and the planes are its native-frame input.
        const photo = await normalizedPhotoFrame(receipt);
        source = photo.record;
        rows = [{ f: photo.frame, native: { output: photo.planes.artifact, evidenceId: photo.planes.evidenceId }, proxy: { output: photo.png.artifact, evidenceId: photo.png.evidenceId } }];
      } else {
        const measured = await report(receipt, "report.json");
        source = measured;
        const derived = listCaseDerivations(caseId).filter(d => d.attemptId === receipt.attemptId);
        if (!Array.isArray(measured.value.frames) || !measured.value.frames.length) throw new ForensicError("A native measurement receipt must contain frames.", 409);
        rows = measured.value.frames.map(raw => {
          const f = forensicJsonObject(raw);
          const native = derived.find(d => d.outputName === f.basename && d.output.role === "native-decoded");
          const display = forensicJsonObject(f.displayProxy);
          const proxy = derived.find(d => d.outputName === display.basename && d.output.role === "display-proxy");
          if (!native || !proxy || native.output.sha256 !== f.outputSha256 || !receipt.outputs.some(o => o.id === native.output.id) || !receipt.outputs.some(o => o.id === proxy.output.id)) throw new ForensicError("Frame identities disagree with sealed derivative lineage.", 409);
          return { f, native, proxy };
        });
      }
      add(source.artifact, source.evidenceId, "native-frame-report");
      for (const { f, native, proxy } of rows) {
        const frame = sourceFrame(receipt.id, source.evidenceId, f, native.output, proxy.output, frames.length);
        if (frames.some(other => other.id === frame.id)) throw new ForensicError("Duplicate frame identity.");
        frames.push(frame); add(native.output, native.evidenceId, "native-frame"); add(proxy.output, proxy.evidenceId, "geometry-display-input");
      }
    }
    if (frames.length > 16) throw new ForensicError("The bounded geometry lane accepts at most sixteen candidate frames.");
    if (policy.sourceMode === "video" && new Set(frames.map(f => `${f.sourceEvidenceId}:${f.streamIndex}`)).size !== 1) throw new ForensicError("Video selection must use one acquired video stream.");
    const ids = new Set(frames.map(f => f.id));
    if ((policy.excludedFrames as string[]).some(id => !ids.has(id)) || (policy.masks as ForensicJsonObject[]).some(mask => !ids.has(mask.frameId))) throw new ForensicError("Exclusion or mask names a frame outside the selected receipts.");
    assertGeometryInputBound(id, inputs.length, frames.length);
    for (const item of inputs) await verifyArtifact(item.artifact);
    return { inputs, parameters: { policy, frames } };
  }
  if (id === "scene-geometry-incremental") return resolveIncrementalInputs(caseId, sourceReceiptIds, policy, inputs, add);
  if (sourceReceiptIds.length !== 1) throw new ForensicError("Select one upstream geometry receipt.");
  const upstream = receiptInCase(sourceReceiptIds[0], caseId, id === "scene-geometry" ? "frame-selection" : "scene-geometry");
  const source = await report(upstream, id === "scene-geometry" ? "selection.json" : "geometry.json");
  add(source.artifact, source.evidenceId, id === "scene-geometry" ? "frame-selection" : "geometry-solution");
  const previous = readExperimentSpec(upstream.experimentId);
  if (!previous) throw new ForensicError("Upstream frozen specification is unavailable.", 409);
  for (const item of previous.inputs) add(item.artifact, item.evidenceId, item.role);
  const parameters: ForensicJsonObject = { policy, [id === "scene-geometry" ? "selectionSha256" : "geometrySha256"]: source.artifact.sha256 };
  if (id === "arc-analysis") {
    const sensitivity = await report(upstream, "sensitivity.json");
    add(sensitivity.artifact, sensitivity.evidenceId, "geometry-sensitivity"); parameters.sensitivitySha256 = sensitivity.artifact.sha256;
  }
  if (id === "scene-geometry" && policy.calibrationEvidenceId !== null) {
    const calibration = readEvidenceItem(policy.calibrationEvidenceId as string);
    if (!calibration || calibration.caseId !== caseId) throw new ForensicError("Calibration evidence is not in this case.", 409);
    add(calibration.original, calibration.id, "camera-calibration");
    parameters.calibrationSha256 = calibration.original.sha256;
  }
  assertGeometryInputBound(id, inputs.length, null);
  for (const item of inputs) await verifyArtifact(item.artifact);
  return { inputs, parameters };
}
