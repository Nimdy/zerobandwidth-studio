import "server-only";
import { inflateRawSync } from "node:zlib";
import type { ArtifactRef, ExperimentSpec } from "./contracts";
import { canonicalForensicJson, forensicHash, forensicByteHash } from "./canonical";
import { GENERATOR_SPATIAL_SCOPE } from "./generator-camera-contracts";
import { SPATIAL_SCOPE, parseGaussianState, parseGaussianCheckpoint, parseSpatialHistory, parseSpatialRender, parseSpatialEvaluation, parseSceneConsistency, parseSpatialBlob, spatialRecord, spatialArray, spatialNumber, spatialText, spatialSha, spatialFrameId, type SpatialRender, type SpatialEvaluation, type SceneConsistency, type SpatialBlob, type GaussianState, type SpatialHistory } from "./spatial-types";
import { spatialSame } from "./spatial-read-server";
import { oracleOrientDependencies, oracleOrientBoundContext, oracleOrientError, parseOracleOrientBinding, parseOracleOrientCameraAuthority, revalidateOracleOrientInputs, type OracleOrientBinding, type OracleOrientCameraAuthority, type OracleOrientContext, type OracleOrientDependencies } from "./oracle-orient-inputs";

type Envelope<S extends string> = { readonly schema: S; readonly scope: typeof GENERATOR_SPATIAL_SCOPE; readonly cameraAuthority: OracleOrientCameraAuthority; readonly oracleOrient: OracleOrientBinding; readonly oracleAuthority: "ORACLE_SYNTHETIC_DIAGNOSTIC"; readonly diagnosticLabel: "ORACLE / PRIVILEGED DIAGNOSTIC"; readonly privilegedGeometryUsed: boolean; readonly scientificQualification: false; readonly productionInitializationEligible: false; readonly geometryReadThisStage: boolean };
export type OracleOrientRender = Omit<SpatialRender, "schema" | "scope"> & Envelope<"forensic-spatial-oracle-orient-render/v1">;
export type OracleOrientEvaluation = Omit<SpatialEvaluation, "schema" | "scope"> & Envelope<"forensic-spatial-oracle-orient-evaluation/v1">;
export type OracleOrientConsistency = Omit<SceneConsistency, "schema" | "scope"> & Envelope<"forensic-spatial-oracle-orient-consistency/v1">;
export type LegacyHistoryInitialization = SpatialHistory["initialization"] & { readonly method: "train-camera-frustum-v1" };
export type OracleHistoryInitialization = SpatialHistory["initialization"] & {
  readonly method: "oracle-train-ray-first-hit-centers-only/v1" | "oracle-train-ray-first-hit-centers-surface-normal-orient/v1";
  readonly seed: number;
  readonly initialStateSha256: string;
  readonly frameOrder: readonly string[];
  readonly depthPolicy: string;
  readonly depthBoundsByFrame: readonly { readonly frameId: string; readonly nearCameraZ: number; readonly farCameraZ: number }[];
  readonly maskedPixelsExcluded: readonly { readonly frameId: string; readonly excludedPixels: number }[];
  readonly baselineMethod: "train-camera-frustum-v1";
  readonly oracleAuthority: "ORACLE_SYNTHETIC_DIAGNOSTIC";
  readonly diagnosticLabel: "ORACLE / PRIVILEGED DIAGNOSTIC";
  readonly privilegedGeometryUsed: true;
  readonly productionInitializationEligible: false;
};
export type OracleOrientHistory = Omit<SpatialHistory, "schema" | "initialization"> & Omit<Envelope<"forensic-spatial-oracle-orient-history/v1">, "scope"> & {
  readonly initialization: LegacyHistoryInitialization | OracleHistoryInitialization;
};
function envelope(value: unknown, schema: string, stage: OracleOrientBinding["stage"], authority?: OracleOrientCameraAuthority) {
  const r = spatialRecord(value), actualAuthority = parseOracleOrientCameraAuthority(r.cameraAuthority), binding = parseOracleOrientBinding(r.oracleOrient);
  if (r.schema !== schema || r.scope !== GENERATOR_SPATIAL_SCOPE || binding.stage !== stage || authority && !spatialSame(actualAuthority, authority)) oracleOrientError("OracleOrient result changed its explicit generator camera authority, scope or stage.");
  if (r.oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || r.diagnosticLabel !== "ORACLE / PRIVILEGED DIAGNOSTIC" || r.privilegedGeometryUsed !== true || r.productionInitializationEligible !== false || r.scientificQualification !== false || r.geometryReadThisStage !== false) oracleOrientError("Result lost its explicit privileged diagnostic classification.");
  if ("gaussianCount" in r && r.gaussianCount !== 4096) oracleOrientError("OracleOrient result count differs from its bound arm.");
  if (r.datasetSha256 !== actualAuthority.datasetSha256) oracleOrientError("OracleOrient result dataset differs from camera authority.");
  return r;
}
/** Only the numerical body is projected into the frozen v1 parser in memory.
 * That projection is never stored, returned or represented as an F4 result. */
