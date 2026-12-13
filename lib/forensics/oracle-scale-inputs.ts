import "server-only";
import { ForensicError, forensicId, parseArtifactRef, type ArtifactRef, type Derivation, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { resolveF5CameraInputs, type GeneratorCameraInputs } from "./camera-inputs";
import { listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { parseSpatialParameters, type SpatialRenderPolicy } from "./spatial-parameters";
import { parseGaussianState, spatialRecord, spatialSha, spatialUuid } from "./spatial-types";
import { readSpatialJson, spatialOutput, spatialReceipt, spatialReport, spatialSame } from "./spatial-read-server";

export type OracleScaleStage = "preflight" | "train" | "render" | "evaluate" | "consistency";
export type OracleScaleAnalyzer = "oracle-scale-validate" | "gaussian-train" | "spatial-render" | "spatial-evaluate" | "scene-consistency";
export type OracleScaleArm = "control" | "scale";
export interface OracleScaleBinding { readonly experimentId: string; readonly freezeSha256: string; readonly stage: OracleScaleStage; readonly arm: OracleScaleArm; readonly repeatIndex: 0 | 1; readonly checkpoint?: 1000 }
export const ORACLE_SCALE_STAGE_ANALYZERS: Readonly<Record<OracleScaleStage, OracleScaleAnalyzer>> = { preflight: "oracle-scale-validate", train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" };
export const ORACLE_SCALE_PREFLIGHT_ATTEMPTS = [{ arm: "scale", repeatIndex: 0 }, { arm: "scale", repeatIndex: 1 }] as const;
export const ORACLE_SCALE_TRAINING_ATTEMPTS = [{ arm: "control", repeatIndex: 0 }, { arm: "scale", repeatIndex: 0 }, { arm: "scale", repeatIndex: 1 }] as const;
export const ORACLE_SCALE_TRAINING_POLICY = { version: "gaussian-train-policy/v1", seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: "disabled-v1" } as const;
export function oracleScaleTrainingPolicy() { return { ...ORACLE_SCALE_TRAINING_POLICY }; }
export function oracleScaleError(message: string): never { throw new ForensicError(message, 409, "oracle-scale-authority"); }
export function parseOracleScaleBinding(value: unknown): OracleScaleBinding {
  const raw = spatialRecord(value), initial = raw.stage === "train" || raw.stage === "preflight";
  const r = spatialRecord(value, ["experimentId", "freezeSha256", "stage", "arm", "repeatIndex", ...(initial ? [] : ["checkpoint"])]);
  spatialUuid(r.experimentId); spatialSha(r.freezeSha256);
  if (typeof r.stage !== "string" || !Object.hasOwn(ORACLE_SCALE_STAGE_ANALYZERS, r.stage) || ![0, 1].includes(r.repeatIndex as number) || Object.is(r.repeatIndex, -0)) oracleScaleError("Unsupported oracle initialization stage or repeat.");
  const attempts = r.stage === "preflight" ? ORACLE_SCALE_PREFLIGHT_ATTEMPTS : ORACLE_SCALE_TRAINING_ATTEMPTS;
  if (!attempts.some(a => a.arm === r.arm && a.repeatIndex === r.repeatIndex)) oracleScaleError("Oracle initialization arm or repeat is outside the frozen attempts.");
  if (!initial && r.checkpoint !== 1000) oracleScaleError("Oracle initialization descendants require the explicit final checkpoint1000.");
  return structuredClone(value) as OracleScaleBinding;
}

export interface OracleScaleCameraAuthority { readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly admissionId: string; readonly admissionSha256: string; readonly datasetId: string; readonly datasetSha256: string }
export interface OracleScaleFilePin { readonly path: string; readonly sha256: string; readonly byteLength: number }
export interface OracleScaleWireInput { readonly evidenceId: string; readonly artifactId: string; readonly sha256: string; readonly byteLength: number; readonly storage: string; readonly role: string; readonly ordinal: number }
export interface OracleScaleContext {
  readonly admission: ForensicJsonObject;
  readonly descriptor: { readonly trainingProjection: OracleScaleFilePin; readonly freeze: OracleScaleFilePin; readonly oracle: OracleScaleFilePin; readonly diagnosticExtension: OracleScaleFilePin; readonly stageProjection: OracleScaleFilePin; readonly geometryProjection: OracleScaleFilePin };
  readonly freeze: {
    readonly schema: "forensic-spatial-oracle-scale-freeze/v1"; readonly experimentId: string; readonly executionGenerationId: string; readonly caseId: string;
    readonly design: { readonly designId: string; readonly designSha256: string; readonly reportSha256: string };
    readonly trainingAttempts: readonly { readonly arm: OracleScaleArm; readonly repeatIndex: 0 | 1 }[];
    readonly cameraAuthority: OracleScaleCameraAuthority;
    readonly geometryAuthority: { readonly authorityType: "ORACLE_SYNTHETIC_DIAGNOSTIC"; readonly qualificationId: string; readonly fixtureId: string; readonly sceneSha256: string; readonly projectionSha256: string; readonly projectionByteLength: number };
    readonly preflightAttempts: readonly { readonly arm: OracleScaleArm; readonly repeatIndex: 0 | 1 }[];
    readonly training: { readonly inputs: readonly OracleScaleWireInput[]; readonly parameters: ForensicJsonObject };
    readonly renderPolicies: readonly ForensicJsonObject[];
    readonly renderViews: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationTargets: Readonly<Record<"held-out" | "validation", readonly ForensicJsonObject[]>>;
    readonly evaluationPolicy: ForensicJsonObject; readonly consistencyPolicy: ForensicJsonObject;
    readonly science: ForensicJsonObject; readonly buildManifest: ForensicJsonObject;
  };
}

export function parseOracleScaleCameraAuthority(value: unknown): OracleScaleCameraAuthority {
  const r = spatialRecord(value, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"]);
  if (r.authorityType !== "GENERATOR_GROUND_TRUTH") oracleScaleError("OracleScale requires explicit generator ground-truth camera authority.");
  spatialUuid(r.admissionId); spatialUuid(r.datasetId); spatialSha(r.admissionSha256); spatialSha(r.datasetSha256);
  return structuredClone(value) as OracleScaleCameraAuthority;
}
export interface OracleScaleDependencies {
  cameraInputs: (caseId: string, authority: OracleScaleCameraAuthority) => Promise<GeneratorCameraInputs>;
  receipt: typeof spatialReceipt;
  derivations: (caseId: string) => readonly Derivation[];
  receipts: (caseId: string) => readonly ForensicReceipt[];
  report: typeof spatialReport;
  output: typeof spatialOutput;
  readJson: typeof readSpatialJson;
  readBytes: typeof readArtifactBytes;
  verify: (artifact: ArtifactRef) => Promise<unknown>;
}
export const oracleScaleDependencies: OracleScaleDependencies = {
  cameraInputs: (caseId, a) => resolveF5CameraInputs(caseId, { authorityType: a.authorityType, cameraAdmissionId: a.admissionId, datasetId: a.datasetId }),
  receipt: spatialReceipt, derivations: listCaseDerivations, receipts: listCaseReceipts, report: spatialReport,
  output: spatialOutput, readJson: readSpatialJson, readBytes: readArtifactBytes, verify: verifyArtifact,
};
export function oracleScaleBoundContext(caseId: string, id: string, bindingValue: unknown, context: OracleScaleContext): OracleScaleBinding {
  const binding = parseOracleScaleBinding(bindingValue), { freeze, descriptor } = context;
  forensicId(caseId); parseOracleScaleCameraAuthority(freeze.cameraAuthority);
  if (freeze.schema !== "forensic-spatial-oracle-scale-freeze/v1" || freeze.caseId !== caseId || freeze.experimentId !== binding.experimentId || descriptor.freeze.sha256 !== binding.freezeSha256 || ORACLE_SCALE_STAGE_ANALYZERS[binding.stage] !== id) oracleScaleError("OracleScale request differs from its experiment, freeze, case or stage owner.");
  spatialSha(descriptor.trainingProjection.sha256);
  if (freeze.training.parameters.trainingSha256 !== descriptor.trainingProjection.sha256 || freeze.training.parameters.datasetSha256 !== freeze.cameraAuthority.datasetSha256) oracleScaleError("OracleScale training projection differs from its capsule or admitted dataset.");
  if (!spatialSame(freeze.training.parameters.policy, ORACLE_SCALE_TRAINING_POLICY) || !spatialSame(freeze.trainingAttempts, ORACLE_SCALE_TRAINING_ATTEMPTS)) oracleScaleError("OracleScale freeze changed the authorized fixed4096 recipe or three attempts.");
  return binding;
}
export async function oracleScaleCameraContext(caseId: string, context: OracleScaleContext, deps = oracleScaleDependencies): Promise<GeneratorCameraInputs> {
  const authority = parseOracleScaleCameraAuthority(context.freeze.cameraAuthority), camera = await deps.cameraInputs(caseId, authority);
  if (camera.authorityType !== authority.authorityType || !spatialSame(camera.authority, { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }) || camera.dataset.caseId !== caseId || camera.dataset.trainingAuthorized !== false || camera.dataset.status !== "F5_ADMITTED") oracleScaleError("OracleScale camera source differs from immutable admission; dataset training permission must remain false.");
  const geometry = context.freeze.geometryAuthority;
  if (camera.admission.sourceKind !== "controlled-synthetic" || camera.admission.qualificationId !== geometry.qualificationId || camera.admission.fixtureId !== geometry.fixtureId || camera.admission.evidence.scene.sha256 !== geometry.sceneSha256 || context.descriptor.geometryProjection.sha256 !== geometry.projectionSha256 || context.descriptor.geometryProjection.byteLength !== geometry.projectionByteLength) oracleScaleError("Privileged initialization requires the exact qualified synthetic scene and geometry projection.");
  return camera;
}
export function oracleScaleReceipt(receiptId: string, caseId: string, stage: OracleScaleStage, binding: OracleScaleBinding, deps = oracleScaleDependencies) {
  const source = deps.receipt(receiptId, caseId, ORACLE_SCALE_STAGE_ANALYZERS[stage]);
  const prior = parseOracleScaleBinding(source.spec.parameters.oracleScale);
  if (source.receipt.specSha256 !== source.spec.specSha256 || !spatialSame(source.receipt.analyzer, source.spec.analyzer) || source.receipt.environmentSha256 !== source.spec.analyzer.environmentSha256 || prior.experimentId !== binding.experimentId || prior.freezeSha256 !== binding.freezeSha256 || prior.arm !== binding.arm || prior.stage !== stage || prior.repeatIndex !== binding.repeatIndex || stage !== "train" && prior.checkpoint !== binding.checkpoint) oracleScaleError("OracleScale source receipt has different authority, arm, repeat or checkpoint.");
  const service = spatialRecord(source.receipt.execution.service) as ForensicJsonObject;
  const sealed = parseOracleScaleBinding(service.oracleScaleBinding);
  if (source.receipt.execution.serviceStatus !== "succeeded" || !spatialSame(sealed, prior) || (service.oracleScaleAdmission as ForensicJsonObject)?.oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || (service.oracleScaleAdmission as ForensicJsonObject)?.productionInitializationEligible !== false || Object.keys(service).some(k => k === "sceneExecutionAdmission" || k.startsWith("topology") || k.startsWith("capacity") || k.startsWith("d3") || k.startsWith("d1c") || k.startsWith("oracleInit"))) oracleScaleError("Oracle parent lost its sole privileged execution authority.");
  return source;
}
export function oracleScaleBinary(receipt: ForensicReceipt, name: string, deps = oracleScaleDependencies): Derivation {
  const { spec } = deps.receipt(receipt.id, receipt.caseId);
  return deps.output(spec, receipt.attemptId, receipt.outputs, name);
}
function displayInput(camera: GeneratorCameraInputs, frameId: string, role: string, deps: OracleScaleDependencies): Omit<ExperimentSpec["inputs"][number], "ordinal"> {
  const frame = camera.dataset.frames.find(f => f.frameId === frameId) ?? oracleScaleError("OracleScale view is outside the admitted dataset.");
  const identity = frame.sourceIdentity;
  const matches = deps.derivations(camera.dataset.caseId).filter(d => d.output.id === identity.displayArtifactId && d.output.sha256 === identity.displaySha256 && d.output.role === "display-proxy" && d.evidenceId === identity.sourceEvidenceId);
  if (matches.length !== 1) oracleScaleError("OracleScale display bytes differ from exact admitted native-frame lineage.");
  const admitted = camera.admission.frames.find(f => f.sourceIdentity.id === frameId);
  if (!admitted || !spatialSame(admitted.display, matches[0].output)) oracleScaleError("OracleScale display artifact differs from the camera admission.");
  return { artifact: matches[0].output, evidenceId: matches[0].evidenceId, role };
}
export interface ResolveOracleScaleInputRequest { readonly caseId: string; readonly analyzerId: OracleScaleAnalyzer; readonly sourceReceiptIds: readonly string[]; readonly policy: unknown; readonly binding: unknown; readonly context: OracleScaleContext }
/** Resolve computational grants, never F4 ancestry. The pinned training JSON is
 * supplied separately by the capsule; only the seven TRAIN images enter inputs. */
export async function resolveOracleScaleInputs(request: ResolveOracleScaleInputRequest, deps = oracleScaleDependencies): Promise<{ inputs: ExperimentSpec["inputs"][number][]; parameters: ForensicJsonObject }> {
  const { caseId, analyzerId: id, sourceReceiptIds: sourceIds, context } = request;
  const binding = oracleScaleBoundContext(caseId, id, request.binding, context), camera = await oracleScaleCameraContext(caseId, context, deps);
  const policy = parseSpatialParameters(id === "oracle-scale-validate" ? "gaussian-train" : id, request.policy), { freeze } = context;
  if (!Array.isArray(sourceIds) || sourceIds.length !== (["train", "preflight"].includes(binding.stage) ? 0 : 1) || new Set(sourceIds).size !== sourceIds.length) oracleScaleError("OracleScale requires exactly its declared upstream receipt count.");
  const inputs: ExperimentSpec["inputs"][number][] = [], parameters: ForensicJsonObject = { policy, datasetSha256: camera.dataset.datasetSha256, oracleScale: binding as unknown as ForensicJsonObject };
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => {
    parseArtifactRef(artifact); forensicId(evidenceId);
    const existing = inputs.find(i => i.artifact.id === artifact.id);
    if (existing && (!spatialSame(existing.artifact, artifact) || existing.evidenceId !== evidenceId || existing.role !== role)) oracleScaleError("OracleScale artifact has conflicting computational roles.");
    if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length });
  };
  if (binding.stage === "train" || binding.stage === "preflight") {
    if (!spatialSame(policy, oracleScaleTrainingPolicy())) oracleScaleError("OracleScale training changed the frozen fixed4096 recipe.");
    for (const frame of camera.dataset.frames.filter(f => f.split === "train")) { const input = displayInput(camera, frame.frameId, "spatial-train-image", deps); add(input.artifact, input.evidenceId, input.role); }
    if (inputs.length !== 7 || !spatialSame(oracleScaleWireInputs(inputs), freeze.training.inputs)) oracleScaleError("OracleScale training grants must equal the seven frozen TRAIN images only.");
    Object.assign(parameters, { trainingSha256: context.descriptor.trainingProjection.sha256 });
    if (binding.stage === "train") await oracleScalePreflightEvidence(caseId, context, deps);
  } else {
    const predecessor: OracleScaleStage = binding.stage === "render" ? "train" : binding.stage === "evaluate" ? "render" : "evaluate";
    const source = oracleScaleReceipt(sourceIds[0], caseId, predecessor, binding, deps);
    assertOracleParentContext(source.receipt, context);
    const { validateOracleScaleOutputs, parseOracleScaleRender, parseOracleScaleEvaluation } = await import("./oracle-scale-results");
    await validateOracleScaleOutputs(source.spec, source.receipt.attemptId, source.receipt.outputs, context, deps);
    const report = async (name: string, role: string) => { const r = await deps.report(source.receipt, name); add(r.output, r.evidenceId, role); return r; };
    if (binding.stage === "render") {
      const renderPolicy = policy as unknown as SpatialRenderPolicy;
      if (!["held-out", "validation"].includes(renderPolicy.mode) || !freeze.renderPolicies.some(p => spatialSame(p, policy))) oracleScaleError("OracleScale render must select the complete frozen held-out or validation policy.");
      const selected = await report(`state-${String(binding.checkpoint).padStart(6, "0")}.json`, "spatial-gaussian-state"), state = parseGaussianState(selected.value);
      if (state.iteration !== binding.checkpoint || state.count !== 4096 || state.datasetSha256 !== camera.dataset.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256) oracleScaleError("OracleScale state is not the explicitly selected trajectory checkpoint and count.");
      const binary = oracleScaleBinary(source.receipt, state.tensors.basename, deps);
      if (binary.output.sha256 !== state.tensors.sha256 || binary.output.byteLength !== state.tensors.byteLength) oracleScaleError("OracleScale checkpoint tensors differ from their sealed state.");
      add(binary.output, binary.evidenceId, "spatial-gaussian-tensors");
      const views = renderPolicy.frameIds.map(frameId => {
        const frame = camera.dataset.frames.find(f => f.frameId === frameId && f.split === renderPolicy.mode) ?? oracleScaleError("OracleScale render changed admitted split membership.");
        return { frameId, width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: frame.camera, split: frame.split };
      });
      if (!spatialSame(views, freeze.renderViews[renderPolicy.mode as "held-out" | "validation"])) oracleScaleError("OracleScale render projection differs from frozen generator cameras.");
      Object.assign(parameters, { stateSha256: selected.output.sha256, views });
    } else if (binding.stage === "evaluate") {
      if (!spatialSame(policy, freeze.evaluationPolicy)) oracleScaleError("OracleScale evaluation changed frozen numerical policy.");
      const selected = await report("render.json", "spatial-render"), render = parseOracleScaleRender(selected.value, freeze.cameraAuthority);
      const targets = render.views.map(view => {
        const frame = camera.dataset.frames.find(f => f.frameId === view.frameId && f.split === view.split) ?? oracleScaleError("OracleScale evaluation target is outside admitted membership.");
        const target = displayInput(camera, frame.frameId, "spatial-eval-target", deps); add(target.artifact, target.evidenceId, target.role);
        for (const [blob, role] of [[view.rgb, "spatial-prediction"], [view.layers, "spatial-render-layers"]] as const) {
          const binary = oracleScaleBinary(source.receipt, blob.basename, deps);
          if (binary.output.sha256 !== blob.sha256 || binary.output.byteLength !== blob.byteLength) oracleScaleError("OracleScale evaluation prediction differs from its render receipt.");
          add(binary.output, binary.evidenceId, role);
        }
        return { frameId: frame.frameId, targetSha256: target.artifact.sha256, masks: frame.masks };
      });
      if (!spatialSame(targets, freeze.evaluationTargets[render.policy.mode as "held-out" | "validation"])) oracleScaleError("OracleScale target bytes differ from the frozen evaluation projection.");
      Object.assign(parameters, { renderSha256: selected.output.sha256, targets, datasetCounts: { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 } });
    } else {
      if (!spatialSame(policy, freeze.consistencyPolicy)) oracleScaleError("OracleScale consistency changed frozen descriptive policy.");
      const selected = await report("evaluation.json", "spatial-evaluation"), evaluation = parseOracleScaleEvaluation(selected.value, freeze.cameraAuthority);
      if (evaluation.views.length !== 4 || evaluation.views.some(v => v.split !== "held-out")) oracleScaleError("OracleScale consistency requires its four held-out views at one checkpoint.");
      for (const view of evaluation.views) { const binary = oracleScaleBinary(source.receipt, view.localization.basename, deps); if (binary.output.sha256 !== view.localization.sha256 || binary.output.byteLength !== view.localization.byteLength) oracleScaleError("OracleScale localization differs from its evaluation."); add(binary.output, binary.evidenceId, "spatial-localization"); }
      Object.assign(parameters, { evaluationSha256s: [selected.output.sha256] });
    }
  }
  for (const input of inputs) await deps.verify(input.artifact);
  return { inputs, parameters };
}
/** Recover actual receipt IDs through whole artifact identity. Equal content
 * hashes from independent repeats do not establish interchangeable ancestry. */
export function oracleScaleSourceReceiptIds(spec: ExperimentSpec, deps = oracleScaleDependencies): string[] {
  const binding = parseOracleScaleBinding(spec.parameters.oracleScale);
  if (binding.stage === "train" || binding.stage === "preflight") return [];
  const role = binding.stage === "render" ? "spatial-gaussian-state" : binding.stage === "evaluate" ? "spatial-render" : "spatial-evaluation";
  const inputs = spec.inputs.filter(i => i.role === role);
  if (inputs.length !== 1) oracleScaleError("OracleScale stage requires one exact predecessor artifact.");
  const parents = deps.receipts(spec.caseId).filter(r => r.completion === "complete" && r.outputs.some(a => spatialSame(a, inputs[0].artifact)));
  if (parents.length !== 1) oracleScaleError("OracleScale predecessor artifact is not owned by one complete receipt.");
  const source = parents[0], derived = deps.derivations(spec.caseId).filter(d => d.attemptId === source.attemptId && d.experimentId === source.experimentId && d.evidenceId === inputs[0].evidenceId && spatialSame(d.output, inputs[0].artifact));
  if (derived.length !== 1) oracleScaleError("OracleScale predecessor artifact lacks exact adopted derivation lineage.");
  return [source.id];
}

export async function revalidateOracleScaleInputs(spec: ExperimentSpec, context: OracleScaleContext, deps = oracleScaleDependencies): Promise<void> {
  const binding = oracleScaleBoundContext(spec.caseId, spec.analyzer.id, spec.parameters.oracleScale, context);
  if ("qualification" in spec || "qualificationAmendment" in spec || "topology" in spec.parameters || "d3" in spec.parameters || "capacity" in spec.parameters || "oracleInit" in spec.parameters || Object.keys(spec.parameters).some(k => k.startsWith("d1c"))) oracleScaleError("OracleScale cannot borrow historical qualification authority.");
  const resolved = await resolveOracleScaleInputs({ caseId: spec.caseId, analyzerId: ORACLE_SCALE_STAGE_ANALYZERS[binding.stage], sourceReceiptIds: oracleScaleSourceReceiptIds(spec, deps), policy: spec.parameters.policy, binding, context }, deps);
  if (!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)) oracleScaleError("OracleScale sealed inputs or parameters differ from exact admitted lineage.");
}


export function oracleScaleWireInputs(inputs: ExperimentSpec["inputs"]): OracleScaleWireInput[] { return inputs.map(i => ({ evidenceId: i.evidenceId, artifactId: i.artifact.id, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength, storage: i.artifact.storage, role: i.role, ordinal: i.ordinal })); }

/** Privileged products never become ordinary initialization or analysis parents,
 * even when an intermediate derived receipt omits their diagnostic label. */
export function assertNoOracleScaleParents(caseId: string, sourceReceiptIds: readonly string[] = [], inputs: readonly { artifact: { id: string } }[] = [], deps: Pick<OracleScaleDependencies, "receipts"> = oracleScaleDependencies): void {
  const receipts = deps.receipts(caseId), byArtifact = new Map<string, string[]>();
  for (const receipt of receipts) for (const output of receipt.outputs) byArtifact.set(output.id, [...(byArtifact.get(output.id) ?? []), receipt.id]);
  const queue = [...sourceReceiptIds, ...inputs.flatMap(i => byArtifact.get(i.artifact.id) ?? [])], seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!; if (seen.has(id)) continue; seen.add(id);
    const known = receipts.find(r => r.id === id);
    // Unknown IDs belong to the existing analyzer-specific source resolver.
    // This guard inspects retained ancestry; it does not replace that resolver.
    if (!known) continue;
    const service = known.execution.service;
    if (Object.keys(known.execution).some(k => k.startsWith("oracleScale")) || service && typeof service === "object" && !Array.isArray(service) && Object.keys(service).some(k => k.startsWith("oracleScale"))) oracleScaleError("An ordinary analysis cannot reuse privileged oracle initialization lineage.");
    // Receipt inputs are the sealed ancestry itself. Do not reinterpret legacy
    // receipts through a current spatial analyzer or require another authority.
    for (const input of known.inputs ?? []) queue.push(...(byArtifact.get(input.id) ?? []));
  }
}

