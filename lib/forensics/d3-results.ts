import "server-only";
import { inflateRawSync } from "node:zlib";
import type { ArtifactRef, ExperimentSpec } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { GENERATOR_SPATIAL_SCOPE } from "./generator-camera-contracts";
import { SPATIAL_SCOPE, parseGaussianState, parseGaussianCheckpoint, parseSpatialHistory, parseSpatialRender, parseSpatialEvaluation, parseSceneConsistency, parseSpatialBlob, spatialRecord, spatialArray, spatialNumber, spatialText, spatialSha, type SpatialRender, type SpatialEvaluation, type SceneConsistency, type SpatialBlob, type GaussianState } from "./spatial-types";
import { spatialSame } from "./spatial-read-server";
import { d3Dependencies, d3BoundContext, d3Error, parseD3Binding, parseD3CameraAuthority, revalidateD3Inputs, type D3Binding, type D3CameraAuthority, type D3Context, type D3Dependencies } from "./d3-inputs";

type Envelope<S extends string> = { readonly schema: S; readonly scope: typeof GENERATOR_SPATIAL_SCOPE; readonly cameraAuthority: D3CameraAuthority; readonly d3: D3Binding };
export type D3Render = Omit<SpatialRender, "schema" | "scope"> & Envelope<"forensic-spatial-d3-render/v1">;
export type D3Evaluation = Omit<SpatialEvaluation, "schema" | "scope"> & Envelope<"forensic-spatial-d3-evaluation/v1">;
export type D3Consistency = Omit<SceneConsistency, "schema" | "scope"> & Envelope<"forensic-spatial-d3-consistency/v1">;
function envelope(value: unknown, schema: string, stage: D3Binding["stage"], authority?: D3CameraAuthority) {
  const r = spatialRecord(value), actualAuthority = parseD3CameraAuthority(r.cameraAuthority), binding = parseD3Binding(r.d3);
  if (r.schema !== schema || r.scope !== GENERATOR_SPATIAL_SCOPE || binding.stage !== stage || authority && !spatialSame(actualAuthority, authority)) d3Error("D3 result changed its explicit generator camera authority, scope or stage.");
  if (r.datasetSha256 !== actualAuthority.datasetSha256) d3Error("D3 result dataset differs from camera authority.");
  return r;
}
/** Only the numerical body is projected into the frozen v1 parser in memory.
 * That projection is never stored, returned or represented as an F4 result. */
