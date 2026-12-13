import "server-only";
import { inflateRawSync } from "node:zlib";
import { ForensicError, forensicId, type ArtifactRef, type Derivation, type ExperimentSpec, type ForensicReceipt } from "./contracts";
import { canonicalForensicJson } from "./canonical";
import { getForensicReceipt, listCaseDerivations, listCaseReceipts, readExperimentSpec } from "./store";
import { readArtifactBytes } from "./storage";
import { parseGeometryArtifact, type GeometryArtifact } from "./geometry-types";
import { validateGeometryOutputs, readGeometryView } from "./geometry-read-server";
import { parseSpatialParameters, isSpatialAnalyzer, npyDimensionCap, type SpatialDatasetPolicy } from "./spatial-parameters";
import { parseSpatialDataset, parseSpatialTraining, spatialCameraFromGeometry, requireSpatialCameraSupport, type SpatialDataset, type SpatialTraining, type SpatialBlob, parseGaussianCheckpoint, parseSceneConsistency, spatialRecord, spatialNumber, spatialArray, spatialText, parseSpatialBlob, parseGaussianStateArtifact, parseSpatialHistoryArtifact, parseSpatialRenderArtifact, parseSpatialEvaluationArtifact, parseSpatialCoverageV2, parseSpatialInstrumentFindingV2, GENERATOR_SPATIAL_SCOPE, type GaussianState, type GaussianStateV2, type SpatialRender } from "./spatial-types";
import { parseGeneratorSpatialDataset, parseQ2GeneratorSpatialDataset, validateDatasetAdmissionJoin, validateQ2DatasetAdmissionJoin } from "./generator-camera-contracts";
import { coverageContractMessage, freezeGeneratorDataset } from "./spatial-generator-freeze";

export const spatialSame = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
export const spatialLineageError = (message: string): never => { throw new ForensicError(message, 409, "spatial-lineage"); };
export async function readSpatialJson(artifact: ArtifactRef, limit = 4 * 1024 ** 2): Promise<unknown> {
  const bytes = await readArtifactBytes(artifact, limit);
  try { return JSON.parse(bytes.toString("utf8")); } catch { return spatialLineageError("Spatial artifact is not supported JSON."); }
}
export function spatialReceipt(id: string, caseId?: string, analyzer?: string): { receipt: ForensicReceipt; spec: ExperimentSpec } {
  forensicId(id); const receipt = getForensicReceipt(id);
  if (!receipt || receipt.completion !== "complete" || caseId && receipt.caseId !== caseId || analyzer && receipt.analyzer.id !== analyzer) return spatialLineageError(`Select a completed ${analyzer ?? "spatial"} receipt in this case.`);
  const spec = readExperimentSpec(receipt.experimentId);
  if (!spec || spec.caseId !== receipt.caseId || !spatialSame(spec.analyzer, receipt.analyzer)) return spatialLineageError("Receipt does not bind its frozen spatial specification.");
  return { receipt, spec };
}
export function spatialOutput(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], name: string): Derivation {
  const candidates = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === name);
  if (candidates.length !== 1 || candidates[0].experimentId !== spec.id || !outputs.some(o => spatialSame(o, candidates[0].output))) return spatialLineageError(`Spatial result requires one exact adopted ${name}.`);
  return candidates[0];
}
export function spatialInput(spec: ExperimentSpec, role: string, sha?: unknown): ExperimentSpec["inputs"][number] {
  const candidates = spec.inputs.filter(i => i.role === role && (sha === undefined || i.artifact.sha256 === sha));
  if (candidates.length !== 1) return spatialLineageError(`Spatial specification requires one exact ${role} input.`); return candidates[0];
}
export function requireSpatialRoles(spec: ExperimentSpec, roles: readonly string[]): void {
  if (spec.inputs.some(i => !roles.includes(i.role))) spatialLineageError("Spatial execution grants an input outside its stage boundary.");
  if (new Set(spec.inputs.map(i => i.artifact.id)).size !== spec.inputs.length) spatialLineageError("Spatial execution repeats an artifact grant.");
}
export async function spatialReport(receipt: ForensicReceipt, name: string) {
  const spec = readExperimentSpec(receipt.experimentId) ?? spatialLineageError("Spatial specification is unavailable.");
  const derived = spatialOutput(spec, receipt.attemptId, receipt.outputs, name);
  return { ...derived, value: await readSpatialJson(derived.output, name === "geometry.json" ? 32 * 1024 ** 2 : undefined) };
}
/** Traverse immutable provenance to a sealed ancestor. This function runs in
 * Cockpit and does not append these ancestors to a child's filesystem grants. */
