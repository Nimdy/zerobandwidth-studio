import "server-only";
import legoBinding from "./research-scenes/lego-30k.json" with { type: "json" };
import syn1Binding from "./research-scenes/lego-30k-syn1.json" with { type: "json" };
import syn1bBinding from "./research-scenes/lego-30k-syn1b.json" with { type: "json" };
import { forensicsArchivePath } from "./archive-paths";
import { forensicHash } from "./canonical";
import { ForensicError } from "./contracts";
import { verifyResearchAsset } from "./research-scene";
import { researchCameraFrustum } from "./research-scene-navigation";
import { CAMERA_RECOVERY_SCHEMA, RECOVERY_EXPERIMENTS, SYN1_EXPERIMENT_ID, SYN1B_EXPERIMENT_ID, type ArcMeasures, type CameraRecoveryResponse, type CameraRecoveryView, type RecoveryArm, type RecoveryCamera,
  type RecoveryCoverage, type RecoveryExperimentId, type RecoveryMetrics, type Vec3 } from "./camera-recovery-types";

/** Each run's own retained output: receipts and artifacts fetched through Cockpit HTTP and hash-checked by the governed
 * driver, beside the preregistration, image manifest, evaluation-only oracle and comparator result. The folder names are the
 * bindings' own `archive` values, under the operator's data root unless the variable places the archive elsewhere. */
export const SYN1_ARCHIVE = forensicsArchivePath("FORENSICS_SYN1_ARCHIVE", "forensics-syn1-lego-20261108");
export const SYN1B_ARCHIVE = forensicsArchivePath("FORENSICS_SYN1B_ARCHIVE", "forensics-syn1b-lego-20261108");
const FRUSTUM_DEPTH = .16;

/** What one experiment may contain. The split is the experiment's own rule: SYN-1 supplied TRAIN photographs only, SYN-1b the
 * owner-approved TEST-spiral arc only; a record that mixes them is refused rather than relabelled. */
export interface RecoveryExperimentSpec { id: RecoveryExperimentId; short: string; split: "train" | "test"; coverage: "ring" | "arc" }
export const SYN1_SPEC: RecoveryExperimentSpec = { id: SYN1_EXPERIMENT_ID, short: "SYN-1", split: "train", coverage: "ring" };
export const SYN1B_SPEC: RecoveryExperimentSpec = { id: SYN1B_EXPERIMENT_ID, short: "SYN-1b", split: "test", coverage: "arc" };

type Bound = { path: string; sha256: string; byteLength: number; role: string };
type Sealed = { receipt: Bound; experiment: Bound };
export interface CameraRecoveryBinding {
  schema: "forensic-synthetic-camera-recovery-binding/v1"; experimentId: string; sceneId: "lego-30k"; archive: string; caseId: string;
  files: { preregistration: Bound; manifest: Bound; oracle: Bound; evaluation: Bound; posthoc?: Bound; arcMeasures?: Bound;
    selection: Sealed & { report: Bound }; natives: Sealed[]; arms: Record<string, Sealed & { geometry?: Bound }> };
}
type LegoCamera = { id: string; split: string; width: number; height: number; source: { sha256: string } };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- verified records, checked field by field below

function fail(message: string): never { throw new ForensicError(`Camera recovery record refused: ${message}`, 409, "camera-recovery-integrity"); }
/** The expected refusals of an experiment's evidence: this reader's own checks, and the archive asset checks (digest, size, links)
 * in `verifyResearchAsset`. Either makes only its own experiment unavailable. Any other error is unexpected and still fails the
 * whole response, so nothing invalid is shown and no operational fault is hidden. */
