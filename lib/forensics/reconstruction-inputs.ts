import "server-only";
/** Input closure of the governed photographic reconstruction (#18), resolved only from sealed receipt ids.
 *
 * scene-geometry-localize: one sealed scene-geometry-incremental receipt, then held-back photo-normalization receipts.
 * gaussian-reconstruction: that incremental receipt, then one sealed scene-geometry-localize receipt made against the
 * SAME geometry artifact. Training photographs are exactly the primary model's registered frames in the record's frame
 * order; held-back photographs are exactly the localization record's registered frames in its order. No held-back
 * photograph may be, by display bytes, by acquired evidence or by source receipt, anything the mapper was given: a
 * photograph that shaped the frozen model cannot measure it (forensics-server/reconstruction_policy.closure).
 *
 * The learned variant (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md) has the same shape with a sealed DA3-BASE
 * learned-geometry receipt as the frozen model: scene-geometry-localize-da3/v1 against it, then
 * gaussian-reconstruction-da3-init/v1 from its record, manifest and arrays (reconstruction_policy.learned_closure). */
import { ForensicError, forensicId, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { getForensicReceipt, listCaseDerivations, readExperimentSpec } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { normalizedPhotoFrame } from "./geometry-inputs";
import { INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES, INCREMENTAL_GEOMETRY_OUTPUTS, parseIncrementalGeometryArtifact, type IncrementalCamera, type IncrementalFrame, type IncrementalGeometryArtifact } from "./incremental-geometry-types";
import { LEARNED_GEOMETRY_ANALYZER, LEARNED_GEOMETRY_REPORT_LIMIT } from "./learned-geometry-parameters";
import { validateLearnedGeometryOutputs } from "./learned-geometry-server";
import {
  LOCALIZATION_LIMIT, LOCALIZATION_SCHEMA, LOCALIZE_ANALYZER, LOCALIZE_LEARNED_ROLES, LOCALIZE_METHOD, LOCALIZE_METHOD_DA3, LOCALIZE_OUTPUTS, LOCALIZE_ROLES,
  RECIPE_GAUSSIAN_DA3INIT, RECONSTRUCTION_LEARNED_ROLES, RECONSTRUCTION_MAX_INPUTS, RECONSTRUCTION_ROLES, reconstructionConfig,
} from "./reconstruction-parameters";

type Input = ExperimentSpec["inputs"][number];
const SHA = /^[0-9a-f]{64}$/;
const LEARNED_RECORD_SCHEMA = "recon-eval-reconstruction/v1";
const refuse = (message: string, code = "reconstruction-inputs"): never => { throw new ForensicError(message, 409, code); };
const heldOutInTraining = (message: string): never => { throw new ForensicError(message, 409, "heldout-in-training"); };

function sealedReceipt(id: string, caseId: string, analyzer: string): ForensicReceipt {
  forensicId(id);
  const receipt = getForensicReceipt(id);
  if (!receipt || receipt.caseId !== caseId || receipt.completion !== "complete" || receipt.analyzer.id !== analyzer) return refuse(`Select a completed ${analyzer} receipt in this case.`);
  return receipt;
}
/** One named sealed output artifact of a receipt, with the evidence id its derivation carries. */
function sealedArtifact(receipt: ForensicReceipt, basename: string): { artifact: ArtifactRef; evidenceId: string } {
  const matches = listCaseDerivations(receipt.caseId).filter(d => d.attemptId === receipt.attemptId && d.outputName === basename);
  if (matches.length !== 1 || !receipt.outputs.some(o => o.id === matches[0].output.id && o.sha256 === matches[0].output.sha256)) return refuse(`The sealed receipt has no single ${basename} artifact.`);
  return { artifact: matches[0].output, evidenceId: matches[0].evidenceId };
}
/** One named sealed JSON output of a receipt, parsed. */
async function sealedOutput(receipt: ForensicReceipt, basename: string, maximum: number): Promise<{ artifact: ArtifactRef; evidenceId: string; value: ForensicJsonObject }> {
  const sealed = sealedArtifact(receipt, basename);
  const bytes = await readArtifactBytes(sealed.artifact, maximum);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return refuse(`The sealed ${basename} is not supported JSON.`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return refuse(`The sealed ${basename} is not a JSON object.`);
  return { ...sealed, value: value as ForensicJsonObject };
}
/** The receipt that produced an artifact in this case (a receipt id is its attempt id), or null for an original. */
function producingReceiptId(caseId: string, artifactId: string): string | null {
  return listCaseDerivations(caseId).find(d => d.output.id === artifactId)?.attemptId ?? null;
}

export interface TrainingFrame { readonly frame: IncrementalFrame; readonly camera: IncrementalCamera; readonly input: Input }
export interface FrozenGeometry {
  readonly receipt: ForensicReceipt; readonly spec: ExperimentSpec; readonly artifact: ArtifactRef; readonly evidenceId: string;
  readonly record: IncrementalGeometryArtifact; readonly train: readonly TrainingFrame[];
  /** Everything the mapper was given: display/native bytes, acquired evidence and source receipts. */
  readonly mapper: { readonly shas: ReadonlySet<string>; readonly evidenceIds: ReadonlySet<string>; readonly receiptIds: ReadonlySet<string> };
}
/** The frozen incremental model of one sealed receipt, its primary model's registered frames and its mapper closure. */
export async function frozenGeometry(caseId: string, receiptId: string): Promise<FrozenGeometry> {
  const receipt = sealedReceipt(receiptId, caseId, "scene-geometry-incremental");
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== caseId || spec.specSha256 !== receipt.specSha256) return refuse("The incremental receipt has no frozen specification.");
  const source = await sealedOutput(receipt, INCREMENTAL_GEOMETRY_OUTPUTS[0], INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES);
  let record: IncrementalGeometryArtifact;
  try { record = parseIncrementalGeometryArtifact(source.value); } catch (error) { return refuse(error instanceof Error ? error.message : "The incremental record is unreadable."); }
  if (record.primaryModelIndex === null) return refuse("The incremental record has no primary model; nothing can be localized or reconstructed against it.", "reconstruction-no-model");
  const model = record.models[record.primaryModelIndex];
  const cameras = new Map(model.cameras.map(c => [c.frameId, c]));
  const train: TrainingFrame[] = [];
  for (const frame of record.frames) {
    const camera = cameras.get(frame.id);
    if (!camera) continue;
    const input = spec.inputs.find(i => i.role === "geometry-display-input" && i.artifact.sha256 === frame.displaySha256);
    if (!input) return refuse("A registered frame's display photograph is not an input of the incremental receipt.");
    if (camera.params.length !== 4 || camera.params.some(v => typeof v !== "number" || !Number.isFinite(v))) return refuse("A registered camera is not a PINHOLE camera.");
    train.push({ frame, camera, input });
  }
  if (!train.length || train.length !== model.registeredCount || train.length !== cameras.size) return refuse("The primary model's cameras differ from its frames.");
  const shas = new Set<string>(), evidenceIds = new Set<string>(), receiptIds = new Set<string>();
  for (const f of record.frames) { shas.add(f.displaySha256); shas.add(f.nativeSha256); }
  for (const i of spec.inputs) {
    shas.add(i.artifact.sha256); evidenceIds.add(i.evidenceId);
    const producer = producingReceiptId(caseId, i.artifact.id); if (producer) receiptIds.add(producer);
  }
  const frames = Array.isArray(spec.parameters.frames) ? spec.parameters.frames : [];
  for (const raw of frames) {
    const identity = (raw as ForensicJsonObject)?.sourceIdentity as ForensicJsonObject | undefined;
    if (typeof identity?.sourceEvidenceId === "string") evidenceIds.add(identity.sourceEvidenceId);
    if (typeof identity?.receiptId === "string") receiptIds.add(identity.receiptId);
    for (const key of ["displaySha256", "nativeSha256"] as const) if (typeof identity?.[key] === "string") shas.add(identity[key] as string);
  }
  return { receipt, spec, artifact: source.artifact, evidenceId: source.evidenceId, record, train, mapper: { shas, evidenceIds, receiptIds } };
}
/** Refuses a held-back photograph that is in ANY way an input of the frozen model. */
export function assertHeldBack(geometry: Pick<FrozenGeometry, "mapper">, candidate: { readonly shas: readonly string[]; readonly evidenceIds: readonly string[]; readonly receiptIds: readonly string[] }): void {
  if (candidate.shas.some(sha => geometry.mapper.shas.has(sha))) heldOutInTraining("A held-back photograph has the same bytes as a photograph the frozen model was built from.");
  if (candidate.evidenceIds.some(id => geometry.mapper.evidenceIds.has(id))) heldOutInTraining("A held-back photograph comes from acquired evidence the frozen model was built from.");
  if (candidate.receiptIds.some(id => geometry.mapper.receiptIds.has(id))) heldOutInTraining("A held-back photograph comes from a receipt the frozen model was built from.");
}

/** One DA3-BASE input view: its photograph input and its camera, with the principal point at gsplat/COLMAP pixel
 * centres (reconstruction_policy.learned_training_frames: the provider's integer-centre value + 0.5). */
export interface LearnedTrainingFrame { readonly displaySha256: string; readonly width: number; readonly height: number; readonly params: readonly number[]; readonly worldToCameraR: readonly (readonly number[])[]; readonly worldToCameraT: readonly number[]; readonly input: Input }
export interface FrozenLearnedGeometry {
  readonly receipt: ForensicReceipt; readonly spec: ExperimentSpec;
  readonly document: { readonly artifact: ArtifactRef; readonly evidenceId: string; readonly value: ForensicJsonObject };
  readonly manifest: { readonly artifact: ArtifactRef; readonly evidenceId: string };
  readonly arrays: { readonly artifact: ArtifactRef; readonly evidenceId: string };
  readonly train: readonly LearnedTrainingFrame[];
  /** Every photograph the DA3 run was given: display/planes bytes, acquired evidence and source receipts. */
  readonly mapper: { readonly shas: ReadonlySet<string>; readonly evidenceIds: ReadonlySet<string>; readonly receiptIds: ReadonlySet<string> };
}
const finiteList = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(x => typeof x === "number" && Number.isFinite(x));
/** reconstruction_policy.learned_training_frames + learned_manifest, in TypeScript: the run's own views and their dense geometry. */
export function parseLearnedRecord(document: ForensicJsonObject, manifest: ForensicJsonObject, manifestSha256: string): Omit<LearnedTrainingFrame, "input">[] {
  const processing = document.processing as ForensicJsonObject | undefined, artifacts = document.artifacts as ForensicJsonObject | undefined;
  if (document.schema !== LEARNED_RECORD_SCHEMA || document.sourceSchema !== "da3-base-provider/v1" || document.methodKind !== "learned-estimate") return refuse("The learned-geometry record is not a DA3-BASE record.");
  if (typeof processing?.intrinsicsMapping !== "string" || !processing.intrinsicsMapping.includes("shifted by -0.5")) return refuse("The learned-geometry record does not declare its pixel-centre convention.");
  const order = document.inputFrames, models = document.models;
  if (!Array.isArray(order) || !order.length || !order.every(s => typeof s === "string" && SHA.test(s)) || new Set(order).size !== order.length || !Array.isArray(models) || models.length !== 1) return refuse("The learned-geometry record has no single primary model over its inputs.");
  const model = models[0] as ForensicJsonObject;
  const frames = model?.frames;
  if (model?.index !== 0 || model.primary !== true || !Array.isArray(frames) || frames.map(f => (f as ForensicJsonObject)?.key).join() !== order.join() || frames.some(f => (f as ForensicJsonObject).role !== "input")) return refuse("The learned model frames differ from its input photographs.");
  if (artifacts?.manifest !== "artifacts.json" || artifacts.sha256 !== manifestSha256) return refuse("The artifact manifest is not the one the learned record names.");
  const files = manifest.files as Record<string, ForensicJsonObject> | undefined;
  if (manifest.schema !== "da3-base-artifacts/v1" || (manifest.frameOrder as unknown[] | undefined)?.join() !== order.join() || manifest.rawOutputSha256 !== document.sourceSha256 || !files || typeof files !== "object") return refuse("The artifact manifest differs from its learned record.");
  return frames.map(raw => {
    const f = raw as ForensicJsonObject, camera = f.camera as ForensicJsonObject | undefined, R = f.worldToCameraR, t = f.worldToCameraT;
    if (camera?.model !== "PINHOLE" || !finiteList(camera.params, 4) || !Number.isSafeInteger(camera.width) || !Number.isSafeInteger(camera.height) || !Array.isArray(R) || R.length !== 3 || !R.every(row => finiteList(row, 3)) || !finiteList(t, 3)) return refuse("A learned camera is malformed.");
    const width = camera.width as number, height = camera.height as number, row = files[`geometry/${f.key as string}.npy`];
    if (!row || (row.shape as unknown[] | undefined)?.join() !== [height, width, 3].join() || row.dtype !== "<f4" || typeof row.sha256 !== "string" || !SHA.test(row.sha256)) return refuse("A learned view has no dense geometry.");
    const [fx, fy, cx, cy] = camera.params as number[];
    return { displaySha256: f.key as string, width, height, params: [fx, fy, cx + 0.5, cy + 0.5], worldToCameraR: R as number[][], worldToCameraT: t as number[] };
  });
}
/** The frozen DA3-BASE run of one sealed learned-geometry receipt (its outputs re-verified), its views and its closure. */
export async function frozenLearnedGeometry(caseId: string, receiptId: string): Promise<FrozenLearnedGeometry> {
  const receipt = sealedReceipt(receiptId, caseId, LEARNED_GEOMETRY_ANALYZER);
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== caseId || spec.specSha256 !== receipt.specSha256) return refuse("The learned-geometry receipt has no frozen specification.");
  await validateLearnedGeometryOutputs(spec, receipt.attemptId, receipt.outputs);
  const document = await sealedOutput(receipt, "reconstruction.json", LEARNED_GEOMETRY_REPORT_LIMIT);
  const manifest = await sealedOutput(receipt, "artifacts.json", LEARNED_GEOMETRY_REPORT_LIMIT);
  const arrays = sealedArtifact(receipt, "learned-geometry-arrays.npz");
  const views = parseLearnedRecord(document.value, manifest.value, manifest.artifact.sha256);
  if (views.map(v => v.displaySha256).join() !== spec.inputs.map(i => i.artifact.sha256).join()) return refuse("The learned record's views differ from the receipt's frozen photographs.");
  const train = views.map((v, n) => ({ ...v, input: spec.inputs[n] }));
  const shas = new Set<string>(), evidenceIds = new Set<string>(), receiptIds = new Set<string>();
  for (const i of spec.inputs) {
    shas.add(i.artifact.sha256); evidenceIds.add(i.evidenceId);
    const producer = producingReceiptId(caseId, i.artifact.id);
    if (!producer) continue;
    receiptIds.add(producer);
    const source = getForensicReceipt(producer);
    if (source?.analyzer.id === "photo-normalization") { const photo = await normalizedPhotoFrame(source); shas.add(photo.planes.artifact.sha256); evidenceIds.add(photo.record.evidenceId); }
  }
  return { receipt, spec, document: { artifact: document.artifact, evidenceId: document.evidenceId, value: document.value }, manifest: { artifact: manifest.artifact, evidenceId: manifest.evidenceId }, arrays, train, mapper: { shas, evidenceIds, receiptIds } };
}

