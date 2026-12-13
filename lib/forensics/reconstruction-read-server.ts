import "server-only";
/** Readers of the governed photographic reconstruction (#18): the execution admission and progress the service
 * returns, the outputs adopted from one attempt, and the closed scene descriptor the 3D workspace reads.
 * Everything here is read from sealed bytes; nothing is inferred, and appearance is never camera accuracy. */
import { canonicalForensicJson } from "./canonical";
import { ForensicError, forensicRecord, forensicSha, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { getForensicReceipt, listCaseDerivations, readExperimentSpec } from "./store";
import { readArtifactBytes, readVerifiedArtifactHead } from "./storage";
import { parseIncrementalGeometryArtifact, INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES } from "./incremental-geometry-types";
import { parseLearnedRecord, parseLocalizationRecord } from "./reconstruction-inputs";
import { LEARNED_GEOMETRY_REPORT_LIMIT } from "./learned-geometry-parameters";
import {
  GAUSSIAN_RECIPES, LOCALIZATION_LIMIT, LOCALIZE_LEARNED_ROLES, LOCALIZE_OUTPUTS, LOCALIZE_ROLES, RECIPE_GAUSSIAN, RECIPE_GAUSSIAN_DA3INIT, RECONSTRUCTION_ADMISSION_SCHEMA, RECONSTRUCTION_ANALYZER,
  RECONSTRUCTION_LABELS, RECONSTRUCTION_LEARNED_ROLES, RECONSTRUCTION_OUTPUT_ROLES, RECONSTRUCTION_OUTPUTS, RECONSTRUCTION_PLY_LIMIT, RECONSTRUCTION_REPORT_LIMIT, RECONSTRUCTION_REPORT_SCHEMA,
  RECONSTRUCTION_ROLES, completedStepScheduleRecord, reconstructionConfig, reconstructionDeclaredSeeds,
} from "./reconstruction-parameters";

const fail = (message: string, code = "reconstruction-integrity"): never => { throw new ForensicError(message, 409, code); };
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
const SPATIAL_WORKLOAD_PURPOSE = "spatial-workload/v1";
/** reconstruction_job.SOURCE_NAMES: the exact source closure the service admission binds. */
export const RECONSTRUCTION_SOURCE_NAMES = Object.freeze(["protocol.py", "reconstruction_policy.py", "reconstruction_job.py", "reconstruction_gpu_child.py",
  "reconstruction-configs.json", "reference_reconstruction/cameras.py", "reference_reconstruction/config.py", "reference_reconstruction/datasets.py",
  "reference_reconstruction/gaussian_model.py", "reference_reconstruction/loss.py", "reference_reconstruction/incremental.py"] as const);

/** The service's own admission for exactly this implementation and capsule (server.py admit-reconstruction). Required
 * on every reconstruction execution that reached the scene workload; never accepted on any other analyzer. */
export function validateReconstructionExecutionAdmission(execution: ForensicJsonObject, spec: Pick<ExperimentSpec, "analyzer" | "resources"> & { readonly parameters?: ForensicJsonObject }): void {
  if (spec.analyzer.id !== RECONSTRUCTION_ANALYZER || execution.workloadPurpose !== SPATIAL_WORKLOAD_PURPOSE || execution.probePurpose !== undefined || !spec.resources.gpu) fail("Reconstruction purpose is not bound to the registered reconstruction action.");
  if (Object.keys(execution).some(key => key !== "reconstructionAdmission" && (/Admission$/.test(key) || /Descriptor$/.test(key) || /^(d1c|d3|capacity|topology|oracle)/.test(key)))) fail("Reconstruction execution mixed another execution authority.");
  const identity = forensicRecord(execution.gsplatIdentity, ["schema", "version", "sourceCommit", "wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"], "Reconstruction gsplat identity");
  if (identity.schema !== "forensic-gsplat-identity/v1" || identity.version !== "1.6.0" || identity.sourceCommit !== "512d366b67073d77ca099ede742683c165dfc23b") fail("Reconstruction runtime differs from the pinned gsplat capsule.");
  for (const key of ["wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"]) forensicSha(identity[key]);
  const q = forensicRecord(execution.reconstructionAdmission, ["schema", "action", "recipes", "implementationSha256", "environmentSha256", "profile", "resources", "host", "sources", "registrySha256", "scientificQualification"], "Reconstruction admission");
  // An admission from before the learned recipe names only RECIPE_GAUSSIAN; the learned recipe needs one that names both.
  const recipes = spec.parameters?.recipeId === RECIPE_GAUSSIAN_DA3INIT ? [[...GAUSSIAN_RECIPES]] : [[RECIPE_GAUSSIAN], [...GAUSSIAN_RECIPES]];
  if (q.schema !== RECONSTRUCTION_ADMISSION_SCHEMA || q.action !== RECONSTRUCTION_ANALYZER || !recipes.some(r => same(q.recipes, r)) || q.scientificQualification !== false
    || q.implementationSha256 !== spec.analyzer.implementationSha256 || q.environmentSha256 !== spec.analyzer.environmentSha256
    || !same(q.profile, spec.resources.gpu ? spec.resources.gpuProfile : null) || !same(q.resources, spec.resources)) fail("Reconstruction admission changed implementation, environment, profile or resources.");
  if (!q.host || typeof q.host !== "object" || Array.isArray(q.host)) fail("Reconstruction admission has no host identity.");
  forensicSha(q.registrySha256);
  const sources = forensicRecord(q.sources, [...RECONSTRUCTION_SOURCE_NAMES], "Reconstruction source closure");
  for (const name of RECONSTRUCTION_SOURCE_NAMES) {
    const row = forensicRecord(sources[name], ["path", "sha256", "byteLength"], "Reconstruction source"); forensicSha(row.sha256);
    if (typeof row.path !== "string" || !row.path.startsWith("/") || !row.path.endsWith(`/${name}`) || row.path.split("/").includes("..") || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > 1024 ** 2) fail("Reconstruction source is unbounded or misnamed.");
  }
  if ((sources["reconstruction-configs.json"] as ForensicJsonObject).sha256 !== q.registrySha256) fail("Reconstruction admission registry differs from its bound source.");
}

const PROGRESS_KEYS = ["step", "steps", "loss", "gaussians", "elapsedSeconds", "torchPeakAllocatedBytes", "torchPeakReservedBytes", "phase"] as const;
/** The read-only progress tail of a running attempt (reconstruction_job.progress): bounded, recorded, never a control input. */
export function parseReconstructionProgress(value: unknown): ForensicJsonObject | null {
  if (value === null) return null;
  let r: Record<string, unknown>;
  try { r = forensicRecord(value, PROGRESS_KEYS, "Reconstruction progress"); } catch { return fail("Reconstruction progress has missing or unknown fields.", "service-attempt-integrity"); }
  const out: ForensicJsonObject = {};
  for (const key of PROGRESS_KEYS) {
    const v = r[key];
    if (v === null) { out[key] = null; continue; }
    if (key === "phase") { if (typeof v !== "string" || v.length > 64 || /[\u0000-\u001f\u007f]/.test(v)) fail("Reconstruction progress phase is unbounded.", "service-attempt-integrity"); out[key] = v as string; continue; }
    if (key === "loss" || key === "elapsedSeconds") { if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e12 || key === "elapsedSeconds" && v < 0) fail("Reconstruction progress measurement is not finite.", "service-attempt-integrity"); out[key] = v as number; continue; }
    if (!Number.isSafeInteger(v) || (v as number) < 0) fail("Reconstruction progress count is invalid.", "service-attempt-integrity");
    out[key] = v as number;
  }
  if (typeof out.step === "number" && typeof out.steps === "number" && out.step > out.steps) fail("Reconstruction progress runs past its registered steps.", "service-attempt-integrity");
  return out;
}

function attemptOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]) {
  return listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.experimentId === spec.id && outputs.some(o => same(o, d.output)));
}
async function json(artifact: ArtifactRef, maximum: number): Promise<ForensicJsonObject> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(artifact, maximum))); } catch { return fail("A reconstruction record is not bounded JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("A reconstruction record is not a JSON object.");
  return value as ForensicJsonObject;
}
function specInput(spec: Pick<ExperimentSpec, "inputs">, role: string) {
  const rows = spec.inputs.filter(i => i.role === role);
  if (rows.length !== 1) fail(`The frozen request has no single ${role} input.`);
  return rows[0];
}
/** The frozen model a reconstruction request names, as parseLocalizationRecord's (geometry SHA-256, learned artifacts). */
function frozenModel(spec: Pick<ExperimentSpec, "inputs" | "parameters">): [string, { manifestSha256: string; arraysSha256: string } | undefined] {
  if (spec.parameters.recipeId !== RECIPE_GAUSSIAN_DA3INIT) return [specInput(spec, RECONSTRUCTION_ROLES.geometry).artifact.sha256, undefined];
  return [specInput(spec, RECONSTRUCTION_LEARNED_ROLES.document).artifact.sha256,
    { manifestSha256: specInput(spec, RECONSTRUCTION_LEARNED_ROLES.manifest).artifact.sha256, arraysSha256: specInput(spec, RECONSTRUCTION_LEARNED_ROLES.arrays).artifact.sha256 }];
}

/** scene-geometry-localize: the one record, made against the frozen model input, reporting exactly its queries. */
export async function validateLocalizeOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  const rows = attemptOutputs(spec, attemptId, outputs).filter(d => d.outputName === LOCALIZE_OUTPUTS[0]);
  if (rows.length !== 1 || rows[0].output.role !== "analysis-report") fail("Localization omitted its record.");
  const model = spec.inputs[0];
  const learned = model?.role === LOCALIZE_LEARNED_ROLES.document;
  if (learned ? spec.inputs[1]?.role !== LOCALIZE_LEARNED_ROLES.manifest || spec.inputs[2]?.role !== LOCALIZE_LEARNED_ROLES.arrays : model?.role !== LOCALIZE_ROLES.model) fail("Localization's first input is not the frozen model.");
  const { frames } = parseLocalizationRecord(await json(rows[0].output, LOCALIZATION_LIMIT), model.artifact.sha256,
    learned ? { manifestSha256: spec.inputs[1].artifact.sha256, arraysSha256: spec.inputs[2].artifact.sha256 } : undefined);
  const queries = spec.inputs.filter(i => i.role === LOCALIZE_ROLES.query).map(i => i.artifact.sha256);
  if (frames.length !== queries.length || frames.some((f, i) => f.displaySha256 !== queries[i])) fail("Localization does not report exactly its query photographs, in order.");
}