const INTEGRITY_REFUSALS = new Set(["camera-recovery-integrity", "research-scene-integrity"]);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const vec3 = (value: unknown): Vec3 => Array.isArray(value) && value.length === 3 && value.every(finite) ? value as Vec3 : fail("a camera centre is not a finite 3-vector");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rms = (values: number[]) => values.length ? Math.sqrt(values.reduce((s, v) => s + v * v, 0) / values.length) : null;
const unit = (v: number[]) => { const n = Math.hypot(...v); return v.map(x => x / n); };
const degreesBetween = (a: number[], b: number[]) => { const p = unit(a), q = unit(b); return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) * 180 / Math.PI; };
const elevation = (c: number[]) => Math.asin(unit(c)[2]) * 180 / Math.PI;
const azimuth = (c: number[]) => ((Math.atan2(c[1], c[0]) * 180 / Math.PI) + 360) % 360;
const span = (values: number[]) => `${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)}°`;

/** Where the supplied photographs stand, from the oracle after the run: around a ring in azimuth order, or along the arc in supply order. */
function coverage(spec: RecoveryExperimentSpec, supplied: string[], oracle: Json): RecoveryCoverage {
  const byId = new Map((oracle.cameras as Json[]).map(c => [c.cameraId, c.center as number[]]));
  if (supplied.some(id => !Array.isArray(byId.get(id)))) fail("oracle lacks a supplied camera");
  const centres = supplied.map(id => byId.get(id)!), elevations = centres.map(elevation);
  const ordered = spec.coverage === "ring" ? [...centres].sort((a, b) => azimuth(a) - azimuth(b)) : centres;
  const separations = ordered.slice(spec.coverage === "ring" ? 0 : 1).map((c, i) => spec.coverage === "ring" ? degreesBetween(c, ordered[(i + 1) % ordered.length]) : degreesBetween(ordered[i], c));
  const arcLength = separations.reduce((s, v) => s + v, 0), endpoints = spec.coverage === "arc" ? degreesBetween(ordered[0], ordered[ordered.length - 1]) : null;
  const split = spec.split === "train" ? "TRAIN" : "TEST-split";
  return { kind: spec.coverage, split: spec.split, adjacentSeparationsDegrees: separations, arcLengthDegrees: arcLength, endpointSeparationDegrees: endpoints,
    elevationRangeDegrees: [Math.min(...elevations), Math.max(...elevations)],
    description: spec.coverage === "ring"
      ? `${supplied.length} ${split} views around a 360° ring at ${span(elevations)} elevation; neighbours ${span(separations)} apart`
      : `${supplied.length} ${split} views along one ${arcLength.toFixed(0)}° arc (endpoints ${endpoints!.toFixed(0)}° apart) at ${span(elevations)} elevation; neighbours ${span(separations)} apart` };
}

function selectionRule(rule: Json): string {
  if (rule?.id === "ring-elevation-band/v1") return `${rule.id}: ${rule.azimuthBins} azimuth bins of ${rule.azimuthBinWidthDegrees}° in the ${rule.elevationBandDegrees.join("–")}° elevation band`;
  if (rule?.id === "test-spiral-stride/v1") return `${rule.id}: every ${rule.stride}th frame of the TEST spiral, ${rule.views} views, the window with the smallest elevation range`;
  return fail("unknown selection rule");
}

/** The archive asset check, with the refused file named; the refusal keeps its own code. */
async function verified(root: string, asset: Bound, retain = false): Promise<Buffer> {
  try { return await verifyResearchAsset(root, asset, retain); }
  catch (error) {
    if (error instanceof ForensicError && error.code === "research-scene-integrity") throw new ForensicError(`Camera recovery record refused: ${asset.path}: ${error.message}`, error.status, error.code);
    throw error;
  }
}

async function read(root: string, asset: Bound): Promise<Json> {
  const bytes = await verified(root, asset, true);
  try { return JSON.parse(bytes.toString("utf8")); } catch { return fail(`${asset.path} is not JSON`); }
}