function numerical(value: Record<string, unknown>, schema: string) {
  const { cameraAuthority: _authority, oracleOrient: _binding, oracleAuthority: _oracle, diagnosticLabel: _label, privilegedGeometryUsed: _privileged, productionInitializationEligible: _production, scientificQualification: _qualification, geometryReadThisStage: _geometryRead, ...body } = value;
  return { ...body, schema, scope: SPATIAL_SCOPE };
}
export function parseOracleOrientRender(value: unknown, authority?: OracleOrientCameraAuthority): OracleOrientRender {
  const r = envelope(value, "forensic-spatial-oracle-orient-render/v1", "render", authority);
  parseSpatialRender(numerical(r, "forensic-spatial-render/v1"));
  const views = r.views as SpatialRender["views"];
  if (views.some(v => v.split !== views[0].split || !["held-out", "validation"].includes(v.split)) || views.length !== (views[0].split === "held-out" ? 4 : 1)) oracleOrientError("OracleOrient render must retain all four held-out views or the one validation view.");
  return structuredClone(value) as OracleOrientRender;
}
export function parseOracleOrientEvaluation(value: unknown, authority?: OracleOrientCameraAuthority): OracleOrientEvaluation {
  const r = envelope(value, "forensic-spatial-oracle-orient-evaluation/v1", "evaluate", authority);
  parseSpatialEvaluation(numerical(r, "forensic-spatial-evaluation/v1"));
  const views = r.views as SpatialEvaluation["views"];
  if (views.some(v => v.split !== views[0].split || !["held-out", "validation"].includes(v.split)) || views.length !== (views[0].split === "held-out" ? 4 : 1) || !spatialSame(r.datasetCounts, { registered: 12, train: 7, validation: 1, heldOut: 4, rejected: 0 })) oracleOrientError("OracleOrient evaluation changed its complete 7/1/4 observation coverage.");
  return structuredClone(value) as OracleOrientEvaluation;
}
export function parseOracleOrientConsistency(value: unknown, authority?: OracleOrientCameraAuthority): OracleOrientConsistency {
  const r = envelope(value, "forensic-spatial-oracle-orient-consistency/v1", "consistency", authority);
  parseSceneConsistency(numerical(r, "forensic-scene-consistency/v1"));
  if ((r.evaluationSha256s as unknown[]).length !== 1) oracleOrientError("OracleOrient descriptive consistency consumes one held-out evaluation at one checkpoint.");
  return structuredClone(value) as OracleOrientConsistency;
}
export function parseOracleOrientHistory(value: unknown, authority: OracleOrientCameraAuthority, binding: OracleOrientBinding): OracleOrientHistory {
  parseOracleOrientCameraAuthority(authority); parseOracleOrientBinding(binding);
  const r = spatialRecord(value), { cameraAuthority, oracleOrient, oracleAuthority, diagnosticLabel, privilegedGeometryUsed, productionInitializationEligible, scientificQualification, geometryReadThisStage, ...body } = r;
  if (binding.stage !== "train" || r.schema !== "forensic-spatial-oracle-orient-history/v1" || !spatialSame(cameraAuthority, authority) || !spatialSame(oracleOrient, binding) || oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || diagnosticLabel !== "ORACLE / PRIVILEGED DIAGNOSTIC" || privilegedGeometryUsed !== true || productionInitializationEligible !== false || scientificQualification !== false || geometryReadThisStage !== true) oracleOrientError("Oracle initialization history changed privileged scope or binding.");
  let initialization = body.initialization;
  {
    const expectedMethod = binding.arm === "orient" ? "oracle-train-ray-first-hit-centers-surface-normal-orient/v1" : "oracle-train-ray-first-hit-centers-only/v1";
    const i = spatialRecord(initialization, ["method", "seed", "initialStateSha256", "frameOrder", "depthPolicy", "depthBoundsByFrame", "maskedPixelsExcluded", "baselineMethod", "oracleAuthority", "diagnosticLabel", "privilegedGeometryUsed", "productionInitializationEligible"]);
    if (i.method !== expectedMethod || i.baselineMethod !== "train-camera-frustum-v1" || i.oracleAuthority !== oracleAuthority || i.diagnosticLabel !== diagnosticLabel || i.privilegedGeometryUsed !== true || i.productionInitializationEligible !== false) oracleOrientError("Oracle initialization history changed its explicit initializer contract.");
    spatialText(i.depthPolicy);
    const frames = spatialArray(i.frameOrder, 15); frames.forEach(spatialFrameId);
    const bounds = spatialArray(i.depthBoundsByFrame, 15), excluded = spatialArray(i.maskedPixelsExcluded, 15);
    if (bounds.length !== frames.length || excluded.length !== frames.length) oracleOrientError("Oracle initializer metadata omits a TRAIN frame.");
    for (const [index, frameId] of frames.entries()) {
      const b = spatialRecord(bounds[index], ["frameId", "nearCameraZ", "farCameraZ"]), e = spatialRecord(excluded[index], ["frameId", "excludedPixels"]);
      if (b.frameId !== frameId || e.frameId !== frameId) oracleOrientError("Oracle initializer metadata changed its TRAIN frame order.");
      spatialNumber(b.nearCameraZ); spatialNumber(b.farCameraZ); spatialNumber(e.excludedPixels, 0, Number.MAX_SAFE_INTEGER, true);
    }
    const { baselineMethod, oracleAuthority: _oracle, diagnosticLabel: _label, privilegedGeometryUsed: _privileged, productionInitializationEligible: _production, ...common } = i;
    // The oracle contract is validated above. Reuse only the legacy numerical
    // body checks; this private projection is never returned or persisted.
    initialization = { ...common, method: baselineMethod };
  }
  parseSpatialHistory({ ...body, initialization, schema: "forensic-spatial-history/v1" });
  return structuredClone(value) as OracleOrientHistory;
}

export const ORACLE_ORIENT_PREFLIGHT_OUTPUTS = ["oracle-orient-witness.json", "oracle-orient-arrays.npz", "oracle-orient-preflight.json"] as const;
export const ORACLE_ORIENT_TRAINING_EXTRAS = [
  ...Array.from({ length: 10 }, (_, i) => `oracle-orient-observations-${String(i).padStart(2, "0")}.json`),
  "oracle-orient-witness.json", "oracle-orient-arrays.npz", "oracle-orient-training.json",
] as const;
export const ORACLE_ORIENT_OBSERVATION_STEPS = Array.from({ length: 1000 }, (_, i) => i + 1);
export const ORACLE_ORIENT_HISTORICAL_OBSERVATION_STEPS = [1, 2, 5, 10, 25, 50, ...Array.from({ length: 10 }, (_, i) => (i + 1) * 100)];
const GROUPS = ["positions", "logScales", "rotations", "opacityLogits", "colorLogits"];
const NATIVE_OPS = ["rasterize_to_pixels_3dgs_bwd", "projection_ewa_3dgs_fused_bwd"];
function measurements(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(measurements); return; }
  if (!value || typeof value !== "object") return;
  const r = spatialRecord(value);
  if ("finite" in r) {
    spatialRecord(r, ["sha256", "dtype", "shape", "l2", "maxAbs", "finite"]); spatialSha(r.sha256);
    if (r.finite !== true || !["<f4", "<f8", "<i4", "<i8", "<u2", "<u4", "<u8", "|u1"].includes(r.dtype as string)) oracleOrientError("OracleOrient defined scientific tensor is non-finite or has an unsupported dtype.");
    spatialArray(r.shape, 5).forEach(n => spatialNumber(n, 0, 16384 * 768, true)); spatialNumber(r.l2, 0, Number.MAX_VALUE); spatialNumber(r.maxAbs, 0, Number.MAX_VALUE);
  } else Object.values(r).forEach(measurements);
}