export function findSpatialAncestor(start: ForensicReceipt, analyzer: string): ForensicReceipt {
  const receipts = listCaseReceipts(start.caseId), derivations = listCaseDerivations(start.caseId), queue = [start], seen = new Set<string>(), found = new Map<string, ForensicReceipt>();
  while (queue.length) {
    const receipt = queue.shift()!; if (seen.has(receipt.id)) continue; seen.add(receipt.id);
    if (seen.size > 128) spatialLineageError("Spatial ancestry exceeds its explicit traversal bound.");
    if (receipt.analyzer.id === analyzer) { found.set(receipt.id, receipt); continue; }
    const spec = spatialReceipt(receipt.id, start.caseId).spec;
    for (const input of spec.inputs) {
      const derived = derivations.find(d => d.output.id === input.artifact.id && spatialSame(d.output, input.artifact)); if (!derived) continue;
      const parents = receipts.filter(r => r.attemptId === derived.attemptId && r.completion === "complete" && r.outputs.some(o => spatialSame(o, input.artifact)));
      if (parents.length !== 1) spatialLineageError("Spatial ancestor output is not bound to one completed receipt."); queue.push(parents[0]);
    }
  }
  if (found.size !== 1) return spatialLineageError(`Spatial lineage must identify exactly one ${analyzer} ancestor.`); return [...found.values()][0];
}
export async function spatialDatasetFor(receipt: ForensicReceipt): Promise<{ receipt: ForensicReceipt; dataset: SpatialDataset; training: SpatialTraining; datasetArtifact: ArtifactRef; trainingArtifact: ArtifactRef }> {
  const ancestor = findSpatialAncestor(receipt, "spatial-dataset"), { spec } = spatialReceipt(ancestor.id, receipt.caseId, "spatial-dataset");
  await validateSpatialOutputs(spec, ancestor.attemptId, ancestor.outputs);
  const dataset = await spatialReport(ancestor, "dataset.json"), training = await spatialReport(ancestor, "training.json");
  return { receipt: ancestor, dataset: parseSpatialDataset(dataset.value), training: parseSpatialTraining(training.value), datasetArtifact: dataset.output, trainingArtifact: training.output };
}
export function spatialBlobOutput(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], blob: SpatialBlob): ArtifactRef {
  const output = spatialOutput(spec, attemptId, outputs, blob.basename).output;
  if (output.sha256 !== blob.sha256 || output.byteLength !== blob.byteLength) return spatialLineageError("Spatial binary descriptor disagrees with adopted bytes."); return output;
}
function expectedDatasetFrames(geometry: GeometryArtifact, policy: Record<string, unknown>) {
  const membership = new Map<string, string>();
  for (const [key, split] of [["trainFrameIds", "train"], ["validationFrameIds", "validation"], ["heldOutFrameIds", "held-out"]]) for (const id of policy[key] as string[]) membership.set(id, split);
  const registered = geometry.frames.filter(f => f.state === "registered" && f.camera);
  if (membership.size !== registered.length || registered.some(f => !membership.has(f.id))) spatialLineageError("Every registered F4 camera must belong to exactly one frozen split.");
  return registered.map(f => ({ frameId: f.id, sourceIdentity: f.sourceIdentity, camera: f.camera!, split: membership.get(f.id)!, masks: (policy.masks as Record<string, unknown>[]).filter(m => m.frameId === f.id).map(({ frameId: _frameId, ...m }) => m) }));
}
function expectedTrainingFrames(geometry: GeometryArtifact, dataset: SpatialDataset) {
  return dataset.frames.filter(f => f.split === "train").map(row => {
    const f = geometry.frames.find(f => f.id === row.frameId) ?? spatialLineageError("Training source is missing from F4.");
    return { frameId: f.id, sourceEvidenceId: f.sourceEvidenceId, nativeSha256: f.nativeSha256, displaySha256: f.displayProxySha256, width: f.width, height: f.height, pts: f.pts, timeBaseNumerator: f.timeBaseNumerator, timeBaseDenominator: f.timeBaseDenominator, camera: spatialCameraFromGeometry(row.camera), masks: row.masks };
  });
}

