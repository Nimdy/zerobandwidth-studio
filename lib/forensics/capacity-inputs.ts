import "server-only";
import { ForensicError, forensicId, parseArtifactRef, type ArtifactRef, type Derivation, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { resolveF5CameraInputs, type GeneratorCameraInputs } from "./camera-inputs";
import { listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { parseSpatialParameters, type SpatialRenderPolicy } from "./spatial-parameters";
import { parseGaussianState, spatialRecord, spatialSha, spatialUuid } from "./spatial-types";
import { readSpatialJson, spatialOutput, spatialReceipt, spatialReport, spatialSame } from "./spatial-read-server";

export type CapacityStage = "train" | "render" | "evaluate" | "consistency";
export type CapacityAnalyzer = "gaussian-train" | "spatial-render" | "spatial-evaluate" | "scene-consistency";
export type GaussianCapacity = 4096 | 8192 | 16384;
export interface CapacityBinding { readonly experimentId: string; readonly freezeSha256: string; readonly stage: CapacityStage; readonly gaussianCount: GaussianCapacity; readonly repeatIndex: 0 | 1; readonly checkpoint?: 1000 }
export interface CapacityCameraAuthority { readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string; readonly datasetId: string; readonly datasetSha256: string }
export interface CapacityFilePin { readonly path: string; readonly sha256: string; readonly byteLength: number }
export interface CapacityWireInput { readonly evidenceId: string; readonly artifactId: string; readonly sha256: string; readonly byteLength: number; readonly storage: string; readonly role: string; readonly ordinal: number }
export interface CapacityContext {
  readonly descriptor: { readonly trainingProjection: CapacityFilePin; readonly freeze: CapacityFilePin; readonly oracle: CapacityFilePin; readonly diagnosticExtension: CapacityFilePin };
  readonly freeze: {
    readonly schema: "forensic-spatial-capacity-freeze/v1"; readonly experimentId: string; readonly caseId: string;
    readonly capacityLevels: readonly GaussianCapacity[];
    readonly trainingAttempts: readonly { readonly gaussianCount: GaussianCapacity; readonly repeatIndex: 0 | 1 }[];
    readonly cameraAuthority: CapacityCameraAuthority;
    readonly training: { readonly inputs: readonly CapacityWireInput[]; readonly parameters: ForensicJsonObject };
    readonly renderPolicies: readonly ForensicJsonObject[];
    readonly renderViews: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationTargets: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationPolicy: ForensicJsonObject; readonly consistencyPolicy: ForensicJsonObject;
    readonly science: ForensicJsonObject; readonly buildManifest: ForensicJsonObject;
  };
}
export const CAPACITY_STAGE_ANALYZERS: Readonly<Record<CapacityStage, CapacityAnalyzer>> = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" };
export const CAPACITY_LEVELS = [4096, 8192, 16384] as const;
export const CAPACITY_TRAINING_ATTEMPTS = [{ gaussianCount: 4096, repeatIndex: 0 }, { gaussianCount: 8192, repeatIndex: 0 }, { gaussianCount: 8192, repeatIndex: 1 }, { gaussianCount: 16384, repeatIndex: 0 }, { gaussianCount: 16384, repeatIndex: 1 }] as const;
export const CAPACITY_TRAINING_POLICY = { version: "gaussian-train-policy/v1", seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: "disabled-v1" } as const;
export function capacityTrainingPolicy(gaussianCount: GaussianCapacity) {
  if (!(CAPACITY_LEVELS as readonly number[]).includes(gaussianCount)) capacityError("Unsupported frozen capacity.");
  return { ...CAPACITY_TRAINING_POLICY, initialGaussians: gaussianCount, maxGaussians: gaussianCount };
}
export function capacityWireInputs(inputs: ExperimentSpec["inputs"]): CapacityWireInput[] { return inputs.map(i => ({ evidenceId: i.evidenceId, artifactId: i.artifact.id, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength, storage: i.artifact.storage, role: i.role, ordinal: i.ordinal })); }
export function capacityError(message: string): never { throw new ForensicError(message, 409, "capacity-lineage"); }
export function parseCapacityBinding(value: unknown): CapacityBinding {
  const raw = spatialRecord(value), train = raw.stage === "train";
  const r = spatialRecord(value, ["experimentId", "freezeSha256", "stage", "gaussianCount", "repeatIndex", ...(train ? [] : ["checkpoint"])]);
  spatialUuid(r.experimentId); spatialSha(r.freezeSha256);
  if (typeof r.stage !== "string" || !Object.hasOwn(CAPACITY_STAGE_ANALYZERS, r.stage) || ![0, 1].includes(r.repeatIndex as number) || Object.is(r.repeatIndex, -0)) capacityError("Unsupported Capacity stage or repeat.");
  if (!(CAPACITY_LEVELS as readonly unknown[]).includes(r.gaussianCount) || !CAPACITY_TRAINING_ATTEMPTS.some(a => a.gaussianCount === r.gaussianCount && a.repeatIndex === r.repeatIndex)) capacityError("Capacity or repeat is outside the five frozen training attempts.");
  if (!train && (r.repeatIndex !== 0 || r.checkpoint !== 1000)) capacityError("Capacity descendants require repeat zero and the explicit 1000 checkpoint.");
  return structuredClone(value) as CapacityBinding;
}
export function parseCapacityCameraAuthority(value: unknown): CapacityCameraAuthority {
  const r = spatialRecord(value, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"]);
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") capacityError("Capacity requires explicit generator ground-truth camera authority.");
  spatialUuid(r.admissionId); spatialUuid(r.datasetId); spatialSha(r.admissionSha256); spatialSha(r.datasetSha256);
  return structuredClone(value) as CapacityCameraAuthority;
}
export interface CapacityDependencies {
  cameraInputs: (caseId: string, authority: CapacityCameraAuthority) => Promise<GeneratorCameraInputs>;
  receipt: typeof spatialReceipt;
  derivations: (caseId: string) => readonly Derivation[];
  receipts: (caseId: string) => readonly ForensicReceipt[];
  report: typeof spatialReport;
  output: typeof spatialOutput;
  readJson: typeof readSpatialJson;
  readBytes: typeof readArtifactBytes;
  verify: (artifact: ArtifactRef) => Promise<unknown>;
}
export const capacityDependencies: CapacityDependencies = {
  cameraInputs: (caseId, a) => resolveF5CameraInputs(caseId, { authorityType: a.authorityType, cameraAdmissionId: a.admissionId, datasetId: a.datasetId }),
  receipt: spatialReceipt, derivations: listCaseDerivations, receipts: listCaseReceipts, report: spatialReport,
  output: spatialOutput, readJson: readSpatialJson, readBytes: readArtifactBytes, verify: verifyArtifact,
};
export function capacityBoundContext(caseId: string, id: string, bindingValue: unknown, context: CapacityContext): CapacityBinding {
  const binding = parseCapacityBinding(bindingValue), { freeze, descriptor } = context;
  forensicId(caseId); parseCapacityCameraAuthority(freeze.cameraAuthority);
  if (freeze.schema !== "forensic-spatial-capacity-freeze/v1" || freeze.caseId !== caseId || freeze.experimentId !== binding.experimentId || descriptor.freeze.sha256 !== binding.freezeSha256 || CAPACITY_STAGE_ANALYZERS[binding.stage] !== id) capacityError("Capacity request differs from its experiment, freeze, case or stage owner.");
  spatialSha(descriptor.trainingProjection.sha256);
  if (freeze.training.parameters.trainingSha256 !== descriptor.trainingProjection.sha256 || freeze.training.parameters.datasetSha256 !== freeze.cameraAuthority.datasetSha256) capacityError("Capacity training projection differs from its capsule or admitted dataset.");
  if (!spatialSame(freeze.training.parameters.policy, CAPACITY_TRAINING_POLICY) || !spatialSame(freeze.capacityLevels, CAPACITY_LEVELS) || !spatialSame(freeze.trainingAttempts, CAPACITY_TRAINING_ATTEMPTS)) capacityError("Capacity freeze changed the authorized 1000-step recipe or capacity ladder.");
  return binding;
}
export async function capacityCameraContext(caseId: string, context: CapacityContext, deps = capacityDependencies): Promise<GeneratorCameraInputs> {
  const authority = parseCapacityCameraAuthority(context.freeze.cameraAuthority), camera = await deps.cameraInputs(caseId, authority);
  if (camera.authorityType !== authority.authorityType || !spatialSame(camera.authority, { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }) || camera.dataset.caseId !== caseId || camera.dataset.trainingAuthorized !== false || camera.dataset.status !== "F5_ADMITTED") capacityError("Capacity camera source differs from immutable admission; dataset training permission must remain false.");
  return camera;
}
export function capacityReceipt(receiptId: string, caseId: string, stage: CapacityStage, binding: CapacityBinding, deps = capacityDependencies) {
  const source = deps.receipt(receiptId, caseId, CAPACITY_STAGE_ANALYZERS[stage]);
  const prior = parseCapacityBinding(source.spec.parameters.capacity);
  if (source.receipt.specSha256 !== source.spec.specSha256 || !spatialSame(source.receipt.analyzer, source.spec.analyzer) || source.receipt.environmentSha256 !== source.spec.analyzer.environmentSha256 || prior.experimentId !== binding.experimentId || prior.freezeSha256 !== binding.freezeSha256 || prior.gaussianCount !== binding.gaussianCount || prior.stage !== stage || prior.repeatIndex !== 0 || stage !== "train" && prior.checkpoint !== binding.checkpoint) capacityError("Capacity source receipt has different authority, capacity, repeat or checkpoint.");
  return source;
}
export function capacityBinary(receipt: ForensicReceipt, name: string, deps = capacityDependencies): Derivation {
  const { spec } = deps.receipt(receipt.id, receipt.caseId);
  return deps.output(spec, receipt.attemptId, receipt.outputs, name);
}
function displayInput(camera: GeneratorCameraInputs, frameId: string, role: string, deps: CapacityDependencies): Omit<ExperimentSpec["inputs"][number], "ordinal"> {
  const frame = camera.dataset.frames.find(f => f.frameId === frameId) ?? capacityError("Capacity view is outside the admitted dataset.");
  const identity = frame.sourceIdentity;
  const matches = deps.derivations(camera.dataset.caseId).filter(d => d.output.id === identity.displayArtifactId && d.output.sha256 === identity.displaySha256 && d.output.role === "display-proxy" && d.evidenceId === identity.sourceEvidenceId);
  if (matches.length !== 1) capacityError("Capacity display bytes differ from exact admitted native-frame lineage.");
  const admitted = camera.admission.frames.find(f => f.sourceIdentity.id === frameId);
  if (!admitted || !spatialSame(admitted.display, matches[0].output)) capacityError("Capacity display artifact differs from the camera admission.");
  return { artifact: matches[0].output, evidenceId: matches[0].evidenceId, role };
}
export interface ResolveCapacityInputRequest { readonly caseId: string; readonly analyzerId: CapacityAnalyzer; readonly sourceReceiptIds: readonly string[]; readonly policy: unknown; readonly binding: unknown; readonly context: CapacityContext }
/** Resolve computational grants, never F4 ancestry. The pinned training JSON is
 * supplied separately by the capsule; only the seven TRAIN images enter inputs. */
export async function resolveCapacityInputs(request: ResolveCapacityInputRequest, deps = capacityDependencies): Promise<{ inputs: ExperimentSpec["inputs"][number][]; parameters: ForensicJsonObject }> {
  const { caseId, analyzerId: id, sourceReceiptIds: sourceIds, context } = request;
  const binding = capacityBoundContext(caseId, id, request.binding, context), camera = await capacityCameraContext(caseId, context, deps);
  const policy = parseSpatialParameters(id, request.policy), { freeze } = context;
  if (!Array.isArray(sourceIds) || sourceIds.length !== (binding.stage === "train" ? 0 : 1) || new Set(sourceIds).size !== sourceIds.length) capacityError("Capacity requires exactly its declared upstream receipt count.");
  const inputs: ExperimentSpec["inputs"][number][] = [], parameters: ForensicJsonObject = { policy, datasetSha256: camera.dataset.datasetSha256, capacity: binding as unknown as ForensicJsonObject };
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => {
    parseArtifactRef(artifact); forensicId(evidenceId);
    const existing = inputs.find(i => i.artifact.id === artifact.id);
    if (existing && (!spatialSame(existing.artifact, artifact) || existing.evidenceId !== evidenceId || existing.role !== role)) capacityError("Capacity artifact has conflicting computational roles.");
    if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length });
  };
  if (binding.stage === "train") {
    if (!spatialSame(policy, capacityTrainingPolicy(binding.gaussianCount))) capacityError("Capacity training changed more than the frozen Gaussian count.");
    for (const frame of camera.dataset.frames.filter(f => f.split === "train")) { const input = displayInput(camera, frame.frameId, "spatial-train-image", deps); add(input.artifact, input.evidenceId, input.role); }
    if (inputs.length !== 7 || !spatialSame(capacityWireInputs(inputs), freeze.training.inputs)) capacityError("Capacity training grants must equal the seven frozen TRAIN images only.");
    Object.assign(parameters, { trainingSha256: context.descriptor.trainingProjection.sha256 });
  } else {
    const predecessor: CapacityStage = binding.stage === "render" ? "train" : binding.stage === "evaluate" ? "render" : "evaluate";
    const source = capacityReceipt(sourceIds[0], caseId, predecessor, binding, deps);
    const { validateCapacityOutputs, parseCapacityRender, parseCapacityEvaluation } = await import("./capacity-results");
    await validateCapacityOutputs(source.spec, source.receipt.attemptId, source.receipt.outputs, context, deps);
    const report = async (name: string, role: string) => { const r = await deps.report(source.receipt, name); add(r.output, r.evidenceId, role); return r; };
    if (binding.stage === "render") {
      const renderPolicy = policy as unknown as SpatialRenderPolicy;
      if (!["held-out", "validation"].includes(renderPolicy.mode) || !freeze.renderPolicies.some(p => spatialSame(p, policy))) capacityError("Capacity render must select the complete frozen held-out or validation policy.");
      const selected = await report(`state-${String(binding.checkpoint).padStart(6, "0")}.json`, "spatial-gaussian-state"), state = parseGaussianState(selected.value);
      if (state.iteration !== binding.checkpoint || state.count !== binding.gaussianCount || state.datasetSha256 !== camera.dataset.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256) capacityError("Capacity state is not the explicitly selected trajectory checkpoint and count.");
      const binary = capacityBinary(source.receipt, state.tensors.basename, deps);
      if (binary.output.sha256 !== state.tensors.sha256 || binary.output.byteLength !== state.tensors.byteLength) capacityError("Capacity checkpoint tensors differ from their sealed state.");
      add(binary.output, binary.evidenceId, "spatial-gaussian-tensors");
      const views = renderPolicy.frameIds.map(frameId => {
        const frame = camera.dataset.frames.find(f => f.frameId === frameId && f.split === renderPolicy.mode) ?? capacityError("Capacity render changed admitted split membership.");
        return { frameId, width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: frame.camera, split: frame.split };
      });
      if (!spatialSame(views, freeze.renderViews[renderPolicy.mode as "held-out" | "validation"])) capacityError("Capacity render projection differs from frozen generator cameras.");
      Object.assign(parameters, { stateSha256: selected.output.sha256, views });
    } else if (binding.stage === "evaluate") {
      if (!spatialSame(policy, freeze.evaluationPolicy)) capacityError("Capacity evaluation changed frozen numerical policy.");
      const selected = await report("render.json", "spatial-render"), render = parseCapacityRender(selected.value, freeze.cameraAuthority);
      const targets = render.views.map(view => {
        const frame = camera.dataset.frames.find(f => f.frameId === view.frameId && f.split === view.split) ?? capacityError("Capacity evaluation target is outside admitted membership.");
        const target = displayInput(camera, frame.frameId, "spatial-eval-target", deps); add(target.artifact, target.evidenceId, target.role);
        for (const [blob, role] of [[view.rgb, "spatial-prediction"], [view.layers, "spatial-render-layers"]] as const) {
          const binary = capacityBinary(source.receipt, blob.basename, deps);
          if (binary.output.sha256 !== blob.sha256 || binary.output.byteLength !== blob.byteLength) capacityError("Capacity evaluation prediction differs from its render receipt.");
          add(binary.output, binary.evidenceId, role);
        }
        return { frameId: frame.frameId, targetSha256: target.artifact.sha256, masks: frame.masks };
      });
      if (!spatialSame(targets, freeze.evaluationTargets[render.policy.mode as "held-out" | "validation"])) capacityError("Capacity target bytes differ from the frozen evaluation projection.");
      Object.assign(parameters, { renderSha256: selected.output.sha256, targets, datasetCounts: { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 } });
    } else {
      if (!spatialSame(policy, freeze.consistencyPolicy)) capacityError("Capacity consistency changed frozen descriptive policy.");
      const selected = await report("evaluation.json", "spatial-evaluation"), evaluation = parseCapacityEvaluation(selected.value, freeze.cameraAuthority);
      if (evaluation.views.length !== 4 || evaluation.views.some(v => v.split !== "held-out")) capacityError("Capacity consistency requires its four held-out views at one checkpoint.");
      for (const view of evaluation.views) { const binary = capacityBinary(source.receipt, view.localization.basename, deps); if (binary.output.sha256 !== view.localization.sha256 || binary.output.byteLength !== view.localization.byteLength) capacityError("Capacity localization differs from its evaluation."); add(binary.output, binary.evidenceId, "spatial-localization"); }
      Object.assign(parameters, { evaluationSha256s: [selected.output.sha256] });
    }
  }
  for (const input of inputs) await deps.verify(input.artifact);
  return { inputs, parameters };
}
/** Recover actual receipt IDs through whole artifact identity. Equal content
 * hashes from independent repeats do not establish interchangeable ancestry. */
export function capacitySourceReceiptIds(spec: ExperimentSpec, deps = capacityDependencies): string[] {
  const binding = parseCapacityBinding(spec.parameters.capacity);
  if (binding.stage === "train") return [];
  const role = binding.stage === "render" ? "spatial-gaussian-state" : binding.stage === "evaluate" ? "spatial-render" : "spatial-evaluation";
  const inputs = spec.inputs.filter(i => i.role === role);
  if (inputs.length !== 1) capacityError("Capacity stage requires one exact predecessor artifact.");
  const parents = deps.receipts(spec.caseId).filter(r => r.completion === "complete" && r.outputs.some(a => spatialSame(a, inputs[0].artifact)));
  if (parents.length !== 1) capacityError("Capacity predecessor artifact is not owned by one complete receipt.");
  const source = parents[0], derived = deps.derivations(spec.caseId).filter(d => d.attemptId === source.attemptId && d.experimentId === source.experimentId && d.evidenceId === inputs[0].evidenceId && spatialSame(d.output, inputs[0].artifact));
  if (derived.length !== 1) capacityError("Capacity predecessor artifact lacks exact adopted derivation lineage.");
  return [source.id];
}

export async function revalidateCapacityInputs(spec: ExperimentSpec, context: CapacityContext, deps = capacityDependencies): Promise<void> {
  const binding = capacityBoundContext(spec.caseId, spec.analyzer.id, spec.parameters.capacity, context);
  if ("qualification" in spec || "qualificationAmendment" in spec || "d3" in spec.parameters || Object.keys(spec.parameters).some(k => k.startsWith("d1c"))) capacityError("Capacity cannot borrow historical qualification authority.");
  const resolved = await resolveCapacityInputs({ caseId: spec.caseId, analyzerId: CAPACITY_STAGE_ANALYZERS[binding.stage], sourceReceiptIds: capacitySourceReceiptIds(spec, deps), policy: spec.parameters.policy, binding, context }, deps);
  if (!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)) capacityError("Capacity sealed inputs or parameters differ from exact admitted lineage.");
}
