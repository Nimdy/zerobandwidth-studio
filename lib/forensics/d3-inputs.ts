import "server-only";
import { ForensicError, forensicId, parseArtifactRef, type ArtifactRef, type Derivation, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { resolveF5CameraInputs, type GeneratorCameraInputs } from "./camera-inputs";
import { listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { parseSpatialParameters, type SpatialRenderPolicy } from "./spatial-parameters";
import { parseGaussianState, spatialRecord, spatialSha, spatialUuid } from "./spatial-types";
import { readSpatialJson, spatialOutput, spatialReceipt, spatialReport, spatialSame } from "./spatial-read-server";

export type D3Stage = "train" | "render" | "evaluate" | "consistency";
export type D3Analyzer = "gaussian-train" | "spatial-render" | "spatial-evaluate" | "scene-consistency";
export interface D3Binding { readonly experimentId: string; readonly freezeSha256: string; readonly stage: D3Stage; readonly repeatIndex: 0 | 1; readonly checkpoint?: 1000 | 2000 }
export interface D3CameraAuthority { readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string; readonly datasetId: string; readonly datasetSha256: string }
export interface D3FilePin { readonly path: string; readonly sha256: string; readonly byteLength: number }
export interface D3WireInput { readonly evidenceId: string; readonly artifactId: string; readonly sha256: string; readonly byteLength: number; readonly storage: string; readonly role: string; readonly ordinal: number }
export interface D3Context {
  readonly descriptor: { readonly trainingProjection: D3FilePin; readonly freeze: D3FilePin; readonly oracle: D3FilePin; readonly diagnosticExtension: D3FilePin };
  readonly freeze: {
    readonly schema: "forensic-spatial-d3-freeze/v1"; readonly experimentId: string; readonly caseId: string;
    readonly cameraAuthority: D3CameraAuthority;
    readonly training: { readonly inputs: readonly D3WireInput[]; readonly parameters: ForensicJsonObject };
    readonly renderPolicies: readonly ForensicJsonObject[];
    readonly renderViews: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationTargets: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationPolicy: ForensicJsonObject; readonly consistencyPolicy: ForensicJsonObject;
    readonly science: ForensicJsonObject; readonly buildManifest: ForensicJsonObject;
  };
}
export const D3_STAGE_ANALYZERS: Readonly<Record<D3Stage, D3Analyzer>> = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" };
export const D3_TRAINING_POLICY = { version: "gaussian-train-policy/v1", seed: 7, iterations: 2000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: "disabled-v1" } as const;
export function d3WireInputs(inputs: ExperimentSpec["inputs"]): D3WireInput[] { return inputs.map(i => ({ evidenceId: i.evidenceId, artifactId: i.artifact.id, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength, storage: i.artifact.storage, role: i.role, ordinal: i.ordinal })); }
export function d3Error(message: string): never { throw new ForensicError(message, 409, "d3-lineage"); }
export function parseD3Binding(value: unknown): D3Binding {
  const raw = spatialRecord(value), train = raw.stage === "train";
  const r = spatialRecord(value, ["experimentId", "freezeSha256", "stage", "repeatIndex", ...(train ? [] : ["checkpoint"])]);
  spatialUuid(r.experimentId); spatialSha(r.freezeSha256);
  if (typeof r.stage !== "string" || !Object.hasOwn(D3_STAGE_ANALYZERS, r.stage) || ![0, 1].includes(r.repeatIndex as number) || Object.is(r.repeatIndex, -0)) d3Error("Unsupported D3 stage or repeat.");
  if (!train && (r.repeatIndex !== 0 || ![1000, 2000].includes(r.checkpoint as number))) d3Error("D3 descendants require repeat zero and an explicit 1000/2000 checkpoint.");
  return structuredClone(value) as D3Binding;
}
export function parseD3CameraAuthority(value: unknown): D3CameraAuthority {
  const r = spatialRecord(value, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"]);
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") d3Error("D3 requires explicit generator ground-truth camera authority.");
  spatialUuid(r.admissionId); spatialUuid(r.datasetId); spatialSha(r.admissionSha256); spatialSha(r.datasetSha256);
  return structuredClone(value) as D3CameraAuthority;
}
export interface D3Dependencies {
  cameraInputs: (caseId: string, authority: D3CameraAuthority) => Promise<GeneratorCameraInputs>;
  receipt: typeof spatialReceipt;
  derivations: (caseId: string) => readonly Derivation[];
  receipts: (caseId: string) => readonly ForensicReceipt[];
  report: typeof spatialReport;
  output: typeof spatialOutput;
  readJson: typeof readSpatialJson;
  readBytes: typeof readArtifactBytes;
  verify: (artifact: ArtifactRef) => Promise<unknown>;
}
export const d3Dependencies: D3Dependencies = {
  cameraInputs: (caseId, a) => resolveF5CameraInputs(caseId, { authorityType: a.authorityType, cameraAdmissionId: a.admissionId, datasetId: a.datasetId }),
  receipt: spatialReceipt, derivations: listCaseDerivations, receipts: listCaseReceipts, report: spatialReport,
  output: spatialOutput, readJson: readSpatialJson, readBytes: readArtifactBytes, verify: verifyArtifact,
};
export function d3BoundContext(caseId: string, id: string, bindingValue: unknown, context: D3Context): D3Binding {
  const binding = parseD3Binding(bindingValue), { freeze, descriptor } = context;
  forensicId(caseId); parseD3CameraAuthority(freeze.cameraAuthority);
  if (freeze.schema !== "forensic-spatial-d3-freeze/v1" || freeze.caseId !== caseId || freeze.experimentId !== binding.experimentId || descriptor.freeze.sha256 !== binding.freezeSha256 || D3_STAGE_ANALYZERS[binding.stage] !== id) d3Error("D3 request differs from its experiment, freeze, case or stage owner.");
  spatialSha(descriptor.trainingProjection.sha256);
  if (freeze.training.parameters.trainingSha256 !== descriptor.trainingProjection.sha256 || freeze.training.parameters.datasetSha256 !== freeze.cameraAuthority.datasetSha256) d3Error("D3 training projection differs from its capsule or admitted dataset.");
  if (!spatialSame(freeze.training.parameters.policy, D3_TRAINING_POLICY)) d3Error("D3 freeze changed the authorized 2000-step fixed-capacity recipe.");
  return binding;
}
export async function d3CameraContext(caseId: string, context: D3Context, deps = d3Dependencies): Promise<GeneratorCameraInputs> {
  const authority = parseD3CameraAuthority(context.freeze.cameraAuthority), camera = await deps.cameraInputs(caseId, authority);
  if (camera.authorityType !== authority.authorityType || !spatialSame(camera.authority, { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }) || camera.dataset.caseId !== caseId || camera.dataset.trainingAuthorized !== false || camera.dataset.status !== "F5_ADMITTED") d3Error("D3 camera source differs from immutable admission; dataset training permission must remain false.");
  return camera;
}
export function d3Receipt(receiptId: string, caseId: string, stage: D3Stage, binding: D3Binding, deps = d3Dependencies) {
  const source = deps.receipt(receiptId, caseId, D3_STAGE_ANALYZERS[stage]);
  const prior = parseD3Binding(source.spec.parameters.d3);
  if (source.receipt.specSha256 !== source.spec.specSha256 || !spatialSame(source.receipt.analyzer, source.spec.analyzer) || source.receipt.environmentSha256 !== source.spec.analyzer.environmentSha256 || prior.experimentId !== binding.experimentId || prior.freezeSha256 !== binding.freezeSha256 || prior.stage !== stage || prior.repeatIndex !== 0 || stage !== "train" && prior.checkpoint !== binding.checkpoint) d3Error("D3 source receipt has different authority, repeat or checkpoint.");
  return source;
}
export function d3Binary(receipt: ForensicReceipt, name: string, deps = d3Dependencies): Derivation {
  const { spec } = deps.receipt(receipt.id, receipt.caseId);
  return deps.output(spec, receipt.attemptId, receipt.outputs, name);
}
function displayInput(camera: GeneratorCameraInputs, frameId: string, role: string, deps: D3Dependencies): Omit<ExperimentSpec["inputs"][number], "ordinal"> {
  const frame = camera.dataset.frames.find(f => f.frameId === frameId) ?? d3Error("D3 view is outside the admitted dataset.");
  const identity = frame.sourceIdentity;
  const matches = deps.derivations(camera.dataset.caseId).filter(d => d.output.id === identity.displayArtifactId && d.output.sha256 === identity.displaySha256 && d.output.role === "display-proxy" && d.evidenceId === identity.sourceEvidenceId);
  if (matches.length !== 1) d3Error("D3 display bytes differ from exact admitted native-frame lineage.");
  const admitted = camera.admission.frames.find(f => f.sourceIdentity.id === frameId);
  if (!admitted || !spatialSame(admitted.display, matches[0].output)) d3Error("D3 display artifact differs from the camera admission.");
  return { artifact: matches[0].output, evidenceId: matches[0].evidenceId, role };
}
export interface ResolveD3InputRequest { readonly caseId: string; readonly analyzerId: D3Analyzer; readonly sourceReceiptIds: readonly string[]; readonly policy: unknown; readonly binding: unknown; readonly context: D3Context }
/** Resolve computational grants, never F4 ancestry. The pinned training JSON is
 * supplied separately by the capsule; only the seven TRAIN images enter inputs. */
export async function resolveD3Inputs(request: ResolveD3InputRequest, deps = d3Dependencies): Promise<{ inputs: ExperimentSpec["inputs"][number][]; parameters: ForensicJsonObject }> {
  const { caseId, analyzerId: id, sourceReceiptIds: sourceIds, context } = request;
  const binding = d3BoundContext(caseId, id, request.binding, context), camera = await d3CameraContext(caseId, context, deps);
  const policy = parseSpatialParameters(id, request.policy), { freeze } = context;
  if (!Array.isArray(sourceIds) || sourceIds.length !== (binding.stage === "train" ? 0 : 1) || new Set(sourceIds).size !== sourceIds.length) d3Error("D3 requires exactly its declared upstream receipt count.");
  const inputs: ExperimentSpec["inputs"][number][] = [], parameters: ForensicJsonObject = { policy, datasetSha256: camera.dataset.datasetSha256, d3: binding as unknown as ForensicJsonObject };
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => {
    parseArtifactRef(artifact); forensicId(evidenceId);
    const existing = inputs.find(i => i.artifact.id === artifact.id);
    if (existing && (!spatialSame(existing.artifact, artifact) || existing.evidenceId !== evidenceId || existing.role !== role)) d3Error("D3 artifact has conflicting computational roles.");
    if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length });
  };
  if (binding.stage === "train") {
    if (!spatialSame(policy, freeze.training.parameters.policy)) d3Error("D3 training changed the frozen duration-only recipe.");
    for (const frame of camera.dataset.frames.filter(f => f.split === "train")) { const input = displayInput(camera, frame.frameId, "spatial-train-image", deps); add(input.artifact, input.evidenceId, input.role); }
    if (inputs.length !== 7 || !spatialSame(d3WireInputs(inputs), freeze.training.inputs)) d3Error("D3 training grants must equal the seven frozen TRAIN images only.");
    Object.assign(parameters, { trainingSha256: context.descriptor.trainingProjection.sha256 });
  } else {
    const predecessor: D3Stage = binding.stage === "render" ? "train" : binding.stage === "evaluate" ? "render" : "evaluate";
    const source = d3Receipt(sourceIds[0], caseId, predecessor, binding, deps);
    const { validateD3Outputs, parseD3Render, parseD3Evaluation } = await import("./d3-results");
    await validateD3Outputs(source.spec, source.receipt.attemptId, source.receipt.outputs, context, deps);
    const report = async (name: string, role: string) => { const r = await deps.report(source.receipt, name); add(r.output, r.evidenceId, role); return r; };
    if (binding.stage === "render") {
      const renderPolicy = policy as unknown as SpatialRenderPolicy;
      if (!["held-out", "validation"].includes(renderPolicy.mode) || !freeze.renderPolicies.some(p => spatialSame(p, policy))) d3Error("D3 render must select the complete frozen held-out or validation policy.");
      const selected = await report(`state-${String(binding.checkpoint).padStart(6, "0")}.json`, "spatial-gaussian-state"), state = parseGaussianState(selected.value);
      if (state.iteration !== binding.checkpoint || state.datasetSha256 !== camera.dataset.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256) d3Error("D3 state is not the explicitly selected trajectory checkpoint.");
      const binary = d3Binary(source.receipt, state.tensors.basename, deps);
      if (binary.output.sha256 !== state.tensors.sha256 || binary.output.byteLength !== state.tensors.byteLength) d3Error("D3 checkpoint tensors differ from their sealed state.");
      add(binary.output, binary.evidenceId, "spatial-gaussian-tensors");
      const views = renderPolicy.frameIds.map(frameId => {
        const frame = camera.dataset.frames.find(f => f.frameId === frameId && f.split === renderPolicy.mode) ?? d3Error("D3 render changed admitted split membership.");
        return { frameId, width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: frame.camera, split: frame.split };
      });
      if (!spatialSame(views, freeze.renderViews[renderPolicy.mode as "held-out" | "validation"])) d3Error("D3 render projection differs from frozen generator cameras.");
      Object.assign(parameters, { stateSha256: selected.output.sha256, views });
    } else if (binding.stage === "evaluate") {
      if (!spatialSame(policy, freeze.evaluationPolicy)) d3Error("D3 evaluation changed frozen numerical policy.");
      const selected = await report("render.json", "spatial-render"), render = parseD3Render(selected.value, freeze.cameraAuthority);
      const targets = render.views.map(view => {
        const frame = camera.dataset.frames.find(f => f.frameId === view.frameId && f.split === view.split) ?? d3Error("D3 evaluation target is outside admitted membership.");
        const target = displayInput(camera, frame.frameId, "spatial-eval-target", deps); add(target.artifact, target.evidenceId, target.role);
        for (const [blob, role] of [[view.rgb, "spatial-prediction"], [view.layers, "spatial-render-layers"]] as const) {
          const binary = d3Binary(source.receipt, blob.basename, deps);
          if (binary.output.sha256 !== blob.sha256 || binary.output.byteLength !== blob.byteLength) d3Error("D3 evaluation prediction differs from its render receipt.");
          add(binary.output, binary.evidenceId, role);
        }
        return { frameId: frame.frameId, targetSha256: target.artifact.sha256, masks: frame.masks };
      });
      if (!spatialSame(targets, freeze.evaluationTargets[render.policy.mode as "held-out" | "validation"])) d3Error("D3 target bytes differ from the frozen evaluation projection.");
      Object.assign(parameters, { renderSha256: selected.output.sha256, targets, datasetCounts: { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 } });
    } else {
      if (!spatialSame(policy, freeze.consistencyPolicy)) d3Error("D3 consistency changed frozen descriptive policy.");
      const selected = await report("evaluation.json", "spatial-evaluation"), evaluation = parseD3Evaluation(selected.value, freeze.cameraAuthority);
      if (evaluation.views.length !== 4 || evaluation.views.some(v => v.split !== "held-out")) d3Error("D3 consistency requires its four held-out views at one checkpoint.");
      for (const view of evaluation.views) { const binary = d3Binary(source.receipt, view.localization.basename, deps); if (binary.output.sha256 !== view.localization.sha256 || binary.output.byteLength !== view.localization.byteLength) d3Error("D3 localization differs from its evaluation."); add(binary.output, binary.evidenceId, "spatial-localization"); }
      Object.assign(parameters, { evaluationSha256s: [selected.output.sha256] });
    }
  }
  for (const input of inputs) await deps.verify(input.artifact);
  return { inputs, parameters };
}
/** Recover actual receipt IDs through whole artifact identity. Equal content
 * hashes from independent repeats do not establish interchangeable ancestry. */
export function d3SourceReceiptIds(spec: ExperimentSpec, deps = d3Dependencies): string[] {
  const binding = parseD3Binding(spec.parameters.d3);
  if (binding.stage === "train") return [];
  const role = binding.stage === "render" ? "spatial-gaussian-state" : binding.stage === "evaluate" ? "spatial-render" : "spatial-evaluation";
  const inputs = spec.inputs.filter(i => i.role === role);
  if (inputs.length !== 1) d3Error("D3 stage requires one exact predecessor artifact.");
  const parents = deps.receipts(spec.caseId).filter(r => r.completion === "complete" && r.outputs.some(a => spatialSame(a, inputs[0].artifact)));
  if (parents.length !== 1) d3Error("D3 predecessor artifact is not owned by one complete receipt.");
  const source = parents[0], derived = deps.derivations(spec.caseId).filter(d => d.attemptId === source.attemptId && d.experimentId === source.experimentId && d.evidenceId === inputs[0].evidenceId && spatialSame(d.output, inputs[0].artifact));
  if (derived.length !== 1) d3Error("D3 predecessor artifact lacks exact adopted derivation lineage.");
  return [source.id];
}

export async function revalidateD3Inputs(spec: ExperimentSpec, context: D3Context, deps = d3Dependencies): Promise<void> {
  const binding = d3BoundContext(spec.caseId, spec.analyzer.id, spec.parameters.d3, context);
  if ("qualification" in spec || "qualificationAmendment" in spec) d3Error("D3 cannot borrow historical qualification authority.");
  const resolved = await resolveD3Inputs({ caseId: spec.caseId, analyzerId: D3_STAGE_ANALYZERS[binding.stage], sourceReceiptIds: d3SourceReceiptIds(spec, deps), policy: spec.parameters.policy, binding, context }, deps);
  if (!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)) d3Error("D3 sealed inputs or parameters differ from exact admitted lineage.");
}