export async function validateSpatialOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  if (!isSpatialAnalyzer(spec.analyzer.id)) spatialLineageError("Unsupported spatial analyzer.");
  const analyzer = spec.analyzer.id; if (!isSpatialAnalyzer(analyzer)) return spatialLineageError("Unsupported spatial analyzer.");
  const policy = parseSpatialParameters(analyzer, spec.parameters.policy);
  if (spec.analyzer.id === "spatial-dataset") {
    const paramKeys = new Set(Object.keys(spec.parameters));
    const generatorKeys = paramKeys.size === 3 && paramKeys.has("policy") && paramKeys.has("datasetSha256") && paramKeys.has("admissionId");
    const f4Keys = paramKeys.size === 3 && paramKeys.has("policy") && paramKeys.has("geometrySha256") && paramKeys.has("geometryReceiptId");
    if (!generatorKeys && !f4Keys) spatialLineageError("Dataset parameters must be exactly the F4 geometry set or the generator admission set.");
    if (generatorKeys) {
      requireSpatialRoles(spec, ["spatial-generator-dataset"]);
      const source = spatialInput(spec, "spatial-generator-dataset", spec.parameters.datasetSha256);
      const blob = await readSpatialJson(source.artifact, 32 * 1024 ** 2);
      const peek = spatialRecord(blob);
      const generatorDataset = peek.schema === "forensic-spatial-generator-dataset/v1" ? parseGeneratorSpatialDataset(blob)
        : peek.schema === "forensic-spatial-q2-generator-dataset/v1" ? parseQ2GeneratorSpatialDataset(blob)
        : spatialLineageError("Unknown generator dataset schema.");
      const { readGeneratorCameraAdmission } = await import("./generator-camera-store");
      const admission = readGeneratorCameraAdmission(String(spec.parameters.admissionId)) ?? spatialLineageError("Generator dataset names an unknown qualification admission.");
      if (admission.schema === "forensic-q2-generator-camera-admission/v1") {
        if (generatorDataset.schema !== "forensic-spatial-q2-generator-dataset/v1") spatialLineageError("Q2 admission cannot join a D2 generator dataset.");
        validateQ2DatasetAdmissionJoin(generatorDataset, admission);
      } else {
        if (generatorDataset.schema !== "forensic-spatial-generator-dataset/v1") spatialLineageError("D2 admission cannot join a Q2 generator dataset.");
        validateDatasetAdmissionJoin(generatorDataset, admission);
      }
      if (admission.id !== spec.parameters.admissionId) spatialLineageError("Generator dataset admission identity differs.");
      const datasetArtifact = spatialOutput(spec, attemptId, outputs, "dataset.json").output, trainingArtifact = spatialOutput(spec, attemptId, outputs, "training.json").output;
      const coverageArtifact = spatialOutput(spec, attemptId, outputs, "coverage.json").output;
      const dataset = parseSpatialDataset(await readSpatialJson(datasetArtifact)), training = parseSpatialTraining(await readSpatialJson(trainingArtifact));
      const coverage = parseSpatialCoverageV2(await readSpatialJson(coverageArtifact));
      const expected = freezeGeneratorDataset(admission, generatorDataset, policy as unknown as SpatialDatasetPolicy, source.artifact.sha256);
      if (dataset.scope !== GENERATOR_SPATIAL_SCOPE || training.scope !== GENERATOR_SPATIAL_SCOPE) spatialLineageError("Generator freeze must keep generator claim scope.");
      if (training.initialization !== "train-camera-frustum-v1") spatialLineageError("Training manifest changed its initializer stamp.");
      if (dataset.sourceGeometrySha256 !== source.artifact.sha256 || dataset.sourceGeometryReceiptId !== admission.id) spatialLineageError("Dataset changed frozen generator identity or split policy.");
      if (training.datasetSha256 !== datasetArtifact.sha256 || training.sourceGeometrySha256 !== source.artifact.sha256) spatialLineageError("Training manifest differs from the frozen generator projection.");
      if (!spatialSame(dataset, expected.dataset)) spatialLineageError("Dataset omitted or rewrote a generator frame, camera, mask or split.");
      if (!spatialSame(training, { ...expected.training, datasetSha256: datasetArtifact.sha256 })) spatialLineageError("Training manifest differs from the frozen train-only projection.");
      const coverageError = coverageContractMessage(coverage, dataset);
      if (coverageError) spatialLineageError(coverageError);
      return;
    }
    requireSpatialRoles(spec, ["spatial-geometry"]);
    const source = spatialInput(spec, "spatial-geometry", spec.parameters.geometrySha256);
    const { receipt: geometryReceipt, spec: geometrySpec } = spatialReceipt(String(spec.parameters.geometryReceiptId), spec.caseId, "scene-geometry");
    if (!geometryReceipt.outputs.some(o => spatialSame(o, source.artifact))) spatialLineageError("Dataset geometry input differs from its source receipt.");
    await validateGeometryOutputs(geometrySpec, geometryReceipt.attemptId, geometryReceipt.outputs);
    const geometry = parseGeometryArtifact(await readSpatialJson(source.artifact, 32 * 1024 ** 2)); requireSpatialCameraSupport(geometry.support);
    const datasetArtifact = spatialOutput(spec, attemptId, outputs, "dataset.json").output, trainingArtifact = spatialOutput(spec, attemptId, outputs, "training.json").output;
    const dataset = parseSpatialDataset(await readSpatialJson(datasetArtifact)), training = parseSpatialTraining(await readSpatialJson(trainingArtifact));
    if (dataset.sourceGeometrySha256 !== source.artifact.sha256 || dataset.sourceGeometryReceiptId !== geometryReceipt.id || !spatialSame(dataset.coordinateSystem, geometry.coordinateSystem) || !spatialSame(dataset.cameraSupport, geometry.support) || !spatialSame(dataset.policy, policy)) spatialLineageError("Dataset changed frozen geometry, support or split policy.");
    if (!spatialSame(dataset.frames, expectedDatasetFrames(geometry, policy)) || !spatialSame(dataset.excluded, geometry.frames.filter(f => f.state !== "registered" || !f.camera).map(f => ({ frameId: f.id, reasons: f.reasons })))) spatialLineageError("Dataset omitted or rewrote a source frame, camera, mask or split.");
    if (training.datasetSha256 !== datasetArtifact.sha256 || training.sourceGeometrySha256 !== source.artifact.sha256 || training.seed !== policy.seed || !spatialSame(training.coordinateSystem, dataset.coordinateSystem) || !spatialSame(training.frames, expectedTrainingFrames(geometry, dataset))) spatialLineageError("Training manifest differs from the frozen train-only projection.");
    return;
  }
  if (analyzer === "spatial-dataset") return spatialLineageError("Spatial stage lacks its upstream artifact.");
  const precursorRole = ({ "gaussian-train": "spatial-training", "spatial-render": "spatial-gaussian-state", "spatial-evaluate": "spatial-render", "scene-consistency": "spatial-evaluation" } as const)[analyzer];
  const precursor = spec.inputs.find(i => i.role === precursorRole) ?? spatialLineageError("Spatial stage lacks its upstream artifact.");
  const parentReceipt = receiptForSpatialArtifact(spec.caseId, precursor.artifact), context = await spatialDatasetFor(parentReceipt);
  if (spec.parameters.datasetSha256 !== context.datasetArtifact.sha256) spatialLineageError("Spatial stage changed its frozen dataset.");
  if (analyzer === "gaussian-train") {
    requireSpatialRoles(spec, ["spatial-training", "spatial-train-image"]);
    const manifest = spatialInput(spec, "spatial-training", spec.parameters.trainingSha256);
    if (!spatialSame(manifest.artifact, context.trainingArtifact)) spatialLineageError("Optimizer received a different training manifest.");
    const images = spec.inputs.filter(i => i.role === "spatial-train-image");
    const expectedIds = new Set(context.dataset.frames.filter(f => f.split === "train").map(f => f.sourceIdentity.displayArtifactId));
    if (images.length !== expectedIds.size || images.some(i => !expectedIds.has(i.artifact.id)) || context.training.frames.some(f => !images.some(i => i.artifact.sha256 === f.displaySha256 && i.evidenceId === f.sourceEvidenceId))) spatialLineageError("Optimizer grant differs from the exact train-only image set.");
    const stateArtifact = spatialOutput(spec, attemptId, outputs, "state.json").output, state = parseGaussianStateArtifact(await readSpatialJson(stateArtifact));
    await checkGaussianState(spec, attemptId, outputs, state, context.trainingArtifact.sha256, policy.iterations as number);
    const history = parseSpatialHistoryArtifact(await readSpatialJson(spatialOutput(spec, attemptId, outputs, "training-history.json").output));
    if (history.datasetSha256 !== context.datasetArtifact.sha256 || history.trainingSha256 !== manifest.artifact.sha256 || !spatialSame(history.policy, policy) || history.finalStateSha256 !== stateArtifact.sha256) spatialLineageError("Training history changed frozen authority or final checkpoint.");
    const lastCount = history.iterations[history.iterations.length - 1]?.gaussianCount;
    const variableN = policy.version === "gaussian-train-policy/v2" || policy.version === "gaussian-train-policy/v3";
    const variableHistory = history.schema === "forensic-spatial-history/v2" || history.schema === "forensic-spatial-history/v3";
    if (variableHistory !== variableN || (variableN && (state.schema !== "forensic-gaussian-state/v2" || lastCount !== state.count))) spatialLineageError("Training history mixed v1/v2 bodies or final density.");
    if (history.initialization.seed !== policy.seed || !spatialSame(history.initialization.frameOrder, context.training.frames.map(f => f.frameId)) || history.iterations.some(row => !context.training.frames.some(f => f.frameId === row.frameId) || (!variableN && row.gaussianCount !== state.count))) spatialLineageError("Training history used an unbound frame or changed fixed density.");
    const initial = spatialOutput(spec, attemptId, outputs, "initial.npz").output; if (history.initialization.initialStateSha256 !== initial.sha256) spatialLineageError("Initial state snapshot hash differs.");
    let previous: string | null = null;
    for (const [i, blob] of history.checkpoints.entries()) {
      const artifact = spatialBlobOutput(spec, attemptId, outputs, blob), checkpoint = parseGaussianCheckpoint(await readSpatialJson(artifact)), expectedStep = Math.min((i + 1) * (policy.checkpointEvery as number), policy.iterations as number);
      if (checkpoint.datasetSha256 !== state.datasetSha256 || checkpoint.trainingSha256 !== state.trainingSha256 || checkpoint.iteration !== expectedStep || checkpoint.parentCheckpointSha256 !== previous || !spatialSame(checkpoint.policy, policy)) spatialLineageError("Checkpoint history is incomplete, reordered or bound to different inputs.");
      const checkpointState = spatialOutput(spec, attemptId, outputs, `state-${String(expectedStep).padStart(6, "0")}.json`).output;
      if (checkpoint.stateSha256 !== checkpointState.sha256 || expectedStep === policy.iterations && checkpointState.sha256 !== stateArtifact.sha256) spatialLineageError("Checkpoint state differs from normalized/final state.");
      await checkGaussianState(spec, attemptId, outputs, parseGaussianStateArtifact(await readSpatialJson(checkpointState)), manifest.artifact.sha256, expectedStep);
      spatialBlobOutput(spec, attemptId, outputs, checkpoint.optimizerState); spatialBlobOutput(spec, attemptId, outputs, checkpoint.rngState); previous = artifact.sha256;
    }
    return;
  }
  if (analyzer === "spatial-render") {
    requireSpatialRoles(spec, ["spatial-gaussian-state", "spatial-gaussian-tensors"]);
    const input = spatialInput(spec, "spatial-gaussian-state", spec.parameters.stateSha256), state = parseGaussianStateArtifact(await readSpatialJson(input.artifact));
    const tensors = spatialInput(spec, "spatial-gaussian-tensors", state.tensors.sha256); if (tensors.artifact.byteLength !== state.tensors.byteLength) spatialLineageError("Render tensors differ from normalized state.");
    const render = parseSpatialRenderArtifact(await readSpatialJson(spatialOutput(spec, attemptId, outputs, "render.json").output));
    if ((state.schema === "forensic-gaussian-state/v2") !== (render.schema === "forensic-spatial-render/v2")) spatialLineageError("Render mixed v1/v2 raster bodies.");
    if (render.schema === "forensic-spatial-render/v2" && state.schema === "forensic-gaussian-state/v2" && !spatialSame(render.rasterContract.background, state.rasterContract.background)) spatialLineageError("Render background differs from the frozen train raster contract.");
    const trainHistory = parseSpatialHistoryArtifact((await spatialReport(parentReceipt, "training-history.json")).value);
    if (["name", "version", "implementationSha256"].some(key => render.renderer[key as keyof typeof render.renderer] !== trainHistory.reference[key])) spatialLineageError("Renderer reference differs from the frozen training reference.");
    if (render.datasetSha256 !== context.datasetArtifact.sha256 || render.stateSha256 !== input.artifact.sha256 || !spatialSame(render.policy, policy) || render.gaussianCount !== state.count || render.localizationCellSize !== state.localizationCellSize) spatialLineageError("Render report changed scene, renderer, policy or localization scale.");
    if (!spatialSame(render.views.map(({ rgb: _rgb, layers: _layers, ...v }) => v), spec.parameters.views)) spatialLineageError("Renderer rewrote frozen target cameras.");
    for (const view of render.views) {
      const row = context.dataset.frames.find(f => f.frameId === view.frameId);
      if (view.split !== "counterfactual" && (!row || row.split !== view.split || !spatialSame(view.camera, spatialCameraFromGeometry(row.camera)) || view.width !== row.sourceIdentity.width || view.height !== row.sourceIdentity.height)) spatialLineageError("Rendered camera differs from exact F4 dataset identity.");
      if (view.split === "counterfactual") { const camera = policy.camera as Record<string, unknown>, { width, height, ...pose } = camera; if (view.width !== width || view.height !== height || !spatialSame(view.camera, pose)) spatialLineageError("Counterfactual camera differs from explicit request."); }
      const rgb = spatialBlobOutput(spec, attemptId, outputs, view.rgb); await checkPng(rgb, view.width, view.height);
      const layers = await readNpz(spatialBlobOutput(spec, attemptId, outputs, view.layers)); requireArrays(layers, { alpha: [view.height, view.width], depth: [view.height, view.width] });
      if (layers.alpha.values.some(v => v < 0 || v > 1) || layers.depth.values.some(v => v < 0)) spatialLineageError("Render alpha/depth violates the normalized layer contract.");
    }
    return;
  }
  if (analyzer === "spatial-evaluate") {
    const evaluateV2 = policy.version === "spatial-evaluation-policy/v2";
    requireSpatialRoles(spec, evaluateV2
      ? ["spatial-render", "spatial-eval-target", "spatial-prediction", "spatial-render-layers", "spatial-gaussian-state", "spatial-gaussian-tensors", "spatial-coverage", "spatial-training"]
      : ["spatial-render", "spatial-eval-target", "spatial-prediction", "spatial-render-layers"]);
    const source = spatialInput(spec, "spatial-render", spec.parameters.renderSha256), render = parseSpatialRenderArtifact(await readSpatialJson(source.artifact));
    const evaluation = parseSpatialEvaluationArtifact(await readSpatialJson(spatialOutput(spec, attemptId, outputs, "evaluation.json").output));
    if (evaluateV2 !== (evaluation.schema === "forensic-spatial-evaluation/v2")) spatialLineageError("Evaluation mixed v1/v2 bodies.");
    if (evaluation.datasetSha256 !== context.datasetArtifact.sha256 || evaluation.renderSha256 !== source.artifact.sha256 || evaluation.stateSha256 !== render.stateSha256 || evaluation.gaussianCount !== render.gaussianCount || evaluation.localizationCellSize !== render.localizationCellSize || !spatialSame(evaluation.policy, policy) || !spatialSame(evaluation.datasetCounts, spec.parameters.datasetCounts)) spatialLineageError("Evaluation changed frozen prediction or dataset measurements.");
    const counts = { registered: context.dataset.frames.length, train: context.dataset.policy.trainFrameIds.length, validation: context.dataset.policy.validationFrameIds.length, heldOut: context.dataset.policy.heldOutFrameIds.length, rejected: context.dataset.excluded.length };
    if (!spatialSame(evaluation.datasetCounts, counts) || !spatialSame(evaluation.views.map(v => v.frameId), render.views.map(v => v.frameId))) spatialLineageError("Evaluation omitted/reordered views or altered dataset coverage.");
    const targets = spec.parameters.targets as Record<string, unknown>[];
    if (!Array.isArray(targets) || !spatialSame(targets.map(v => v.frameId), render.views.map(v => v.frameId))) spatialLineageError("Evaluation targets differ from frozen render order.");
    const requiredIds = new Set([source.artifact.id]);
    if (evaluateV2) {
      const trainReceipt = findSpatialAncestor(parentReceipt, "gaussian-train");
      const trainState = parseGaussianStateArtifact((await spatialReport(trainReceipt, "state.json")).value);
      requiredIds.add(spatialInput(spec, "spatial-gaussian-state").artifact.id);
      requiredIds.add(spatialInput(spec, "spatial-gaussian-tensors", trainState.tensors.sha256).artifact.id);
      const coverageGrant = spatialInput(spec, "spatial-coverage", spec.parameters.coverageSha256);
      const trainingGrant = spatialInput(spec, "spatial-training", spec.parameters.trainingSha256);
      const datasetCoverage = (await spatialReport(context.receipt, "coverage.json")).output;
      if (!spatialSame(coverageGrant.artifact, datasetCoverage) || !spatialSame(trainingGrant.artifact, context.trainingArtifact)) spatialLineageError("Evaluator coverage or training grant differs from the frozen dataset artifacts.");
      const coverage = parseSpatialCoverageV2(await readSpatialJson(coverageGrant.artifact));
      const training = parseSpatialTraining(await readSpatialJson(trainingGrant.artifact));
      if (training.datasetSha256 !== context.datasetArtifact.sha256) spatialLineageError("Evaluator training.json is not bound to the frozen dataset.");
      requiredIds.add(coverageGrant.artifact.id); requiredIds.add(trainingGrant.artifact.id);
      if (evaluation.schema === "forensic-spatial-evaluation/v2") {
        for (const view of evaluation.views) {
          const row = coverage.perFrame.find(f => f.frameId === view.frameId);
          if (!row || row.split !== view.split || row.coverageClass !== view.coverageClass) spatialLineageError("Evaluation coverageClass differs from frozen coverage.json.");
        }
      }
    }
    for (const view of evaluation.views) {
      const predicted = render.views.find(v => v.frameId === view.frameId)!, row = context.dataset.frames.find(f => f.frameId === view.frameId), target = targets.find(t => t.frameId === view.frameId)!;
      if (!row || row.split !== view.split || view.split !== predicted.split || view.width !== predicted.width || view.height !== predicted.height || view.targetSha256 !== row.sourceIdentity.displaySha256 || view.predictionSha256 !== predicted.rgb.sha256 || target.targetSha256 !== view.targetSha256 || !spatialSame(target.masks, row.masks)) spatialLineageError("Evaluation changed source pixels, mask, split or predicted view.");
      for (const [role, hash] of [["spatial-eval-target", view.targetSha256], ["spatial-prediction", view.predictionSha256], ["spatial-render-layers", predicted.layers.sha256]]) requiredIds.add(spatialInput(spec, role, hash).artifact.id);
      await checkPng(spatialBlobOutput(spec, attemptId, outputs, view.residual), view.width, view.height); await checkPng(spatialBlobOutput(spec, attemptId, outputs, view.mask), view.width, view.height);
      const residuals = await readNpz(spatialBlobOutput(spec, attemptId, outputs, view.residualValues)); requireArrays(residuals, { residual: [view.height, view.width] }); if (residuals.residual.values.some(v => v < 0 || v > 1)) spatialLineageError("Residual values are outside encoded RGB unit range.");
      const localization = await readSpatialJson(spatialBlobOutput(spec, attemptId, outputs, view.localization), 32 * 1024 ** 2); checkLocalization(localization, view.width * view.height, evaluation.localizationCellSize);
    }
    if (spec.inputs.length !== requiredIds.size || spec.inputs.some(i => !requiredIds.has(i.artifact.id))) spatialLineageError("Evaluator has unrelated computational input grants.");
    return;
  }
  requireSpatialRoles(spec, ["spatial-evaluation", "spatial-localization"]);
  const scene = parseSceneConsistency(await readSpatialJson(spatialOutput(spec, attemptId, outputs, "consistency.json").output));
  if (scene.datasetSha256 !== context.datasetArtifact.sha256 || !spatialSame(scene.evaluationSha256s, spec.parameters.evaluationSha256s)) spatialLineageError("Consistency report changed its frozen evaluation sources.");
  const required = new Set<string>(); let hasHeldoutMeasurement = false; const evaluations: ReturnType<typeof parseSpatialEvaluationArtifact>[] = [];
  for (const hash of scene.evaluationSha256s) {
    const source = spatialInput(spec, "spatial-evaluation", hash); required.add(source.artifact.id); const evaluation = parseSpatialEvaluationArtifact(await readSpatialJson(source.artifact));
    evaluations.push(evaluation);
    if (evaluation.datasetSha256 !== scene.datasetSha256) spatialLineageError("Consistency combines different datasets.");
    for (const view of evaluation.views) { required.add(spatialInput(spec, "spatial-localization", view.localization.sha256).artifact.id); if (view.split === "held-out" && view.metrics.included.status === "measured") hasHeldoutMeasurement = true; }
  }
  if (spec.inputs.length !== required.size || scene.appearance.status !== (hasHeldoutMeasurement ? "measured" : "unknown")) spatialLineageError("Consistency overstates held-out support or grants unrelated inputs.");
  const observations = spatialRecord(scene.observations, ["datasetCounts", "evaluatedViewCount", "heldOutViewCount", "failedViews", "views", "gaussianCounts", "unsupportedIncludedPixels", "includedPixels", "persistentRegionCount", "persistentResiduals", "sensitivity", "dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]);
  const rows = evaluations.flatMap(e => e.views.map(v => ({ stateSha256: e.stateSha256, frameId: v.frameId, split: v.split, metrics: v.metrics.included })));
  if (new Set(rows.map(r => `${r.stateSha256}:${r.frameId}`)).size !== rows.length) spatialLineageError("Repeated state/view does not constitute independent consistency evidence.");
  const failed = rows.filter(r => r.metrics.status !== "measured").map(r => ({ stateSha256: r.stateSha256, frameId: r.frameId, reason: r.metrics.reason }));
  if (!spatialSame(observations.views, rows) || observations.evaluatedViewCount !== rows.length || observations.heldOutViewCount !== rows.filter(r => r.split === "held-out" && r.metrics.status === "measured").length || !spatialSame(observations.failedViews, failed) || evaluations.some(e => !spatialSame(e.datasetCounts, observations.datasetCounts))) spatialLineageError("Consistency observations differ from exact evaluation evidence.");
  for (const key of ["dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]) { const axis = spatialRecord(observations[key], ["status", "reason"]); if (axis.status !== "unknown") spatialLineageError("Consistency invented an unqualified material or motion conclusion."); spatialText(axis.reason); }
  const persistentBlob = parseSpatialBlob(observations.persistentResiduals), persistent = spatialRecord(await readSpatialJson(spatialBlobOutput(spec, attemptId, outputs, persistentBlob), 32 * 1024 ** 2), ["schema", "datasetSha256", "method", "threshold", "minimumDistinctHeldOutViews", "cellSizeRelativeUnits", "regions", "limitations"]);
  if (persistent.schema !== "forensic-persistent-residuals/v1" || persistent.datasetSha256 !== scene.datasetSha256 || persistent.method !== "model-depth-voxel-association/v1" || persistent.threshold !== 0.1 || persistent.minimumDistinctHeldOutViews !== 2 || evaluations.some(e => e.localizationCellSize !== persistent.cellSizeRelativeUnits)) spatialLineageError("Persistent residual convention differs from frozen evaluation.");
  const regions = spatialArray(persistent.regions, 20000); if (observations.persistentRegionCount !== regions.length) spatialLineageError("Persistent-region count differs from retained evidence.");
  for (const raw of regions) { const region = spatialRecord(raw, ["stateSha256", "key", "center", "views"]), views = spatialArray(region.views, 6); if (views.length < 2 || new Set(views.map(v => spatialRecord(v).frameId)).size !== views.length || views.some(v => !rows.some(row => row.stateSha256 === region.stateSha256 && row.frameId === spatialRecord(v).frameId && row.split === "held-out"))) spatialLineageError("Persistent region lacks distinct held-out view support."); }
  const consistencyV2 = policy.version === "scene-consistency-policy/v2";
  if (evaluations.some(e => (e.schema === "forensic-spatial-evaluation/v2") !== consistencyV2)) spatialLineageError("Consistency mixed v1/v2 evaluation bodies.");
  if (consistencyV2) {
    const finding = parseSpatialInstrumentFindingV2(await readSpatialJson(spatialOutput(spec, attemptId, outputs, "instrument-finding.json").output));
    if (finding.datasetSha256 !== scene.datasetSha256 || !spatialSame(finding.evaluationSha256s, scene.evaluationSha256s)) spatialLineageError("Instrument finding changed its frozen evaluation sources.");
    if (finding.authenticity.status !== "ineligible" || finding.forensicClaimEligibility.status !== "ineligible") spatialLineageError("F5 authenticity classification is ineligible.");
    if (finding.recipeId !== "f5-bounded-3dgs/v2") spatialLineageError("Instrument finding recipe identity differs.");
  }
}

/** GET-only scoped projection. Source observations and synthesized output URLs
 * have separate maps so a prediction cannot become an apparent observation. */
export async function readSpatialView(receiptId: string) {
  const { receipt, spec } = spatialReceipt(receiptId);
  await validateSpatialOutputs(spec, receipt.attemptId, receipt.outputs);
  const context = await spatialDatasetFor(receipt);
  const derivations = listCaseDerivations(receipt.caseId), sourceArtifactUrls: Record<string, string> = {}, synthesizedArtifactUrls: Record<string, string> = {};
  for (const frame of context.dataset.frames) {
    const source = derivations.find(d => d.output.id === frame.sourceIdentity.displayArtifactId && d.output.sha256 === frame.sourceIdentity.displaySha256 && d.output.role === "display-proxy") ?? spatialLineageError("Viewer source is outside exact dataset lineage.");
    sourceArtifactUrls[source.output.sha256] = `/api/forensics/artifacts/${source.output.id}?caseId=${receipt.caseId}&display=png`;
  }
  let state: GaussianState | GaussianStateV2 | null = null, history: ReturnType<typeof parseSpatialHistoryArtifact> | null = null, preview: unknown = null, render: SpatialRender | Awaited<ReturnType<typeof parseSpatialRenderArtifact>> | null = null, evaluation: ReturnType<typeof parseSpatialEvaluationArtifact> | null = null, consistency: ReturnType<typeof parseSceneConsistency> | null = null;
  // A one-evaluation consistency receipt has one unambiguous scene/view lineage.
  // Multi-evaluation comparisons keep their aggregate findings; selecting one
  // of those render receipts is required before showing a particular prediction.
  const evaluationInputs = spec.inputs.filter(i => i.role === "spatial-evaluation");
  const viewReceipt = receipt.analyzer.id === "scene-consistency"
    ? evaluationInputs.length === 1 ? findSpatialAncestor(receipt, "spatial-evaluate") : null
    : receipt;
  if (viewReceipt && ["gaussian-train", "spatial-render", "spatial-evaluate"].includes(viewReceipt.analyzer.id)) {
    const trainingReceipt = findSpatialAncestor(viewReceipt, "gaussian-train");
    state = parseGaussianStateArtifact((await spatialReport(trainingReceipt, "state.json")).value); history = parseSpatialHistoryArtifact((await spatialReport(trainingReceipt, "training-history.json")).value); preview = (await spatialReport(trainingReceipt, state.preview.basename)).value;
  }
  if (viewReceipt && ["spatial-render", "spatial-evaluate"].includes(viewReceipt.analyzer.id)) {
    const source = findSpatialAncestor(viewReceipt, "spatial-render"); render = parseSpatialRenderArtifact((await spatialReport(source, "render.json")).value);
    for (const view of render.views) { const output = spatialOutput(readExperimentSpec(source.experimentId)!, source.attemptId, source.outputs, view.rgb.basename).output; synthesizedArtifactUrls[output.sha256] = `/api/forensics/artifacts/${output.id}?caseId=${receipt.caseId}&display=png`; }
  }
  if (viewReceipt?.analyzer.id === "spatial-evaluate") {
    const evaluationSpec = readExperimentSpec(viewReceipt.experimentId)!;
    evaluation = parseSpatialEvaluationArtifact((await spatialReport(viewReceipt, "evaluation.json")).value);
    for (const view of evaluation.views) for (const blob of [view.residual, view.mask]) { const output = spatialBlobOutput(evaluationSpec, viewReceipt.attemptId, viewReceipt.outputs, blob); synthesizedArtifactUrls[output.sha256] = `/api/forensics/artifacts/${output.id}?caseId=${receipt.caseId}&display=png`; }
  }
  if (receipt.analyzer.id === "scene-consistency") consistency = parseSceneConsistency((await spatialReport(receipt, "consistency.json")).value);
  const geometryView = await readGeometryView(context.dataset.sourceGeometryReceiptId);
  return { receiptId, geometryView, dataset: context.dataset, training: context.training, state, history, preview, render, evaluation, consistency, sourceArtifactUrls, synthesizedArtifactUrls };

}
function receiptForSpatialArtifact(caseId: string, artifact: ArtifactRef): ForensicReceipt {
  const receipts = listCaseReceipts(caseId).filter(r => r.completion === "complete" && r.outputs.some(o => spatialSame(o, artifact)));
  if (receipts.length !== 1) return spatialLineageError("Input is not the output of one complete spatial receipt."); return receipts[0];
}
async function checkGaussianState(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], state: GaussianState | GaussianStateV2, trainingSha: string, iteration: number) {
  const policy = spec.parameters.policy as Record<string, unknown>;
  if (state.datasetSha256 !== spec.parameters.datasetSha256 || state.trainingSha256 !== trainingSha || state.iteration !== iteration) spatialLineageError("Normalized Gaussian state differs from fixed training inputs or iteration.");
  if (policy.version === "gaussian-train-policy/v2" || policy.version === "gaussian-train-policy/v3") {
    if (state.schema !== "forensic-gaussian-state/v2" || state.count < 16 || state.count > (policy.maxGaussians as number) || state.rasterContract.policyVersion !== policy.version) spatialLineageError("Normalized Gaussian state differs from variable-N v2 training inputs or iteration.");
  } else if (state.schema !== "forensic-gaussian-state/v1" || state.count !== policy.initialGaussians) spatialLineageError("Normalized Gaussian state differs from fixed training inputs or iteration.");
  const arrays = await readNpz(spatialBlobOutput(spec, attemptId, outputs, state.tensors), npyDimensionCap(policy)); requireArrays(arrays, Object.fromEntries(state.arrays.map(a => [a.key, [...a.shape]])));
  if (arrays.scales.values.some(v => v <= 0) || arrays.opacities.values.some(v => v < 0 || v > 1) || arrays.colors.values.some(v => v < 0 || v > 1)) spatialLineageError("Gaussian state contains invalid activated scale/opacity/color.");
  for (let i = 0; i < state.count; i++) if (Math.abs(Math.hypot(...arrays.rotations.values.subarray(i * 4, i * 4 + 4)) - 1) > 1e-4) spatialLineageError("Gaussian quaternion is not normalized.");
  const preview = spatialRecord(await readSpatialJson(spatialBlobOutput(spec, attemptId, outputs, state.preview)), ["schema", "label", "totalCount", "stride", "indices", "positions", "scales", "rotations", "opacities", "colors"]);
  if (preview.schema !== "forensic-gaussian-preview/v1" || preview.totalCount !== state.count || preview.stride !== Math.max(1, Math.ceil(state.count / 4096))) spatialLineageError("Diagnostic preview altered Gaussian count or decimation.");
  spatialText(preview.label); const indices = spatialArray(preview.indices, 4096), stride = preview.stride as number;
  if (indices.length !== Math.ceil(state.count / stride) || indices.some((v, i) => v !== i * stride)) spatialLineageError("Diagnostic preview omitted unreported Gaussians.");
  for (const [key, array] of Object.entries(arrays)) {
    const rows = spatialArray(preview[key], 4096); if (rows.length !== indices.length) spatialLineageError("Diagnostic Gaussian preview columns differ.");
    const width = array.shape[1] ?? 1;
    for (let i = 0; i < rows.length; i++) {
      // The preview's JSON normalizes signed zero. Match that numeric projection
      // without changing the authoritative float32 NPZ or canonical JSON rules.
      const expected = Array.from(array.values.subarray((indices[i] as number) * width, (indices[i] as number) * width + width), v => v === 0 ? 0 : v);
      if (!spatialSame(rows[i], width === 1 ? expected[0] : expected)) spatialLineageError("Diagnostic preview differs from authoritative Gaussian tensors.");
    }
  }
}
type NpyArray = { shape: number[]; values: Float32Array };
/** Small bounded ZIP/NPY reader for normalized float32 evidence only. No pickle,
 * executable loader, ZIP extraction, path resolution or arbitrary dtype. */
async function readNpz(artifact: ArtifactRef, maxDim = 131072): Promise<Record<string, NpyArray>> {
  const data = await readArtifactBytes(artifact, 64 * 1024 ** 2), end = data.length - 22;
  if (end < 0 || data.readUInt32LE(end) !== 0x06054b50 || data.readUInt16LE(end + 20) !== 0 || data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 6) !== 0) return spatialLineageError("Normalized NPZ has unsupported ZIP layout.");
  const count = data.readUInt16LE(end + 10), centralSize = data.readUInt32LE(end + 12), centralOffset = data.readUInt32LE(end + 16);
  if (!count || count > 32 || data.readUInt16LE(end + 8) !== count || centralOffset + centralSize !== end) return spatialLineageError("Normalized NPZ member directory is invalid.");
  const arrays: Record<string, NpyArray> = Object.create(null); let offset = centralOffset, total = 0; const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) return spatialLineageError("Invalid NPZ central member.");
    const flags = data.readUInt16LE(offset + 8), method = data.readUInt16LE(offset + 10), compressed = data.readUInt32LE(offset + 20), size = data.readUInt32LE(offset + 24), nameLen = data.readUInt16LE(offset + 28), extraLen = data.readUInt16LE(offset + 30), commentLen = data.readUInt16LE(offset + 32), local = data.readUInt32LE(offset + 42);
    if (flags !== 0 || ![0, 8].includes(method) || offset + 46 + nameLen + extraLen + commentLen > end || (total += size) > 64 * 1024 ** 2) return spatialLineageError("Unsupported or over-budget NPZ member.");
    const name = data.subarray(offset + 46, offset + 46 + nameLen).toString("ascii"), key = name.slice(0, -4); if (!/^[a-zA-Z][a-zA-Z0-9_]*\.npy$/.test(name) || key in arrays) return spatialLineageError("Unsafe or duplicate NPZ array name.");
    if (local + 30 > centralOffset || data.readUInt32LE(local) !== 0x04034b50 || data.readUInt16LE(local + 8) !== method || data.readUInt16LE(local + 6) !== flags) return spatialLineageError("NPZ local member differs from directory.");
    const localName = data.readUInt16LE(local + 26), localExtra = data.readUInt16LE(local + 28), start = local + 30 + localName + localExtra;
    if (data.subarray(local + 30, local + 30 + localName).toString("ascii") !== name || start + compressed > centralOffset) return spatialLineageError("NPZ member data exceeds its directory.");
    if (ranges.some(([a, b]) => local < b && start + compressed > a)) return spatialLineageError("NPZ member ranges overlap."); ranges.push([local, start + compressed]);
    const encoded = data.subarray(start, start + compressed), bytes = method === 8 ? inflateRawSync(encoded, { maxOutputLength: 64 * 1024 ** 2 }) : encoded;
    if (crc32(bytes) !== data.readUInt32LE(offset + 16)) return spatialLineageError("NPZ member CRC differs.");
    if (bytes.length !== size || bytes.length < 12 || !bytes.subarray(0, 6).equals(Buffer.from([147, 78, 85, 77, 80, 89])) || ![1, 2].includes(bytes[6]) || bytes[7] !== 0) return spatialLineageError("NPZ contains unsupported NPY bytes.");
    const headerStart = bytes[6] === 1 ? 10 : 12, headerLength = bytes[6] === 1 ? bytes.readUInt16LE(8) : bytes.readUInt32LE(8); if (headerLength > 8192 || headerStart + headerLength > bytes.length) return spatialLineageError("NPY header exceeds bound.");
    const header = bytes.subarray(headerStart, headerStart + headerLength).toString("ascii"), match = /^\{\s*'descr':\s*'<f4',\s*'fortran_order':\s*False,\s*'shape':\s*\(([0-9, ]+)\),\s*\}\s*$/.exec(header);
    if (!match) return spatialLineageError("Normalized NPY must use explicit little-endian float32 C-order.");
    const shape = match[1].split(",").map(s => s.trim()).filter(Boolean).map(Number); if (!shape.length || shape.length > 3 || shape.some(n => !Number.isSafeInteger(n) || n < 1 || n > maxDim)) return spatialLineageError("NPY dimensions exceed normalized bounds.");
    const n = shape.reduce((a, b) => a * b, 1), startValues = headerStart + headerLength; if (n * 4 !== bytes.length - startValues) return spatialLineageError("NPY tensor length disagrees with dimensions.");
    const values = new Float32Array(n); for (let j = 0; j < n; j++) { const value = bytes.readFloatLE(startValues + j * 4); if (!Number.isFinite(value)) return spatialLineageError("Normalized tensor contains a non-finite value."); values[j] = value; }
    arrays[key] = { shape, values }; offset += 46 + nameLen + extraLen + commentLen;
  }
  if (offset !== end) return spatialLineageError("NPZ directory has unaccounted bytes."); return arrays;
}
function requireArrays(arrays: Record<string, NpyArray>, expected: Record<string, number[]>) { if (!spatialSame(Object.keys(arrays).sort(), Object.keys(expected).sort()) || Object.entries(expected).some(([key, shape]) => !spatialSame(arrays[key]?.shape, shape))) spatialLineageError("Normalized tensor arrays differ from declared fields or dimensions."); }
async function checkPng(artifact: ArtifactRef, width: number, height: number) {
  const bytes = await readArtifactBytes(artifact, 16 * 1024 ** 2);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.subarray(12, 16).toString("ascii") !== "IHDR" || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) spatialLineageError("Spatial PNG dimensions differ from exact source projection.");
}
function checkLocalization(value: unknown, pixels: number, cellSize: number) {
  const r = spatialRecord(value, ["method", "cellSizeRelativeUnits", "includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels", "cells", "limitations"]);
  if (r.method !== "model-depth-voxel-association/v1" || r.cellSizeRelativeUnits !== cellSize) spatialLineageError("Localization changed conditional model-space convention.");
  for (const key of ["includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels"]) spatialNumber(r[key], 0, pixels, true);
  if ((r.highResidualPixels as number) > (r.includedPixels as number) || (r.unsupportedHighResidualPixels as number) > (r.highResidualPixels as number) || (r.lowCoveragePixels as number) > (r.includedPixels as number)) spatialLineageError("Localization coverage is contradictory.");
  let count = 0; const keys = new Set<string>();
  for (const raw of spatialArray(r.cells, 20000)) {
    const c = spatialRecord(raw, ["key", "count", "residualMean", "residualMax", "center"]), key = spatialArray(c.key, 3), center = spatialArray(c.center, 3); if (key.length !== 3 || center.length !== 3) spatialLineageError("Localization cell geometry is incomplete.");
    key.forEach(v => spatialNumber(v, -1e12, 1e12, true)); center.forEach(v => spatialNumber(v));
    if (keys.has(JSON.stringify(key))) spatialLineageError("Localization repeats a voxel."); keys.add(JSON.stringify(key));
    if (center.some((v, i) => Math.abs((v as number) - ((key[i] as number) + 0.5) * cellSize) > 1e-6 * Math.max(1, Math.abs(v as number)))) spatialLineageError("Localization center differs from its voxel.");
    spatialNumber(c.count, 1, pixels, true); spatialNumber(c.residualMean, 0, 1); spatialNumber(c.residualMax, c.residualMean as number, 1); count += c.count as number;
  }
  if (count !== (r.highResidualPixels as number) - (r.unsupportedHighResidualPixels as number)) spatialLineageError("Localization silently omitted high-residual pixels."); spatialArray(r.limitations, 256).forEach(v => spatialText(v));
}

const CRC32_TABLE = Array.from({ length: 256 }, (_, value) => { let crc = value; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); return crc >>> 0; });
function crc32(bytes: Uint8Array): number { let crc = 0xffffffff; for (const value of bytes) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ value) & 255]; return (crc ^ 0xffffffff) >>> 0; }