function inputs(): { list: Input[]; add(artifact: ArtifactRef, evidenceId: string, role: string): void } {
  const list: Input[] = [];
  return { list, add(artifact, evidenceId, role) {
    if (list.some(i => i.artifact.sha256 === artifact.sha256)) refuse("The same photograph appears twice; choose each photograph once.");
    if (list.length >= RECONSTRUCTION_MAX_INPUTS) refuse(`A reconstruction request is bounded to ${RECONSTRUCTION_MAX_INPUTS} inputs.`);
    list.push({ evidenceId, artifact, role, ordinal: list.length });
  } };
}

/** scene-geometry-localize: [incremental receipt, ...held-back photo-normalization receipts]. */
export async function resolveLocalizeInputs(caseId: string, sourceReceiptIds: readonly string[], policy: ForensicJsonObject): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  if (policy.version === LOCALIZE_METHOD_DA3) return resolveLearnedLocalizeInputs(caseId, sourceReceiptIds);
  if (policy.version !== LOCALIZE_METHOD) refuse("Unknown localization method version.");
  if (sourceReceiptIds.length < 2 || new Set(sourceReceiptIds).size !== sourceReceiptIds.length) refuse("Choose the incremental geometry receipt first, then at least one held-back normalized photograph, each once.");
  const geometry = await frozenGeometry(caseId, sourceReceiptIds[0]);
  const closure = inputs();
  closure.add(geometry.artifact, geometry.evidenceId, LOCALIZE_ROLES.model);
  for (const t of geometry.train) closure.add(t.input.artifact, t.input.evidenceId, LOCALIZE_ROLES.modelFrame);
  for (const receiptId of sourceReceiptIds.slice(1)) {
    const receipt = sealedReceipt(receiptId, caseId, "photo-normalization");
    const photo = await normalizedPhotoFrame(receipt);
    assertHeldBack(geometry, { shas: [photo.png.artifact.sha256, photo.planes.artifact.sha256], evidenceIds: [photo.record.evidenceId, photo.png.evidenceId], receiptIds: [receipt.id] });
    closure.add(photo.png.artifact, photo.png.evidenceId, LOCALIZE_ROLES.query);
  }
  for (const item of closure.list) await verifyArtifact(item.artifact);
  return { inputs: closure.list, parameters: { version: LOCALIZE_METHOD } };
}
/** scene-geometry-localize-da3/v1: [learned-geometry receipt, ...held-back photo-normalization receipts]. No held-back
 * photograph may be, by bytes, acquired evidence or source receipt, a photograph the DA3 run was given. */