export async function oracleScalePreflightEvidence(caseId: string, context: OracleScaleContext, deps = oracleScaleDependencies) {
  const rows = deps.receipts(caseId).filter(r => r.analyzer.id === "oracle-scale-validate" && r.completion === "complete");
  const reports: { attemptId: string; basename: string; sha256: string; byteLength: number }[] = [];
  let scientificSha256: string | undefined;
  for (const repeatIndex of [0, 1] as const) {
    const found = rows.filter(r => { const { spec } = deps.receipt(r.id, caseId); const b = spec.parameters.oracleScale as unknown as OracleScaleBinding | undefined; return b?.experimentId === context.freeze.experimentId && b.freezeSha256 === context.descriptor.freeze.sha256 && b.stage === "preflight" && b.arm === "scale" && b.repeatIndex === repeatIndex; });
    if (found.length !== 1) oracleScaleError("Oracle training requires exactly two complete adopted CPU preflights.");
    const receipt = found[0], { spec } = deps.receipt(receipt.id, caseId);
    const b = parseOracleScaleBinding(spec.parameters.oracleScale);
    oracleScaleReceipt(receipt.id, caseId, "preflight", b, deps);
    assertOracleParentContext(receipt, context);
    const report = await deps.report(receipt, "oracle-scale-preflight.json"), r = spatialRecord(report.value);
    if (r.schema !== "forensic-spatial-oracle-scale-preflight/v1" || r.success !== true || r.oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || r.scientificQualification !== false || !spatialSame(r.cameraAuthority, context.freeze.cameraAuthority)) oracleScaleError("CPU preflight report lacks its exact privileged diagnostic identity.");
    const request = spatialRecord(r.request);
    if (!spatialSame(request, { action: "oracle-scale-validate", parameters: spec.parameters }) || r.trainingPerformed !== false || r.completeIterations !== 0) oracleScaleError("CPU initializer report changed its sealed request or performed training.");
    const initializer = spatialRecord(r.initialization); spatialSha(initializer.scientificSha256);
    if (r.initializationScientificSha256 !== initializer.scientificSha256) oracleScaleError("CPU initializer identity fields disagree.");
    if (scientificSha256 !== undefined && scientificSha256 !== initializer.scientificSha256) oracleScaleError("Two independent CPU initializer witnesses differ.");
    scientificSha256 = initializer.scientificSha256 as string;
    const record = spatialRecord(initializer.witness), witness = oracleScaleBinary(receipt, "oracle-scale-witness.json", deps);
    if (record.basename !== "oracle-scale-witness.json" || record.sha256 !== witness.output.sha256 || record.byteLength !== witness.output.byteLength) oracleScaleError("CPU report names a different initializer witness.");
    await deps.verify(witness.output); await deps.verify(report.output);
    reports.push({ attemptId: receipt.attemptId, basename: "oracle-scale-preflight.json", sha256: report.output.sha256, byteLength: report.output.byteLength });
  }
  return { scientificSha256: scientificSha256!, reports };
}

function assertOracleParentContext(receipt: ForensicReceipt, context: OracleScaleContext) {
  const service = spatialRecord(receipt.execution.service);
  if (!spatialSame(service.oracleScaleDescriptor, context.descriptor) || !spatialSame(service.oracleScaleFreeze, context.freeze) || !spatialSame(service.oracleScaleAdmission, context.admission)) oracleScaleError("Oracle parent changed its exact controller authority.");
}
