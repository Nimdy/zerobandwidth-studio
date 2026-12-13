import "server-only";
import { ForensicError, forensicId, parseArtifactRef, type ArtifactRef, type Derivation, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { resolveF5CameraInputs, type GeneratorCameraInputs } from "./camera-inputs";
import { listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { parseSpatialParameters, type SpatialRenderPolicy } from "./spatial-parameters";
import { parseGaussianState, spatialRecord, spatialSha, spatialUuid } from "./spatial-types";
import { readSpatialJson, spatialOutput, spatialReceipt, spatialReport, spatialSame } from "./spatial-read-server";

export type TopologyStage = "train" | "render" | "evaluate" | "consistency";
export type TopologyAnalyzer = "gaussian-train" | "spatial-render" | "spatial-evaluate" | "scene-consistency";
export type TopologyArm = "fixed" | "adaptive";
export interface TopologyBinding { readonly experimentId: string; readonly freezeSha256: string; readonly stage: TopologyStage; readonly arm: TopologyArm; readonly repeatIndex: 0 | 1; readonly controlPrefixSha256: string | null; readonly checkpoint?: 1000 }
export interface TopologyCameraAuthority { readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string; readonly datasetId: string; readonly datasetSha256: string }
export interface TopologyFilePin { readonly path: string; readonly sha256: string; readonly byteLength: number }
export interface TopologyWireInput { readonly evidenceId: string; readonly artifactId: string; readonly sha256: string; readonly byteLength: number; readonly storage: string; readonly role: string; readonly ordinal: number }
export interface TopologyContext {
  readonly admission: ForensicJsonObject;
  readonly descriptor: { readonly trainingProjection: TopologyFilePin; readonly freeze: TopologyFilePin; readonly oracle: TopologyFilePin; readonly diagnosticExtension: TopologyFilePin };
  readonly freeze: {
    readonly schema: "forensic-spatial-topology-freeze/v1"; readonly experimentId: string; readonly caseId: string;
    readonly design: { readonly designId: string; readonly designSha256: string; readonly reportSha256: string };
    readonly trainingAttempts: readonly { readonly arm: TopologyArm; readonly repeatIndex: 0 | 1 }[];
    readonly cameraAuthority: TopologyCameraAuthority;
    readonly training: { readonly inputs: readonly TopologyWireInput[]; readonly parameters: ForensicJsonObject };
    readonly renderPolicies: readonly ForensicJsonObject[];
    readonly renderViews: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationTargets: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationPolicy: ForensicJsonObject; readonly consistencyPolicy: ForensicJsonObject;
    readonly science: ForensicJsonObject; readonly buildManifest: ForensicJsonObject;
  };
}
export const TOPOLOGY_STAGE_ANALYZERS: Readonly<Record<TopologyStage, TopologyAnalyzer>> = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" };
export const TOPOLOGY_TRAINING_ATTEMPTS = [{ arm: "fixed", repeatIndex: 0 }, { arm: "adaptive", repeatIndex: 0 }, { arm: "adaptive", repeatIndex: 1 }] as const;
export const TOPOLOGY_TRAINING_POLICY = { version: "gaussian-train-policy/v1", seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: "disabled-v1" } as const;
export function topologyTrainingPolicy() { return { ...TOPOLOGY_TRAINING_POLICY }; }
export function topologyWireInputs(inputs: ExperimentSpec["inputs"]): TopologyWireInput[] { return inputs.map(i => ({ evidenceId: i.evidenceId, artifactId: i.artifact.id, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength, storage: i.artifact.storage, role: i.role, ordinal: i.ordinal })); }
export function topologyError(message: string): never { throw new ForensicError(message, 409, "topology-lineage"); }
export function parseTopologyBinding(value: unknown): TopologyBinding {
  const raw = spatialRecord(value), train = raw.stage === "train";
  const r = spatialRecord(value, ["experimentId", "freezeSha256", "stage", "arm", "repeatIndex", "controlPrefixSha256", ...(train ? [] : ["checkpoint"])]);
  spatialUuid(r.experimentId); spatialSha(r.freezeSha256);
  if (typeof r.stage !== "string" || !Object.hasOwn(TOPOLOGY_STAGE_ANALYZERS, r.stage) || ![0, 1].includes(r.repeatIndex as number) || Object.is(r.repeatIndex, -0)) topologyError("Unsupported Topology stage or repeat.");
  if (!TOPOLOGY_TRAINING_ATTEMPTS.some(a => a.arm === r.arm && a.repeatIndex === r.repeatIndex)) topologyError("Topology arm or repeat is outside the three frozen training attempts.");
  if (r.arm === "fixed") { if (r.controlPrefixSha256 !== null) topologyError("Fixed control cannot borrow an expected control prefix."); }
  else spatialSha(r.controlPrefixSha256);
  if (!train && r.checkpoint !== 1000) topologyError("Topology descendants require the explicit 1000 checkpoint.");
  return structuredClone(value) as TopologyBinding;
}
export function parseTopologyCameraAuthority(value: unknown): TopologyCameraAuthority {
  const r = spatialRecord(value, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"]);
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") topologyError("Topology requires explicit generator ground-truth camera authority.");
  spatialUuid(r.admissionId); spatialUuid(r.datasetId); spatialSha(r.admissionSha256); spatialSha(r.datasetSha256);
  return structuredClone(value) as TopologyCameraAuthority;
}
export interface TopologyDependencies {
  cameraInputs: (caseId: string, authority: TopologyCameraAuthority) => Promise<GeneratorCameraInputs>;
  receipt: typeof spatialReceipt;
  derivations: (caseId: string) => readonly Derivation[];
  receipts: (caseId: string) => readonly ForensicReceipt[];
  report: typeof spatialReport;
  output: typeof spatialOutput;
  readJson: typeof readSpatialJson;
  readBytes: typeof readArtifactBytes;
  verify: (artifact: ArtifactRef) => Promise<unknown>;
}
export const topologyDependencies: TopologyDependencies = {
  cameraInputs: (caseId, a) => resolveF5CameraInputs(caseId, { authorityType: a.authorityType, cameraAdmissionId: a.admissionId, datasetId: a.datasetId }),
  receipt: spatialReceipt, derivations: listCaseDerivations, receipts: listCaseReceipts, report: spatialReport,
  output: spatialOutput, readJson: readSpatialJson, readBytes: readArtifactBytes, verify: verifyArtifact,
};
export function topologyBoundContext(caseId: string, id: string, bindingValue: unknown, context: TopologyContext): TopologyBinding {
  const binding = parseTopologyBinding(bindingValue), { freeze, descriptor } = context;
  forensicId(caseId); parseTopologyCameraAuthority(freeze.cameraAuthority);
  if (freeze.schema !== "forensic-spatial-topology-freeze/v1" || freeze.caseId !== caseId || freeze.experimentId !== binding.experimentId || descriptor.freeze.sha256 !== binding.freezeSha256 || TOPOLOGY_STAGE_ANALYZERS[binding.stage] !== id) topologyError("Topology request differs from its experiment, freeze, case or stage owner.");
  spatialSha(descriptor.trainingProjection.sha256);
  if (freeze.training.parameters.trainingSha256 !== descriptor.trainingProjection.sha256 || freeze.training.parameters.datasetSha256 !== freeze.cameraAuthority.datasetSha256) topologyError("Topology training projection differs from its capsule or admitted dataset.");
  if (!spatialSame(freeze.training.parameters.policy, TOPOLOGY_TRAINING_POLICY) || !spatialSame(freeze.trainingAttempts, TOPOLOGY_TRAINING_ATTEMPTS)) topologyError("Topology freeze changed the authorized fixed4096 recipe or three attempts.");
  return binding;
}
export async function topologyCameraContext(caseId: string, context: TopologyContext, deps = topologyDependencies): Promise<GeneratorCameraInputs> {
  const authority = parseTopologyCameraAuthority(context.freeze.cameraAuthority), camera = await deps.cameraInputs(caseId, authority);
  if (camera.authorityType !== authority.authorityType || !spatialSame(camera.authority, { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }) || camera.dataset.caseId !== caseId || camera.dataset.trainingAuthorized !== false || camera.dataset.status !== "F5_ADMITTED") topologyError("Topology camera source differs from immutable admission; dataset training permission must remain false.");
  return camera;
}
export function topologyReceipt(receiptId: string, caseId: string, stage: TopologyStage, binding: TopologyBinding, deps = topologyDependencies) {
  const source = deps.receipt(receiptId, caseId, TOPOLOGY_STAGE_ANALYZERS[stage]);
  const prior = parseTopologyBinding(source.spec.parameters.topology);
  if (source.receipt.specSha256 !== source.spec.specSha256 || !spatialSame(source.receipt.analyzer, source.spec.analyzer) || source.receipt.environmentSha256 !== source.spec.analyzer.environmentSha256 || prior.experimentId !== binding.experimentId || prior.freezeSha256 !== binding.freezeSha256 || prior.arm !== binding.arm || prior.controlPrefixSha256 !== binding.controlPrefixSha256 || prior.stage !== stage || prior.repeatIndex !== binding.repeatIndex || stage !== "train" && prior.checkpoint !== binding.checkpoint) topologyError("Topology source receipt has different authority, arm, repeat or checkpoint.");
  return source;
}
export function topologyBinary(receipt: ForensicReceipt, name: string, deps = topologyDependencies): Derivation {
  const { spec } = deps.receipt(receipt.id, receipt.caseId);
  return deps.output(spec, receipt.attemptId, receipt.outputs, name);
}
function displayInput(camera: GeneratorCameraInputs, frameId: string, role: string, deps: TopologyDependencies): Omit<ExperimentSpec["inputs"][number], "ordinal"> {
  const frame = camera.dataset.frames.find(f => f.frameId === frameId) ?? topologyError("Topology view is outside the admitted dataset.");
  const identity = frame.sourceIdentity;
  const matches = deps.derivations(camera.dataset.caseId).filter(d => d.output.id === identity.displayArtifactId && d.output.sha256 === identity.displaySha256 && d.output.role === "display-proxy" && d.evidenceId === identity.sourceEvidenceId);
  if (matches.length !== 1) topologyError("Topology display bytes differ from exact admitted native-frame lineage.");
  const admitted = camera.admission.frames.find(f => f.sourceIdentity.id === frameId);
  if (!admitted || !spatialSame(admitted.display, matches[0].output)) topologyError("Topology display artifact differs from the camera admission.");
  return { artifact: matches[0].output, evidenceId: matches[0].evidenceId, role };
}
export interface ResolveTopologyInputRequest { readonly caseId: string; readonly analyzerId: TopologyAnalyzer; readonly sourceReceiptIds: readonly string[]; readonly policy: unknown; readonly binding: unknown; readonly context: TopologyContext }
/** Resolve computational grants, never F4 ancestry. The pinned training JSON is
 * supplied separately by the capsule; only the seven TRAIN images enter inputs. */
export async function resolveTopologyInputs(request: ResolveTopologyInputRequest, deps = topologyDependencies): Promise<{ inputs: ExperimentSpec["inputs"][number][]; parameters: ForensicJsonObject }> {
  const { caseId, analyzerId: id, sourceReceiptIds: sourceIds, context } = request;
  const binding = topologyBoundContext(caseId, id, request.binding, context), camera = await topologyCameraContext(caseId, context, deps);
  await verifyTopologyControlPrefix(caseId, binding, context, deps);
  const policy = parseSpatialParameters(id, request.policy), { freeze } = context;
  if (!Array.isArray(sourceIds) || sourceIds.length !== (binding.stage === "train" ? 0 : 1) || new Set(sourceIds).size !== sourceIds.length) topologyError("Topology requires exactly its declared upstream receipt count.");
  const inputs: ExperimentSpec["inputs"][number][] = [], parameters: ForensicJsonObject = { policy, datasetSha256: camera.dataset.datasetSha256, topology: binding as unknown as ForensicJsonObject };
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => {
    parseArtifactRef(artifact); forensicId(evidenceId);
    const existing = inputs.find(i => i.artifact.id === artifact.id);
    if (existing && (!spatialSame(existing.artifact, artifact) || existing.evidenceId !== evidenceId || existing.role !== role)) topologyError("Topology artifact has conflicting computational roles.");
    if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length });
  };
  if (binding.stage === "train") {
    if (!spatialSame(policy, topologyTrainingPolicy())) topologyError("Topology training changed the frozen fixed4096 recipe.");
    for (const frame of camera.dataset.frames.filter(f => f.split === "train")) { const input = displayInput(camera, frame.frameId, "spatial-train-image", deps); add(input.artifact, input.evidenceId, input.role); }
    if (inputs.length !== 7 || !spatialSame(topologyWireInputs(inputs), freeze.training.inputs)) topologyError("Topology training grants must equal the seven frozen TRAIN images only.");
    Object.assign(parameters, { trainingSha256: context.descriptor.trainingProjection.sha256 });
  } else {
    const predecessor: TopologyStage = binding.stage === "render" ? "train" : binding.stage === "evaluate" ? "render" : "evaluate";
    const source = topologyReceipt(sourceIds[0], caseId, predecessor, binding, deps);
    const { validateTopologyOutputs, parseTopologyRender, parseTopologyEvaluation } = await import("./topology-results");
    await validateTopologyOutputs(source.spec, source.receipt.attemptId, source.receipt.outputs, context, deps);
    const report = async (name: string, role: string) => { const r = await deps.report(source.receipt, name); add(r.output, r.evidenceId, role); return r; };
    if (binding.stage === "render") {
      const renderPolicy = policy as unknown as SpatialRenderPolicy;
      if (!["held-out", "validation"].includes(renderPolicy.mode) || !freeze.renderPolicies.some(p => spatialSame(p, policy))) topologyError("Topology render must select the complete frozen held-out or validation policy.");
      const selected = await report(`state-${String(binding.checkpoint).padStart(6, "0")}.json`, "spatial-gaussian-state"), state = parseGaussianState(selected.value);
      if (state.iteration !== binding.checkpoint || state.count !== 4096 || state.datasetSha256 !== camera.dataset.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256) topologyError("Topology state is not the explicitly selected trajectory checkpoint and count.");
      const binary = topologyBinary(source.receipt, state.tensors.basename, deps);
      if (binary.output.sha256 !== state.tensors.sha256 || binary.output.byteLength !== state.tensors.byteLength) topologyError("Topology checkpoint tensors differ from their sealed state.");
      add(binary.output, binary.evidenceId, "spatial-gaussian-tensors");
      const views = renderPolicy.frameIds.map(frameId => {
        const frame = camera.dataset.frames.find(f => f.frameId === frameId && f.split === renderPolicy.mode) ?? topologyError("Topology render changed admitted split membership.");
        return { frameId, width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: frame.camera, split: frame.split };
      });
      if (!spatialSame(views, freeze.renderViews[renderPolicy.mode as "held-out" | "validation"])) topologyError("Topology render projection differs from frozen generator cameras.");
      Object.assign(parameters, { stateSha256: selected.output.sha256, views });
    } else if (binding.stage === "evaluate") {
      if (!spatialSame(policy, freeze.evaluationPolicy)) topologyError("Topology evaluation changed frozen numerical policy.");
      const selected = await report("render.json", "spatial-render"), render = parseTopologyRender(selected.value, freeze.cameraAuthority);
      const targets = render.views.map(view => {
        const frame = camera.dataset.frames.find(f => f.frameId === view.frameId && f.split === view.split) ?? topologyError("Topology evaluation target is outside admitted membership.");
        const target = displayInput(camera, frame.frameId, "spatial-eval-target", deps); add(target.artifact, target.evidenceId, target.role);
        for (const [blob, role] of [[view.rgb, "spatial-prediction"], [view.layers, "spatial-render-layers"]] as const) {
          const binary = topologyBinary(source.receipt, blob.basename, deps);
          if (binary.output.sha256 !== blob.sha256 || binary.output.byteLength !== blob.byteLength) topologyError("Topology evaluation prediction differs from its render receipt.");
          add(binary.output, binary.evidenceId, role);
        }
        return { frameId: frame.frameId, targetSha256: target.artifact.sha256, masks: frame.masks };
      });
      if (!spatialSame(targets, freeze.evaluationTargets[render.policy.mode as "held-out" | "validation"])) topologyError("Topology target bytes differ from the frozen evaluation projection.");
      Object.assign(parameters, { renderSha256: selected.output.sha256, targets, datasetCounts: { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 } });
    } else {
      if (!spatialSame(policy, freeze.consistencyPolicy)) topologyError("Topology consistency changed frozen descriptive policy.");
      const selected = await report("evaluation.json", "spatial-evaluation"), evaluation = parseTopologyEvaluation(selected.value, freeze.cameraAuthority);
      if (evaluation.views.length !== 4 || evaluation.views.some(v => v.split !== "held-out")) topologyError("Topology consistency requires its four held-out views at one checkpoint.");
      for (const view of evaluation.views) { const binary = topologyBinary(source.receipt, view.localization.basename, deps); if (binary.output.sha256 !== view.localization.sha256 || binary.output.byteLength !== view.localization.byteLength) topologyError("Topology localization differs from its evaluation."); add(binary.output, binary.evidenceId, "spatial-localization"); }
      Object.assign(parameters, { evaluationSha256s: [selected.output.sha256] });
    }
  }
  for (const input of inputs) await deps.verify(input.artifact);
  return { inputs, parameters };
}
/** Recover actual receipt IDs through whole artifact identity. Equal content
 * hashes from independent repeats do not establish interchangeable ancestry. */
export function topologySourceReceiptIds(spec: ExperimentSpec, deps = topologyDependencies): string[] {
  const binding = parseTopologyBinding(spec.parameters.topology);
  if (binding.stage === "train") return [];
  const role = binding.stage === "render" ? "spatial-gaussian-state" : binding.stage === "evaluate" ? "spatial-render" : "spatial-evaluation";
  const inputs = spec.inputs.filter(i => i.role === role);
  if (inputs.length !== 1) topologyError("Topology stage requires one exact predecessor artifact.");
  const parents = deps.receipts(spec.caseId).filter(r => r.completion === "complete" && r.outputs.some(a => spatialSame(a, inputs[0].artifact)));
  if (parents.length !== 1) topologyError("Topology predecessor artifact is not owned by one complete receipt.");
  const source = parents[0], derived = deps.derivations(spec.caseId).filter(d => d.attemptId === source.attemptId && d.experimentId === source.experimentId && d.evidenceId === inputs[0].evidenceId && spatialSame(d.output, inputs[0].artifact));
  if (derived.length !== 1) topologyError("Topology predecessor artifact lacks exact adopted derivation lineage.");
  return [source.id];
}

export async function revalidateTopologyInputs(spec: ExperimentSpec, context: TopologyContext, deps = topologyDependencies): Promise<void> {
  const binding = topologyBoundContext(spec.caseId, spec.analyzer.id, spec.parameters.topology, context);
  if ("qualification" in spec || "qualificationAmendment" in spec || "d3" in spec.parameters || "capacity" in spec.parameters || Object.keys(spec.parameters).some(k => k.startsWith("d1c"))) topologyError("Topology cannot borrow historical qualification authority.");
  const resolved = await resolveTopologyInputs({ caseId: spec.caseId, analyzerId: TOPOLOGY_STAGE_ANALYZERS[binding.stage], sourceReceiptIds: topologySourceReceiptIds(spec, deps), policy: spec.parameters.policy, binding, context }, deps);
  if (!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)) topologyError("Topology sealed inputs or parameters differ from exact admitted lineage.");
}