async function resolveLearnedLocalizeInputs(caseId: string, sourceReceiptIds: readonly string[]): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  if (sourceReceiptIds.length < 2 || new Set(sourceReceiptIds).size !== sourceReceiptIds.length) refuse("Choose the learned-geometry receipt first, then at least one held-back normalized photograph, each once.");
  const learned = await frozenLearnedGeometry(caseId, sourceReceiptIds[0]);
  const closure = inputs();
  closure.add(learned.document.artifact, learned.document.evidenceId, LOCALIZE_LEARNED_ROLES.document);
  closure.add(learned.manifest.artifact, learned.manifest.evidenceId, LOCALIZE_LEARNED_ROLES.manifest);
  closure.add(learned.arrays.artifact, learned.arrays.evidenceId, LOCALIZE_LEARNED_ROLES.arrays);
  for (const t of learned.train) closure.add(t.input.artifact, t.input.evidenceId, LOCALIZE_ROLES.modelFrame);
  for (const receiptId of sourceReceiptIds.slice(1)) {
    const receipt = sealedReceipt(receiptId, caseId, "photo-normalization");
    const photo = await normalizedPhotoFrame(receipt);
    assertHeldBack(learned, { shas: [photo.png.artifact.sha256, photo.planes.artifact.sha256], evidenceIds: [photo.record.evidenceId, photo.png.evidenceId], receiptIds: [receipt.id] });
    closure.add(photo.png.artifact, photo.png.evidenceId, LOCALIZE_ROLES.query);
  }
  for (const item of closure.list) await verifyArtifact(item.artifact);
  return { inputs: closure.list, parameters: { version: LOCALIZE_METHOD_DA3 } };
}

