import "server-only";
import sharp from "sharp";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, type ArtifactRef } from "./contracts";
import { evidenceAvailable, getForensicReceipt, readEvidenceItem, readExperimentSpec } from "./store";
import { readArtifactBytes } from "./storage";
import { resolveGeometryInputs } from "./geometry-inputs";
import { parseGeometryParameters } from "./geometry-parameters";
import { SPATIAL_COORDINATES, parseSpatialCamera, type SpatialCamera } from "./spatial-types";
import { generatorCameraFloat64Sha256, parseGeneratorSourceIdentity, type GeneratorCameraAdmissionMaterial } from "./generator-camera-contracts";
import { QUALIFIED_GENERATOR_FIXTURES } from "./generator-camera-qualifications";

export interface GeneratorCameraRequest {
  caseId: string; qualificationId: string; authorityType: "GENERATOR_GROUND_TRUTH";
  fixtureId: string; preparedDatasetId: string; cameraManifestSha256: string; sourceReceiptIds: string[];
}
export function parseGeneratorCameraRequest(value: unknown): GeneratorCameraRequest {
  const r = forensicRecord(value, ["caseId", "qualificationId", "authorityType", "fixtureId", "preparedDatasetId", "cameraManifestSha256", "sourceReceiptIds"], "Generator camera admission");
  [r.caseId, r.fixtureId, r.preparedDatasetId].forEach(forensicId); forensicSha(r.cameraManifestSha256);
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") refuse("An explicit sole GENERATOR_GROUND_TRUTH authority is required.");
  if (typeof r.qualificationId !== "string" || r.qualificationId.length > 160) refuse("Select a reviewed generator qualification.");
  if (!Array.isArray(r.sourceReceiptIds) || r.sourceReceiptIds.length !== 12 || new Set(r.sourceReceiptIds).size !== 12) refuse("Exactly twelve distinct native measurement receipts are required.");
  r.sourceReceiptIds.forEach(forensicId);
  return structuredClone(r) as unknown as GeneratorCameraRequest;
}
function refuse(message: string): never { throw new ForensicError(message, 409, "generator-camera-admission"); }
function requireValue(condition: unknown, message: string): asserts condition { if (!condition) refuse(message); }
function object(value: unknown): Record<string, unknown> {
  requireValue(value && typeof value === "object" && !Array.isArray(value), "Qualified source document is malformed.");
  return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] { requireValue(Array.isArray(value), "Qualified source array is missing."); return value; }
function same(a: unknown, b: unknown): boolean { return canonicalForensicJson(a) === canonicalForensicJson(b); }
// Unlike canonical JSON, this comparison retains IEEE754 signed-zero identity.
function exactNumbers(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => exactNumbers(v, b[i]));
  if (a && typeof a === "object") return !!b && typeof b === "object" && !Array.isArray(b)
    && same(Object.keys(a).sort(), Object.keys(b).sort()) && Object.entries(a).every(([k, v]) => exactNumbers(v, (b as Record<string, unknown>)[k]));
  return a === b;
}
function normalize(value: unknown, path: string, paths: string[]): unknown {
  if (typeof value === "number") { requireValue(Number.isFinite(value), "Non-finite generator camera."); if (Object.is(value, -0)) { paths.push(path); return 0; } return value; }
  if (Array.isArray(value)) return value.map((v, i) => normalize(v, `${path}/${i}`, paths));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v, `${path}/${k}`, paths)]));
  return value;
}
export const generatorValidationDependencies = {
  qualifications: QUALIFIED_GENERATOR_FIXTURES,
  evidenceAvailable, readEvidenceItem, readArtifactBytes, getForensicReceipt, readExperimentSpec, resolveGeometryInputs,
};
type Dependencies = typeof generatorValidationDependencies;
type Material = Omit<GeneratorCameraAdmissionMaterial, "id" | "datasetId" | "createdAt">;

/** Resolves authoritative bytes first. A submitted synthetic label, matrix or
 * historical F4 receipt cannot create a trusted source-generation identity. */