/** An adaptive request cannot supply its own pre-event expectation. Resolve the
 * one sealed fixed-control report through full receipt and artifact identity. */
export async function verifyTopologyControlPrefix(caseId: string, binding: TopologyBinding, context: TopologyContext, deps = topologyDependencies): Promise<void> {
  if (binding.arm === "fixed") return;
  const controls = deps.receipts(caseId).filter(receipt => {
    if (receipt.completion !== "complete" || receipt.analyzer.id !== "gaussian-train") return false;
    const source = deps.receipt(receipt.id, caseId, "gaussian-train");
    if (source.spec.parameters.topology === undefined) return false;
    const b = parseTopologyBinding(source.spec.parameters.topology);
    return b.experimentId === binding.experimentId && b.freezeSha256 === binding.freezeSha256 && b.arm === "fixed" && b.repeatIndex === 0 && b.stage === "train";
  });
  if (controls.length !== 1) topologyError("Adaptive topology requires one complete adopted fixed control prefix.");
  const source = deps.receipt(controls[0].id, caseId, "gaussian-train");
  const { validateTopologyExecutionAuthority } = await import("./topology-admission-server");
  if (source.receipt.execution.serviceStatus !== "succeeded") topologyError("Fixed control service did not succeed.");
  const service = spatialRecord(source.receipt.execution.service) as ForensicJsonObject;
  const admitted = validateTopologyExecutionAuthority(service, source.spec, topologyWireInputs(source.spec.inputs));
  if (!admitted || !spatialSame(admitted.descriptor, context.descriptor) || !spatialSame(admitted.freeze, context.freeze) || !spatialSame(admitted.admission, context.admission) || !spatialSame(source.receipt.analyzer, source.spec.analyzer) || source.receipt.specSha256 !== source.spec.specSha256) topologyError("Fixed control prefix comes from another execution authority.");
  const { validateTopologyOutputs } = await import("./topology-results");
  await validateTopologyOutputs(source.spec, source.receipt.attemptId, source.receipt.outputs, context, deps);
  const report = await deps.report(source.receipt, "topology-training.json");
  const value = spatialRecord(report.value); spatialSha(value.controlPrefixSha256);
  if (value.controlPrefixSha256 !== binding.controlPrefixSha256) topologyError("Adaptive topology expected prefix differs from the adopted fixed-control report.");
}