export interface LocalizedFrame { readonly displaySha256: string; readonly status: "registered" | "failed"; readonly reason: string | null; readonly params: readonly number[] | null; readonly worldToCameraR: readonly (readonly number[])[] | null; readonly worldToCameraT: readonly number[] | null; readonly width: number | null; readonly height: number | null; readonly frameId: string | null }
/** reconstruction_policy.validate_localization, in TypeScript: made against this frozen model, which it proves unchanged. */
export function parseLocalizationRecord(value: unknown, geometrySha256: string, learned?: { readonly manifestSha256: string; readonly arraysSha256: string }): { frames: LocalizedFrame[] } {
  const r = value as ForensicJsonObject;
  const model = r?.model as ForensicJsonObject | undefined;
  if (!r || typeof r !== "object" || r.schema !== LOCALIZATION_SCHEMA || r.method !== (learned ? LOCALIZE_METHOD_DA3 : LOCALIZE_METHOD)) return refuse("Localization record schema differs.");
  if (!model || model.sha256 !== geometrySha256) return refuse("The localization was not made against this exact geometry artifact.", "localization-model-mismatch");
  if (r.modelMutated !== false || model.sha256After !== geometrySha256) return refuse("The localization does not prove the frozen model unchanged.", "localization-model-mismatch");
  if (learned && (model.manifestSha256 !== learned.manifestSha256 || model.manifestSha256After !== learned.manifestSha256 || model.arraysSha256 !== learned.arraysSha256 || model.arraysSha256After !== learned.arraysSha256)) return refuse("The localization was not made against these exact, unchanged learned artifacts.", "localization-model-mismatch");
  if (!Array.isArray(r.frames) || !r.frames.length || r.frames.length > RECONSTRUCTION_MAX_INPUTS) return refuse("The localization record has no bounded frame list.");
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const frames = r.frames.map(raw => {
    const f = raw as ForensicJsonObject;
    if (!f || typeof f !== "object" || !["registered", "failed"].includes(f.status as string) || typeof f.displaySha256 !== "string" || !SHA.test(f.displaySha256)) return refuse("A localization frame is malformed.");
    const size = (key: "width" | "height") => Number.isSafeInteger(f[key]) && (f[key] as number) > 0 ? f[key] as number : null;
    const frameId = typeof f.frameId === "string" ? f.frameId : typeof f.id === "string" ? f.id : null;
    if (f.status === "registered") {
      const R = f.worldToCameraR, t = f.worldToCameraT, params = f.params;
      if (f.reason !== null && f.reason !== undefined || !Array.isArray(params) || params.length !== 4 || !params.every(finite) || !Array.isArray(R) || R.length !== 3 || !R.every(row => Array.isArray(row) && row.length === 3 && row.every(finite)) || !Array.isArray(t) || t.length !== 3 || !t.every(finite)) return refuse("A registered localization frame has no pose.");
      return { displaySha256: f.displaySha256, status: "registered" as const, reason: null, params: params as number[], worldToCameraR: R as number[][], worldToCameraT: t as number[], width: size("width"), height: size("height"), frameId };
    }
    if (typeof f.reason !== "string" || !f.reason.trim()) return refuse("A failed registration must carry its reason.");
    return { displaySha256: f.displaySha256, status: "failed" as const, reason: f.reason, params: null, worldToCameraR: null, worldToCameraT: null, width: size("width"), height: size("height"), frameId };
  });
  if (new Set(frames.map(f => f.displaySha256)).size !== frames.length) refuse("The localization record reports a photograph twice.");
  return { frames };
}
/** One sealed localization against this geometry: its record and the query inputs it was frozen with. */
export async function sealedLocalization(caseId: string, receiptId: string, geometry: Pick<FrozenGeometry, "artifact" | "train">): Promise<{ receipt: ForensicReceipt; spec: ExperimentSpec; artifact: ArtifactRef; evidenceId: string; frames: LocalizedFrame[]; queries: Map<string, Input> }> {
  const receipt = sealedReceipt(receiptId, caseId, LOCALIZE_ANALYZER);
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== caseId || spec.specSha256 !== receipt.specSha256) return refuse("The localization receipt has no frozen specification.");
  const model = spec.inputs[0];
  if (!model || model.role !== LOCALIZE_ROLES.model || model.artifact.id !== geometry.artifact.id || model.artifact.sha256 !== geometry.artifact.sha256) return refuse("The localization's frozen model input is not this exact geometry artifact.", "localization-model-mismatch");
  const modelFrames = spec.inputs.filter(i => i.role === LOCALIZE_ROLES.modelFrame).map(i => i.artifact.sha256);
  if (modelFrames.join() !== geometry.train.map(t => t.frame.displaySha256).join()) return refuse("The localization's model photographs differ from the primary model's registered frames.", "localization-model-mismatch");
  const queries = new Map(spec.inputs.filter(i => i.role === LOCALIZE_ROLES.query).map(i => [i.artifact.sha256, i]));
  const output = await sealedOutput(receipt, LOCALIZE_OUTPUTS[0], LOCALIZATION_LIMIT);
  const { frames } = parseLocalizationRecord(output.value, geometry.artifact.sha256);
  if (frames.length !== queries.size || frames.some(f => !queries.has(f.displaySha256))) return refuse("The localization record does not report exactly its query photographs.");
  return { receipt, spec, artifact: output.artifact, evidenceId: output.evidenceId, frames, queries };
}