function numerical(value: Record<string, unknown>, schema: string) {
  const { cameraAuthority: _authority, d3: _binding, ...body } = value;
  return { ...body, schema, scope: SPATIAL_SCOPE };
}
export function parseD3Render(value: unknown, authority?: D3CameraAuthority): D3Render {
  const r = envelope(value, "forensic-spatial-d3-render/v1", "render", authority);
  parseSpatialRender(numerical(r, "forensic-spatial-render/v1"));
  const views = r.views as SpatialRender["views"];
  if (views.some(v => !["held-out", "validation"].includes(v.split)) || views.length !== (views[0].split === "held-out" ? 4 : 1)) d3Error("D3 render must retain all four held-out views or the one validation view.");
  return structuredClone(value) as D3Render;
}
export function parseD3Evaluation(value: unknown, authority?: D3CameraAuthority): D3Evaluation {
  const r = envelope(value, "forensic-spatial-d3-evaluation/v1", "evaluate", authority);
  parseSpatialEvaluation(numerical(r, "forensic-spatial-evaluation/v1"));
  const views = r.views as SpatialEvaluation["views"];
  if (views.some(v => v.split !== views[0].split || !["held-out", "validation"].includes(v.split)) || views.length !== (views[0].split === "held-out" ? 4 : 1) || !spatialSame(r.datasetCounts, { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 })) d3Error("D3 evaluation changed its complete 7/1/4 observation coverage.");
  return structuredClone(value) as D3Evaluation;
}
export function parseD3Consistency(value: unknown, authority?: D3CameraAuthority): D3Consistency {
  const r = envelope(value, "forensic-spatial-d3-consistency/v1", "consistency", authority);
  parseSceneConsistency(numerical(r, "forensic-scene-consistency/v1"));
  if ((r.evaluationSha256s as unknown[]).length !== 1) d3Error("D3 descriptive consistency consumes one held-out evaluation at one checkpoint.");
  return structuredClone(value) as D3Consistency;
}
export const D3_OBSERVATION_STEPS = [1, 2, 5, 10, 25, 50, ...Array.from({ length: 20 }, (_, i) => (i + 1) * 100)] as const;
const GROUPS = ["positions", "logScales", "rotations", "opacityLogits", "colorLogits"];
const NATIVE_OPS = ["rasterize_to_pixels_3dgs_bwd", "projection_ewa_3dgs_fused_bwd"];
function measurements(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(measurements); return; }
  if (!value || typeof value !== "object") return;
  const r = spatialRecord(value);
  if ("finite" in r) {
    spatialRecord(r, ["sha256", "dtype", "shape", "l2", "maxAbs", "finite"]); spatialSha(r.sha256);
    if (r.finite !== true || !["<f4", "<f8", "<i4", "<i8", "|u1"].includes(r.dtype as string)) d3Error("D3 defined scientific tensor is non-finite or has an unsupported dtype.");
    spatialArray(r.shape, 5).forEach(n => spatialNumber(n, 0, 4096 * 768, true)); spatialNumber(r.l2, 0, Number.MAX_VALUE); spatialNumber(r.maxAbs, 0, Number.MAX_VALUE);
  } else Object.values(r).forEach(measurements);
}