export async function validateOracleOrientOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], context: OracleOrientContext, deps = oracleOrientDependencies): Promise<void> {
  const binding = oracleOrientBoundContext(spec.caseId, spec.analyzer.id, spec.parameters.oracleOrient, context);
  await revalidateOracleOrientInputs(spec, context, deps);
  const { readNpz, requireArrays, checkPng, checkLocalization } = binaryReaders(deps);
  const output = (name: string) => deps.output(spec, attemptId, outputs, name).output;
  const blobOutput = (blob: SpatialBlob) => { const a = output(blob.basename); if (a.sha256 !== blob.sha256 || a.byteLength !== blob.byteLength) oracleOrientError("OracleOrient descriptor differs from exact adopted artifact bytes."); return a; };
  const json = (name: string, limit?: number) => deps.readJson(output(name), limit);
  const input = (role: string, hash?: string) => { const found = spec.inputs.filter(i => i.role === role && (hash === undefined || i.artifact.sha256 === hash)); if (found.length !== 1) return oracleOrientError(`OracleOrient requires one exact ${role} input.`); return found[0]; };
  const authority = context.freeze.cameraAuthority;
  const exactEnvelope = (report: { oracleOrient: OracleOrientBinding }) => { if (!spatialSame(report.oracleOrient, binding)) oracleOrientError("OracleOrient result changed its hash-bound execution binding."); };
  const checkState = async (state: GaussianState, iteration: number) => {
    if (state.datasetSha256 !== authority.datasetSha256 || state.trainingSha256 !== context.descriptor.trainingProjection.sha256 || state.iteration !== iteration || state.count !== 4096) oracleOrientError("OracleOrient normalized state changed dataset, projection, checkpoint or fixed oracleOrient.");
    const arrays = await readNpz(blobOutput(state.tensors)); requireArrays(arrays, Object.fromEntries(state.arrays.map(a => [a.key, [...a.shape]])));
    if (arrays.scales.values.some(v => v <= 0) || arrays.opacities.values.some(v => v < 0 || v > 1) || arrays.colors.values.some(v => v < 0 || v > 1)) oracleOrientError("OracleOrient normalized scale, opacity or color is invalid.");
    for (let i = 0; i < state.count; i++) if (Math.abs(Math.hypot(...arrays.rotations.values.subarray(i * 4, i * 4 + 4)) - 1) > 1e-4) oracleOrientError("OracleOrient normalized quaternion is invalid.");
    const preview = spatialRecord(await deps.readJson(blobOutput(state.preview)), ["schema", "label", "totalCount", "stride", "indices", "positions", "scales", "rotations", "opacities", "colors"]);
    const stride = Math.max(1, Math.ceil(state.count / 4096)), indices = Array.from({ length: Math.ceil(state.count / stride) }, (_, i) => i * stride);
    if (preview.schema !== "forensic-gaussian-preview/v1" || preview.totalCount !== state.count || preview.stride !== stride || !spatialSame(preview.indices, indices)) oracleOrientError("OracleOrient preview changed fixed Gaussian coverage.");
    spatialText(preview.label);
    for (const [key, array] of Object.entries(arrays)) {
      const rows = spatialArray(preview[key], 4096), width = array.shape[1] ?? 1;
      if (rows.length !== indices.length) oracleOrientError("OracleOrient preview omitted Gaussian rows.");
      for (let i = 0; i < rows.length; i++) { const expected = Array.from(array.values.subarray(indices[i] * width, (indices[i] + 1) * width), v => v === 0 ? 0 : v); if (!spatialSame(rows[i], width === 1 ? expected[0] : expected)) oracleOrientError("OracleOrient preview differs from its authoritative tensor bytes."); }
    }
  };
  const checkInitialization = async (report: Record<string, unknown>) => {
    const initialization = spatialRecord(report.initialization, ["witness", "arrays", "scientificSha256"]);
    const artifact = (value: unknown, basename: string) => { const r = spatialRecord(value, ["basename", "sha256", "byteLength"]); if (r.basename !== basename) oracleOrientError("Initializer evidence has a substituted basename."); return blobOutput(parseSpatialBlob({ ...r, mediaType: basename.endsWith(".npz") ? "application/x-npz" : "application/json" })); };
    const witnessArtifact = artifact(initialization.witness, "oracle-orient-witness.json"), tensors = artifact(initialization.arrays, "oracle-orient-arrays.npz");
    if (tensors.byteLength > 4 * 1024 ** 2) oracleOrientError("Initializer array archive exceeds its explicit four-MiB bound.");
    const raw = await deps.readBytes(witnessArtifact, 6 * 1024 ** 2), witness = spatialRecord(JSON.parse(raw.toString("utf8")));
    if (initialization.scientificSha256 !== forensicByteHash(raw) || report.initializationScientificSha256 !== initialization.scientificSha256 || raw[0] !== 123 || raw.at(-1) !== 125) oracleOrientError("Initializer scientific identity differs from exact witness bytes.");
    const orient = binding.arm === "orient";
    const expectedWitnessSchema = orient ? "forensic-spatial-oracle-orient-witness/v1" : "forensic-spatial-oracle-init-witness/v1";
    if (witness.schema !== expectedWitnessSchema || witness.count !== 4096 || witness.oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || witness.label !== "ORACLE / PRIVILEGED DIAGNOSTIC" || witness.privilegedGeometryUsed !== true || witness.productionInitializationEligible !== false || witness.geometrySha256 !== context.descriptor.geometryProjection.sha256) oracleOrientError("Initializer witness lost privileged scope or fixed row coverage.");
    const checkKeys = orient
      ? ["shadowInitializationExact", "independentHitExact", "emissionExact", "nonPositionExact", "nonPositionExceptRotationsExact", "missPositionsExact", "missRotationsExact", "missScalesExact", "orientationExact", "controlBridgeExact", "rngExact", "rowIdentityExact"]
      : ["shadowInitializationExact", "independentHitExact", "emissionExact", "nonPositionExact", "missPositionsExact", "rngExact", "rowIdentityExact"];
    const checks = spatialRecord(witness.checks, checkKeys);
    if (orient) {
      if (checks.nonPositionExact !== false || checks.nonPositionExceptRotationsExact !== true || checks.missRotationsExact !== true || checks.missScalesExact !== true || checks.orientationExact !== true || (checks.controlBridgeExact !== true && checks.controlBridgeExact !== null)) oracleOrientError("Orientation initializer scientific checks are incomplete or failed.");
      for (const key of ["shadowInitializationExact", "independentHitExact", "emissionExact", "missPositionsExact", "rngExact", "rowIdentityExact"]) if (checks[key] !== true) oracleOrientError("Orientation initializer scientific checks are incomplete or failed.");
    } else if (Object.entries(checks).some(([, v]) => v !== true)) oracleOrientError("Initializer scientific checks are incomplete or failed.");
    const arrays = await readNpz(tensors, true), descriptors = spatialRecord(witness.arrays);
    const shapes: Record<string, number[]> = { rowIds: [4096], viewIndices: [4096], surfaceIds: [4096], pixels: [4096, 2], originalDepths: [4096], emissionDepths: [4096], displacementMagnitudes: [4096], rayOrigins: [4096, 3], rayDirections: [4096, 3], roundingDisplacement: [4096, 3], displacements: [4096, 3] };
    if (orient) { shapes.orientationApplied = [4096]; shapes.unitNormals = [4096, 3]; shapes.angularCorrectionDegrees = [4096]; shapes.referenceAxisIndex = [4096]; shapes.quaternionSignFlips = [4096]; }
    for (const prefix of ["baseline_", "actual_"]) for (const group of GROUPS) shapes[prefix + group] = group === "opacityLogits" ? [4096] : [4096, group === "rotations" ? 4 : 3];
    requireArrays(arrays, shapes);
    if (!spatialSame(Object.keys(descriptors).sort(), Object.keys(shapes).sort())) oracleOrientError("Initializer tensor descriptors omit retained arrays.");
    for (const [name, a] of Object.entries(arrays)) {
      const d = spatialRecord(descriptors[name]); measurements(d);
      const dtype = name.endsWith("positions") || name.endsWith("logScales") || name.endsWith("rotations") || name.endsWith("opacityLogits") || name.endsWith("colorLogits") ? "<f4" : ["rowIds", "viewIndices", "surfaceIds", "orientationApplied", "referenceAxisIndex", "quaternionSignFlips"].includes(name) ? "<i8" : "<f8";
      if (a.dtype !== dtype || d.dtype !== dtype || d.sha256 !== forensicByteHash(a.raw) || !spatialSame(d.shape, a.shape)) oracleOrientError("Initializer tensor bytes differ from declared scientific descriptors.");
    }
    const baseline = spatialRecord(witness.baselineInitial), actual = spatialRecord(witness.actualInitial);
    if (!spatialSame(Object.keys(baseline).sort(), [...GROUPS].sort()) || !spatialSame(Object.keys(actual).sort(), [...GROUPS].sort())) oracleOrientError("Initializer omitted one of five raw parameter families.");
    for (const group of GROUPS) {
      const mayDiffer = group === "positions" || (orient && group === "rotations");
      if (!spatialSame(baseline[group], descriptors["baseline_" + group]) || !spatialSame(actual[group], descriptors["actual_" + group]) || !mayDiffer && !arrays["baseline_" + group].raw.equals(arrays["actual_" + group].raw)) oracleOrientError("Initialization changed a forbidden family or baseline bytes.");
    }
    if (!spatialSame(report.initial, actual) || !spatialSame(report.baselineInitial, baseline) || report.nonPositionExact !== !orient || !spatialSame(report.numpyRngAfterInitialization, witness.numpyRngAfterInitialization)) oracleOrientError("Initializer report changed its exact initial families or RNG.");
    if (orient && report.nonPositionExceptRotationsExact !== true) oracleOrientError("Orientation report lost its non-position-except-rotations identity.");
    if (binding.stage === "train") {
      const initial = await readNpz(output("initial.npz")); requireArrays(initial, Object.fromEntries(GROUPS.map(g => [g, shapes["actual_" + g]])));
      for (const group of GROUPS) if (!initial[group].raw.equals(arrays["actual_" + group].raw)) oracleOrientError("Actual optimizer initialization differs from witnessed initializer bytes.");
    }
    const camera = await deps.cameraInputs(spec.caseId, authority), frameIds = camera.dataset.frames.filter(f => f.split === "train").map(f => f.frameId);
    const rows = spatialArray(witness.rows, 4096).map(v => spatialRecord(v)); if (rows.length !== 4096) oracleOrientError("Initializer omitted row witnesses.");
    let hits = 0, moved = 0;
    for (const [i, row] of rows.entries()) {
      const viewIndex = arrays.viewIndices.values[i], surface = arrays.surfaceIds.values[i];
      if (arrays.rowIds.values[i] !== i || row.rowId !== i || !Number.isInteger(viewIndex) || viewIndex < 0 || viewIndex > 6 || row.viewIndex !== viewIndex || row.frameId !== frameIds[viewIndex] || row.queryPerformed !== true || row.surfaceId !== (surface === -1 ? null : surface) || !Number.isInteger(surface) || surface < -1 || surface > 15) oracleOrientError("Initializer row identity, TRAIN ray or surface coverage differs.");
      const before = Array.from(arrays.baseline_positions.values.subarray(i * 3, i * 3 + 3), v => v === 0 ? 0 : v), after = Array.from(arrays.actual_positions.values.subarray(i * 3, i * 3 + 3), v => v === 0 ? 0 : v);
      const beforeBytes = arrays.baseline_positions.raw.subarray(i * 12, i * 12 + 12), afterBytes = arrays.actual_positions.raw.subarray(i * 12, i * 12 + 12);
      const changed = !beforeBytes.equals(afterBytes);
      if (row.originalCenterFloat32Hex !== beforeBytes.toString("hex") || row.actualCenterFloat32Hex !== afterBytes.toString("hex") || row.rayOriginFloat64Hex !== arrays.rayOrigins.raw.subarray(i * 24, i * 24 + 24).toString("hex") || row.rayDirectionFloat64Hex !== arrays.rayDirections.raw.subarray(i * 24, i * 24 + 24).toString("hex")) oracleOrientError("Initializer row loses exact signed center or ray bits.");
      if (!spatialSame(row.originalCenter, before) || !spatialSame(row.actualCenter, after) || row.moved !== changed || surface === -1 && changed || !spatialSame(row.pixel, Array.from(arrays.pixels.values.subarray(i * 2, i * 2 + 2)))) oracleOrientError("Initializer witness differs from raw center/pixel bytes or changed a miss.");
      if (orient) {
        const applied = arrays.orientationApplied.values[i];
        const refAxis = arrays.referenceAxisIndex.values[i];
        const signFlip = arrays.quaternionSignFlips.values[i];
        if (surface === -1) {
          if (applied !== 0 || refAxis !== -1 || signFlip !== 0 || arrays.angularCorrectionDegrees.values[i] !== 0 || arrays.unitNormals.values[i * 3] !== 0 || arrays.unitNormals.values[i * 3 + 1] !== 0 || arrays.unitNormals.values[i * 3 + 2] !== 0 || !arrays.baseline_rotations.raw.subarray(i * 16, i * 16 + 16).equals(arrays.actual_rotations.raw.subarray(i * 16, i * 16 + 16)) || !arrays.baseline_logScales.raw.subarray(i * 12, i * 12 + 12).equals(arrays.actual_logScales.raw.subarray(i * 12, i * 12 + 12))) oracleOrientError("Miss row received orientation.");
        } else {
          if (applied !== 1 || !Number.isInteger(refAxis) || refAxis < 0 || refAxis > 2 || (signFlip !== 0 && signFlip !== 1)) oracleOrientError("Hit-row orientation metadata is invalid.");
          const nHat: [number, number, number] = [arrays.unitNormals.values[i * 3], arrays.unitNormals.values[i * 3 + 1], arrays.unitNormals.values[i * 3 + 2]];
          const nLen = hypot3(nHat[0], nHat[1], nHat[2]);
          if (!Number.isFinite(nLen) || Math.abs(nLen - 1) >= 1e-9) oracleOrientError("Recorded unit normal is not unit.");
          const { quaternion, referenceAxis, signFlip: expectedFlip } = quaternionFromNormal(nHat);
          if (refAxis !== referenceAxis || signFlip !== expectedFlip) oracleOrientError("Recorded tangent reference axis or quaternion sign flip differs.");
          const next = arrays.actual_rotations.values.subarray(i * 4, i * 4 + 4);
          for (let j = 0; j < 4; j++) if (next[j] !== quaternion[j]) oracleOrientError("Orientation formula differs.");
          if (!arrays.baseline_logScales.raw.subarray(i * 12, i * 12 + 12).equals(arrays.actual_logScales.raw.subarray(i * 12, i * 12 + 12))) oracleOrientError("Orientation mutated logScales.");
        }
      }
      if (surface !== -1) hits++; if (changed) moved++;
    }
    const summary = spatialRecord(witness.summary);
    if (summary.rows !== 4096 || summary.moved !== moved || summary.hits !== hits || summary.misses !== 4096 - hits || !spatialSame(witness.numpyRngAfterInitialization, context.freeze.science.pairedViewRngState)) oracleOrientError("Initializer summary or post-initialization RNG differs.");
    if (orient) {
      const controlBridge = witness.controlBridgeScientificSha256;
      spatialSha(controlBridge);
      if (context.descriptor.geometryProjection.sha256 === "04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e" && controlBridge !== "f1f370bbb96aa13bf4db2b3a3bc08b375ac42aacb360a4c91abbcc8e2bc843ca") oracleOrientError("Orientation witness control-bridge digest differs from the sealed center-only pin.");
    }
  };
  const scientificReport = async (name: string, stage: "preflight" | "training" | "render") => {
    const report = spatialRecord(await json(name, 1024 ** 2)); canonicalForensicJson(report);
    const request = spatialRecord(report.request, ["action", ...(stage === "preflight" ? [] : ["gpuBudgetBytes"]), "parameters"]);
    if (report.schema !== (stage === "preflight" ? "forensic-spatial-oracle-orient-preflight/v1" : stage === "training" ? "forensic-spatial-oracle-orient-training/v1" : "forensic-spatial-oracle-orient-render-report/v1") || report.success !== true || report.scientificQualification !== false || report.trainingPerformed !== (stage === "training") || report.scope !== GENERATOR_SPATIAL_SCOPE || !spatialSame(report.cameraAuthority, authority) || !spatialSame(request, { action: spec.analyzer.id, ...(stage === "preflight" ? {} : { gpuBudgetBytes: 8589934592 }), parameters: spec.parameters }) || report.requestCanonicalSha256 !== forensicHash(request)) oracleOrientError("OracleOrient scientific report changed its request, authority or non-qualification scope.");
    if (report.oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || report.diagnosticLabel !== "ORACLE / PRIVILEGED DIAGNOSTIC" || report.privilegedGeometryUsed !== true || report.productionInitializationEligible !== false || report.geometryReadThisStage !== (stage !== "render") || !spatialSame(report.design, context.freeze.design)) oracleOrientError("Scientific report lost privileged scope or design.");
    for (const key of ["criteriaCanonicalSha256", ...(stage === "preflight" ? [] : ["buildManifestCanonicalSha256"])]) spatialSha(report[key]);
    for (const value of Object.values(spatialRecord(report.sourcePins))) spatialSha(value);
    for (const value of Object.values(spatialRecord(report.numericalFunctionSourceSha256))) spatialSha(value);
    const expectedPins = { ...spatialRecord(context.freeze.science.sourcePins), oracle: context.descriptor.oracle.sha256, geometryImplementation: context.freeze.science.geometryImplementationSha256, diagnosticExtension: context.descriptor.diagnosticExtension.sha256, productionExtension: context.freeze.buildManifest.productionExtensionSha256 };
    if (report.criteriaCanonicalSha256 !== forensicHash(stage === "render" ? { ...context.freeze.science, allowedViews: spec.parameters.views } : context.freeze.science) || stage !== "preflight" && (report.buildManifestCanonicalSha256 !== forensicHash(context.freeze.buildManifest) || !spatialSame(report.reference, context.freeze.science.reference)) || !spatialSame(report.sourcePins, expectedPins)) oracleOrientError("OracleOrient scientific report source, runtime or criteria pins differ from the frozen capsule.");
    return report;
  };
  if (binding.stage === "preflight") {
    const report = await scientificReport("oracle-orient-preflight.json", "preflight");
    if (report.completeIterations !== 0 || report.nonPositionExact !== false || report.nonPositionExceptRotationsExact !== true || report.geometrySha256 !== context.descriptor.geometryProjection.sha256 || report.viewSequenceCanonicalSha256 !== forensicHash(context.freeze.science.pairedViewSequence)) oracleOrientError("CPU preflight performed training or changed its frozen TRAIN sequence/geometry.");
    spatialSha(report.controlBridgeScientificSha256);
    if (context.descriptor.geometryProjection.sha256 === "04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e" && report.controlBridgeScientificSha256 !== "f1f370bbb96aa13bf4db2b3a3bc08b375ac42aacb360a4c91abbcc8e2bc843ca") oracleOrientError("CPU preflight control-bridge digest differs from the sealed center-only pin.");
    await checkInitialization(report); return;
  }
  if (binding.stage === "train") {
    const stateArtifact = output("state.json"), state = parseGaussianState(await deps.readJson(stateArtifact)); await checkState(state, 1000);
    const historyArtifact = output("training-history.json"), history = parseOracleOrientHistory(await deps.readJson(historyArtifact), authority, binding);
    const trainIds = context.freeze.training.inputs.map(i => i.artifactId);
    const camera = await deps.cameraInputs(spec.caseId, authority), frameIds = camera.dataset.frames.filter(f => f.split === "train").map(f => f.frameId);
    if (trainIds.length !== 7 || history.datasetSha256 !== authority.datasetSha256 || history.trainingSha256 !== context.descriptor.trainingProjection.sha256 || !spatialSame(history.policy, spec.parameters.policy) || history.finalStateSha256 !== stateArtifact.sha256 || history.initialization.seed !== 7 || !spatialSame(history.initialization.frameOrder, frameIds) || history.iterations.some(row => !frameIds.includes(row.frameId) || row.gaussianCount !== 4096)) oracleOrientError("OracleOrient history changed its complete train-only trajectory.");
    if (history.initialization.initialStateSha256 !== output("initial.npz").sha256) oracleOrientError("OracleOrient initialization artifact differs from history.");
    let previous: string | null = null;
    for (const [i, blob] of history.checkpoints.entries()) {
      const artifact = blobOutput(blob), checkpoint = parseGaussianCheckpoint(await deps.readJson(artifact)), step = (i + 1) * 500;
      if (checkpoint.iteration !== step || checkpoint.datasetSha256 !== authority.datasetSha256 || checkpoint.trainingSha256 !== state.trainingSha256 || checkpoint.parentCheckpointSha256 !== previous || !spatialSame(checkpoint.policy, spec.parameters.policy)) oracleOrientError("OracleOrient checkpoint chain changed its 500/1000 uninterrupted trajectory.");
      const selected = output(`state-${String(step).padStart(6, "0")}.json`);
      if (selected.sha256 !== checkpoint.stateSha256 || step === 1000 && selected.sha256 !== stateArtifact.sha256) oracleOrientError("OracleOrient checkpoint state differs from retained state bytes.");
      await checkState(parseGaussianState(await deps.readJson(selected)), step); blobOutput(checkpoint.optimizerState); blobOutput(checkpoint.rngState); previous = artifact.sha256;
    }
    const report = await scientificReport("oracle-orient-training.json", "training");
    if (report.completeIterations !== 1000 || !spatialSame(report.policy, spec.parameters.policy) || !spatialSame(report.checkpointSteps, [500, 1000]) || !spatialSame(report.observationSteps, ORACLE_ORIENT_OBSERVATION_STEPS) || !spatialSame(report.historicalObservationSteps, ORACLE_ORIENT_HISTORICAL_OBSERVATION_STEPS) || !spatialSame(report.design, context.freeze.design) || !spatialSame(report.reference, history.reference)) oracleOrientError("OracleOrient scientific trajectory coverage differs from unchanged history.");
    const gates = spatialArray(report.nativeGates, 2);
    if (!spatialSame(gates.map(g => spatialRecord(g).iteration), [1, 501])) oracleOrientError("OracleOrient native compatibility gates must cover iterations 1 and 501.");
    for (const raw of gates) {
      const gate = spatialRecord(raw, ["iteration", "gaussianCount", "collectorCalls", "collectorRepeatExact", "reducerRepeatExact", "cpuSerialExact", "inputBytesUnchanged", "partials", "writes", "reduced", "cpuSerial"]);
      if (gate.gaussianCount !== 4096 || gate.collectorCalls !== 2 || gate.collectorRepeatExact !== true || gate.reducerRepeatExact !== true || gate.cpuSerialExact !== true || gate.inputBytesUnchanged !== true || !spatialSame(gate.reduced, gate.cpuSerial)) oracleOrientError("OracleOrient native compatibility gate differs.");
      for (const key of ["partials", "writes", "reduced", "cpuSerial"]) { const d = spatialRecord(gate[key]); if (!("finite" in d)) oracleOrientError("OracleOrient native gate lacks defined tensor descriptors."); measurements(d); }
    }
    if (report.pairedViewRngApplied !== false || !spatialSame(report.numpyRngAfterInitialization, context.freeze.science.pairedViewRngState) || !spatialSame(history.iterations.map(row => row.frameId), context.freeze.science.pairedViewSequence) || !spatialSame(report.naturalNumpyRngAfterInitialization, report.numpyRngAfterInitialization)) oracleOrientError("OracleOrient training changed the frozen shared view sequence or initialization RNG.");
    for (const [field, name] of [["originalHistory", "training-history.json"], ["initialArtifact", "initial.npz"], ["finalState", "state.json"]]) if (blobOutput(parseSpatialBlob(report[field])).id !== output(name).id) oracleOrientError("OracleOrient scientific report references the wrong original artifact.");
    const scientificBlob = (value: unknown): SpatialBlob => {
      const r = spatialRecord(value, ["basename", "sha256", "byteLength"]);
      return parseSpatialBlob({ ...r, mediaType: String(r.basename).endsWith(".npz") ? "application/x-npz" : "application/json" });
    };
    const list = (value: unknown, names: readonly string[]) => {
      const blobs = spatialArray(value, names.length).map(scientificBlob);
      if (!spatialSame(blobs.map(b => b.basename), names)) oracleOrientError("OracleOrient scientific artifact coverage differs.");
      blobs.forEach(blobOutput); return blobs;
    };
    const observations = list(report.observations, ORACLE_ORIENT_TRAINING_EXTRAS.slice(0, 10));
    const rows: Record<string, unknown>[] = [], rawObservationShards: Buffer[] = [];
    for (const [i, blob] of observations.entries()) {
      const raw = await deps.readBytes(blobOutput(blob), 2 * 1024 ** 2);
      if (raw[0] !== 91 || raw.at(-1) !== 93) oracleOrientError("OracleOrient observation shard is not the exact compact JSON array.");
      rawObservationShards.push(raw);
      const shard = spatialArray(JSON.parse(raw.toString("utf8")), 100).map(v => spatialRecord(v));
      if (!spatialSame(shard.map(r => r.iteration), Array.from({ length: 100 }, (_, j) => i * 100 + j + 1))) oracleOrientError("OracleOrient observation shard omits or repeats a training update.");
      rows.push(...shard);
    }
    if (!spatialSame(rows.map(r => r.iteration), ORACLE_ORIENT_OBSERVATION_STEPS) || !spatialSame(spatialArray(report.checkpoints, 2).map(r => spatialRecord(r).iteration), [500, 1000]) || report.viewSequenceCanonicalSha256 !== forensicHash(history.iterations.map(r => r.frameId))) oracleOrientError("OracleOrient scientific observation or view-sequence coverage differs.");
    if (!spatialSame(report.nativeBackwardCounts, Object.fromEntries(NATIVE_OPS.map(name => [name, 1000])))) oracleOrientError("OracleOrient scientific native-call coverage is incomplete.");
    for (const row of rows) {
      const historic = history.iterations[(row.iteration as number) - 1]; canonicalForensicJson(row);
      if (row.frameId !== historic.frameId || row.loss !== historic.loss || row.gaussianCount !== 4096 || !spatialSame(row.rngAfterViewSelection, row.rngAfter) || !spatialSame(Object.keys(spatialRecord(row.gradients)).sort(), [...GROUPS].sort()) || !spatialSame(Object.keys(spatialRecord(row.afterConstraints)).sort(), [...GROUPS].sort()) || spatialArray(row.nativeBackward, 2).length !== 2) oracleOrientError("OracleOrient scientific observation differs from recorded training or gradient coverage.");
      if (!spatialSame((row.nativeBackward as Record<string, unknown>[]).map(r => r.op), NATIVE_OPS)) oracleOrientError("OracleOrient scientific native-operation order changed."); measurements(row);
    }
    await checkInitialization(report);
    if (report.preflightScientificSha256 !== report.initializationScientificSha256) oracleOrientError("GPU initialization differs from its bound preflight identity.");
    return;
  }
  if (binding.stage === "render") {
    const stateSource = input("spatial-gaussian-state", String(spec.parameters.stateSha256)), state = parseGaussianState(await deps.readJson(stateSource.artifact));
    const renderArtifact = output("render.json"), render = parseOracleOrientRender(await deps.readJson(renderArtifact), authority); exactEnvelope(render);
    if (render.stateSha256 !== stateSource.artifact.sha256 || render.gaussianCount !== state.count || render.localizationCellSize !== state.localizationCellSize || !spatialSame(render.policy, spec.parameters.policy) || !spatialSame(render.views.map(({ rgb: _rgb, layers: _layers, ...v }) => v), spec.parameters.views)) oracleOrientError("OracleOrient render changed selected state, camera projection or numerical policy.");
    for (const view of render.views) {
      await checkPng(blobOutput(view.rgb), view.width, view.height);
      const layers = await readNpz(blobOutput(view.layers)); requireArrays(layers, { alpha: [view.height, view.width], depth: [view.height, view.width] });
      if (layers.alpha.values.some(v => v < 0 || v > 1) || layers.depth.values.some(v => v < 0)) oracleOrientError("OracleOrient render alpha or expected depth is invalid.");
    }
    const report = await scientificReport("oracle-orient-render.json", "render");
    const reference = spatialRecord(report.reference);
    if (report.checkpoint !== binding.checkpoint || blobOutput(parseSpatialBlob(report.render)).id !== renderArtifact.id || ["name", "version", "implementationSha256"].some(key => reference[key] !== render.renderer[key as keyof typeof render.renderer])) oracleOrientError("OracleOrient render companion differs from exact output or reference.");
    return;
  }
  if (binding.stage === "evaluate") {
    const renderSource = input("spatial-render", String(spec.parameters.renderSha256)), render = parseOracleOrientRender(await deps.readJson(renderSource.artifact), authority);
    const evaluation = parseOracleOrientEvaluation(await json("evaluation.json"), authority); exactEnvelope(evaluation);
    if (evaluation.renderSha256 !== renderSource.artifact.sha256 || evaluation.stateSha256 !== render.stateSha256 || evaluation.gaussianCount !== render.gaussianCount || evaluation.localizationCellSize !== render.localizationCellSize || !spatialSame(evaluation.policy, spec.parameters.policy) || !spatialSame(evaluation.datasetCounts, spec.parameters.datasetCounts) || !spatialSame(evaluation.views.map(v => v.frameId), render.views.map(v => v.frameId))) oracleOrientError("OracleOrient evaluation changed its exact frozen render or coverage.");
    const targets = spec.parameters.targets as { frameId: string; targetSha256: string }[];
    for (const [i, view] of evaluation.views.entries()) {
      const predicted = render.views[i], target = targets[i];
      if (view.frameId !== target.frameId || view.split !== predicted.split || view.width !== predicted.width || view.height !== predicted.height || view.targetSha256 !== target.targetSha256 || view.predictionSha256 !== predicted.rgb.sha256) oracleOrientError("OracleOrient evaluation changed target bytes, prediction or dimensions.");
      await checkPng(blobOutput(view.residual), view.width, view.height); await checkPng(blobOutput(view.mask), view.width, view.height);
      const residuals = await readNpz(blobOutput(view.residualValues)); requireArrays(residuals, { residual: [view.height, view.width] });
      if (residuals.residual.values.some(v => v < 0 || v > 1)) oracleOrientError("OracleOrient residual values exceed encoded display unit range.");
      checkLocalization(await deps.readJson(blobOutput(view.localization), 32 * 1024 ** 2), view.width * view.height, evaluation.localizationCellSize);
    }
    return;
  }
  const scene = parseOracleOrientConsistency(await json("consistency.json"), authority); exactEnvelope(scene);
  if (!spatialSame(scene.evaluationSha256s, spec.parameters.evaluationSha256s)) oracleOrientError("OracleOrient consistency changed its frozen evaluation.");
  const source = input("spatial-evaluation", scene.evaluationSha256s[0]), evaluation = parseOracleOrientEvaluation(await deps.readJson(source.artifact), authority);
  const rows = evaluation.views.map(v => ({ stateSha256: evaluation.stateSha256, frameId: v.frameId, split: v.split, metrics: v.metrics.included }));
  const held = rows.filter(r => r.split === "held-out" && r.metrics.status === "measured"), failed = rows.filter(r => r.metrics.status !== "measured").map(r => ({ stateSha256: r.stateSha256, frameId: r.frameId, reason: r.metrics.reason }));
  const observations = spatialRecord(scene.observations, ["datasetCounts", "evaluatedViewCount", "heldOutViewCount", "failedViews", "views", "gaussianCounts", "unsupportedIncludedPixels", "includedPixels", "persistentRegionCount", "persistentResiduals", "sensitivity", "dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]);
  if (!spatialSame(observations.views, rows) || observations.evaluatedViewCount !== 4 || observations.heldOutViewCount !== held.length || !spatialSame(observations.failedViews, failed) || !spatialSame(observations.datasetCounts, evaluation.datasetCounts) || !spatialSame(observations.gaussianCounts, [{ stateSha256: evaluation.stateSha256, count: evaluation.gaussianCount }]) || scene.appearance.status !== (held.length ? "measured" : "unknown") || scene.geometry.status !== "conditional" || scene.cameras.status !== "conditional" || scene.staticScene.status !== (held.length ? "not-established" : "unknown")) oracleOrientError("OracleOrient consistency overstates or changes exact held-out evidence.");
  for (const key of ["dynamicRegionContamination", "viewDependentAppearance", "occlusionBoundaryErrors"]) { const axis = spatialRecord(observations[key], ["status", "reason"]); if (axis.status !== "unknown") oracleOrientError("OracleOrient consistency invented a material or motion conclusion."); spatialText(axis.reason); }
  const sensitivity = spatialRecord(observations.sensitivity, ["status", "stateCount", "pairedHeldOutComparisons", "splitSensitivity", "initializationSensitivity", "numericalRepeatability"]);
  if (sensitivity.stateCount !== 1 || sensitivity.status !== "unknown") oracleOrientError("OracleOrient single-checkpoint consistency cannot invent a repeated-state qualification.");
  const persistent = envelope(await deps.readJson(blobOutput(parseSpatialBlob(observations.persistentResiduals)), 32 * 1024 ** 2), "forensic-spatial-oracle-orient-persistent-residuals/v1", "consistency", authority); exactEnvelope(persistent as unknown as { oracleOrient: OracleOrientBinding });
  spatialRecord(persistent, ["schema", "datasetSha256", "scope", "cameraAuthority", "oracleOrient", "oracleAuthority", "diagnosticLabel", "privilegedGeometryUsed", "productionInitializationEligible", "scientificQualification", "geometryReadThisStage", "method", "threshold", "minimumDistinctHeldOutViews", "cellSizeRelativeUnits", "regions", "limitations"]);
  if (persistent.method !== "model-depth-voxel-association/v1" || persistent.threshold !== .1 || persistent.minimumDistinctHeldOutViews !== 2 || persistent.cellSizeRelativeUnits !== evaluation.localizationCellSize) oracleOrientError("OracleOrient persistent residual conventions differ from frozen v1 math.");
  const expected = new Map<string, { stateSha256: string; key: unknown; center: unknown; views: unknown[] }>(); let low = 0, included = 0;
  for (const view of evaluation.views) {
    const localized = spatialRecord(await deps.readJson(input("spatial-localization", view.localization.sha256).artifact, 32 * 1024 ** 2));
    checkLocalization(localized, view.width * view.height, evaluation.localizationCellSize); low += localized.lowCoveragePixels as number; included += localized.includedPixels as number;
    for (const raw of spatialArray(localized.cells, 20000)) { const c = spatialRecord(raw), key = JSON.stringify(c.key); let region = expected.get(key); if (!region) { region = { stateSha256: evaluation.stateSha256, key: c.key, center: c.center, views: [] }; expected.set(key, region); } region.views.push({ frameId: view.frameId, pixelCount: c.count, residualMean: c.residualMean, residualMax: c.residualMax }); }
  }
  const expectedRegions = [...expected.values()].filter(r => r.views.length >= 2).sort((a, b) => { const x = a.key as number[], y = b.key as number[]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  if (!spatialSame(persistent.regions, expectedRegions) || observations.persistentRegionCount !== expectedRegions.length || observations.unsupportedIncludedPixels !== low || observations.includedPixels !== included) oracleOrientError("OracleOrient persistent regions omit, change or invent localized held-out evidence.");
}

type NpyArray = { shape: number[]; values: Float32Array | Float64Array; dtype: string; raw: Buffer };
// Bounded normalized binary checks copied without changing the frozen v1 reader.
function binaryReaders(deps: OracleOrientDependencies) {
/** Small bounded ZIP/NPY reader for normalized float32 evidence only. No pickle,
 * executable loader, ZIP extraction, path resolution or arbitrary dtype. */
async function readNpz(artifact: ArtifactRef, initializer = false): Promise<Record<string, NpyArray>> {
  const data = await deps.readBytes(artifact, 64 * 1024 ** 2), end = data.length - 22;
  if (end < 0 || data.readUInt32LE(end) !== 0x06054b50 || data.readUInt16LE(end + 20) !== 0 || data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 6) !== 0) return oracleOrientError("Normalized NPZ has unsupported ZIP layout.");
  const count = data.readUInt16LE(end + 10), centralSize = data.readUInt32LE(end + 12), centralOffset = data.readUInt32LE(end + 16);
  if (!count || count > 32 || data.readUInt16LE(end + 8) !== count || centralOffset + centralSize !== end) return oracleOrientError("Normalized NPZ member directory is invalid.");
  const arrays: Record<string, NpyArray> = Object.create(null); let offset = centralOffset, total = 0; const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) return oracleOrientError("Invalid NPZ central member.");
    const flags = data.readUInt16LE(offset + 8), method = data.readUInt16LE(offset + 10), compressed = data.readUInt32LE(offset + 20), size = data.readUInt32LE(offset + 24), nameLen = data.readUInt16LE(offset + 28), extraLen = data.readUInt16LE(offset + 30), commentLen = data.readUInt16LE(offset + 32), local = data.readUInt32LE(offset + 42);
    if (flags !== 0 || ![0, 8].includes(method) || offset + 46 + nameLen + extraLen + commentLen > end || (total += size) > 64 * 1024 ** 2) return oracleOrientError("Unsupported or over-budget NPZ member.");
    const name = data.subarray(offset + 46, offset + 46 + nameLen).toString("ascii"), key = name.slice(0, -4); if (!/^[a-zA-Z][a-zA-Z0-9_]*\.npy$/.test(name) || key in arrays) return oracleOrientError("Unsafe or duplicate NPZ array name.");
    if (local + 30 > centralOffset || data.readUInt32LE(local) !== 0x04034b50 || data.readUInt16LE(local + 8) !== method || data.readUInt16LE(local + 6) !== flags) return oracleOrientError("NPZ local member differs from directory.");
    const localName = data.readUInt16LE(local + 26), localExtra = data.readUInt16LE(local + 28), start = local + 30 + localName + localExtra;
    if (data.subarray(local + 30, local + 30 + localName).toString("ascii") !== name || start + compressed > centralOffset) return oracleOrientError("NPZ member data exceeds its directory.");
    if (ranges.some(([a, b]) => local < b && start + compressed > a)) return oracleOrientError("NPZ member ranges overlap."); ranges.push([local, start + compressed]);
    const encoded = data.subarray(start, start + compressed), bytes = method === 8 ? inflateRawSync(encoded, { maxOutputLength: 64 * 1024 ** 2 }) : encoded;
    if (crc32(bytes) !== data.readUInt32LE(offset + 16)) return oracleOrientError("NPZ member CRC differs.");
    if (bytes.length !== size || bytes.length < 12 || !bytes.subarray(0, 6).equals(Buffer.from([147, 78, 85, 77, 80, 89])) || ![1, 2].includes(bytes[6]) || bytes[7] !== 0) return oracleOrientError("NPZ contains unsupported NPY bytes.");
    const headerStart = bytes[6] === 1 ? 10 : 12, headerLength = bytes[6] === 1 ? bytes.readUInt16LE(8) : bytes.readUInt32LE(8); if (headerLength > 8192 || headerStart + headerLength > bytes.length) return oracleOrientError("NPY header exceeds bound.");
    const header = bytes.subarray(headerStart, headerStart + headerLength).toString("ascii"), match = /^\{\s*'descr':\s*'(<f4|<f8|<i8)',\s*'fortran_order':\s*False,\s*'shape':\s*\(([0-9, ]+)\),\s*\}\s*$/.exec(header);
    if (!match) return oracleOrientError("Normalized NPY must use explicit little-endian float32 C-order.");
    const dtype = match[1]; if (!initializer && dtype !== "<f4") return oracleOrientError("Normalized NPY must use float32.");
    const shape = match[2].split(",").map(s => s.trim()).filter(Boolean).map(Number); if (!shape.length || shape.length > 3 || shape.some(n => !Number.isSafeInteger(n) || n < 1 || n > 65536)) return oracleOrientError("NPY dimensions exceed normalized bounds.");
    const n = shape.reduce((a, b) => a * b, 1), startValues = headerStart + headerLength; const itemBytes = dtype === "<f4" ? 4 : 8; if (n * itemBytes !== bytes.length - startValues) return oracleOrientError("NPY tensor length disagrees with dimensions.");
    const values = dtype === "<f4" ? new Float32Array(n) : new Float64Array(n); for (let j = 0; j < n; j++) { const offset = startValues + j * itemBytes; const value = dtype === "<f4" ? bytes.readFloatLE(offset) : dtype === "<f8" ? bytes.readDoubleLE(offset) : Number(bytes.readBigInt64LE(offset)); if (!Number.isFinite(value) || dtype === "<i8" && !Number.isSafeInteger(value)) return oracleOrientError("Initializer tensor contains a non-finite or unsafe integer value."); values[j] = value; }
    arrays[key] = { shape, values, dtype, raw: bytes.subarray(startValues) }; offset += 46 + nameLen + extraLen + commentLen;
  }
  if (offset !== end) return oracleOrientError("NPZ directory has unaccounted bytes."); return arrays;
}
function requireArrays(arrays: Record<string, NpyArray>, expected: Record<string, number[]>) { if (!spatialSame(Object.keys(arrays).sort(), Object.keys(expected).sort()) || Object.entries(expected).some(([key, shape]) => !spatialSame(arrays[key]?.shape, shape))) oracleOrientError("Normalized tensor arrays differ from declared fields or dimensions."); }
async function checkPng(artifact: ArtifactRef, width: number, height: number) {
  const bytes = await deps.readBytes(artifact, 16 * 1024 ** 2);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.subarray(12, 16).toString("ascii") !== "IHDR" || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) oracleOrientError("Spatial PNG dimensions differ from exact source projection.");
}
function checkLocalization(value: unknown, pixels: number, cellSize: number) {
  const r = spatialRecord(value, ["method", "cellSizeRelativeUnits", "includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels", "cells", "limitations"]);
  if (r.method !== "model-depth-voxel-association/v1" || r.cellSizeRelativeUnits !== cellSize) oracleOrientError("Localization changed conditional model-space convention.");
  for (const key of ["includedPixels", "highResidualPixels", "unsupportedHighResidualPixels", "lowCoveragePixels"]) spatialNumber(r[key], 0, pixels, true);
  if ((r.highResidualPixels as number) > (r.includedPixels as number) || (r.unsupportedHighResidualPixels as number) > (r.highResidualPixels as number) || (r.lowCoveragePixels as number) > (r.includedPixels as number)) oracleOrientError("Localization coverage is contradictory.");
  let count = 0; const keys = new Set<string>();
  for (const raw of spatialArray(r.cells, 20000)) {
    const c = spatialRecord(raw, ["key", "count", "residualMean", "residualMax", "center"]), key = spatialArray(c.key, 3), center = spatialArray(c.center, 3); if (key.length !== 3 || center.length !== 3) oracleOrientError("Localization cell geometry is incomplete.");
    key.forEach(v => spatialNumber(v, -1e12, 1e12, true)); center.forEach(v => spatialNumber(v));
    if (keys.has(JSON.stringify(key))) oracleOrientError("Localization repeats a voxel."); keys.add(JSON.stringify(key));
    if (center.some((v, i) => Math.abs((v as number) - ((key[i] as number) + 0.5) * cellSize) > 1e-6 * Math.max(1, Math.abs(v as number)))) oracleOrientError("Localization center differs from its voxel.");
    spatialNumber(c.count, 1, pixels, true); spatialNumber(c.residualMean, 0, 1); spatialNumber(c.residualMax, c.residualMean as number, 1); count += c.count as number;
  }
  if (count !== (r.highResidualPixels as number) - (r.unsupportedHighResidualPixels as number)) oracleOrientError("Localization silently omitted high-residual pixels."); spatialArray(r.limitations, 256).forEach(v => spatialText(v));
}

return { readNpz, requireArrays, checkPng, checkLocalization };
}