/** One sealed scene-geometry-localize-da3/v1 receipt against this frozen DA3 run: its record and its query inputs. */
export async function sealedLearnedLocalization(caseId: string, receiptId: string, learned: Pick<FrozenLearnedGeometry, "document" | "manifest" | "arrays" | "train">): Promise<{ receipt: ForensicReceipt; spec: ExperimentSpec; artifact: ArtifactRef; evidenceId: string; frames: LocalizedFrame[]; queries: Map<string, Input> }> {
  const receipt = sealedReceipt(receiptId, caseId, LOCALIZE_ANALYZER);
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== caseId || spec.specSha256 !== receipt.specSha256) return refuse("The localization receipt has no frozen specification.");
  if (spec.parameters.version !== LOCALIZE_METHOD_DA3) return refuse("The localization was not made against a learned-geometry run.", "localization-model-mismatch");
  const head = spec.inputs.slice(0, 3);
  const expected = [[LOCALIZE_LEARNED_ROLES.document, learned.document.artifact], [LOCALIZE_LEARNED_ROLES.manifest, learned.manifest.artifact], [LOCALIZE_LEARNED_ROLES.arrays, learned.arrays.artifact]] as const;
  if (head.length !== 3 || expected.some(([role, artifact], n) => head[n].role !== role || head[n].artifact.id !== artifact.id || head[n].artifact.sha256 !== artifact.sha256)) return refuse("The localization's frozen model inputs are not this exact learned-geometry run.", "localization-model-mismatch");
  const modelFrames = spec.inputs.filter(i => i.role === LOCALIZE_ROLES.modelFrame).map(i => i.artifact.sha256);
  if (modelFrames.join() !== learned.train.map(t => t.displaySha256).join()) return refuse("The localization's model photographs differ from the learned run's input photographs.", "localization-model-mismatch");
  const queries = new Map(spec.inputs.filter(i => i.role === LOCALIZE_ROLES.query).map(i => [i.artifact.sha256, i]));
  const output = await sealedOutput(receipt, LOCALIZE_OUTPUTS[0], LOCALIZATION_LIMIT);
  const { frames } = parseLocalizationRecord(output.value, learned.document.artifact.sha256, { manifestSha256: learned.manifest.artifact.sha256, arraysSha256: learned.arrays.artifact.sha256 });
  if (frames.length !== queries.size || frames.some(f => !queries.has(f.displaySha256))) return refuse("The localization record does not report exactly its query photographs.");
  return { receipt, spec, artifact: output.artifact, evidenceId: output.evidenceId, frames, queries };
}