/** gaussian-reconstruction: the four fixed outputs with their roles, the PLY bound and its lineage, and the report
 * bound to this exact request. Every other retained output is execution evidence (analysis-report) only. */
export async function validateReconstructionOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  const config = reconstructionConfig(spec.parameters);
  const rows = attemptOutputs(spec, attemptId, outputs);
  const named = new Map<string, ArtifactRef>();
  for (const name of RECONSTRUCTION_OUTPUTS) {
    const matches = rows.filter(d => d.outputName === name);
    if (matches.length !== 1 || matches[0].output.role !== RECONSTRUCTION_OUTPUT_ROLES[name]) fail(`Reconstruction output ${name} is missing, repeated or has another role.`);
    if (!same(matches[0].parents, spec.inputs.map(i => i.artifact))) fail(`Reconstruction output ${name} does not descend from every frozen input.`);
    named.set(name, matches[0].output);
  }
  if (rows.some(d => !(RECONSTRUCTION_OUTPUTS as readonly string[]).includes(d.outputName) && d.output.role !== "analysis-report")) fail("A reconstruction output outside the fixed closure claims a scientific role.");
  const ply = named.get("gaussians.ply")!;
  if (ply.byteLength < 4 || ply.byteLength > RECONSTRUCTION_PLY_LIMIT || !(await readVerifiedArtifactHead(ply, 4)).equals(Buffer.from("ply\n"))) fail("The exported Gaussians are not a bounded PLY.");
  const report = await json(named.get("reconstruction-report.json")!, RECONSTRUCTION_REPORT_LIMIT);
  const recorded = report.ply as ForensicJsonObject | undefined, heldOut = report.heldOut as ForensicJsonObject | undefined;
  if (report.schema !== RECONSTRUCTION_REPORT_SCHEMA || !same(report.parameters, spec.parameters) || report.configSha256 !== spec.parameters.configSha256 || report.criteriaSha256 !== spec.parameters.criteriaSha256) fail("The reconstruction report is not bound to this request.");
  if (report.termination !== "completed") fail(`The reconstruction did not complete: ${String(report.termination)}.`);
  if (recorded?.sha256 !== ply.sha256 || recorded?.byteLength !== ply.byteLength) fail("The exported Gaussian bytes differ from the report.");
  if (heldOut?.openedAfterStep !== config.steps) fail("Held-back photographs were not opened only after the final step.");
  // A configuration that declares its seeds trained with the one the request named; a paired schedule ran every primary
  // and every extra step it declares (reconstruction_job.analyze checks the same). Fixed-seed configurations are unchanged.
  if (reconstructionDeclaredSeeds(config) && (!Number.isSafeInteger(report.seed) || report.seed !== spec.parameters.seed)) fail("The reconstruction report does not record the requested seed.");
  const schedule = completedStepScheduleRecord(config);
  if (schedule && (report.stepSchedule === undefined || !same(report.stepSchedule, schedule))) fail("The reconstruction report does not record every primary and extra step of its schedule.");
  const evaluation = await json(named.get("evaluation.json")!, RECONSTRUCTION_REPORT_LIMIT);
  if ((evaluation.labels as ForensicJsonObject | undefined)?.appearance !== RECONSTRUCTION_LABELS.appearance) fail("Evaluation labels differ: appearance must read as appearance at estimated poses, not camera accuracy.");
  const localization = parseLocalizationRecord(await json(specInput(spec, RECONSTRUCTION_ROLES.localization).artifact, LOCALIZATION_LIMIT), ...frozenModel(spec));
  if (spec.parameters.recipeId === RECIPE_GAUSSIAN_DA3INIT && (report.init as ForensicJsonObject | undefined)?.kind !== "learned-dense") fail("The reconstruction report does not record the learned initialization.");
  const failures = Array.isArray(evaluation.registrationFailures) ? evaluation.registrationFailures.map(f => (f as ForensicJsonObject)?.displaySha256) : null;
  if (!failures || !same(failures, localization.frames.filter(f => f.status === "failed").map(f => f.displaySha256))) fail("Registration failures are not all reported.");
}