/** A receipt and its experiment, both resealed here with the canonical owner and bound to each other and to the case. */
async function sealed(root: string, files: Sealed, caseId: string, analyzer: string) {
  const [receipt, experiment] = await Promise.all([read(root, files.receipt), read(root, files.experiment)]);
  const { receiptSha256, ...receiptMaterial } = receipt, { specSha256, ...specMaterial } = experiment;
  if (forensicHash(receiptMaterial) !== receiptSha256) fail(`receipt ${receipt.id} does not reseal`);
  if (forensicHash(specMaterial) !== specSha256) fail(`experiment ${experiment.id} does not reseal`);
  if (receipt.specSha256 !== specSha256 || receipt.experimentId !== experiment.id || receipt.caseId !== caseId || experiment.caseId !== caseId
    || receipt.analyzer?.id !== analyzer || experiment.analyzer?.id !== analyzer || !same(receipt.analyzer, experiment.analyzer)) fail(`receipt ${receipt.id} is not the ${analyzer} experiment it names`);
  // As the governed driver checks: the receipt keeps the experiment's ordered inputs exactly.
  if (!Array.isArray(experiment.inputs) || !same(receipt.inputs, experiment.inputs.map((input: Json) => input.artifact))) fail(`receipt ${receipt.id} rewrote its experiment's inputs`);
  return { receipt, experiment };
}

/** The reconstruction path's only camera channel is analyst calibration. A run that used it is not image-only. */
export function assertImageOnly(experiment: Json): void {
  const parameters = experiment.parameters, policy = parameters?.policy;
  if (experiment.analyzer?.id !== "scene-geometry" || !policy || !["assumed", "estimated"].includes(policy.intrinsicsMode) || policy.calibrationEvidenceId !== null
    || Object.prototype.hasOwnProperty.call(parameters, "calibrationSha256") || (experiment.inputs ?? []).some((input: Json) => input.role === "camera-calibration"))
    fail("a scene-geometry run received camera calibration, so it is not image-only");
}

function metrics(evaluation: Json): RecoveryMetrics {
  const m = evaluation.metrics ?? {}, t = m.trajectoryError, rotation: number[] = (m.absoluteRotationErrorsDegrees ?? []).filter(finite);
  const directions: number[] = (m.translationDirectionErrorsDegrees ?? []).map((d: Json) => d.degrees).filter(finite);
  return {
    normalizedCentreRms: t?.normalizedRms ?? null, centreRms: t?.rmsRelative ?? null, centreMedian: t?.medianRelative ?? null, centreMax: t?.maxRelative ?? null,
    orientationRmsDegrees: rms(rotation), orientationMaxDegrees: rotation.length ? Math.max(...rotation) : null,
    relativeRotationRmsDegrees: m.relativeRotationRmsDegrees ?? null, translationDirectionRmsDegrees: rms(directions),
    alignmentScale: m.alignment?.scale ?? null, oracleRadius: t && finite(t.rmsRelative) && finite(t.normalizedRms) && t.normalizedRms > 0 ? t.rmsRelative / t.normalizedRms : null,
  };
}

