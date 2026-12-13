import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import {
  ForensicError, forensicId, forensicRecord, forensicSha, forensicJsonObject, parseFinding,
  type ArtifactRef, type ArtifactRole, type ExperimentSpec, type ExperimentAttempt,
  type ForensicJsonObject, type Finding, type AttemptStatus,
} from "./contracts";
import { workerFailureNotice, workerFailureRecord, type ForensicWorkerFailure } from "./failure-reasons";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { INDEX_CANONICAL_VERSION, canonicalIndexBytes, canonicalIndexSha256 } from "./index-canonical";
import { forensicAnalyzerId, forensicAnalyzerCapabilities, parseForensicAnalyzerParameters, listForensicAnalyzers, FORENSIC_ANALYZER_CAPABILITIES } from "./analyzer-registry";
import { callForensicService, FORENSIC_SERVICE_REQUEST_BYTES, ForensicServiceRefusal } from "./service-client";
import { forensicRoots, verifyArtifact, createAttemptScratch, readArtifactBytes, openVerifiedArtifact, readVerifiedArtifactHead } from "./storage";
import { SOURCE_HEAD_BYTES, sourceEligibilityRefusal } from "./source-eligibility";
import {
  readForensicCase, readEvidenceItem, readExperimentSpec, readExperimentAttempt,
  createExperimentSpec, createExperimentAttempt, transitionAttempt, appendForensicAudit,
  adoptDerivedArtifact, sealForensicReceipt, getForensicReceipt,
  withForensicWriteFence, findForensicAdmission, recordForensicAdmission, listCaseDerivations,
} from "./store";
import {
  createForensicAnalysisJob, getJob, requestStopJob, updateJobStrict,
  mergeJobResultStrict, ownsActiveJobLease, heartbeatJob,
  type JobRecord, type StrictJobWriteFence,
} from "@/lib/projects/gpu-job-store";
import { reserveHeavyGpuForWorker, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import { prepareForensicCpuAnalysis, prepareForensicGpuAnalysis, ForensicResourceRefusal, markVramHold, FORENSIC_CPU_HOST_RESERVE_BYTES } from "@/lib/projects/model-residency";
import { captureForensicAcquisitionContext } from "./build-identity";
import { isGeometryAnalyzer } from "./geometry-parameters";
import { resolveGeometryInputs } from "./geometry-inputs";
import { validateGeometryOutputs } from "./geometry-read-server";
import { validatePhotoNormalizationOutputs } from "./photo-normalization-read-server";
import { validateJpegOutputs } from "./jpeg-read-server";
import { validateVideoInspectionOutputs } from "./video-inspection-read-server";
import { validateVideoNavigationOutputs } from "./video-navigation-read-server";
import { resolveVisualContinuityInputs, revalidateVisualContinuityInputs } from "./visual-continuity-inputs";
import { VISUAL_CONTINUITY_PREREQUISITE } from "./visual-continuity-types";
import { validateVisualContinuityOutputs } from "./visual-continuity-read-server";
import { resolveCaptureResidualInputs, revalidateCaptureResidualInputs } from "./capture-residual-inputs";
import { validateCaptureResidualOutputs } from "./capture-residual-read-server";
import { validateAudioInspectionOutputs } from "./audio-read-server";
import { validateAudioNavigationOutputs } from "./audio-navigation-read-server";
import { validateAudioWindowOutputs } from "./audio-window-read-server";
import { validateVideoWindowOutputs } from "./video-window-read-server";
import { validateMetadataContextOutputs } from "./metadata-context-read-server";
import { validateVideoTimingOutputs } from "./video-timing-read-server";
import { validatePixelOutputs } from "./pixel-read-server";
import { isSpatialAnalyzer } from "./spatial-parameters";
import { resolveSpatialInputs } from "./spatial-inputs";
import { validateSpatialOutputs } from "./spatial-read-server";
import { parseSpatialQualificationBinding } from "./spatial-repeatability";
import { parseSpatialReplayBinding } from "./spatial-replay";
import { resolveSpatialQualification, assertSpatialQualification, assertSpatialCampaignAdmissionAvailable, assertSpatialQualificationInheritance } from "./spatial-qualification-server";
import { D1C_GATE_PURPOSE, assertD1cExecutionScope, parseD1cDescriptor, parseD1cScope, parseD1cAdmission } from "./d1c-admission-server";
import { assertD3ExecutionScope, assertD3AdmissionAvailable, validateD3ExecutionAuthority } from "./d3-admission-server";
import { parseD3Binding, resolveD3Inputs, revalidateD3Inputs, D3_STAGE_ANALYZERS } from "./d3-inputs";
import { validateD3Outputs } from "./d3-results";
import { assertCapacityExecutionScope, assertCapacityAdmissionAvailable, validateCapacityExecutionAuthority } from "./capacity-admission-server";
import { parseCapacityBinding, resolveCapacityInputs, revalidateCapacityInputs, CAPACITY_STAGE_ANALYZERS } from "./capacity-inputs";
import { validateCapacityOutputs } from "./capacity-results";
import { assertTopologyExecutionScope, assertTopologyAdmissionAvailable, validateTopologyExecutionAuthority } from "./topology-admission-server";
import { parseTopologyBinding, resolveTopologyInputs, revalidateTopologyInputs, TOPOLOGY_STAGE_ANALYZERS } from "./topology-inputs";
import { validateTopologyOutputs, TOPOLOGY_TRAINING_EXTRAS } from "./topology-results";
import { assertOracleInitExecutionScope, assertOracleInitAdmissionAvailable, validateOracleInitExecutionAuthority, validateOracleInitWorkload } from "./oracle-init-admission-server";
import { parseOracleInitBinding, resolveOracleInitInputs, revalidateOracleInitInputs, assertNoOracleInitParents, ORACLE_INIT_STAGE_ANALYZERS } from "./oracle-init-inputs";
import { validateOracleInitOutputs, ORACLE_INIT_TRAINING_EXTRAS } from "./oracle-init-results";
import { assertOracleScaleExecutionScope, assertOracleScaleAdmissionAvailable, validateOracleScaleExecutionAuthority, validateOracleScaleWorkload } from "./oracle-scale-admission-server";
import { parseOracleScaleBinding, resolveOracleScaleInputs, revalidateOracleScaleInputs, assertNoOracleScaleParents, ORACLE_SCALE_STAGE_ANALYZERS } from "./oracle-scale-inputs";
import { validateOracleScaleOutputs, ORACLE_SCALE_TRAINING_EXTRAS } from "./oracle-scale-results";
import { assertOracleOrientExecutionScope, assertOracleOrientAdmissionAvailable, validateOracleOrientExecutionAuthority, validateOracleOrientWorkload } from "./oracle-orient-admission-server";
import { parseOracleOrientBinding, resolveOracleOrientInputs, revalidateOracleOrientInputs, assertNoOracleOrientParents, ORACLE_ORIENT_STAGE_ANALYZERS } from "./oracle-orient-inputs";
import { validateOracleOrientOutputs, ORACLE_ORIENT_TRAINING_EXTRAS } from "./oracle-orient-results";
import { RECONSTRUCTION_ANALYZER, LOCALIZE_ANALYZER, isReconstructionAnalyzer } from "./reconstruction-parameters";
import { resolveLocalizeInputs, resolveReconstructionInputs } from "./reconstruction-inputs";
import { parseReconstructionProgress, validateLocalizeOutputs, validateReconstructionExecutionAdmission, validateReconstructionOutputs } from "./reconstruction-read-server";
import { LEARNED_GEOMETRY_ANALYZER } from "./learned-geometry-parameters";
import { parseLearnedGeometryProgress, resolveLearnedGeometryInputs, validateLearnedGeometryExecutionAdmission, validateLearnedGeometryOutputs } from "./learned-geometry-server";

export interface AdmitForensicExperimentInput {
  readonly caseId: string;
  readonly evidenceId?: string;
  readonly sourceReceiptIds?: readonly string[];
  readonly analyzerId: string;
  readonly parameters?: unknown;
  readonly qualification?: unknown;
  readonly qualificationAmendment?: unknown;
  readonly d3?: unknown;
  readonly capacity?: unknown;
  readonly topology?: unknown;
  readonly oracleInit?: unknown;
  readonly oracleScale?: unknown;
  readonly oracleOrient?: unknown;
  readonly idempotencyKey: string;
}
export interface ForensicAdmission { readonly experiment: ExperimentSpec; readonly attempt: ExperimentAttempt; readonly replayed: boolean }
const terminal = (status: AttemptStatus) => !["queued", "running"].includes(status);
function recordedAdmission(saved: NonNullable<ReturnType<typeof findForensicAdmission>>, requestSha256: string): ForensicAdmission {
  if (saved.requestSha256 !== requestSha256) throw new ForensicError("This idempotency key belongs to a different forensic request.", 409, "admission-conflict");
  const experiment = readExperimentSpec(saved.experimentId); const attempt = readExperimentAttempt(saved.attemptId);
  if (!experiment || !attempt || attempt.jobId !== saved.jobId) throw new ForensicError("The recorded forensic admission is incomplete.", 409, "admission-integrity");
  return { experiment, attempt, replayed: true };
}
export async function admitForensicExperiment(input: AdmitForensicExperimentInput, overrides: {
  readonly registry?: typeof listForensicAnalyzers;
  readonly wake?: () => void | Promise<void>;
  readonly identity?: typeof captureForensicAcquisitionContext;
} = {}): Promise<ForensicAdmission> {
  forensicId(input.caseId);
  if (typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(input.idempotencyKey)) throw new ForensicError("A bounded idempotency key is required.");
  const analyzerId = forensicAnalyzerId(input.analyzerId);
  const policy = parseForensicAnalyzerParameters(analyzerId, input.parameters);
  const requestedQualification = input.qualification === undefined ? undefined : parseSpatialQualificationBinding(input.qualification);
  const qualificationAmendment = input.qualificationAmendment === undefined ? undefined : parseSpatialReplayBinding(input.qualificationAmendment);
  const d3 = input.d3 === undefined ? undefined : parseD3Binding(input.d3);
  const capacity = input.capacity === undefined ? undefined : parseCapacityBinding(input.capacity);
  const topology = input.topology === undefined ? undefined : parseTopologyBinding(input.topology);
  const oracleInit = input.oracleInit === undefined ? undefined : parseOracleInitBinding(input.oracleInit);
  const oracleScale = input.oracleScale === undefined ? undefined : parseOracleScaleBinding(input.oracleScale);
  const oracleOrient = input.oracleOrient === undefined ? undefined : parseOracleOrientBinding(input.oracleOrient);
  if (oracleOrient && (oracleScale || oracleInit || topology || capacity || d3 || requestedQualification || qualificationAmendment)) throw new ForensicError("Privileged oracle orientation cannot compose with another execution authority.", 409, "oracle-orient-authority");
  if (oracleScale && (oracleInit || topology || capacity || d3 || requestedQualification || qualificationAmendment)) throw new ForensicError("Privileged oracle scale compensation cannot compose with another execution authority.", 409, "oracle-scale-authority");
  if (oracleInit && (topology || capacity || d3 || requestedQualification || qualificationAmendment)) throw new ForensicError("Privileged oracle initialization cannot compose with another execution authority.", 409, "oracle-init-authority");
  if (topology && (capacity || d3 || requestedQualification || qualificationAmendment)) throw new ForensicError("Topology cannot compose with another execution authority.", 409, "topology-authority");
  if (capacity && (d3 || requestedQualification || qualificationAmendment)) throw new ForensicError("Capacity cannot compose with another execution authority.", 409, "capacity-authority");
  if (d3 && (requestedQualification || qualificationAmendment)) throw new ForensicError("D3 cannot compose with a historical execution authority.", 409, "d3-authority");
  if (qualificationAmendment && (!requestedQualification || !["gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency"].includes(analyzerId))) throw new ForensicError("Replay amendment requires the original scene qualification binding.", 409, "spatial-qualification");
  if (["gaussian-train", "spatial-render"].includes(analyzerId) && !requestedQualification && !d3 && !capacity && !topology && !oracleInit && !oracleScale && !oracleOrient) throw new ForensicError("Scene training and rendering require a prospectively frozen qualification policy.", 409, "spatial-qualification");
  // A governed reconstruction names its registered configuration and criteria explicitly; a listing default never queues three GPU hours.
  if (analyzerId === RECONSTRUCTION_ANALYZER && input.parameters === undefined) throw new ForensicError("A reconstruction names its registered configuration and criteria explicitly.", 400, "invalid-request");
  if (analyzerId === LEARNED_GEOMETRY_ANALYZER && input.parameters === undefined) throw new ForensicError("A learned-geometry run names its registered configuration explicitly.", 400, "invalid-request");
  const geometry = isGeometryAnalyzer(analyzerId) || isSpatialAnalyzer(analyzerId) || isReconstructionAnalyzer(analyzerId) || analyzerId === LEARNED_GEOMETRY_ANALYZER || analyzerId === "visual-continuity" || analyzerId === "capture-residual" || analyzerId === "oracle-init-validate" || analyzerId === "oracle-scale-validate" || analyzerId === "oracle-orient-validate";
  if (geometry ? input.evidenceId !== undefined || !input.sourceReceiptIds : input.sourceReceiptIds !== undefined || !input.evidenceId) throw new ForensicError(analyzerId === "visual-continuity" ? VISUAL_CONTINUITY_PREREQUISITE : "Choose acquired evidence for media inspection or sealed source receipts for a derived analysis.");
  if (!geometry) forensicId(input.evidenceId);
  const requestSha256 = forensicHash({ caseId: input.caseId, ...(geometry ? { sourceReceiptIds: input.sourceReceiptIds } : { evidenceId: input.evidenceId }), analyzerId, parameters: policy, ...(requestedQualification ? { qualification: requestedQualification } : {}), ...(qualificationAmendment ? { qualificationAmendment } : {}), ...(d3 ? { d3 } : {}), ...(capacity ? { capacity } : {}), ...(topology ? { topology } : {}), ...(oracleInit ? { oracleInit } : {}), ...(oracleScale ? { oracleScale } : {}), ...(oracleOrient ? { oracleOrient } : {}) });
  const previous = findForensicAdmission(input.caseId, input.idempotencyKey);
  if (previous) return recordedAdmission(previous, requestSha256);
  const caseRecord = readForensicCase(input.caseId);
  if (!caseRecord || caseRecord.status !== "open") throw new ForensicError("Select an open forensic case.", 409);
  let inputs: ExperimentSpec["inputs"]; let parameters: ForensicJsonObject;
  const d3Registry = d3 || capacity || topology || oracleInit || oracleScale || oracleOrient ? await (overrides.registry ?? listForensicAnalyzers)() : undefined;
  if (!oracleInit) assertNoOracleInitParents(input.caseId, input.sourceReceiptIds);
  if (!oracleScale) assertNoOracleScaleParents(input.caseId, input.sourceReceiptIds);
  if (!oracleOrient) assertNoOracleOrientParents(input.caseId, input.sourceReceiptIds);
  if (oracleOrient) {
    if (!d3Registry?.oracleOrient) throw new ForensicError("The installed service does not offer this privileged oracle orientation authority.", 409, "oracle-orient-authority");
    if (ORACLE_ORIENT_STAGE_ANALYZERS[oracleOrient.stage] !== analyzerId) throw new ForensicError("Oracle orientation binding and analyzer differ.", 409, "oracle-orient-authority");
    ({ inputs, parameters } = await resolveOracleOrientInputs({ caseId: input.caseId, analyzerId: ORACLE_ORIENT_STAGE_ANALYZERS[oracleOrient.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: oracleOrient, context: d3Registry.oracleOrient }));
  } else if (oracleScale) {
    if (!d3Registry?.oracleScale) throw new ForensicError("The installed service does not offer this privileged oracle scale authority.", 409, "oracle-scale-authority");
    if (ORACLE_SCALE_STAGE_ANALYZERS[oracleScale.stage] !== analyzerId) throw new ForensicError("Oracle scale binding and analyzer differ.", 409, "oracle-scale-authority");
    ({ inputs, parameters } = await resolveOracleScaleInputs({ caseId: input.caseId, analyzerId: ORACLE_SCALE_STAGE_ANALYZERS[oracleScale.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: oracleScale, context: d3Registry.oracleScale }));
  } else if (oracleInit) {
    if (!d3Registry?.oracleInit) throw new ForensicError("The installed service does not offer this privileged oracle authority.", 409, "oracle-init-authority");
    if (ORACLE_INIT_STAGE_ANALYZERS[oracleInit.stage] !== analyzerId) throw new ForensicError("Oracle initialization binding and analyzer differ.", 409, "oracle-init-authority");
    ({ inputs, parameters } = await resolveOracleInitInputs({ caseId: input.caseId, analyzerId: ORACLE_INIT_STAGE_ANALYZERS[oracleInit.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: oracleInit, context: d3Registry.oracleInit }));
  } else if (topology) {
    if (!d3Registry?.topology) throw new ForensicError("The installed service does not offer this frozen topology authority.", 409, "topology-authority");
    if (TOPOLOGY_STAGE_ANALYZERS[topology.stage] !== analyzerId) throw new ForensicError("Topology binding and analyzer differ.", 409, "topology-authority");
    ({ inputs, parameters } = await resolveTopologyInputs({ caseId: input.caseId, analyzerId: TOPOLOGY_STAGE_ANALYZERS[topology.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: topology, context: d3Registry.topology }));
  } else if (capacity) {
    if (!d3Registry?.capacity) throw new ForensicError("The installed service does not offer this frozen capacity authority.", 409, "capacity-authority");
    if (CAPACITY_STAGE_ANALYZERS[capacity.stage] !== analyzerId) throw new ForensicError("Capacity binding and analyzer differ.", 409, "capacity-authority");
    ({ inputs, parameters } = await resolveCapacityInputs({ caseId: input.caseId, analyzerId: CAPACITY_STAGE_ANALYZERS[capacity.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: capacity, context: d3Registry.capacity }));
  } else if (d3) {
    if (!d3Registry?.d3) throw new ForensicError("The installed service does not offer this frozen D3 authority.", 409, "d3-authority");
    if (D3_STAGE_ANALYZERS[d3.stage] !== analyzerId) throw new ForensicError("D3 binding and analyzer differ.", 409, "d3-authority");
    ({ inputs, parameters } = await resolveD3Inputs({ caseId: input.caseId, analyzerId: D3_STAGE_ANALYZERS[d3.stage], sourceReceiptIds: input.sourceReceiptIds ?? [], policy, binding: d3, context: d3Registry.d3 }));
  } else if (isSpatialAnalyzer(analyzerId)) {
    ({ inputs, parameters } = await resolveSpatialInputs(input.caseId, analyzerId, input.sourceReceiptIds!, policy));
    assertSpatialQualificationInheritance({ caseId: input.caseId, analyzerId, qualification: requestedQualification, sourceReceiptIds: input.sourceReceiptIds, inputs });
  } else if (analyzerId === LOCALIZE_ANALYZER) {
    ({ inputs, parameters } = await resolveLocalizeInputs(input.caseId, input.sourceReceiptIds!, policy));
  } else if (analyzerId === LEARNED_GEOMETRY_ANALYZER) {
    ({ inputs, parameters } = await resolveLearnedGeometryInputs(input.caseId, input.sourceReceiptIds!, policy));
  } else if (analyzerId === RECONSTRUCTION_ANALYZER) {
    ({ inputs, parameters } = await resolveReconstructionInputs(input.caseId, input.sourceReceiptIds!, policy));
  } else if (analyzerId === "capture-residual") {
    ({ inputs, parameters } = await resolveCaptureResidualInputs(input.caseId, input.sourceReceiptIds!, policy));
  } else if (analyzerId === "visual-continuity") {
    ({ inputs, parameters } = await resolveVisualContinuityInputs(input.caseId, input.sourceReceiptIds!, policy));
  } else if (isGeometryAnalyzer(analyzerId)) {
    ({ inputs, parameters } = await resolveGeometryInputs(input.caseId, analyzerId, input.sourceReceiptIds!, policy));
  } else {
    const evidence = readEvidenceItem(input.evidenceId!);
    if (!evidence || evidence.caseId !== input.caseId) throw new ForensicError("Select available evidence in this case.", 409);
    // Eligibility comes from the verified bytes, never the filename or declared type, and refuses before any job exists.
    const head = await readVerifiedArtifactHead(evidence.original, SOURCE_HEAD_BYTES);
    const refusal = sourceEligibilityRefusal(analyzerId, head, evidence.original.byteLength, forensicAnalyzerCapabilities(analyzerId).maxInputBytes);
    if (refusal) throw refusal;
    inputs = [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }]; parameters = policy;
  }
  const registry = d3Registry ?? await (overrides.registry ?? listForensicAnalyzers)();
  const analyzer = registry.analyzers.find(entry => entry.id === analyzerId);
  if (!analyzer?.available || !analyzer.revision) {
    appendForensicAudit({ id: randomUUID(), caseId: input.caseId, kind: "experiment-refused", actor: "cockpit", at: new Date().toISOString(), subjectId: input.caseId, details: { requestSha256, analyzerId, reason: analyzer?.reason ?? registry.service.reason ?? "Analyzer unavailable" } });
    throw new ForensicError(analyzer?.reason ?? "The forensic analyzer is unavailable.", 503, "analyzer-unavailable");
  }
  assertD1cExecutionScope(registry.d1c, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, sourceReceiptIds: input.sourceReceiptIds, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertD3ExecutionScope(registry.d3, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertCapacityExecutionScope(registry.capacity, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertTopologyExecutionScope(registry.topology, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertOracleInitExecutionScope(registry.oracleInit, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertOracleScaleExecutionScope(registry.oracleScale, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  assertOracleOrientExecutionScope(registry.oracleOrient, { caseId: input.caseId, analyzerId, inputs: wireInputs({ inputs, analyzer: analyzer.revision }), parameters, qualification: requestedQualification, qualificationAmendment, environmentSha256: analyzer.revision.environmentSha256, implementationSha256: analyzer.revision.implementationSha256 });
  const identity = await (overrides.identity ?? captureForensicAcquisitionContext)();
  const now = new Date().toISOString(); const experimentId = randomUUID(); const attemptId = randomUUID(); const jobId = randomUUID();
  const qualification = requestedQualification ? await resolveSpatialQualification({ caseId: input.caseId, analyzerId, qualification: requestedQualification, qualificationAmendment, parameters, analyzer: analyzer.revision, sourceReceiptIds: input.sourceReceiptIds, createdAt: now, inputs }) : undefined;
  const material = {
    schema: analyzer.resources.gpu ? "forensic-experiment/v2" as const : "forensic-experiment/v1" as const, id: experimentId, caseId: input.caseId,
    inputs,
    analyzer: analyzer.revision, parameters, parametersSha256: forensicHash(parameters), resources: analyzer.resources, createdAt: now,
    ...(qualification ? { qualification } : {}),
    ...(qualificationAmendment ? { qualificationAmendment } : {}),
  };
  const experiment: ExperimentSpec = { ...material, specSha256: forensicHash(material) };
  // The worker's execute request must fit the private protocol's request bound (its lease token is a UUID, as here).
  const requestBytes = Buffer.byteLength(`${canonicalForensicJson(executeRequest(experiment, attemptId, randomUUID()))}\n`);
  if (requestBytes > FORENSIC_SERVICE_REQUEST_BYTES) throw new ForensicError(`This run's request is ${requestBytes} bytes; the forensic service accepts at most ${FORENSIC_SERVICE_REQUEST_BYTES}. Nothing was submitted; choose fewer sources.`, 409, "service-request-bound");
  const attempt: ExperimentAttempt = { schema: "forensic-attempt/v1", id: attemptId, experimentId, caseId: input.caseId, jobId, status: "queued", createdAt: now, updatedAt: now, details: {} };
  const result = withForensicWriteFence(() => undefined, () => {
    const raced = findForensicAdmission(input.caseId, input.idempotencyKey);
    if (raced) return recordedAdmission(raced, requestSha256);
    assertD1cExecutionScope(registry.d1c, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, sourceReceiptIds: input.sourceReceiptIds, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertD3ExecutionScope(registry.d3, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertCapacityExecutionScope(registry.capacity, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertTopologyExecutionScope(registry.topology, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertOracleInitExecutionScope(registry.oracleInit, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertOracleScaleExecutionScope(registry.oracleScale, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    assertOracleOrientExecutionScope(registry.oracleOrient, { caseId: input.caseId, analyzerId, inputs: wireInputs(experiment), parameters, qualification, qualificationAmendment, environmentSha256: experiment.analyzer.environmentSha256, implementationSha256: experiment.analyzer.implementationSha256 });
    if (d3) assertD3AdmissionAvailable(input.caseId, parameters);
    if (capacity) assertCapacityAdmissionAvailable(input.caseId, parameters);
    if (topology) assertTopologyAdmissionAvailable(input.caseId, parameters);
    if (oracleInit) assertOracleInitAdmissionAvailable(input.caseId, parameters);
    else assertNoOracleInitParents(input.caseId, input.sourceReceiptIds, inputs);
    if (oracleScale) assertOracleScaleAdmissionAvailable(input.caseId, parameters);
    else assertNoOracleScaleParents(input.caseId, input.sourceReceiptIds, inputs);
    if (oracleOrient) assertOracleOrientAdmissionAvailable(input.caseId, parameters);
    else assertNoOracleOrientParents(input.caseId, input.sourceReceiptIds, inputs);
    if (qualification) assertSpatialCampaignAdmissionAvailable({ caseId: input.caseId, analyzerId, qualification, qualificationAmendment, parameters, analyzer: experiment.analyzer, sourceReceiptIds: input.sourceReceiptIds, createdAt: now, inputs });
    createForensicAnalysisJob({ id: jobId, attemptId, payload: { version: 1, experimentId, attemptId, specSha256: experiment.specSha256, application: identity }, initialize() {
      createExperimentSpec(experiment); createExperimentAttempt(attempt);
      recordForensicAdmission({ caseId: input.caseId, key: input.idempotencyKey, requestSha256, experimentId, attemptId, jobId });
      appendForensicAudit({ id: randomUUID(), caseId: input.caseId, kind: "experiment-admitted", actor: "cockpit", at: now, subjectId: experimentId, details: { attemptId, jobId, requestSha256 } });
    } });
    return { experiment, attempt, replayed: false };
  });
  // Explicit POST wakes the one existing owner. Re-reading admissions never retries a refusal.
  if (!result.replayed) await (overrides.wake ?? (async () => { (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker(); }))();
  return result;
}
export async function cancelForensicAttempt(attemptId: string): Promise<{ requested: boolean; attempt: ExperimentAttempt }> {
  forensicId(attemptId); const attempt = readExperimentAttempt(attemptId);
  if (!attempt) throw new ForensicError("Forensic attempt not found.", 404);
  if (terminal(attempt.status)) return { requested: false, attempt };
  const job = getJob(attempt.jobId);
  if (!job || job.kind !== "forensic-analysis" || job.resourceId !== attemptId) throw new ForensicError("The forensic attempt has no matching queue owner.", 409);
  requestStopJob(job.id);
  (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker();
  return { requested: true, attempt: readExperimentAttempt(attemptId)! };
}

interface ResultManifest {
  readonly schema: "forensics-result/v1";
  readonly attemptId: string;
  readonly specSha256: string;
  readonly analyzer: ExperimentSpec["analyzer"];
  readonly inputs: readonly Record<string, unknown>[];
  readonly outputs: readonly { readonly basename: string; readonly role: Exclude<ArtifactRole, "encoded-original">; readonly sha256: string; readonly byteLength: number }[];
  readonly findings: readonly Finding[];
  readonly limitations: readonly string[];
  readonly execution: ForensicJsonObject;
  readonly completion: "complete" | "partial" | "failed";
}
function wireInputs(spec: Pick<ExperimentSpec, "inputs" | "analyzer">) {
  return spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal,
    ...(isGeometryAnalyzer(spec.analyzer.id) || isSpatialAnalyzer(spec.analyzer.id) || isReconstructionAnalyzer(spec.analyzer.id) || spec.analyzer.id === LEARNED_GEOMETRY_ANALYZER || spec.analyzer.id === "visual-continuity" || spec.analyzer.id === "capture-residual" || spec.analyzer.id === "oracle-init-validate" || spec.analyzer.id === "oracle-scale-validate" || spec.analyzer.id === "oracle-orient-validate" ? { storage: artifact.storage, artifactId: artifact.id } : {}),
  }));
}
/** The exact execute request the worker sends for this attempt (attempt and lease identities are fixed-length). */
function executeRequest(spec: Pick<ExperimentSpec, "specSha256" | "analyzer" | "inputs" | "parameters" | "resources">, attemptId: string, leaseToken: string) {
  return { version: 1, action: "execute", attemptId, leaseToken, specSha256: spec.specSha256, analyzer: spec.analyzer, inputs: wireInputs(spec), parameters: spec.parameters, resources: spec.resources };
}
function sameJson(a: unknown, b: unknown): boolean { return canonicalForensicJson(a) === canonicalForensicJson(b); }
function positiveTime(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && value > 0; }
function nonnegativeInteger(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) >= 0; }
function cpuSet(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 4096 || value.some((cpu, index) => !nonnegativeInteger(cpu) || cpu > 1_048_575 || (index > 0 && cpu <= value[index - 1]))) throw new ForensicError("CPU allocation must be a bounded, sorted set.");
  return value;
}
function validateGpuAllocation(value: unknown, scope: ForensicJsonObject, threads: number): number[] {
  const a = forensicRecord(value, ["schema", "status", "cgroupVersion", "scopePath", "processId", "requestedCount", "hierarchy", "processAffinity", "systemdAffinity", "source", "authority", "effectiveCpus", "effectiveCount", "selectedCpus", "appliedCpus", "appliedCount", "reason"], "CPU allocation proof");
  const process = scope.process as ForensicJsonObject;
  if (a.schema !== "forensic-cpu-allocation/v1" || a.status !== "resolved" || a.cgroupVersion !== 2 || a.scopePath !== scope.controlGroup || a.processId !== process.pid || a.requestedCount !== threads || a.reason !== null) throw new ForensicError("CPU allocation is not resolved for this exact process and policy.");
  const affinity = forensicRecord(a.processAffinity, ["source", "state", "cpus"], "Inherited process affinity");
  if (!["sched_getaffinity", "/proc/pid/status"].includes(String(affinity.source)) || affinity.state !== "present") throw new ForensicError("Inherited process affinity is unavailable.");
  let effective = cpuSet(affinity.cpus); let firstSource: string | null = null;
  const expectedHierarchy: string[] = []; let ancestor = `/sys/fs/cgroup${scope.controlGroup}`;
  while (ancestor !== "/sys/fs/cgroup") { expectedHierarchy.push(ancestor); ancestor = ancestor.slice(0, ancestor.lastIndexOf("/")); if (expectedHierarchy.length > 63 || !ancestor.startsWith("/sys/fs/cgroup")) throw new ForensicError("Invalid CPU allocation hierarchy."); }
  expectedHierarchy.push(ancestor);
  if (!Array.isArray(a.hierarchy) || a.hierarchy.length !== expectedHierarchy.length) throw new ForensicError("CPU allocation hierarchy is incomplete.");
  for (let index = 0; index < a.hierarchy.length; index++) {
    const row = forensicRecord(a.hierarchy[index], ["path", "state", "cpus"], "CPU ancestor observation");
    if (row.path !== expectedHierarchy[index] || !["present", "empty", "missing", "unreadable"].includes(String(row.state))) throw new ForensicError("CPU ancestor identity differs.");
    if (row.state === "missing" || row.state === "unreadable") { if (row.cpus !== null) throw new ForensicError("Unavailable CPU ancestor claims a CPU set."); }
    else {
      const cpus = cpuSet(row.cpus);
      if ((row.state === "present") !== (cpus.length > 0)) throw new ForensicError("CPU ancestor state disagrees with its set.");
      if (cpus.length) { firstSource ??= `${row.path}/cpuset.cpus.effective`; effective = effective.filter(cpu => cpus.includes(cpu)); }
    }
  }
  if (a.systemdAffinity !== null) {
    const manager = forensicRecord(a.systemdAffinity, ["source", "scopePath", "cpus"], "Manager CPU observation");
    if (manager.source !== "systemd.EffectiveCPUs" || manager.scopePath !== scope.controlGroup) throw new ForensicError("Manager CPU allocation is for another scope.");
    const cpus = cpuSet(manager.cpus); effective = effective.filter(cpu => cpus.includes(cpu));
  }
  const source = firstSource ?? (a.systemdAffinity !== null ? "systemd.EffectiveCPUs" : affinity.source);
  const authority = firstSource !== null || a.systemdAffinity !== null ? "kernel-cgroup-and-process-intersection" : "kernel-process-affinity";
  const applied = cpuSet(a.appliedCpus);
  if (a.source !== source || a.authority !== authority || !sameJson(cpuSet(a.effectiveCpus), effective) || a.effectiveCount !== effective.length || effective.length < threads || !sameJson(cpuSet(a.selectedCpus), effective.slice(0, threads)) || !sameJson(applied, a.selectedCpus) || a.appliedCount !== threads) throw new ForensicError("Applied CPU allocation widens or differs from the observed intersection.");
  return applied;
}
/** Only this exact process/scope settlement permits releasing the existing lease.
 * A malformed result is not evidence that an external CUDA process is absent. */
export function settledGpuScope(value: unknown, attemptId: string, purpose?: unknown): ForensicJsonObject {
  forensicJsonObject(value);
  if (value.schema !== "forensic-gpu-scope/v1" || value.attemptId !== attemptId || value.phase !== "settled" || value.unit !== `zb-forensics-gpu-${attemptId}.scope`) throw new ForensicError("GPU scope or settlement identity differs.");
  const process = forensicRecord(value.process, ["pid", "startTicks", "bootId"], "GPU process identity");
  if (!Number.isSafeInteger(process.pid) || (process.pid as number) < 1 || !Number.isSafeInteger(process.startTicks) || (process.startTicks as number) < 1 || typeof process.bootId !== "string" || !/^[a-f0-9-]{36}$/.test(process.bootId)) throw new ForensicError("GPU process identity is unavailable.");
  if (value.controlGroup !== undefined && (typeof value.controlGroup !== "string" || !value.controlGroup.startsWith("/") || !value.controlGroup.endsWith(`/app.slice/${value.unit}`) || value.controlGroup.includes("..") || value.controlGroup.includes("//"))) throw new ForensicError("GPU cgroup identity differs.");
  const settled = forensicRecord(value.settlement, ["checkedAt", "processAbsent", "cgroupEmpty", "deviceContextAbsent"], "GPU settlement proof");
  if (!positiveTime(settled.checkedAt) || settled.processAbsent !== true || settled.cgroupEmpty !== true || settled.deviceContextAbsent !== true) throw new ForensicError("GPU context release is not recorded.");
  const participantRows = gpuParticipants(value, purpose);
  const observed = forensicRecord(value.terminalObservation, ["observedAt", "manager", "processIdentity", "cgroupEvents", "deviceProcessIds", "scopeMissing", "settled", ...(participantRows.length ? ["participantIdentities"] : [])], "Final GPU scope observation");
  if (!positiveTime(observed.observedAt) || observed.observedAt > settled.checkedAt || observed.settled !== true || typeof observed.scopeMissing !== "boolean") throw new ForensicError("Final GPU scope observation is unavailable.");
  if (observed.processIdentity !== null) {
    const identity = forensicRecord(observed.processIdentity, ["pid", "startTicks", "bootId"], "Final process observation");
    if (identity.pid !== process.pid || !Number.isSafeInteger(identity.startTicks) || (identity.startTicks as number) < 1 || typeof identity.bootId !== "string" || !/^[a-f0-9-]{36}$/.test(identity.bootId) || sameJson(identity, process)) throw new ForensicError("Original GPU process is not proved absent.");
  }
  const manager = forensicRecord(observed.manager, ["LoadState", "ActiveState", "ControlGroup", "InvocationID"], "Final scope manager observation");
  if ((manager.LoadState === "not-found") !== observed.scopeMissing || (!observed.scopeMissing && (!["inactive", "failed"].includes(String(manager.ActiveState)) || (value.invocationId !== undefined && manager.InvocationID !== value.invocationId) || (manager.ControlGroup !== "" && manager.ControlGroup !== value.controlGroup)))) throw new ForensicError("Final manager scope identity is inconsistent.");
  if (observed.cgroupEvents !== null && (typeof observed.cgroupEvents !== "string" || observed.cgroupEvents.length > 4096 || !observed.cgroupEvents.split("\n").includes("populated 0") || observed.cgroupEvents.split("\n").includes("populated 1"))) throw new ForensicError("Final cgroup is not proved empty.");
  if (!Array.isArray(observed.deviceProcessIds) || observed.deviceProcessIds.length > 65536 || observed.deviceProcessIds.some(pid => !Number.isSafeInteger(pid) || (pid as number) < 1) || observed.deviceProcessIds.includes(process.pid as number)) throw new ForensicError("Original GPU device context is not proved absent.");
  if (participantRows.length) {
    if (!Array.isArray(observed.participantIdentities) || observed.participantIdentities.length !== participantRows.length) throw new ForensicError("Candidate participant settlement observations are incomplete.");
    for (let index = 0; index < participantRows.length; index++) {
      const expected = participantRows[index], row = forensicRecord(observed.participantIdentities[index], ["role", "expectedProcess", "observedProcess"], "Settled candidate participant");
      if (row.role !== expected.role || !sameJson(row.expectedProcess, expected.process) || (observed.deviceProcessIds as number[]).includes(expected.process.pid as number)) throw new ForensicError("Candidate participant or device settlement differs.");
      if (row.observedProcess !== null) {
        const actual = gpuProcessIdentity(row.observedProcess);
        if (actual.pid !== expected.process.pid || sameJson(actual, expected.process)) throw new ForensicError("Candidate participant remains live or its observation belongs to another PID.");
      }
      if (expected.role === "bootstrap" && !sameJson(row.observedProcess, observed.processIdentity)) throw new ForensicError("Bootstrap settlement observations disagree.");
    }
  }
  return value;
}
function gpuProcessIdentity(value: unknown): ForensicJsonObject {
  const process = forensicRecord(value, ["pid", "startTicks", "bootId"], "Candidate process identity");
  if (!Number.isSafeInteger(process.pid) || (process.pid as number) < 1 || !Number.isSafeInteger(process.startTicks) || (process.startTicks as number) < 1 || typeof process.bootId !== "string" || !/^[a-f0-9-]{36}$/.test(process.bootId)) throw new ForensicError("Candidate process identity is unavailable.");
  return process as ForensicJsonObject;
}
function gpuParticipants(scope: ForensicJsonObject, purpose?: unknown): { role: string; process: ForensicJsonObject }[] {
  if (scope.participantProcesses === undefined) return [];
  if (!isCandidatePurpose(purpose) || !Array.isArray(scope.participantProcesses) || scope.participantProcesses.length < 1 || scope.participantProcesses.length > 5) throw new ForensicError("Participant extension is restricted to the CUDA bootstrap profile.");
  const roles = new Set<string>(), pids = new Set<number>();
  const rows = scope.participantProcesses.map(value => {
    const row = forensicRecord(value, ["role", "process"], "Candidate scope participant"), process = gpuProcessIdentity(row.process);
    if (typeof row.role !== "string" || !["bootstrap", "helper", "init", "mounter", "analyzer"].includes(row.role) || roles.has(row.role) || pids.has(process.pid as number) || process.bootId !== (scope.process as ForensicJsonObject).bootId) throw new ForensicError("Duplicate or inconsistent candidate participant.");
    roles.add(row.role); pids.add(process.pid as number); return { role: row.role, process };
  });
  if (!rows.some(row => row.role === "bootstrap" && sameJson(row.process, scope.process))) throw new ForensicError("Candidate scope does not retain its original bootstrap process.");
  return rows;
}
const GPU_TERMINAL_FIELDS = ["schema", "attemptId", "specSha256", "launch", "policies", "exit", "lastValidSample", "accounting", "scope", "guardianIntervention", "cleanupError", "classification", "error"] as const;
const GPU_RUNTIME_ENTROPY = {
  schema: "forensic-runtime-entropy/v1", policySource: "spatial_gpu_runtime.entropy_dependency/v1", getrandom: "existing-allowed",
  device: { path: "/dev/urandom", type: "character", major: 1, minor: 9, access: "read-only", landlockAccess: "READ_FILE" },
} as const;
function validateGpuExecution(value: ForensicJsonObject, spec: ExperimentSpec, attemptId: string, completion: ResultManifest["completion"]): void {
  if (value.reconstructionAdmission !== undefined && spec.analyzer.id !== RECONSTRUCTION_ANALYZER) throw new ForensicError("Reconstruction admission is valid only for the governed reconstruction.");
  if ((value.learnedGeometryAdmission !== undefined || value.da3Identity !== undefined) && spec.analyzer.id !== LEARNED_GEOMETRY_ANALYZER) throw new ForensicError("Learned-geometry admission is valid only for the governed learned geometry.");
  if (!spec.resources.gpu) return;
  const scene = value.workloadPurpose === SPATIAL_WORKLOAD_PURPOSE;
  if (spec.analyzer.id === LEARNED_GEOMETRY_ANALYZER) {
    // Its own explicit branch: the service-constructed learned-geometry admission, never another scene authority.
    // A failure the service refused before admission (admission null) keeps its failed record; anything else is validated.
    if (value.workloadPurpose !== SPATIAL_WORKLOAD_PURPOSE) throw new ForensicError("Learned-geometry execution lacks its spatial workload purpose.");
    if (!(completion === "failed" && value.learnedGeometryAdmission === null)) validateLearnedGeometryExecutionAdmission(value, spec);
  } else if (spec.analyzer.id === RECONSTRUCTION_ANALYZER) {
    // Its own explicit branch: the service-constructed reconstruction admission, never the train/render scene authority.
    // A failure the service refused before admission (admission null) keeps its failed record; anything else is validated.
    if (value.workloadPurpose !== SPATIAL_WORKLOAD_PURPOSE) throw new ForensicError("Reconstruction execution lacks its spatial workload purpose.");
    if (!(completion === "failed" && value.reconstructionAdmission === null)) validateReconstructionExecutionAdmission(value, spec);
  } else if (value.workloadPurpose !== undefined) validateSceneAdmission(value, spec);
  if ((value.probePurpose !== undefined && (scene || spec.analyzer.id !== "spatial-runtime-probe" || !isBootstrapPurpose(value.probePurpose))) || (value.candidateRuntime !== undefined && !isBootstrapPurpose(value.probePurpose) && !scene)) throw new ForensicError("Candidate execution purpose differs from the admitted operation.");
  validateForensicGpuRuntime(value, spec, attemptId, completion);
}
/** Shared resource/process accounting; each caller separately validates its
 * registered workload authority. This does not grant execution admission. */
export function validateForensicGpuRuntime(value: ForensicJsonObject, spec: Pick<ExperimentSpec, "resources" | "specSha256">, attemptId: string, completion: ResultManifest["completion"]): void {
  if (!spec.resources.gpu) throw new ForensicError("GPU accounting requires the registered GPU resource profile.");
  const scene = value.workloadPurpose === SPATIAL_WORKLOAD_PURPOSE;
  const purpose = scene ? value.workloadPurpose : value.probePurpose;
  const expectedNetwork = isCandidatePurpose(purpose) && (completion !== "failed" || value.candidateRuntime !== undefined) ? "private-netns-local-unix-only" : "denied";
  if (value.isolation !== "landlock-seccomp-gpu-sibling/v1" || value.network !== expectedNetwork || !sameJson(value.resources, spec.resources) || !Array.isArray(value.commands) || value.commands.length > 64) throw new ForensicError("GPU execution profile does not match the frozen reservation.");
  // New successful executions must bind the exact entropy allowance. Historical
  // failed/prelaunch manifests remain evidence of their original failure.
  if (completion !== "failed" && (value.runtimeEntropy === undefined || !sameJson(value.runtimeEntropy, GPU_RUNTIME_ENTROPY))) throw new ForensicError("GPU success lacks its exact read-only runtime entropy dependency.");
  if (value.error !== null) forensicRecord(value.error, ["code", "message"], "GPU execution error");
  else if (completion === "failed") throw new ForensicError("Failed GPU execution has no recorded cause.");
  if (value.isolationProof === null) {
    if (completion !== "failed" || value.error === null || value.commands.length > 1 || (value.error as ForensicJsonObject).code === "gpu-memory-refused") throw new ForensicError("GPU execution lacks its process proof.");
    if (value.commands.length) {
      forensicJsonObject(value.commands[0]); const command = value.commands[0];
      const terminal = forensicRecord(command.terminal, GPU_TERMINAL_FIELDS, "GPU launcher failure");
      const launch = forensicRecord(terminal.launch, ["requestedAt", "gateReleasedAt", "process", "spawnedPid"], "Failed launcher identity");
      const error = forensicRecord(terminal.error, ["code", "message"], "Failed launcher error");
      if (terminal.schema !== "forensic-process-terminal/v1" || terminal.attemptId !== attemptId || terminal.specSha256 !== spec.specSha256 || !sameJson(terminal.policies, spec.resources) || !positiveTime(launch.requestedAt) || launch.gateReleasedAt !== null || launch.process !== null || terminal.scope !== null || terminal.lastValidSample !== null || terminal.guardianIntervention !== null || terminal.classification !== "unknown-execution-failure" || !["unknown-execution-failure", "launch-failed"].includes(String(error.code)) || !sameJson(terminal.accounting, { status: "not-observed", error: null }) || command.gpuScope !== null) throw new ForensicError("GPU launcher failure does not establish that its gate stayed closed.");
      if (launch.spawnedPid === null) {
        if (terminal.exit !== null || command.returnCode !== null) throw new ForensicError("GPU launcher claims an exit without a spawned child.");
      } else {
        const exit = forensicRecord(terminal.exit, ["observedAt", "returnCode", "exitCode", "signal"], "Gated child exit");
        if (!Number.isSafeInteger(launch.spawnedPid) || (launch.spawnedPid as number) < 1 || !positiveTime(exit.observedAt) || exit.observedAt < launch.requestedAt || !Number.isSafeInteger(exit.returnCode) || (exit.returnCode as number) < -64 || (exit.returnCode as number) > 255 || exit.exitCode !== ((exit.returnCode as number) >= 0 ? exit.returnCode : null) || exit.signal !== ((exit.returnCode as number) < 0 ? -(exit.returnCode as number) : null) || command.returnCode !== exit.returnCode) throw new ForensicError("The spawned gated child has no coherent reaped exit.");
      }
    }
    return; // Coherent prelaunch failure; no process or resource claim.
  }
  const scope = settledGpuScope(value.isolationProof, attemptId, purpose);
  const allowed = ["schema", "attemptId", "unit", "process", "phase", "controlGroup", "invocationId", "kernel", "deviceBudgetEnforcement", "resourcesObserved", "settlement", "cpuAllocation", "cpuAllocationError", "terminalObservation", "terminalExecution", ...(isCandidatePurpose(purpose) ? ["participantProcesses"] : [])];
  if (Object.keys(scope).some(key => !allowed.includes(key))) throw new ForensicError("Unknown GPU scope proof field.");
  const terminal = forensicRecord(scope.terminalExecution, GPU_TERMINAL_FIELDS, "GPU terminal execution");
  const { terminalExecution: _terminal, ...snapshot } = scope;
  if (terminal.schema !== "forensic-process-terminal/v1" || terminal.attemptId !== attemptId || terminal.specSha256 !== spec.specSha256 || !sameJson(terminal.policies, spec.resources) || !sameJson(terminal.scope, snapshot)) throw new ForensicError("GPU terminal snapshot differs from the frozen attempt.");
  const launch = forensicRecord(terminal.launch, ["requestedAt", "gateReleasedAt", "process", "spawnedPid"], "GPU process launch");
  const exit = forensicRecord(terminal.exit, ["observedAt", "returnCode", "exitCode", "signal"], "GPU process exit");
  const settlement = scope.settlement as ForensicJsonObject;
  if (!positiveTime(launch.requestedAt) || !positiveTime(exit.observedAt) || exit.observedAt < launch.requestedAt || (settlement.checkedAt as number) < exit.observedAt || !sameJson(launch.process, scope.process) || launch.spawnedPid !== (scope.process as ForensicJsonObject).pid || !Number.isSafeInteger(exit.returnCode) || (exit.returnCode as number) < -64 || (exit.returnCode as number) > 255
    || (launch.gateReleasedAt !== null && (!positiveTime(launch.gateReleasedAt) || launch.gateReleasedAt < launch.requestedAt || launch.gateReleasedAt > exit.observedAt))
    || exit.exitCode !== ((exit.returnCode as number) >= 0 ? exit.returnCode : null) || exit.signal !== ((exit.returnCode as number) < 0 ? -(exit.returnCode as number) : null)) throw new ForensicError("GPU launch/exit facts are incoherent.");
  const commands = value.commands.filter(command => command !== null && typeof command === "object" && !Array.isArray(command) && command.terminal !== undefined) as ForensicJsonObject[];
  if (commands.length !== 1 || !sameJson(commands[0].terminal, terminal) || !sameJson(commands[0].gpuScope, snapshot) || commands[0].returnCode !== exit.returnCode) throw new ForensicError("GPU command and durable terminal records disagree.");
  const accounting = forensicRecord(terminal.accounting, ["status", "error"], "GPU accounting outcome");
  if (!["not-observed", "sampled", "scope-disappeared-after-exit", "final-sample-unavailable", "live-monitoring-unavailable"].includes(String(accounting.status))) throw new ForensicError("Unknown GPU accounting outcome.");
  if (accounting.error !== null) forensicRecord(accounting.error, ["type", "message"], "GPU accounting error");
  if ((accounting.status === "sampled" || accounting.status === "not-observed") !== (accounting.error === null)) throw new ForensicError("GPU accounting outcome contradicts its error.");
  if (terminal.cleanupError !== null) forensicRecord(terminal.cleanupError, ["type", "message"], "GPU cleanup error");
  if (scope.cpuAllocation !== undefined) {
    forensicJsonObject(scope.cpuAllocation); const allocation = scope.cpuAllocation;
    if (allocation.schema !== "forensic-cpu-allocation/v1" || allocation.processId !== (scope.process as ForensicJsonObject).pid || allocation.scopePath !== scope.controlGroup || allocation.requestedCount !== spec.resources.threads) throw new ForensicError("Recorded CPU allocation belongs to another process or policy.");
  }
  if (terminal.lastValidSample !== null) {
    forensicJsonObject(terminal.lastValidSample); const sample = terminal.lastValidSample;
    if (!Number.isSafeInteger(sample.samples) || (sample.samples as number) < 1 || !nonnegativeInteger(sample.hostAvailableBytes) || !nonnegativeInteger(sample.minimumObservedHostAvailableBytes) || sample.minimumObservedHostAvailableBytes > sample.hostAvailableBytes || !positiveTime(sample.firstObservedAt) || !positiveTime(sample.lastObservedAt) || sample.firstObservedAt < launch.requestedAt || sample.lastObservedAt < sample.firstObservedAt || sample.lastObservedAt > (settlement.checkedAt as number) || !sameJson(sample, scope.resourcesObserved)) throw new ForensicError("GPU last valid sample is incoherent.");
  } else if (scope.resourcesObserved !== undefined) throw new ForensicError("GPU scope claims an unrecorded resource sample.");
  let code: unknown = null;
  if (terminal.error !== null) { const error = forensicRecord(terminal.error, ["code", "message"], "GPU terminal error"); code = error.code; }
  const classes: Record<string, string> = { "gpu-memory-refused": "resource-refused", "gpu-accounting-unavailable": "monitoring-failed", "gpu-settlement-unresolved": "settlement-unresolved", cancelled: "cancelled", timeout: "timeout", "parser-failed": "process-failed" };
  if (terminal.classification !== (code === null ? "process-succeeded" : classes[String(code)] ?? "unknown-execution-failure") || code === "gpu-settlement-unresolved") throw new ForensicError("GPU terminal classification disagrees with its cause.");
  if ((code === null && exit.returnCode !== 0) || (code === "parser-failed" && exit.returnCode === 0)) throw new ForensicError("GPU terminal classification contradicts process exit.");
  let intervention: Record<string, unknown> | null = null;
  if (terminal.guardianIntervention !== null) {
    intervention = forensicRecord(terminal.guardianIntervention, ["at", "reason", "action", "evidence"], "GPU guardian intervention");
    if (!positiveTime(intervention.at) || intervention.at < launch.requestedAt || intervention.at > exit.observedAt || intervention.action !== "stop-scope-and-kill-exact" || intervention.reason !== code) throw new ForensicError("GPU guardian intervention contradicts the terminal cause.");
  }
  if (code === "gpu-memory-refused") {
    const evidence = forensicRecord(intervention?.evidence, ["observedHostAvailableBytes", "floorBytes", "sampleObservedAt"], "Measured GPU memory refusal");
    const sample = terminal.lastValidSample as ForensicJsonObject | null;
    if (!sample || evidence.floorBytes !== FORENSIC_CPU_HOST_RESERVE_BYTES || !nonnegativeInteger(evidence.observedHostAvailableBytes) || evidence.observedHostAvailableBytes >= FORENSIC_CPU_HOST_RESERVE_BYTES || evidence.observedHostAvailableBytes !== sample.hostAvailableBytes || evidence.sampleObservedAt !== sample.lastObservedAt || (evidence.sampleObservedAt as number) > (intervention!.at as number)) throw new ForensicError("Memory refusal has no positive measured floor-crossing evidence.");
  } else if (value.error !== null && (value.error as ForensicJsonObject).code === "gpu-memory-refused") throw new ForensicError("Memory refusal label lacks a measured terminal cause.");
  if (code === "gpu-accounting-unavailable" && (accounting.status !== "live-monitoring-unavailable" || accounting.error === null || !intervention || !sameJson((intervention.evidence as ForensicJsonObject)?.accounting, accounting))) throw new ForensicError("Monitoring failure lacks its actual observation failure.");
  if (code === "cancelled") {
    const evidence = forensicRecord(intervention?.evidence, ["cancelObserved"], "GPU cancellation evidence");
    if (evidence.cancelObserved !== true) throw new ForensicError("Cancellation has no observed request.");
  }
  if (code === "timeout") {
    const evidence = forensicRecord(intervention?.evidence, ["elapsedSeconds", "timeoutSeconds"], "GPU timeout evidence");
    if (!positiveTime(evidence.elapsedSeconds) || evidence.elapsedSeconds <= spec.resources.timeoutSeconds || evidence.timeoutSeconds !== spec.resources.timeoutSeconds) throw new ForensicError("Timeout has no measured budget crossing.");
  }
  if (completion !== "failed") {
    if (value.error !== null || code !== null || launch.gateReleasedAt === null || terminal.lastValidSample === null || accounting.status === "live-monitoring-unavailable" || typeof scope.controlGroup !== "string" || typeof scope.invocationId !== "string" || !/^[a-f0-9]{32}$/.test(scope.invocationId)
      || !sameJson(scope.kernel, { memoryMaxBytes: spec.resources.ramBytes, memorySwapMaxBytes: 0, maxTasks: spec.resources.gpuProfile.maxTasks, runtimeMaxUsec: spec.resources.timeoutSeconds * 1_000_000 })) throw new ForensicError("GPU success lacks its exact process, accounting, or kernel proof.");
    validateGpuAllocation(scope.cpuAllocation, scope, spec.resources.threads);
  }
}
function gpuMemoryRefused(execution: ForensicJsonObject): boolean {
  const scope = execution.isolationProof as ForensicJsonObject | null;
  const terminal = scope?.terminalExecution as ForensicJsonObject | undefined;
  return terminal?.classification === "resource-refused";
}
const CUDA_BOOTSTRAP_PURPOSE = "cuda-bootstrap/v1";
const GSPLAT_BOOTSTRAP_PURPOSE = "gsplat-bootstrap/v1";
const D1_ORACLE_PURPOSE = "spatial-d1-oracle/v1";
const D1B_ORACLE_PURPOSE = "spatial-d1b-oracle/v1";
const SPATIAL_WORKLOAD_PURPOSE = "spatial-workload/v1";
function isCandidatePurpose(value: unknown): boolean { return isBootstrapPurpose(value) || value === SPATIAL_WORKLOAD_PURPOSE; }
type BootstrapPurpose = typeof CUDA_BOOTSTRAP_PURPOSE | typeof GSPLAT_BOOTSTRAP_PURPOSE | typeof D1_ORACLE_PURPOSE | typeof D1B_ORACLE_PURPOSE | typeof D1C_GATE_PURPOSE;
function isBootstrapPurpose(value: unknown): value is BootstrapPurpose { return value === CUDA_BOOTSTRAP_PURPOSE || value === GSPLAT_BOOTSTRAP_PURPOSE || value === D1_ORACLE_PURPOSE || value === D1B_ORACLE_PURPOSE || value === D1C_GATE_PURPOSE; }
function bootstrapQualification(purpose: unknown) { return purpose === D1_ORACLE_PURPOSE || purpose === D1B_ORACLE_PURPOSE || purpose === D1C_GATE_PURPOSE ? { diagnosticExecution: true, scientificQualification: false } : purpose === GSPLAT_BOOTSTRAP_PURPOSE ? { gsplatExecution: true, spatialTraining: false, heldOutEvaluation: false } : { spatialTraining: false, gsplat: false, heldOutEvaluation: false }; }
function validateCudaBootstrapProof(proof: ForensicJsonObject, execution: ForensicJsonObject): void {
  forensicRecord(proof, ["schema", "purpose", "success", "stage", "checks", "entropy", "cuda", "runtime", "qualification", "limitations"], "CUDA bootstrap proof");
  if (proof.purpose !== CUDA_BOOTSTRAP_PURPOSE || execution.probePurpose !== CUDA_BOOTSTRAP_PURPOSE || proof.stage !== "synchronized-kernel-complete") throw new ForensicError("CUDA bootstrap purpose or completion differs from the service.");
  if (!sameJson(proof.checks, { networkDenied: true, unixNetworkDenied: true, foreignReadDenied: true, ungrantedInputDenied: true, compilerExecDenied: true, cacheWriteDenied: true, foreignDeviceDenied: true })) throw new ForensicError("CUDA bootstrap denial checks are incomplete.");
  if (!sameJson(proof.cuda, { deviceCount: 1, synchronized: true, input: [0, 1, 2, 3], output: [1, 2, 5, 10] })) throw new ForensicError("CUDA bootstrap synchronized kernel evidence differs.");
  const runtime = forensicRecord(proof.runtime, ["torch", "cuda", "deviceName", "computeCapability", "cpuAffinity", "deviceMemoryBudgetBytes", "maxMemoryAllocatedBytes", "maxMemoryReservedBytes"], "CUDA bootstrap runtime");
  if (![runtime.torch, runtime.cuda, runtime.deviceName].every(value => typeof value === "string" && value.length > 0 && value.length <= 256)
    || runtime.deviceName !== "NVIDIA GB10" || !sameJson(runtime.computeCapability, [12, 1]) || runtime.deviceMemoryBudgetBytes !== 8 * 1024 ** 3
    || ![runtime.maxMemoryAllocatedBytes, runtime.maxMemoryReservedBytes].every(value => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= (runtime.deviceMemoryBudgetBytes as number))) throw new ForensicError("CUDA bootstrap runtime or bounded allocator evidence differs.");
  if (!sameJson(proof.qualification, { spatialTraining: false, gsplat: false, heldOutEvaluation: false })) throw new ForensicError("Limited CUDA evidence cannot qualify spatial execution.");
  if (!Array.isArray(proof.limitations) || proof.limitations.length < 1 || proof.limitations.length > 16 || !proof.limitations.every(value => typeof value === "string" && value.length > 0 && value.length <= 1024)) throw new ForensicError("CUDA bootstrap scope is missing.");
}
function validateGsplatBootstrapProof(proof: ForensicJsonObject, execution: ForensicJsonObject): void {
  forensicRecord(proof, ["schema", "purpose", "success", "stage", "checks", "entropy", "reference", "denialControls", "runtime", "qualification", "limitations", "gsplatIdentity", "oracle", "cuda"], "Gsplat bootstrap proof");
  if (proof.schema !== "forensic-gsplat-bootstrap-probe/v1" || proof.purpose !== GSPLAT_BOOTSTRAP_PURPOSE || execution.probePurpose !== GSPLAT_BOOTSTRAP_PURPOSE || proof.stage !== "gsplat-reference-complete" || proof.success !== true || !sameJson(proof.qualification, bootstrapQualification(GSPLAT_BOOTSTRAP_PURPOSE))) throw new ForensicError("Gsplat bootstrap scope is incomplete or expanded.");
  if (!sameJson(proof.checks, { networkDenied: true, unixNetworkDenied: true, foreignReadDenied: true, ungrantedInputDenied: true, compilerExecDenied: true, cacheWriteDenied: true, foreignDeviceDenied: true })) throw new ForensicError("Gsplat isolation observations are incomplete.");
  if (!sameJson(proof.cuda, { deviceCount: 1, synchronized: true })) throw new ForensicError("Gsplat device count or synchronization is unobserved.");
  const identity = forensicRecord(proof.gsplatIdentity, ["schema", "version", "sourceCommit", "wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"], "Gsplat pinned identity");
  if (identity.schema !== "forensic-gsplat-identity/v1" || identity.version !== "1.6.0" || identity.sourceCommit !== "512d366b67073d77ca099ede742683c165dfc23b" || !sameJson(identity, execution.gsplatIdentity)) throw new ForensicError("Gsplat identity differs from its frozen capsule.");
  for (const key of ["wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"]) forensicSha(identity[key]);
  const runtime = forensicRecord(proof.runtime, ["torch", "cuda", "deviceName", "computeCapability", "prebuiltExtensionSha256", "maxMemoryAllocatedBytes", "maxMemoryReservedBytes", "deviceMemoryBudgetBytes", "cpuAffinity", "gsplat"], "Gsplat runtime");
  if (runtime.torch !== "2.11.0+cu130" || runtime.cuda !== "13.0" || runtime.gsplat !== identity.version || runtime.deviceName !== "NVIDIA GB10" || !sameJson(runtime.computeCapability, [12, 1]) || runtime.prebuiltExtensionSha256 !== identity.prebuiltExtensionSha256 || runtime.deviceMemoryBudgetBytes !== 8 * 1024 ** 3 || ![runtime.maxMemoryAllocatedBytes, runtime.maxMemoryReservedBytes].every(value => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 8 * 1024 ** 3)) throw new ForensicError("Gsplat runtime differs from the pinned GB10 environment.");
  const oracle = forensicRecord(proof.oracle, ["schema", "fixture", "referenceProbeSha256", "renderObservations", "repeatedReference", "repeatability"], "Gsplat numerical oracle");
  forensicSha(oracle.referenceProbeSha256);
  if (oracle.schema !== "forensic-gsplat-oracle/v1" || oracle.fixture !== "frozen-two-camera-single-gaussian/v1" || oracle.referenceProbeSha256 !== execution.gsplatReferenceProbeSha256) throw new ForensicError("Gsplat oracle differs from its frozen reference source.");
  const references: ForensicJsonObject[] = [];
  for (const value of [proof.reference, oracle.repeatedReference]) {
    forensicJsonObject(value); references.push(value);
    if (value.schema !== "forensic-spatial-reference-probe/v1" || value.success !== true || !sameJson(value.errors, []) || value.projectionTolerancePx !== 1e-4 || value.pixelCenterCentroidTolerancePx !== .03 || value.expectedDepthTolerance !== 1e-4 || !Array.isArray(value.cases) || value.cases.length !== 2) throw new ForensicError("Gsplat reference oracle is incomplete or its tolerances changed.");
    for (const [index, item] of value.cases.entries()) {
      forensicJsonObject(item);
      if (item.angleRadians !== [0, .37][index] || !sameJson(item.center, [[0, 0, 0], [1.2, -.4, .7]][index]) || !sameJson(item.expectedPixel, [17.6, 15.2]) || item.finite !== true || item.adamFirstStepFinite !== true || !Number.isSafeInteger(item.coveredPixels) || (item.coveredPixels as number) < 1 || (item.coveredPixels as number) > 1024) throw new ForensicError("Gsplat reference camera or visibility differs.");
      for (const [key, bound] of [["projectionErrorPx", 1e-4], ["centroidErrorPx", .03], ["expectedDepthError", 1e-4]] as const) if (typeof item[key] !== "number" || item[key] < 0 || item[key] > bound) throw new ForensicError("Gsplat reference measurement exceeds its frozen tolerance.");
      for (const key of ["referenceMeanPixel", "alphaCentroidPixel"]) if (!Array.isArray(item[key]) || item[key].length !== 2 || !item[key].every(x => typeof x === "number" && Number.isFinite(x))) throw new ForensicError("Gsplat projection measurement is not finite.");
      if (Math.hypot(...(item.referenceMeanPixel as number[]).map((v, i) => v - [17.6, 15.2][i])) > 1e-4 || Math.hypot(...(item.alphaCentroidPixel as number[]).map((v, i) => v - [17.6, 15.2][i])) > .03) throw new ForensicError("Gsplat reported error disagrees with its measured projection.");
      const gradients = forensicRecord(item.gradients, ["positions", "rotations", "scales", "opacities", "colors"], "Gsplat reference gradients");
      for (const [name, gradient] of Object.entries(gradients)) { const g = forensicRecord(gradient, ["finite", "norm"], "Reference gradient"); if (g.finite !== true || typeof g.norm !== "number" || !Number.isFinite(g.norm) || g.norm < 0 || ["positions", "colors", "opacities"].includes(name) && g.norm === 0) throw new ForensicError("Gsplat reference gradient is invalid."); }
    }
  }
  if (!Array.isArray(oracle.renderObservations) || oracle.renderObservations.length !== 4) throw new ForensicError("Gsplat repeat observations are incomplete.");
  for (const [index, value] of oracle.renderObservations.entries()) {
    const row = forensicRecord(value, ["runIndex", "caseIndex", "renderShape", "alphaShape", "means2dShape", "device", "finite", "alphaMin", "alphaMax", "coveredPixels", "projectedPixel"], "Gsplat render observation");
    const run = Math.floor(index / 2), caseIndex = index % 2, expected = (references[run].cases as ForensicJsonObject[])[caseIndex];
    if (row.runIndex !== run || row.caseIndex !== caseIndex || !sameJson(row.renderShape, [1, 32, 32, 4]) || !sameJson(row.alphaShape, [1, 32, 32, 1]) || !sameJson(row.means2dShape, [1, 1, 2]) || row.device !== "cuda:0" || row.finite !== true || typeof row.alphaMin !== "number" || typeof row.alphaMax !== "number" || !Number.isFinite(row.alphaMin) || !Number.isFinite(row.alphaMax) || row.alphaMin < 0 || row.alphaMax > 1 || row.alphaMax < row.alphaMin || row.coveredPixels !== expected.coveredPixels || !sameJson(row.projectedPixel, expected.referenceMeanPixel)) throw new ForensicError("Gsplat render dimensions, device, visibility or projection differ.");
  }
  const repeated = forensicRecord(oracle.repeatability, ["schema", "runs", "absoluteTolerance", "compared", "cases", "pass"], "Gsplat repeated tensor oracle");
  if (repeated.schema !== "forensic-gsplat-oracle-repeatability/v1" || repeated.runs !== 2 || repeated.absoluteTolerance !== 0 || !sameJson(repeated.compared, ["rendered-rgb-depth", "alpha", "projected-means"]) || repeated.pass !== true || !sameJson(repeated.cases, [0, 1].map(caseIndex => ({ caseIndex, maxRenderedDifference: 0, maxAlphaDifference: 0, maxProjectionDifference: 0, exact: true })))) throw new ForensicError("Gsplat repeated tensors differ from the declared exact oracle.");
  if (!Array.isArray(proof.limitations) || !proof.limitations.length || proof.limitations.length > 16 || !proof.limitations.every(value => typeof value === "string" && value.length > 0 && value.length <= 2048)) throw new ForensicError("Gsplat execution-only scope is absent.");
}
async function validateD1Proof(proof: ForensicJsonObject, execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<void> {
  forensicRecord(proof, ["schema", "purpose", "stage", "success", "bootstrap", "runtime", "cuda", "qualification", "d1", "limitations"], "D1 proof");
  if (proof.schema !== "forensic-spatial-d1-probe/v1" || proof.purpose !== D1_ORACLE_PURPOSE || execution.probePurpose !== D1_ORACLE_PURPOSE || proof.stage !== "d1-observation-complete" || proof.success !== true || !sameJson(proof.qualification, bootstrapQualification(D1_ORACLE_PURPOSE))) throw new ForensicError("D1 observation scope is incomplete or expanded.");
  forensicJsonObject(proof.bootstrap); forensicJsonObject(proof.bootstrap.runtime); forensicJsonObject(proof.runtime);
  validateGsplatBootstrapProof(proof.bootstrap, { ...execution, probePurpose: GSPLAT_BOOTSTRAP_PURPOSE });
  const runtime = { ...proof.bootstrap.runtime };
  for (const key of ["maxMemoryAllocatedBytes", "maxMemoryReservedBytes"]) {
    const value = proof.runtime[key];
    if (!Number.isSafeInteger(value) || (value as number) < (runtime[key] as number) || (value as number) > 8589934592) throw new ForensicError("D1 allocator observation differs.");
    runtime[key] = value;
  }
  if (!sameJson(runtime, proof.runtime) || !sameJson(proof.cuda, { deviceCount: 1, synchronized: true })) throw new ForensicError("D1 runtime identity differs.");
  const d1 = forensicRecord(proof.d1, ["descriptor", "outputs", "finiteOutputs"], "D1 measurements");
  const descriptor = forensicRecord(d1.descriptor, ["schema", "oracle", "bootstrap", "request", "inputs"], "D1 fixture capsule");
  if (descriptor.schema !== "forensic-spatial-d1-capsule/v1" || !sameJson(descriptor, execution.d1Descriptor) || d1.finiteOutputs !== true || !Array.isArray(descriptor.inputs) || descriptor.inputs.length !== 10) throw new ForensicError("D1 fixture identity differs.");
  const paths = new Set<string>(), hashes: string[] = []; let bytes = 0;
  for (const [index, value] of [descriptor.oracle, descriptor.bootstrap, descriptor.request, ...descriptor.inputs].entries()) {
    const row = forensicRecord(value, ["path", "sha256", "byteLength"], "D1 exact source"); forensicSha(row.sha256);
    if (typeof row.path !== "string" || !row.path.startsWith("/") || row.path.split("/").includes("..") || paths.has(row.path) || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) <= 0 || (row.byteLength as number) > (index < 3 ? 1024 ** 2 : 32 * 1024 ** 2)) throw new ForensicError("D1 source is duplicate or unbounded.");
    paths.add(row.path);
    if (index >= 3) { hashes.push(row.sha256 as string); bytes += row.byteLength as number; }
    if (index < 2 && !row.path.endsWith(index === 0 ? "/spatial_d1_oracle.py" : "/spatial_gsplat_probe.py")) throw new ForensicError("D1 source module differs.");
  }
  if (!sameJson(hashes, [...new Set(hashes)].sort()) || bytes > 128 * 1024 ** 2 || !Array.isArray(d1.outputs) || d1.outputs.length !== 2) throw new ForensicError("D1 input ordering or output count differs.");
  let scientific: ForensicJsonObject | undefined;
  for (const [index, value] of d1.outputs.entries()) {
    const row = forensicRecord(value, ["basename", "sha256", "byteLength"], "D1 retained output"); forensicSha(row.sha256);
    if (row.basename !== ["d1-oracle.json", "d1-tensors.npz"][index] || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) <= 0 || (row.byteLength as number) > (index === 0 ? 1024 ** 2 : 32 * 1024 ** 2)) throw new ForensicError("D1 output differs from declared bounds.");
    const declared = manifest.outputs.find(item => item.basename === row.basename);
    if (!declared || declared.sha256 !== row.sha256 || declared.byteLength !== row.byteLength || !outputs.some(item => item.sha256 === row.sha256 && item.byteLength === row.byteLength)) throw new ForensicError("D1 output identity differs from retained artifact bytes.");
    if (index === 0) scientific = await candidateJsonArtifact(row, outputs, manifest, 1024 ** 2);
  }
  const report = scientific!;
  forensicJsonObject(report.sourcePins);
  const request = forensicRecord(report.request, ["action", "gpuBudgetBytes", "parameters"], "D1 scientific request");
  const parameters = forensicRecord(request.parameters, ["version", "initialSha256", "trainingSha256", "historySha256", "firstFrameId", "repetitions", "seed", "controls"], "D1 scientific parameters");
  if (report.schema !== "forensic-spatial-d1/v1" || report.success !== true || report.scientificQualification !== false || report.trainingPerformed !== false || report.repetitions !== 10 || report.requestCanonicalSha256 !== forensicHash(request) || report.sourcePins.oracle !== (descriptor.oracle as ForensicJsonObject).sha256 || !sameJson(report.tensors, d1.outputs[1]) || request.action !== "spatial-d1-oracle" || request.gpuBudgetBytes !== 8589934592 || parameters.version !== "forensic-spatial-d1/v1" || parameters.repetitions !== 10 || parameters.seed !== 7 || !sameJson(parameters.controls, ["full-first-step", "fixed-native-backward", "fixed-gradient-adam", "native-raster-single-warp", "native-raster-multiple-warps"]) || !["initialSha256", "trainingSha256", "historySha256"].every(key => hashes.includes(parameters[key] as string))) throw new ForensicError("D1 scientific report changed its frozen observation scope or source identity.");
  if (!Array.isArray(proof.limitations) || proof.limitations.length < 1 || proof.limitations.length > 16 || !proof.limitations.every(value => typeof value === "string" && value.length > 0 && value.length <= 1024)) throw new ForensicError("D1 scope is missing.");
}
async function validateD1bProof(proof: ForensicJsonObject, execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<void> {
  forensicRecord(proof, ["schema", "purpose", "stage", "success", "bootstrap", "runtime", "cuda", "qualification", "d1b", "limitations"], "D1b proof");
  if (proof.schema !== "forensic-spatial-d1b-probe/v1" || proof.purpose !== D1B_ORACLE_PURPOSE || execution.probePurpose !== D1B_ORACLE_PURPOSE || proof.stage !== "d1b-observation-complete" || proof.success !== true || !sameJson(proof.qualification, bootstrapQualification(D1B_ORACLE_PURPOSE))) throw new ForensicError("D1b observation scope is incomplete or expanded.");
  forensicJsonObject(proof.bootstrap); forensicJsonObject(proof.bootstrap.runtime); forensicJsonObject(proof.runtime);
  validateGsplatBootstrapProof(proof.bootstrap, { ...execution, probePurpose: GSPLAT_BOOTSTRAP_PURPOSE });
  const runtime = { ...proof.bootstrap.runtime };
  for (const key of ["maxMemoryAllocatedBytes", "maxMemoryReservedBytes"]) {
    const value = proof.runtime[key];
    if (!Number.isSafeInteger(value) || (value as number) < (runtime[key] as number) || (value as number) > 8589934592) throw new ForensicError("D1b allocator observation differs.");
    runtime[key] = value;
  }
  if (!sameJson(runtime, proof.runtime) || !sameJson(proof.cuda, { deviceCount: 1, synchronized: true })) throw new ForensicError("D1b runtime identity differs.");
  const d1b = forensicRecord(proof.d1b, ["descriptor", "outputs", "finiteOutputs", "nativeDiagnostic", "criteriaCanonicalSha256", "buildManifestCanonicalSha256"], "D1b measurements");
  const descriptor = forensicRecord(d1b.descriptor, ["schema", "oracle", "bootstrap", "request", "criteria", "buildManifest", "diagnosticExtension", "inputs"], "D1b fixture capsule");
  if (descriptor.schema !== "forensic-spatial-d1b-capsule/v1" || !sameJson(descriptor, execution.d1bDescriptor) || d1b.finiteOutputs !== true || !Array.isArray(descriptor.inputs) || descriptor.inputs.length !== 10) throw new ForensicError("D1b fixture identity differs.");
  const paths = new Set<string>(), hashes: string[] = []; let bytes = 0;
  for (const [index, value] of [descriptor.oracle, descriptor.bootstrap, descriptor.request, descriptor.criteria, descriptor.buildManifest, descriptor.diagnosticExtension, ...descriptor.inputs].entries()) {
    const row = forensicRecord(value, ["path", "sha256", "byteLength"], "D1b exact source"); forensicSha(row.sha256);
    if (typeof row.path !== "string" || !row.path.startsWith("/") || row.path.split("/").includes("..") || paths.has(row.path) || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) <= 0 || (row.byteLength as number) > (index < 5 ? 1024 ** 2 : 32 * 1024 ** 2)) throw new ForensicError("D1b source is duplicate or unbounded.");
    paths.add(row.path);
    if (index >= 6) { hashes.push(row.sha256 as string); bytes += row.byteLength as number; }
    if (index < 2 && !row.path.endsWith(index === 0 ? "/spatial_d1b_oracle.py" : "/spatial_gsplat_probe.py")) throw new ForensicError("D1b source module differs.");
  }
  if (!sameJson(hashes, [...new Set(hashes)].sort()) || bytes > 128 * 1024 ** 2 || !Array.isArray(d1b.outputs) || d1b.outputs.length !== 2) throw new ForensicError("D1b input ordering or output count differs.");
  forensicJsonObject(descriptor.diagnosticExtension);
  const native = forensicRecord(d1b.nativeDiagnostic, ["module", "path", "sha256", "byteLength"], "D1b loaded native artifact");
  if (!sameJson(native, { module: "spatial_d1b_native", ...descriptor.diagnosticExtension }) || native.sha256 === proof.bootstrap.runtime.prebuiltExtensionSha256 || !(native.path as string).endsWith(".so")) throw new ForensicError("D1b native artifact replaced production or changed its pinned identity.");
  forensicSha(d1b.criteriaCanonicalSha256); forensicSha(d1b.buildManifestCanonicalSha256);
  let scientific: ForensicJsonObject | undefined;
  for (const [index, value] of d1b.outputs.entries()) {
    const row = forensicRecord(value, ["basename", "sha256", "byteLength"], "D1b retained output"); forensicSha(row.sha256);
    if (row.basename !== ["d1b-oracle.json", "d1b-tensors.npz"][index] || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) <= 0 || (row.byteLength as number) > (index === 0 ? 1024 ** 2 : 32 * 1024 ** 2)) throw new ForensicError("D1b output differs from declared bounds.");
    const declared = manifest.outputs.find(item => item.basename === row.basename);
    if (!declared || declared.sha256 !== row.sha256 || declared.byteLength !== row.byteLength || !outputs.some(item => item.sha256 === row.sha256 && item.byteLength === row.byteLength)) throw new ForensicError("D1b output identity differs from retained artifact bytes.");
    if (index === 0) scientific = await candidateJsonArtifact(row, outputs, manifest, 1024 ** 2);
  }
  const report = scientific!;
  forensicJsonObject(report.sourcePins);
  const request = forensicRecord(report.request, ["action", "gpuBudgetBytes", "parameters"], "D1b scientific request");
  const parameters = forensicRecord(request.parameters, ["version", "initialSha256", "trainingSha256", "historySha256", "firstFrameId", "repetitions", "seed", "controls"], "D1b scientific parameters");
  if (report.schema !== "forensic-spatial-d1b/v1" || report.success !== true || report.scientificQualification !== false || report.trainingPerformed !== false || report.repetitions !== 10 || report.requestCanonicalSha256 !== forensicHash(request) || report.sourcePins.oracle !== (descriptor.oracle as ForensicJsonObject).sha256 || report.sourcePins.diagnosticExtension !== native.sha256 || report.criteriaCanonicalSha256 !== d1b.criteriaCanonicalSha256 || report.buildManifestCanonicalSha256 !== d1b.buildManifestCanonicalSha256 || !sameJson(report.tensors, d1b.outputs[1]) || request.action !== "spatial-d1b-oracle" || request.gpuBudgetBytes !== 8589934592 || parameters.version !== "forensic-spatial-d1b/v1" || parameters.repetitions !== 10 || parameters.seed !== 7 || !sameJson(parameters.controls, ["atomic-first-step", "deterministic-first-step", "selected-tile-native-parity", "all-tile-warp-native-parity"]) || !["initialSha256", "trainingSha256", "historySha256"].every(key => hashes.includes(parameters[key] as string))) throw new ForensicError("D1b scientific report changed its frozen observation scope or source identity.");
  if (!Array.isArray(proof.limitations) || proof.limitations.length < 1 || proof.limitations.length > 16 || !proof.limitations.every(value => typeof value === "string" && value.length > 0 && value.length <= 1024)) throw new ForensicError("D1b scope is missing.");
}
export async function validateD1cGateProof(proof: ForensicJsonObject, execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<void> {
  forensicRecord(proof, ["schema", "purpose", "stage", "success", "bootstrap", "runtime", "cuda", "qualification", "d1c", "limitations"], "D1c gate proof");
  if (proof.schema !== "forensic-spatial-d1c-probe/v1" || proof.purpose !== D1C_GATE_PURPOSE || execution.probePurpose !== D1C_GATE_PURPOSE || proof.stage !== "d1c-observation-complete" || proof.success !== true || !sameJson(proof.qualification, bootstrapQualification(D1C_GATE_PURPOSE))) throw new ForensicError("D1c observation scope is incomplete or expanded.");
  forensicJsonObject(proof.bootstrap); forensicJsonObject(proof.bootstrap.runtime); forensicJsonObject(proof.runtime);
  validateGsplatBootstrapProof(proof.bootstrap, { ...execution, probePurpose: GSPLAT_BOOTSTRAP_PURPOSE });
  const runtime = { ...proof.bootstrap.runtime };
  for (const key of ["maxMemoryAllocatedBytes", "maxMemoryReservedBytes"]) {
    const value = proof.runtime[key];
    if (!Number.isSafeInteger(value) || (value as number) < (runtime[key] as number) || (value as number) > 8589934592) throw new ForensicError("D1c allocator observation differs.");
    runtime[key] = value;
  }
  if (!sameJson(runtime, proof.runtime) || !sameJson(proof.cuda, { deviceCount: 1, synchronized: true })) throw new ForensicError("D1c runtime identity differs.");
  const measured = forensicRecord(proof.d1c, ["descriptor", "scope", "selection", "outputs", "finiteOutputs", "nativeDiagnostic", "criteriaCanonicalSha256", "buildManifestCanonicalSha256", "gatePassed"], "D1c gate measurements");
  const descriptor = parseD1cDescriptor(measured.descriptor), scope = parseD1cScope(measured.scope);
  const selection = forensicRecord(measured.selection, ["sourceSha256", "request"], "D1c selected request"); forensicSha(selection.sourceSha256);
  if (descriptor.phase !== "gate" || !sameJson(descriptor, execution.d1cDescriptor) || !sameJson(scope, execution.d1cScope) || !sameJson(selection, execution.d1cSelection) || manifest.inputs.length !== 1 || manifest.inputs[0].sha256 !== selection.sourceSha256 || measured.finiteOutputs !== true || typeof measured.gatePassed !== "boolean" || !Array.isArray(measured.outputs) || measured.outputs.length !== 3) throw new ForensicError("D1c gate changed its bound source, scope or output closure.");
  const native = forensicRecord(measured.nativeDiagnostic, ["module", "path", "sha256", "byteLength"], "D1c loaded native artifact");
  forensicJsonObject(descriptor.diagnosticExtension);
  if (!sameJson(native, { module: "spatial_d1c_native", ...descriptor.diagnosticExtension }) || native.sha256 === proof.bootstrap.runtime.prebuiltExtensionSha256) throw new ForensicError("D1c native artifact replaced production or changed identity.");
  forensicSha(measured.criteriaCanonicalSha256); forensicSha(measured.buildManifestCanonicalSha256);
  for (const [index, value] of measured.outputs.entries()) {
    const row = forensicRecord(value, ["basename", "sha256", "byteLength"], "D1c gate output"); forensicSha(row.sha256);
    if (row.basename !== ["d1c-gate.json", "d1c-gate-0.npz", "d1c-gate-1.npz"][index] || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > (index === 0 ? 1024 ** 2 : 32 * 1024 ** 2)) throw new ForensicError("D1c output exceeds its fixed closure.");
    candidateArtifact(row, outputs, manifest);
  }
  const report = await candidateJsonArtifact(measured.outputs[0], outputs, manifest, 1024 ** 2);
  forensicJsonObject(report.sourcePins); forensicJsonObject(report.gate);
  const request = forensicRecord(report.request, ["action", "parameters", "gpuBudgetBytes"], "D1c scientific request");
  if (report.schema !== "forensic-spatial-d1c-gate/v1" || report.success !== true || report.scientificQualification !== false || report.trainingPerformed !== false || !sameJson(request, selection.request) || request.action !== "spatial-d1c-gate" || request.gpuBudgetBytes !== 8589934592 || report.requestCanonicalSha256 !== forensicHash(request) || report.sourcePins.oracle !== (descriptor.oracle as ForensicJsonObject).sha256 || report.sourcePins.diagnosticExtension !== native.sha256 || report.criteriaCanonicalSha256 !== measured.criteriaCanonicalSha256 || report.buildManifestCanonicalSha256 !== measured.buildManifestCanonicalSha256 || report.gate.passed !== measured.gatePassed || report.gate.stopRequired !== !measured.gatePassed || !sameJson(report.tensors, measured.outputs.slice(1))) throw new ForensicError("D1c scientific gate report changed its measured scope or identity.");
  if (!Array.isArray(proof.limitations) || proof.limitations.length < 1 || proof.limitations.length > 16 || !proof.limitations.every(v => typeof v === "string" && v.length > 0 && v.length <= 1024)) throw new ForensicError("D1c gate scope is missing.");
}
function candidateIdentity(report: ForensicJsonObject, key: string, participant: { process: ForensicJsonObject }): ForensicJsonObject {
  forensicJsonObject(report[key]); const identity = report[key];
  if (identity.hostPid !== participant.process.pid || identity.startTicks !== participant.process.startTicks) throw new ForensicError("Candidate report identity differs from its durable participant.");
  return identity;
}
function validateCandidateWitnesses(report: ForensicJsonObject, scope: ForensicJsonObject, analyzer: ForensicJsonObject, sourcePins: Map<string, string>): void {
  forensicJsonObject(report.brokerSession); const session = report.brokerSession;
  forensicJsonObject(session.broker); const broker = session.broker;
  if (session.started !== true || session.threadAlive !== false || session.pinsClosed !== true || session.pinCloseAttempted !== true || session.startFailure !== null || !sameJson(session.errors, []) || broker.done !== true || broker.error !== null || broker.continueUsed !== false || broker.authority !== "same-analyzer-TGID-only" || broker.maxEvents !== 512 || broker.maxTasks !== 64 || broker.hostPid !== analyzer.hostPid || broker.startTicks !== analyzer.startTicks || !Array.isArray(broker.events) || broker.events.length > 512) throw new ForensicError("Candidate broker settlement or authority differs.");
  forensicJsonObject(session.finalFilterWitnesses); const witnesses = session.finalFilterWitnesses;
  if (witnesses.complete !== true || !sameJson(witnesses.configuredPhases, ["pre-torch", "post-cuda"]) || !Array.isArray(witnesses.rows) || witnesses.rows.length !== 2) throw new ForensicError("Both external final-filter phases are required.");
  forensicJsonObject(report.analyzerBoundary); forensicJsonObject(report.analyzerBoundary.hostStatus);
  const baseline = report.analyzerBoundary.hostStatus;
  let previousEnd = 0; const notifications = new Set<string>();
  for (let index = 0; index < 2; index++) {
    const row = witnesses.rows[index]; forensicJsonObject(row); forensicJsonObject(row.witness); const w = row.witness;
    forensicJsonObject(w.identityBefore); forensicJsonObject(w.identityAfter); forensicJsonObject(w.kernelStatus); forensicJsonObject(w.kernelStatus.fields); forensicJsonObject(w.sourceBinding); forensicJsonObject(w.prefilter); forensicJsonObject(w.observed);
    const identity = w.identityBefore, status = w.kernelStatus.fields;
    if (row.phase !== ["pre-torch", "post-cuda"][index] || w.phase !== row.phase || w.origin !== "trusted external proc observation" || row.failure !== null || row.originalDenyCompleted !== true || w.complete !== true || w.closeError !== null || w.notificationValidBefore !== true || w.notificationValidAfter !== true || !sameJson(identity, w.identityAfter) || identity.hostPid !== analyzer.hostPid || identity.startTicks !== analyzer.startTicks || identity.scope !== `0::${scope.controlGroup}` || !sameJson(identity.namespaces, analyzer.namespaces) || !positiveTime(w.startedMonotonic) || !positiveTime(w.endedMonotonic) || w.startedMonotonic < previousEnd || w.endedMonotonic < w.startedMonotonic) throw new ForensicError("External final-filter witness lost identity or ordering.");
    previousEnd = w.endedMonotonic;
    if (!sameJson(w.prefilter, { Seccomp: Number(baseline.Seccomp), Seccomp_filters: Number(baseline.Seccomp_filters) }) || baseline.Seccomp !== "2" || !/^\d+$/.test(String(baseline.Seccomp_filters)) || !sameJson(w.observed, { Seccomp: 2, Seccomp_filters: Number(baseline.Seccomp_filters) + 1, NoNewPrivs: 1 }) || status.Seccomp !== "2" || status.Seccomp_filters !== String(Number(baseline.Seccomp_filters) + 1) || status.NoNewPrivs !== "1" || status.Pid !== String(analyzer.hostPid) || status.Tgid !== String(analyzer.hostPid) || !["CapInh", "CapPrm", "CapEff", "CapAmb"].every(key => status[key] === "0000000000000000")) throw new ForensicError("External kernel final-filter state differs from its stopped baseline.");
    const raw = w.kernelStatus.raw;
    if (typeof raw !== "string" || Buffer.byteLength(raw) > 65536 || Buffer.byteLength(raw) !== w.kernelStatus.byteLength || createHash("sha256").update(raw).digest("hex") !== w.kernelStatus.sha256) throw new ForensicError("External raw kernel status differs from its digest.");
    const parsed = Object.fromEntries(raw.trim().split("\n").map(line => { const colon = line.indexOf(":"); return [line.slice(0, colon), line.slice(colon + 1).trim()]; }));
    for (const key of ["Seccomp", "Seccomp_filters", "NoNewPrivs", "Pid", "Tgid", "CapInh", "CapPrm", "CapEff", "CapAmb"]) if (parsed[key] !== status[key]) throw new ForensicError("Kernel status projection differs from its raw bytes.");
    forensicJsonObject(row.eventAfter); const event = row.eventAfter;
    if (typeof row.notificationId !== "string" || notifications.has(row.notificationId) || !sameJson(row.eventBefore, event) || !sameJson(w.notification, event) || event.notificationId !== row.notificationId || event.action !== "deny" || event.callerHostTid !== analyzer.hostPid || event.path !== "/proc/self/task/2147483647/comm" || event.flags !== 577 || event.mode !== 438 || event.syscall !== 56 || event.remoteFd !== undefined || event.responseExpired !== undefined || !broker.events.some(record => sameJson(record, event))) throw new ForensicError("External witness is not bound to the unchanged canonical denial.");
    notifications.add(row.notificationId);
    const filterSha = sourcePins.get("candidate_filter.py");
    if (!filterSha || w.expectedFilterSourceSha256 !== filterSha || w.sourceBinding.sha256 !== filterSha) throw new ForensicError("Final-filter source differs from the retained source closure.");
  }
}
const CUDA_TRACE_SYSCALLS = ["shmget", "shmat", "shmdt", "shmctl", "semget", "semop", "semtimedop", "semctl", "msgget", "msgsnd", "msgrcv", "msgctl", "mq_open", "mq_unlink", "mq_timedsend", "mq_timedreceive", "mq_notify", "mq_getsetattr", "socket", "bind", "listen", "connect", "close", "write", "openat", "dup", "dup2", "dup3", "fcntl", "close_range", "ioctl"].sort();
interface TraceRange { line: number; byteOffset: number; byteLength: number; sha256: string }
/** The descriptor owner verifies the entire artifact. This second streamed pass
 * checks exact indexed lines, retaining at most 258 bounded line slices. */
async function verifyCompactTraceRanges(artifact: ArtifactRef, raw: ForensicJsonObject, events: ForensicJsonObject[]): Promise<Map<number, string>> {
  const ranges = new Map<number, TraceRange>();
  for (const event of events) {
    if (!Array.isArray(event.sourceRanges) || event.sourceRanges.length < 1 || event.sourceRanges.length > 2) throw new ForensicError("Compact event has no bounded raw line references.");
    for (const value of event.sourceRanges) {
      const row = forensicRecord(value, ["line", "byteOffset", "byteLength", "sha256"], "Trace line range"); forensicSha(row.sha256);
      if (!Number.isSafeInteger(row.line) || (row.line as number) < 1 || !nonnegativeInteger(row.byteOffset) || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > 16384 || (row.byteOffset as number) + (row.byteLength as number) > artifact.byteLength) throw new ForensicError("Trace event range is outside the retained bytes.");
      const range = row as unknown as TraceRange, previous = ranges.get(range.byteOffset);
      if (previous && !sameJson(previous, range)) throw new ForensicError("Conflicting trace ranges share an offset.");
      ranges.set(range.byteOffset, range);
    }
  }
  const ordered = [...ranges.values()].sort((a, b) => a.byteOffset - b.byteOffset);
  if (ordered.length > 258 || ordered.some((row, i) => i > 0 && ordered[i - 1].byteOffset + ordered[i - 1].byteLength > row.byteOffset)) throw new ForensicError("Compact event ranges overlap or exceed the fixed index bound.");
  const buffers = new Map(ordered.map(row => [row.byteOffset, Buffer.alloc(row.byteLength)])), lineNumbers = new Map<number, number>();
  const { stream } = await openVerifiedArtifact(artifact), reader = stream.getReader();
  let offset = 0, lineCount = 0, lastByte: number | null = null;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      const chunk = Buffer.from(value), end = offset + chunk.length;
      for (const row of ordered) {
        const first = Math.max(row.byteOffset, offset), last = Math.min(row.byteOffset + row.byteLength, end);
        if (first < last) chunk.copy(buffers.get(row.byteOffset)!, first - row.byteOffset, first - offset, last - offset);
        if (row.byteOffset >= offset && row.byteOffset < end) {
          let count = lineCount; for (let i = 0; i < row.byteOffset - offset; i++) if (chunk[i] === 10) count++;
          lineNumbers.set(row.byteOffset, count + 1);
          if ((row.byteOffset === offset ? lastByte : chunk[row.byteOffset - offset - 1]) !== 10 && row.byteOffset !== 0) throw new ForensicError("Trace range does not start at a raw line boundary.");
        }
      }
      for (const byte of chunk) if (byte === 10) lineCount++;
      if (chunk.length) lastByte = chunk[chunk.length - 1]; offset = end;
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  if (offset !== raw.byteLength || lineCount !== raw.lineCount || lastByte !== 10) throw new ForensicError("Full trace scan length, line count or EOF differs from the compact proof.");
  const result = new Map<number, string>();
  for (const row of ordered) {
    const bytes = buffers.get(row.byteOffset)!;
    if (lineNumbers.get(row.byteOffset) !== row.line || bytes.at(-1) !== 10 || bytes.subarray(0, -1).includes(10) || createHash("sha256").update(bytes).digest("hex") !== row.sha256) throw new ForensicError("Compact event line/hash differs from its retained raw range.");
    result.set(row.byteOffset, new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  return result;
}
async function validateCandidateTrace(report: ForensicJsonObject, analyzer: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<void> {
  forensicJsonObject(report.cudaTrace); const proof = report.cudaTrace;
  const compact = proof.schema === "forensic-cuda-trace/v2";
  const authority = forensicRecord(report.cudaTraceAuthority, ["basis", "analyzerHostPid", "brokerCallerHostTids"], "CUDA trace thread authority");
  const broker = (report.brokerSession as ForensicJsonObject).broker as ForensicJsonObject;
  const callers = new Set<number>();
  for (const value of broker.events as ForensicJsonObject[]) {
    if (value.action !== "atomic-addfd-send") continue;
    forensicJsonObject(value.caller); const caller = value.caller;
    forensicJsonObject(caller.pidNamespace);
    if (!Number.isSafeInteger(caller.pid) || (caller.pid as number) < 2 || caller.pid !== value.callerHostTid || caller.tgid !== analyzer.hostPid || !Array.isArray(caller.nstgid) || caller.nstgid[0] !== analyzer.hostPid || !Array.isArray(caller.nspid) || caller.nspid[0] !== caller.pid || `pid:[${caller.pidNamespace.inode}]` !== (analyzer.namespaces as ForensicJsonObject).pid) throw new ForensicError("CUDA trace caller lacks the broker's exact TGID/namespace observation.");
    callers.add(caller.pid as number);
  }
  const callerList = [...callers].sort((a, b) => a - b), trusted = [...new Set([analyzer.hostPid as number, ...callerList])].sort((a, b) => a - b);
  if (authority.basis !== "pinned-analyzer-and-broker-validated-callers/v1" || authority.analyzerHostPid !== analyzer.hostPid || !sameJson(authority.brokerCallerHostTids, callerList) || (!compact && proof.schema !== "forensic-cuda-trace/v1") || proof.analyzerHostPid !== analyzer.hostPid || proof.complete !== true || proof.parseComplete !== true || !sameJson(proof.issues, []) || (!compact && !sameJson(proof.unattributedHostTids, [])) || !sameJson(proof.authoritativeThreadHostPids, trusted) || !Array.isArray(proof.uvmChains) || proof.uvmChains.length < 1 || proof.uvmChains.length > 512 || !sameJson(report.cudaTraceSyscalls, CUDA_TRACE_SYSCALLS)) throw new ForensicError("CUDA trace has incomplete or unbound thread/syscall coverage.");
  forensicJsonObject(report.lateTrace); const trace = report.lateTrace; forensicJsonObject(trace.logs); forensicJsonObject(trace.logs["connect-syscalls.strace"]);
  const logged = trace.logs["connect-syscalls.strace"];
  const selections = Array.isArray(trace.argv) ? trace.argv.filter(arg => typeof arg === "string" && arg.startsWith("trace=")) as string[] : [];
  const selectedSyscalls = selections.length === 1 ? selections[0].slice(6).split(",") : [];
  if (trace.targetPid !== analyzer.hostPid || trace.returnCode !== 0 || trace.tracerReaped !== true || trace.logsSealed !== true || trace.retainedCleanupAuthority === true || !sameJson(trace.cleanup, []) || !sameJson(trace.signalsToTarget, []) || !Array.isArray(trace.argv) || !trace.argv.includes("-f") || !sameJson([...selectedSyscalls].sort(), CUDA_TRACE_SYSCALLS)) throw new ForensicError("Required CUDA trace was not sealed by its settled tracer.");
  if (!Array.isArray(report.retainedOutputs)) throw new ForensicError("Candidate raw trace is not retained.");
  const retained = report.retainedOutputs.filter(row => row !== null && typeof row === "object" && !Array.isArray(row) && row.source === "connect-syscalls.strace");
  if (retained.length !== 1) throw new ForensicError("Candidate raw trace output is ambiguous.");
  forensicJsonObject(retained[0]); const record = retained[0]; forensicJsonObject(proof.raw);
  const declared = manifest.outputs.find(row => row.basename === record.basename), artifact = declared && outputs.find(row => row.sha256 === declared.sha256 && row.byteLength === declared.byteLength);
  if (!artifact || record.sha256 !== declared!.sha256 || record.byteLength !== declared!.byteLength || record.sha256 !== logged.sha256 || record.byteLength !== logged.byteLength || record.sha256 !== proof.raw.sha256 || record.byteLength !== proof.raw.byteLength) throw new ForensicError("Trace bytes differ between parser, tracer and adopted output.");
  if (compact) { await validateCompactCandidateTrace(proof, artifact, trusted); return; }
  const raw = await readArtifactBytes(artifact, 4 * 1024 * 1024), lines = raw.toString("utf8").split("\n");
  if (createHash("sha256").update(raw).digest("hex") !== record.sha256 || raw.length !== record.byteLength) throw new ForensicError("Retained trace bytes changed.");
  for (const value of proof.uvmChains) {
    const chain = forensicRecord(value, ["fd", "hostTid", "socket", "socketType", "protocol", "bind", "address", "listen"], "CUDA UVM socket chain");
    if (!nonnegativeInteger(chain.fd) || !trusted.includes(chain.hostTid as number) || chain.socketType !== 524293 || chain.protocol !== 0) throw new ForensicError("UVM socket type or caller differs.");
    let previousLine = 0;
    for (const name of ["socket", "bind", "listen"] as const) {
      forensicJsonObject(chain[name]); const row = chain[name];
      if (row.syscall !== name || row.hostTid !== chain.hostTid || row.authoritativeThread !== true || row.returnValue !== (name === "socket" ? chain.fd : 0) || row.errnoName !== null || !Number.isSafeInteger(row.line) || !Number.isSafeInteger(row.endLine) || (row.line as number) <= previousLine || (row.endLine as number) < (row.line as number) || (row.endLine as number) >= lines.length || typeof row.arguments !== "string" || !sameJson(row.rawLines, row.line === row.endLine ? [lines[(row.line as number) - 1]] : [lines[(row.line as number) - 1], lines[(row.endLine as number) - 1]])) throw new ForensicError("UVM syscall projection is not bound to the retained ordered trace rows.");
      previousLine = row.endLine as number;
      if (!Array.isArray(proof.socketSyscalls) || !proof.socketSyscalls.some(value => sameJson(value, row))) throw new ForensicError("UVM chain is absent from parsed socket observations.");
      if (name !== "socket" && !new RegExp(`^${chain.fd}(?:<[^>]*>)?,`).test(row.arguments)) throw new ForensicError("UVM descriptor lineage differs.");
      if (name === "listen" && !/,\s*128$/.test(row.arguments)) throw new ForensicError("UVM listen backlog differs.");
    }
    const address = forensicRecord(chain.address, ["namespace", "nameBytesHex", "sockaddrBytes", "printedName"], "UVM abstract address");
    if (address.namespace !== "abstract-unix" || typeof address.nameBytesHex !== "string" || !/^(?:[a-f0-9]{2}){11,107}$/.test(address.nameBytesHex) || !Buffer.from(address.nameBytesHex, "hex").subarray(0, 11).equals(Buffer.from("cuda-uvmfd-")) || address.sockaddrBytes !== 3 + address.nameBytesHex.length / 2 || typeof address.printedName !== "string" || !(chain.bind as ForensicJsonObject).arguments?.toString().includes(`sun_path=@${address.printedName}`)) throw new ForensicError("UVM abstract address differs from the parsed retained bytes.");
  }
}

function compactCString(value: string): Buffer {
  if (value.length > 430 || value[0] !== '"' || value.at(-1) !== '"') throw new ForensicError("Abstract endpoint is not a bounded C string.");
  const bytes: number[] = [], escapes: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, "\\": 92, '"': 34 };
  for (let i = 1; i < value.length - 1;) {
    const char = value[i++];
    if (char !== "\\") { if (char === '"' || char.charCodeAt(0) > 127) throw new ForensicError("Unsupported abstract endpoint encoding."); bytes.push(char.charCodeAt(0)); continue; }
    const rest = value.slice(i, -1), octal = /^[0-7]{1,3}/.exec(rest), hex = /^x([a-fA-F0-9]{2})/.exec(rest);
    if (octal) { const byte = parseInt(octal[0], 8); if (byte > 255) throw new ForensicError("Abstract endpoint escape exceeds one byte."); bytes.push(byte); i += octal[0].length; }
    else if (hex) { bytes.push(parseInt(hex[1], 16)); i += 3; }
    else if (Object.hasOwn(escapes, rest[0])) { bytes.push(escapes[rest[0]]); i++; }
    else throw new ForensicError("Invalid abstract endpoint escape.");
  }
  return Buffer.from(bytes);
}
async function validateCompactCandidateTrace(proof: ForensicJsonObject, artifact: ArtifactRef, trusted: number[]): Promise<void> {
  forensicRecord(proof, ["schema", "parserVersion", "complete", "completeScan", "parseComplete", "status", "raw", "scanError", "analyzerHostPid", "authoritativeThreadHostPids", "observedHostTids", "unattributedHostTids", "syscallCounts", "errorCounts", "ipcCounts", "ipcEvents", "uvmChains", "analyzerExit", "issues", "extractionManifest", "limitations"], "Compact CUDA trace");
  const raw = forensicRecord(proof.raw, ["sha256", "byteLength", "lineCount", "scannedSha256"], "Complete raw trace scan");
  forensicJsonObject(raw);
  if (proof.parserVersion !== "cuda-trace-stream/v2" || proof.completeScan !== true || proof.status !== "complete" || proof.scanError !== null || raw.sha256 !== artifact.sha256 || raw.scannedSha256 !== raw.sha256 || raw.byteLength !== artifact.byteLength || !Number.isSafeInteger(raw.lineCount) || (raw.lineCount as number) < 1) throw new ForensicError("TRACE_SCAN_INCOMPLETE: compact trace does not prove a complete matching scan.");
  const taskSet = (value: unknown): number[] => { if (!Array.isArray(value) || value.length > 128 || value.some((pid, i) => !Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647 || (i > 0 && pid <= value[i - 1]))) throw new ForensicError("Trace task identities are not a bounded sorted set."); return value; };
  const observed = taskSet(proof.observedHostTids), unknown = taskSet(proof.unattributedHostTids);
  if (!sameJson(unknown, observed.filter(pid => !trusted.includes(pid)))) throw new ForensicError("Compact trace silently promotes or discards unknown thread identity.");
  const events: ForensicJsonObject[] = [];
  for (const value of proof.uvmChains as ForensicJsonObject[]) {
    const chain = forensicRecord(value, ["fd", "hostTid", "socket", "socketType", "protocol", "bind", "address", "listen"], "Compact UVM chain");
    if (!nonnegativeInteger(chain.fd) || !trusted.includes(chain.hostTid as number) || chain.socketType !== 524293 || chain.protocol !== 0) throw new ForensicError("Compact UVM socket type or caller differs.");
    const address = forensicRecord(chain.address, ["namespace", "nameBytesHex", "sockaddrBytes", "printedName"], "Compact UVM address");
    if (address.namespace !== "abstract-unix" || typeof address.nameBytesHex !== "string" || !/^(?:[a-f0-9]{2}){11,107}$/.test(address.nameBytesHex) || !Buffer.from(address.nameBytesHex, "hex").subarray(0, 11).equals(Buffer.from("cuda-uvmfd-")) || address.sockaddrBytes !== 3 + address.nameBytesHex.length / 2 || typeof address.printedName !== "string") throw new ForensicError("Compact UVM address is not the bounded abstract endpoint.");
    if (compactCString(address.printedName).toString("hex") !== address.nameBytesHex) throw new ForensicError("Compact abstract endpoint bytes differ from the printed raw address.");
    let previous = 0;
    for (const [name, eventType] of [["socket", "uvm-socket-create"], ["bind", "uvm-bind"], ["listen", "uvm-listen"]]) {
      forensicJsonObject(chain[name]); const row = chain[name];
      if (row.eventType !== eventType || row.syscall !== name || row.hostTid !== chain.hostTid || row.authoritativeThread !== true || row.returnValue !== (name === "socket" ? chain.fd : 0) || row.errnoName !== null || !Number.isSafeInteger(row.line) || (row.line as number) <= previous || !Number.isSafeInteger(row.endLine) || (row.endLine as number) < (row.line as number) || (row.endLine as number) > (raw.lineCount as number) || !Array.isArray(row.arguments) || !row.arguments.every(arg => typeof arg === "string" && arg.length <= 16384)) throw new ForensicError("Compact UVM event lineage differs.");
      previous = row.endLine as number;
      const args = row.arguments as string[];
      if (name === "socket" && (args.length !== 3 || !["AF_UNIX", "AF_LOCAL", "1"].includes(args[0]) || !["SOCK_SEQPACKET|SOCK_CLOEXEC", "SOCK_CLOEXEC|SOCK_SEQPACKET", "524293", "0x80005"].includes(args[1].replaceAll(" ", "")) || args[2] !== "0")) throw new ForensicError("Compact socket syscall arguments differ.");
      if (name !== "socket" && !new RegExp(`^${chain.fd}(?:<[^>]*>)?$`).test(args[0])) throw new ForensicError("Compact UVM descriptor differs.");
      if (name === "bind" && (args.length !== 3 || !args[1].includes(`sun_path=@${address.printedName}`) || args[2] !== String(address.sockaddrBytes))) throw new ForensicError("Compact bind arguments differ from the address.");
      if (name === "listen" && (args.length !== 2 || args[1] !== "128")) throw new ForensicError("Compact listen backlog differs.");
      events.push(row);
    }
  }
  if (proof.analyzerExit !== null) {
    forensicJsonObject(proof.analyzerExit);
    if (proof.analyzerExit.eventType !== "analyzer-exit" || proof.analyzerExit.syscall !== "exit" || proof.analyzerExit.hostTid !== proof.analyzerHostPid || proof.analyzerExit.authoritativeThread !== true || proof.analyzerExit.returnValue !== 0 || !sameJson(proof.analyzerExit.arguments, []) || proof.analyzerExit.errnoName !== null) throw new ForensicError("Compact trace analyzer exit observation contradicts its authenticated wait.");
    events.push(proof.analyzerExit);
  }
  if (!Array.isArray(proof.ipcEvents) || proof.ipcEvents.length > 32) throw new ForensicError("Compact IPC events exceed the independent bound.");
  for (const value of proof.ipcEvents) { forensicJsonObject(value); if (value.eventType !== "ipc-syscall" || !CUDA_TRACE_SYSCALLS.slice().filter(name => /^(shm|sem|msg|mq_)/.test(name)).includes(String(value.syscall)) || value.authoritativeThread !== trusted.includes(value.hostTid as number)) throw new ForensicError("Compact IPC event has an invalid syscall or attribution."); events.push(value); }
  events.sort((a, b) => (a.endLine as number) - (b.endLine as number) || (a.line as number) - (b.line as number) || String(a.eventType).localeCompare(String(b.eventType)));
  const extraction = forensicRecord(proof.extractionManifest, ["schema", "indexSchema", "eventCount", "indexSha256", "retainedEventBytes", "issueCount", "errorObservationCount", "ipcObservationCount", "bounds"], "CUDA extraction manifest");
  forensicJsonObject(extraction);
  const bounds = { readChunkBytes: 65536, lineBytes: 16384, scanBytes: 268435456, scanLines: 4194304, pendingTasks: 128, observedTasks: 128, socketStates: 128, eventCount: 97, eventBytes: 262144, errorKeys: 512, issues: 64, ipcEvents: 32, ipcEventBytes: 32768 };
  if (extraction.schema !== "cuda-trace-extraction/v2" || extraction.indexSchema !== "cuda-trace-event-index/v2" || !sameJson(extraction.bounds, bounds) || events.length > 129 || extraction.eventCount !== events.length || extraction.issueCount !== 0 || !nonnegativeInteger(extraction.retainedEventBytes) || extraction.retainedEventBytes > 294912 || extraction.indexSha256 !== forensicHash({ schema: extraction.indexSchema, sourceSha256: raw.sha256, events })) throw new ForensicError("Compact extraction identity, bounds or index hash differs.");
  const sourceLines = await verifyCompactTraceRanges(artifact, raw, events);
  for (const row of events) {
    forensicRecord(row, ["eventType", "hostTid", "authoritativeThread", "line", "endLine", "startedAt", "finishedAt", "syscall", "arguments", "returnValue", "errnoName", "sourceRanges"], "Indexed CUDA event");
    const ranges = row.sourceRanges as ForensicJsonObject[];
    if (ranges[0].line !== row.line || ranges.at(-1)!.line !== row.endLine) throw new ForensicError("Compact event line numbers differ from its byte ranges.");
    const lines = ranges.map(range => sourceLines.get(range.byteOffset as number)!);
    const parsed = lines.map(line => /^(?:(?:\[pid\s+(\d+)\]|(\d+))\s+)?(\d+\.\d+)\s+(.*)\n$/.exec(line));
    if (parsed.some(match => !match || Number(match[1] || match[2] || proof.analyzerHostPid) !== row.hostTid) || parsed[0]![3] !== row.startedAt || parsed.at(-1)![3] !== row.finishedAt) throw new ForensicError("Indexed trace timestamp or host caller differs from raw bytes.");
    let body = parsed[0]![4];
    if (parsed.length === 2) {
      if (!body.endsWith("<unfinished ...>")) throw new ForensicError("Indexed split syscall lacks its unfinished marker.");
      const resumed = new RegExp(`^<\\.\\.\\. ${row.syscall} resumed>(.*)$`).exec(parsed[1]![4]);
      if (!resumed) throw new ForensicError("Indexed resumed syscall differs.");
      body = body.slice(0, -"<unfinished ...>".length).trimEnd() + resumed[1];
    }
    if (row.syscall === "exit") { if (body !== "+++ exited with 0 +++") throw new ForensicError("Indexed analyzer exit differs from raw trace."); }
    else {
      const match = /^([a-z_]+)\((.*)\)\s+=\s+(-?(?:0x[a-fA-F0-9]+|\d+)|\?)(?:<[^\n]*?>)?(?:\s+([A-Z][A-Z0-9_]+))?(?:\s|$)/.exec(body);
      const integer = match && match[3] !== "?" ? (match[3].startsWith("-") ? -BigInt(match[3].slice(1)) : BigInt(match[3])) : null;
      const result = integer === null ? null : integer > BigInt(Number.MAX_SAFE_INTEGER) || integer < BigInt(Number.MIN_SAFE_INTEGER) ? integer.toString() : Number(integer);
      if (!match || match[1] !== row.syscall || match[2].replace(/,\s*/g, ", ") !== (row.arguments as string[]).join(", ").replace(/,\s*/g, ", ") || result !== row.returnValue || (match[4] ?? null) !== row.errnoName) throw new ForensicError("Indexed syscall normalization differs from retained bytes.");
    }
  }
}

function candidateEvidenceClassification(summary: ForensicJsonObject, execution: ForensicJsonObject, completion: ResultManifest["completion"]): ForensicJsonObject {
  const c = forensicRecord(summary.evidenceClassification, ["schema", "category", "status", "code", "runtimeSucceeded", "traceScannedCompletely", "evidenceComplete", "parserError", "archiveError"], "Candidate evidence classification");
  forensicJsonObject(c);
  const states: Record<string, [string, unknown[]]> = { A: ["runtime-failed", ["RUNTIME_FAILED"]], B: ["runtime-succeeded-trace-incomplete", ["TRACE_SCAN_INCOMPLETE", "TRACE_REQUIRED_EVENT_MISSING"]], C: ["runtime-and-evidence-succeeded", [null]], D: ["parser-failed", ["TRACE_PARSER_FAILED"]], E: ["evidence-archive-failed", ["EVIDENCE_ARCHIVE_FAILED"]] };
  const state = states[String(c.category)], commands = execution.commands as ForensicJsonObject[];
  const terminal = commands?.at(-1)?.terminal; forensicJsonObject(terminal);
  if (c.schema !== "forensic-cuda-evidence-classification/v1" || !state || c.status !== state[0] || !state[1].includes(c.code) || typeof c.runtimeSucceeded !== "boolean" || typeof c.traceScannedCompletely !== "boolean" || typeof c.evidenceComplete !== "boolean" || c.runtimeSucceeded !== (terminal.classification === "process-succeeded") || summary.pass !== (c.category === "C") || (completion !== "failed") !== (c.category === "C")) throw new ForensicError("Runtime truth and evidence classification disagree.");
  for (const key of ["parserError", "archiveError"]) if (c[key] !== null) { const error = forensicRecord(c[key], ["type", "message"], "Evidence failure"); if (typeof error.type !== "string" || typeof error.message !== "string" || error.message.length > 2000) throw new ForensicError("Evidence failure is not bounded."); }
  if (c.category === "A" ? c.runtimeSucceeded !== false : c.runtimeSucceeded !== true) throw new ForensicError("Evidence failure was relabeled as a runtime failure.");
  if (c.category === "C" && (!c.traceScannedCompletely || !c.evidenceComplete || c.parserError !== null || c.archiveError !== null) || c.category === "B" && (c.evidenceComplete || c.parserError !== null || c.archiveError !== null || c.traceScannedCompletely !== (c.code === "TRACE_REQUIRED_EVENT_MISSING")) || c.category === "D" && c.archiveError !== null || c.category === "E" && c.archiveError === null) throw new ForensicError("Evidence cause contradicts its completion facts.");
  if (c.category !== "A" && c.category !== "C") { forensicJsonObject(execution.error); if (execution.error.code !== c.code) throw new ForensicError("Outer failure erased the exact evidence failure."); }
  if (commands.at(-1)!.evidenceClassification !== undefined && !sameJson(commands.at(-1)!.evidenceClassification, c)) throw new ForensicError("Command and service evidence causes differ.");
  return c;
}
async function candidateJsonArtifact(value: unknown, outputs: readonly ArtifactRef[], manifest: ResultManifest, maxBytes: number): Promise<ForensicJsonObject> {
  const source = forensicRecord(value, ["basename", "sha256", "byteLength"], "Candidate evidence source"); forensicSha(source.sha256);
  const declared = manifest.outputs.find(row => row.basename === source.basename && row.sha256 === source.sha256 && row.byteLength === source.byteLength);
  const artifact = declared && outputs.find(row => row.sha256 === declared.sha256 && row.byteLength === declared.byteLength);
  if (!artifact) throw new ForensicError("Indexed JSON source is not an adopted artifact.");
  const data: unknown = JSON.parse((await readArtifactBytes(artifact, maxBytes)).toString("utf8")); forensicJsonObject(data); return data;
}
/** v3 has exactly one index identity algorithm. Historical v1/v2 summaries keep
 * their original reader; neither a fallback hash nor a missing version upgrades
 * them. Raw report/source artifact hashes remain byte hashes. */
function validateCanonicalCandidateIndex(report: ForensicJsonObject, summary: ForensicJsonObject): void {
  if (summary.schema !== "forensic-candidate-runtime-execution/v3") return;
  const index = report.qualificationEventIndex;
  if (index === undefined) {
    if (summary.qualificationIndexSha256 !== null || (summary.evidenceClassification as ForensicJsonObject).category === "C") throw new ForensicError("Missing qualification index has a digest or claims complete evidence.");
    return;
  }
  const value = forensicRecord(index, ["schema", "indexVersion", "canonicalizationVersion", "parserVersion", "complete", "requiredEvents", "events", "rawTrace", "fullTraceScanned", "limitations"], "Canonical qualification index");
  const family = summary.purpose === GSPLAT_BOOTSTRAP_PURPOSE ? "gsplat" : "cuda";
  if (summary.purpose === D1_ORACLE_PURPOSE) {
    if (value.schema !== "forensic-spatial-d1-index/v1" || value.indexVersion !== "spatial-d1-index/v1" || value.canonicalizationVersion !== INDEX_CANONICAL_VERSION || canonicalIndexBytes(value).byteLength > 256 * 1024 || summary.qualificationIndexSha256 !== canonicalIndexSha256(value)) throw new ForensicError("D1 index identity differs.");
    return;
  }
  if (summary.purpose === D1B_ORACLE_PURPOSE) {
    if (value.schema !== "forensic-spatial-d1b-index/v1" || value.indexVersion !== "spatial-d1b-index/v1" || value.canonicalizationVersion !== INDEX_CANONICAL_VERSION || canonicalIndexBytes(value).byteLength > 256 * 1024 || summary.qualificationIndexSha256 !== canonicalIndexSha256(value)) throw new ForensicError("D1b index identity differs.");
    return;
  }
  if (summary.purpose === D1C_GATE_PURPOSE) {
    if (value.schema !== "forensic-spatial-d1c-index/v1" || value.indexVersion !== "spatial-d1c-index/v1" || value.canonicalizationVersion !== INDEX_CANONICAL_VERSION || canonicalIndexBytes(value).byteLength > 256 * 1024 || summary.qualificationIndexSha256 !== canonicalIndexSha256(value)) throw new ForensicError("D1c index identity differs.");
    return;
  }
  if (value.schema !== (summary.purpose === SPATIAL_WORKLOAD_PURPOSE ? "forensic-spatial-workload-index/v1" : `forensic-${family}-qualification-index/v2`) || value.indexVersion !== (summary.purpose === SPATIAL_WORKLOAD_PURPOSE ? "spatial-workload-index/v1" : `${family}-qualification-index/v2`) || value.canonicalizationVersion !== INDEX_CANONICAL_VERSION) throw new ForensicError("Qualification index canonicalization version differs from its declared contract.");
  if (canonicalIndexBytes(value).byteLength > 256 * 1024 || summary.qualificationIndexSha256 !== canonicalIndexSha256(value)) throw new ForensicError("Canonical qualification index byte identity differs.");
}
async function validateCandidateQualificationIndex(report: ForensicJsonObject, summary: ForensicJsonObject, execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<void> {
  const versioned = summary.schema === "forensic-candidate-runtime-execution/v3";
  const classification = candidateEvidenceClassification(summary, execution, manifest.completion);
  const scope = execution.isolationProof as ForensicJsonObject, terminal = scope.terminalExecution as ForensicJsonObject;
  const guardian = { classification: terminal.classification, error: terminal.error, intervention: terminal.guardianIntervention };
  if (report.runtimeSucceeded !== true || !sameJson(report.guardianFinalClassification, guardian) || !sameJson(report.evidenceClassification, classification)) throw new ForensicError("Retained evidence rewrote the committed runtime cause.");
  const owner = await candidateJsonArtifact(report.terminalStatusArtifact, outputs, manifest, 1024 * 1024);
  forensicJsonObject(report.lateTrace); const tracer: ForensicJsonObject = {};
  for (const key of ["targetPid", "tracerPid", "returnCode", "tracerReaped", "logsSealed", "retainedCleanupAuthority"]) tracer[key] = report.lateTrace[key] ?? null;
  const analyzer = report.analyzerIdentity as ForensicJsonObject, session = report.brokerSession as ForensicJsonObject;
  const expectedOwner = { schema: "forensic-cuda-owner-status/v1", runtimeSucceeded: true, analyzerHostPid: analyzer.hostPid, analyzerWait: report.analyzerWait, tracer, scopeSettlement: report.runnerSettlement, guardianFinalClassification: guardian, namespaces: analyzer.namespaces, finalFilterWitnesses: session.finalFilterWitnesses };
  if (!sameJson(owner, expectedOwner)) throw new ForensicError("Terminal evidence artifact differs from authenticated runtime facts.");
  if (manifest.completion === "failed") {
    const trace = report.cudaTrace as ForensicJsonObject | undefined, index = report.qualificationEventIndex as ForensicJsonObject | undefined;
    if (classification.traceScannedCompletely !== (trace?.completeScan === true) || classification.evidenceComplete !== (trace?.complete === true && index?.complete === true) || summary.qualificationIndexSha256 !== (index ? versioned ? canonicalIndexSha256(index) : forensicHash(index) : null) || classification.category === "D" && classification.parserError === null && trace?.status !== "TRACE_PARSER_FAILED") throw new ForensicError("Failed evidence classification contradicts retained scan/index observations.");
    return;
  }
  const declaredProbe = manifest.outputs.find(row => row.basename === "gpu-probe.json");
  if (!declaredProbe) throw new ForensicError("Qualification index has no probe source.");
  const probeSource = { basename: declaredProbe.basename, sha256: declaredProbe.sha256, byteLength: declaredProbe.byteLength };
  const outerProbe = await candidateJsonArtifact(probeSource, outputs, manifest, 1024 * 1024);
  const d1 = summary.purpose === D1_ORACLE_PURPOSE, d1b = summary.purpose === D1B_ORACLE_PURPOSE, d1c = summary.purpose === D1C_GATE_PURPOSE, diagnostic = d1 || d1b || d1c, probe = diagnostic ? outerProbe.bootstrap as ForensicJsonObject : outerProbe;
  const runtime = probe.runtime as ForensicJsonObject, cuda = probe.cuda as ForensicJsonObject, trace = report.cudaTrace as ForensicJsonObject;
  const gsplat = summary.purpose === GSPLAT_BOOTSTRAP_PURPOSE || diagnostic, oracle = probe.oracle as ForensicJsonObject;
  const rows: ForensicJsonObject[] = [], host = analyzer.hostPid;
  const ref = (kind: string, artifact: unknown, jsonPointers: string[]) => ({ kind, artifact, jsonPointers: diagnostic && kind.startsWith("probe-proof") ? jsonPointers.map(p => "/bootstrap" + p) : jsonPointers, trace: null });
  const emit = (event: string, observation: unknown, provenance: unknown, timestamp: unknown = null, hostTid: unknown = null, hostPid: unknown = host) => rows.push({ event, status: "observed", observation, provenance, timestamp, process: { hostPid, hostTid } } as ForensicJsonObject);
  emit("torch-import", { torch: runtime.torch, basis: "recorded runtime version after import" }, ref("probe-proof", probeSource, ["/runtime/torch"]));
  emit("cuda-device-count", { deviceCount: cuda.deviceCount }, ref("probe-proof", probeSource, ["/cuda/deviceCount"]));
  emit("gpu-identity", { deviceName: runtime.deviceName, computeCapability: runtime.computeCapability }, ref("probe-proof", probeSource, ["/runtime/deviceName", "/runtime/computeCapability"]));
  if (gsplat) {
    emit("cuda-context", { establishedBy: "successful synchronized gsplat reference computation", separateContextCheckpoint: false }, ref("probe-proof-inference", probeSource, ["/success", "/stage", "/reference/success", "/cuda/synchronized"]));
    emit("cuda-kernel-result", { reference: probe.reference, renderObservations: oracle.renderObservations, basis: "successful synchronized gsplat projection and rasterization" }, ref("probe-proof", probeSource, ["/reference", "/oracle/renderObservations"]));
  } else {
    emit("cuda-context", { establishedBy: "successful synchronized CUDA tensor computation", separateContextCheckpoint: false }, ref("probe-proof-inference", probeSource, ["/success", "/stage", "/cuda/synchronized"]));
    emit("cuda-kernel-result", { input: cuda.input, output: cuda.output, synchronized: cuda.synchronized }, ref("probe-proof", probeSource, ["/cuda/input", "/cuda/output", "/cuda/synchronized"]));
  }
  const chain = (trace.uvmChains as ForensicJsonObject[])[0], raw = trace.raw as ForensicJsonObject;
  for (const [event, key] of [["uvm-socket-create", "socket"], ["uvm-bind", "bind"], ["uvm-listen", "listen"]]) { const row = chain[key] as ForensicJsonObject; emit(event, { fd: chain.fd, syscall: key, address: key === "bind" ? chain.address : null }, { kind: "raw-trace", artifact: null, jsonPointers: [], trace: { sha256: raw.sha256, byteLength: raw.byteLength, lineCount: raw.lineCount, parserVersion: trace.parserVersion, record: row } }, row.startedAt, chain.hostTid); }
  emit("analyzer-exit", owner.analyzerWait, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/analyzerWait"]), (owner.analyzerWait as ForensicJsonObject).at);
  emit("tracer-exit", owner.tracer, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/tracer"]), null, null, tracer.tracerPid);
  emit("scope-settlement", owner.scopeSettlement, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/scopeSettlement"]), (owner.scopeSettlement as ForensicJsonObject).checkedAt, null, null);
  emit("guardian-final-classification", guardian, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/guardianFinalClassification"]), null, null, null);
  if (gsplat) {
    emit("gsplat-import", { gsplat: runtime.gsplat }, ref("probe-proof", probeSource, ["/runtime/gsplat"]));
    emit("gsplat-extension-load", { prebuiltExtensionSha256: runtime.prebuiltExtensionSha256 }, ref("probe-proof", probeSource, ["/runtime/prebuiltExtensionSha256"]));
    emit("gsplat-oracle", { reference: probe.reference, renderObservations: oracle.renderObservations }, ref("probe-proof", probeSource, ["/reference", "/oracle/renderObservations"]));
    emit("gsplat-repeatability", oracle.repeatability, ref("probe-proof", probeSource, ["/oracle/repeatability"]));
  }
  emit("namespace-setup", owner.namespaces, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/namespaces"]));
  emit("seccomp-witness", owner.finalFilterWitnesses, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/finalFilterWitnesses"]));
  const requiredEvents = rows.slice(0, gsplat ? 16 : 12).map(row => row.event);
  if (d1) {
    const measured = outerProbe.d1 as ForensicJsonObject;
    const d1ref = (pointers: string[]) => ({ kind: "probe-proof", artifact: probeSource, jsonPointers: pointers, trace: null });
    emit("d1-fixture", measured.descriptor, d1ref(["/d1/descriptor"]));
    emit("d1-completion", { success: outerProbe.success, qualification: outerProbe.qualification }, d1ref(["/success", "/qualification"]));
    emit("d1-outputs", { outputs: measured.outputs, finiteOutputs: measured.finiteOutputs }, d1ref(["/d1/outputs", "/d1/finiteOutputs"]));
    requiredEvents.push("d1-fixture", "d1-completion", "d1-outputs");
  }
  if (d1b) {
    const measured = outerProbe.d1b as ForensicJsonObject;
    const source = (pointers: string[]) => ({ kind: "probe-proof", artifact: probeSource, jsonPointers: pointers, trace: null });
    emit("d1b-fixture", measured.descriptor, source(["/d1b/descriptor"]));
    emit("d1b-native-extension", measured.nativeDiagnostic, source(["/d1b/nativeDiagnostic"]));
    emit("d1b-criteria", { criteriaCanonicalSha256: measured.criteriaCanonicalSha256, buildManifestCanonicalSha256: measured.buildManifestCanonicalSha256 }, source(["/d1b/criteriaCanonicalSha256", "/d1b/buildManifestCanonicalSha256"]));
    emit("d1b-completion", { success: outerProbe.success, qualification: outerProbe.qualification }, source(["/success", "/qualification"]));
    emit("d1b-outputs", { outputs: measured.outputs, finiteOutputs: measured.finiteOutputs }, source(["/d1b/outputs", "/d1b/finiteOutputs"]));
    requiredEvents.push("d1b-fixture", "d1b-native-extension", "d1b-criteria", "d1b-completion", "d1b-outputs");
  }
  if (d1c) {
    const measured = outerProbe.d1c as ForensicJsonObject;
    const source = (pointers: string[]) => ({ kind: "probe-proof", artifact: probeSource, jsonPointers: pointers, trace: null });
    emit("d1c-fixture", measured.descriptor, source(["/d1c/descriptor"]));
    emit("d1c-native-extension", measured.nativeDiagnostic, source(["/d1c/nativeDiagnostic"]));
    emit("d1c-criteria", { criteriaCanonicalSha256: measured.criteriaCanonicalSha256, buildManifestCanonicalSha256: measured.buildManifestCanonicalSha256 }, source(["/d1c/criteriaCanonicalSha256", "/d1c/buildManifestCanonicalSha256"]));
    emit("d1c-completion", { success: outerProbe.success, qualification: outerProbe.qualification }, source(["/success", "/qualification"]));
    emit("d1c-outputs", { outputs: measured.outputs, finiteOutputs: measured.finiteOutputs }, source(["/d1c/outputs", "/d1c/finiteOutputs"]));
    requiredEvents.push("d1c-fixture", "d1c-native-extension", "d1c-criteria", "d1c-completion", "d1c-outputs");
    emit("d1c-selection", { scope: measured.scope, selection: measured.selection }, source(["/d1c/scope", "/d1c/selection"]));
    emit("d1c-gate-outcome", { gatePassed: measured.gatePassed }, source(["/d1c/gatePassed"]));
    requiredEvents.push("d1c-selection", "d1c-gate-outcome");
  }
  const family = d1 ? "spatial-d1" : gsplat ? "gsplat" : "cuda", version = versioned ? "v2" : "v1";
  const expected = { schema: d1c ? "forensic-spatial-d1c-index/v1" : d1b ? "forensic-spatial-d1b-index/v1" : d1 ? "forensic-spatial-d1-index/v1" : `forensic-${family}-qualification-index/${version}`, indexVersion: d1c ? "spatial-d1c-index/v1" : d1b ? "spatial-d1b-index/v1" : d1 ? "spatial-d1-index/v1" : `${family}-qualification-index/${version}`, ...(versioned ? { canonicalizationVersion: INDEX_CANONICAL_VERSION } : {}), parserVersion: trace.parserVersion, complete: true, requiredEvents, events: rows, rawTrace: raw, fullTraceScanned: true, limitations: ["Compact index is not the raw trace.", "Probe milestones and owner lifecycle facts are JSON observations, not inferred syscall records.", "CUDA context is established by the successful synchronized device computation; no separate context checkpoint is claimed.", d1c ? "D1c gate observations do not authorize training until every prospectively frozen case passes; no scientific qualification is asserted." : d1b ? "D1b records numerical observations only; no deterministic result, training admission or scientific qualification is asserted." : d1 ? "D1 records numerical observations only; no deterministic result, training admission or scientific qualification is asserted." : gsplat ? "This index attests only the tiny gsplat execution oracle; it does not authorize training or changing historical receipts." : "This index does not authorize changing historical receipts or qualifying gsplat or training."] };
  if (versioned) {
    if (!canonicalIndexBytes(report.qualificationEventIndex).equals(canonicalIndexBytes(expected)) || summary.qualificationIndexSha256 !== canonicalIndexSha256(expected) || canonicalIndexBytes(expected).byteLength > 256 * 1024) throw new ForensicError("Canonical qualification index does not join every required event to its exact source artifacts.");
  } else if (!sameJson(report.qualificationEventIndex, expected) || summary.qualificationIndexSha256 !== forensicHash(expected) || Buffer.byteLength(canonicalForensicJson(expected)) > 256 * 1024) throw new ForensicError("Qualification index does not join all required events to their exact source artifacts.");
}
async function validateCudaCandidateRuntime(execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest, spec?: ExperimentSpec): Promise<void> {
  forensicJsonObject(execution.candidateRuntime); const versioned = execution.candidateRuntime.schema === "forensic-candidate-runtime-execution/v3", compact = versioned || execution.candidateRuntime.schema === "forensic-candidate-runtime-execution/v2";
  const summary = forensicRecord(execution.candidateRuntime, ["schema", "purpose", "reportSha256", "reportBasename", "sourceBundleSha256", "analyzerWait", "pass", "broaderQualification", ...(compact ? ["evidenceClassification", "qualificationIndexSha256"] : []), ...(versioned ? ["qualificationIndexCanonicalization"] : [])], "Candidate runtime summary");
  forensicJsonObject(summary);
  if (versioned && summary.qualificationIndexCanonicalization !== INDEX_CANONICAL_VERSION) throw new ForensicError("Unknown qualification index canonicalization version.");
  const classification = compact ? candidateEvidenceClassification(summary, execution, manifest.completion) : null;
  const scene = summary.purpose === SPATIAL_WORKLOAD_PURPOSE && execution.workloadPurpose === SPATIAL_WORKLOAD_PURPOSE && versioned && spec !== undefined;
  if ((!compact && summary.schema !== "forensic-candidate-runtime-execution/v1") || (!scene && (!isBootstrapPurpose(summary.purpose) || summary.purpose !== execution.probePurpose || !compact && summary.purpose !== CUDA_BOOTSTRAP_PURPOSE)) || summary.reportBasename !== "candidate-runtime.json" || (!compact && summary.pass !== true) || summary.broaderQualification !== false) throw new ForensicError("Limited probe lacks its candidate runtime result.");
  forensicSha(summary.sourceBundleSha256);
  if (summary.reportSha256 === null) { if (!classification || classification.archiveError === null || !["A", "E"].includes(String(classification.category))) throw new ForensicError("Only a recorded archive failure can lack its retained report."); return; }
  const declared = manifest.outputs.find(row => row.basename === summary.reportBasename);
  const artifact = declared && outputs.find(row => row.sha256 === declared.sha256 && row.byteLength === declared.byteLength);
  if (!artifact || declared!.sha256 !== summary.reportSha256) throw new ForensicError("Candidate report is not a retained hash-bound output.");
  const report: unknown = JSON.parse((await readArtifactBytes(artifact, 4 * 1024 * 1024)).toString("utf8")); forensicJsonObject(report);
  validateCanonicalCandidateIndex(report, summary);
  const expectedQualification: Record<string, unknown> = scene ? { workloadExecution: manifest.completion !== "failed", scientificQualification: false } : bootstrapQualification(summary.purpose);
  if (scene && manifest.completion === "failed") {
    const q = forensicRecord(report.qualification, ["workloadExecution", "scientificQualification"], "Scene execution scope");
    if (typeof q.workloadExecution !== "boolean" || q.scientificQualification !== false) throw new ForensicError("Failed scene expanded its scientific scope.");
    expectedQualification.workloadExecution = q.workloadExecution;
  }
  if (summary.purpose === D1_ORACLE_PURPOSE && manifest.completion === "failed") {
    const observation = forensicRecord(report.qualification, ["diagnosticExecution", "scientificQualification"], "Failed D1 scope");
    if (typeof observation.diagnosticExecution !== "boolean" || observation.scientificQualification !== false) throw new ForensicError("Failed D1 expanded its scope.");
    expectedQualification.diagnosticExecution = observation.diagnosticExecution;
    if (observation.diagnosticExecution) {
      const source = manifest.outputs.find(row => row.basename === "gpu-probe.json");
      if (!source) throw new ForensicError("D1 observation lacks its retained proof.");
      await validateD1Proof(await candidateJsonArtifact({ basename: source.basename, sha256: source.sha256, byteLength: source.byteLength }, outputs, manifest, 1024 * 1024), execution, outputs, manifest);
    }
  }
  if (summary.purpose === D1B_ORACLE_PURPOSE && manifest.completion === "failed") {
    const observation = forensicRecord(report.qualification, ["diagnosticExecution", "scientificQualification"], "Failed D1b scope");
    if (typeof observation.diagnosticExecution !== "boolean" || observation.scientificQualification !== false) throw new ForensicError("Failed D1b expanded its scope.");
    expectedQualification.diagnosticExecution = observation.diagnosticExecution;
    if (observation.diagnosticExecution) {
      const source = manifest.outputs.find(row => row.basename === "gpu-probe.json");
      if (!source) throw new ForensicError("D1b observation lacks its retained proof.");
      await validateD1bProof(await candidateJsonArtifact({ basename: source.basename, sha256: source.sha256, byteLength: source.byteLength }, outputs, manifest, 1024 * 1024), execution, outputs, manifest);
    }
  }
  if (summary.purpose === D1C_GATE_PURPOSE && manifest.completion === "failed") {
    const observation = forensicRecord(report.qualification, ["diagnosticExecution", "scientificQualification"], "Failed D1c scope");
    if (typeof observation.diagnosticExecution !== "boolean" || observation.scientificQualification !== false) throw new ForensicError("Failed D1c expanded its scope.");
    expectedQualification.diagnosticExecution = observation.diagnosticExecution;
    if (observation.diagnosticExecution) {
      const source = manifest.outputs.find(row => row.basename === "gpu-probe.json");
      if (!source) throw new ForensicError("D1c observation lacks its retained proof.");
      await validateD1cGateProof(await candidateJsonArtifact({ basename: source.basename, sha256: source.sha256, byteLength: source.byteLength }, outputs, manifest, 1024 * 1024), execution, outputs, manifest);
    }
  }
  if (summary.purpose === GSPLAT_BOOTSTRAP_PURPOSE && manifest.completion === "failed") {
    const observation = forensicRecord(report.qualification, ["gsplatExecution", "spatialTraining", "heldOutEvaluation"], "Failed gsplat execution scope");
    if (typeof observation.gsplatExecution !== "boolean" || observation.spatialTraining !== false || observation.heldOutEvaluation !== false) throw new ForensicError("Failed gsplat evidence expanded its scope.");
    expectedQualification.gsplatExecution = observation.gsplatExecution;
    // False preserves an unobserved/failed tiny oracle. True must still join a
    // valid retained oracle, even when a later evidence step failed.
    if (observation.gsplatExecution) {
      const source = manifest.outputs.find(row => row.basename === "gpu-probe.json");
      if (!source) throw new ForensicError("Gsplat execution observation lacks its retained proof.");
      validateGsplatBootstrapProof(await candidateJsonArtifact({ basename: source.basename, sha256: source.sha256, byteLength: source.byteLength }, outputs, manifest, 1024 * 1024), execution);
    }
  }
  if (report.schema !== summary.schema || report.purpose !== summary.purpose || report.pass !== summary.pass || !sameJson(report.qualification, expectedQualification)) throw new ForensicError("Candidate retained report contains inconsistent or expanded qualification.");
  if (classification?.category === "A") { if (!sameJson(report.evidenceClassification, classification) || report.runtimeSucceeded !== false || !sameJson(report.analyzerWait ?? null, summary.analyzerWait)) throw new ForensicError("Failed runtime report differs from its summary."); return; }
  if (!sameJson(report.cleanupErrors, []) || !sameJson(report.sourceReadErrors, []) || report.ownerError !== undefined || report.failure !== undefined) throw new ForensicError("Successful runtime retained a lifecycle failure.");
  const bundle = forensicRecord(report.sourceBundle, ["schema", "sha256", "installedRoot", "runtimeRoot", "sources"], "Candidate source bundle");
  if (bundle.schema !== "forensic-candidate-runtime/v1" || typeof bundle.installedRoot !== "string" || !bundle.installedRoot.startsWith("/") || typeof bundle.runtimeRoot !== "string" || !bundle.runtimeRoot.startsWith("/") || !Array.isArray(bundle.sources) || bundle.sources.length < 1 || bundle.sources.length > 40 || bundle.sha256 !== summary.sourceBundleSha256 || forensicHash({ schema: bundle.schema, root: bundle.installedRoot, sources: bundle.sources }) !== bundle.sha256) throw new ForensicError("Candidate source closure hash differs.");
  const sourcePins = new Map<string, string>();
  for (const value of bundle.sources) {
    const row = forensicRecord(value, ["name", "sha256", "byteLength"], "Candidate source member"); forensicSha(row.sha256);
    if (typeof row.name !== "string" || !/^[a-z_]+\.py$/.test(row.name) || sourcePins.has(row.name) || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > 1024 * 1024) throw new ForensicError("Candidate source member is duplicate or unbounded.");
    sourcePins.set(row.name, row.sha256 as string);
  }
  forensicJsonObject(report.sourceHashes);
  if (!sameJson(Object.keys(report.sourceHashes).sort(), [...sourcePins.keys()].sort()) || Object.entries(report.sourceHashes).some(([name, hash]) => sourcePins.get(name) !== hash)) throw new ForensicError("Candidate final source observations differ.");
  const scope = execution.isolationProof as ForensicJsonObject, participants = gpuParticipants(scope, execution.workloadPurpose ?? execution.probePurpose);
  if (!sameJson(report.scopeIdentity, { attemptId: scope.attemptId, unit: scope.unit, controlGroup: scope.controlGroup, invocationId: scope.invocationId, kernel: scope.kernel })) throw new ForensicError("Candidate report belongs to another attempt or scope.");
  if (participants.length !== 5) throw new ForensicError("Successful candidate did not record all five participants.");
  const roles = new Map(participants.map(row => [row.role, row]));
  const analyzer = candidateIdentity(report, "analyzerIdentity", roles.get("analyzer")!), init = candidateIdentity(report, "initIdentity", roles.get("init")!);
  candidateIdentity(report, "bootstrapInitialIdentity", roles.get("bootstrap")!); candidateIdentity(report, "helperInitialIdentity", roles.get("helper")!); candidateIdentity(report, "mounterIdentity", roles.get("mounter")!);
  if (summary.purpose === D1_ORACLE_PURPOSE) {
    const limits = forensicRecord(report.d1Limits, ["bootstrap", "analyzer"], "D1 limit observations");
    let expected: Record<string, unknown> | undefined;
    for (const role of ["bootstrap", "analyzer"]) {
      const row = forensicRecord(limits[role], ["hostPid", "source", "sha256", "values"], "External D1 limits"); forensicSha(row.sha256);
      const values = forensicRecord(row.values, ["0", "1", "4", "7", "9"], "D1 inherited limits"), cpu = values["0"];
      if (!Array.isArray(cpu) || cpu.length !== 2 || !Number.isSafeInteger(cpu[0]) || (cpu[0] as number) < 1 || (cpu[0] as number) > 120 || cpu[0] !== cpu[1]) throw new ForensicError("D1 CPU limit exceeds its existing probe policy.");
      const bounded = { "0": cpu, "1": [33554432, 33554432], "4": [0, 0], "7": [128, 128], "9": [1099511627776, 1099511627776] };
      const pid = roles.get(role)!.process.pid;
      if (row.hostPid !== pid || row.source !== `/proc/${pid}/limits` || !sameJson(values, bounded) || expected && !sameJson(values, expected)) throw new ForensicError("D1 final-image limits differ from the admitted bounded probe.");
      expected = values;
    }
  }
  if (summary.purpose === D1B_ORACLE_PURPOSE) {
    const limits = forensicRecord(report.d1bLimits, ["bootstrap", "analyzer"], "D1b limit observations");
    let expected: Record<string, unknown> | undefined;
    for (const role of ["bootstrap", "analyzer"]) {
      const row = forensicRecord(limits[role], ["hostPid", "source", "sha256", "values"], "External D1b limits"); forensicSha(row.sha256);
      const values = forensicRecord(row.values, ["0", "1", "4", "7", "9"], "D1b inherited limits"), cpu = values["0"];
      if (!Array.isArray(cpu) || cpu.length !== 2 || !Number.isSafeInteger(cpu[0]) || (cpu[0] as number) < 1 || (cpu[0] as number) > 120 || cpu[0] !== cpu[1]) throw new ForensicError("D1b CPU limit exceeds its existing probe policy.");
      const bounded = { "0": cpu, "1": [33554432, 33554432], "4": [0, 0], "7": [128, 128], "9": [1099511627776, 1099511627776] };
      const pid = roles.get(role)!.process.pid;
      if (row.hostPid !== pid || row.source !== `/proc/${pid}/limits` || !sameJson(values, bounded) || expected && !sameJson(values, expected)) throw new ForensicError("D1b final-image limits differ from the admitted bounded probe.");
      expected = values;
    }
  }
  if (summary.purpose === D1C_GATE_PURPOSE) {
    const limits = forensicRecord(report.d1cLimits, ["bootstrap", "analyzer"], "D1c limit observations");
    let expected: Record<string, unknown> | undefined;
    for (const role of ["bootstrap", "analyzer"]) {
      const row = forensicRecord(limits[role], ["hostPid", "source", "sha256", "values"], "External D1c limits"); forensicSha(row.sha256);
      const values = forensicRecord(row.values, ["0", "1", "4", "7", "9"], "D1c inherited limits"), cpu = values["0"];
      if (!Array.isArray(cpu) || cpu.length !== 2 || !Number.isSafeInteger(cpu[0]) || (cpu[0] as number) < 1 || (cpu[0] as number) > 120 || cpu[0] !== cpu[1]) throw new ForensicError("D1c CPU limit exceeds its existing probe policy.");
      const bounded = { "0": cpu, "1": [33554432, 33554432], "4": [0, 0], "7": [128, 128], "9": [1099511627776, 1099511627776] };
      const pid = roles.get(role)!.process.pid;
      if (row.hostPid !== pid || row.source !== `/proc/${pid}/limits` || !sameJson(values, bounded) || expected && !sameJson(values, expected)) throw new ForensicError("D1c final-image limits differ from the admitted bounded probe.");
      expected = values;
    }
  }
  forensicJsonObject(report.validatedWaits); forensicJsonObject(report.analyzerWait); const wait = report.analyzerWait;
  forensicJsonObject(wait.senderCredentials);
  if (!sameJson(wait, report.validatedWaits.analyzerWait) || !sameJson(wait, summary.analyzerWait) || wait.stage !== "analyzer-wait" || wait.channel !== "bootstrap" || wait.rawWaitStatus !== 0 || wait.returnCode !== 0 || wait.senderCredentials.hostPid !== init.hostPid || !Array.isArray(analyzer.NSpid) || wait.namespacePid !== analyzer.NSpid.at(-1) || !positiveTime(wait.at) || wait.at > ((scope.settlement as ForensicJsonObject).checkedAt as number) || !sameJson(report.runnerSettlement, scope.settlement)) throw new ForensicError("Actual analyzer wait is not the authenticated settled exit0.");
  for (const [key, role, stage, channel] of [["helperWait", "helper", "helper-wait", "helper"], ["reaperWait", "bootstrap", "reaper-wait", "bootstrap"]]) {
    forensicJsonObject(report.validatedWaits[key]); const participantWait = report.validatedWaits[key]; forensicJsonObject(participantWait.senderCredentials);
    if (!sameJson(participantWait, report[key]) || participantWait.rawWaitStatus !== 0 || participantWait.returnCode !== 0 || participantWait.stage !== stage || participantWait.channel !== channel || participantWait.senderCredentials.hostPid !== roles.get(role)!.process.pid || !positiveTime(participantWait.at) || participantWait.at > ((scope.settlement as ForensicJsonObject).checkedAt as number)) throw new ForensicError("Candidate participant authenticated wait differs.");
  }
  if (!sameJson(report.processReturnCodes, { bootstrap: 0, helper: 0 }) || !sameJson(analyzer.affinity, (scope.cpuAllocation as ForensicJsonObject).appliedCpus)) throw new ForensicError("Candidate direct exits or analyzer affinity differ.");
  validateCandidateWitnesses(report, scope, analyzer, sourcePins);
  if (manifest.completion !== "failed") await validateCandidateTrace(report, analyzer, outputs, manifest);
  if (scene) await validateSceneEvidence(report, summary, execution, outputs, manifest, spec!);
  else if (compact) await validateCandidateQualificationIndex(report, summary, execution, outputs, manifest);
}

function validateSceneAdmission(execution: ForensicJsonObject, spec: ExperimentSpec): void {
  if (execution.workloadPurpose !== SPATIAL_WORKLOAD_PURPOSE || !["gaussian-train", "spatial-render"].includes(spec.analyzer.id) || execution.probePurpose !== undefined || !spec.resources.gpu) throw new ForensicError("Scene purpose is not bound to a registered scene action.");
  if (validateOracleOrientExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (validateOracleScaleExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (validateOracleInitExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (validateTopologyExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (validateCapacityExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (validateD3ExecutionAuthority(execution, spec, wireInputs(spec))) return;
  if (execution.d1cDescriptor !== undefined || execution.d1cScope !== undefined || execution.d1cAdmission !== undefined) {
    const descriptor = parseD1cDescriptor(execution.d1cDescriptor), scope = parseD1cScope(execution.d1cScope), admission = parseD1cAdmission(execution.d1cAdmission);
    if (execution.sceneExecutionAdmission != null || !sameJson(admission.scope, scope) || !sameJson(admission.host, execution.gpuHost)) throw new ForensicError("D1c execution changed its scoped host or mixed historical authority.");
    assertD1cExecutionScope({ descriptor, scope, admission }, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, experimentId: spec.id, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
    return;
  }
  const q = forensicRecord(execution.sceneExecutionAdmission, ["schema", "purpose", "actions", "scientificQualification", "compatibilitySha256", "implementationSha256", "environmentSha256", "profile", "host", "basis", "reconciliationSha256"], "Scene execution admission");
  if (q.schema !== "forensic-scene-execution-admission/v1" || q.purpose !== SPATIAL_WORKLOAD_PURPOSE || !sameJson(q.actions, ["gaussian-train", "spatial-render"]) || q.scientificQualification !== false || q.implementationSha256 !== spec.analyzer.implementationSha256 || q.environmentSha256 !== spec.analyzer.environmentSha256 || !sameJson(q.profile, spec.resources.gpuProfile) || !sameJson(q.host, execution.gpuHost)) throw new ForensicError("Scene execution admission changed implementation, environment, host or scope.");
  for (const key of ["compatibilitySha256", "implementationSha256", "environmentSha256", "reconciliationSha256"]) forensicSha(q[key]);
  const basis = forensicRecord(q.basis, ["attemptId", "receiptSha256", "resultManifestSha256", "reconciliationEventId"], "Scene admission basis");
  forensicId(basis.attemptId); forensicId(basis.reconciliationEventId); forensicSha(basis.receiptSha256); forensicSha(basis.resultManifestSha256);
  const host = forensicRecord(q.host, ["kernel", "driverVersionSha256", "devices", "controllerToolsSha256"], "Scene host identity");
  if (typeof host.kernel !== "string" || !host.kernel.length || host.kernel.length > 256) throw new ForensicError("Scene kernel identity is unavailable.");
  forensicSha(host.driverVersionSha256);
  const tools = forensicRecord(host.controllerToolsSha256, ["busctl", "systemctl", "nvidia-smi"], "Scene controller identities");
  Object.values(tools).forEach(forensicSha);
  if (!Array.isArray(host.devices) || host.devices.length !== 3) throw new ForensicError("Scene device identities differ.");
  host.devices.forEach((item, i) => { const row = forensicRecord(item, ["path", "major", "minor"], "Scene device"); if (row.path !== ["/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm"][i] || !nonnegativeInteger(row.major) || !nonnegativeInteger(row.minor)) throw new ForensicError("Scene exact device identity differs."); });
}
function sceneSource(value: unknown, maximum: number): ForensicJsonObject {
  const row = forensicRecord(value, ["path", "sha256", "byteLength"], "Workload source"); forensicSha(row.sha256);
  if (typeof row.path !== "string" || !row.path.startsWith("/") || row.path.includes("\0") || row.path.split("/").some(v => v === "." || v === "..") || row.path.length > 4096 || !nonnegativeInteger(row.byteLength) || row.byteLength > maximum) throw new ForensicError("Workload source is unbounded or has an invalid path.");
  return row as ForensicJsonObject;
}
function sceneOutputNames(spec: ExperimentSpec): string[] {
  if (spec.analyzer.id === "spatial-render") return ["render.json", ...(spec.parameters.views as unknown[]).flatMap((_, i) => [`view-${String(i).padStart(3, "0")}.png`, `view-${String(i).padStart(3, "0")}-layers.npz`])];
  const p = spec.parameters.policy as ForensicJsonObject, names = ["initial.npz", "training-history.json", "state.json"];
  for (let step = Math.min(p.checkpointEvery as number, p.iterations as number);; step = Math.min(step + (p.checkpointEvery as number), p.iterations as number)) {
    const n = String(step).padStart(6, "0"); names.push(`state-${n}.json`, `gaussians-${n}.npz`, `preview-${n}.json`, `optimizer-${n}.npz`, `rng-${n}.npz`, `checkpoint-${n}.json`);
    if (step === p.iterations) break;
    if (names.length > 27) throw new ForensicError("Scientific checkpoint output closure is unbounded.");
  }
  return names;
}
function candidateArtifact(value: unknown, outputs: readonly ArtifactRef[], manifest: ResultManifest): ArtifactRef {
  const row = forensicRecord(value, ["basename", "sha256", "byteLength"], "Candidate artifact binding"); forensicSha(row.sha256);
  const declared = manifest.outputs.find(v => v.basename === row.basename && v.sha256 === row.sha256 && v.byteLength === row.byteLength);
  const artifact = declared && outputs.find(v => v.sha256 === declared.sha256 && v.byteLength === declared.byteLength);
  if (!artifact) throw new ForensicError("Scene evidence is not an adopted output."); return artifact;
}
async function candidateJsonLines(source: unknown, outputs: readonly ArtifactRef[], manifest: ResultManifest, maxRows: number, maxBytes: number): Promise<ForensicJsonObject[]> {
  const artifact = candidateArtifact(source, outputs, manifest);
  if (artifact.byteLength < 1 || artifact.byteLength > maxBytes) throw new ForensicError("Scene journal exceeds its exact byte bound.");
  const { stream } = await openVerifiedArtifact(artifact), reader = stream.getReader();
  const rows: ForensicJsonObject[] = []; let pending = Buffer.alloc(0), total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      total += value.byteLength; if (total > maxBytes) throw new ForensicError("Scene journal grew beyond its bound.");
      pending = Buffer.concat([pending, Buffer.from(value)]);
      for (;;) { const end = pending.indexOf(10); if (end < 0) break;
        if (end + 1 > 16384 || rows.length >= maxRows) throw new ForensicError("Scene journal record exceeds its bound.");
        const row: unknown = JSON.parse(pending.subarray(0, end).toString("utf8")); forensicJsonObject(row); rows.push(row); pending = pending.subarray(end + 1);
      }
      if (pending.byteLength >= 16384) throw new ForensicError("Scene journal line exceeds its bound.");
    }
    if (pending.length || total !== artifact.byteLength) throw new ForensicError("Scene journal has a truncated terminal record.");
  } finally { await reader.cancel(); reader.releaseLock(); }
  return rows;
}
function validateD1cTrainingReport(scientific: ForensicJsonObject, descriptor: ForensicJsonObject, actualRequest: ForensicJsonObject, actualOutputs: readonly ForensicJsonObject[]): void {
  forensicJsonObject(scientific.sourcePins);
  if (scientific.schema !== "forensic-spatial-d1c-training/v1" || scientific.success !== true || scientific.scientificQualification !== false || scientific.trainingPerformed !== true || scientific.mode !== descriptor.phase || !sameJson(scientific.request, actualRequest) || scientific.requestCanonicalSha256 !== forensicHash(actualRequest) || scientific.sourcePins.oracle !== (descriptor.oracle as ForensicJsonObject).sha256 || scientific.sourcePins.diagnosticExtension !== (descriptor.diagnosticExtension as ForensicJsonObject).sha256 || scientific.completeIterations !== 1000 || !sameJson(scientific.checkpointSteps, [500, 1000]) || !sameJson(scientific.trajectory, actualOutputs.find(v => v.basename === "d1c-trajectory.jsonl")) || !sameJson(scientific.tensors, [0, 1, 2, 3].map(i => actualOutputs.find(v => v.basename === `d1c-diagnostics-${i}.npz`)))) throw new ForensicError("D1c training diagnostics changed the original request, mode or output lineage.");
}

async function validateSceneEvidence(report: ForensicJsonObject, summary: ForensicJsonObject, execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest, spec: ExperimentSpec): Promise<void> {
  validateSceneAdmission(execution, spec);
  const classification = candidateEvidenceClassification(summary, execution, manifest.completion);
  const scope = execution.isolationProof as ForensicJsonObject, terminal = scope.terminalExecution as ForensicJsonObject;
  const guardian = { classification: terminal.classification, error: terminal.error, intervention: terminal.guardianIntervention };
  if (report.runtimeSucceeded !== true || !sameJson(report.guardianFinalClassification, guardian) || !sameJson(report.evidenceClassification, classification)) throw new ForensicError("Scene evidence rewrote its committed runtime outcome.");
  const owner = await candidateJsonArtifact(report.terminalStatusArtifact, outputs, manifest, 1024 * 1024);
  forensicJsonObject(report.lateTrace); const tracer: ForensicJsonObject = {};
  for (const key of ["targetPid", "tracerPid", "returnCode", "tracerReaped", "logsSealed", "retainedCleanupAuthority"]) tracer[key] = report.lateTrace[key] ?? null;
  const analyzer = report.analyzerIdentity as ForensicJsonObject, session = report.brokerSession as ForensicJsonObject;
  if (!sameJson(owner, { schema: "forensic-cuda-owner-status/v1", runtimeSucceeded: true, analyzerHostPid: analyzer.hostPid, analyzerWait: report.analyzerWait, tracer, scopeSettlement: report.runnerSettlement, guardianFinalClassification: guardian, namespaces: analyzer.namespaces, finalFilterWitnesses: session.finalFilterWitnesses })) throw new ForensicError("Scene terminal artifact differs from authenticated observations.");
  // A completed runtime may still have an independently recorded parser/archive
  // failure. Preserve that distinction; absent artifacts never become success.
  if (manifest.completion === "failed") {
    const trace = report.cudaTrace as ForensicJsonObject | undefined, index = report.qualificationEventIndex as ForensicJsonObject | undefined;
    if (classification.traceScannedCompletely !== (trace?.completeScan === true) || classification.evidenceComplete !== (trace?.complete === true && index?.complete === true) || summary.qualificationIndexSha256 !== (index ? canonicalIndexSha256(index) : null) || classification.category === "D" && classification.parserError === null && trace?.status !== "TRACE_PARSER_FAILED") throw new ForensicError("Failed scene evidence contradicts its retained scan/index.");
    if ((report.qualification as ForensicJsonObject).workloadExecution !== true) return;
  }
  const binding = await candidateJsonArtifact(report.workloadBindingArtifact, outputs, manifest, 1024 * 1024);
  forensicRecord(binding, ["schema", "specSha256", "inputs", "workload", "grants", "limits"], "Scene workload binding");
  if (binding.schema !== "forensic-spatial-workload-binding/v1" || binding.specSha256 !== spec.specSha256 || report.workloadSpecSha256 !== spec.specSha256 || !sameJson(binding.inputs, wireInputs(spec)) || !sameJson(report.workloadInputs, binding.inputs) || !sameJson(binding.workload, report.workload)) throw new ForensicError("Scene binding changed the frozen experiment or computational inputs.");
  const d1c = execution.d1cDescriptor !== undefined, d3 = execution.d3Descriptor !== undefined, capacity = execution.capacityDescriptor !== undefined, topology = execution.topologyDescriptor !== undefined, oracleInit = execution.oracleInitDescriptor !== undefined, oracleScale = execution.oracleScaleDescriptor !== undefined, oracleOrient = execution.oracleOrientDescriptor !== undefined;
  const w = forensicRecord(binding.workload, ["schema", "action", "script", "request", "inputs", "outputs", "telemetry", ...(d1c ? ["d1c"] : []), ...(d3 ? ["d3"] : []), ...(capacity ? ["capacity"] : []), ...(topology ? ["topology"] : []), ...(oracleInit ? ["oracleInit"] : []), ...(oracleScale ? ["oracleScale"] : []), ...(oracleOrient ? ["oracleOrient"] : [])], "Scene workload");
  if (w.schema !== (oracleOrient ? "forensic-spatial-oracle-orient-workload/v1" : oracleScale ? "forensic-spatial-oracle-scale-workload/v1" : oracleInit ? "forensic-spatial-oracle-init-workload/v1" : topology ? "forensic-spatial-topology-workload/v1" : capacity ? "forensic-spatial-capacity-workload/v1" : d3 ? "forensic-spatial-d3-workload/v1" : d1c ? "forensic-spatial-d1c-workload/v1" : "forensic-spatial-workload/v1") || w.action !== spec.analyzer.id) throw new ForensicError("Scene body differs from the admitted action.");
  if (d1c && !sameJson(forensicRecord(w.d1c, ["descriptor", "scope", "admission"], "D1c workload authority"), { descriptor: execution.d1cDescriptor, scope: execution.d1cScope, admission: execution.d1cAdmission })) throw new ForensicError("D1c workload transplanted a different admission or native implementation.");
  if (d3 && !sameJson(forensicRecord(w.d3, ["descriptor", "freeze", "admission", "binding"], "D3 workload authority"), { descriptor: execution.d3Descriptor, freeze: execution.d3Freeze, admission: execution.d3Admission, binding: execution.d3Binding })) throw new ForensicError("D3 workload transplanted another execution authority.");
  if (capacity && !sameJson(forensicRecord(w.capacity, ["descriptor", "freeze", "admission", "binding"], "Capacity workload authority"), { descriptor: execution.capacityDescriptor, freeze: execution.capacityFreeze, admission: execution.capacityAdmission, binding: execution.capacityBinding })) throw new ForensicError("Capacity workload transplanted another execution authority.");
  if (topology && !sameJson(forensicRecord(w.topology, ["descriptor", "freeze", "admission", "binding"], "Topology workload authority"), { descriptor: execution.topologyDescriptor, freeze: execution.topologyFreeze, admission: execution.topologyAdmission, binding: execution.topologyBinding })) throw new ForensicError("Topology workload transplanted another execution authority.");
  if (oracleInit) await validateOracleInitWorkload(w.oracleInit, execution, spec);
  if (oracleScale) await validateOracleScaleWorkload(w.oracleScale, execution, spec);
  if (oracleOrient) await validateOracleOrientWorkload(w.oracleOrient, execution, spec);
  const script = sceneSource(w.script, 1024 * 1024), request = sceneSource(w.request, 4 * 1024 * 1024);
  if (!(script.path as string).endsWith("/spatial_gpu_child.py")) throw new ForensicError("Scene did not invoke the frozen scientific child.");
  const requestSource = { basename: (request.path as string).split("/").at(-1), sha256: request.sha256, byteLength: request.byteLength };
  const actualRequest = await candidateJsonArtifact(requestSource, outputs, manifest, 4 * 1024 * 1024);
  if (!sameJson(actualRequest, { action: spec.analyzer.id, parameters: spec.parameters, gpuBudgetBytes: spec.resources.gpu ? spec.resources.gpuProfile.deviceMemoryBudgetBytes : null })) throw new ForensicError("Scene request changed original parameters or memory policy.");
  if (!Array.isArray(w.inputs) || w.inputs.length < 1 || w.inputs.length > 64) throw new ForensicError("Scene input closure is unbounded.");
  const inputRows = w.inputs.map(v => sceneSource(v, 1024 ** 3)), inputHashes = inputRows.map(v => v.sha256);
  const capsuleProjection = (d3 || capacity || topology || oracleInit || oracleScale || oracleOrient) && spec.analyzer.id === "gaussian-train" ? ((oracleOrient ? execution.oracleOrientDescriptor : oracleScale ? execution.oracleScaleDescriptor : oracleInit ? execution.oracleInitDescriptor : topology ? execution.topologyDescriptor : capacity ? execution.capacityDescriptor : execution.d3Descriptor) as ForensicJsonObject).trainingProjection as ForensicJsonObject : null;
  const expectedInputs = [...new Map([...spec.inputs.map(v => [v.artifact.sha256, v.artifact.byteLength] as const), ...(capsuleProjection ? [[capsuleProjection.sha256 as string, capsuleProjection.byteLength as number] as const] : [])]).entries()].sort().map(([sha256, byteLength]) => ({ sha256, byteLength }));
  if (new Set(inputHashes).size !== inputRows.length || new Set(inputRows.map(v => v.path)).size !== inputRows.length || !sameJson(inputRows.map(({ sha256, byteLength }) => ({ sha256, byteLength })), expectedInputs)) throw new ForensicError("Scene computational input hashes differ from the frozen authority.");
  const leaf = (value: unknown) => { const row = forensicRecord(value, ["path", "basename"], "Scene output leaf"); if (typeof row.path !== "string" || !row.path.startsWith("/") || row.path.includes("\0") || row.path.split("/").some(v => v === "." || v === "..") || row.path.split("/").at(-1) !== row.basename || typeof row.basename !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(row.basename)) throw new ForensicError("Scene output is not an exact leaf."); return row; };
  if (!Array.isArray(w.outputs) || w.outputs.length > (topology ? 46 : oracleOrient || oracleScale || oracleInit ? 28 : capacity || d3 || d1c ? 30 : 27)) throw new ForensicError("Scene output count differs.");
  const leaves = w.outputs.map(leaf), telemetry = leaf(w.telemetry), writes = [...leaves.map(v => v.path), telemetry.path];
  const outputNames = [...sceneOutputNames(spec), ...(oracleOrient ? spec.analyzer.id === "gaussian-train" ? ORACLE_ORIENT_TRAINING_EXTRAS : ["oracle-orient-render.json"] : []), ...(oracleScale ? spec.analyzer.id === "gaussian-train" ? ORACLE_SCALE_TRAINING_EXTRAS : ["oracle-scale-render.json"] : []), ...(oracleInit ? spec.analyzer.id === "gaussian-train" ? ORACLE_INIT_TRAINING_EXTRAS : ["oracle-init-render.json"] : []), ...(topology ? spec.analyzer.id === "gaussian-train" ? TOPOLOGY_TRAINING_EXTRAS : ["topology-render.json"] : []), ...(capacity ? spec.analyzer.id === "gaussian-train" ? ["capacity-observations.json", "capacity-training.json"] : ["capacity-render.json"] : []), ...(d3 ? spec.analyzer.id === "gaussian-train" ? ["d3-observations.json", "d3-training.json"] : ["d3-render.json"] : []), ...(d1c && spec.analyzer.id === "gaussian-train" ? ["d1c-trajectory.jsonl", "d1c-diagnostics-0.npz", "d1c-diagnostics-1.npz", "d1c-diagnostics-2.npz", "d1c-diagnostics-3.npz", "d1c-training.json"] : [])];
  if (!sameJson(leaves.map(v => v.basename), outputNames) || telemetry.basename !== "spatial-observations.jsonl" || new Set(writes).size !== writes.length || new Set(writes.map(v => (v as string).slice(0, (v as string).lastIndexOf("/")))).size !== 1 || writes.some(v => [script.path, request.path, ...inputRows.map(r => r.path)].some(path => path === v))) throw new ForensicError("Scene output grants changed the exact scientific closure.");
  if (!sameJson(binding.grants, { schema: "forensic-spatial-generated-grants/v1", readFileAdditions: leaves.map(v => v.path).sort(), writeFiles: writes, telemetryReadGranted: false })) throw new ForensicError("Scene generated-file grants expanded or lost write-only telemetry.");
  const limits = forensicRecord(binding.limits, ["cpuSeconds", "fileBytes", "threads", "gpuProfile"], "Original scene limits");
  if (!nonnegativeInteger(limits.cpuSeconds) || limits.cpuSeconds < 1 || limits.cpuSeconds > spec.resources.timeoutSeconds || !nonnegativeInteger(limits.fileBytes) || limits.fileBytes < 1 || limits.fileBytes > 32 * 1024 ** 2 || limits.threads !== spec.resources.threads || !spec.resources.gpu || !sameJson(limits.gpuProfile, spec.resources.gpuProfile)) throw new ForensicError("Scene limits exceed the original resource policy.");
  const values = { "0": [limits.cpuSeconds, limits.cpuSeconds], "1": [limits.fileBytes, limits.fileBytes], "4": [0, 0], "7": [128, 128], "9": [spec.resources.gpuProfile.addressSpaceBytes, spec.resources.gpuProfile.addressSpaceBytes] };
  const observedLimits = forensicRecord(report.sceneLimits, ["bootstrap", "analyzer"], "Scene limit observations");
  for (const role of ["bootstrap", "analyzer"]) { const row = forensicRecord(observedLimits[role], ["hostPid", "source", "sha256", "values"], "External scene limits"); forensicSha(row.sha256); const pid = (report[role === "bootstrap" ? "bootstrapInitialIdentity" : "analyzerIdentity"] as ForensicJsonObject).hostPid; if (row.hostPid !== pid || row.source !== `/proc/${pid}/limits` || !sameJson(row.values, values)) throw new ForensicError("Scene inherited limits differ from original Runner limits."); }
  const proof = await candidateJsonArtifact(report.workloadProofArtifact, outputs, manifest, 1024 * 1024);
  forensicRecord(proof, ["schema", "stage", "purpose", "actualPurpose", "action", "requestSha256", "pass", "broaderQualification", "runtime", "cuda", "outputs", "telemetry"], "Spatial workload proof");
  if (proof.schema !== "forensic-spatial-workload-proof/v1" || proof.stage !== "analyzer-spatial-result" || proof.purpose !== SPATIAL_WORKLOAD_PURPOSE || proof.actualPurpose !== SPATIAL_WORKLOAD_PURPOSE || proof.action !== spec.analyzer.id || proof.requestSha256 !== request.sha256 || proof.pass !== true || proof.broaderQualification !== false || !sameJson(proof.cuda, { synchronized: true })) throw new ForensicError("Scene proof lacks exact synchronized operation identity.");
  const identity = forensicRecord(execution.gsplatIdentity, ["schema", "version", "sourceCommit", "wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"], "Scene gsplat identity");
  for (const key of ["wheelSha256", "installedManifestSha256", "prebuiltExtensionSha256"]) forensicSha(identity[key]);
  const runtime = forensicRecord(proof.runtime, ["name", "version", "sourceCommit", "sourceArchiveSha256", "implementationSha256", "torchVersion", "torchCudaVersion", "gpuName", "gpuCapability", "pythonVersion"], "Observed scientific runtime");
  forensicSha(runtime.sourceArchiveSha256);
  if (identity.schema !== "forensic-gsplat-identity/v1" || identity.version !== "1.6.0" || identity.sourceCommit !== "512d366b67073d77ca099ede742683c165dfc23b" || runtime.sourceArchiveSha256 !== "fdb8a86753104479e41fbcc8eba8085fbf079eb8ba720a017fb0e16b5b987dea" || runtime.name !== "gsplat" || runtime.version !== identity.version || runtime.sourceCommit !== identity.sourceCommit || runtime.implementationSha256 !== identity.prebuiltExtensionSha256 || runtime.torchVersion !== "2.11.0+cu130" || runtime.torchCudaVersion !== "13.0" || runtime.gpuName !== "NVIDIA GB10" || !sameJson(runtime.gpuCapability, [12, 1]) || typeof runtime.pythonVersion !== "string" || runtime.pythonVersion.length > 128) throw new ForensicError("Scene runtime differs from pinned reference environment.");
  const actualOutputs = leaves.map(v => { const row = manifest.outputs.find(o => o.basename === v.basename); if (!row || row.byteLength < 1 || row.byteLength > (limits.fileBytes as number)) throw new ForensicError("Scientific output is missing or exceeds original file cap."); return { basename: row.basename, sha256: row.sha256, byteLength: row.byteLength }; });
  if (!sameJson(proof.outputs, actualOutputs)) throw new ForensicError("Scene proof output hashes differ from retained scientific artifacts.");
  if (d1c && spec.analyzer.id === "gaussian-train") {
    const scientific = await candidateJsonArtifact(actualOutputs.find(v => v.basename === "d1c-training.json"), outputs, manifest, 1024 ** 2);
    validateD1cTrainingReport(scientific, execution.d1cDescriptor as ForensicJsonObject, actualRequest, actualOutputs);
  }
  const rows = await candidateJsonLines(report.telemetryArtifact, outputs, manifest, 5010, limits.fileBytes as number);
  if ((report.telemetryArtifact as ForensicJsonObject).basename !== telemetry.basename) throw new ForensicError("Scene telemetry source changed.");
  let previous = -1; const iterations: ForensicJsonObject[] = [], checkpoints: ForensicJsonObject[] = [];
  for (const [i, row] of rows.entries()) {
    const extras = row.kind === "iteration" ? ["iteration", "torchAllocatedBytes", "torchReservedBytes", "torchPeakAllocatedBytes", "torchPeakReservedBytes"] : row.kind === "checkpoint" ? ["checkpoint"] : row.kind === "completed" ? ["outputs", "finiteOutputs"] : [];
    forensicRecord(row, ["schema", "kind", "action", "requestSha256", "elapsedSeconds", ...extras], "Scene observation");
    if (row.schema !== "forensic-spatial-observation/v1" || row.action !== spec.analyzer.id || row.requestSha256 !== request.sha256 || typeof row.elapsedSeconds !== "number" || !Number.isFinite(row.elapsedSeconds) || row.elapsedSeconds < 0 || row.elapsedSeconds < previous || (i === 0 ? row.kind !== "started" : i === rows.length - 1 ? row.kind !== "completed" : !["iteration", "checkpoint"].includes(String(row.kind)))) throw new ForensicError("Scene observation sequence, timing or authority differs."); previous = row.elapsedSeconds;
    if (row.kind === "iteration") { iterations.push(row); for (const key of extras.slice(1)) if (!nonnegativeInteger(row[key])) throw new ForensicError("Scene allocator measurement is invalid."); }
    if (row.kind === "checkpoint") checkpoints.push(row);
  }
  if (rows.length < 2 || rows.at(-1)!.finiteOutputs !== true || !sameJson(rows.at(-1)!.outputs, actualOutputs) || !sameJson(proof.telemetry, { basename: telemetry.basename, records: rows.length, iterations: iterations.length, checkpoints: checkpoints.length, complete: true })) throw new ForensicError("Scene observation completion or counters differ.");
  if (spec.analyzer.id === "gaussian-train") {
    const history = await candidateJsonArtifact(actualOutputs.find(v => v.basename === "training-history.json"), outputs, manifest, limits.fileBytes as number);
    if (!sameJson(iterations.map(v => v.iteration), history.iterations) || !sameJson(checkpoints.map(v => v.checkpoint), history.checkpoints)) throw new ForensicError("Durable scene observations differ from scientific history.");
  } else if (iterations.length || checkpoints.length) throw new ForensicError("Render observations invented optimization steps.");
  const resources = await candidateJsonLines(report.resourceArtifact, outputs, manifest, Math.floor(spec.resources.timeoutSeconds / .25) + 16, 4 * 1024 * 1024);
  if ((report.resourceArtifact as ForensicJsonObject).basename !== "candidate-resources.jsonl" || resources.length < 1 || resources.length !== report.resourceObservationCount) throw new ForensicError("Scene resource observations are missing.");
  previous = 0;
  for (const row of resources) {
    forensicRecord(row, ["schema", "at", "memoryCurrentBytes", "kernelMemoryPeakBytes", "pidsCurrent", "kernelPidsPeak", "hostAvailableBytes", "candidateScratchBytes", "ordinaryScratchBytes", "gpuUtilization", "gpuUtilizationReason"], "Scene resource observation");
    if (row.schema !== "forensic-spatial-resource-observation/v1" || !positiveTime(row.at) || row.at < previous || row.gpuUtilization !== null || row.gpuUtilizationReason !== "Not measured; Torch allocator observations are retained separately") throw new ForensicError("Scene resource observation misstates measurement coverage."); previous = row.at;
    for (const key of ["memoryCurrentBytes", "pidsCurrent", "hostAvailableBytes", "candidateScratchBytes", "ordinaryScratchBytes"]) if (!nonnegativeInteger(row[key])) throw new ForensicError("Scene resource measurement is invalid.");
    for (const key of ["kernelMemoryPeakBytes", "kernelPidsPeak"]) if (row[key] !== null && !nonnegativeInteger(row[key])) throw new ForensicError("Optional kernel peak measurement is invalid.");
  }
  if (manifest.completion !== "failed") {
    forensicJsonObject(terminal.lastValidSample);
    const last = resources.at(-1)!, sample = terminal.lastValidSample;
    if (last.at !== sample.lastObservedAt || ["memoryCurrentBytes", "kernelMemoryPeakBytes", "pidsCurrent", "kernelPidsPeak", "hostAvailableBytes"].some(key => last[key] !== sample[key])) throw new ForensicError("Final resource journal differs from committed kernel observations.");
    validateSpatialEventIndex(report, summary, proof, owner, binding);
  }
}
function validateSpatialEventIndex(report: ForensicJsonObject, summary: ForensicJsonObject, proof: ForensicJsonObject, owner: ForensicJsonObject, binding: ForensicJsonObject): void {
  const runtime = proof.runtime as ForensicJsonObject, w = binding.workload as ForensicJsonObject, trace = report.cudaTrace as ForensicJsonObject, raw = trace.raw as ForensicJsonObject;
  const rows: ForensicJsonObject[] = [], host = owner.analyzerHostPid;
  const ref = (kind: string, artifact: unknown, jsonPointers: string[]) => ({ kind, artifact, jsonPointers, trace: null });
  const emit = (event: string, observation: unknown, provenance: unknown, timestamp: unknown = null, hostTid: unknown = null, hostPid: unknown = host) => rows.push({ event, status: "observed", observation, provenance, timestamp, process: { hostPid, hostTid } } as ForensicJsonObject);
  emit("torch-import", { torch: runtime.torchVersion }, ref("workload-proof", report.workloadProofArtifact, ["/runtime/torchVersion"]));
  emit("gpu-identity", { deviceName: runtime.gpuName, computeCapability: runtime.gpuCapability }, ref("workload-proof", report.workloadProofArtifact, ["/runtime/gpuName", "/runtime/gpuCapability"]));
  emit("gsplat-import", { gsplat: runtime.version, sourceCommit: runtime.sourceCommit }, ref("workload-proof", report.workloadProofArtifact, ["/runtime/name", "/runtime/version", "/runtime/sourceCommit"]));
  emit("gsplat-extension-load", { prebuiltExtensionSha256: runtime.implementationSha256 }, ref("workload-proof", report.workloadProofArtifact, ["/runtime/implementationSha256"]));
  emit("workload-request", { action: w.action, request: w.request, specSha256: binding.specSha256 }, ref("workload-binding", report.workloadBindingArtifact, ["/workload/action", "/workload/request", "/specSha256"]));
  emit("workload-inputs", w.inputs, ref("workload-binding", report.workloadBindingArtifact, ["/workload/inputs"]));
  emit("cuda-context", { establishedBy: "successful synchronized frozen spatial workload", separateContextCheckpoint: false }, ref("workload-proof", report.workloadProofArtifact, ["/pass", "/cuda/synchronized"]));
  emit("workload-completion", { action: proof.action, pass: proof.pass, scientificQualification: false }, ref("workload-proof", report.workloadProofArtifact, ["/action", "/pass"]));
  emit("workload-outputs", proof.outputs, ref("workload-proof", report.workloadProofArtifact, ["/outputs"]));
  emit("workload-observations", proof.telemetry, ref("workload-proof", report.workloadProofArtifact, ["/telemetry"]));
  const chain = (trace.uvmChains as ForensicJsonObject[])[0];
  for (const [event, key] of [["uvm-socket-create", "socket"], ["uvm-bind", "bind"], ["uvm-listen", "listen"]]) { const row = chain[key] as ForensicJsonObject; emit(event, { fd: chain.fd, syscall: key, address: key === "bind" ? chain.address : null }, { kind: "raw-trace", artifact: null, jsonPointers: [], trace: { sha256: raw.sha256, byteLength: raw.byteLength, lineCount: raw.lineCount, parserVersion: trace.parserVersion, record: row } }, row.startedAt, chain.hostTid); }
  const tracer = owner.tracer as ForensicJsonObject;
  emit("analyzer-exit", owner.analyzerWait, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/analyzerWait"]), (owner.analyzerWait as ForensicJsonObject).at);
  emit("tracer-exit", tracer, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/tracer"]), null, null, tracer.tracerPid);
  emit("scope-settlement", owner.scopeSettlement, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/scopeSettlement"]), (owner.scopeSettlement as ForensicJsonObject).checkedAt, null, null);
  emit("guardian-final-classification", owner.guardianFinalClassification, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/guardianFinalClassification"]), null, null, null);
  emit("namespace-setup", owner.namespaces, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/namespaces"]));
  emit("seccomp-witness", owner.finalFilterWitnesses, ref("authenticated-owner-status", report.terminalStatusArtifact, ["/finalFilterWitnesses"]));
  const expected = { schema: "forensic-spatial-workload-index/v1", indexVersion: "spatial-workload-index/v1", canonicalizationVersion: INDEX_CANONICAL_VERSION, parserVersion: trace.parserVersion, complete: true, requiredEvents: rows.slice(0, 17).map(v => v.event), events: rows, rawTrace: raw, fullTraceScanned: true, limitations: ["Compact index is not the raw trace.", "Workload and owner facts are hash-bound JSON observations, not inferred syscalls.", "CUDA context is inferred from successful synchronized frozen spatial computation.", "Operation completion does not establish reconstruction quality, repeatability or full F5 scientific qualification."] };
  if (!canonicalIndexBytes(report.qualificationEventIndex).equals(canonicalIndexBytes(expected)) || summary.qualificationIndexSha256 !== canonicalIndexSha256(expected) || canonicalIndexBytes(expected).byteLength > 256 * 1024) throw new ForensicError("Scene compact index does not join exact retained source artifacts.");
}

async function validateGpuProbeAffinity(execution: ForensicJsonObject, outputs: readonly ArtifactRef[], manifest: ResultManifest): Promise<BootstrapPurpose | null> {
  const declared = manifest.outputs.find(output => output.basename === "gpu-probe.json");
  const artifact = declared && outputs.find(output => output.sha256 === declared.sha256 && output.byteLength === declared.byteLength);
  if (!artifact) throw new ForensicError("Successful GPU probe has no retained runtime proof.");
  const proof: unknown = JSON.parse((await readArtifactBytes(artifact, 1024 * 1024)).toString("utf8")); forensicJsonObject(proof);
  forensicJsonObject(proof.runtime);
  const scope = execution.isolationProof as ForensicJsonObject, allocation = scope.cpuAllocation as ForensicJsonObject;
  const d1c = proof.schema === "forensic-spatial-d1c-probe/v1", d1b = proof.schema === "forensic-spatial-d1b-probe/v1", d1 = proof.schema === "forensic-spatial-d1-probe/v1", gsplat = proof.schema === "forensic-gsplat-bootstrap-probe/v1", limited = d1c || d1b || d1 || gsplat || proof.schema === "forensic-cuda-bootstrap-probe/v1";
  if ((!limited && proof.schema !== "forensic-gpu-probe/v1") || proof.success !== true || !sameJson(cpuSet(proof.runtime.cpuAffinity), allocation.appliedCpus)) throw new ForensicError("GPU probe runtime affinity differs from its enforced CPU allocation.");
  if (limited) { if (d1c) await validateD1cGateProof(proof, execution, outputs, manifest); else if (d1b) await validateD1bProof(proof, execution, outputs, manifest); else if (d1) await validateD1Proof(proof, execution, outputs, manifest); else if (gsplat) validateGsplatBootstrapProof(proof, execution); else validateCudaBootstrapProof(proof, execution); await validateCudaCandidateRuntime(execution, outputs, manifest); }
  else if (execution.probePurpose !== undefined || isBootstrapPurpose(proof.purpose)) throw new ForensicError("Full GPU proof cannot carry a limited bootstrap purpose.");
  const entropy = forensicRecord(d1 || d1b || d1c ? (proof.bootstrap as ForensicJsonObject).entropy : proof.entropy, ["dependency", "observed", "checks"], "GPU probe entropy proof");
  if (!sameJson(entropy.dependency, execution.runtimeEntropy)
    || !sameJson(entropy.observed, { getrandomBytes: 16, urandomBytes: 8 })
    || !sameJson(entropy.checks, { urandomWriteDenied: true, urandomReadWriteDenied: true, randomWriteDenied: true, unrelatedDeviceDenied: true, deviceEnumerationDenied: true, devMemDenied: true })) throw new ForensicError("GPU probe entropy observations or denial checks differ from its declared dependency.");
  return limited ? d1c ? D1C_GATE_PURPOSE : d1b ? D1B_ORACLE_PURPOSE : d1 ? D1_ORACLE_PURPOSE : gsplat ? GSPLAT_BOOTSTRAP_PURPOSE : CUDA_BOOTSTRAP_PURPOSE : null;
}
/** A service manifest is untrusted until identity, every output and all closed
 * contracts pass. Scratch paths never become receipt authority by assertion. */
export function parseForensicResultManifest(value: unknown, spec: ExperimentSpec, attemptId: string): ResultManifest {
  const r = forensicRecord(value, ["schema", "attemptId", "specSha256", "analyzer", "inputs", "outputs", "findings", "limitations", "execution", "completion"], "Analyzer result");
  if (r.schema !== "forensics-result/v1" || r.attemptId !== attemptId || r.specSha256 !== spec.specSha256
    || canonicalForensicJson(r.analyzer) !== canonicalForensicJson(spec.analyzer)
    || canonicalForensicJson(r.inputs) !== canonicalForensicJson(wireInputs(spec))) throw new ForensicError("Analyzer result disagrees with the frozen experiment.", 409, "result-identity");
  if (!Array.isArray(r.outputs) || r.outputs.length > FORENSIC_ANALYZER_CAPABILITIES.maxOutputs || !Array.isArray(r.findings) || r.findings.length > 2048
    || !Array.isArray(r.limitations) || r.limitations.length > 256 || !r.limitations.every(item => typeof item === "string" && item.length <= 4096)) throw new ForensicError("Analyzer result exceeds its bounded shape.");
  const names = new Set<string>(); let outputBytes = 0;
  for (const output of r.outputs) {
    const o = forensicRecord(output, ["basename", "role", "sha256", "byteLength"], "Analyzer output");
    if (typeof o.basename !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(o.basename) || o.basename.includes("..") || names.has(o.basename)
      || !["native-decoded", "display-proxy", "analysis-report", "other"].includes(String(o.role))) throw new ForensicError("Analyzer output has an unsafe or duplicate name or role.");
    forensicSha(o.sha256);
    if (!Number.isSafeInteger(o.byteLength) || (o.byteLength as number) < 0) throw new ForensicError("Analyzer output byte count is invalid.");
    outputBytes += o.byteLength as number; names.add(o.basename);
  }
  // The governed reconstruction's lossless PLY (≤512 MiB) is bounded by its own 1 GiB scratch reservation, the
  // learned geometry (provider arrays ≤192 MiB) by its own 512 MiB scratch; every other analyzer keeps the shared
  // 256 MiB output capability.
  if (outputBytes > (spec.analyzer.id === RECONSTRUCTION_ANALYZER || spec.analyzer.id === LEARNED_GEOMETRY_ANALYZER ? spec.resources.scratchBytes : Math.min(spec.resources.scratchBytes, FORENSIC_ANALYZER_CAPABILITIES.maxOutputBytes))) throw new ForensicError("Analyzer output bytes exceed the frozen budget.");
  r.findings.forEach(parseFinding); forensicJsonObject(r.execution);
  if (!["complete", "partial", "failed"].includes(String(r.completion)) || (r.completion === "complete" && r.outputs.length === 0)) throw new ForensicError("Analyzer completion has no supporting output.");
  validateCapacityExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateOracleInitExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateOracleScaleExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateOracleOrientExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateTopologyExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateD3ExecutionAuthority(r.execution, spec, wireInputs(spec));
  validateGpuExecution(r.execution, spec, attemptId, r.completion as ResultManifest["completion"]);
  return structuredClone(value) as ResultManifest;
}
interface ServiceAttempt {
  readonly attemptId: string; readonly leaseToken: string; readonly specSha256: string | null;
  readonly status: "launching" | "running" | "succeeded" | "failed" | "cancelled" | "unknown";
  readonly manifest: unknown;
  /** gaussian-reconstruction and learned-geometry only, while launching/running: the child's latest durable progress row (or null). */
  readonly progress?: ForensicJsonObject | null;
}
function serviceAttempt(value: unknown, attemptId: string, leaseToken: string, specSha256: string, analyzerId?: string): ServiceAttempt {
  // Only a running governed reconstruction may carry the read-only progress tail; any other reply stays closed.
  const progress = (analyzerId === RECONSTRUCTION_ANALYZER || analyzerId === LEARNED_GEOMETRY_ANALYZER) && value !== null && typeof value === "object" && Object.hasOwn(value, "progress");
  const r = forensicRecord(value, ["attemptId", "leaseToken", "specSha256", "status", "manifest", ...(progress ? ["progress"] : [])], "Service attempt");
  if (progress) {
    if (!["launching", "running"].includes(String(r.status))) throw new ForensicError("Only a running reconstruction reports progress.", 409, "service-attempt-integrity");
    r.progress = analyzerId === LEARNED_GEOMETRY_ANALYZER ? parseLearnedGeometryProgress(r.progress) : parseReconstructionProgress(r.progress);
  }
  if (r.attemptId !== attemptId || r.leaseToken !== leaseToken || (r.specSha256 !== specSha256 && !(r.specSha256 === null && r.manifest === null && (r.status === "unknown" || r.status === "cancelled"))) || !["launching", "running", "succeeded", "failed", "cancelled", "unknown"].includes(String(r.status))) throw new ForensicError("Service attempt identity differs.", 409, "service-attempt-integrity");
  if (["launching", "running", "unknown"].includes(String(r.status)) && r.manifest !== null) throw new ForensicError("Nonterminal service attempt carried a result.");
  return r as unknown as ServiceAttempt;
}
class ForensicDetached extends Error {}
class ForensicUnresolved extends Error {}
export interface ForensicRunnerContext extends StrictJobWriteFence { readonly leaseMs: number; readonly heartbeatMs?: number }
export interface ForensicRunnerDependencies {
  service: typeof callForensicService;
  registry: typeof listForensicAnalyzers;
  prepare: typeof prepareForensicCpuAnalysis;
  prepareGpu: typeof prepareForensicGpuAnalysis;
  reserve: typeof reserveHeavyGpuForWorker;
  sleep(ms: number): Promise<void>;
  pollMs: number;
}
/** Existing GPU worker dispatches both CPU unified-pool work and separately
 * qualified external CUDA. Lost ownership preserves the same service attempt;
 * a successor only observes/cancels it, never submits another execution. */
export async function runForensicAnalysisJob(job: JobRecord, context: ForensicRunnerContext, overrides: Partial<ForensicRunnerDependencies> = {}): Promise<void> {
  if (job.resourceType === "research-scene-view") {
    const { runResearchSceneJob } = await import("./research-scene-execution");
    return runResearchSceneJob(job, context, {
      ...(overrides.service ? { service: overrides.service } : {}),
      ...(overrides.prepareGpu ? { prepare: overrides.prepareGpu } : {}),
      ...(overrides.reserve ? { reserve: overrides.reserve } : {}),
      ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
      ...(overrides.pollMs ? { pollMs: overrides.pollMs } : {}),
    });
  }
  const deps: ForensicRunnerDependencies = { service: callForensicService, registry: listForensicAnalyzers, prepare: prepareForensicCpuAnalysis, prepareGpu: prepareForensicGpuAnalysis, reserve: reserveHeavyGpuForWorker, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), pollMs: 500, ...overrides };
  const fence: StrictJobWriteFence = { workerName: context.workerName, owner: context.owner, generation: context.generation };
  let lost = false; let lease: HeavyGpuLease | null = null; let keepLease = false; let serviceMayRun = false;
  const assertLive = () => { if (lost || !ownsActiveJobLease(job.id, fence)) throw new ForensicDetached("Forensic worker no longer owns this attempt."); };
  const merge = (patch: Record<string, unknown>) => { assertLive(); if (!mergeJobResultStrict(job.id, patch, fence)) throw new ForensicDetached(); };
  const now = () => new Date().toISOString();
  const attemptId = job.resourceId;
  const attempt = attemptId ? readExperimentAttempt(attemptId) : null;
  const spec = attempt ? readExperimentSpec(attempt.experimentId) : null;
  if (job.kind !== "forensic-analysis" || !attempt || !spec || attempt.jobId !== job.id || spec.specSha256 !== job.payload.specSha256 || spec.id !== job.payload.experimentId || attempt.id !== job.payload.attemptId) {
    updateJobStrict(job.id, { status: "failed", lastError: "Forensic execution has no exact frozen specification and attempt.", finishedAt: now() }, fence); return;
  }
  let observedServiceState: unknown = null;
  // Private service logs preserve the actual exception before a failure is classified.
  const logOracleFailure = (phase: string, error: unknown) => {
    if (spec.parameters.oracleInit === undefined && spec.parameters.oracleScale === undefined && spec.parameters.oracleOrient === undefined) return;
    console.error("[forensics-oracle-failure]", inspect({ phase, jobId: job.id, attemptId: attempt.id,
      experimentId: spec.id, specSha256: spec.specSha256, oracleInit: spec.parameters.oracleInit, oracleScale: spec.parameters.oracleScale, oracleOrient: spec.parameters.oracleOrient,
      request: { analyzer: spec.analyzer, inputs: wireInputs(spec), parameters: spec.parameters, resources: spec.resources },
      serviceMayRun, serviceState: observedServiceState, error,
    }, { depth: null, customInspect: false, getters: false, showHidden: true, maxArrayLength: null, maxStringLength: null }));
  };
  if (!updateJobStrict(job.id, { status: "running", startedAt: job.startedAt ?? now() }, fence)) return;
  const timer = setInterval(() => {
    if (!heartbeatJob(job.id, context.workerName, context.owner, context.generation, context.leaseMs)) lost = true;
    if (lease && !lease.renew(Date.now())) lost = true;
  }, context.heartbeatMs ?? 5000); timer.unref?.();
  const mutate = <T,>(fn: () => T) => withForensicWriteFence(assertLive, fn);
  const stopRequested = () => Boolean(getJob(job.id)?.stopRequested);
  const qualifyProbe = async (receipt: NonNullable<ReturnType<typeof getForensicReceipt>>) => {
    if (spec.analyzer.id !== "spatial-runtime-probe" || receipt.completion !== "complete") return;
    // This field is written only after retained probe bytes pass the limited
    // reader. A service-supplied purpose alone never grants this disposition.
    if (isBootstrapPurpose(receipt.execution.gpuProbePurpose)) {
      merge({ gpuQualification: { qualified: false, purpose: receipt.execution.gpuProbePurpose, detail: (receipt.execution.gpuProbePurpose === D1_ORACLE_PURPOSE || receipt.execution.gpuProbePurpose === D1B_ORACLE_PURPOSE || receipt.execution.gpuProbePurpose === D1C_GATE_PURPOSE) ? "D1 observations only; no scientific qualification or training admission." : "Bootstrap evidence only; training and held-out evaluation remain unqualified." } });
      return;
    }
    const launch = forensicRecord(receipt.execution.launch, ["attemptId", "leaseToken", "specSha256", "requestedAt"], "Probe launch");
    forensicSha(receipt.execution.resultManifestSha256);
    assertLive();
    try {
      const result = forensicRecord(await deps.service({ version: 1, action: "qualify", attemptId: attempt.id, leaseToken: launch.leaseToken, receiptSha256: receipt.receiptSha256, resultManifestSha256: receipt.execution.resultManifestSha256 }), ["qualified", "attemptId", "receiptSha256", "resultManifestSha256"], "GPU qualification acknowledgement");
      assertLive();
      if (result.qualified !== true || result.attemptId !== attempt.id || result.receiptSha256 !== receipt.receiptSha256 || result.resultManifestSha256 !== receipt.execution.resultManifestSha256) throw new Error("Qualification acknowledgement differs.");
      merge({ gpuQualification: result });
    } catch (error) {
      logOracleFailure("qualification-acknowledgement", error);
      assertLive();
      // The probe is already sealed and its external child settled. Lost ACK
      // never repeats CUDA execution; registry retains explicit unknown state.
      merge({ gpuQualification: { acknowledged: false, detail: "The sealed probe's qualification acknowledgement is unavailable; no execution was retried." } });
    }
  };
  const settle = async (status: Exclude<AttemptStatus, "queued" | "running">, detail: string, receiptSha256: string | null = null, failure: ForensicWorkerFailure | null = null) => {
    let receiptUnavailable = false;
    if (receiptSha256 === null) {
      assertLive();
      try {
        const outputs = listCaseDerivations(spec.caseId).filter(value => value.attemptId === attempt.id).map(value => value.output);
        const currentJob = getJob(job.id)!;
        const receipt = await sealForensicReceipt({
          schema: "forensic-receipt/v1", id: attempt.id, caseId: spec.caseId, experimentId: spec.id,
          attemptId: attempt.id, specSha256: spec.specSha256, inputs: spec.inputs.map(input => input.artifact),
          analyzer: spec.analyzer, environmentSha256: spec.analyzer.environmentSha256,
          execution: { outcome: status, detail, ...(failure ? { failure: { ...failure } } : {}), ...(spec.qualification ? { qualification: { ...spec.qualification } } : {}), ...(spec.qualificationAmendment ? { qualificationAmendment: { ...spec.qualificationAmendment } } : {}), launch: (currentJob.result.forensicLaunch ?? null) as ForensicJsonObject | null,
            preparation: (currentJob.result.forensicPreparation ?? null) as ForensicJsonObject | null,
            application: (job.payload.application ?? null) as ForensicJsonObject | null },
          outputs, ...workerFailureNotice(attempt.id, status, detail), completion: "failed", sealedAt: now(),
        }, assertLive, { status, details: { detail } });
        receiptSha256 = receipt.receiptSha256;
      } catch (error) {
        logOracleFailure("failure-receipt-sealing", error);
        assertLive();
        if (error instanceof ForensicDetached) throw error;
        // Changed originals/lineage cannot be laundered into an integrity receipt.
        receiptUnavailable = true;
      }
    }
    mutate(() => {
      const current = readExperimentAttempt(attempt.id)!;
      if (!terminal(current.status)) transitionAttempt(attempt.id, current.status, status, { ...current.details, detail, receiptSha256, receiptUnavailable }, assertLive);
      else if (current.status !== status) throw new Error("Forensic terminal outcome changed.");
    });
    // This final SQL CAS itself checks the active worker fence. It intentionally
    // makes the job terminal, so it must not sit inside a post-callback check
    // that requires the job to remain active.
    if (!updateJobStrict(job.id, { status: status === "succeeded" ? "succeeded" : status === "cancelled" ? "stopped" : "failed", lastError: status === "succeeded" ? null : detail, finishedAt: now(), result: { ...(getJob(job.id)?.result ?? {}), phase: "settled", outcome: status, receiptSha256, receiptUnavailable } }, fence)) throw new ForensicDetached();
  };
  try {
    assertLive();
    const sealed = getForensicReceipt(attempt.id);
    if (sealed) {
      if (sealed.attemptId !== attempt.id || sealed.specSha256 !== spec.specSha256) throw new Error("Sealed forensic receipt identity differs.");
      await qualifyProbe(sealed);
      await settle(terminal(readExperimentAttempt(attempt.id)!.status) ? readExperimentAttempt(attempt.id)!.status as Exclude<AttemptStatus, "queued" | "running"> : sealed.completion === "failed" ? "failed" : "succeeded", "Reconciled the already sealed forensic receipt.", sealed.receiptSha256); return;
    }
    if (terminal(attempt.status)) {
      // The attempt's fenced terminal commit may precede the final job CAS.
      // A crash in that gap never launches another analyzer.
      const outcome = attempt.status as Exclude<AttemptStatus, "queued" | "running">;
      if (!updateJobStrict(job.id, { status: outcome === "succeeded" ? "succeeded" : outcome === "cancelled" ? "stopped" : "failed", lastError: "Reconciled the recorded terminal forensic attempt.", finishedAt: now(), result: { ...getJob(job.id)?.result, phase: "settled", outcome, receiptUnavailable: true } }, fence)) throw new ForensicDetached();
      return;
    }
    // The presence of a durable launch marker means an external child may
    // exist, even when its saved identity is malformed. Parse failure never
    // proves process absence or permits another job to consume the pool.
    serviceMayRun = getJob(job.id)?.result.forensicLaunch !== undefined;
    while (!lease) {
      assertLive();
      const held = deps.reserve(job.id, `Forensics ${spec.analyzer.id}`, Date.now(), `worker:${job.id}:${context.owner}:${context.generation}`, fence);
      if (held.admitted) lease = held.lease;
      else if (stopRequested() && !serviceMayRun) { await settle("cancelled", "Cancelled before service launch."); return; }
      else await deps.sleep(deps.pollMs);
    }
    const previous = getJob(job.id)?.result.forensicLaunch;
    let token: string;
    if (previous !== undefined) {
      const launch = forensicRecord(previous, ["attemptId", "leaseToken", "specSha256", "requestedAt"], "Forensic launch intent");
      if (launch.attemptId !== attempt.id || launch.specSha256 !== spec.specSha256) throw new ForensicUnresolved("Saved forensic launch identity differs; the external process cannot be assumed absent.");
      forensicId(launch.leaseToken); token = launch.leaseToken; serviceMayRun = true;
    } else {
      if (stopRequested()) { await settle("cancelled", "Cancelled before service launch."); return; }
      const registry = await deps.registry(), offered = registry.analyzers.find(entry => entry.id === spec.analyzer.id);
      assertLive();
      if (!offered?.available || canonicalForensicJson(offered.revision) !== canonicalForensicJson(spec.analyzer)) { await settle("refused", "The installed analyzer no longer matches the frozen available revision."); return; }
      assertD1cExecutionScope(registry.d1c, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, experimentId: spec.id, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertD3ExecutionScope(registry.d3, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertCapacityExecutionScope(registry.capacity, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertTopologyExecutionScope(registry.topology, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertOracleInitExecutionScope(registry.oracleInit, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertOracleScaleExecutionScope(registry.oracleScale, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      assertOracleOrientExecutionScope(registry.oracleOrient, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs(spec), parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
      if (spec.parameters.oracleInit === undefined) assertNoOracleInitParents(spec.caseId, [], spec.inputs);
      if (spec.parameters.oracleScale === undefined) assertNoOracleScaleParents(spec.caseId, [], spec.inputs);
      if (spec.parameters.oracleOrient === undefined) assertNoOracleOrientParents(spec.caseId, [], spec.inputs);
      if (spec.analyzer.id === "visual-continuity") {
        await revalidateVisualContinuityInputs(spec); assertLive();
      }
      if (spec.analyzer.id === "capture-residual") {
        await revalidateCaptureResidualInputs(spec); assertLive();
      }
      if (spec.parameters.oracleOrient !== undefined) {
        assertOracleOrientAdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateOracleOrientInputs(spec, registry.oracleOrient!);
      } else if (spec.parameters.oracleScale !== undefined) {
        assertOracleScaleAdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateOracleScaleInputs(spec, registry.oracleScale!);
      } else if (spec.parameters.oracleInit !== undefined) {
        assertOracleInitAdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateOracleInitInputs(spec, registry.oracleInit!);
      } else if (spec.parameters.topology !== undefined) {
        assertTopologyAdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateTopologyInputs(spec, registry.topology!);
      } else if (spec.parameters.capacity !== undefined) {
        assertCapacityAdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateCapacityInputs(spec, registry.capacity!);
      } else if (spec.parameters.d3 !== undefined) {
        assertD3AdmissionAvailable(spec.caseId, spec.parameters, spec.id);
        await revalidateD3Inputs(spec, registry.d3!);
      } else await assertSpatialQualification(spec);
      assertLive();
      for (const item of spec.inputs) { await verifyArtifact(item.artifact); assertLive(); }
      await createAttemptScratch(attempt.id); assertLive();
      const prepared = spec.resources.gpu
        ? await deps.prepareGpu({ jobId: job.id, scratchRoot: forensicRoots().scratch, limits: spec.resources, assertLive, analyzerId: spec.analyzer.id })
        : await deps.prepare({ jobId: job.id, scratchRoot: forensicRoots().scratch, limits: spec.resources, assertLive });
      assertLive(); merge({ forensicPreparation: prepared });
      if (stopRequested()) { await settle("cancelled", "Cancelled during preparation; no analyzer was started."); return; }
      token = randomUUID();
      const launch = { attemptId: attempt.id, leaseToken: token, specSha256: spec.specSha256, requestedAt: now() };
      mutate(() => { transitionAttempt(attempt.id, "queued", "running", { launch }, assertLive); merge({ forensicLaunch: launch }); });
      serviceMayRun = true;
      let refusal: ForensicServiceRefusal | null = null;
      try {
        await deps.service(executeRequest(spec, attempt.id, token));
      } catch (error) {
        logOracleFailure("execute-acknowledgement", error);
        // A lost or malformed acknowledgement is ambiguous: only status follows, and execute is never retried.
        // The service's own refusal is definite; it is settled below once status confirms no record exists.
        if (error instanceof ForensicServiceRefusal && error.definite) refusal = error;
      }
      assertLive();
      if (refusal) {
        observedServiceState = await deps.service({ version: 1, action: "status", attemptId: attempt.id, leaseToken: token });
        const confirmed = serviceAttempt(observedServiceState, attempt.id, token, spec.specSha256, spec.analyzer.id);
        assertLive();
        if (confirmed.status === "unknown") {
          // The service refused execute and holds no record of the attempt: nothing runs, so the lease is released now.
          // The ledger allows running -> refused only for the GPU memory watchdog (sqlite.ts trigger), so the attempt
          // settles failed; the job result keeps the service's refusal as serviceRefusal.
          serviceMayRun = false;
          merge({ serviceRefusal: { code: refusal.serviceCode, message: refusal.serviceText } });
          await settle("failed", `The forensic service refused to start this analyzer (${refusal.serviceCode})${refusal.serviceText ? `: ${refusal.serviceText.replace(/[.\s]+$/, "")}` : ""}. Nothing ran; no retry was made.`);
          return;
        }
      }
    }
    let status: ServiceAttempt;
    for (;;) {
      assertLive();
      if (stopRequested()) {
        await deps.service({ version: 1, action: "cancel", attemptId: attempt.id, leaseToken: token }); assertLive();
      }
      observedServiceState = await deps.service({ version: 1, action: "status", attemptId: attempt.id, leaseToken: token });
      status = serviceAttempt(observedServiceState, attempt.id, token, spec.specSha256, spec.analyzer.id);
      assertLive();
      // Read-only progress tail of a running governed reconstruction, written to the existing job row only when it
      // changes. It is display state: it never decides an outcome, a retry or a release.
      const progressKey = spec.analyzer.id === LEARNED_GEOMETRY_ANALYZER ? "learnedGeometryProgress" : "reconstructionProgress";
      if (status.progress !== undefined && canonicalForensicJson(status.progress) !== canonicalForensicJson((getJob(job.id)?.result[progressKey] ?? null) as ForensicJsonObject | null)) merge({ [progressKey]: status.progress });
      if (status.status === "unknown") throw new ForensicUnresolved("The service cannot account for this written-ahead attempt; no retry or resource release was inferred.");
      if (["succeeded", "failed", "cancelled"].includes(status.status)) break;
      await deps.sleep(deps.pollMs);
    }
    if (spec.resources.gpu && status.manifest !== null) {
      // Keep the shared lease until exact scope/context release is independently
      // present in the result; a terminal status string alone is insufficient.
      const raw = status.manifest as { execution?: { isolationProof?: unknown; probePurpose?: unknown; workloadPurpose?: unknown } };
      if (raw.execution?.isolationProof !== null) settledGpuScope(raw.execution?.isolationProof, attempt.id, raw.execution?.workloadPurpose ?? raw.execution?.probePurpose);
      else parseForensicResultManifest(status.manifest, spec, attempt.id);
    } else if (spec.resources.gpu && status.manifest === null && !(status.status === "cancelled" && status.specSha256 === null)) {
      throw new ForensicUnresolved("GPU service terminal record has no accounting or settlement manifest.");
    }
    serviceMayRun = false;
    if (status.status === "cancelled" && status.manifest === null) { await settle("cancelled", "The forensic service confirmed cancellation without a retained process result."); return; }
    if (status.manifest === null) { await settle("failed", "The analyzer failed without a complete result manifest; the original evidence is retained."); return; }
    const manifest = parseForensicResultManifest(status.manifest, spec, attempt.id);
    if ((status.status === "failed" || status.status === "cancelled") && manifest.completion !== "failed" || status.status === "succeeded" && manifest.completion === "failed") throw new Error("Service outcome and manifest completion disagree.");
    const executionError = manifest.execution.error as ForensicJsonObject | null;
    if ((status.status === "cancelled") !== (executionError?.code === "cancelled")) throw new ForensicError("Service cancellation status contradicts its explicit cause.");
    const memoryRefused = spec.resources.gpu && manifest.completion === "failed" && gpuMemoryRefused(manifest.execution);
    const outcome = memoryRefused ? "refused" : status.status === "cancelled" ? "cancelled" : manifest.completion === "failed" ? "failed" : "succeeded";
    if (memoryRefused && spec.resources.gpu) {
      // The service only reports terminal after its exact process/scope/context
      // settles. A protected-floor breach still blocks the next shared claim.
      const needFreeBytes = spec.resources.ramBytes + spec.resources.gpuProfile.deviceMemoryBudgetBytes + FORENSIC_CPU_HOST_RESERVE_BYTES;
      mutate(() => {
        markVramHold("forensic-gpu-memory-refused", needFreeBytes);
        merge({ guardianRefusal: { code: "gpu-memory-refused", source: "forensic-service-runtime-watchdog", attemptId: attempt.id, resultManifestSha256: forensicHash(manifest), needFreeBytes } });
      });
    }
    for (const item of spec.inputs) { await verifyArtifact(item.artifact); assertLive(); }
    const outputs: ArtifactRef[] = [];
    const inspectionNativeParents = new Map<string, ArtifactRef>();
    let audioSelectedParent: ArtifactRef | undefined;
    for (const output of manifest.outputs) {
      assertLive();
      let parents = spec.inputs.map(input => input.artifact), outputEvidenceId = spec.inputs[0].evidenceId;
      if (spec.analyzer.id === "capture-residual" && output.role === "display-proxy") {
        const match = /^preview-00([01])\.png$/.exec(output.basename);
        const sources = spec.parameters.sources as ForensicJsonObject[];
        const source = match && sources[Number(match[1])];
        if (!source) throw new ForensicError("Capture residual preview has no exact ordered native parent.");
        parents = [source.nativeArtifact as unknown as ArtifactRef]; outputEvidenceId = source.evidenceId as string;
      }
      if (spec.analyzer.id === "audio-inspection" && output.role === "display-proxy") {
        if (output.basename !== "audio-03-preview.wav" || !audioSelectedParent) throw new ForensicError("Audio preview must follow its exact adopted selected native PCM parent.");
        parents = [audioSelectedParent];
      }
      if (spec.analyzer.id === "audio-window-inspection" && output.role === "display-proxy") {
        if (output.basename !== "audio-04-preview.wav" || !audioSelectedParent) throw new ForensicError("Audio window preview must follow its exact adopted selected native PCM parent.");
        parents = [audioSelectedParent];
      }
      if ((spec.analyzer.id === "video-inspection" || spec.analyzer.id === "video-window-inspection") && output.role === "display-proxy") {
        const match = /^preview-(\d{3})\.png$/.exec(output.basename);
        const native = match && inspectionNativeParents.get(`frame-${match[1]}.raw`);
        if (!native) throw new ForensicError("Video preview has no previously adopted exact native-frame parent.");
        parents = [native];
      }
      const adopted = await adoptDerivedArtifact({ caseId: spec.caseId, evidenceId: outputEvidenceId, experimentId: spec.id, attemptId: attempt.id, analyzer: spec.analyzer, parametersSha256: spec.parametersSha256, parents, role: output.role, expected: { sha256: output.sha256, byteLength: output.byteLength } }, output.basename, assertLive);
      if ((spec.analyzer.id === "video-inspection" || spec.analyzer.id === "video-window-inspection") && output.role === "native-decoded") inspectionNativeParents.set(output.basename, adopted);
      assertLive();
      if (adopted.sha256 !== output.sha256 || adopted.byteLength !== output.byteLength) throw new Error("Adopted output differs from the analyzer result manifest.");
      if (spec.analyzer.id === "audio-inspection" && output.basename === "audio-02-selected.raw" && output.role === "native-decoded") audioSelectedParent = adopted;
      if (spec.analyzer.id === "audio-window-inspection" && output.basename === "audio-03-selected.raw" && output.role === "native-decoded") audioSelectedParent = adopted;
      outputs.push(adopted);
    }
    if ((spec.analyzer.id === "metadata" || spec.analyzer.id === "container") && spec.analyzer.version === "2") {
      if (manifest.completion === "failed") {
        if (manifest.findings.length !== 0) throw new ForensicError("Failed metadata/container execution cannot publish observations.");
      } else {
        await validateMetadataContextOutputs(spec, attempt.id, outputs, manifest.execution, manifest.findings, manifest.limitations); assertLive();
      }
    }
    if (isGeometryAnalyzer(spec.analyzer.id) && manifest.completion !== "failed") { await validateGeometryOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === "video-inspection" && manifest.completion !== "failed") { await validateVideoInspectionOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "video-navigation" && manifest.completion !== "failed") { await validateVideoNavigationOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "visual-continuity" && manifest.completion !== "failed") { await validateVisualContinuityOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "capture-residual" && manifest.completion !== "failed") { await validateCaptureResidualOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "audio-navigation" && manifest.completion !== "failed") { await validateAudioNavigationOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "audio-inspection") {
      if (manifest.completion === "failed") {
        if (spec.analyzer.version === "2" && manifest.findings.length !== 0) throw new ForensicError("Failed audio inspection cannot publish endpoint observations.");
      } else { await validateAudioInspectionOutputs(spec, attempt.id, outputs, manifest.execution, manifest.findings, manifest.limitations); assertLive(); }
    }
    if (spec.analyzer.id === "audio-window-inspection") {
      if (manifest.completion === "failed") {
        if (manifest.findings.length !== 0) throw new ForensicError("Failed audio window inspection cannot publish observations.");
      } else { await validateAudioWindowOutputs(spec, attempt.id, outputs, manifest.execution, manifest.findings, manifest.limitations); assertLive(); }
    }
    if (spec.analyzer.id === "video-window-inspection") {
      if (manifest.completion === "failed") {
        if (manifest.findings.length !== 0) throw new ForensicError("Failed video window inspection cannot publish observations.");
      } else { await validateVideoWindowOutputs(spec, attempt.id, outputs, manifest.execution, manifest.findings, manifest.limitations); assertLive(); }
    }
    if (spec.analyzer.id === "video-timing" && manifest.completion !== "failed") { await validateVideoTimingOutputs(spec, attempt.id, outputs, manifest.execution); assertLive(); }
    if (spec.analyzer.id === "pixel-domain" && manifest.completion !== "failed") { await validatePixelOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === "jpeg-structure" && manifest.completion !== "failed") { await validateJpegOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === "photo-normalization" && manifest.completion !== "failed") { await validatePhotoNormalizationOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === LOCALIZE_ANALYZER && manifest.completion !== "failed") { await validateLocalizeOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === RECONSTRUCTION_ANALYZER && manifest.completion !== "failed") { await validateReconstructionOutputs(spec, attempt.id, outputs); assertLive(); }
    if (spec.analyzer.id === LEARNED_GEOMETRY_ANALYZER && manifest.completion !== "failed") { await validateLearnedGeometryOutputs(spec, attempt.id, outputs); assertLive(); }
    if ((isSpatialAnalyzer(spec.analyzer.id) || spec.analyzer.id === "oracle-init-validate" || spec.analyzer.id === "oracle-scale-validate" || spec.analyzer.id === "oracle-orient-validate") && manifest.completion !== "failed") {
      if (spec.parameters.oracleOrient !== undefined) await validateOracleOrientOutputs(spec, attempt.id, outputs, validateOracleOrientExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else if (spec.parameters.oracleScale !== undefined) await validateOracleScaleOutputs(spec, attempt.id, outputs, validateOracleScaleExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else if (spec.parameters.oracleInit !== undefined) await validateOracleInitOutputs(spec, attempt.id, outputs, validateOracleInitExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else if (spec.parameters.capacity !== undefined) await validateCapacityOutputs(spec, attempt.id, outputs, validateCapacityExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else if (spec.parameters.topology !== undefined) await validateTopologyOutputs(spec, attempt.id, outputs, validateTopologyExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else if (spec.parameters.d3 !== undefined) await validateD3Outputs(spec, attempt.id, outputs, validateD3ExecutionAuthority(manifest.execution, spec, wireInputs(spec))!);
      else await validateSpatialOutputs(spec, attempt.id, outputs);
      assertLive();
    }
    if (["gaussian-train", "spatial-render"].includes(spec.analyzer.id) && manifest.execution.candidateRuntime !== undefined) { await validateCudaCandidateRuntime(manifest.execution, outputs, manifest, spec); assertLive(); }
    let gpuProbePurpose: BootstrapPurpose | null = null;
    if (spec.analyzer.id === "spatial-runtime-probe" && manifest.completion !== "failed") { gpuProbePurpose = await validateGpuProbeAffinity(manifest.execution, outputs, manifest); assertLive(); }
    else if (spec.analyzer.id === "spatial-runtime-probe" && isBootstrapPurpose(manifest.execution.probePurpose)) {
      const candidate = manifest.execution.candidateRuntime as ForensicJsonObject | undefined;
      if (candidate?.schema === "forensic-candidate-runtime-execution/v2" || candidate?.schema === "forensic-candidate-runtime-execution/v3") { await validateCudaCandidateRuntime(manifest.execution, outputs, manifest); assertLive(); }
      else if (candidate && candidate.schema !== "forensic-candidate-runtime-execution/v1") throw new ForensicError("Unknown failed candidate runtime summary version.");
      // Historical v1 failures (and pre-candidate failures) predate the compact
      // evidence contract. Preserve their existing failed-result reader.
    }
    const receipt = await sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: spec.caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: spec.inputs.map(input => input.artifact), analyzer: spec.analyzer, environmentSha256: spec.analyzer.environmentSha256,
      execution: { service: manifest.execution, serviceStatus: status.status, ...(spec.qualification ? { qualification: { ...spec.qualification } } : {}), ...(spec.qualificationAmendment ? { qualificationAmendment: { ...spec.qualificationAmendment } } : {}), ...(gpuProbePurpose ? { gpuProbePurpose } : {}), resultManifestSha256: forensicHash(manifest), launch: getJob(job.id)?.result.forensicLaunch as ForensicJsonObject, preparation: getJob(job.id)?.result.forensicPreparation as ForensicJsonObject, application: job.payload.application as ForensicJsonObject },
      outputs, findings: manifest.findings, limitations: manifest.limitations, completion: manifest.completion, sealedAt: now() }, assertLive, { status: outcome, details: { completion: manifest.completion, ...(memoryRefused ? { guardianRefusal: "gpu-memory-refused" } : {}) } });
    await qualifyProbe(receipt);
    await settle(outcome, memoryRefused ? "The runtime GPU memory watchdog refused continued execution; the shared guardian hold is retained. No automatic retry is permitted." : manifest.completion === "partial" ? "Analyzer completed with explicit limitations." : "Analyzer result was verified and sealed.", receipt.receiptSha256);
  } catch (error) {
    logOracleFailure("worker-consumer", error);
    if (error instanceof ForensicDetached || lost || !ownsActiveJobLease(job.id, fence)) { keepLease = serviceMayRun; return; }
    if (serviceMayRun || error instanceof ForensicUnresolved) {
      keepLease = true;
      merge({ phase: "service-state-unresolved", detail: "The service attempt could not be reconciled. Its durable owner is retained; no automatic execution retry was made." });
      return;
    }
    if (error instanceof ForensicResourceRefusal) { await settle("refused", error.message); return; }
    // Only an application-classified refusal states its registry reason; anything else keeps the generic sentence.
    const failed = workerFailureRecord(error);
    await settle("failed", failed.detail, null, failed.failure);
  } finally {
    clearInterval(timer);
    if (!keepLease) lease?.release();
  }
}
