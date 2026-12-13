import "server-only";
import { ForensicError, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject, type ForensicReceipt } from "./contracts";
import { canonicalForensicJson } from "./canonical";
import { listCaseDerivations, readExperimentSpec } from "./store";
import { verifyArtifact } from "./storage";
import { resolveF5CameraInputs } from "./camera-inputs";
import { GAUSSIAN_TRAIN_POLICY_V2, GAUSSIAN_TRAIN_POLICY_V3, parseSpatialParameters, type SpatialAnalyzer, type SpatialRenderPolicy } from "./spatial-parameters";
import { GENERATOR_SPATIAL_SCOPE, parseSpatialTraining, parseGaussianStateArtifact, parseSpatialRenderArtifact, parseSpatialEvaluationArtifact, spatialCameraFromGeometry } from "./spatial-types";
import { spatialReceipt, spatialReport, spatialDatasetFor, spatialSame, spatialLineageError, validateSpatialOutputs, findSpatialAncestor } from "./spatial-read-server";

type Input = ExperimentSpec["inputs"][number];
/** Resolve only each stage's computational inputs. Provenance traversal is
 * server-side: reaching an ancestor never grants that ancestor to an optimizer. */
export async function resolveSpatialInputs(caseId: string, id: SpatialAnalyzer, sourceReceiptIds: readonly string[], rawPolicy: ForensicJsonObject): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  const policy = parseSpatialParameters(id, rawPolicy);
  if (!Array.isArray(sourceReceiptIds) || !sourceReceiptIds.length || sourceReceiptIds.length > (id === "scene-consistency" ? 8 : 1) || new Set(sourceReceiptIds).size !== sourceReceiptIds.length) throw new ForensicError("Select the bounded completed upstream spatial receipts.");
  const inputs: Input[] = [], parameters: ForensicJsonObject = { policy };
  const add = (artifact: ArtifactRef, evidenceId: string, role: string) => { const existing = inputs.find(i => i.artifact.id === artifact.id); if (existing && existing.role !== role) spatialLineageError("One artifact cannot acquire conflicting execution roles."); if (!existing) inputs.push({ artifact, evidenceId, role, ordinal: inputs.length }); };
  const sourceType = { "spatial-dataset": "scene-geometry", "gaussian-train": "spatial-dataset", "spatial-render": "gaussian-train", "spatial-evaluate": "spatial-render", "scene-consistency": "spatial-evaluate" }[id];
  if (id === "spatial-dataset") {
    const { readGeneratorCameraAdmission } = await import("./generator-camera-store");
    const stored = readGeneratorCameraAdmission(sourceReceiptIds[0]!);
    if (stored) {
      const generator = await resolveF5CameraInputs(caseId, { authorityType: "GENERATOR_GROUND_TRUTH" as const, cameraAdmissionId: sourceReceiptIds[0]!, datasetId: stored.datasetId });
      if (generator.authorityType !== "GENERATOR_GROUND_TRUTH") return spatialLineageError("The generator spatial-dataset arm requires generator ground-truth camera authority.");
      const payload = Buffer.from(canonicalForensicJson(generator.dataset), "utf8");
      const { installDerivedObject } = await import("./storage");
      const granted = await installDerivedObject(generator.dataset.id, payload, "analysis-report");
      const evidenceId = [...new Set(generator.frames.map(frame => frame.sourceEvidenceId))].sort()[0];
      if (!evidenceId) return spatialLineageError("Generator dataset frames lack source evidence.");
      add(granted, evidenceId, "spatial-generator-dataset");
      Object.assign(parameters, { datasetSha256: granted.sha256, admissionId: stored.id });
      for (const item of inputs) await verifyArtifact(item.artifact);
      return { inputs, parameters };
    }
  }
  const cameraInputs = id === "spatial-dataset" ? await resolveF5CameraInputs(caseId, { authorityType: "F4_SOLVED" as const, sourceReceiptId: sourceReceiptIds[0]! }) : null;
  if (cameraInputs && cameraInputs.authorityType !== "F4_SOLVED") return spatialLineageError("The legacy spatial-dataset analyzer requires solved F4 camera authority.");
  const sources = cameraInputs ? [{ receipt: cameraInputs.receipt, spec: cameraInputs.spec }] : sourceReceiptIds.map(receiptId => spatialReceipt(receiptId, caseId, sourceType));
  for (const { receipt, spec } of sources) {
    if (sourceType !== "scene-geometry") await validateSpatialOutputs(spec, receipt.attemptId, receipt.outputs);
  }
  const first = sources[0].receipt;
  const addSource = async (receipt: ForensicReceipt, name: string, role: string) => { const source = await spatialReport(receipt, name); add(source.output, source.evidenceId, role); return source; };
  if (id === "spatial-dataset") {
    const { source, geometry } = cameraInputs!; add(source.output, source.evidenceId, "spatial-geometry");
    const ids = [...policy.trainFrameIds as string[], ...policy.validationFrameIds as string[], ...policy.heldOutFrameIds as string[]];
    const eligible = geometry.frames.filter(f => f.state === "registered" && f.camera);
    if (eligible.length !== ids.length || eligible.some(f => !ids.includes(f.id))) spatialLineageError("Every registered F4 view must be assigned exactly once.");
    const split = new Map<string, string>(); for (const key of ["trainFrameIds", "validationFrameIds", "heldOutFrameIds"]) for (const frameId of policy[key] as string[]) split.set(frameId, key);
    const bytes = new Map<string, string>();
    for (const frame of eligible) {
      spatialCameraFromGeometry(frame.camera!);
      if (frame.width < 16 || frame.height < 16 || frame.width > 1024 || frame.height > 1024) spatialLineageError("Spatial V1 requires native display dimensions within 16..1024; no implicit resizing.");
      for (const key of ["nativeSha256", "displayProxySha256"] as const) { const hash = `${key}:${frame[key]}`, group = split.get(frame.id)!; if (bytes.has(hash) && bytes.get(hash) !== group) spatialLineageError("Identical observation bytes cannot cross the train/validation/held-out split."); bytes.set(hash, group); }
    }
    Object.assign(parameters, { geometrySha256: source.output.sha256, geometryReceiptId: first.id });
  } else if (id === "gaussian-train") {
    const context = await spatialDatasetFor(first), source = await addSource(first, "training.json", "spatial-training"), training = parseSpatialTraining(source.value);
    const derivations = listCaseDerivations(caseId);
    for (const frame of training.frames) {
      const row = context.dataset.frames.find(f => f.frameId === frame.frameId && f.split === "train") ?? spatialLineageError("Training manifest contains a non-training view.");
      const derived = derivations.find(d => d.output.id === row.sourceIdentity.displayArtifactId && d.output.sha256 === frame.displaySha256 && d.output.role === "display-proxy" && d.evidenceId === frame.sourceEvidenceId) ?? spatialLineageError("Training display bytes differ from dataset ancestry.");
      add(derived.output, derived.evidenceId, "spatial-train-image");
    }
    Object.assign(parameters, { trainingSha256: source.output.sha256, datasetSha256: context.datasetArtifact.sha256 });
    if ((policy.version === GAUSSIAN_TRAIN_POLICY_V2 || policy.version === GAUSSIAN_TRAIN_POLICY_V3) && context.dataset.scope === GENERATOR_SPATIAL_SCOPE) {
      const { readGeneratorCameraAdmission } = await import("./generator-camera-store");
      const admission = readGeneratorCameraAdmission(context.dataset.sourceGeometryReceiptId)
        ?? spatialLineageError("Generator training names an unknown qualification admission.");
      Object.assign(parameters, { qualificationAdmissionSha256: admission.admissionSha256 });
    }
  } else if (id === "spatial-render") {
    const context = await spatialDatasetFor(first), source = await addSource(first, "state.json", "spatial-gaussian-state"), state = parseGaussianStateArtifact(source.value);
    const binary = await spatialReportBinary(first, state.tensors.basename); add(binary.output, binary.evidenceId, "spatial-gaussian-tensors");
    const render = policy as unknown as SpatialRenderPolicy;
    const views = render.mode === "counterfactual" ? [{ frameId: null, width: render.camera!.width, height: render.camera!.height, camera: { model: render.camera!.model, params: render.camera!.params, worldToCameraR: render.camera!.worldToCameraR, worldToCameraT: render.camera!.worldToCameraT, center: render.camera!.center }, split: "counterfactual" }] : render.frameIds.map(frameId => {
      const frame = context.dataset.frames.find(f => f.frameId === frameId && f.split === render.mode) ?? spatialLineageError("Render view is outside its frozen dataset split.");
      return { frameId, width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: spatialCameraFromGeometry(frame.camera), split: frame.split };
    });
    Object.assign(parameters, { stateSha256: source.output.sha256, datasetSha256: context.datasetArtifact.sha256, views });
  } else if (id === "spatial-evaluate") {
    const context = await spatialDatasetFor(first), source = await addSource(first, "render.json", "spatial-render"), render = parseSpatialRenderArtifact(source.value);
    if (render.views.some(v => v.frameId === null || v.split === "counterfactual")) spatialLineageError("A synthesized counterfactual has no held-out observation to score.");
    const targets: ForensicJsonObject[] = [];
    for (const view of render.views) {
      const row = context.dataset.frames.find(f => f.frameId === view.frameId && f.split === view.split) ?? spatialLineageError("Evaluation source is outside dataset membership.");
      const target = listCaseDerivations(caseId).find(d => d.output.id === row.sourceIdentity.displayArtifactId && d.output.sha256 === row.sourceIdentity.displaySha256 && d.output.role === "display-proxy") ?? spatialLineageError("Evaluation target bytes are outside sealed dataset ancestry.");
      add(target.output, target.evidenceId, "spatial-eval-target");
      const rgb = await spatialReportBinary(first, view.rgb.basename); add(rgb.output, rgb.evidenceId, "spatial-prediction");
      const layers = await spatialReportBinary(first, view.layers.basename); add(layers.output, layers.evidenceId, "spatial-render-layers");
      targets.push({ frameId: row.frameId, targetSha256: target.output.sha256, masks: row.masks as unknown as ForensicJsonObject[] });
    }
    if (policy.version === "spatial-evaluation-policy/v2") {
      const trainReceipt = findSpatialAncestor(first, "gaussian-train");
      const stateSource = await addSource(trainReceipt, "state.json", "spatial-gaussian-state");
      const state = parseGaussianStateArtifact(stateSource.value);
      const tensors = await spatialReportBinary(trainReceipt, state.tensors.basename); add(tensors.output, tensors.evidenceId, "spatial-gaussian-tensors");
      const coverageSource = await addSource(context.receipt, "coverage.json", "spatial-coverage");
      const trainingSource = await addSource(context.receipt, "training.json", "spatial-training");
      Object.assign(parameters, { coverageSha256: coverageSource.output.sha256, trainingSha256: trainingSource.output.sha256 });
    }
    Object.assign(parameters, { renderSha256: source.output.sha256, datasetSha256: context.datasetArtifact.sha256, targets, datasetCounts: { registered: context.dataset.frames.length, train: context.dataset.policy.trainFrameIds.length, validation: context.dataset.policy.validationFrameIds.length, heldOut: context.dataset.policy.heldOutFrameIds.length, rejected: context.dataset.excluded.length } });
  } else {
    let datasetSha: string | null = null; const hashes: string[] = [];
    for (const { receipt } of sources) {
      const context = await spatialDatasetFor(receipt); if (datasetSha !== null && datasetSha !== context.datasetArtifact.sha256) spatialLineageError("Consistency analysis cannot merge different frozen datasets."); datasetSha = context.datasetArtifact.sha256;
      const source = await addSource(receipt, "evaluation.json", "spatial-evaluation"); hashes.push(source.output.sha256);
      for (const view of parseSpatialEvaluationArtifact(source.value).views) { const localization = await spatialReportBinary(receipt, view.localization.basename); add(localization.output, localization.evidenceId, "spatial-localization"); }
    }
    Object.assign(parameters, { datasetSha256: datasetSha, evaluationSha256s: hashes });
  }
  for (const item of inputs) await verifyArtifact(item.artifact);
  return { inputs, parameters };
}
async function spatialReportBinary(receipt: ForensicReceipt, name: string) {
  const spec = readExperimentSpec(receipt.experimentId) ?? spatialLineageError("Spatial source specification unavailable.");
  const candidates = listCaseDerivations(receipt.caseId).filter(d => d.attemptId === receipt.attemptId && d.outputName === name && d.experimentId === spec.id && receipt.outputs.some(o => spatialSame(o, d.output)));
  if (candidates.length !== 1) return spatialLineageError("Spatial binary is outside its sealed receipt."); return candidates[0];
}