export async function validateGeneratorCameraRequest(input: unknown, deps: Dependencies = generatorValidationDependencies): Promise<Material> {
  const request = parseGeneratorCameraRequest(input);
  const q = deps.qualifications.find(q => q.id === request.qualificationId);
  requireValue(q && q.sourceKind === "controlled-synthetic" && q.caseId === request.caseId && q.fixtureId === request.fixtureId
    && q.preparedDatasetId === request.preparedDatasetId && q.evidence.cameras.sha256 === request.cameraManifestSha256,
  "Request does not match a reviewed controlled generator fixture.");
  const evidence = {} as GeneratorCameraAdmissionMaterial["evidence"];
  const docs: Record<string, unknown> = {};
  for (const [name, pin] of Object.entries(q.evidence)) {
    const item = deps.readEvidenceItem(pin.evidenceId);
    requireValue(item && item.caseId === request.caseId && deps.evidenceAvailable(item.id), "Qualified source evidence is unavailable in this case.");
    requireValue(item.original.sha256 === pin.sha256 && item.original.byteLength === pin.byteLength, "Qualified source artifact identity differs.");
    const bytes = await deps.readArtifactBytes(item.original, 1024 * 1024);
    requireValue(forensicByteHash(bytes) === pin.sha256 && bytes.length === pin.byteLength, "Qualified source bytes changed.");
    (evidence as Record<string, ArtifactRef>)[name] = item.original;
    try { docs[name] = JSON.parse(bytes.toString("utf8")); } catch { refuse("Qualified source is not JSON."); }
  }
  const fixture = object(docs.fixture), prepared = object(docs.preparedDataset), validation = object(docs.validation), publication = object(docs.publication);
  const manifest = object(docs.cameras), scene = object(docs.scene), history = object(fixture.historicalLineage);
  requireValue(fixture.schema === "forensic-d2-fixture/v1" && fixture.fixtureId === q.fixtureId && fixture.f5Admitted === false && fixture.trainingAuthorized === false, "Fixture identity or preserved prepared state differs.");
  requireValue(prepared.schema === "forensic-d2-prepared-dataset/v1" && prepared.datasetId === q.preparedDatasetId && prepared.fixtureId === q.fixtureId
    && prepared.status === "PREPARED / NOT F5-ADMITTED" && prepared.f5Admitted === false && prepared.trainingAuthorized === false,
  "Prepared dataset identity or preserved state differs.");
  requireValue(object(prepared.fixture).sha256 === q.evidence.fixture.sha256 && object(prepared.oracleValidation).sha256 === q.evidence.validation.sha256
    && object(prepared.cameraManifest).sha256 === q.evidence.cameras.sha256 && same(prepared.split, q.split), "Prepared dataset source or split binding differs.");
  requireValue(history.originalGeneratorSha256 === q.sourceGeneratorSha256 && object(fixture.renderer).sha256 === q.rendererSha256
    && object(fixture.oracle).sha256 === q.oracleSourceSha256 && object(fixture.sceneDefinition).sha256 === q.sceneDefinitionSha256
    && object(fixture.validation).sha256 === q.evidence.validation.sha256 && object(fixture.cameraManifest).sha256 === q.evidence.cameras.sha256,
  "Generator, renderer, scene or oracle source identity differs.");
  requireValue(manifest.schema === "forensic-camera-corpus/v1" && manifest.generatorSha256 === q.sourceGeneratorSha256
    && manifest.coordinateConvention === q.coordinateConvention && scene.generatorSha256 === q.sourceGeneratorSha256,
  "Generator camera coordinate convention or source identity differs.");
  requireValue(validation.schema === "forensic-d2-validation/v1" && validation.status === "PASS"
    && object(validation.cameraManifest).sha256 === q.evidence.cameras.sha256 && object(validation.sceneDefinition).sha256 === q.evidence.scene.sha256,
  "Independent fixture validation is absent or mismatched.");
  requireValue(publication.caseId === q.caseId && publication.f5Admitted === false && publication.trainingAuthorized === false
    && object(object(publication.fixture).evidence).id === q.evidence.fixture.evidenceId
    && object(object(publication.preparedDataset).evidence).id === q.evidence.preparedDataset.evidenceId
    && object(object(publication.validation).evidence).id === q.evidence.validation.evidenceId, "Published fixture ancestry differs.");
  const cases = list(manifest.cases).map(object).filter(c => c.id === q.cameraCase);
  requireValue(cases.length === 1 && cases[0].sceneStatic === true, "Exactly one static generator camera case is required.");
  const cameraFrames = list(cases[0].frames).map(object), projection = list(docs.cameraProjection).map(object);
  const fixtureFrames = list(fixture.frames).map(object), preparedFrames = list(prepared.frames).map(object), oracleFrames = list(validation.frames).map(object);
  const publishedFrames = list(publication.artifacts).map(object).filter(a => a.role === "corrected-frame");
  for (const frames of [cameraFrames, projection, fixtureFrames, preparedFrames, oracleFrames, publishedFrames]) requireValue(frames.length === q.frameCount, "Camera/frame count differs; missing or extra views are refused.");
  const native = await deps.resolveGeometryInputs(q.caseId, "frame-selection", request.sourceReceiptIds,
    { ...parseGeometryParameters("frame-selection", undefined), sourceMode: "ordered-images" });
  const sourceFrames = list(native.parameters.frames).map(parseGeneratorSourceIdentity);
  requireValue(sourceFrames.length === q.frameCount, "Native camera/frame count differs.");
  const rawCameras: SpatialCamera[] = [], cameras: SpatialCamera[] = [], negativeZeroPaths: string[] = [];
  const frames: GeneratorCameraAdmissionMaterial["frames"][number][] = [];
  for (let i = 0; i < q.frameCount; i++) {
    const f = fixtureFrames[i], p = preparedFrames[i], c = cameraFrames[i], projected = projection[i], oracle = oracleFrames[i], source = sourceFrames[i];
    const intrinsics = object(c.intrinsics);
    requireValue(f.ordinal === i && p.ordinal === i && c.ordinal === i && projected.ordinal === i && oracle.ordinal === i, "Fixture or camera views are reordered.");
    requireValue(intrinsics.model === "PINHOLE" && intrinsics.width === q.width && intrinsics.height === q.height
      && same(f.dimensions, [q.width, q.height]) && source.width === q.width && source.height === q.height,
    "Generator camera and decoded image dimensions or projection differ.");
    const keys = ["ordinal", "pts", "timeBase", "worldToCameraR", "worldToCameraT", "center", "intrinsics"];
    requireValue(exactNumbers(Object.fromEntries(keys.map(k => [k, c[k]])), projected), "Generator camera projection silently substituted source bytes or numbers.");
    requireValue(f.frameId === p.frameId && f.sha256 === p.sha256 && f.byteLength === p.byteLength && f.rawRgbSha256 === f.oracleRgbSha256
      && oracle.rawRgbSha256 === f.rawRgbSha256 && oracle.oracleRgbExact === true && oracle.cameraMatrixBytesExact === true
      && p.cameraManifestSelector === `/cases[id=arc]/frames[ordinal=${i}]`, "Corrected frame, camera selector and independent oracle disagree.");
    const matches = publishedFrames.filter(a => a.ordinal === i);
    requireValue(matches.length === 1, "Published corrected view is missing or repeated.");
    const published = matches[0], item = deps.readEvidenceItem(source.sourceEvidenceId);
    requireValue(item && deps.evidenceAvailable(item.id) && item.caseId === q.caseId && object(published.evidence).id === item.id
      && published.sha256 === f.sha256 && item.original.sha256 === f.sha256 && item.original.byteLength === f.byteLength,
    "Native measurement does not name the exact corrected acquired frame.");
    const receipt = deps.getForensicReceipt(request.sourceReceiptIds[i]);
    requireValue(receipt && receipt.completion === "complete" && receipt.caseId === q.caseId && receipt.analyzer.id === "image-measurements"
      && receipt.id === source.receiptId && source.inputOrder === i && source.streamIndex === 0 && source.decodedOrdinal === 0,
    "Native view does not have its own completed measurement receipt.");
    const spec = deps.readExperimentSpec(receipt.experimentId);
    requireValue(spec && spec.caseId === q.caseId && spec.inputs.length === 1 && spec.inputs[0].evidenceId === item.id
      && same(spec.inputs[0].artifact, item.original) && receipt.inputs.length === 1 && same(receipt.inputs[0], item.original),
    "Measurement original input differs from corrected fixture evidence.");
    requireValue(receipt.specSha256 === spec.specSha256 && same(receipt.analyzer, spec.analyzer)
      && receipt.environmentSha256 === spec.analyzer.environmentSha256
      && same(spec.parameters, { streamIndex: 0, frameOrdinals: [0] }), "Measurement receipt differs from its exact specification and decoder authority.");
    const raw = native.inputs.find(v => v.artifact.id === source.nativeArtifactId)?.artifact;
    const display = native.inputs.find(v => v.artifact.id === source.displayArtifactId)?.artifact;
    requireValue(raw && display && raw.sha256 === f.rawRgbSha256 && raw.byteLength === q.width * q.height * 3, "Decoded native RGB differs from the independently validated fixture.");
    requireValue(receipt.outputs.some(output => same(output, raw)) && receipt.outputs.some(output => same(output, display)),
      "Native or display artifact differs from its sealed receipt output.");
    const rawBytes = await deps.readArtifactBytes(raw, q.width * q.height * 3);
    requireValue(forensicByteHash(rawBytes) === f.rawRgbSha256, "Native RGB bytes changed.");
    await deps.readArtifactBytes(item.original, 1024 * 1024);
    const displayBytes = await deps.readArtifactBytes(display, 1024 * 1024);
    // Only hash-bound 512x384 RGB PNG derivatives enter this bounded pixel join.
    const decoder = sharp(displayBytes, { limitInputPixels: q.width * q.height, failOn: "warning" });
    const metadata = await decoder.metadata();
    requireValue(metadata.format === "png" && metadata.width === q.width && metadata.height === q.height && metadata.channels === 3
      && metadata.depth === "uchar" && !metadata.hasAlpha && (!metadata.pages || metadata.pages === 1), "Display proxy is not the bounded RGB8 observation.");
    const rgb = await decoder.raw().toBuffer({ resolveWithObject: true });
    requireValue(rgb.info.channels === 3 && rgb.data.equals(rawBytes), "Display proxy pixels differ from the exact native generator observation.");
    const rawCamera = { model: "PINHOLE", params: intrinsics.params, worldToCameraR: c.worldToCameraR, worldToCameraT: c.worldToCameraT, center: c.center } as SpatialCamera;
    const camera = parseSpatialCamera(normalize(rawCamera, `/frames/${i}`, negativeZeroPaths));
    rawCameras.push(rawCamera); cameras.push(camera);
    frames.push({ fixtureOrdinal: i, fixtureFrameId: f.frameId as string, original: item.original, sourceIdentity: source, native: raw, display, camera, measurementReceiptSha256: receipt.receiptSha256 });
  }
  return {
    schema: "forensic-generator-camera-admission/v1", caseId: q.caseId, requestSha256: forensicHash(request), authorityType: "GENERATOR_GROUND_TRUTH", sourceKind: q.sourceKind,
    qualificationId: q.id, qualificationSha256: forensicHash(q), fixtureId: q.fixtureId, preparedDatasetId: q.preparedDatasetId,
    evidence, sourceGeneratorSha256: q.sourceGeneratorSha256, rendererSha256: q.rendererSha256, cameraCase: q.cameraCase, coordinateSystem: SPATIAL_COORDINATES,
    cameraNormalization: { rule: "signed-zero-to-positive-zero/v1", sourceFloat64Sha256: generatorCameraFloat64Sha256(rawCameras), normalizedFloat64Sha256: generatorCameraFloat64Sha256(cameras), negativeZeroPaths },
    frames, policy: { version: "spatial-dataset-policy/v1", seed: 7, masks: [], trainFrameIds: q.split.train.map(i => sourceFrames[i].id),
      validationFrameIds: q.split.validation.map(i => sourceFrames[i].id), heldOutFrameIds: q.split["held-out"].map(i => sourceFrames[i].id) },
    historicalComparison: { originalF4ReceiptId: history.originalF4ReceiptId as string, originalF5DatasetSha256: history.originalF5DatasetSha256 as string, role: "historical-comparison-only" },
    limitations: ["Camera authority is the reviewed controlled generator, not an F4 solve or camera-estimation result.",
      "Ideal static opaque planar scene; no real-sensor or photometric realism claim.",
      "Raw camera manifest bytes are preserved. Canonical numerical cameras explicitly normalize signed zero only; both float64 projections are hash-bound.",
      "Dataset camera admission does not authorize Gaussian training. Any future training must cite this admission and obtain separate execution authority.",
      "Native still-image decoder timestamps remain separate from generator view ordinals and the generator timebase."],
  };
}