/** gaussian-reconstruction-da3-init/v1: [learned-geometry receipt, scene-geometry-localize-da3 receipt]. Training
 * photographs are exactly the DA3 run's input photographs in its order; held-back photographs are exactly the
 * localization's registered frames; none may be anything the DA3 run was given. */
async function resolveLearnedReconstructionInputs(caseId: string, sourceReceiptIds: readonly string[], parameters: ForensicJsonObject, config: ReturnType<typeof reconstructionConfig>): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  if (sourceReceiptIds.length !== 2 || sourceReceiptIds[0] === sourceReceiptIds[1]) refuse("Choose the learned-geometry receipt, then the localization receipt made against it.");
  const learned = await frozenLearnedGeometry(caseId, sourceReceiptIds[0]);
  const localization = await sealedLearnedLocalization(caseId, sourceReceiptIds[1], learned);
  for (const f of localization.frames) {
    const input = localization.queries.get(f.displaySha256)!;
    const producer = producingReceiptId(caseId, input.artifact.id);
    assertHeldBack(learned, { shas: [f.displaySha256], evidenceIds: [input.evidenceId], receiptIds: producer ? [producer] : [] });
  }
  const held = localization.frames.filter(f => f.status === "registered");
  if (!held.length) refuse("No held-back photograph registered against the frozen learned geometry; there is nothing to evaluate at an estimated pose.", "reconstruction-no-heldout");
  for (const t of learned.train) if (t.width !== config.resolution.width || t.height !== config.resolution.height) refuse(`Training photograph ${t.displaySha256.slice(0, 12)} is ${t.width}×${t.height}; the registered configuration trains at its native ${config.resolution.width}×${config.resolution.height}.`, "reconstruction-resolution");
  const closure = inputs();
  closure.add(learned.document.artifact, learned.document.evidenceId, RECONSTRUCTION_LEARNED_ROLES.document);
  closure.add(learned.manifest.artifact, learned.manifest.evidenceId, RECONSTRUCTION_LEARNED_ROLES.manifest);
  closure.add(learned.arrays.artifact, learned.arrays.evidenceId, RECONSTRUCTION_LEARNED_ROLES.arrays);
  closure.add(localization.artifact, localization.evidenceId, RECONSTRUCTION_ROLES.localization);
  for (const t of learned.train) closure.add(t.input.artifact, t.input.evidenceId, RECONSTRUCTION_ROLES.train);
  for (const f of held) { const input = localization.queries.get(f.displaySha256)!; closure.add(input.artifact, input.evidenceId, RECONSTRUCTION_ROLES.heldout); }
  for (const item of closure.list) await verifyArtifact(item.artifact);
  return { inputs: closure.list, parameters };
}