export async function readCameraRecovery(root: string, binding: CameraRecoveryBinding, lego: { cameras: LegoCamera[] } = legoBinding as { cameras: LegoCamera[] }, spec: RecoveryExperimentSpec = SYN1_SPEC): Promise<CameraRecoveryView> {
  if (binding.schema !== "forensic-synthetic-camera-recovery-binding/v1" || binding.experimentId !== spec.id || binding.sceneId !== "lego-30k") fail("binding identity");
  const { files, caseId } = binding;
  const [prereg, evaluation, oracle] = await Promise.all([read(root, files.preregistration), read(root, files.evaluation), read(root, files.oracle)]);
  await verified(root, files.manifest);
  if (prereg.experimentId !== spec.id || prereg.inputManifestSha256 !== files.manifest.sha256 || prereg.oracleSha256 !== files.oracle.sha256) fail("preregistration does not name these inputs");
  if (evaluation.schema !== "forensic-syn1-evaluation/v1" || evaluation.preregistrationSha256 !== files.preregistration.sha256 || evaluation.oracleSha256 !== files.oracle.sha256 || evaluation.caseId !== caseId)
    fail("evaluation belongs to another preregistration, oracle or case");
  if (oracle.evaluationOnly !== true) fail("oracle is not marked evaluation-only");

  // Join through bytes: each F3 receipt's one sealed original is a retained LEGO photograph of this experiment's split.
  const legoBySha = new Map(lego.cameras.map(c => [c.source.sha256, c]));
  const originalByReceipt = new Map<string, string>(), natives: Json[] = [];
  for (const native of files.natives) {
    const { receipt } = await sealed(root, native, caseId, "image-measurements");
    const camera = receipt.inputs?.length === 1 ? legoBySha.get(receipt.inputs[0].sha256) : undefined;
    if (receipt.completion !== "complete" || !camera || camera.split !== spec.split) fail(`F3 receipt ${receipt.id} is not a complete measurement of a retained ${spec.split.toUpperCase()} photograph`);
    originalByReceipt.set(receipt.id, receipt.inputs[0].sha256); natives.push(receipt);
  }
  const supplied = [...originalByReceipt.values()].map(sha => legoBySha.get(sha)!.id);
  if (!same([...supplied].sort(), [...prereg.selected].sort()) || supplied.length !== new Set(supplied).size) fail("acquired photographs are not exactly the preregistered selection");

  const selection = await sealed(root, files.selection, caseId, "frame-selection");
  const selectionInputs = new Set((selection.receipt.inputs as Json[]).map(a => a.sha256));
  if (selection.receipt.completion !== "complete" || !natives.every(n => (n.outputs as Json[]).some(a => selectionInputs.has(a.sha256)))) fail("frame-selection did not read every F3 receipt");
  if (!same(selection.experiment.parameters?.policy, prereg.frameSelectionPolicy)) fail("frame-selection policy differs from the preregistration");
  await verified(root, files.selection.report);
  if (!(selection.receipt.outputs as Json[]).some(a => a.sha256 === files.selection.report.sha256)) fail("selection.json is not the selection receipt's output");

  const arms: RecoveryArm[] = [];
  for (const declared of prereg.arms as Json[]) {
    const bound = files.arms[declared.id]; if (!bound) fail(`arm ${declared.id} is not bound`);
    const { receipt, experiment } = await sealed(root, bound, caseId, "scene-geometry");
    assertImageOnly(experiment);
    if (!same(experiment.parameters.policy, declared.policy) || experiment.parameters.selectionSha256 !== files.selection.report.sha256) fail(`arm ${declared.id} ran another policy or selection`);
    const result = (evaluation.arms as Json[]).find(a => a.id === declared.id);
    if (!result || result.receiptId !== receipt.id || result.completion !== receipt.completion) fail(`evaluation of ${declared.id} names another receipt`);
    const arm: RecoveryArm = { id: declared.id, label: declared.label, intrinsicsMode: declared.policy.intrinsicsMode, completion: receipt.completion, receiptId: receipt.id, experimentId: experiment.id,
      geometrySha256: null, selected: 0, registered: 0, components: null, aligned: false, alignmentCameras: 0, alignmentSpread: { rmsRadius: null, maxSeparationDegrees: null },
      metrics: metrics({}), cameras: [], points: null, diagnostics: [], failure: receipt.completion === "complete" ? [] : [...(receipt.limitations ?? [])] };
    if (receipt.completion !== "complete" || !bound.geometry) { arms.push(arm); continue; }
    const geometry = await read(root, bound.geometry);
    if (!(receipt.outputs as Json[]).some(a => a.sha256 === bound.geometry!.sha256) || result.geometrySha256 !== bound.geometry.sha256) fail(`geometry of ${declared.id} is not its sealed output`);
    const m = metrics(result), byFrame = new Map((result.cameras as Json[]).map(c => [c.frameId, c]));
    const cameraOfFrame = new Map((geometry.frames as Json[]).map(f => [f.id, legoBySha.get(originalByReceipt.get(f.sourceIdentity?.receiptId) ?? "")?.id]));
    const matched = new Map<string, { cameraId: string; inliers: number }[]>();
    for (const pair of geometry.pairs as Json[]) {
      const a = cameraOfFrame.get(pair.frameA), b = cameraOfFrame.get(pair.frameB), inliers = pair.counts?.inliers;
      if (!a || !b || !Number.isSafeInteger(inliers)) fail("a pair record names an unsupplied photograph");
      if (inliers < 15) continue;
      matched.set(a!, [...(matched.get(a!) ?? []), { cameraId: b!, inliers }]); matched.set(b!, [...(matched.get(b!) ?? []), { cameraId: a!, inliers }]);
    }
    for (const frame of geometry.frames as Json[]) {
      const sha = originalByReceipt.get(frame.sourceIdentity?.receiptId), camera = sha ? legoBySha.get(sha) : undefined, row = byFrame.get(frame.id);
      if (!camera || !row || row.cameraId !== camera.id || row.imageSha256 !== sha || row.state !== frame.state) fail(`frame ${frame.id} does not join its photograph`);
      const aligned = row.aligned, params: number[] | undefined = row.recovered?.params;
      let corners: Vec3[] | null = null, center: Vec3 | null = null;
      if (aligned) {
        center = vec3(aligned.center); const r: number[][] = aligned.worldToCameraR;
        if (!Array.isArray(r) || r.length !== 3 || !r.every(rowR => Array.isArray(rowR) && rowR.length === 3 && rowR.every(finite)) || !params?.every(finite)) fail("aligned pose is malformed");
        const t = [0, 1, 2].map(i => -(r[i][0] * center![0] + r[i][1] * center![1] + r[i][2] * center![2]));
        corners = researchCameraFrustum({ width: camera.width, height: camera.height, K: [params![0], 0, params![2], 0, params![1], params![3], 0, 0, 1],
          w2c: [...r[0], t[0], ...r[1], t[1], ...r[2], t[2], 0, 0, 0, 1] }, FRUSTUM_DEPTH).map(p => [...p] as Vec3);
      }
      const recovered: RecoveryCamera = { cameraId: camera.id, imageSha256: sha!, frameId: frame.id, f3ReceiptId: frame.sourceIdentity.receiptId,
        state: frame.state, reasons: frame.reasons ?? [], oracleCenter: vec3(row.oracleCenter), alignedCenter: center, alignedCorners: corners,
        centreError: finite(row.centreError) ? row.centreError : null, centreErrorNormalized: finite(row.centreError) && m.oracleRadius ? row.centreError / m.oracleRadius : null,
        orientationErrorDegrees: finite(row.orientationErrorDegrees) ? row.orientationErrorDegrees : null, focalPx: finite(row.focalPx) ? row.focalPx : null,
        oracleFocalPx: row.oracleFocalPx, trackCount: row.recovered?.trackCount ?? null, reprojectionRmsPx: row.recovered?.reprojectionRmsPx ?? null,
        matchedWith: (matched.get(camera.id) ?? []).sort((x, y) => y.inliers - x.inliers) };
      arm.cameras.push(recovered);
    }
    const points = result.points?.aligned as number[][] | undefined;
    const anchors = ((result.metrics.alignment?.frameIds ?? []) as string[]).map(id => byFrame.get(id)?.oracleCenter as number[] | undefined);
    if (anchors.some(a => !Array.isArray(a))) fail("alignment names a camera outside the evaluation");
    const centroid = anchors.length ? [0, 1, 2].map(i => anchors.reduce((s, a) => s + a![i], 0) / anchors.length) : null;
    arm.alignmentSpread = { rmsRadius: centroid ? rms(anchors.map(a => Math.hypot(a![0] - centroid[0], a![1] - centroid[1], a![2] - centroid[2]))) : null,
      maxSeparationDegrees: anchors.length > 1 ? Math.max(...anchors.flatMap(a => anchors.map(b => degreesBetween(a!, b!)))) : null };
    Object.assign(arm, { geometrySha256: bound.geometry.sha256, selected: result.metrics.selectedFrames, registered: result.metrics.registeredFrames,
      components: result.metrics.connectedComponents ?? null, aligned: !!result.metrics.alignment, alignmentCameras: result.metrics.alignment?.frameIds?.length ?? 0, metrics: m, diagnostics: result.diagnostics ?? [],
      points: points?.length ? { count: points.length, positions: points.flat().filter(finite) } : null });
    if (arm.points && arm.points.positions.length !== arm.points.count * 3) fail("aligned sparse points are malformed");
    arms.push(arm);
  }
  const repeat = evaluation.repeat ?? {}, bounds = evaluation.referenceBounds ?? {}, nativeSpec = natives[0];
  let posthoc: CameraRecoveryView["posthoc"] = null;
  if (files.posthoc) {
    const value = await read(root, files.posthoc), bands = value.arms?.["A-default"]?.bands;
    if (value.schema !== "forensic-syn1-posthoc-pair-support/v1" || !/POST-HOC/.test(value.label ?? "") || !Array.isArray(bands)) fail("post-hoc diagnostic is not labelled as such");
    const run = value.arms["A-default"].contiguousRun, placed = value.arms["A-default"].contiguousRefit?.placed;
    let refit: NonNullable<CameraRecoveryView["posthoc"]>["refit"] = null;
    if (Array.isArray(run) && placed && typeof placed === "object") {
      const entries = Object.entries(placed as Json).map(([id, p]) => [id, { inRun: p.inRun === true, centreError: p.centreError, orientationErrorDegrees: p.orientationErrorDegrees, nearestTrueCamera: String(p.nearestTrueCamera) }] as const);
      if (!run.every((id: unknown) => typeof id === "string" && prereg.selected.includes(id)) || entries.some(([id, p]) => !prereg.selected.includes(id) || !finite(p.centreError) || !finite(p.orientationErrorDegrees))) fail("post-hoc refit names an unsupplied camera or a non-finite value");
      refit = { run, placed: Object.fromEntries(entries) };
    }
    posthoc = { label: value.label, sha256: files.posthoc.sha256, bands, findings: Array.isArray(value.findings) ? (value.findings as unknown[]).filter((f): f is string => typeof f === "string") : [], refit };
  }
  let arc: ArcMeasures | null = null;
  if (files.arcMeasures) {
    const value = await read(root, files.arcMeasures);
    if (value.schema !== "forensic-syn1b-arc-measures/v1" || value.experimentId !== spec.id || value.preregistrationSha256 !== files.preregistration.sha256
      || value.evaluationSha256 !== files.evaluation.sha256 || !same(value.order, prereg.selected) || !Array.isArray(value.arms)) fail("arc measures belong to another preregistration or evaluation");
    arc = { label: value.label, sha256: files.arcMeasures.sha256, order: value.order, decision: value.decision,
      arms: (value.arms as Json[]).map(a => ({ id: a.id, completion: a.completion, category: a.category, distribution: a.distribution, adjacency: a.adjacency, adjacencySummary: a.adjacencySummary,
        featureSupport: a.featureSupport ? { pairsWith15Inliers: a.featureSupport.pairsWith15Inliers, pairs: a.featureSupport.pairs } : undefined, performance: a.performance })) };
  }
  return {
    schema: CAMERA_RECOVERY_SCHEMA, experimentId: spec.id, label: `${spec.short} image-only camera recovery`,
    standing: { source: "SYNTHETIC_SOURCE", reconstruction: "F4_IMAGE_ONLY", oracle: "GENERATOR_CAMERAS_EVALUATION_ONLY", qualification: "UNQUALIFIED" },
    caseId, bindingSha256: forensicHash(binding as unknown as Json), preregistrationSha256: files.preregistration.sha256, evaluationSha256: files.evaluation.sha256,
    oracleSha256: files.oracle.sha256, comparatorSha256: evaluation.comparator?.sha256 ?? "",
    analyzer: { implementationSha256: nativeSpec.analyzer.implementationSha256, environmentSha256: nativeSpec.analyzer.environmentSha256 },
    selection: { rule: selectionRule(prereg.selectionRule), receiptId: selection.receipt.id, supplied: [...prereg.selected], orderRule: prereg.selectionRule.supplyOrder },
    coverage: coverage(spec, prereg.selected, oracle), roles: prereg.roles ?? null,
    arms,
    repeat: { available: !!repeat.available, byteIdentical: repeat.byteIdentical ?? null, sameRegisteredSet: repeat.sameRegisteredSet ?? null,
      normalizedCentreDiscrepancyMax: repeat.normalizedCentreDiscrepancyMax ?? null, orientationDiscrepancyMaxDegrees: repeat.orientationDiscrepancyMaxDegrees ?? null },
    referenceBounds: { registeredShare: bounds.registeredShare, normalizedCentreRms: bounds.normalizedCentreRms, relativeRotationRmsDegrees: bounds.relativeRotationRmsDegrees,
      translationDirectionRmsDegrees: bounds.translationDirectionRmsDegrees, note: "F4's synthetic-fixture positive-control bounds, shown for reference only; not applied as a pass mark." },
    posthoc, arc, limitations: prereg.limitations,
  };
}