const TANGENT_DEGENERATE = 1e-12;
const SO3_TOLERANCE = 1e-9;
function hypot3(x: number, y: number, z: number) { return Math.sqrt(x * x + y * y + z * z); }
function hypot4(w: number, x: number, y: number, z: number) { return Math.sqrt(w * w + x * x + y * y + z * z); }
function canonicalizeSign(q: readonly number[]): [number, number, number, number] {
  for (const c of q) {
    if (c > 0) return [q[0], q[1], q[2], q[3]];
    if (c < 0) return [-q[0], -q[1], -q[2], -q[3]];
  }
  return oracleOrientError("all-zero quaternion");
}
function quaternionFromNormal(nHat: readonly [number, number, number]): { quaternion: [number, number, number, number]; referenceAxis: number; signFlip: number } {
  const absN = [Math.abs(nHat[0]), Math.abs(nHat[1]), Math.abs(nHat[2])];
  let k = 0;
  for (let j = 1; j < 3; j++) if (absN[j] < absN[k] || absN[j] === absN[k] && j < k) k = j;
  const ref = [0, 0, 0]; ref[k] = 1;
  const dotNr = nHat[0] * ref[0] + nHat[1] * ref[1] + nHat[2] * ref[2];
  const tRaw: [number, number, number] = [ref[0] - nHat[0] * dotNr, ref[1] - nHat[1] * dotNr, ref[2] - nHat[2] * dotNr];
  const tLen = hypot3(tRaw[0], tRaw[1], tRaw[2]);
  if (!(tLen >= TANGENT_DEGENERATE)) oracleOrientError("degenerate tangent basis");
  const t: [number, number, number] = [tRaw[0] / tLen, tRaw[1] / tLen, tRaw[2] / tLen];
  const bRaw: [number, number, number] = [nHat[1] * t[2] - nHat[2] * t[1], nHat[2] * t[0] - nHat[0] * t[2], nHat[0] * t[1] - nHat[1] * t[0]];
  const bLen = hypot3(bRaw[0], bRaw[1], bRaw[2]);
  if (!(bLen >= TANGENT_DEGENERATE)) oracleOrientError("degenerate binormal");
  const b: [number, number, number] = [bRaw[0] / bLen, bRaw[1] / bLen, bRaw[2] / bLen];
  const m00 = t[0], m01 = b[0], m02 = nHat[0], m10 = t[1], m11 = b[1], m12 = nHat[1], m20 = t[2], m21 = b[2], m22 = nHat[2];
  const det = m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) + m02 * (m10 * m21 - m11 * m20);
  if (!Number.isFinite(det) || Math.abs(det - 1) >= SO3_TOLERANCE) oracleOrientError("rotation matrix is not special orthogonal");
  const trace = m00 + m11 + m22;
  let w: number, x: number, y: number, z: number, s: number;
  if (trace > 0) {
    s = 2 * Math.sqrt(trace + 1); w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    s = 2 * Math.sqrt(1 + m00 - m11 - m22); w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    s = 2 * Math.sqrt(1 + m11 - m00 - m22); w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    s = 2 * Math.sqrt(1 + m22 - m00 - m11); w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  if (!Number.isFinite(s) || s === 0) oracleOrientError("Shepperd scale vanished");
  const n = hypot4(w, x, y, z);
  if (!Number.isFinite(n) || n < TANGENT_DEGENERATE) oracleOrientError("vanished quaternion");
  const qBefore: [number, number, number, number] = [w / n, x / n, y / n, z / n];
  const q64 = canonicalizeSign(qBefore);
  const signFlip = q64[0] === qBefore[0] && q64[1] === qBefore[1] && q64[2] === qBefore[2] && q64[3] === qBefore[3] ? 0 : 1;
  const q32: [number, number, number, number] = [Math.fround(q64[0]), Math.fround(q64[1]), Math.fround(q64[2]), Math.fround(q64[3])];
  const n32 = hypot4(q32[0], q32[1], q32[2], q32[3]);
  if (!Number.isFinite(n32) || n32 < TANGENT_DEGENERATE) oracleOrientError("vanished float32 quaternion");
  const q32n: [number, number, number, number] = [Math.fround(q32[0] / n32), Math.fround(q32[1] / n32), Math.fround(q32[2] / n32), Math.fround(q32[3] / n32)];
  const q32c = canonicalizeSign(q32n);
  const qOut: [number, number, number, number] = [Math.fround(q32c[0]), Math.fround(q32c[1]), Math.fround(q32c[2]), Math.fround(q32c[3])];
  if (qOut.some(c => !Number.isFinite(c))) oracleOrientError("nonfinite quaternion");
  return { quaternion: qOut, referenceAxis: k, signFlip };
}

const CRC32_TABLE = Array.from({ length: 256 }, (_, value) => { let crc = value; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); return crc >>> 0; });
function crc32(bytes: Uint8Array): number { let crc = 0xffffffff; for (const value of bytes) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ value) & 255]; return (crc ^ 0xffffffff) >>> 0; }