type Mat = number[][];
export interface ReconstructionCamera {
  readonly frameId: string | null; readonly displaySha256: string; readonly split: "train" | "heldout"; readonly source: "mapper" | "learned" | "localized";
  readonly width: number; readonly height: number; readonly K: Mat; readonly w2c: Mat;
}
export interface ReconstructionArtifactLink { readonly artifactId: string; readonly sha256: string; readonly byteLength: number; readonly url: string }
export interface ReconstructionSceneDescriptor {
  readonly schema: "forensic-reconstruction-scene/v1"; readonly receiptId: string; readonly caseId: string;
  readonly status: "complete" | "partial" | "failed"; readonly ply: ReconstructionArtifactLink | null;
  readonly artifacts: { readonly report: ReconstructionArtifactLink | null; readonly evaluation: ReconstructionArtifactLink | null; readonly heldoutRenders: ReconstructionArtifactLink | null };
  readonly cameras: readonly ReconstructionCamera[];
  readonly registrationFailures: readonly { readonly displaySha256: string; readonly frameId: string | null; readonly reason: string }[];
  readonly configId: string; readonly configSha256: string; readonly criteriaId: string; readonly criteriaSha256: string; readonly environmentSha256: string;
  /** incrementalReceiptId for gaussian-reconstruction/v1; learnedGeometryReceiptId for gaussian-reconstruction-da3-init/v1. */
  readonly lineage: { readonly incrementalReceiptId?: string; readonly learnedGeometryReceiptId?: string; readonly localizationReceiptId: string; readonly parentReceiptIds: readonly string[] };
  readonly labels: typeof RECONSTRUCTION_LABELS;
}
const K = (p: readonly number[]): Mat => [[p[0], 0, p[2]], [0, p[1], p[3]], [0, 0, 1]];
const W2C = (R: readonly (readonly number[])[], t: readonly number[]): Mat => [[...R[0], t[0]], [...R[1], t[1]], [...R[2], t[2]], [0, 0, 0, 1]];
async function pngSize(artifact: ArtifactRef): Promise<{ width: number; height: number }> {
  const head = await readVerifiedArtifactHead(artifact, 24);
  if (head.length < 24 || !head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || head.toString("latin1", 12, 16) !== "IHDR") return fail("A held-back photograph is not a PNG.");
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}
const link = (caseId: string, artifact: ArtifactRef | undefined): ReconstructionArtifactLink | null => artifact
  ? { artifactId: artifact.id, sha256: artifact.sha256, byteLength: artifact.byteLength, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` } : null;

/** The closed scene descriptor of one sealed reconstruction receipt: the PLY, every camera at its recorded pose
 * (mapper poses for training photographs, ESTIMATED poses for held-back ones), failures apart, and the labels. */
export async function readReconstructionScene(receiptId: string, caseId: string): Promise<ReconstructionSceneDescriptor> {
  const receipt = getForensicReceipt(receiptId);
  if (!receipt || receipt.caseId !== caseId || receipt.analyzer.id !== RECONSTRUCTION_ANALYZER) return fail("Select a reconstruction receipt in this case.", "reconstruction-unavailable");
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== caseId || spec.specSha256 !== receipt.specSha256 || spec.analyzer.id !== RECONSTRUCTION_ANALYZER) return fail("The reconstruction receipt has no frozen specification.");
  const learned = spec.parameters.recipeId === RECIPE_GAUSSIAN_DA3INIT;
  const geometryInput = specInput(spec, learned ? RECONSTRUCTION_LEARNED_ROLES.document : RECONSTRUCTION_ROLES.geometry), localizationInput = specInput(spec, RECONSTRUCTION_ROLES.localization);
  const localization = parseLocalizationRecord(await json(localizationInput.artifact, LOCALIZATION_LIMIT), ...frozenModel(spec));
  const cameras: ReconstructionCamera[] = [];
  if (learned) {
    // The DA3-BASE run's own cameras, exactly as the child trained with them (principal point at gsplat pixel centres).
    const views = parseLearnedRecord(await json(geometryInput.artifact, LEARNED_GEOMETRY_REPORT_LIMIT), await json(specInput(spec, RECONSTRUCTION_LEARNED_ROLES.manifest).artifact, LEARNED_GEOMETRY_REPORT_LIMIT),
      specInput(spec, RECONSTRUCTION_LEARNED_ROLES.manifest).artifact.sha256);
    for (const v of views) cameras.push({ frameId: null, displaySha256: v.displaySha256, split: "train", source: "learned", width: v.width, height: v.height, K: K(v.params), w2c: W2C(v.worldToCameraR, v.worldToCameraT) });
  } else {
    const record = parseIncrementalGeometryArtifact(await json(geometryInput.artifact, INCREMENTAL_GEOMETRY_MAX_REPORT_BYTES));
    if (record.primaryModelIndex === null) return fail("The frozen model has no primary model.");
    const model = record.models[record.primaryModelIndex], byFrame = new Map(model.cameras.map(c => [c.frameId, c]));
    for (const frame of record.frames) {
      const camera = byFrame.get(frame.id);
      if (!camera) continue;
      cameras.push({ frameId: frame.id, displaySha256: frame.displaySha256, split: "train", source: "mapper", width: frame.width, height: frame.height, K: K(camera.params), w2c: W2C(camera.worldToCameraR, camera.worldToCameraT) });
    }
  }
  const trainShas = spec.inputs.filter(i => i.role === RECONSTRUCTION_ROLES.train).map(i => i.artifact.sha256);
  if (!same(trainShas, cameras.map(c => c.displaySha256))) fail(learned ? "The frozen training photographs differ from the learned run's input photographs." : "The frozen training photographs differ from the primary model's registered frames.");
  const heldInputs = spec.inputs.filter(i => i.role === RECONSTRUCTION_ROLES.heldout);
  const registered = localization.frames.filter(f => f.status === "registered");
  if (!same(heldInputs.map(i => i.artifact.sha256), registered.map(f => f.displaySha256))) fail("The frozen held-back photographs differ from the registered localization frames.");
  for (const [index, f] of registered.entries()) {
    const size = f.width !== null && f.height !== null ? { width: f.width, height: f.height } : await pngSize(heldInputs[index].artifact);
    cameras.push({ frameId: f.frameId, displaySha256: f.displaySha256, split: "heldout", source: "localized", width: size.width, height: size.height, K: K(f.params!), w2c: W2C(f.worldToCameraR!, f.worldToCameraT!) });
  }
  const derived = listCaseDerivations(caseId);
  const producer = (artifact: ArtifactRef) => derived.find(d => d.output.id === artifact.id)?.attemptId ?? fail("A reconstruction input has no producing receipt.");
  const modelReceiptId = producer(geometryInput.artifact), localizationReceiptId = producer(localizationInput.artifact);
  const lineage = learned
    ? { learnedGeometryReceiptId: modelReceiptId, localizationReceiptId, parentReceiptIds: [modelReceiptId, localizationReceiptId] }
    : { incrementalReceiptId: modelReceiptId, localizationReceiptId, parentReceiptIds: [modelReceiptId, localizationReceiptId] };
  const outputs = derived.filter(d => d.attemptId === receipt.attemptId && receipt.outputs.some(o => same(o, d.output)));
  const output = (name: string) => outputs.find(d => d.outputName === name)?.output;
  return {
    schema: "forensic-reconstruction-scene/v1", receiptId: receipt.id, caseId, status: receipt.completion,
    ply: link(caseId, output("gaussians.ply")),
    artifacts: { report: link(caseId, output("reconstruction-report.json")), evaluation: link(caseId, output("evaluation.json")), heldoutRenders: link(caseId, output("heldout-renders.npz")) },
    cameras,
    registrationFailures: localization.frames.filter(f => f.status === "failed").map(f => ({ displaySha256: f.displaySha256, frameId: f.frameId, reason: f.reason! })),
    configId: spec.parameters.configId as string, configSha256: spec.parameters.configSha256 as string,
    criteriaId: spec.parameters.criteriaId as string, criteriaSha256: spec.parameters.criteriaSha256 as string,
    environmentSha256: receipt.environmentSha256,
    lineage,
    labels: RECONSTRUCTION_LABELS,
  };
}