/** gaussian-reconstruction: [incremental receipt, localize receipt]. Parameters are the validated registered pair. */
export async function resolveReconstructionInputs(caseId: string, sourceReceiptIds: readonly string[], parameters: ForensicJsonObject): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  const config = reconstructionConfig(parameters);
  if (parameters.recipeId === RECIPE_GAUSSIAN_DA3INIT) return resolveLearnedReconstructionInputs(caseId, sourceReceiptIds, parameters, config);
  if (sourceReceiptIds.length !== 2 || sourceReceiptIds[0] === sourceReceiptIds[1]) refuse("Choose the incremental geometry receipt, then the localization receipt made against it.");
  const geometry = await frozenGeometry(caseId, sourceReceiptIds[0]);
  const localization = await sealedLocalization(caseId, sourceReceiptIds[1], geometry);
  // Every queried photograph, registered or failed, must be disjoint from the mapper's inputs.
  for (const f of localization.frames) {
    const input = localization.queries.get(f.displaySha256)!;
    const producer = producingReceiptId(caseId, input.artifact.id);
    assertHeldBack(geometry, { shas: [f.displaySha256], evidenceIds: [input.evidenceId], receiptIds: producer ? [producer] : [] });
  }
  const held = localization.frames.filter(f => f.status === "registered");
  if (!held.length) refuse("No held-back photograph registered against the frozen model; there is nothing to evaluate at an estimated pose.", "reconstruction-no-heldout");
  for (const t of geometry.train) if (t.frame.width !== config.resolution.width || t.frame.height !== config.resolution.height) refuse(`Training photograph ${t.frame.id} is ${t.frame.width}×${t.frame.height}; the registered configuration trains at its native ${config.resolution.width}×${config.resolution.height}.`, "reconstruction-resolution");
  const closure = inputs();
  closure.add(geometry.artifact, geometry.evidenceId, RECONSTRUCTION_ROLES.geometry);
  closure.add(localization.artifact, localization.evidenceId, RECONSTRUCTION_ROLES.localization);
  for (const t of geometry.train) closure.add(t.input.artifact, t.input.evidenceId, RECONSTRUCTION_ROLES.train);
  for (const f of held) { const input = localization.queries.get(f.displaySha256)!; closure.add(input.artifact, input.evidenceId, RECONSTRUCTION_ROLES.heldout); }
  for (const item of closure.list) await verifyArtifact(item.artifact);
  return { inputs: closure.list, parameters };
}