export async function validateD3Outputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], context: D3Context, deps = d3Dependencies): Promise<void> {
  const binding = d3BoundContext(spec.caseId, spec.analyzer.id, spec.parameters.d3, context);
  await revalidateD3Inputs(spec, context, deps);
  const { readNpz, requireArrays, checkPng, checkLocalization } = binaryReaders(deps);
  const output = (name: string) => deps.output(spec, attemptId, outputs, name).output;
  const blobOutput = (blob: SpatialBlob) => { const a = output(blob.basename); if (a.sha256 !== blob.sha256 || a.byteLength !== blob.byteLength) d3Error("D3 descriptor differs from exact adopted artifact bytes."); return a; };
  const json = (name: string, limit?: number) => deps.readJson(output(name), limit);
  const input = (role: string, hash?: string) => { const found = spec.inputs.filter(i => i.role === role && (hash === undefined || i.artifact.sha256 === hash)); if (found.length !== 1) return d3Error(`D3 requires one exact ${role} input.`); return found[0]; };
  const authority = context.freeze.cameraAuthority;
  const exactEnvelope = (report: { d3: D3Binding }) => { if (!spatialSame(report.d3, binding)) d3Error("D3 result changed its hash-bound execution binding."); };
  const checkState = async (state: GaussianState, iteration: number) => {
    if (state.datasetSha256 !== authority.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256 || state.iteration !== iteration || state.count !== 4096) d3Error("D3 normalized state changed dataset, projection, checkpoint or fixed capacity.");
    const arrays = await readNpz(blobOutput(state.tensors)); requireArrays(arrays, Object.fromEntries(state.arrays.map(a => [a.key, [...a.shape]])));
    if (arrays.scales.values.some(v => v <= 0) || arrays.opacities.values.some(v => v < 0 || v > 1) || arrays.colors.values.some(v => v < 0 || v > 1)) d3Error("D3 normalized scale, opacity or color is invalid.");
    for (let i = 0; i < state.count; i++) if (Math.abs(Math.hypot(...arrays.rotations.values.subarray(i * 4, i * 4 + 4)) - 1) > 1e-4) d3Error("D3 normalized quaternion is invalid.");
    const preview = spatialRecord(await deps.readJson(blobOutput(state.preview)), ["schema", "label", "totalCount", "stride", "indices", "positions", "scales", "rotations", "opacities", "colors"]);
    if (preview.schema !== "forensic-gaussian-preview/v1" || preview.totalCount !== state.count || preview.stride !== 1 || !spatialSame(preview.indices, Array.from({ length: 4096 }, (_, i) => i))) d3Error("D3 preview changed fixed Gaussian coverage.");
    spatialText(preview.label);
    for (const [key, array] of Object.entries(arrays)) {
      const rows = spatialArray(preview[key], 4096), width = array.shape[1] ?? 1;
      if (rows.length !== state.count) d3Error("D3 preview omitted Gaussian rows.");
      for (let i = 0; i < rows.length; i++) { const expected = Array.from(array.values.subarray(i * width, (i + 1) * width), v => v === 0 ? 0 : v); if (!spatialSame(rows[i], width === 1 ? expected[0] : expected)) d3Error("D3 preview differs from its authoritative tensor bytes."); }
    }
  };
  const scientificReport = async (name: string, stage: "training" | "render") => {
    const report = spatialRecord(await json(name)); canonicalForensicJson(report);
    const request = spatialRecord(report.request, ["action", "gpuBudgetBytes", "parameters"]);
    if (report.schema !== `forensic-spatial-d3-${stage}/v1` || report.success !== true || report.scientificQualification !== false || report.trainingPerformed !== (stage === "training") || report.scope !== GENERATOR_SPATIAL_SCOPE || !spatialSame(report.cameraAuthority, authority) || !spatialSame(request, { action: spec.analyzer.id, gpuBudgetBytes: 8589934592, parameters: spec.parameters }) || report.requestCanonicalSha256 !== forensicHash(request)) d3Error("D3 scientific report changed its request, authority or non-qualification scope.");
    for (const key of ["criteriaCanonicalSha256", "buildManifestCanonicalSha256"]) spatialSha(report[key]);
    for (const value of Object.values(spatialRecord(report.sourcePins))) spatialSha(value);
    for (const value of Object.values(spatialRecord(report.numericalFunctionSourceSha256))) spatialSha(value);
    const expectedPins = { ...spatialRecord(context.freeze.science.sourcePins), oracle: context.descriptor.oracle.sha256, diagnosticExtension: context.descriptor.diagnosticExtension.sha256, productionExtension: context.freeze.buildManifest.productionExtensionSha256 };
    if (report.criteriaCanonicalSha256 !== forensicHash(context.freeze.science) || report.buildManifestCanonicalSha256 !== forensicHash(context.freeze.buildManifest) || !spatialSame(report.sourcePins, expectedPins) || !spatialSame(report.reference, context.freeze.science.reference)) d3Error("D3 scientific report source, runtime or criteria pins differ from the frozen capsule.");
    return report;
  };
  if (binding.stage === "train") {
    const stateArtifact = output("state.json"), state = parseGaussianState(await deps.readJson(stateArtifact)); await checkState(state, 2000);
    const historyArtifact = output("training-history.json"), history = parseSpatialHistory(await deps.readJson(historyArtifact));
    const trainIds = context.freeze.training.inputs.map(i => i.artifactId);
    const camera = await deps.cameraInputs(spec.caseId, authority), frameIds = camera.dataset.frames.filter(f => f.split === "train").map(f => f.frameId);
    if (trainIds.length !== 7 || history.datasetSha256 !== authority.datasetSha256 || history.trainingSha256 !== context.descriptor.trainingProjection.sha256 || !spatialSame(history.policy, spec.parameters.policy) || history.finalStateSha256 !== stateArtifact.sha256 || history.initialization.seed !== 7 || !spatialSame(history.initialization.frameOrder, frameIds) || history.iterations.some(row => !frameIds.includes(row.frameId) || row.gaussianCount !== 4096)) d3Error("D3 history changed its complete train-only trajectory.");
    if (history.initialization.initialStateSha256 !== output("initial.npz").sha256) d3Error("D3 initialization artifact differs from history.");
    let previous: string | null = null;
    for (const [i, blob] of history.checkpoints.entries()) {
      const artifact = blobOutput(blob), checkpoint = parseGaussianCheckpoint(await deps.readJson(artifact)), step = (i + 1) * 500;
      if (checkpoint.iteration !== step || checkpoint.datasetSha256 !== authority.datasetSha256 || checkpoint.trainingSha256 !== state.trainingSha256 || checkpoint.parentCheckpointSha256 !== previous || !spatialSame(checkpoint.policy, spec.parameters.policy)) d3Error("D3 checkpoint chain changed its 500/1000/1500/2000 uninterrupted trajectory.");
      const selected = output(`state-${String(step).padStart(6, "0")}.json`);
      if (selected.sha256 !== checkpoint.stateSha256 || step === 2000 && selected.sha256 !== stateArtifact.sha256) d3Error("D3 checkpoint state differs from retained state bytes.");
      await checkState(parseGaussianState(await deps.readJson(selected)), step); blobOutput(checkpoint.optimizerState); blobOutput(checkpoint.rngState); previous = artifact.sha256;
    }
    const report = await scientificReport("d3-training.json", "training");
    if (report.completeIterations !== 2000 || !spatialSame(report.policy, spec.parameters.policy) || !spatialSame(report.checkpointSteps, [500, 1000, 1500, 2000]) || !spatialSame(report.observationSteps, D3_OBSERVATION_STEPS) || !spatialSame(report.reference, history.reference)) d3Error("D3 scientific trajectory coverage differs from unchanged history.");
    for (const [field, name] of [["originalHistory", "training-history.json"], ["initialArtifact", "initial.npz"], ["finalState", "state.json"]]) if (blobOutput(parseSpatialBlob(report[field])).id !== output(name).id) d3Error("D3 scientific report references the wrong original artifact.");
    const observations = spatialRecord(report.observations, ["basename", "sha256", "byteLength"]);
    if (observations.basename !== "d3-observations.json" || observations.sha256 !== output("d3-observations.json").sha256 || observations.byteLength !== output("d3-observations.json").byteLength) d3Error("D3 observations are not bound to their exact artifact.");
    const rows = spatialArray(await json("d3-observations.json"), D3_OBSERVATION_STEPS.length);
    if (!spatialSame(rows.map(r => spatialRecord(r).iteration), D3_OBSERVATION_STEPS) || !spatialSame(spatialArray(report.checkpoints, 4).map(r => spatialRecord(r).iteration), [500, 1000, 1500, 2000]) || report.viewSequenceCanonicalSha256 !== forensicHash(history.iterations.map(r => r.frameId))) d3Error("D3 scientific observation or view-sequence coverage differs.");
    if (!spatialSame(report.nativeBackwardCounts, Object.fromEntries(NATIVE_OPS.map(name => [name, 2000])))) d3Error("D3 scientific native-call coverage is incomplete.");
    for (const raw of rows) {
      const row = spatialRecord(raw), historic = history.iterations[(row.iteration as number) - 1]; canonicalForensicJson(row);
      if (row.frameId !== historic.frameId || row.loss !== historic.loss || row.gaussianCount !== 4096 || !spatialSame(row.rngAfterViewSelection, row.rngAfter) || !spatialSame(Object.keys(spatialRecord(row.gradients)).sort(), [...GROUPS].sort()) || !spatialSame(Object.keys(spatialRecord(row.afterConstraints)).sort(), [...GROUPS].sort()) || spatialArray(row.nativeBackward, 2).length !== 2) d3Error("D3 scientific observation differs from recorded training or gradient coverage.");
      if (!spatialSame((row.nativeBackward as Record<string, unknown>[]).map(r => r.op), NATIVE_OPS)) d3Error("D3 scientific native-operation order changed."); measurements(row);
    }
    return;
  }
  if (binding.stage === "render") {
    const stateSource = input("spatial-gaussian-state", String(spec.parameters.stateSha256)), state = parseGaussianState(await deps.readJson(stateSource.artifact));
    const renderArtifact = output("render.json"), render = parseD3Render(await deps.readJson(renderArtifact), authority); exactEnvelope(render);
    if (render.stateSha256 !== stateSource.artifact.sha256 || render.gaussianCount !== state.count || render.localizationCellSize !== state.localizationCellSize || !spatialSame(render.policy, spec.parameters.policy) || !spatialSame(render.views.map(({ rgb: _rgb, layers: _layers, ...v }) => v), spec.parameters.views)) d3Error("D3 render changed selected state, camera projection or numerical policy.");
    for (const view of render.views) {
      await checkPng(blobOutput(view.rgb), view.width, view.height);
      const layers = await readNpz(blobOutput(view.layers)); requireArrays(layers, { alpha: [view.height, view.width], depth: [view.height, view.width] });
      if (layers.alpha.values.some(v => v < 0 || v > 1) || layers.depth.values.some(v => v < 0)) d3Error("D3 render alpha or expected depth is invalid.");
    }
    const report = await scientificReport("d3-render.json", "render");
    const reference = spatialRecord(report.reference);
    if (report.checkpoint !== binding.checkpoint || blobOutput(parseSpatialBlob(report.render)).id !== renderArtifact.id || ["name", "version", "implementationSha256"].some(key => reference[key] !== render.renderer[key as keyof typeof render.renderer])) d3Error("D3 render companion differs from exact output or reference.");
    return;
  }
  if (binding.stage === "evaluate") {
    const renderSource = input("spatial-render", String(spec.parameters.renderSha256)), render = parseD3Render(await deps.readJson(renderSource.artifact), authority);
    const evaluation = parseD3Evaluation(await json("evaluation.json"), authority); exactEnvelope(evaluation);
    if (evaluation.renderSha256 !== renderSource.artifact.sha256 || evaluation.stateSha256 !== render.stateSha256 || evaluation.gaussianCount !== render.gaussianCount || evaluation.localizationCellSize !== render.localizationCellSize || !spatialSame(evaluation.policy, spec.parameters.policy) || !spatialSame(evaluation.datasetCounts, spec.parameters.datasetCounts) || !spatialSame(evaluation.views.map(v => v.frameId), render.views.map(v => v.frameId))) d3Error("D3 evaluation changed its exact frozen render or coverage.");
    const targets = spec.parameters.targets as { frameId: string; targetSha256: string }[];
    for (const [i, view] of evaluation.views.entries()) {
      const predicted = render.views[i], target = targets[i];
      if (view.frameId !== target.frameId || view.split !== predicted.split || view.width !== predicted.width || view.height !== predicted.height || view.targetSha256 !== target.targetSha256 || view.predictionSha256 !== predicted.rgb.sha256) d3Error("D3 evaluation changed target bytes, prediction or dimensions.");
      await checkPng(blobOutput(view.residual), view.width, view.height); await checkPng(blobOutput(view.mask), view.width, view.height);
      const residuals = await readNpz(blobOutput(view.residualValues)); requireArrays(residuals, { residual: [view.height, view.width] });
      if (residuals.residual.values.some(v => v < 0 || v > 1)) d3Error("D3 residual values exceed encoded display unit range.");
      checkLocalization(await deps.readJson(blobOutput(view.localization), 32 * 1024 ** 2), view.width * view.height, evaluation.localizationCellSize);
    }
    return;
  }
  const scene = parseD3Consistency(await json("consistency.json"), authority); exactEnvelope(scene);
  if (!spatialSame(scene.evaluationSha256s, spec.parameters.evaluationSha256s)) d3Error("D3 consistency changed its frozen evaluation.");
  const source = input("spatial-evaluation", scene.evaluationSha256s[0]), evaluation = parseD3Evaluation(await deps.readJson(source.artifact), authority);
  const rows = evaluation.views.map(v => ({ stateSha256: evaluation.stateSha256, frameId: v.frameId, split: v.split, metrics: v.metrics.included }));
  const held = rows.filter(r => r.split === "held-out" && r.metrics.status === "measured"), failed = rows.filter(r => r.metrics.status !== "measured").map(r => ({ stateSha256: r.stateSha256, frameId: r.frameId, reason: r.metrics.reason }));
  const observations = spatialRecord(scene.observations, ["datasetCounts", "evaluatedViewCount", "heldOutViewCount", "failedViews", "views", "gaussianCounts", "unsupportedIncludedPixels", "includedPixels", "persistentRegionCount", "persistentResiduals", "sensitivity", "dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]);
  if (!spatialSame(observations.views, rows) || observations.evaluatedViewCount !== 4 || observations.heldOutViewCount !== held.length || !spatialSame(observations.failedViews, failed) || !spatialSame(observations.datasetCounts, evaluation.datasetCounts) || !spatialSame(observations.gaussianCounts, [{ stateSha256: evaluation.stateSha256, count: evaluation.gaussianCount }]) || scene.appearance.status !== (held.length ? "measured" : "unknown") || scene.geometry.status !== "conditional" || scene.cameras.status !== "conditional" || scene.staticScene.status !== (held.length ? "not-established" : "unknown")) d3Error("D3 consistency overstates or changes exact held-out evidence.");
  for (const key of ["dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]) { const axis = spatialRecord(observations[key], ["status", "reason"]); if (axis.status !== "unknown") d3Error("D3 consistency invented a material or motion conclusion."); spatialText(axis.reason); }
  const sensitivity = spatialRecord(observations.sensitivity, ["status", "stateCount", "pairedHeldOutComparisons", "splitSensitivity", "initializationSensitivity", "numericalRepeatability"]);
  if (sensitivity.stateCount !== 1 || sensitivity.status !== "unknown") d3Error("D3 single-checkpoint consistency cannot invent a repeated-state qualification.");
  const persistent = envelope(await deps.readJson(blobOutput(parseSpatialBlob(observations.persistentResiduals)), 32 * 1024 ** 2), "forensic-spatial-d3-persistent-residuals/v1", "consistency", authority); exactEnvelope(persistent as unknown as { d3: D3Binding });
  spatialRecord(persistent, ["schema", "datasetSha256", "scope", "cameraAuthority", "d3", "method", "threshold", "minimumDistinctHeldOutViews", "cellSizeRelativeUnits", "regions", "limitations"]);
  if (persistent.method !== "model-depth-voxel-association/v1" || persistent.threshold !== .1 || persistent.minimumDistinctHeldOutViews !== 2 || persistent.cellSizeRelativeUnits !== evaluation.localizationCellSize) d3Error("D3 persistent residual conventions differ from frozen v1 math.");
  const expected = new Map<string, { stateSha256: string; key: unknown; center: unknown; views: unknown[] }>(); let low = 0, included = 0;
  for (const view of evaluation.views) {
    const localized = spatialRecord(await deps.readJson(input("spatial-localization", view.localization.sha256).artifact, 32 * 1024 ** 2));
    checkLocalization(localized, view.width * view.height, evaluation.localizationCellSize); low += localized.lowCoveragePixels as number; included += localized.includedPixels as number;
    for (const raw of spatialArray(localized.cells, 20000)) { const c = spatialRecord(raw), key = JSON.stringify(c.key); let region = expected.get(key); if (!region) { region = { stateSha256: evaluation.stateSha256, key: c.key, center: c.center, views: [] }; expected.set(key, region); } region.views.push({ frameId: view.frameId, pixelCount: c.count, residualMean: c.residualMean, residualMax: c.residualMax }); }
  }
  const expectedRegions = [...expected.values()].filter(r => r.views.length >= 2).sort((a, b) => { const x = a.key as number[], y = b.key as number[]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  if (!spatialSame(persistent.regions, expectedRegions) || observations.persistentRegionCount !== expectedRegions.length || observations.unsupportedIncludedPixels !== low || observations.includedPixels !== included) d3Error("D3 persistent regions omit, change or invent localized held-out evidence.");
}

type NpyArray = { shape: number[]; values: Float32Array };
// Bounded normalized binary checks copied without changing the frozen v1 reader.
function binaryReaders(deps: D3Dependencies) {
/** Small bounded ZIP/NPY reader for normalized float32 evidence only. No pickle,
 * executable loader, ZIP extraction, path resolution or arbitrary dtype. */
async function readNpz(artifact: ArtifactRef): Promise<Record<string, NpyArray>> {
  const data = await deps.readBytes(artifact, 64 * 1024 ** 2), end = data.length - 22;
  if (end < 0 || data.readUInt32LE(end) !== 0x06054b50 || data.readUInt16LE(end + 20) !== 0 || data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 6) !== 0) return d3Error("Normalized NPZ has unsupported ZIP layout.");
  const count = data.readUInt16LE(end + 10), centralSize = data.readUInt32LE(end + 12), centralOffset = data.readUInt32LE(end + 16);
  if (!count || count > 32 || data.readUInt16LE(end + 8) !== count || centralOffset + centralSize !== end) return d3Error("Normalized NPZ member directory is invalid.");
  const arrays: Record<string, NpyArray> = Object.create(null); let offset = centralOffset, total = 0; const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) return d3Error("Invalid NPZ central member.");
    const flags = data.readUInt16LE(offset + 8), method = data.readUInt16LE(offset + 10), compressed = data.readUInt32LE(offset + 20), size = data.readUInt32LE(offset + 24), nameLen = data.readUInt16LE(offset + 28), extraLen = data.readUInt16LE(offset + 30), commentLen = data.readUInt16LE(offset + 32), local = data.readUInt32LE(offset + 42);
    if (flags !== 0 || ![0, 8].includes(method) || offset + 46 + nameLen + extraLen + commentLen > end || (total += size) > 64 * 1024 ** 2) return d3Error("Unsupported or over-budget NPZ member.");
    const name = data.subarray(offset + 46, offset + 46 + nameLen).toString("ascii"), key = name.slice(0, -4); if (!/^[a-zA-Z][a-zA-Z0-9_]*\.npy$/.test(name) || key in arrays) return d3Error("Unsafe or duplicate NPZ array name.");
    if (local + 30 > centralOffset || data.readUInt32LE(local) !== 0x04034b50 || data.readUInt16LE(local + 8) !== method || data.readUInt16LE(local + 6) !== flags) return d3Error("NPZ local member differs from directory.");
    const localName = data.readUInt16LE(local + 26), localExtra = data.readUInt16LE(local + 28), start = local + 30 + localName + localExtra;
    if (data.subarray(local + 30, local + 30 + localName).toString("ascii") !== name || start + compressed > centralOffset) return d3Error("NPZ member data exceeds its directory.");
    if (ranges.some(([a, b]) => local < b && start + compressed > a)) return d3Error("NPZ member ranges overlap."); ranges.push([local, start + compressed]);
    const encoded = data.subarray(start, start + compressed), bytes = method === 8 ? inflateRawSync(encoded, { maxOutputLength: 64 * 1024 ** 2 }) : encoded;
    if (crc32(bytes) !== data.readUInt32LE(offset + 16)) return d3Error("NPZ member CRC differs.");
    if (bytes.length !== size || bytes.length < 12 || !bytes.subarray(0, 6).equals(Buffer.from([147, 78, 85, 77, 80, 89])) || ![1, 2].includes(bytes[6]) || bytes[7] !== 0) return d3Error("NPZ contains unsupported NPY bytes.");
    const headerStart = bytes[6] === 1 ? 10 : 12, headerLength = bytes[6] === 1 ? bytes.readUInt16LE(8) : bytes.readUInt32LE(8); if (headerLength > 8192 || headerStart + headerLength > bytes.length) return d3Error("NPY header exceeds bound.");
    const header = bytes.subarray(headerStart, headerStart + headerLength).toString("ascii"), match = /^\{\s*'descr':\s*'<f4',\s*'fortran_order':\s*False,\s*'shape':\s*\(([0-9, ]+)\),\s*\}\s*$/.exec(header);
    if (!match) return d3Error("Normalized NPY must use explicit little-endian float32 C-order.");
    const shape = match[1].split(",").map(s => s.trim()).filter(Boolean).map(Number); if (!shape.length || shape.length > 3 || shape.some(n => !Number.isSafeInteger(n) || n < 1 || n > 65536)) return d3Error("NPY dimensions exceed normalized bounds.");
    const n = shape.reduce((a, b) => a * b, 1), startValues = headerStart + headerLength; if (n * 4 !== bytes.length - startValues) return d3Error("NPY tensor length disagrees with dimensions.");
    const values = new Float32Array(n); for (let j = 0; j < n; j++) { const value = bytes.readFloatLE(startValues + j * 4); if (!Number.isFinite(value)) return d3Error("Normalized tensor contains a non-finite value."); values[j] = value; }
    arrays[key] = { shape, values }; offset += 46 + nameLen + extraLen + commentLen;
  }
  if (offset !== end) return d3Error("NPZ directory has unaccounted bytes."); return arrays;
}
function requireArrays(arrays: Record<string, NpyArray>, expected: Record<string, number[]>) { if (!spatialSame(Object.keys(arrays).sort(), Object.keys(expected).sort()) || Object.entries(expected).some(([key, shape]) => !spatialSame(arrays[key]?.shape, shape))) d3Error("Normalized tensor arrays differ from declared fields or dimensions."); }
async function checkPng(artifact: ArtifactRef, width: number, height: number) {
  const bytes = await deps.readBytes(artifact, 16 * 1024 ** 2);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.subarray(12, 16).toString("ascii") !== "IHDR" || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) d3Error("Spatial PNG dimensions differ from exact source projection.");
}
function checkLocalization(value: unknown, pixels: number, cellSize: number) {
  const r = spatialRecord(value, ["method", "cellSizeRelativeUnits", "includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels", "cells", "limitations"]);
  if (r.method !== "model-depth-voxel-association/v1" || r.cellSizeRelativeUnits !== cellSize) d3Error("Localization changed conditional model-space convention.");
  for (const key of ["includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels"]) spatialNumber(r[key], 0, pixels, true);
  if ((r.highResidualPixels as number) > (r.includedPixels as number) || (r.unsupportedHighResidualPixels as number) > (r.highResidualPixels as number) || (r.lowCoveragePixels as number) > (r.includedPixels as number)) d3Error("Localization coverage is contradictory.");
  let count = 0; const keys = new Set<string>();
  for (const raw of spatialArray(r.cells, 20000)) {
    const c = spatialRecord(raw, ["key", "count", "residualMean", "residualMax", "center"]), key = spatialArray(c.key, 3), center = spatialArray(c.center, 3); if (key.length !== 3 || center.length !== 3) d3Error("Localization cell geometry is incomplete.");
    key.forEach(v => spatialNumber(v, -1e12, 1e12, true)); center.forEach(v => spatialNumber(v));
    if (keys.has(JSON.stringify(key))) d3Error("Localization repeats a voxel."); keys.add(JSON.stringify(key));
    if (center.some((v, i) => Math.abs((v as number) - ((key[i] as number) + 0.5) * cellSize) > 1e-6 * Math.max(1, Math.abs(v as number)))) d3Error("Localization center differs from its voxel.");
    spatialNumber(c.count, 1, pixels, true); spatialNumber(c.residualMean, 0, 1); spatialNumber(c.residualMax, c.residualMean as number, 1); count += c.count as number;
  }
  if (count !== (r.highResidualPixels as number) - (r.unsupportedHighResidualPixels as number)) d3Error("Localization silently omitted high-residual pixels."); spatialArray(r.limitations, 256).forEach(v => spatialText(v));
}

return { readNpz, requireArrays, checkPng, checkLocalization };
}

const CRC32_TABLE = Array.from({ length: 256 }, (_, value) => { let crc = value; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); return crc >>> 0; });
function crc32(bytes: Uint8Array): number { let crc = 0xffffffff; for (const value of bytes) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ value) & 255]; return (crc ^ 0xffffffff) >>> 0; }
