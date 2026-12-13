/** Closed metadata contracts for the qualified twelve-view synthetic fixture.
 * Parsing establishes structural integrity; the admission server separately
 * verifies the qualified generator and every referenced immutable artifact. */
import { canonicalForensicJson, forensicByteHash, forensicHash, type ForensicJson, type ForensicJsonObject } from "./canonical";
import { parseArtifactRef, type ArtifactRef } from "./contracts";
import { parseSpatialParameters, parseSpatialMask, type SpatialDatasetPolicy, type SpatialMask } from "./spatial-parameters";
import { GENERATOR_SPATIAL_SCOPE, SPATIAL_COORDINATES, SpatialContractError, parseSpatialCamera, spatialArray, spatialFrameId, spatialNumber, spatialRecord, spatialSha, spatialText, spatialUuid, type SpatialCamera, type SpatialSplit } from "./spatial-types";

export const CAMERA_AUTHORITY_TYPES = ["F4_SOLVED", "GENERATOR_GROUND_TRUTH", "IMPORTED_EXTERNAL", "HISTORICAL_TRANSFER"] as const;
export type CameraAuthorityType = (typeof CAMERA_AUTHORITY_TYPES)[number];
export { GENERATOR_SPATIAL_SCOPE };

export interface GeneratorSourceIdentity {
  readonly id: string; readonly sourceEvidenceId: string; readonly receiptId: string;
  readonly streamIndex: number; readonly decodedOrdinal: number;
  readonly pts: string; readonly timeBaseNumerator: string; readonly timeBaseDenominator: string;
  readonly nativeSha256: string; readonly displaySha256: string;
  readonly nativeArtifactId: string; readonly displayArtifactId: string;
  readonly width: number; readonly height: number; readonly bitDepth: number; readonly nativePixelFormat: string;
  readonly decoderBuild: string; readonly conversionPath: readonly ForensicJson[]; readonly displayConversion: readonly ForensicJson[];
  readonly statistics: ForensicJsonObject; readonly inputOrder: number;
}
export interface GeneratorAdmissionFrame {
  readonly fixtureOrdinal: number; readonly fixtureFrameId: string; readonly original: ArtifactRef;
  readonly sourceIdentity: GeneratorSourceIdentity; readonly native: ArtifactRef; readonly display: ArtifactRef;
  readonly camera: SpatialCamera; readonly measurementReceiptSha256: string;
}
export interface GeneratorCameraAdmissionMaterial {
  readonly schema: "forensic-generator-camera-admission/v1";
  readonly id: string; readonly caseId: string; readonly createdAt: string; readonly requestSha256: string; readonly datasetId: string;
  readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly sourceKind: "controlled-synthetic"; readonly qualificationId: string; readonly qualificationSha256: string;
  readonly fixtureId: string; readonly preparedDatasetId: string;
  readonly evidence: Readonly<Record<"fixture" | "preparedDataset" | "cameras" | "cameraProjection" | "scene" | "validation" | "publication", ArtifactRef>>;
  readonly sourceGeneratorSha256: string; readonly rendererSha256: string; readonly cameraCase: "arc";
  readonly coordinateSystem: typeof SPATIAL_COORDINATES;
  readonly cameraNormalization: {
    readonly rule: "signed-zero-to-positive-zero/v1"; readonly sourceFloat64Sha256: string;
    readonly normalizedFloat64Sha256: string; readonly negativeZeroPaths: readonly string[];
  };
  readonly frames: readonly GeneratorAdmissionFrame[]; readonly policy: SpatialDatasetPolicy;
  readonly historicalComparison: { readonly originalF4ReceiptId: string; readonly originalF5DatasetSha256: string; readonly role: "historical-comparison-only" };
  readonly limitations: readonly string[];
}
export interface GeneratorCameraAdmission extends GeneratorCameraAdmissionMaterial { readonly admissionSha256: string }
export interface GeneratorDatasetFrame {
  readonly frameId: string; readonly sourceIdentity: GeneratorSourceIdentity; readonly camera: SpatialCamera;
  readonly split: SpatialSplit; readonly masks: readonly SpatialMask[];
}
export interface GeneratorSpatialDatasetMaterial {
  readonly schema: "forensic-spatial-generator-dataset/v1"; readonly id: string; readonly caseId: string; readonly createdAt: string;
  readonly cameraAuthority: { readonly type: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string };
  readonly coordinateSystem: typeof SPATIAL_COORDINATES; readonly scope: typeof GENERATOR_SPATIAL_SCOPE;
  readonly policy: SpatialDatasetPolicy; readonly frames: readonly GeneratorDatasetFrame[]; readonly excluded: readonly [];
  readonly sourceFixture: {
    readonly fixtureId: string; readonly preparedDatasetId: string; readonly cameraManifestSha256: string;
    readonly sceneDefinitionSha256: string; readonly sourceGeneratorSha256: string; readonly rendererSha256: string;
    readonly oracleValidationSha256: string; readonly splitSha256: string;
  };
  readonly status: "F5_ADMITTED"; readonly trainingAuthorized: false; readonly limitations: readonly string[];
}
export interface GeneratorSpatialDataset extends GeneratorSpatialDatasetMaterial { readonly datasetSha256: string }