/** An absent archive is reported as unavailable, never substituted; any other failure is a refusal. */
export async function cameraRecoveryFrom(root: string, binding: CameraRecoveryBinding, lego?: { cameras: LegoCamera[] }, spec: RecoveryExperimentSpec = SYN1_SPEC): Promise<{ available: true; view: CameraRecoveryView } | { available: false; reason: string }> {
  try { return { available: true, view: await readCameraRecovery(root, binding, lego, spec) }; }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { available: false, reason: `The ${spec.short} run archive is not present on this host.` };
    throw error;
  }
}

type RecoveryRecord = { spec: RecoveryExperimentSpec; root: string; binding: CameraRecoveryBinding; lego?: { cameras: LegoCamera[] } };
const DEPLOYED: RecoveryRecord[] = [
  { spec: SYN1_SPEC, root: SYN1_ARCHIVE, binding: syn1Binding as unknown as CameraRecoveryBinding },
  { spec: SYN1B_SPEC, root: SYN1B_ARCHIVE, binding: syn1bBinding as unknown as CameraRecoveryBinding },
];

/** The given experiments, each verified on its own. An integrity refusal is reported as that experiment's unavailability, with the
 * refusal as its reason; it never hides the others. An unexpected error fails the whole response. */
export async function cameraRecoveriesFrom(records: readonly RecoveryRecord[]): Promise<{ experiments: CameraRecoveryResponse[] }> {
  return { experiments: await Promise.all(records.map(async ({ spec, root, binding, lego }) => {
    const label = RECOVERY_EXPERIMENTS.find(e => e.id === spec.id)!.label;
    try { return { experimentId: spec.id, label, ...await cameraRecoveryFrom(root, binding, lego, spec) }; }
    catch (error) {
      if (error instanceof ForensicError && INTEGRITY_REFUSALS.has(error.code)) return { experimentId: spec.id, label, available: false as const, reason: error.message };
      throw error;
    }
  })) };
}

/** Every deployed experiment. */
export async function getCameraRecoveries(): Promise<{ experiments: CameraRecoveryResponse[] }> {
  return cameraRecoveriesFrom(DEPLOYED);
}