const ADMISSION_KEYS = ["schema", "id", "caseId", "createdAt", "requestSha256", "datasetId", "authorityType", "sourceKind", "qualificationId", "qualificationSha256", "fixtureId", "preparedDatasetId", "evidence", "sourceGeneratorSha256", "rendererSha256", "cameraCase", "coordinateSystem", "cameraNormalization", "frames", "policy", "historicalComparison", "limitations"] as const;
const DATASET_KEYS = ["schema", "id", "caseId", "createdAt", "cameraAuthority", "coordinateSystem", "scope", "policy", "frames", "excluded", "sourceFixture", "status", "trainingAuthorized", "limitations"] as const;
const SOURCE_KEYS = ["id", "sourceEvidenceId", "receiptId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator", "nativeSha256", "displaySha256", "nativeArtifactId", "displayArtifactId", "width", "height", "bitDepth", "nativePixelFormat", "decoderBuild", "conversionPath", "displayConversion", "statistics", "inputOrder"] as const;
const EVIDENCE_KEYS = ["fixture", "preparedDataset", "cameras", "cameraProjection", "scene", "validation", "publication"] as const;
const SPLITS = { trainFrameIds: [0, 1, 3, 4, 6, 7, 9], validationFrameIds: [10], heldOutFrameIds: [2, 5, 8, 11] } as const;
function fail(message: string): never { throw new SpatialContractError(`Invalid generator camera contract: ${message}`); }
function same(a: unknown, b: unknown): boolean { return canonicalForensicJson(a) === canonicalForensicJson(b); }
function strings(value: unknown, maximum = 256): void { spatialArray(value, maximum).forEach(v => spatialText(v)); }
function time(value: unknown): void { spatialText(value, 40); if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail("invalid UTC timestamp"); }
function coordinates(value: unknown): void { spatialRecord(value, Object.keys(SPATIAL_COORDINATES)); if (!same(value, SPATIAL_COORDINATES)) fail("unsupported coordinate convention"); }
function rational(value: unknown, positive = false): void { if (typeof value !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(value) || value === "-0" || value.length > 40 || positive && BigInt(value) <= BigInt(0)) fail("invalid exact decoder timestamp"); }
function unique(values: readonly unknown[], what: string): void { if (new Set(values).size !== values.length) fail(`duplicate ${what}`); }
function boundedJson(value: unknown): void {
  // Canonical JSON also rejects NaN, negative zero, cycles and exotic objects.
  if (canonicalForensicJson(value).length > 4 * 1024 ** 2) fail("metadata exceeds its bound");
}
function artifact(value: unknown, role: ArtifactRef["role"], storage: ArtifactRef["storage"]): ArtifactRef {
  const ref = parseArtifactRef(value);
  if (ref.role !== role || ref.storage !== storage || ref.byteLength < 1) fail("artifact role, storage or byte length disagrees");
  return ref;
}
export function parseGeneratorSourceIdentity(value: unknown): GeneratorSourceIdentity {
  const r = spatialRecord(value, SOURCE_KEYS);
  spatialFrameId(r.id); [r.sourceEvidenceId, r.receiptId, r.nativeArtifactId, r.displayArtifactId].forEach(spatialUuid);
  [r.nativeSha256, r.displaySha256, r.decoderBuild].forEach(spatialSha);
  spatialNumber(r.streamIndex, 0, 1000, true); spatialNumber(r.decodedOrdinal, 0, 0, true);
  if (r.id !== `${r.receiptId}:${r.decodedOrdinal}`) fail("source frame differs from its receipt and decoded ordinal");
  rational(r.pts); rational(r.timeBaseNumerator, true); rational(r.timeBaseDenominator, true);
  spatialNumber(r.width, 16, 1024, true); spatialNumber(r.height, 16, 1024, true);
  if (r.bitDepth !== 8 || r.nativePixelFormat !== "rgb24") fail("generator observation requires native RGB24");
  spatialNumber(r.inputOrder, 0, 11, true);
  spatialArray(r.conversionPath, 256); spatialArray(r.displayConversion, 256); spatialRecord(r.statistics); boundedJson(r);
  return structuredClone(value) as GeneratorSourceIdentity;
}
function policyFor(value: unknown, frames: readonly GeneratorSourceIdentity[]): SpatialDatasetPolicy {
  const policy = parseSpatialParameters("spatial-dataset", value) as unknown as SpatialDatasetPolicy;
  for (const key of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"] as const) {
    if (!same(policy[key], SPLITS[key].map(i => frames[i].id))) fail("policy changed the fixed seven/one/four fixture split or its order");
  }
  const splitByFrame = new Map<string, string>();
  for (const key of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"] as const) for (const id of policy[key]) splitByFrame.set(id, key);
  for (const key of ["nativeSha256", "displaySha256"] as const) {
    const observed = new Map<string, string>();
    for (const frame of frames) {
      const group = splitByFrame.get(frame.id)!;
      if (observed.has(frame[key]) && observed.get(frame[key]) !== group) fail("identical observation bytes cross the frozen split");
      observed.set(frame[key], group);
    }
  }
  return policy;
}
function frameIdentities(frames: readonly GeneratorSourceIdentity[]): void {
  if (frames.length !== 12) fail("exactly twelve source frames are required");
  for (const key of ["id", "receiptId", "sourceEvidenceId", "nativeArtifactId", "displayArtifactId"] as const) unique(frames.map(f => f[key]), key);
  frames.forEach((frame, i) => { if (frame.inputOrder !== i) fail("source input order differs from fixture order"); });
}
/** Fixed ordinal order; each camera contributes params[4], row-major R[9],
 * T[3], center[3], encoded as IEEE754 float64 little-endian. This serializer
 * preserves signed zero; canonical camera parsing separately excludes it. */
export function generatorCameraFloat64Sha256(cameras: readonly SpatialCamera[]): string {
  const values = cameras.flatMap(camera => [...camera.params, ...camera.worldToCameraR.flat(), ...camera.worldToCameraT, ...camera.center]);
  const bytes = Buffer.alloc(values.length * 8);
  values.forEach((value, i) => { if (typeof value !== "number" || !Number.isFinite(value)) fail("camera float64 projection is non-finite"); bytes.writeDoubleLE(value, i * 8); });
  return forensicByteHash(bytes);
}
function parseAdmissionMaterial(value: unknown): GeneratorCameraAdmissionMaterial {
  const r = spatialRecord(value, ADMISSION_KEYS);
  if (r.schema !== "forensic-generator-camera-admission/v1" || r.authorityType !== "GENERATOR_GROUND_TRUTH" || r.sourceKind !== "controlled-synthetic" || r.cameraCase !== "arc") fail("unsupported generator authority or schema");
  [r.id, r.caseId, r.datasetId, r.fixtureId, r.preparedDatasetId].forEach(spatialUuid);
  unique([r.id, r.datasetId, r.fixtureId, r.preparedDatasetId], "promotion identity");
  time(r.createdAt); spatialText(r.qualificationId, 160);
  [r.requestSha256, r.qualificationSha256, r.sourceGeneratorSha256, r.rendererSha256].forEach(spatialSha); coordinates(r.coordinateSystem); strings(r.limitations);
  const evidence = spatialRecord(r.evidence, EVIDENCE_KEYS);
  const refs = EVIDENCE_KEYS.map(key => artifact(evidence[key], "encoded-original", "originals")); unique(refs.map(ref => ref.id), "evidence artifact");
  const normalization = spatialRecord(r.cameraNormalization, ["rule", "sourceFloat64Sha256", "normalizedFloat64Sha256", "negativeZeroPaths"]);
  if (normalization.rule !== "signed-zero-to-positive-zero/v1") fail("unsupported camera normalization");
  spatialSha(normalization.sourceFloat64Sha256); spatialSha(normalization.normalizedFloat64Sha256); strings(normalization.negativeZeroPaths, 512);
  const paths = normalization.negativeZeroPaths as string[]; unique(paths, "negative-zero path");
  if ((paths.length === 0) !== (normalization.sourceFloat64Sha256 === normalization.normalizedFloat64Sha256)) fail("signed-zero normalization digests disagree with declared changes");
  const frames = spatialArray(r.frames, 12);
  if (frames.length !== 12) fail("exactly twelve fixture frames are required");
  const identities = frames.map((raw, i) => {
    const frame = spatialRecord(raw, ["fixtureOrdinal", "fixtureFrameId", "original", "sourceIdentity", "native", "display", "camera", "measurementReceiptSha256"]);
    if (frame.fixtureOrdinal !== i) fail("fixture ordinal is missing or reordered"); spatialUuid(frame.fixtureFrameId); spatialSha(frame.measurementReceiptSha256);
    const source = parseGeneratorSourceIdentity(frame.sourceIdentity), original = artifact(frame.original, "encoded-original", "originals"), native = artifact(frame.native, "native-decoded", "derived"), display = artifact(frame.display, "display-proxy", "derived");
    if (source.sourceEvidenceId !== original.id || source.nativeArtifactId !== native.id || source.nativeSha256 !== native.sha256 || source.displayArtifactId !== display.id || source.displaySha256 !== display.sha256 || native.byteLength !== source.width * source.height * 3) fail("native/display artifacts differ from their exact frame identity");
    unique([original.id, native.id, display.id], "frame artifact"); parseSpatialCamera(frame.camera); return source;
  });
  frameIdentities(identities); unique(frames.map(f => spatialRecord(f).fixtureFrameId), "fixture frame"); policyFor(r.policy, identities);
  if (generatorCameraFloat64Sha256(frames.map(f => spatialRecord(f).camera as SpatialCamera)) !== normalization.normalizedFloat64Sha256) fail("canonical camera projection differs from its float64 digest");
  const historical = spatialRecord(r.historicalComparison, ["originalF4ReceiptId", "originalF5DatasetSha256", "role"]);
  spatialUuid(historical.originalF4ReceiptId); spatialSha(historical.originalF5DatasetSha256);
  if (historical.role !== "historical-comparison-only") fail("historical camera comparison cannot confer authority");
  boundedJson(r); return structuredClone(value) as GeneratorCameraAdmissionMaterial;
}
export function sealGeneratorCameraAdmission(material: GeneratorCameraAdmissionMaterial): GeneratorCameraAdmission {
  const parsed = parseAdmissionMaterial(material); return { ...parsed, admissionSha256: forensicHash(parsed) };
}
export function parseGeneratorCameraAdmission(value: unknown): GeneratorCameraAdmission {
  const r = spatialRecord(value, [...ADMISSION_KEYS, "admissionSha256"]); spatialSha(r.admissionSha256);
  const { admissionSha256, ...material } = r, parsed = parseAdmissionMaterial(material);
  if (forensicHash(parsed) !== admissionSha256) fail("admission digest differs from its material");
  return { ...parsed, admissionSha256 };
}
function splitFor(policy: SpatialDatasetPolicy, frameId: string): SpatialSplit {
  return policy.trainFrameIds.includes(frameId) ? "train" : policy.validationFrameIds.includes(frameId) ? "validation" : "held-out";
}
function masksFor(policy: SpatialDatasetPolicy, frameId: string): SpatialMask[] {
  return policy.masks.filter(mask => mask.frameId === frameId).map(({ frameId: _frameId, ...mask }) => mask);
}
function parseDatasetMaterial(value: unknown): GeneratorSpatialDatasetMaterial {
  const r = spatialRecord(value, DATASET_KEYS);
  if (r.schema !== "forensic-spatial-generator-dataset/v1" || r.scope !== GENERATOR_SPATIAL_SCOPE || r.status !== "F5_ADMITTED" || r.trainingAuthorized !== false) fail("unsupported dataset schema, scope or training authority");
  spatialUuid(r.id); spatialUuid(r.caseId); time(r.createdAt); coordinates(r.coordinateSystem); strings(r.limitations);
  const authority = spatialRecord(r.cameraAuthority, ["type", "admissionId", "admissionSha256"]);
  if (authority.type !== "GENERATOR_GROUND_TRUTH") fail("dataset lacks sole generator authority"); spatialUuid(authority.admissionId); spatialSha(authority.admissionSha256);
  if (r.id === authority.admissionId) fail("dataset must have its own identity");
  const frames = spatialArray(r.frames, 12);
  if (frames.length !== 12) fail("exactly twelve dataset frames are required");
  const identities = frames.map(raw => {
    const frame = spatialRecord(raw, ["frameId", "sourceIdentity", "camera", "split", "masks"]);
    spatialFrameId(frame.frameId); const source = parseGeneratorSourceIdentity(frame.sourceIdentity);
    if (frame.frameId !== source.id) fail("dataset frame differs from its source identity");
    parseSpatialCamera(frame.camera); spatialArray(frame.masks, 64).forEach(parseSpatialMask); return source;
  });
  frameIdentities(identities); const policy = policyFor(r.policy, identities);
  frames.forEach(raw => { const frame = spatialRecord(raw); if (frame.split !== splitFor(policy, frame.frameId as string) || !same(frame.masks, masksFor(policy, frame.frameId as string))) fail("dataset split or masks differ from policy"); });
  if (spatialArray(r.excluded, 0).length) fail("the admitted fixture cannot omit views");
  const source = spatialRecord(r.sourceFixture, ["fixtureId", "preparedDatasetId", "cameraManifestSha256", "sceneDefinitionSha256", "sourceGeneratorSha256", "rendererSha256", "oracleValidationSha256", "splitSha256"]);
  spatialUuid(source.fixtureId); spatialUuid(source.preparedDatasetId);
  unique([r.id, source.fixtureId, source.preparedDatasetId], "dataset promotion identity");
  for (const key of ["cameraManifestSha256", "sceneDefinitionSha256", "sourceGeneratorSha256", "rendererSha256", "oracleValidationSha256", "splitSha256"]) spatialSha(source[key]);
  if (source.splitSha256 !== forensicHash(policy)) fail("dataset split digest differs from its policy");
  boundedJson(r); return structuredClone(value) as GeneratorSpatialDatasetMaterial;
}
export function sealGeneratorSpatialDataset(material: GeneratorSpatialDatasetMaterial): GeneratorSpatialDataset {
  const parsed = parseDatasetMaterial(material); return { ...parsed, datasetSha256: forensicHash(parsed) };
}
export function parseGeneratorSpatialDataset(value: unknown): GeneratorSpatialDataset {
  const r = spatialRecord(value, [...DATASET_KEYS, "datasetSha256"]); spatialSha(r.datasetSha256);
  const { datasetSha256, ...material } = r, parsed = parseDatasetMaterial(material);
  if (forensicHash(parsed) !== datasetSha256) fail("dataset digest differs from its material");
  return { ...parsed, datasetSha256 };
}
export function buildGeneratorSpatialDataset(value: GeneratorCameraAdmission): GeneratorSpatialDataset {
  const admission = parseGeneratorCameraAdmission(value);
  return sealGeneratorSpatialDataset({
    schema: "forensic-spatial-generator-dataset/v1", id: admission.datasetId, caseId: admission.caseId, createdAt: admission.createdAt,
    cameraAuthority: { type: admission.authorityType, admissionId: admission.id, admissionSha256: admission.admissionSha256 },
    coordinateSystem: admission.coordinateSystem, scope: GENERATOR_SPATIAL_SCOPE, policy: admission.policy,
    frames: admission.frames.map(frame => ({ frameId: frame.sourceIdentity.id, sourceIdentity: frame.sourceIdentity, camera: frame.camera, split: splitFor(admission.policy, frame.sourceIdentity.id), masks: masksFor(admission.policy, frame.sourceIdentity.id) })),
    excluded: [], sourceFixture: { fixtureId: admission.fixtureId, preparedDatasetId: admission.preparedDatasetId, cameraManifestSha256: admission.evidence.cameras.sha256, sceneDefinitionSha256: admission.evidence.scene.sha256, sourceGeneratorSha256: admission.sourceGeneratorSha256, rendererSha256: admission.rendererSha256, oracleValidationSha256: admission.evidence.validation.sha256, splitSha256: forensicHash(admission.policy) },
    status: "F5_ADMITTED", trainingAuthorized: false, limitations: admission.limitations,
  });
}
export function validateDatasetAdmissionJoin(dataset: unknown, admission: unknown): void {
  const parsed = parseGeneratorSpatialDataset(dataset), expected = buildGeneratorSpatialDataset(parseGeneratorCameraAdmission(admission));
  if (!same(parsed, expected)) fail("dataset is not the exact projection of its sealed camera admission");
}

export const Q2_FIXTURE_ID = "f5-q2-elevated-correlated-albedo/v1" as const;
export const Q2_SPLITS = { trainFrameIds: [0, 1, 3, 4, 8, 9, 10, 11], validationFrameIds: [6], heldOutFrameIds: [2, 5, 7] } as const;
const Q2_ADMISSION_KEYS = ["schema", "id", "caseId", "createdAt", "requestSha256", "datasetId", "authorityType", "sourceKind", "qualificationId", "qualificationSha256", "fixtureId", "preparedDatasetId", "evidence", "sourceGeneratorSha256", "rendererSha256", "cameraCase", "coordinateSystem", "cameraNormalization", "frames", "policy", "limitations"] as const;
export interface Q2GeneratorCameraAdmissionMaterial {
  readonly schema: "forensic-q2-generator-camera-admission/v1";
  readonly id: string; readonly caseId: string; readonly createdAt: string; readonly requestSha256: string; readonly datasetId: string;
  readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly sourceKind: "controlled-synthetic"; readonly qualificationId: string; readonly qualificationSha256: string;
  readonly fixtureId: typeof Q2_FIXTURE_ID; readonly preparedDatasetId: string;
  readonly evidence: Readonly<Record<"fixture" | "preparedDataset" | "cameras" | "cameraProjection" | "scene" | "validation" | "publication", ArtifactRef>>;
  readonly sourceGeneratorSha256: string; readonly rendererSha256: string; readonly cameraCase: "elevated-two-band";
  readonly coordinateSystem: typeof SPATIAL_COORDINATES;
  readonly cameraNormalization: {
    readonly rule: "signed-zero-to-positive-zero/v1"; readonly sourceFloat64Sha256: string;
    readonly normalizedFloat64Sha256: string; readonly negativeZeroPaths: readonly string[];
  };
  readonly frames: readonly GeneratorAdmissionFrame[]; readonly policy: SpatialDatasetPolicy;
  readonly limitations: readonly string[];
}
export interface Q2GeneratorCameraAdmission extends Q2GeneratorCameraAdmissionMaterial { readonly admissionSha256: string }
export interface Q2GeneratorSpatialDatasetMaterial extends Omit<GeneratorSpatialDatasetMaterial, "schema" | "sourceFixture"> {
  readonly schema: "forensic-spatial-q2-generator-dataset/v1";
  readonly sourceFixture: Omit<GeneratorSpatialDatasetMaterial["sourceFixture"], "fixtureId"> & { readonly fixtureId: typeof Q2_FIXTURE_ID };
}
export interface Q2GeneratorSpatialDataset extends Q2GeneratorSpatialDatasetMaterial { readonly datasetSha256: string }
export type AnyGeneratorCameraAdmission = GeneratorCameraAdmission | Q2GeneratorCameraAdmission;
export type AnyGeneratorSpatialDataset = GeneratorSpatialDataset | Q2GeneratorSpatialDataset;

function policyForQ2(value: unknown, frames: readonly GeneratorSourceIdentity[]): SpatialDatasetPolicy {
  const policy = parseSpatialParameters("spatial-dataset", value) as unknown as SpatialDatasetPolicy;
  for (const key of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"] as const) {
    if (!same(policy[key], Q2_SPLITS[key].map(i => frames[i].id))) fail("Q2 policy changed the frozen eight/one/three elevated split or its order");
  }
  const splitByFrame = new Map<string, string>();
  for (const key of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"] as const) for (const id of policy[key]) splitByFrame.set(id, key);
  for (const key of ["nativeSha256", "displaySha256"] as const) {
    const observed = new Map<string, string>();
    for (const frame of frames) {
      const group = splitByFrame.get(frame.id)!;
      if (observed.has(frame[key]) && observed.get(frame[key]) !== group) fail("identical observation bytes cross the frozen split");
      observed.set(frame[key], group);
    }
  }
  return policy;
}
function parseQ2AdmissionMaterial(value: unknown): Q2GeneratorCameraAdmissionMaterial {
  const r = spatialRecord(value, Q2_ADMISSION_KEYS);
  if (r.schema !== "forensic-q2-generator-camera-admission/v1") fail("unsupported Q2 admission schema");
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") fail("Q2 admission requires generator ground truth");
  if (r.sourceKind !== "controlled-synthetic") fail("Q2 is qualification-only controlled synthetic");
  if (r.cameraCase !== "elevated-two-band") fail("Q2 camera case must be elevated-two-band");
  if (r.fixtureId !== Q2_FIXTURE_ID) fail("unknown Q2 fixture identity");
  if ("historicalComparison" in r) fail("Q2 admission cannot claim F4 historicalComparison");
  [r.id, r.caseId, r.datasetId, r.preparedDatasetId].forEach(spatialUuid);
  unique([r.id, r.caseId, r.datasetId, r.preparedDatasetId], "Q2 promotion identity");
  time(r.createdAt); spatialText(r.qualificationId, 160);
  [r.requestSha256, r.qualificationSha256, r.sourceGeneratorSha256, r.rendererSha256].forEach(spatialSha); coordinates(r.coordinateSystem); strings(r.limitations);
  const evidence = spatialRecord(r.evidence, EVIDENCE_KEYS);
  const refs = EVIDENCE_KEYS.map(key => artifact(evidence[key], "encoded-original", "originals")); unique(refs.map(ref => ref.id), "evidence artifact");
  const normalization = spatialRecord(r.cameraNormalization, ["rule", "sourceFloat64Sha256", "normalizedFloat64Sha256", "negativeZeroPaths"]);
  if (normalization.rule !== "signed-zero-to-positive-zero/v1") fail("unsupported camera normalization");
  spatialSha(normalization.sourceFloat64Sha256); spatialSha(normalization.normalizedFloat64Sha256); strings(normalization.negativeZeroPaths, 512);
  const paths = normalization.negativeZeroPaths as string[]; unique(paths, "negative-zero path");
  if ((paths.length === 0) !== (normalization.sourceFloat64Sha256 === normalization.normalizedFloat64Sha256)) fail("signed-zero normalization digests disagree with declared changes");
  const frames = spatialArray(r.frames, 12);
  if (frames.length !== 12) fail("exactly twelve fixture frames are required");
  const identities = frames.map((raw, i) => {
    const frame = spatialRecord(raw, ["fixtureOrdinal", "fixtureFrameId", "original", "sourceIdentity", "native", "display", "camera", "measurementReceiptSha256"]);
    if (frame.fixtureOrdinal !== i) fail("fixture ordinal is missing or reordered"); spatialUuid(frame.fixtureFrameId); spatialSha(frame.measurementReceiptSha256);
    const source = parseGeneratorSourceIdentity(frame.sourceIdentity), original = artifact(frame.original, "encoded-original", "originals"), native = artifact(frame.native, "native-decoded", "derived"), display = artifact(frame.display, "display-proxy", "derived");
    if (source.sourceEvidenceId !== original.id || source.nativeArtifactId !== native.id || source.nativeSha256 !== native.sha256 || source.displayArtifactId !== display.id || source.displaySha256 !== display.sha256 || native.byteLength !== source.width * source.height * 3) fail("native/display artifacts differ from their exact frame identity");
    unique([original.id, native.id, display.id], "frame artifact"); parseSpatialCamera(frame.camera); return source;
  });
  frameIdentities(identities); unique(frames.map(f => spatialRecord(f).fixtureFrameId), "fixture frame"); policyForQ2(r.policy, identities);
  if (generatorCameraFloat64Sha256(frames.map(f => spatialRecord(f).camera as SpatialCamera)) !== normalization.normalizedFloat64Sha256) fail("canonical camera projection differs from its float64 digest");
  boundedJson(r); return structuredClone(value) as Q2GeneratorCameraAdmissionMaterial;
}
export function sealQ2GeneratorCameraAdmission(material: Q2GeneratorCameraAdmissionMaterial): Q2GeneratorCameraAdmission {
  const parsed = parseQ2AdmissionMaterial(material); return { ...parsed, admissionSha256: forensicHash(parsed) };
}
export function parseQ2GeneratorCameraAdmission(value: unknown): Q2GeneratorCameraAdmission {
  const r = spatialRecord(value, [...Q2_ADMISSION_KEYS, "admissionSha256"]); spatialSha(r.admissionSha256);
  const { admissionSha256, ...material } = r, parsed = parseQ2AdmissionMaterial(material);
  if (forensicHash(parsed) !== admissionSha256) fail("admission digest differs from its material");
  return { ...parsed, admissionSha256 };
}
function parseQ2DatasetMaterial(value: unknown): Q2GeneratorSpatialDatasetMaterial {
  const r = spatialRecord(value, DATASET_KEYS);
  if (r.schema !== "forensic-spatial-q2-generator-dataset/v1" || r.scope !== GENERATOR_SPATIAL_SCOPE || r.status !== "F5_ADMITTED" || r.trainingAuthorized !== false) fail("unsupported Q2 dataset schema, scope or training authority");
  spatialUuid(r.id); spatialUuid(r.caseId); time(r.createdAt); coordinates(r.coordinateSystem); strings(r.limitations);
  const authority = spatialRecord(r.cameraAuthority, ["type", "admissionId", "admissionSha256"]);
  if (authority.type !== "GENERATOR_GROUND_TRUTH") fail("dataset lacks sole generator authority"); spatialUuid(authority.admissionId); spatialSha(authority.admissionSha256);
  if (r.id === authority.admissionId) fail("dataset must have its own identity");
  const frames = spatialArray(r.frames, 12);
  if (frames.length !== 12) fail("exactly twelve dataset frames are required");
  const identities = frames.map(raw => {
    const frame = spatialRecord(raw, ["frameId", "sourceIdentity", "camera", "split", "masks"]);
    spatialFrameId(frame.frameId); const source = parseGeneratorSourceIdentity(frame.sourceIdentity);
    if (frame.frameId !== source.id) fail("dataset frame differs from its source identity");
    parseSpatialCamera(frame.camera); spatialArray(frame.masks, 64).forEach(parseSpatialMask); return source;
  });
  frameIdentities(identities); const policy = policyForQ2(r.policy, identities);
  frames.forEach(raw => { const frame = spatialRecord(raw); if (frame.split !== splitFor(policy, frame.frameId as string) || !same(frame.masks, masksFor(policy, frame.frameId as string))) fail("dataset split or masks differ from policy"); });
  if (spatialArray(r.excluded, 0).length) fail("the admitted fixture cannot omit views");
  const source = spatialRecord(r.sourceFixture, ["fixtureId", "preparedDatasetId", "cameraManifestSha256", "sceneDefinitionSha256", "sourceGeneratorSha256", "rendererSha256", "oracleValidationSha256", "splitSha256"]);
  if (source.fixtureId !== Q2_FIXTURE_ID) fail("unknown Q2 fixture identity"); spatialUuid(source.preparedDatasetId);
  unique([r.id, source.preparedDatasetId], "Q2 dataset promotion identity");
  for (const key of ["cameraManifestSha256", "sceneDefinitionSha256", "sourceGeneratorSha256", "rendererSha256", "oracleValidationSha256", "splitSha256"]) spatialSha(source[key]);
  if (source.splitSha256 !== forensicHash(policy)) fail("dataset split digest differs from its policy");
  boundedJson(r); return structuredClone(value) as Q2GeneratorSpatialDatasetMaterial;
}
export function sealQ2GeneratorSpatialDataset(material: Q2GeneratorSpatialDatasetMaterial): Q2GeneratorSpatialDataset {
  const parsed = parseQ2DatasetMaterial(material); return { ...parsed, datasetSha256: forensicHash(parsed) };
}
export function parseQ2GeneratorSpatialDataset(value: unknown): Q2GeneratorSpatialDataset {
  const r = spatialRecord(value, [...DATASET_KEYS, "datasetSha256"]); spatialSha(r.datasetSha256);
  const { datasetSha256, ...material } = r, parsed = parseQ2DatasetMaterial(material);
  if (forensicHash(parsed) !== datasetSha256) fail("dataset digest differs from its material");
  return { ...parsed, datasetSha256 };
}
export function buildQ2GeneratorSpatialDataset(value: Q2GeneratorCameraAdmission): Q2GeneratorSpatialDataset {
  const admission = parseQ2GeneratorCameraAdmission(value);
  return sealQ2GeneratorSpatialDataset({
    schema: "forensic-spatial-q2-generator-dataset/v1", id: admission.datasetId, caseId: admission.caseId, createdAt: admission.createdAt,
    cameraAuthority: { type: admission.authorityType, admissionId: admission.id, admissionSha256: admission.admissionSha256 },
    coordinateSystem: admission.coordinateSystem, scope: GENERATOR_SPATIAL_SCOPE, policy: admission.policy,
    frames: admission.frames.map(frame => ({ frameId: frame.sourceIdentity.id, sourceIdentity: frame.sourceIdentity, camera: frame.camera, split: splitFor(admission.policy, frame.sourceIdentity.id), masks: masksFor(admission.policy, frame.sourceIdentity.id) })),
    excluded: [], sourceFixture: { fixtureId: admission.fixtureId, preparedDatasetId: admission.preparedDatasetId, cameraManifestSha256: admission.evidence.cameras.sha256, sceneDefinitionSha256: admission.evidence.scene.sha256, sourceGeneratorSha256: admission.sourceGeneratorSha256, rendererSha256: admission.rendererSha256, oracleValidationSha256: admission.evidence.validation.sha256, splitSha256: forensicHash(admission.policy) },
    status: "F5_ADMITTED", trainingAuthorized: false, limitations: admission.limitations,
  });
}
export function validateQ2DatasetAdmissionJoin(dataset: unknown, admission: unknown): void {
  const parsed = parseQ2GeneratorSpatialDataset(dataset), expected = buildQ2GeneratorSpatialDataset(parseQ2GeneratorCameraAdmission(admission));
  if (!same(parsed, expected)) fail("Q2 dataset is not the exact projection of its sealed Q2 camera admission");
}
export function parseAnyGeneratorCameraAdmission(value: unknown): AnyGeneratorCameraAdmission {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-generator-camera-admission/v1") return parseGeneratorCameraAdmission(value);
  if (peek.schema === "forensic-q2-generator-camera-admission/v1") return parseQ2GeneratorCameraAdmission(value);
  fail("unknown generator camera admission schema");
}
export function parseAnyGeneratorSpatialDataset(value: unknown): AnyGeneratorSpatialDataset {
  const peek = spatialRecord(value);
  if (peek.schema === "forensic-spatial-generator-dataset/v1") return parseGeneratorSpatialDataset(value);
  if (peek.schema === "forensic-spatial-q2-generator-dataset/v1") return parseQ2GeneratorSpatialDataset(value);
  fail("unknown generator spatial dataset schema");
}
